import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { readRoutePack } from '../tools/route-pack.mjs';
import { createAnalysisStore } from '../js/trip-planner.mjs';
import { createCatalog } from '../js/route-catalog.mjs';
import { analysisRecipe, analyzeRoute } from '../js/route-analysis.mjs';
import { comparisonRow, comparisonScales } from '../js/route-comparison.mjs';
import { routeOverview } from '../js/route-overview-model.mjs';
import { createRouteOverviewLoader } from '../js/route-overview-loader.mjs';

const {pack, files} = await readRoutePack('.');
const catalog = createCatalog(pack.catalog);
const routes = [...catalog.data.routes].sort((a,b) => a.name.localeCompare(b.name, 'en'));
const load = createAnalysisStore(pack, p => readFile(p));
const pin = r => ({routeId:r.id, revisionId:r.currentRevisionId});
const entries = await Promise.all(routes.map(async r => ({...pin(r), status:'ready',
  analysis:await load(r.id, r.currentRevisionId)})));
const active = pin(routes[1]), partner = pin(routes[2]);
const model = options => routeOverview({catalog, entries, active, partner, ...options});
const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-7, `${a} != ${b}`);

test('all seven real rides expose approved primary vocabulary, separate source totals and optional pinned climbs', () => {
  const simple = model();
  assert.equal(simple.rides.length, 7);
  assert.equal(simple.details, null);
  assert.equal(simple.rides.find(r => r.type === 'Warm-up').label, 'Warm-up');
  assert.equal(simple.active.type, 'Long');
  assert.equal(simple.partner.type, 'Standard');
  assert.match(simple.active.label, /Vicentine Hills/);
  for (const summary of simple.rides) {
    const i = routes.findIndex(r => r.id === summary.identity.routeId);
    const a = entries[i].analysis;
    assert.equal(summary.status, 'ready');
    assert.equal(summary.distanceM, a.distanceM);
    assert.equal(summary.climbingM, a.processedTotals.ascentM);
    assert.equal(summary.basis, analysisRecipe);
    assert.deepEqual(summary.sourceListed, a.sourceTotals.listed);
    assert.equal(summary.analysis, undefined);
    assert.equal(summary.climbs, undefined);
    const detailed = model({active:pin(routes[i]), partner:null, includeDetails:true});
    const detail = detailed.details[0];
    assert.equal(detail.title, 'What is the climbing like?');
    assert.deepEqual(detail.rawTotals, a.rawTotals);
    assert.deepEqual(detail.warnings, a.warnings);
    assert.deepEqual(detail.sourceTotals, a.sourceTotals);
    assert.equal(detail.steepUphillDistanceM,
      a.windows.filter(w => w.gradePercent >= 8).reduce((n,w) => n+w.endM-w.startM, 0));
    assert.equal(detail.climbs.length, a.climbs.length);
    for (const [j, c] of detail.climbs.entries()) {
      assert.deepEqual(c.section, {...a.identity, sectionId:a.climbs[j].id,
        startM:a.climbs[j].startM, endM:a.climbs[j].endM});
      assert.equal(c.gradePercent, a.climbs[j].gradePercent);
      assert.ok(c.steepestMeasured.distanceM > 0);
    }
    const full = a.windows.filter(w => Math.abs(w.endM-w.startM-250) < 1e-7);
    assert.equal(detail.highestFull250m.gradePercent, Math.max(...full.map(w => w.gradePercent)));
  }
  const extreme = simple.rides.find(r => r.warnings.some(w => w.includes('over 25%')));
  assert.ok(extreme, 'real source anomalies remain visible');
});

