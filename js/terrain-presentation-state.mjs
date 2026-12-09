// Pure policy only. The existing owner supplies time and performs effects.
import { flyoverLimits } from './route-flyover.mjs';

const live = s => s.lifecycle === 'initializing' || s.lifecycle === 'active';
const identityKeys = ['routeId', 'revisionId', 'geometrySha256'];
const integer = n => Number.isSafeInteger(n) && n >= 0;
function requireValue(ok, message) {
  if (!ok) throw new TypeError(message);
}
function identity(value) {
  requireValue(value && identityKeys.every(k => typeof value[k] === 'string' && value[k].length),
    'Full opaque route identity required');
  return Object.fromEntries(identityKeys.map(k => [k, value[k]]));
}
function sameIdentity(a, b) {
  return a && b && identityKeys.every(k => a[k] === b[k]);
}
const following = s => s.lifecycle === 'active' && !s.inspecting;
const counting = s => live(s) && !s.hidden &&
  (s.lifecycle === 'initializing' || !s.inspecting);
const exhausted = s => s.outageMs !== null &&
  (s.outageMs >= flyoverLimits.loadMs ||
    s.everPresented && s.settledMs >= flyoverLimits.coverageMs);

export function createTerrainPresentationState(now = 0) {
  requireValue(Number.isFinite(now) && now >= 0, 'Finite monotonic time required');
  return {
    lifecycle: 'disabled', marker: 'unavailable', detail: 'unknown',
    attempt: 0, binding: 0, identity: null, request: 0, draw: 0, verification: 0,
    exposureGeneration: 0,
    candidate: null, hidden: false, inspecting: false, working: true,
    now, clockGeneration: 0, outageMs: null, settledMs: 0, everPresented: false,
  };
}

// Timer/status projection, not another timer or scheduler. A zero delay means
// the owner must dispatch tick now; null means there is no active deadline.
export function terrainPresentationTiming(s) {
  const updatingPosition = following(s) && !s.hidden && s.outageMs !== null &&
    s.outageMs >= 400;
  if (!counting(s) || s.outageMs === null)
    return { updatingPosition, wakeAfterMs: null };
  const delays = [flyoverLimits.loadMs - s.outageMs];
  if (s.everPresented && !s.working) delays.push(flyoverLimits.coverageMs - s.settledMs);
  if (following(s) && s.outageMs < 400) delays.push(400 - s.outageMs);
  return { updatingPosition, wakeAfterMs: Math.max(0, Math.min(...delays)) };
}

/**
 * Dispatch tick before inputs at each elapsed-time boundary. All other events
 * are synchronous at that sampled time. See docs/route-flyover.md for fencing,
 * composition acknowledgement and the adapter/owner RAF handoff.
 */
