import test from 'node:test';
import assert from 'node:assert/strict';
import { flyoverLimits } from '../js/route-flyover.mjs';
import {
  createTerrainPresentationState, transitionTerrainPresentation, terrainPresentationTiming,
} from '../js/terrain-presentation-state.mjs';

const route = { routeId: 'public-test', revisionId: 'r1', geometrySha256: 'opaque-test-digest' };
function harness() {
  let state = createTerrainPresentationState();
  const actions = [];
  const send = event => {
    const before = structuredClone(state);
    const old = state;
    const result = transitionTerrainPresentation(state, event);
    assert.deepEqual(old, before, 'transition must not mutate its input');
    state = result.state;
    actions.push(...result.actions);
    return result;
  };
  const fence = () => ({ attempt: state.attempt, binding: state.binding,
    identity: state.identity, request: state.request, exposureGeneration: state.exposureGeneration });
  const current = (type, fields = {}) => send({ type, ...fence(), ...fields });
  const tick = now => send({ type: 'tick', now, attempt: state.attempt,
    clockGeneration: state.clockGeneration });
  const advance = ms => tick(state.now + ms);
  const enable = () => send({ type: 'enable', identity: route, request: 1 });
  const ready = () => current('renderer-ready');
  const draw = () => current('draw', { draw: state.draw + 1 });
  const verify = (verified = true) => current('verify', { draw: state.draw,
    verification: state.verification + 1, verified });
  const present = () => current('presented', { draw: state.draw, verification: state.verification });
  const request = () => current('request', { request: state.request + 1 });
  const healthy = () => {
    enable(); ready(); draw(); verify(); advance(1); present();
    current('work', { working: false });
  };
  return { get s() { return state; }, actions, send, current, tick, advance, enable,
    ready, draw, verify, present, request, healthy, fence };
}
const surfaces = h => h.actions.filter(a => a.type === 'select-surface').map(a => a.surface);

test('cold start uses the unchanged 12s bound; marker/quality cannot select terrain', () => {
  assert.equal(flyoverLimits.loadMs, 12000);
  assert.equal(flyoverLimits.coverageMs, 2500);
  const h = harness();
  h.enable();
  h.current('quality', { detail: 'verified' });
  assert.equal(h.draw().accepted, false);
  h.advance(11999);
  assert.equal(h.s.lifecycle, 'initializing');
  h.advance(1);
  assert.equal(h.s.lifecycle, 'failed');
  assert.deepEqual(surfaces(h), []); // Already showing current2D; no redundant switch.
  assert.equal(h.actions.filter(a => a.type === 'release-renderer').length, 1);
  assert.equal(h.ready().accepted, false);
});

test('pending status is delayed exactly 400 active ms; draw success is not presented progress', () => {
  const h = harness();
  h.healthy(); h.request();
  assert.equal(terrainPresentationTiming(h.s).wakeAfterMs, 400);
  h.advance(399);
  assert.equal(terrainPresentationTiming(h.s).updatingPosition, false);
  h.draw(); h.verify();
  assert.equal(h.s.marker, 'verified');
  assert.equal(h.present().accepted, false, 'same-turn acknowledgement is not composition');
  h.advance(1);
  assert.equal(terrainPresentationTiming(h.s).updatingPosition, true);
  assert.equal(h.present().accepted, true);
  assert.equal(terrainPresentationTiming(h.s).updatingPosition, false);
  assert.equal(terrainPresentationTiming(h.s).wakeAfterMs, null);
  assert.equal(h.present().accepted, false, 'progress receipt is single-use');
  assert.deepEqual(surfaces(h), ['terrain']);
});

test('settled recovery fails at exactly 2500 active ms, once, after first presentation', () => {
  const h = harness();
  h.healthy(); h.request(); h.draw(); h.verify(false);
  h.advance(2499);
  assert.equal(h.s.lifecycle, 'active');
  assert.equal(terrainPresentationTiming(h.s).wakeAfterMs, 1);
  h.advance(1);
  assert.equal(h.s.lifecycle, 'failed');
  assert.equal(h.s.marker, 'unavailable');
  for (let i = 0; i < 10; i++) {
    h.advance(1000); h.ready(); h.draw();
    h.current('work', { working: false });
    h.current('bind', { binding: h.s.binding + 1, identity: { ...route, revisionId: 'new' } });
  }
  assert.deepEqual(surfaces(h), ['terrain', 'current2D']);
  assert.equal(h.actions.filter(a => a.type === 'release-renderer').length, 1);
});