test('copy is exactly the explicit pair, same-basis, signed and factual; axes ignore inventory and disclosure', () => {
  const result = model(), a = entries[1].analysis, b = entries[2].analysis;
  assert.deepEqual(result.comparison.delta, {
    distanceM:a.distanceM-b.distanceM, ascentM:a.processedTotals.ascentM-b.processedTotals.ascentM,
  });
  assert.match(result.comparison.text, /longer/);
  assert.match(result.comparison.text, /more climbing/);
  assert.match(result.comparison.caveat, /not an extra shared-road segment/);
  assert.doesNotMatch(result.comparison.text, /easy|hard|safe|scenic|suitable/i);
  const reverse = model({active:partner, partner:active});
  assert.match(reverse.comparison.text, /shorter/);
  assert.match(reverse.comparison.text, /less climbing/);
  const expected = comparisonScales([1,2].map(i => comparisonRow(catalog, routes[i].id,
    routes[i].currentRevisionId, entries[i].analysis)));
  assert.deepEqual(result.axes, {...expected, distanceLabel:`Distance: 0–${expected.distanceM/1000} km`,
    elevationLabel:`Elevation: ${expected.lowM}–${expected.highM} m`});
  for (const changed of [
    model({includeDetails:true}), model({entries:[entries[2], entries[1]]}),
    model({catalog:createCatalog({...structuredClone(catalog.data), routes:[...routes].reverse()})}),
  ]) assert.deepEqual(changed.axes, result.axes);
  assert.notDeepEqual(model({active:pin(routes[0]), partner:null}).axes, result.axes);
  const crossDay = model({partner:pin(routes[3])});
  assert.equal(crossDay.comparison.status, 'ready', 'explicit cross-day comparison is allowed');
  assert.equal(crossDay.profiles.length, 2);
});

test('partial, loading, error, same ride and absent selection stay useful without claims or fallback', () => {
  for (const partial of [[], [entries[1]], [entries[1], {...entries[2], status:'error'}]]) {
    const result = model({entries:partial, includeDetails:true});
    assert.equal(result.comparison.text, null);
    assert.equal(result.comparison.delta, null);
    assert.ok(result.comparison.reason);
    assert.equal(result.profiles.length, partial.length ? 1 : 0);
    assert.equal(result.partner.distanceM, null);
  }
  const loading = model({entries:[{...entries[1], status:'loading'}, entries[2]]});
  assert.equal(loading.active.status, 'loading', 'stale value is not used while loading');
  assert.equal(loading.active.distanceM, null);
  for (const partner of [null, active, {...active, revisionId:'old'}]) {
    const result = model({partner});
    assert.equal(result.partner, null);
    assert.equal(result.comparison.status, 'none');
    assert.equal(result.profiles.length, 1);
    assert.equal(result.active.status, 'ready');
  }
  assert.equal(model({active:null, partner:null}).axes, null);
});

test('reject wrong identity, stale/withdrawn pins, incompatible recipes and inconsistent evidence', () => {
  const original = entries[1].analysis;
  const wrong = [
    null, {...original, status:'unsupported'}, {...original, identity:null},
    ...['routeId','revisionId','geometrySha256','recipe'].flatMap(key => [
      {...original, [key]:'wrong'}, {...original, identity:{...original.identity, [key]:'wrong'}},
    ]),
    {...original, recipe:'other', identity:{...original.identity, recipe:'other'}},
    {...original, processedTotals:{...original.processedTotals, basis:'other'}},
    {...original, processedTotals:{...original.processedTotals, ascentM:NaN}},
    {...original, processedTotals:{...original.processedTotals, ascentM:original.processedTotals.ascentM+1}},
    {...original, windows:[]}, {...original, distanceM:Infinity},
  ];
  for (const analysis of wrong) {
    const result = model({entries:[{...entries[1], analysis}, entries[2]], includeDetails:true});
    assert.equal(result.active.status, 'unavailable');
    assert.equal(result.active.distanceM, null);
    assert.equal(result.comparison.text, null);
    assert.ok(result.active.reason);
    assert.equal(result.details[0].climbs, undefined);
  }
  assert.equal(model({active:{...active, revisionId:'stale'}}).active.status, 'unavailable');
  const data = structuredClone(catalog.data), withdrawn = data.routes.find(r => r.id === active.routeId);
  withdrawn.status = 'withdrawn'; withdrawn.currentRevisionId = null; withdrawn.revisions = [];
  data.annotations = data.annotations.filter(a => a.routeId !== withdrawn.id);
  assert.equal(model({catalog:createCatalog(data)}).active.status, 'unavailable');
  const recipeData = structuredClone(catalog.data);
  const revision = recipeData.routes.find(r => r.id === active.routeId).revisions[0];
  revision.profile = {revisionId:revision.id, geometrySha256:revision.geometrySha256, recipe:'other-recipe'};
  assert.equal(model({catalog:createCatalog(recipeData)}).active.status, 'unavailable');
  // A response for another revision never replaces this route's missing state.
  assert.equal(model({entries:[{...entries[1], revisionId:'stale'}, entries[2]]}).active.status, 'loading');
});

