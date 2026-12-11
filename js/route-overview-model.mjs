// Presentation only. Callers supply the public catalog and verified analyses;
// this module neither loads bytes nor changes selection, playback or preferences.
import { analysisRecipe } from './route-analysis.mjs';
import { comparisonRow, comparisonScales, profileSamples, variantDelta } from './route-comparison.mjs';

const km = m => (m / 1000).toFixed(1);
const metres = m => Math.round(m).toLocaleString('en-GB');
const finite = Number.isFinite;
const near = (a, b) => finite(a) && finite(b) && Math.abs(a-b) < 1e-7;
const pin = route => ({routeId:route.id, revisionId:route.currentRevisionId});
const unavailable = 'Analysis unavailable; no substitute numbers are shown.';

function analysisProblem(a, revision, selection) {
  if (a?.status !== 'supported') return unavailable;
  for (const [key, value] of Object.entries({...selection, geometrySha256:revision.geometrySha256, recipe:analysisRecipe})) {
    if (a[key] !== value || a.identity?.[key] !== value)
      return 'Analysis identity or method does not match this route revision.';
  }
  if (a.schemaVersion !== 1 || a.processedTotals?.basis !== analysisRecipe ||
      a.units?.distance !== 'm' || a.units?.elevation !== 'm' || a.units?.grade !== 'percent' ||
      a.distanceSemantics !== revision.distanceSemantics ||
      [revision.profile, revision.climbs].some(ref => ref?.recipe && ref.recipe !== analysisRecipe))
    return 'Analysis method does not match the catalog revision.';
  if (!finite(a.distanceM) || a.distanceM <= 0 || !finite(a.processedTotals.ascentM) ||
      a.processedTotals.ascentM < 0 || !Array.isArray(a.windows) || !a.windows.length ||
      !Array.isArray(a.climbs) || !Array.isArray(a.warnings))
    return 'Distance or climbing evidence is incomplete.';
  let end = 0, height, ascent = 0;
  for (const w of a.windows) {
    if (!near(w.startM, end) || !finite(w.endM) || w.endM <= w.startM ||
        !finite(w.startElevationM) || !finite(w.endElevationM) ||
        (height !== undefined && !near(w.startElevationM, height)) ||
        !near(w.gradePercent, 100*(w.endElevationM-w.startElevationM)/(w.endM-w.startM)))
      return 'Processed profile evidence is inconsistent.';
    ascent += Math.max(0, w.endElevationM-w.startElevationM);
    end = w.endM; height = w.endElevationM;
  }
  if (!near(end, a.distanceM) || !near(ascent, a.processedTotals.ascentM) ||
      !near(a.processedTotals.distanceM, a.distanceM))
    return 'Processed totals and profile do not agree.';
  return null;
}

function ride(catalog, selection, entries) {
  const route = catalog.data.routes.find(r => r.id === selection?.routeId);
  const variant = catalog.data.variants.find(v => v.id === route?.variantId);
  const name = route?.name.replace(/^D\d+[LS]?[_ ]/, '').replaceAll('_', ' ') ?? 'Unavailable ride';
  const type = variant?.name === 'long' ? 'Long' : variant?.name === 'short' ? 'Standard' :
    variant?.name === 'warm-up' ? 'Warm-up' : variant?.name ?? '';
  const summary = {identity:selection ? {...selection} : null, name, type,
    label:name + (type && type !== 'Warm-up' ? ` · ${type}` : ''),
    status:'unavailable', reason:null, distanceM:null, climbingM:null, basis:null,
    fact:null, sourceListed:null, warnings:[]};
  const fail = reason => ({summary:{...summary, reason}, row:null});
  if (!route || !selection.revisionId || route.currentRevisionId !== selection.revisionId)
    return fail('Route revision changed or is unavailable; no replacement selected.');
  let bundle;
  try { bundle = catalog.resolve(selection.routeId, selection.revisionId); }
  catch { return fail('Route/revision withdrawn or unavailable; no replacement selected.'); }
  const matches = entries.filter(e => e.routeId === selection.routeId && e.revisionId === selection.revisionId);
  const entry = matches[0];
  // Repeated delivery of the same response is harmless; conflicting responses
  // cannot be resolved by arrival order. The loader must supply one current state.
  if (matches.some(e => e.status !== entry.status ||
      (e.analysis !== entry.analysis && JSON.stringify(e.analysis) !== JSON.stringify(entry.analysis))))
    return fail('Conflicting responses for this revision; reload its verified analysis.');
  if (!entry || entry.status === 'loading') return {row:null, summary:{...summary,
    status:'loading', reason:'Loading distance & climbing…'}};
  if (entry.status !== 'ready') return fail(unavailable);
  const a = entry.analysis, problem = analysisProblem(a, bundle.revision, selection);
  if (problem) return fail(problem);
  const row = comparisonRow(catalog, selection.routeId, selection.revisionId, a);
  if (row.status !== 'supported') return fail(row.reason);
  const warnings = [];
  if (a.windows.some(w => Math.abs(w.gradePercent) > 25))
    warnings.push('Elevation needs caution: this source includes a gradient over 25%. Do not treat it as a verified road gradient.');
  if (a.warnings.some(w => w.code === 'sparse-interval'))
    warnings.push('Some GPS points are widely spaced; short features may be missed.');
  return {row, summary:{...summary, identity:{...a.identity}, status:'ready', reason:null,
    distanceM:row.distanceM, climbingM:row.ascentM, basis:row.recipe,
    fact:`${name} covers ${km(row.distanceM)} km of the published route.`,
    sourceListed:structuredClone(a.sourceTotals?.listed ?? null), warnings}};
}

