# Shared route time and effort · kotr27-800.14

`js/route-time.mjs` adapts the revision-bound
[route-analysis snapshot](route-analysis.md) to the **existing** physics solver
in `js/ascent-estimator.mjs`. It does not import raw tracks, correct elevation,
persist rider values, fetch anything, or estimate from source-listed gain.
Geometry support and physics-domain support are distinct.

## Reusable contract

```js
import { estimateRouteTime, routeTimeAtDistance } from './js/route-time.mjs';
import { createRouteClock } from './js/ride-clock.mjs';

// analysis comes from loadRouteAnalysis with a verified pack and explicit revision.
const result = estimateRouteTime(analysis, {
  scenario: 'steady', riderKg: 75, bikeKitKg: 12, ftpW: 220,
  stops: [{chapterId: analysis.chapters[0].id, seconds: 300}],
});
if (result.status === 'available') {
  const tripSummary = result.total;
  const chapterSummary = result.chapters[0];
  const distanceSeek = routeTimeAtDistance(result, 1000);
  const clock = createRouteClock(result);
  const marker = clock.atSecond(600);
}
```

Default options are `steady`, fictional 75 kg rider, 12 kg bike/kit, 220 W FTP,
and **no stops**. `assumptions.defaultedInputs` identifies each omitted rider
value; explicit `undefined`, strings, invalid containers and unknown keys do
not become defaults. No preferences/storage contract is changed.

An available result is deeply frozen, with:

- `schemaVersion: 1`, `model: route-time-steady-windows-v1`, the analysis
  `identity` (route/revision/hash/recipe/annotation revision), and `distanceM`;
- `elevationBasis: route-distance-windows-250m-v1`, actual `assumptions`,
  including watts, constants, resolved fraction, defaulted inputs and caveats;
- ordered `chapters`: ID, kind, endpoints, `movingSeconds`, `pedalWorkKJ`,
  `stopSeconds`, `elapsedSeconds`, entry `arrivalSeconds`/`departureSeconds`,
  and `cumulative` moving/work/stops/elapsed through that chapter;
- `intervals`: the original processed windows plus explicit stopped intervals,
  with unrounded source-second boundaries and cumulative moving/work prefixes;
- `total`: `movingSeconds`, `pedalWorkKJ`, `stopSeconds`, `elapsedSeconds`.

Trip summaries read `total`, chapter views read `chapters`, distance-based
pace/flyover views use `routeTimeAtDistance`, and the clock consumes those same
intervals. None re-solves physics. Keep this snapshot, not independently
rounded display rows. Cache only by full identity, model, rider inputs,
scenario/fraction and stops. All Day must be resolved on the **whole route**;
do not rerun its heuristic separately for each chapter.

The estimator sums windows inside each chapter, then chapters into totals.
Moving time and pedal work reconcile **exactly** with `estimateEffort` at the
same inputs. Elapsed is cumulative moving plus cumulative stops, not a sum
of independently rounded chapter elapsed figures. IEEE-754 regrouping may
differ in the last bits; preserve this summation order. The analysis's
separately summed distance is checked within `1e-8 m`; exact window/chapter
coverage is still required. This is floating-point tolerance, not GPS accuracy.

`routeTimeAtDistance(result, metres)` returns cumulative metrics and identity.
At a stop distance it selects **arrival**, not an arbitrary time within the
pause. The finish returns exact totals. Invalid/out-of-range queries return
an explicit unavailable state, not a clamped position.

`createRouteClock(result)` returns `status`, `identity`, `finishSeconds` and
`atSecond(n)`. Finite times clamp to `[0, finishSeconds]`; other values return
`null`. Positions interpolate processed distance/elevation, not GPS readings.
Intervals are half-open: arrival is stopped, departure moving; finish and
later are finished. An unavailable estimate yields an unavailable clock.
These adapters accept the model result, not arbitrary serialized timelines.

