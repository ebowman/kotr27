import { createCatalog } from './route-catalog.mjs';
import { validateRoutePack } from './route-pack-contract.mjs';
import { loadRouteAnalysis } from './route-analysis-loader.mjs';
import { analysisRecipe } from './route-analysis.mjs';

const aborted = () => new DOMException('Route consumer disposed or request released', 'AbortError');
const keyOf = p => JSON.stringify([p.routeId, p.revisionId, p.geometrySha256, p.recipe]);
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
};

/**
 * One store per verified public pack/document, shared by browsing and preview.
 * The caller verifies the manifest pointer; we validate/snapshot metadata before
 * publishing names, then retain loadRouteAnalysis's full byte checks and yield.
 * readAsset(path, signal) may ignore signal, but canceled work retains its slot
 * until it actually settles. Never create a second store for the player.
 */
export async function createRouteOverviewLoader({pack, readAsset}) {
  pack = freeze(structuredClone(pack));
  await validateRoutePack(pack, {metadataOnly:true});
  const catalog = createCatalog(pack.catalog);
  const inventory = freeze(catalog.data.routes.map(route => {
    const revision = route.revisions.find(r => r.id === route.currentRevisionId);
    return {routeId:route.id, revisionId:route.currentRevisionId,
      geometrySha256:revision?.geometrySha256 ?? null, recipe:analysisRecipe,
      status:revision ? 'loading' : 'error',
      reason:revision ? null : 'This route has no current public revision.'};
  }));
  const records = new Map(), consumers = new Set();
  let active = 0, disposed = false, scheduled = false;

  function identity(selection) {
    const pin = inventory.find(p => p.routeId === selection?.routeId);
    if (!pin || !pin.revisionId || pin.revisionId !== selection.revisionId ||
        ['geometrySha256', 'recipe'].some(k => selection[k] !== undefined && selection[k] !== pin[k]))
      throw Error('Current public route revision and matching identity required');
    return pin;
  }
  function schedule() {
    if (scheduled || disposed) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; pump(); });
  }
  function pump() {
    if (disposed) return;
    const priority = r => Math.min(...[...r.owners].map(o => o.priority));
    const queued = [...records.values()].filter(r => !r.started && r.owners.size && r.entry.status === 'loading')
      .sort((a,b) => priority(a)-priority(b));
    while (active < 2 && queued.length) {
      const record = queued.shift();
      record.started = true;
      active++;
      run(record);
    }
  }
  async function run(record) {
    const {pin, controller} = record;
    let entry;
    try {
      const analysis = await loadRouteAnalysis({pack, ...pin, readAsset:async path => {
        controller.signal.throwIfAborted();
        const bytes = await readAsset(path, controller.signal);
        controller.signal.throwIfAborted();
        return bytes;
      }});
      if (analysis.status !== 'supported' ||
          ['routeId','revisionId','geometrySha256','recipe'].some(k =>
            analysis[k] !== pin[k] || analysis.identity?.[k] !== pin[k]))
        throw Error('Unsupported analysis identity');
      entry = freeze({...pin, status:'ready', analysis});
    } catch {
      // Do not echo network URLs/provider responses. Errors stay latched; no
      // automatic retry on entry, selection, another consumer or promise read.
      entry = freeze({...pin, status:'error',
        reason:'Route data unavailable or verification failed. Retry this ride explicitly.'});
    }
    active--;
    if (!disposed && !controller.signal.aborted && records.get(keyOf(pin)) === record) {
      record.entry = entry;
      record.resolve(entry);
      for (const owner of record.owners) owner.notify();
    }
    schedule();
  }
  function makeRecord(pin) {
    const record = {pin, entry:pin, owners:new Set(), controller:new AbortController(),
      started:false, ...deferred()};
    records.set(keyOf(pin), record);
    return record;
  }
  function consumer({onChange = () => {}, signal} = {}) {
    if (disposed) throw aborted();
    const owned = new Map();
    let closed = false, notification = false;
    const entries = () => inventory.map(pin => owned.get(keyOf(pin))?.record.entry ?? pin);
    function notify() {
      if (closed || notification) return;
      notification = true;
      queueMicrotask(() => {
        notification = false;
        if (!closed) onChange(entries());
      });
    }
    function releaseKey(key) {
      const owner = owned.get(key);
      if (!owner) return;
      owned.delete(key);
      owner.cancel.resolve();
      const record = owner.record;
      record.owners.delete(owner);
      if (!record.owners.size && record.entry.status === 'loading') {
        records.delete(key);
        record.controller.abort();
        record.resolve(); // release pending promise chains, even if I/O ignores abort
      }
    }
    function request(selection, {retry = false, priority = 0} = {}) {
      if (closed) return Promise.reject(aborted());
      let pin;
      try { pin = identity(selection); }
      catch (error) { return Promise.reject(error); }
      const key = keyOf(pin);
      let record = records.get(key);
      if (record?.entry.status === 'error' && retry) {
        // Reuse the record/owners so every live row sees the deliberate retry.
        Object.assign(record, deferred(), {entry:pin, started:false, controller:new AbortController()});
        for (const owner of record.owners) owner.notify();
      }
      record ??= makeRecord(pin);
      let owner = owned.get(key);
      if (!owner) {
        owner = {record, priority, notify, cancel:deferred()};
        owned.set(key, owner);
        record.owners.add(owner);
      }
      owner.priority = Math.min(owner.priority, priority);
      notify();
      schedule();
      const attempt = record.promise;
      return Promise.race([attempt, owner.cancel.promise]).then(entry => {
        if (closed || owned.get(key) !== owner || record.promise !== attempt || !entry) throw aborted();
        return entry;
      });
    }
    function dispose() {
      if (closed) return;
      closed = true;
      signal?.removeEventListener('abort', dispose);
      for (const key of owned.keys()) releaseKey(key);
      consumers.delete(handle);
    }
    const handle = {entries, request, release(selection) {
      releaseKey(keyOf(identity(selection)));
      notify();
    }, dispose};
    consumers.add(handle);
    signal?.addEventListener('abort', dispose, {once:true});
    if (signal?.aborted) dispose();
    else notify();
    return handle;
  }
  return {
    catalog, inventory, consumer,
    browse({selected, ...options} = {}) {
      // Validate before creating an owner; never silently substitute a ride.
      const first = selected ? identity(selected) : null;
      const handle = consumer(options);
      if (first) handle.request(first, {priority:1}).catch(() => {});
      for (const pin of inventory)
        if (pin.revisionId && pin !== first) handle.request(pin, {priority:2}).catch(() => {});
      return handle;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const handle of consumers) handle.dispose();
      records.clear();
    },
  };
}