// Exact arithmetic fixtures exercise the presentation of already processed
// windows; real verified-byte analyses and climb cards are covered above.
function windowAnalysis(parts) {
  const a = structuredClone(entries[1].analysis);
  let startM = 0, z = 100, ascentM = 0;
  a.windows = parts.map(([length, gradePercent]) => {
    const rise = length*gradePercent/100;
    const w = {startM, endM:startM+length, startElevationM:z, endElevationM:z+rise, gradePercent};
    startM += length; z += rise; ascentM += Math.max(0, rise);
    return w;
  });
  a.distanceM = startM; a.processedTotals = {...a.processedTotals, distanceM:startM, ascentM};
  a.climbs = []; a.warnings = [];
  return a;
}
const withAnalysis = analysis => model({entries:[{...entries[1], analysis}], partner:null, includeDetails:true});

test('8% includes exact boundary and actual tail length, excludes descent; full250 excludes tails and retains extremes', () => {
  const a = windowAnalysis([[250,8], [250,-80], [250,7.99], [75,60]]);
  const result = withAnalysis(a), detail = result.details[0];
  assert.equal(detail.steepUphillDistanceM, 325);
  assert.equal(detail.highestFull250m.gradePercent, 8);
  assert.equal(detail.highestFull250m.distanceM, 250);
  assert.ok(detail.caveats.some(w => w.includes('over 25%')));
  assert.equal(result.profiles[0].samples.at(-1).elevationM, a.windows.at(-1).endElevationM);
  assert.equal(withAnalysis(windowAnalysis([[350,40]])).details[0].highestFull250m, null,
    'the existing recipe may merge its final tail into a longer window; it is not a full250 mean');
  const short = withAnalysis(windowAnalysis([[200,8]])).details[0];
  assert.equal(short.steepUphillDistanceM, 200);
  assert.equal(short.highestFull250m, null);
  assert.match(short.highestFull250mReason, /No full 250 m/);
  for (const grade of [0, -8]) {
    const d = withAnalysis(windowAnalysis([[250,grade], [250,grade]])).details[0];
    assert.equal(d.steepUphillDistanceM, 0);
    assert.equal(d.highestFull250m.gradePercent, grade);
    assert.deepEqual(d.climbs, []);
    assert.match(d.summary, /No sustained climbs/);
  }
  // The actual shared engine also retains a <250 m route as a short window.
  const shortReal = analyzeRoute({...entries[1].analysis.identity, points:[
    {lat:0,lon:0,elevationM:100}, {lat:0,lon:200/6371000*180/Math.PI,elevationM:120},
  ]});
  near(withAnalysis(shortReal).active.distanceM, 200);
  assert.equal(withAnalysis(shortReal).details[0].highestFull250m, null);
});