function difference(active, partner) {
  // The shared variant helper also checks the same-day relation. Other explicit
  // pairs use the same verified recipe, not an inferred shared-road segment.
  const delta = variantDelta(partner.row, active.row) ?? {
    distanceM:active.row.distanceM-partner.row.distanceM,
    ascentM:active.row.ascentM-partner.row.ascentM,
  };
  const d = delta.distanceM, g = delta.ascentM;
  const distance = d === 0 ? 'the same distance' :
    `${Math.abs(d) < 50 ? 'less than 0.1' : km(Math.abs(d))} km ${d < 0 ? 'shorter' : 'longer'}`;
  const climbing = g === 0 ? 'the same climbing' :
    `${Math.abs(g) < .5 ? 'less than 1' : metres(Math.abs(g))} m ${g < 0 ? 'less' : 'more'} climbing`;
  const text = d === 0 ?
    `${active.summary.label} covers the same distance as ${partner.summary.label}, with ${climbing}.` :
    `${active.summary.label} is ${distance} than ${partner.summary.label}, with ${climbing}.`;
  return {status:'ready', reason:null, delta, text,
    caveat:'That is a whole-ride difference, not an extra shared-road segment.'};
}

function detail({row, summary}) {
  if (!row) return {identity:summary.identity, status:summary.status, reason:summary.reason};
  const a = row.analysis;
  const section = (id, w) => ({...a.identity, sectionId:id, startM:w.startM, endM:w.endM});
  const peak = windows => windows.reduce((best, w) => !best || w.gradePercent > best.gradePercent ? w : best, null);
  const measured = w => w ? {gradePercent:w.gradePercent, distanceM:w.endM-w.startM,
    section:section(`window-${a.windows.indexOf(w)+1}`, w)} : null;
  const full = a.windows.filter(w => near(w.endM-w.startM, 250));
  const gain = a.climbs.reduce((n, c) => n+c.ascentM, 0);
  const longest = a.climbs.reduce((best, c) => !best || c.distanceM > best.distanceM ? c : best, null);
  return {identity:{...a.identity}, status:'ready', reason:null, title:'What is the climbing like?',
    summary:longest ?
      `${a.climbs.length} measured climb${a.climbs.length === 1 ? ' accounts' : 's account'} for ${metres(gain)} m of the ride’s ${metres(row.ascentM)} m climbing; the rest comes from smaller rises. The longest starts ${km(longest.startM)} km into the ride and lasts ${km(longest.distanceM)} km.` :
      `No sustained climbs meet this method’s threshold. The ride still has ${metres(row.ascentM)} m of climbing from smaller rises.`,
    steepUphillDistanceM:a.windows.filter(w => w.gradePercent >= 8).reduce((n,w) => n+w.endM-w.startM, 0),
    steepUphillLabel:'Measured at 8% uphill or steeper',
    highestFull250m:measured(peak(full)),
    highestFull250mLabel:'Highest full 250 m mean gradient',
    highestFull250mReason:full.length ? null : 'No full 250 m window is available.',
    climbs:a.climbs.map((c, i) => ({label:`Climb ${i+1}`, section:section(c.id, c),
      startM:c.startM, endM:c.endM, distanceM:c.distanceM, ascentM:c.ascentM, gradePercent:c.gradePercent,
      steepestMeasured:measured(peak(a.windows.filter(w => w.startM >= c.startM && w.endM <= c.endM)))})),
    sourceTotals:structuredClone(a.sourceTotals), rawTotals:structuredClone(a.rawTotals),
    warnings:structuredClone(a.warnings), caveats:[...summary.warnings],
    method:'Processed distance windows, not verified road gradients. Climb thresholds: at least 500 m, 30 m ascent and 3% average. Tail windows retain their actual length; no extra smoothing.'};
}

/**
 * entries: [{routeId, revisionId, status:'loading'|'error'|'ready', analysis?}].
 * active/partner are explicit {routeId, revisionId} pins. No automatic fallback
 * or partner selection. includeDetails is disclosure only, never an axis input.
 */
export function routeOverview({catalog, entries = [], active, partner = null, includeDetails = false}) {
  const inventory = catalog.data.routes.map(r => ride(catalog, pin(r), entries));
  const selected = ride(catalog, active, entries);
  const same = partner && partner.routeId === active?.routeId;
  const other = partner && !same ? ride(catalog, partner, entries) : null;
  const pair = [selected, other].filter(Boolean);
  const rows = pair.map(r => r.row).filter(Boolean);
  const scale = comparisonScales(rows);
  const comparison = !other ? {status:'none', reason:same ?
    'Choose a different comparison ride.' : 'Choose a ride to compare.', text:null, delta:null} :
    !selected.row || !other.row ? {status:'unavailable',
      reason:!selected.row ? selected.summary.reason : other.summary.reason, text:null, delta:null} :
      difference(selected, other);
  return {
    rides:inventory.map(r => r.summary), active:selected.summary, partner:other?.summary ?? null, comparison,
    axes:scale ? {...scale, distanceLabel:`Distance: 0–${scale.distanceM/1000} km`,
      elevationLabel:`Elevation: ${scale.lowM}–${scale.highM} m`} : null,
    profiles:rows.map(r => ({identity:{...r.analysis.identity}, samples:profileSamples(r.analysis)})),
    details:includeDetails ? pair.map(detail) : null,
  };
}