Stops use `{chapterId, seconds}` at **chapter entry**, including route start.
At most 1,000 unique current-chapter stops; each and their total are bounded
to 0–86,400 finite seconds. Zero adds no pause. No facility, end-of-route,
mid-window, departure timestamp or calendar inference is made. Stops add no
moving time or mechanical pedal work; distance alone cannot locate a pause.

## Scenarios and preserved semantics

| API scenario | Assumption |
|---|---|
| `easy` | Constant 60% FTP |
| `steady` (default) | Constant 75% FTP |
| `hard` | Constant 90% FTP |
| `all-day` | One moving-duration seed at 75%; resolve once using bands below |
| `custom` | Explicit `fraction` in [0.4, 0.9]; no named preset override |

All Day's seed bands are `<2 h:80%`, `2–<3:75%`, `3–<4:70%`, `4–<5:65%`,
`5–<7:60%`, `≥7:55%`, as specified in
[the experience contract](full-site-experience.md#time-scenarios-rider-preferences-and-recorded-replay).
`assumptions.allDay` records seed fraction/time and resolved fraction.
Stops never affect that seed. There is no convergence iteration, hidden
fatigue model or guarantee of sustainability. Discontinuous bands can yield
discontinuous estimates. `allDayFraction(seconds)` returns `null` for invalid
duration. **90% is not universally sustainable. No peak-power inference.**

The legacy `estimateAscent` 60/75 defaults, existing ride-clock 70/80 choices
and sensitivity **70–90%, default 80%** remain unchanged and distinct.
`estimateEffort(profile, {riderKg, bikeKitKg, ftpW, fraction})` is the new
single-fraction low-level entry; it shares profile validation, integration,
and the unchanged `modelWindow` solver with `estimateAscent`. It throws for
invalid inputs, while the route adapter returns explicit unavailable states.

Units/bounds remain rider 20–250 kg, bike/kit 3–60 kg, FTP 30–650 W,
fraction 0.4–0.9, elevations −500–9,000 m, horizontal window run ≥1 m,
absolute signed window grade ≤50%, distance ≤1,000,000 m, ≤10,000 windows
and no more chapters than windows. No coercion, truncation or grade clamping.
Each window uses at most 56 bisections; named/custom estimates make one pass,
All Day at most two. Memory and query scans are bounded by windows plus stops.

The [existing physics](ascent-estimator.md) retains signed descents, reduced
power/coasting at the 45 km/h cap, road length from horizontal run/signed rise,
and fixed still-air/rolling/drivetrain assumptions. It excludes acceleration,
wind, heat, fatigue, traffic and cornering. **Mechanical pedal kJ are not food
calories.** Estimated moving, stop-inclusive, recorded and animation time are
different quantities. No downstream UI or playback controller is changed.

## Unavailable states and the seven current inputs

No supported elevation, incompatible analysis contract, invalid options/stops
or any out-of-domain window yields `status: unavailable`, `model`, `issues`,
and **no partial totals, chapters, intervals or stale/default estimate**.
Model-domain failures retain revision identity. Grade errors report the
first failing zero-based `segmentIndex`, chapter ID, start/end metres, numeric
`value`, `minimum`, `maximum`, and `unit: rise/run` (multiply by 100 for percent).
Nothing is silently flattened, clipped or repaired.

All seven approved inputs are exercised. Six currently support every modeled
chapter/scenario. **D4S, `rwgps-57874050`, is explicitly unavailable** for
physics at revision
`rwgps-57874050-v-4d9c0ac2fe378c343d595efd2cd5c27f268cab47ff7ca34df5210cd29684441a`.
Its current processed windows contain:

| Distance | Chapter | Processed input grade |
|---|---|---|
| 25,500–25,750 m | `chapter-68`, window index 102 | +68.392938% |
| 26,000–26,250 m | `chapter-69`, window index 104 | −57.795718% |

These are **unverified source/model-input discrepancies, not verified real
road grades**. The first is returned as the numeric rejection reason; tests
also retain evidence of the second. Import validity does not establish
physics-domain validity. The bounded diagnosis below locates the excursion in
the published input, without establishing its upstream cause. No elevation,
geometry, source/processed gain, analysis recipe or solver bound is changed.
Raw and source totals remain separate from this processed-window model.

## Brentha provenance diagnosis · kotr27-nvn.2 · 2026-11-30

**Decision: diagnosis complete; correction unresolved, not implemented.**
The two rejected windows faithfully reflect a large elevation excursion already
present in the approved public geometry. They are not introduced by chapter
construction, a second smoothing pass, or the time solver. Confidence is high
for this published-input-to-model finding, but insufficient to diagnose the
original export or assert the actual road gradient. “Source discontinuity” here
means abrupt changes in published elevation, **not** a missing track segment or
proven corruption. No private intake, sibling worktree, provider lookup or
alternate elevation source was used.

### Pinned evidence and provenance limits

Examined at `goal/nvn`, HEAD
`2dcac7afe895bb03033a78d40732108f8b8919bb`. Route `rwgps-57874050`
(Brentha Standard; catalog name `D4S_Brentha_Valley`, variant `kotr-d4-short`)
has the revision printed above. Public provenance says observed **2026-11-24**,
user-supplied exports, **provider revision unknown**; status is provisional.
These are content identities, not an endorsement of elevation accuracy.

| Public artifact | SHA-256 |
|---|---|
| `assets/route-pack.json` | `e6981c902cd148518f2c7035b2f67c40003fe200e69cb30d582df7950b70c993` |
| Active `assets/route-manifest-<hash>.json` | `7f5e6be4133ce03c983e53194e491aa8580638c6f2c8bb5cfb36a768d2709fdc` |
| `assets/route-<hash>.gpx` | `e745fe77485fc496ed9f20711cd4bc6a5d7059369f605d824d2872f018380843` |
| `assets/route-profile-<hash>.json` | `f9f3058d5b716e762c8ed97740836457158245bb5eab8fd0cbdc7be062feddf7` |

The manifest records original input **FIT**, origin `user-supplied-original`,
SHA-256 `e6c4f58b55f1cb98a25c18cd2450254683e0de37b2d3b59a18593493425d1655`.
That is a manifest assertion: the original FIT was **not read or independently
rehashed** in this investigation. The public GPX is the normalized derived
track, not the original export. Thus the verified numerical chain starts at
the published GPX; the earlier FIT-to-GPX link is described by importer code
and manifest provenance, not a replay of the original FIT.

| Examined implementation | SHA-256 |
|---|---|
| `tools/import-routes.py` | `f647d4f9849eedc2a44ebdf00d8d4fd41506a62f8479573cf1e976f130f01674` |
| `js/route-pack-contract.mjs` | `ee886bf664842b236d1e5f968a32f202df8abddbab4c2dc1ef1ad0488d0e7418` |
| `js/route-analysis-loader.mjs` | `abc3547d76f04a450dad8eca9d3effc51a33d42b1da94617619975e2646fef9b` |
| `js/route-analysis.mjs` | `8d3e9f4799f7800c6254b392b5ea8ce17b7e6defd7c28e4d18d0f79c442a7da3` |
| `js/route-time.mjs` | `91d4b9a323cf5d15412c2e7ade4a4e16cf627e1c5ffed89ce33d09b4b0284bed` |
| `js/ascent-estimator.mjs` | `41ea43ea49e7fb1351f1a37d54624ba6505e50a21bbccd00dce10dd47af2a363` |

### Exact processing chain

1. Importer's `parse_fit` uses pinned `fitparse==1.2.0`: semicircle coordinates
   become degrees via `180 / 2**31`; altitude is taken from the decoded altitude
   field, with conflicting enhanced altitude rejected. FIT encoded distance is
   retained as a separate summary, **not** used as the model's distance axis.
   `geometry` serializes latitude/longitude to eight decimals and elevation to
   three. `make_pack` reparses those published bytes before measuring anything.
2. `profile` retains all **3,606** points in order. Adjacent horizontal
   haversine distances use radius **6,371,000 m** and are accumulated, then
   serialized to six decimals. Elevations remain metres. Recipe
   `route-raw-profile-v1` does no smoothing. Replaying `parse_gpx`, `geometry`
   and `profile` on public bytes reproduces the GPX and profile **byte-for-byte**;
   rebuilding the public identity also reproduces the revision ID.
3. `readRoutePack` verifies pointer/manifest/assets and producer semantics.
   `loadRouteAnalysis` validates the selected profile against its GPX, then
   recomputes full-precision cumulative horizontal distance from GPX points;
   it does **not** feed rounded profile distances into the model. All published
   profile elevations equal the analysis elevations. Maximum axis difference
   over all points is **5.091496859677136e-7 m** (rounding plus Python/JS
   floating-point differences).
4. `distanceWindows` linearly interpolates elevation at successive 250 m
   boundaries: `z(d) = zLo + (d-dLo)/(dHi-dLo)*(zHi-zLo)`. The short final
   interval is merged; it is nowhere near the offending windows. “Smoothing”
   here is this distance-window representation, **not** a moving average,
   median filter, outlier replacement or elevation correction. Signed grade
   is `100*(zEnd-zStart)/(endM-startM)`.
5. `chaptersFrom` groups consecutive windows by signed terrain (flat threshold
   ±0.5%); it changes neither endpoints nor grades. Chapter 68 covers
   25,250–26,000 m, +245.697148951305 m, mean +32.759619860174%;
   chapter 69 covers 26,000–26,750 m, −241.897490390276 m, mean
   −32.252998718703%. A chapter mean within ±50% does not validate its windows.
6. `route-time` passes those windows unchanged to `estimateEffort`.
   `integrateProfile` rejects index 102 with rise/run **0.6839293801825441**,
   before producing a usable estimate. Index 104 also exceeds the negative
   limit. `modelWindow` and profile validation retain **[-0.5, 0.5]**.
   Analysis identity remains `route-distance-windows-250m-v1` /
   `none-verified-v1`; time model remains `route-time-steady-windows-v1`.

### Measured source-to-window relationship

Distances/elevations below are metres, indices zero-based; displayed values
are rounded, while the reproduction command retains full precision.

| Boundary | Bracketing GPX indices | Cumulative distances | Published elevations | Interpolated elevation |
|---|---|---|---|---|
| 25,500 | 1661 / 1662 | 25491.280536314 / 25511.135336371 | 212.2 / 219.0 | 215.186298169538 |
| 25,750 | 1697 / 1698 | 25745.102417865 / 25752.413587902 | 378.8 / 389.8 | 386.168643215174 |
| 26,000 | 1721 / 1722 | 25989.952578579 / 26004.082466682 | 437.4 / 437.0 | 437.115569681866 |
| 26,250 | 1745 / 1746 | 26247.133255236 / 26254.199095845 | 293.6 / 291.2 | 292.626274746996 |

| Window index | Horizontal interval | Start → end elevation | Grade % |
|---|---|---|---|
| 100 | 25000–25250 | 201.972933823336 → 191.418420730561 | −4.221805237110 |
| 101 | 25250–25500 | 191.418420730561 → 215.186298169538 | +9.507150975591 |
| 102 | 25500–25750 | 215.186298169538 → 386.168643215174 | **+68.39293801825441** |
| 103 | 25750–26000 | 386.168643215174 → 437.115569681866 | +20.378770586677 |
| 104 | 26000–26250 | 437.115569681866 → 292.626274746996 | **−57.79571797394787** |
| 105 | 26250–26500 | 292.626274746996 → 250.029141777690 | −17.038853187722 |
| 106 | 26500–26750 | 250.029141777690 → 195.218079291590 | −21.924424994440 |

The excursion spans many samples/windows, not one isolated endpoint. In
25,000–26,750 m there are **181** published points, elevations **190–442.6 m**.
Their incoming horizontal steps range **0.771147897456–30.251600982061 m**.
Examples already present before windowing:

| GPX transition | Elevations | Horizontal run | Rise | Adjacent-point grade % |
|---|---|---|---|---|
| 1696 → 1697 | 364.4 → 378.8 | 8.791411425402 | +14.4 | +163.796224556081 |
| 1700 → 1701 | 395.8 → 413.4 | 12.367567473939 | +17.6 | +142.307693385033 |
| 1740 → 1741 | 393.0 → 363.0 | 18.533044260152 | −30.0 | −161.873028407447 |
| 1741 → 1742 | 363.0 → 324.0 | 19.853944941100 | −39.0 | −196.434512716238 |

These are arithmetic properties of supplied coordinates/elevations, not road
measurements. Analysis reports no geometry/elevation validity issues. Its only
sparse warnings are points 261 and 3273, each 207.367272669641 m, outside this
region; there is no local gap-bridging explanation.

**Distance/units check:** independently computed local equirectangular step
lengths (degree-to-radian conversion, cosine of mean latitude, same Earth
radius) differ from the cumulative-axis step differences by at most
**1.2796848025686813e-9 m**. This checks implementation/projection arithmetic,
not ground-truth coordinate accuracy. Windows from the six-decimal raw profile
give **+68.39293790534862%** and **−57.79571798833356%**, so serialization
rounding cannot explain or remove either rejection. The whole-route horizontal
distance is **53,419.78386437014 m**, versus manifest FIT distance
**53,479.4 m** and source-listed **53,500 m**; these separate totals provide no
authority to rescale local geometry.

Raw gain/loss is **1,261.6 / 1,261.6 m**; processed gain/loss is
**680.7416767669963 / 680.7416767669969 m**; source-listed gain is **666 m**.
The numerical proximity of processed and listed gain does not validate this
local excursion and must not be used as a calibration target.

### Cause confidence and bounded next action

- **Confirmed, high confidence:** the elevation excursion exists in the
  published GPX/profile before resampling. Linear interpolation reproduces both
  extremes without overshoot; chapter grouping and physics do not create them.
  No downstream metres/kilometres, percent/rise-run, projection, rounding or
  distance-accumulation defect explains the measured rejection.
- **Unresolved upstream:** a bad elevation assignment, export/decoding error,
  coordinates representing a different path, or real steep terrain cannot be
  distinguished with these public artifacts alone. Importer source review is
  not proof that the original FIT was correct. No specific DEM, tunnel/bridge,
  unit-conversion fault or real road grade is established.
- **Minimal safe remedy now:** preserve this revision and the explicit
  unavailable physics result. Do not clamp, interpolate replacement elevations,
  substitute a provider, relax ±50%, tune gains, or force timed playback.
- **External decision/data needed:** obtain an organizer/provider-confirmed,
  redistribution-approved export for this exact route, with identifiable
  revision, elevation units/method and authoritative geometry/elevation evidence
  for approximately 25–27 km. Ask whether the published route/elevation is
  intentional and what corrected values/path are authoritative.
- **Separately approve a bounded correction/reimport task only after that
  evidence exists:** compare the approved replacement with this pinned input,
  establish whether elevation, coordinates or importer decoding needs correction,
  record the evidence and exact affected interval, then use normal versioned
  import/review. Require preserved unrelated routes, explicit new hashes and
  gain deltas, revision-bound invalidation review and unchanged solver bounds.
  If authoritative data still exceeds the domain, retain unavailable status;
  success must not mean “make Play work.” No follow-up bead was created and no
  correction/reimport was executed here.

### Reproduction and fresh validation

Run from the physical project root. Both scripts are read-only, operate in
memory, and require only committed public assets and existing code. The Python
command does not invoke the importer CLI or load the original FIT.

```sh
python3 -B <<'PY'
import hashlib, importlib.util, json
from pathlib import Path
spec = importlib.util.spec_from_file_location('route_import', 'tools/import-routes.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
def read(path):
    data = Path(path).read_bytes()
    print(path, hashlib.sha256(data).hexdigest())
    return data
pointer = json.loads(read('assets/route-pack.json'))
manifest = read(pointer['path'])
assert m.sha(manifest) == pointer['sha256']
pack = json.loads(manifest)
r = next(r for r in pack['catalog']['routes'] if r['id'] == 'rwgps-57874050')
v = next(v for v in r['revisions'] if v['id'] == r['currentRevisionId'])
s = next(s for s in pack['routes'] if s['routeId'] == r['id'])
gpx, raw = [read(v[k]['path']) for k in ('geometry', 'profile')]
assert m.sha(gpx) == v['geometry']['sha256'] == v['geometrySha256']
assert m.sha(raw) == v['profile']['sha256']
points, _ = m.parse_gpx(gpx)
assert m.geometry(points) == gpx
binding = {'revisionId': v['id'], 'geometrySha256': v['geometrySha256']}
assert m.encoded(m.profile(points, binding)) == raw
identity = dict(producer=m.PRODUCER, recipe=m.RECIPE, routeId=r['id'],
                geometrySha256=v['geometrySha256'], source=s['source'],
                provenance=v['provenance'], rights=v['rights'])
assert r['id'] + '-v-' + m.sha(m.encoded(identity)) == v['id']
print('PASS: normalized GPX, raw profile bytes and revision identity; points', len(points))
print('profile totals/gaps', json.loads(raw)['totals'], json.loads(raw)['gaps'])
for path in ('tools/import-routes.py', 'js/route-pack-contract.mjs',
             'js/route-analysis-loader.mjs', 'js/route-analysis.mjs',
             'js/route-time.mjs', 'js/ascent-estimator.mjs'):
    read(path)
PY

node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {readRoutePack} from './tools/route-pack.mjs';
import {loadRouteAnalysis} from './js/route-analysis-loader.mjs';
import {distanceWindows} from './js/route-analysis.mjs';
import {estimateRouteTime} from './js/route-time.mjs';
const {pack} = await readRoutePack(process.cwd());
const route = pack.catalog.routes.find(r => r.id === 'rwgps-57874050');
const revision = route.revisions.find(v => v.id === route.currentRevisionId);
const a = await loadRouteAnalysis({pack, routeId:route.id,
  revisionId:revision.id, readAsset:readFile});
const raw = JSON.parse(await readFile(revision.profile.path));
console.log('identity', a.identity, 'totals', a.rawTotals, a.processedTotals);
console.log('windows', a.windows.slice(100,107));
console.log('chapters', a.chapters.filter(c => ['chapter-68','chapter-69'].includes(c.id)));
let maxAxisError = 0;
for (const [i,p] of a.points.entries()) {
  assert.equal(p.elevationM, raw.samples[i][1]);
  maxAxisError = Math.max(maxAxisError, Math.abs(p.distanceM-raw.samples[i][0]));
}
assert.ok(maxAxisError <= 0.00000051);
const fromRaw = distanceWindows(raw.samples.map(([distanceM,elevationM]) => ({distanceM,elevationM})));
for (const [i,expected] of [[102,68.39293801825441],[104,-57.79571797394787]]) {
  const w = a.windows[i], p = fromRaw[i];
  assert.ok(Math.abs(w.gradePercent-expected)<1e-8);
  console.log('raw-profile window', i, 100*(p.endElevationM-p.startElevationM)/(p.endM-p.startM));
}
console.log('max rounded profile axis error m', maxAxisError);
for (const d of [25000,25250,25500,25750,26000,26250,26500,26750]) {
  const hi = a.points.findIndex(p => p.distanceM >= d), [lo,up] = a.points.slice(hi-1,hi+1);
  console.log('bracket', d, [lo,up].map(p => [p.pointIndex,p.distanceM,p.lat,p.lon,p.elevationM]),
    'interpolated',lo.elevationM+(d-lo.distanceM)/(up.distanceM-lo.distanceM)*(up.elevationM-lo.elevationM));
}
const local = a.points.filter(p => p.distanceM >= 25000 && p.distanceM <= 26750);
const steps = local.map(p => {
  const q = a.points[p.pointIndex-1], run = p.distanceM-q.distanceM, rise = p.elevationM-q.elevationM;
  const rad = Math.PI/180;
  const planar = 6371000*Math.hypot((p.lat-q.lat)*rad,
    (p.lon-q.lon)*rad*Math.cos((p.lat+q.lat)*rad/2));
  return {from:q.pointIndex,to:p.pointIndex,run,rise,grade:100*rise/run,
    planarError:Math.abs(planar-run)};
});
console.log('local points/minZ/maxZ/minStep/maxStep/maxPlanarError',local.length,
  Math.min(...local.map(p=>p.elevationM)),Math.max(...local.map(p=>p.elevationM)),
  Math.min(...steps.map(p=>p.run)),Math.max(...steps.map(p=>p.run)),
  Math.max(...steps.map(p=>p.planarError)));
console.log('largest source transitions',steps.sort((a,b)=>Math.abs(b.rise)-Math.abs(a.rise)).slice(0,4));
console.log('model rejection',estimateRouteTime(a));
JS

node --test tests/route-analysis.mjs tests/route-time.mjs
git diff --check -- docs/route-time.md
```

Fresh results on **2026-11-30**: both in-memory scripts exited 0; importer
byte/revision assertions and numerical assertions passed. Focused Node tests:
**63 passed, 0 failed, 0 skipped**, including all seven approved inputs:
six supported routes reconcile every chapter for easy/steady/hard/All Day;
Brentha remains unavailable with the two exact extreme windows. The tests also
retain signed inclusive ±50% boundary coverage and unchanged legacy Semonzo
serialized results. Scoped whitespace check passed. No new tests, runtime
changes, asset writes, broad suite, UI checks or source repair are claimed.
This documentation is left uncommitted for fresh independent review.

## Validation and integration boundary

Focused commands:

```sh
node --test tests/route-time.mjs tests/route-analysis.mjs tests/ascent-estimator.mjs tests/ride-clock.mjs tests/climb-sensitivity.mjs
node --check js/ascent-estimator.mjs
node --check js/ride-clock.mjs
node --check js/route-time.mjs
node --check tests/route-time.mjs
git diff --check -- js/ascent-estimator.mjs js/ride-clock.mjs
```

Final focused run on 2026-11-24: **89 passed, 0 failed, 0 skipped**.
`node --test --test-name-pattern='a stop changes|optional fields map|equal or indistinguishable' tests/rider-controls.mjs`
passed its **3 selected non-browser tests**; `python3 tests/semonzo_chapters.py`
passed **3**. The four syntax checks, scoped diff whitespace check and
new-file trailing-whitespace check passed. No separate lint configuration or
browser/release run is claimed for this task.

The initial test incorrectly required seven available estimates: the run had
85 passes/1 failure at D4S's preserved grade bound. After explicit scope
clarification, the contract test requires six supported results plus D4S's
numeric unavailable state for all four named scenarios, with no partial result.
This corrects the test's assumption, **not physics or data**. Earlier initial
failures also caught overly strict comparison of separately summed analysis
distance and a regrouped test expression for stop departure; both now respect
the documented full-precision summation semantics.

Semonzo results at defaults, 70/80 UI fractions and rider extremes match the
pre-change serialized SHA-256
`808b418ec1fa148e715ebc80b95451bd9bf0a211ba897a72bf8e6e7a549142e1`.
New tests cover flat/climb/descent/coasting, stops, no elevation, parameter
extremes, uphill monotonicity, unsupported input and maximum-size computation.
Existing estimator, clock and sensitivity tests remain unchanged.

The new route-time module has **no runtime entry import** yet. The clock
adapter adds no transitive dependency, so this task does not edit the release
allowlist. UI adoption and allowlisting the new module belong to `.15`; no
deployed seven-route time UI, browser integration or `.8` fixture repair is
claimed here. Independent review remains required.