test('equal and sub-display-unit differences never become zero-more claims; duplicate responses do not multiply rides', () => {
  const a = windowAnalysis([[250,8], [250,8]]);
  const b = {...a, ...entries[2].analysis.identity, identity:{...entries[2].analysis.identity}};
  const pair = [{...entries[1], analysis:a}, {...entries[2], analysis:b}];
  const equal = model({entries:pair});
  assert.match(equal.comparison.text, /same distance/);
  assert.match(equal.comparison.text, /same climbing/);
  assert.doesNotMatch(equal.comparison.text, /0 m more|0.0 km longer/);
  const tiny = windowAnalysis([[250,8], [250.1,8]]);
  const tinyResult = model({entries:[{...entries[1], analysis:tiny}, pair[1]]});
  assert.match(tinyResult.comparison.text, /less than 0.1 km longer/);
  assert.match(tinyResult.comparison.text, /less than 1 m more climbing/);
  assert.deepEqual(model({entries:[...entries, structuredClone(entries[1])]}), model());
  for (const duplicates of [
    [{...entries[1], status:'error'}, ...entries],
    [...entries, {...entries[1], status:'error'}],
  ]) {
    const result = model({entries:duplicates});
    assert.equal(result.active.status, 'unavailable');
    assert.match(result.active.reason, /Conflicting responses/);
    assert.equal(result.comparison.text, null);
  }
});

test('model has no input, catalog, selection or playback mutation, including through returned details', () => {
  const input = {catalog, entries:structuredClone(entries), active:{...active}, partner:{...partner},
    includeDetails:true, playbackChoice:{routeId:'untouched', progress:123}};
  const before = structuredClone({...input, catalog:catalog.data});
  const result = routeOverview(input);
  result.active.sourceListed.gainM = -999;
  result.active.identity.routeId = 'changed';
  result.details[0].sourceTotals.listed.gainM = -999;
  result.details[0].climbs[0].section.startM = -1;
  result.profiles[0].samples[0].elevationM = -999;
  assert.deepEqual({...input, catalog:catalog.data}, before);
});

const gate = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
};
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
async function until(check) {
  for (let i = 0; i < 1000; i++) {
    if (check()) return;
    await tick();
  }
  assert.fail('Expected observable loader progress');
}
// Delay actual approved geometry bytes, not a fake analysis implementation.
function controlledReader({ignoreAbort = false} = {}) {
  const controls = new Map(routes.map(r => [r.id, gate()]));
  const starts = [], reads = [], signals = new Map();
  let inFlight = 0, peak = 0;
  const readAsset = async (path, signal) => {
    assert.ok(files.has(path), 'only an existing first-party pinned asset may be read');
    reads.push(path);
    const route = routes.find(r => r.revisions[0].geometry.path === path);
    if (route) {
      starts.push(route.id); signals.set(route.id, signal);
      inFlight++; peak = Math.max(peak, inFlight);
      const canceled = gate();
      const abort = () => canceled.resolve();
      signal.addEventListener('abort', abort, {once:true});
      try {
        if (ignoreAbort) await controls.get(route.id).promise;
        else await Promise.race([controls.get(route.id).promise, canceled.promise]);
        if (!ignoreAbort) signal.throwIfAborted();
      } finally {
        inFlight--;
        signal.removeEventListener('abort', abort);
      }
    }
    return files.get(path);
  };
  return {readAsset, starts, reads, signals, peak:() => peak,
    allow:r => controls.get(r.id).resolve(),
    allowAll:() => controls.forEach(g => g.resolve())};
}