export function transitionTerrainPresentation(previous, event) {
  requireValue(event && typeof event.type === 'string', 'Event type required');
  const s = { ...previous };
  const actions = [];
  const result = accepted => ({ state: accepted ? s : previous, actions, accepted });
  const pending = () => {
    s.candidate = null;
    s.marker = live(s) && !s.inspecting ? 'pending' : 'unavailable';
    if (live(s)) s.outageMs ??= 0;
  };
  const select = surface => actions.push({ type: 'select-surface', surface });
  const stop = lifecycle => {
    const wasActive = s.lifecycle === 'active';
    const wasLive = live(s);
    s.lifecycle = lifecycle;
    s.marker = 'unavailable';
    s.candidate = null;
    s.clockGeneration++;
    if (wasActive) select('current2D');
    if (wasLive) actions.push({ type: 'release-renderer', attempt: s.attempt });
  };
  const fence = () => {
    for (const k of ['attempt', 'binding', 'request'])
      requireValue(integer(event[k]), `${k} sequence required`);
    const route = identity(event.identity);
    return live(s) && event.attempt === s.attempt && event.binding === s.binding &&
      event.request === s.request && sameIdentity(route, s.identity);
  };

  switch (event.type) {
    // These intents alone create attempts. Rebinding never does.
    case 'enable':
    case 'enter':
    case 'retry': {
      const route = identity(event.identity);
      requireValue(integer(event.request), 'request sequence required');
      const allowed = event.type === 'retry' ? s.lifecycle === 'failed' :
        event.type === 'enter' ? s.lifecycle === 'disposed' : s.lifecycle === 'disabled';
      if (!allowed) return result(false);
      s.attempt++;
      s.binding++;
      s.identity = route;
      s.request = event.request;
      s.draw = 0;
      s.verification = 0;
      s.lifecycle = 'initializing';
      s.marker = 'pending';
      s.detail = 'unknown';
      s.candidate = null;
      s.inspecting = false;
      s.working = true;
      s.outageMs = 0;
      s.settledMs = 0;
      s.everPresented = false;
      s.clockGeneration++;
      actions.push({ type: 'start-renderer', attempt: s.attempt });
      break;
    }
    case 'disable':
    case 'exit': {
      const target = event.type === 'disable' ? 'disabled' : 'disposed';
      if (s.lifecycle === target) return result(false);
      stop(target);
      break;
    }
    case 'tick': {
      requireValue(integer(event.attempt) && integer(event.clockGeneration),
        'Clock attempt and generation required');
      requireValue(Number.isFinite(event.now) && event.now >= 0, 'Finite time required');
      if (event.attempt !== s.attempt || event.clockGeneration !== s.clockGeneration)
        return result(false);
      requireValue(event.now >= s.now, 'Time cannot run backwards');
      const elapsed = event.now - s.now;
      s.now = event.now;
      if (counting(s) && s.outageMs !== null) {
        s.outageMs += elapsed;
        if (s.everPresented && !s.working) s.settledMs += elapsed;
        if (exhausted(s)) stop('failed');
      }
      break;
    }
    case 'visibility':
      requireValue(typeof event.hidden === 'boolean', 'hidden boolean required');
      if (s.hidden === event.hidden) return result(false);
      s.hidden = event.hidden;
      s.clockGeneration++;
      s.exposureGeneration++;
      // Neither pre-hide candidates nor cancelled hidden callbacks are proof.
      pending();
      break;
    case 'bind': {
      requireValue(integer(event.attempt) && integer(event.binding) && integer(event.request),
        'Binding sequences required');
      const route = identity(event.identity);
      if (!live(s) || event.attempt !== s.attempt || event.binding <= s.binding)
        return result(false);
      s.binding = event.binding;
      s.identity = route;
      s.request = event.request;
      s.detail = 'unknown';
      s.working = true;
      s.settledMs = 0;
      s.clockGeneration++;
      pending(); // Keep the current outage and attempt, even across routes.
      break;
    }
    case 'request': {
      requireValue(integer(event.attempt) && integer(event.binding) && integer(event.request),
        'Request sequences required');
      const route = identity(event.identity);
      if (!live(s) || event.attempt !== s.attempt || event.binding !== s.binding ||
          !sameIdentity(route, s.identity) || event.request <= s.request) return result(false);
      s.request = event.request;
      pending();
      break;
    }
    case 'renderer-ready':
    case 'renderer-failed':
    case 'work':
    case 'inspection':
    case 'quality':
    case 'draw':
    case 'verify':
    case 'presented': {
      if (!fence()) return result(false);
      if (event.type === 'renderer-ready') {
        if (s.lifecycle !== 'initializing' || s.hidden) return result(false);
        s.lifecycle = 'active';
        select('terrain'); // Base renderer usable, NOT a marker/quality verdict.
      } else if (event.type === 'renderer-failed') {
        stop('failed');
      } else if (event.type === 'work') {
        requireValue(typeof event.working === 'boolean', 'working boolean required');
        s.working = event.working;
        if (s.working) s.settledMs = 0;
      } else if (event.type === 'inspection') {
        requireValue(typeof event.inspecting === 'boolean', 'inspection boolean required');
        if (s.inspecting === event.inspecting) return result(false);
        s.inspecting = event.inspecting;
        s.exposureGeneration++;
        pending(); // Freeze, do not forgive, an existing outage during inspection.
      } else if (event.type === 'quality') {
        requireValue(['unknown', 'verified', 'warning'].includes(event.detail), 'Invalid detail');
        s.detail = event.detail; // Never proof, progress, or renderer failure.
      } else {
        requireValue(integer(event.draw) && event.draw > 0, 'Positive draw sequence required');
        if (s.hidden || s.lifecycle !== 'active') return result(false);
        if (event.type === 'draw') {
          if (event.draw <= s.draw) return result(false);
          s.draw = event.draw;
          pending();
        } else {
          if (event.draw !== s.draw || s.inspecting) return result(false);
          // Capture at measurement time, not delivery: hide/show and inspection
          // can invalidate undelivered verification without changing the draw.
          requireValue(integer(event.exposureGeneration), 'Exposure generation required');
          if (event.exposureGeneration !== s.exposureGeneration) return result(false);
          requireValue(integer(event.verification) && event.verification > 0,
            'Positive verification sequence required');
          if (event.type === 'verify') {
            requireValue(typeof event.verified === 'boolean', 'verified boolean required');
            if (event.verification <= s.verification) return result(false);
            s.verification = event.verification;
            pending();
            if (event.verified) {
              s.marker = 'verified';
              s.candidate = { attempt: s.attempt, binding: s.binding,
                identity: { ...s.identity }, request: s.request,
                exposureGeneration: s.exposureGeneration,
                draw: s.draw, verification: s.verification, at: s.now };
            }
          } else {
            if (!s.candidate || event.verification !== s.candidate.verification ||
                s.now <= s.candidate.at || exhausted(s)) return result(false);
            // Acknowledge once, only after a composition opportunity survived.
            s.candidate = null;
            s.everPresented = true;
            s.outageMs = null;
            s.settledMs = 0;
          }
        }
      }
      break;
    }
    default:
      throw new TypeError(`Unknown terrain presentation event: ${event.type}`);
  }
  return result(true);
}