test('source/camera churn and rebinds cannot extend the hard load bound', () => {
  const h = harness();
  h.healthy(); h.request();
  for (let i = 0; i < 119; i++) {
    h.current('work', { working: i % 2 === 0 });
    h.draw(); h.verify();
    // A successful GPU draw invalidated before the browser can present it.
    const receipt = { type: 'presented', ...h.s.candidate };
    h.request(); h.advance(100);
    assert.equal(h.send(receipt).accepted, false);
    if (i % 7 === 0) h.current('bind', { binding: h.s.binding + 1,
      identity: { ...route, revisionId: `revision-${i}` } });
    assert.equal(h.s.lifecycle, 'active');
  }
  h.advance(99);
  assert.equal(h.s.outageMs, 11999);
  h.advance(1);
  assert.equal(h.s.lifecycle, 'failed');
  assert.deepEqual(surfaces(h), ['terrain', 'current2D']);
});

test('unpresented successes cannot reset the shorter settled deadline either', () => {
  const h = harness();
  h.healthy(); h.request();
  for (let i = 0; i < 24; i++) {
    h.draw(); h.verify(); h.request(); h.advance(100);
  }
  h.draw(); h.verify(); h.advance(100);
  assert.equal(h.present().accepted, false, 'cannot forgive exhaustion at the boundary');
  assert.equal(h.s.lifecycle, 'failed');
});

for (const stage of ['initializing', 'active']) {
  test(`hidden suspension has no catchup (${stage}), stale callbacks cannot revive proof`, () => {
    const h = harness();
    if (stage === 'active') h.healthy();
    else h.enable();
    h.request(); h.advance(399);
    const oldClock = { type: 'tick', now: 100000, attempt: h.s.attempt,
      clockGeneration: h.s.clockGeneration };
    if (stage === 'active') { h.draw(); h.verify(); }
    const receipt = { type: 'presented', ...h.fence(), draw: Math.max(1, h.s.draw),
      verification: Math.max(1, h.s.verification) };
    h.send({ type: 'visibility', hidden: true });
    assert.equal(h.s.candidate, null);
    assert.equal(h.send(oldClock).accepted, false);
    h.advance(1000000);
    assert.equal(h.s.outageMs, 399);
    assert.equal(terrainPresentationTiming(h.s).wakeAfterMs, null);
    h.send({ type: 'visibility', hidden: false });
    assert.equal(h.send(receipt).accepted, false);
    h.advance(1);
    assert.equal(h.s.outageMs, 400);
    assert.equal(terrainPresentationTiming(h.s).updatingPosition, stage === 'active');
    const budget = stage === 'active' ? flyoverLimits.coverageMs : flyoverLimits.loadMs;
    h.advance(budget - 401);
    assert.equal(h.s.lifecycle, stage);
    h.advance(1);
    assert.equal(h.s.lifecycle, 'failed');
  });
}

for (const mode of ['visibility', 'inspection']) {
  for (const captured of ['before', 'during']) {
    test(`${mode}: rejects verification captured ${captured} suspension, permits fresh same-draw recovery`, () => {
      const h = harness();
      h.healthy(); h.request(); h.advance(25);
      const suspend = value => mode === 'visibility' ?
        h.send({ type: 'visibility', hidden: value }) :
        h.current('inspection', { inspecting: value });
      const capture = () => ({ type: 'verify', ...h.fence(), draw: h.s.draw,
        verification: h.s.verification + 100, verified: true });
      let delayed;
      if (captured === 'before') delayed = capture();
      suspend(true);
      if (captured === 'during') delayed = capture();
      h.advance(10000);
      suspend(false);
      h.advance(25);
      assert.equal(h.s.outageMs, 50, 'suspension must not spend or forgive the budget');
      const before = h.s;
      assert.equal(h.send(delayed).accepted, false, 'undelivered verification is stale too');
      assert.equal(h.s, before);
      assert.equal(h.s.marker, 'pending');
      assert.equal(h.s.candidate, null);
      h.advance(1);
      assert.equal(h.send({ ...delayed, type: 'presented' }).accepted, false);
      assert.equal(h.s.outageMs, 51, 'stale verification/receipt cannot clear recovery');
      assert.equal(h.s.draw, delayed.draw);
      assert.equal(h.s.request, delayed.request);
      assert.equal(h.verify().accepted, true, 'fresh same-draw remeasurement must remain possible');
      const fresh = h.s.candidate;
      assert.notEqual(fresh.exposureGeneration, delayed.exposureGeneration);
      assert.equal(h.s.marker, 'verified');
      assert.equal(h.s.outageMs, 51, 'verification alone is still not progress');
      h.advance(1);
      assert.equal(h.send({ ...fresh, type: 'presented',
        exposureGeneration: delayed.exposureGeneration }).accepted, false);
      assert.equal(h.present().accepted, true);
      assert.equal(h.s.outageMs, null);
      assert.equal(h.send(delayed).accepted, false, 'higher stale sequence cannot supersede fresh proof');
      assert.equal(h.s.marker, 'verified');
      assert.deepEqual(surfaces(h), ['terrain']);
    });
  }
}