test('loader: metadata first, selected ready before slow inventory, <=2 loads and explicit preview jumps queue', async t => {
  const io = controlledReader();
  const store = await createRouteOverviewLoader({pack, readAsset:io.readAsset});
  t.after(() => { store.dispose(); io.allowAll(); });
  assert.equal(io.reads.length, 0, 'metadata does not request route assets');
  const snapshots = [];
  const selected = pin(routes[2]);
  const browsing = store.browse({selected, onChange:e => snapshots.push(e)});
  const preview = store.consumer();
  const selectedResult = preview.request(selected);
  assert.equal(browsing.entries().length, 7);
  assert.ok(browsing.entries().every(e => e.status === 'loading'));
  assert.ok(routeOverview({catalog:store.catalog, entries:browsing.entries(), active:selected})
    .rides.every(r => r.label && r.status === 'loading'));
  await until(() => io.starts.length === 2);
  // The shared validator hashes metadata in catalog order before reading bytes;
  // first byte arrival can differ from the order the two loads were started.
  assert.ok(io.starts.includes(selected.routeId), 'selected is in the first two loads, not behind the inventory');
  const urgentRoute = routes.find(r => !io.starts.includes(r.id) && r.id !== selected.routeId);
  const urgent = preview.request(pin(urgentRoute));
  io.allow(routes[2]);
  const result = await selectedResult;
  assert.equal(result.status, 'ready');
  assert.equal(result.analysis.recipe, analysisRecipe);
  assert.equal(io.starts.filter(id => id === selected.routeId).length, 1);
  assert.ok(browsing.entries().some(e => e.status === 'loading'));
  assert.equal(routeOverview({catalog:store.catalog, entries:browsing.entries(), active:selected}).active.status, 'ready');
  await until(() => io.starts.length === 3);
  assert.equal(io.starts[2], urgentRoute.id, 'preview takes the next slot, without preempting live work');
  io.allow(urgentRoute);
  assert.equal((await urgent).status, 'ready');
  assert.ok(browsing.entries().some(e => e.status === 'loading'), 'preview never waits for all routes');
  io.allowAll();
  await until(() => browsing.entries().every(e => e.status === 'ready'));
  assert.equal(io.starts.length, 7);
  assert.equal(io.reads.length, 14, 'each route uses the existing geometry/profile verifier once');
  assert.ok(io.peak() <= 2);
  assert.ok(snapshots.some(es => es.some(e => e.status === 'ready') && es.some(e => e.status === 'loading')));
  const before = io.reads.length;
  const again = store.browse({selected});
  assert.strictEqual((await again.request(selected)).analysis, result.analysis);
  assert.equal(io.reads.length, before, 'repeat browsing and preview share the same verified result');
  assert.ok(Object.isFrozen(result.analysis.windows[0]));
});

test('loader: leaving browsing drops queued work, not a preview-owned fetch; late completions stay detached', async t => {
  const io = controlledReader({ignoreAbort:true});
  const store = await createRouteOverviewLoader({pack, readAsset:io.readAsset});
  t.after(() => { store.dispose(); io.allowAll(); });
  let updates = 0;
  const selected = pin(routes[2]);
  const browse = store.browse({selected, onChange:() => updates++});
  const preview = store.consumer();
  const pending = preview.request(selected);
  await until(() => io.starts.length === 2);
  const other = routes.find(r => io.starts.includes(r.id) && r.id !== selected.routeId);
  browse.dispose();
  const count = updates;
  assert.equal(io.signals.get(selected.routeId).aborted, false);
  assert.equal(io.signals.get(other.id).aborted, true);
  io.allow(routes[2]);
  assert.equal((await pending).status, 'ready');
  io.allow(other);
  await tick(); await tick();
  assert.equal(updates, count, 'even abort-ignoring I/O cannot update the disposed consumer');
  assert.equal(io.starts.length, 2, 'five abandoned queued routes never start');
  assert.equal(io.reads.filter(p => p === other.revisions[0].profile.path).length, 0);
});

