import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readRoutePack } from '../tools/route-pack.mjs';
import { createAnalysisStore } from '../js/trip-planner.mjs';
import { createCatalog } from '../js/route-catalog.mjs';
import { analysisRecipe, analyzeRoute } from '../js/route-analysis.mjs';
import { comparisonRow, comparisonScales } from '../js/route-comparison.mjs';
import { routeOverview } from '../js/route-overview-model.mjs';

const {pack} = await readRoutePack('.');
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