test('manual/offscreen inspection freezes rather than resets recovery; detail is orthogonal', () => {
  const h = harness();
  h.healthy();
  h.current('quality', { detail: 'warning' });
  h.advance(50000);
  assert.equal(h.s.lifecycle, 'active');
  assert.equal(h.s.outageMs, null);
  assert.equal(h.s.marker, 'verified');
  h.request(); h.advance(1000);
  h.current('inspection', { inspecting: true });
  h.advance(50000);
  h.current('quality', { detail: 'verified' });
  assert.equal(h.s.marker, 'unavailable');
  assert.equal(h.s.outageMs, 1000);
  assert.equal(terrainPresentationTiming(h.s).updatingPosition, false);
  h.current('inspection', { inspecting: false });
  h.advance(1499);
  assert.equal(h.s.lifecycle, 'active');
  h.advance(1);
  assert.equal(h.s.lifecycle, 'failed');
});

test('base-renderer readiness and binding do not restart cold first-presentation recovery', () => {
  const h = harness();
  h.enable(); h.advance(2000); h.ready();
  h.current('work', { working: false });
  h.advance(2500);
  assert.equal(h.s.lifecycle, 'active', 'initial settled grace needs a prior presented marker');
  h.current('bind', { binding: h.s.binding + 1, identity: { ...route, revisionId: 'r2' } });
  h.draw(); h.verify(); h.request();
  h.advance(7499);
  assert.equal(h.s.outageMs, 11999);
  assert.equal(h.s.lifecycle, 'active');
  h.advance(1);
  assert.equal(h.s.lifecycle, 'failed');
  assert.deepEqual(surfaces(h), ['terrain', 'current2D']);
});

test('hidden readiness requires a visible check; fatal errors still latch hidden or manual', () => {
  const h = harness();
  h.enable();
  h.send({ type: 'visibility', hidden: true });
  assert.equal(h.ready().accepted, false);
  h.advance(20000);
  h.send({ type: 'visibility', hidden: false });
  assert.equal(h.s.lifecycle, 'initializing');
  assert.equal(h.ready().accepted, true);
  for (const mode of ['hidden', 'inspection']) {
    const p = harness();
    p.healthy();
    if (mode === 'hidden') p.send({ type: 'visibility', hidden: true });
    else p.current('inspection', { inspecting: true });
    p.current('renderer-failed');
    assert.equal(p.s.lifecycle, 'failed');
    assert.deepEqual(surfaces(p), ['terrain', 'current2D']);
  }
});

test('full identity, attempt, binding, request, draw and verification fence all proof receipts', () => {
  const h = harness();
  h.healthy(); h.request(); h.draw(); h.verify(); h.advance(1);
  const good = { type: 'presented', ...h.s.candidate };
  const bad = [
    { attempt: h.s.attempt - 1 }, { binding: h.s.binding - 1 },
    { request: h.s.request - 1 }, { draw: h.s.draw - 1 },
    { verification: h.s.verification - 1 },
    { exposureGeneration: h.s.exposureGeneration + 1 },
    ...Object.keys(route).map(k => ({ identity: { ...route, [k]: 'other' } })),
  ];
  for (const patch of bad) {
    const before = h.s;
    assert.equal(h.send({ ...good, ...patch }).accepted, false);
    assert.equal(h.s, before);
    assert.equal(h.current('verify', { draw: h.s.draw, verification: h.s.verification + 1,
      verified: true, ...patch }).accepted, false);
  }
  assert.equal(h.send(good).accepted, true);
  h.request(); h.draw(); h.verify();
  const superseded = { type: 'presented', ...h.s.candidate };
  h.verify(false); h.verify(true); h.advance(1);
  assert.equal(h.send(superseded).accepted, false, 'same draw needs a new verification receipt');
  assert.equal(h.present().accepted, true);
});