test('loader: concurrency bound includes blocked profile verification, not just geometry fetches', async t => {
  const barriers = new Map(routes.map(r => [r.id, gate()]));
  const started = [], profiles = [];
  let browsing, peak = 0;
  const store = await createRouteOverviewLoader({pack, readAsset:async path => {
    const geometry = routes.find(r => r.revisions[0].geometry.path === path);
    if (geometry) {
      started.push(geometry.id);
      const pending = started.filter(id => browsing.entries().find(e => e.routeId === id).status === 'loading');
      peak = Math.max(peak, pending.length);
      assert.ok(pending.length <= 2, 'limit covers the complete load, through analysis publication');
    }
    const profile = routes.find(r => r.revisions[0].profile.path === path);
    if (profile) {
      profiles.push(profile.id);
      await barriers.get(profile.id).promise;
    }
    return files.get(path);
  }});
  t.after(() => { store.dispose(); barriers.forEach(b => b.resolve()); });
  browsing = store.browse({selected:pin(routes[2])});
  await until(() => profiles.length === 2);
  await tick(); await tick();
  assert.equal(started.length, 2, 'fast geometry reads do not free slots while profiles are blocked');
  barriers.get(routes[2].id).resolve();
  assert.equal((await browsing.request(pin(routes[2]))).status, 'ready');
  await until(() => profiles.length === 3);
  barriers.forEach(b => b.resolve());
  await until(() => browsing.entries().every(e => e.status === 'ready'));
  assert.equal(peak, 2);
});

test('loader: independent abort, already-aborted signals, release/partner changes and quick Back', async t => {
  const io = controlledReader();
  const store = await createRouteOverviewLoader({pack, readAsset:io.readAsset});
  t.after(() => { store.dispose(); io.allowAll(); });
  const controller = new AbortController(), selection = pin(routes[0]);
  let staleUpdates = 0;
  const a = store.consumer({signal:controller.signal, onChange:() => staleUpdates++});
  const b = store.consumer();
  const rejected = assert.rejects(a.request(selection), {name:'AbortError'});
  const live = b.request(selection);
  await until(() => io.starts.length === 1);
  controller.abort();
  const before = staleUpdates;
  await rejected;
  assert.equal(io.signals.get(selection.routeId).aborted, false);
  io.allow(routes[0]);
  assert.equal((await live).status, 'ready');
  assert.equal(staleUpdates, before);
  const canceled = store.consumer({signal:controller.signal, onChange:() => assert.fail('aborted callback')});
  await assert.rejects(canceled.request(pin(routes[1])), {name:'AbortError'});
  const changing = store.consumer();
  const oldPartner = assert.rejects(changing.request(pin(routes[1])), {name:'AbortError'});
  changing.release(pin(routes[1])); // queued cancellation, before any asset read
  const newPartner = changing.request(pin(routes[2]));
  io.allow(routes[2]);
  assert.equal((await newPartner).status, 'ready');
  await oldPartner;
  assert.ok(!io.starts.includes(routes[1].id));
  const back = store.browse({selected:selection});
  assert.strictEqual((await back.request(selection)).analysis, (await live).analysis);
  back.dispose();
});

test('loader: ignored abort still occupies a slot; same-pin reentry cannot accept the orphan completion', async t => {
  const io = controlledReader({ignoreAbort:true});
  const store = await createRouteOverviewLoader({pack, readAsset:io.readAsset});
  t.after(() => { store.dispose(); io.allowAll(); });
  const a = store.consumer();
  const p = assert.rejects(a.request(pin(routes[0])), {name:'AbortError'});
  const q = assert.rejects(a.request(pin(routes[1])), {name:'AbortError'});
  await until(() => io.starts.length === 2);
  a.dispose();
  await Promise.all([p,q]);
  const b = store.consumer();
  const fresh = b.request(pin(routes[0]));
  await tick();
  assert.equal(io.starts.length, 2, 'abort-ignoring I/O cannot make room for a third physical load');
  io.allowAll();
  assert.equal((await fresh).status, 'ready');
  assert.equal(io.starts.filter(id => id === routes[0].id).length, 2, 'fresh request, not orphan result');
  assert.ok(io.peak() <= 2);
});

test('loader: corrupt GPX/profile give individual latched errors; only deliberate retry loads again', async t => {
  for (const format of ['geometry','profile']) {
    let broken = true, badReads = 0;
    const revision = routes[0].revisions[0];
    const store = await createRouteOverviewLoader({pack, readAsset:async path => {
      if (path === revision[format].path) {
        badReads++;
        if (broken) return new TextEncoder().encode('corrupt private URL must not leak');
      }
      return files.get(path);
    }});
    t.after(() => store.dispose());
    const browse = store.browse({selected:pin(routes[0])});
    const bad = await browse.request(pin(routes[0]));
    assert.equal(bad.status, 'error');
    assert.match(bad.reason, /Retry/);
    assert.doesNotMatch(bad.reason, /private URL/);
    await until(() => browse.entries().every(e => e.status !== 'loading'));
    assert.equal(browse.entries().filter(e => e.status === 'ready').length, 6);
    const again = store.browse();
    assert.strictEqual(await again.request(pin(routes[0])), bad);
    assert.equal(badReads, 1, 'no retry loop or automatic retry on entry');
    broken = false;
    const stale = assert.rejects(browse.request(pin(routes[0])), {name:'AbortError'});
    const one = browse.request(pin(routes[0]), {retry:true});
    const two = again.request(pin(routes[0]), {retry:true});
    await stale; // cached error must not arrive after its explicit replacement began
    assert.strictEqual((await one).analysis, (await two).analysis);
    assert.equal(badReads, 2);
    assert.equal(again.entries().find(e => e.routeId === routes[0].id).status, 'ready');
  }
});

test('loader: all failures are explicit and settled; all withdrawn metadata needs no asset reads', async t => {
  let attempts = 0;
  const store = await createRouteOverviewLoader({pack, readAsset:async () => {
    attempts++; throw Error('offline');
  }});
  t.after(() => store.dispose());
  const browse = store.browse();
  await until(() => browse.entries().every(e => e.status === 'error'));
  assert.equal(attempts, 7);
  store.browse();
  await tick(); await tick();
  assert.equal(attempts, 7);
  const withdrawn = structuredClone(pack);
  for (const r of withdrawn.catalog.routes) {
    r.currentRevisionId = null; r.revisions = []; r.status = 'withdrawn';
  }
  withdrawn.catalog.annotations = [];
  for (const s of withdrawn.routes) {
    s.revisionId = s.source = s.computed = s.fitEncodedDistanceM = null;
    s.pointCount = s.sourceCueCount = 0;
    for (const k of Object.keys(s.availability)) s.availability[k] = 'withdrawn';
  }
  for (const c of withdrawn.changeReport.changes) {
    c.kind = 'withdrawn'; c.beforeRevisionId = c.afterRevisionId = null;
    c.beforeTotals = c.afterTotals = null; c.annotationsNeedReview = false;
    c.annotationIds = []; c.invalidated = [];
  }
  const empty = await createRouteOverviewLoader({pack:withdrawn, readAsset:() => assert.fail('withdrawn read')});
  t.after(() => empty.dispose());
  assert.ok(empty.browse().entries().every(e => e.status === 'error' && e.reason));
  await assert.rejects(empty.consumer().request(pin(routes[0])), /Current public route/);
});

test('loader: exact geometry/recipe/revision pins, public provenance validation and immutable pack ownership', async t => {
  const input = structuredClone(pack);
  const io = controlledReader();
  const store = await createRouteOverviewLoader({pack:input, readAsset:io.readAsset});
  t.after(() => { store.dispose(); io.allowAll(); });
  input.catalog.events[0].provenance.source = 'mutated after creation';
  const c = store.consumer(), selection = pin(routes[0]);
  io.allowAll();
  const result = await c.request(selection);
  assert.deepEqual(result.analysis.sourceTotals.provenance, pack.catalog.events[0].provenance);
  for (const wrong of [
    {...selection, revisionId:'stale'}, {...selection, geometrySha256:'0'.repeat(64)},
    {...selection, recipe:'other'}, {routeId:selection.routeId},
  ]) await assert.rejects(c.request(wrong), /matching identity/);
  assert.equal(io.starts.length, 1, 'cached availability never authorizes a mismatched pin');
  for (const edit of [
    p => { p.catalog.routes[0].rights.redistribution = 'unknown'; },
    p => { p.catalog.routes[0].revisions[0].provenance.source = 'unbound provenance'; },
    p => { p.catalog.routes[0].revisions[0].geometrySha256 = '0'.repeat(64); },
    p => { p.catalog.routes[0].revisions[0].profile.recipe = 'other'; },
  ]) {
    const invalid = structuredClone(pack); edit(invalid);
    await assert.rejects(createRouteOverviewLoader({pack:invalid, readAsset:() => assert.fail('invalid metadata read')}));
  }
});