test('explicit-only retry, off/on and exit/reentry; late events after disposal are inert', () => {
  for (const [terminal, recovery] of [
    ['renderer-failed', 'retry'], ['disable', 'enable'], ['exit', 'enter'],
  ]) {
    const h = harness();
    h.healthy();
    const old = h.fence(), attempt = h.s.attempt;
    if (terminal === 'renderer-failed') h.current(terminal);
    else h.send({ type: terminal });
    for (const type of ['renderer-ready', 'work', 'quality', 'draw', 'verify']) {
      assert.equal(h.send({ type, ...old, working: false, detail: 'verified',
        draw: 100, verification: 100, verified: true }).accepted, false);
    }
    assert.equal(h.current('bind', { binding: 100 }).accepted, false);
    h.send({ type: recovery, identity: route, request: 1 });
    assert.equal(h.s.attempt, attempt + 1);
    assert.equal(h.s.lifecycle, 'initializing');
    assert.equal(h.send({ type: 'renderer-ready', ...old }).accepted, false);
    h.ready();
    assert.deepEqual(surfaces(h), ['terrain', 'current2D', 'terrain']);
    assert.equal(h.send({ type: 'retry', identity: route, request: 1 }).accepted, false);
  }
});

test('generated transient traces cannot oscillate; successful composed frames renew recovery', () => {
  for (let seed = 1; seed <= 20; seed++) {
    let random = seed;
    const h = harness();
    h.healthy();
    for (let i = 0; i < 80; i++) {
      random = (random * 1664525 + 1013904223) >>> 0;
      h.request(); h.draw(); h.verify((random & 1) === 1);
      h.current('quality', { detail: (random & 2) ? 'warning' : 'verified' });
      h.advance(10);
      if (i % 10 === 9) { h.verify(); h.advance(1); h.present(); }
      assert.equal(h.s.lifecycle, 'active');
      assert.deepEqual(surfaces(h), ['terrain']);
    }
  }
});

for (const order of ['owner-first', 'renderer-first']) {
  test(`healthy handoff exposes current markers under ${order} RAF order`, () => {
    const h = harness();
    h.healthy();
    let receipts = 0;
    for (let frame = 0; frame < 200; frame++) {
      // Shared start-of-frame checkpoint, before either callback mutates pose.
      h.advance(16);
      if (h.present().accepted) receipts++;
      if (order === 'renderer-first') { h.draw(); h.verify(); }
      h.request();
      assert.equal(h.s.marker, 'pending');
      if (order === 'owner-first') h.draw();
      // Adapter synchronously remeasures CURRENT marker against ACTUAL drawn
      // ink at owner handoff, even if no new draw follows in this RAF batch.
      h.verify();
      assert.equal(h.s.marker, 'verified');
      assert.equal(h.s.candidate.request, h.s.request);
      // Browser composition opportunity occurs here; no intervening invalidation.
    }
    assert.equal(receipts, 199);
    assert.equal(h.s.lifecycle, 'active', 'not permanent hiding or timed-out playback');
    assert.deepEqual(surfaces(h), ['terrain']);
  });
}

test('bad inputs throw, proof cannot be manufactured, payloads are not retained', () => {
  const h = harness();
  assert.throws(() => createTerrainPresentationState(NaN), /time/);
  assert.throws(() => h.send({ type: 'enable', request: 1, identity: { routeId: 'x' } }), /identity/);
  assert.throws(() => h.send({ type: 'invent-proof' }), /Unknown/);
  h.enable(); h.ready();
  assert.throws(() => h.current('request', { request: NaN }), /sequences/);
  assert.throws(() => h.current('work', { working: 'false' }), /boolean/);
  assert.throws(() => h.current('quality', { detail: 'good-enough' }), /detail/);
  assert.throws(() => h.tick(-1), /time/);
  h.advance(10);
  assert.throws(() => h.tick(9), /backwards/);
  assert.equal(h.current('verify', { draw: 1, verification: 1, verified: true }).accepted, false);
  assert.equal(h.s.marker, 'pending');
  h.current('bind', { binding: h.s.binding + 1, identity: { ...route, coordinates: [123, 45] },
    url: 'private-placeholder', payload: { secret: 'placeholder' } });
  h.draw(); h.verify();
  assert.throws(() => h.current('verify', { draw: h.s.draw,
    verification: h.s.verification + 1, verified: true, exposureGeneration: undefined }),
  /Exposure generation/);
  assert.deepEqual(Object.keys(h.s.identity).sort(), Object.keys(route).sort());
  assert.doesNotMatch(JSON.stringify(h.s), /coordinates|private-placeholder|payload|secret/);
  const input = h.s;
  const proof = transitionTerrainPresentation(input, { type: 'verify', ...h.fence(),
    draw: input.draw, verification: input.verification + 1, verified: true }).state.candidate;
  proof.identity.routeId = 'external-mutation';
  assert.equal(input.identity.routeId, route.routeId);
});