// Produce a new valid identity/profile binding around the existing real bytes.
// This mirrors the publisher's identity encoding, not its geometry/parser logic.
function revisedFixture() {
  const next = structuredClone(pack), nextFiles = new Map(files);
  const route = next.catalog.routes.find(r => r.id === routes[0].id), rev = route.revisions[0];
  const summary = next.routes.find(r => r.routeId === route.id), oldId = rev.id;
  rev.provenance.source += ' — revised test provenance';
  const canonical = value => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const identity = {producer:next.producer, recipe:'route-raw-profile-v1', routeId:route.id,
    geometrySha256:rev.geometrySha256, source:summary.source, provenance:rev.provenance, rights:rev.rights};
  const encoded = (canonical(identity)+'\n').replace(/[\u007f-\uffff]/g,
    c => '\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  route.currentRevisionId = rev.id = summary.revisionId = route.id+'-v-'+hash(encoded);
  for (const ref of [rev.geometry, rev.profile, ...rev.downloads]) ref.revisionId = rev.id;
  const profile = JSON.parse(files.get(rev.profile.path));
  profile.revisionId = rev.id;
  const bytes = Buffer.from(JSON.stringify(profile));
  rev.profile.sha256 = hash(bytes); rev.profile.path = `assets/route-profile-${hash(bytes)}.json`;
  nextFiles.set(rev.profile.path, bytes);
  const change = next.changeReport.changes.find(c => c.routeId === route.id);
  Object.assign(change, {kind:'revised', beforeRevisionId:oldId, afterRevisionId:rev.id,
    annotationsNeedReview:true, annotationIds:[], invalidated:['saved-plans','offline-packs','profile','climbs','pois','cues']});
  return {pack:next, readAsset:async path => nextFiles.get(path), selection:pin(route)};
}

test('loader: pack rollover disposes old callbacks/results and never reuses old revision or provenance', async t => {
  const io = controlledReader({ignoreAbort:true});
  const old = await createRouteOverviewLoader({pack, readAsset:io.readAsset});
  t.after(() => { old.dispose(); io.allowAll(); });
  let oldUpdates = 0;
  const owner = old.consumer({onChange:() => oldUpdates++});
  const pending = assert.rejects(owner.request(pin(routes[0])), {name:'AbortError'});
  await until(() => io.starts.length === 1);
  old.dispose();
  const count = oldUpdates;
  const fixture = revisedFixture();
  const next = await createRouteOverviewLoader(fixture);
  t.after(() => next.dispose());
  const current = next.consumer(), result = await current.request(fixture.selection);
  assert.equal(result.status, 'ready');
  assert.equal(result.analysis.revisionId, fixture.selection.revisionId);
  assert.notEqual(result.analysis.revisionId, routes[0].currentRevisionId);
  await assert.rejects(current.request(pin(routes[0])), /Current public route/);
  io.allowAll();
  await pending; await tick(); await tick();
  assert.equal(oldUpdates, count);
  assert.throws(() => old.consumer(), {name:'AbortError'});
  // Same route pin but a different enclosing pack must not reuse source metadata.
  const metadata = structuredClone(pack);
  metadata.catalog.events[0].provenance.source += ' — updated event evidence';
  const third = await createRouteOverviewLoader({pack:metadata, readAsset:async path => files.get(path)});
  t.after(() => third.dispose());
  assert.deepEqual((await third.consumer().request(pin(routes[0]))).analysis.sourceTotals.provenance,
    metadata.catalog.events[0].provenance);
});
