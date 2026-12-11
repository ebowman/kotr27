# Routes experience — prototype review record

## Final exact-build qualification — `kotr27-ux1.6` (2026-12-11)

**Implementer acceptance: ready for independent root + `.6` review; no product
blocker found.** These are agent-operated Chrome walkthroughs and inspected
compositor screenshots, **not human participant sessions or evidence of delight**.
No production code changed during qualification; no deployment is claimed.

Owner provenance: live closed `kotr27-ux1.7` records the owner's
2026-12-11T13:31:51Z overall design approval, the explicit climbing-refinement
request, independent refinement PASS and published prototype commit
`ecd2bddebfabff7ec449a169fc7e0654a45b2891`. The subsequent
19:07:21Z “I love this. Finish the feature, and integrate it into the main site,
and then publish it” authorizes faithful integration, not fabricated final
user feedback. Compared with that prototype's retained desktop/mobile climb
captures, the built root preserves the paper/green hierarchy, readable route
identity/metrics, selected-list emphasis, quiet contextual traces, primary
Preview and progressively disclosed comparison/climbing. Production branding,
real map controls, inline data warnings and the actual player replace the
design-only controls/simulation. No material design divergence was observed.

### Whole-product observations

- **Novice task:** “Shortest first” puts Warm-up first: **19.7 km, 83 m**.
  Selecting Vicentine Hills Standard explains **19.7 km shorter, 792 m less
  climbing** than Long without opening advanced metrics. Standard shows
  66.9 km/998 m; Long 86.6 km/1,789 m. These are processed route facts, not
  promises of ease, safety or suitability. Browsing alone left saved choices
  untouched. All seven real names/traces were present; no duplicate selector
  or separate All routes destination remains.
- **Expert task:** Compare suggests Vicentine Long; both profiles use
  **0–90 km / 0–1,300 m**, unchanged during disclosure and climb inspection.
  Standard has four measured climbs, Long eight. Long's climb 4 starts
  **19.3 km**, lasts **5.5 km**, gains **292 m**, averages **5.3%**; its
  **19.3–24.8 km** segment was visibly shaded on the Long profile and white
  on the map while Standard remained selected. Later Long climbs begin
  50.0 and 59.3 km. The explicit own-start/whole-ride caveat prevents treating
  the 792 m difference as one shared-road segment. See profile/map and
  Back to chosen climb provided a usable round trip.
- **Preview/return task:** the real player entered paused with the correct
  ride at zero. Visible-profile keyboard seeks reached 500 m at both widths
  with 200% root text; Back restored selection, partner, expanded climb,
  ordering and Preview focus; same-ride Preview retained 500 m. Release
  journeys separately checked scrubbed progress, different-ride zero,
  A→B→A zero, list scroll and normalized diagram framing. Actual-provider
  owner checks restored geographic camera and released each WebGL context
  before the other renderer started; the scheduler was reused, not duplicated,
  with no hidden frame/progress or repeated route-bundle requests on Back.
- **Input/readability:** desktop pointer, emulated 375px touch and native
  keyboard events worked; reduced motion was enabled. At 200% root text,
  names/cards wrap, common profile endpoints remain legible and the document
  does not overflow horizontally. Mobile requires ordinary page scrolling to
  reach the seven choices below the diagram; selected-ride and climb-return
  links avoid searching back through it. Enlarged player controls/telemetry
  use their existing scroll regions; its native route select truncates long
  text. These are observed constraints, not a new design blocker.
- **Degraded states:** exact-root delayed selected geometry showed “Loading
  distance & climbing…” and disabled Preview. A controlled Long-profile 503
  produced **6 of 7 ready**, an unavailable comparison without invented values,
  and an unavailable selected trace; other rides remained usable. Explicit
  Retry restored seven ready and the same selected Long. Component checks
  additionally exercised named overlap choices, keyboard partner changes,
  empty/missing inventory, and latched basemap failure/Retry.

Observed probe corrections: subtracting rounded displayed totals incorrectly
predicted 791 m; actual processed totals are 1789.4349667−997.5380454 =
791.8969213 m, correctly displayed as 792 m. A session probe initially focused
the hidden Help range instead of the visible profile; another omitted the
partial-status explanatory suffix. Corrected probes pass without changing
production or weakening assertions. Nonprogress recovery: **0/2 consumed**.

### Reproducible evidence and limits

Production baseline: `43dd7aa256bbedb837eae1ffddb8967da96d77e0`,
`epic/ux1-rider-experience`. In the commands below, `E` is the retained external
directory
`/Users/eric.bowman/.copilot/session-state/c466b4bf-506f-4d42-86e6-3b9b65774575/files/ux16-evidence`.
Both builds were made in fresh destinations; **all 48 files**, including
manifests, match each other and the independently reviewed `.5` final artifact.
The actual entry was served at `/kotr27/`; `/preview/routes/` is only a redirect.

| Actual command | Outcome |
| --- | --- |
| `node tools/build-release.mjs "$E/artifact-final"`; `node tools/build-release.mjs "$E/artifact-repeat"` | Two fresh seven-route artifacts |
| `KOTR_INTEGRATION_BUILD="$E/artifact-final" EVIDENCE_DIR="$E" node --test tests/release.mjs` | **8/8**: exact-byte desktop/mobile journeys, deterministic graph/privacy allowlist, warm URL release changes and installed-worker retirement |
| `node --test "$E/qualification.mjs"` | **4/4**: 48-file equality, novice/expert/enlarged-text real-player journeys at both widths, exact-root loading/503/retry |
| `EVIDENCE_DIR="$E/component" node --test tests/route-overview-browser.mjs` | **11 passed**, **1 optional standalone live-provider skip**; component fixtures, not the integrated player |
| `KOTR_INTEGRATION_BUILD="$E/artifact-final" node --test --test-name-pattern='built Routes \|built owner lifecycle\|playback choices\|playback rider settings\|built transactional scrub' tests/rider-home.mjs` | **13/13**, including subtests: real SDK/context ownership, terrain outage/failure/Retry/deadline fencing, pointer/touch/keyboard scrub, direct URLs, stored/corrupt/denied preferences |
| `node --test tests/route-overview.mjs` | **16/16**: ≤2 route loads, shared ownership/cancellation, corrupt data, pinned revision/geometry/recipe and rollover |
| `node "$E/inventory.mjs"`; `git diff --check` | Evidence hashes recorded; whitespace PASS |

The player/resource suite instruments served modules in memory to observe the
**real** owner/SDK and inject faults; it is not labelled byte-identical visual
evidence. Release and supplemental journey captures serve unmodified artifact
bytes. Their 2D-only browsing/player network logs contain no third-party
requests. Prior independent `.5` **193/193** pure regression evidence is reused
because every production artifact byte is unchanged; that broad suite was not
rerun. No obsolete Explore tests were repaired.

Artifact: `E/artifact-final/`, release **`ee75aa782c3178f9204e8169`**.
SHA-256 identities:

- `index.html`: `9ba4543490000ff3e18079d9d249d5499b10ee9f8be16b20fd521324344773d6`
- `offline-release.json`: `b6bdefae278558dae6b35ab46546c0f7d04eea53a319beaf83573cdba0e557ee`
- `artifact-sha256.json` (all 48 file hashes): `58c438f07b655465276b975cf875b7b2408797c70125fcb361bcd3ba39e85430`
- `evidence-sha256.json` (74 capture/network/probe evidence files): `eecae649150ba19efad7b208276071e7554f8002ba3aad342c1b7f55373fd3db`

Representative **inspected** captures in `E`: `1280-release-entry.png`,
`375-release-entry.png`, `1280-expert-pair.png`, `1280-expert-linked-map.png`,
`375-release-climb-items.png`, `375-200percent-selected.png`,
`375-200percent-profile.png`, `375-release-player.png`,
`375-200percent-real-player.png`, and `375-data-{loading,partner-unavailable,selected-unavailable}.png`.
`{1280,375}-journey.json` records actual labels, climbing facts, positions and
network; `component/375-overlap.png` records the separately tested named chooser.
The hash inventory identifies every retained capture.

**Limits:** native Safari was unavailable and is **not qualified**; no settings
repair/probe or fallback was attempted. Emulated touch is not physical-device
testing; root-font 200% is not native browser zoom or screen-reader validation.
Existing `oan`, `.6` and `pui` limitations remain separate, not silently passed.
All owned browser/server helpers exited. Unrelated work, especially
`docs/final-qualification.md`, was preserved. Final independent review,
commit/task finalization and authorized publication remain with the parent.

## Production integration — `kotr27-ux1.5`

The root now mounts the approved view instead of the old hero/day/variant picker.
There is one route list, one primary **Preview ride** (`#fly`) and the existing
player-only selector. A narrow prerequisite adjustment omits the map's standalone
chooser when the linked list is present; standalone map callers retain it.
The real in-place background button/disclosure replaces any design/demo runtime.

`prototypes/rider-first/app.mjs` owns one `createRouteOverviewLoader` for the
verified pack. `browse()` feeds entries to `mountRouteOverviewView`; selection,
comparison and retry intents only prioritize/request that inventory. Preview
acquires an exact pinned consumer **before** disposing the view/map and browsing
consumer. The existing `choose()` consumes that shared result, with no private
analysis cache or second fetch/parser path. Its generation fence, simulation,
player settings and stable terrain retry policy remain the authorities.
Only a successful explicit preview/player selection saves the route preference.
Direct route links and stored selections initialize the browsing pin without
overwriting preferences.

Back pauses the same scheduler, disposes actual terrain and restores the view's
active/partner pins, climbing disclosure/section, sort, scroll, geographic camera
and logical focus on the same inventory. Background permission is not restored.
Same current ride retains paused progress; a different ride starts paused at
zero, including A → B → A. Pending SDK/data completions cannot remount or save
after Back. The only remaining player analysis is the current ride.

The dependency-first release graph ships the required hashed modules and public
pack pointer. The isolated design runtime/assets stay source-only; the old
`/preview/routes/` bookmark is a static redirect to the root. Retirement-worker
behavior is unchanged. `docs/final-qualification.md` was not edited.

Focused validation:

- `node --test tests/release.mjs`: **8/8**, including deterministic/transitive
  hashes, `/kotr27/` paths, the real desktop/375px compare → climb → Preview →
  Back journey, same/different ride progress, one request per verified bundle,
  warm release changes and real installed-worker retirement.
- `node --test tests/route-overview-browser.mjs`: **11 passed**, one optional
  standalone live-provider test skipped. Includes keyboard/touch, 200% text,
  sorting, missing/error states and nonzero list-scroll restoration.
- The focused `tests/rider-home.mjs` selection passes **24/24** and covers actual provider
  overview → terrain ownership, context loss/disposal, pending SDK/rapid Back,
  uncached route fencing, unsupported identity, latched failures/retry, direct
  links/storage denial, gradient pixels, cadence, cockpit, continuity, progress,
  and desktop/phone transactional scrubbing. No terrain proof tolerance changed.
- `node --test tests/route-overview.mjs tests/route-comparison.mjs
  tests/route-analysis.mjs tests/playback-preferences.mjs tests/ride-simulation.mjs
  tests/ride-insights.mjs tests/route-flyover.mjs
  tests/terrain-presentation-state.mjs`: **193/193**.

The frozen-artifact player command was:

```sh
KOTR_INTEGRATION_BUILD="<session>/files/ux15-evidence/artifact-final" \
node --test --test-name-pattern='built Routes |built owner lifecycle|playback choices|playback rider settings|built root: desktop|built root refuses|built gradient profile|built automatic cadence|built route progress|built cockpit:|built transactional scrub|built compact cockpit|built playback continuity|built public renderer reuse' tests/rider-home.mjs
```

Session evidence is under `files/ux15-evidence/`: `artifact-final/`, full entry,
comparison, linked-climb/profile and real player captures at 1280/375px, per-width
network logs and SHA-256 resource provenance. Frozen release marker:
`ee75aa782c3178f9204e8169`; entry SHA-256:
`9ba4543490000ff3e18079d9d249d5499b10ee9f8be16b20fd521324344773d6`.
Inspected captures retain the paper/green hierarchy, readable mobile flow,
same-scale profiles and approved climb cards; no fake player or duplicate
landing remains. Exact release captures use 2D-only; separate instrumented
owner checks use the real pinned SDK/provider and verify released WebGL contexts.

Observed corrections, not hidden reruns: migrated obsolete prototype selectors
and initial hidden-player assumptions; moved delayed-route faults before
progressive prefetch using explicit response gates; fixed an unconsumed rejected
invalid-route promise. Camera assertions use geographic bounds after provider
viewport fitting, or double-precision normalized SVG coordinates rather than a
new mount's arbitrary projection origin/float32 bounding box. Fixed release
fixture teardown racing filesystem reads and null-guarded the new readiness
predicate before the document exists. Native sort refocus and strict terrain
acceptance remain unchanged. The legacy renderer resource probe now distinguishes
the existing one-shot `verifyMarkers` paint receipt from the adapter's camera
frame and the player's simulation frame, bounding each at one. Its prior
aggregate assertion counted a receipt during camera transitions as a second
clock; the terrain implementation is unchanged. Route-data failure checks now
assert cleared overlays and the retained renderer lifetime, not the retired
hard-dispose behavior. No speculative nonprogress recovery was needed
(`0/2` consumed).

This is integration evidence, not final `.6` qualification or real-user research.
Broad retired Explore suites were not run. Native Safari, physical devices and
final exact-build publication checks remain for the existing qualification work.
No commit, task closure, push or deployment was performed here.

## Production view contract — `kotr27-ux1.4`

`mountRouteOverviewView` from `js/route-overview-view.mjs` mounts the approved
Routes composition, not the entry/player owner. Load `prototypes/rider-first/style.css`;
all new rules are scoped to `.route-overview`.

```js
let view;
const browsing = store.browse({
  selected: active,
  onChange: entries => view?.update({entries}),
});
view = mountRouteOverviewView({
  container, catalog: store.catalog, entries: browsing.entries(), active,
  twoDOnly, state: savedBrowsingState, onIntent,
});
```

- `active` and comparison pins are `{routeId, revisionId}`. The catalog is fixed
  for a mount; pack rollover requires disposal and a new mount. No route is
  silently selected if the active pin is absent/stale.
- `update({entries?, active?, twoDOnly?})` consumes the **same shared inventory**;
  it neither fetches nor parses/caches analyses. Late results update keyed list
  buttons without moving selection or reordering rows. Sorting is deliberate,
  using values available at that choice; later arrivals do not jump the list.
- `onIntent` receives `{type, state, ...}`: `select`/`preview`/`retry` carry `pin`;
  `compare` carries `partner` (or null); `detail` carries the pinned `section`;
  `retry-inventory` asks the owner to refresh missing catalog data. The owner
  routes retries/prioritization through its loader and handles request errors.
  `requestBack()` emits `back` for an owner-provided back control; the view adds
  no second navigation destination or player/Back simulation.
- `snapshot()` returns selected/partner pins, comparison/disclosure states,
  inspected section, explicit sort/order, list and document scroll, geographic
  camera and a stable focus token. `restore(snapshot)` or mounting with `state`
  restores these; invalid section highlights are cleared. Provider permission
  is **not** restored. Unknown/hidden focus targets fall back to the ride title.
- On Preview the owner should acquire its preview consumer/request before
  releasing browsing ownership, and synchronously `view.dispose()` **before**
  creating the player renderer. Back mounts/restores this view on the same
  store after disposing the player. The view owns no player clock, paused
  position, URL/preferences, persistence or successful-preview bookkeeping.
  Optional `signal` also disposes all view/map listeners and observers.
- The model owns metrics, whole-ride comparison copy, warnings, climb evidence
  and pair axes. Profile section endpoints are interpolated on that processed
  profile, not raw elevation. Partner-climb inspection leaves the selected
  ride and pair scales unchanged. Selection highlights both map/profile without
  framing; **See on map** alone calls the narrow new map `focusSection()` API.
  Both destinations offer **Back to chosen climb**.
- The only other map adjustment is an explicit empty/stale-selection option:
  the native chooser no longer appears to select the first ride when the
  owner's active pin is absent. Empty inventory disables it.

Validation: the screenshot-free `node --test tests/route-overview-browser.mjs`
passes **11 tests**, with only the optional live-provider test skipped.
`node --test tests/route-overview.mjs tests/route-comparison.mjs
tests/route-analysis.mjs` passes **73/73**; module syntax and `git diff --check`
pass. The production view makes no unrequested provider/storage writes.
Agent-operated Chrome journeys cover shorter/climbing trade-offs, two-slot
comparison, linked climbs and return, native keyboard/touch choices, stable late
results, explicit sorting, missing pins/partner/empty list, retry, nonzero list
scroll restoration and owner Preview-return. Captures in session-local
`files/ux14-evidence/` were inspected at 1280px, 375px and 200% root text:
the paper/green hierarchy, chronological cards, common profile ranges and
explicit map section/return are retained. Narrow large-text profiles keep
labelled distance endpoints/elevation range; long names wrap without horizontal
overflow. These are not release assets. Native Safari, physical devices and
real-user validation are not claimed.

Recovery evidence: two earlier speculative native sort-input changes failed.
After explicit operator continuation, trusted event observations showed rapid
`b` then `s` received keys but no second native input/change; a handler-free
select reproduced it with unchanged focus/DOM identity. Real Tab/Shift-Tab
refocus separates the choices and emits the expected native change; unchanged
order/selection assertions and the remaining error cases pass. No production
sorting workaround or timing sleep was added. `SORT_TRACE=1` prints the
corrected event sequence; the session evidence records the original diagnosis.

## Production map contract — `kotr27-ux1.3`

`mountRouteOverviewMap` from `js/route-overview-map.mjs` returns synchronously:

```js
const map = mountRouteOverviewMap({
  container, catalog: store.catalog, entries: consumer.entries(),
  active, partner, section, twoDOnly,
  onSelect(pin) { /* update the screen's selected ride, never start playback */ },
  onState({mode, reason, camera}) { /* optional browsing-state observation */ },
});
map.update({entries, active, partner, section, twoDOnly});
const browsingCamera = map.snapshot().camera;
map.dispose(); // synchronous: BEFORE mounting preview's Mapbox renderer
// Back: a new mount with camera: browsingCamera; provider opt-in is not restored.
```

- Inputs use the `.1` model / `.2` shared inventory unchanged. No fetch, analysis
  cache, persistence, player state, marker, DEM or playback clock is added.
  `section` is an exact `.1` detail section (identity, section ID, start/end
  metres), restricted to the active/partner. Missing/stale geometry is explicit;
  valid endpoints use the existing `positionAt` helper. All other traces remain.
- `routeChooser:false` omits the standalone native chooser when an owner already
  supplies the linked accessible list (the production view does this). Trace
  overlap candidates and explicit framing controls remain available.
- The approved prototype's shared projection, green canvas, subdued group
  colours, selected halo, dashed Long context and numbered group labels are
  retained. Strokes and HTML labels do not shrink with the geographic viewBox.
  All source segments participate in hit-testing, including coincident starts.
  Overlap buttons name every candidate; the native labelled chooser offers the
  same keyboard/touch selection. `onSelect` emits `{routeId, revisionId}`; echo
  it to the linked screen. External selection uses `update({active})`.
- The first available inventory establishes a camera. Later inventory,
  selection, hover and section inspection never refit it. `fitAll()` and
  `focusRoute()` (also visible buttons) deliberately frame current geometry.
  Late routes outside the frame remain available in the chooser and Fit all.
  Keep a mount on one catalog/pack; dispose and remount on pack rollover.
- Inline Mapbox disclosure sits beside the actual **Show map background**
  button; there is no consent/demo dialog. Only that intent, `showBackground()`
  called for equivalent user intent, or explicit **Retry** loads the existing
  pinned SDK and configured token. Pass the main screen's live `twoDOnly` choice;
  this module does not read or overwrite preferences. Turning it on cancels and
  removes a provider renderer; turning it off does not start one.
- One flat, north-up Mapbox enhances the same surface with a single GeoJSON
  collection and shared context/selected/section layers. Standard attribution is
  retained. Native map gestures are disabled: ordinary touch, wheel and keyboard
  page scrolling remain available; framing is through the explicit controls.
  Loading keeps the diagram and choices usable. SDK/config/WebGL/provider/context
  failure (or a 20-second loading timeout) latches the diagram until explicit
  retry, never retried by data/selection/resize.
- `snapshot()` returns `{mode, reason, camera}` (`diagram|loading|ready|failed`);
  camera contains geographic bounds, usable on Back without provider intent.
  `dispose()`/optional abort `signal` removes DOM/map listeners, observer, timer
  and context; late SDK completion cannot mount. A replacement overview disposes
  the previous overview. The integrating screen **must** dispose the player
  before mounting this view and dispose this view before creating the player;
  this module intentionally does not take over an unrelated player.
- Test-only `loadSDK(signal)` injection returns `{gl, token}`; the production
  default reuses `assets/terrain.js` and `js/config.js`. `loadTimeoutMs` allows a
  bounded deterministic timeout test. Neither option alters global configuration.

Validation: `node --test tests/route-overview-browser.mjs` passes **6 browser
tests** (seventh, real-provider test is opt-in); model/loader/comparison/analysis
regressions pass **73/73**. Native Chrome checks cover seven verified routes,
named overlaps, real keyboard/type-ahead and mobile touch/scroll, pinned sections,
stable late inventory/camera, 2D-only, one context/collection, failures/retry,
timeout and stale/disposed imports. `REAL_PROVIDER=1 node --test
--test-name-pattern='optional actual' tests/route-overview-browser.mjs` separately
passed against the actual configured Mapbox provider: north-up, pitch zero,
no terrain and no DEM sources; disposal detaches its canvas and releases its
actual WebGL context. No token/config changes or proxy bypass.

Captures in session `files/ux13-evidence/` were inspected at 1280px, 375px and
200% root text: readable selected/context hierarchy and unclipped group labels;
mobile uses ordinary vertical scrolling. These are agent-operated Chrome checks,
not physical-device, Safari or human usability qualification. Earlier browser
fixture failures were incorrect catalog ordering, missing native Enter text and
platform-specific select-arrow behavior; native type-ahead now checks the exact
Warm-up selection without retries. The test readiness poll now handles a
not-yet-created document body, and real cleanup checks retain the canvas/context
before Mapbox deletes its own references. The production zoom-label clipping found
while inspecting captures was corrected. No prototype/player/main-page/release
integration is included in this bead; `.4` owns the next screen integration.

Independent-review correction: the desktop 200% containment check could run
before the renderer's ResizeObserver adjusted labels when captures were disabled.
The test now awaits actual stage resize delivery and its following frame before
the unchanged containment assertion. It never polls for a passing assertion or
uses a sleep/screenshot as a layout barrier; a 60-frame watchdog fails an absent
resize and cleans up the test observer. The renderer is unchanged.
Three consecutive full runs of `env -u EVIDENCE_DIR -u REAL_PROVIDER node --test
tests/route-overview-browser.mjs` each passed **6/6**, with only the optional
real-provider test skipped. Syntax and whitespace checks passed. Existing real
provider evidence remains applicable; no provider/renderer code changed.

## Production loader contract — `kotr27-ux1.2`

`await createRouteOverviewLoader({pack, readAsset})` from
`js/route-overview-loader.mjs` owns **one** bounded analysis store for a verified
public pack. Supply the existing hash-verified manifest and allowlisted
`readAsset(path, signal)` boundary. The loader snapshots and validates metadata
without asset reads; it exposes `catalog` and pinned `inventory` immediately
after that validation, not after all route analyses. No fetch implementation,
provider request, storage, parser, dependency or UI is added.

- `store.browse({selected?, onChange?, signal?})` returns a consumer and queues
  the public inventory: selected pin first, remaining routes progressively.
  At most two complete route loads (including validation/derivation) are active.
  Metadata-only unavailable/withdrawn rows remain explicit errors without reads.
- `store.consumer({onChange?, signal?})` creates an explicit-only owner for
  preview or comparison. `consumer.request({routeId, revisionId}, {retry?})`
  promotes that route ahead of queued inventory and resolves its own
  `{routeId, revisionId, geometrySha256, recipe, status, reason, analysis?}`
  entry without waiting for other rides. Optional geometry/recipe pins must
  match too. No missing/stale pin fallback. It never preempts another live load.
- `consumer.entries()` returns current entries for `routeOverview`; `onChange`
  receives those snapshots in coalesced microtasks, initially and as owned
  requests change. Names/vocabulary come from the existing model and catalog.
  Entries/analyses are immutable shared results, keyed by the complete
  route/revision/geometry/analysis-recipe identity. `loadRouteAnalysis` remains
  the only byte validator/parser/deriver, including its scheduling yield.
- Data failures **resolve** explicit `status:'error'` entries with a safe reason;
  invalid pins reject. Failures stay cached through new consumers and repeated
  browsing. Only `request(pin, {retry:true})` retries; simultaneous retries
  coalesce. Ready data is never reloaded by that flag.
- `consumer.release(pin)` cancels that owner's interest (e.g. former comparison
  partner); `consumer.dispose()` or its abort signal cancels all its interest.
  Pending requests reject `AbortError`; handle it at the UI boundary. No further
  callback reaches that consumer. Queued work with no owners is removed; active
  work is aborted only when no owner needs it. An abort-ignoring reader retains
  its slot until it settles, and its stale result cannot enter the cache/UI.
  Reader timeouts remain the existing reader's responsibility; no retry timer.
- For Preview, acquire the preview consumer/request **before** disposing the
  browsing consumer. Back creates a browsing consumer on the **same store**.
  When a preview/partner choice changes, release its old request or dispose its
  owner before requesting the new choice; already delivered values cannot be
  retracted, so UI selection remains the caller's responsibility.
- Pack rollover is explicit: call `store.dispose()` before creating the next
  pack's store. This revokes all old consumers and clears results, even when
  source/event metadata changed under otherwise identical pins. Do not run
  stores for old/new packs concurrently. Creation never mutates caller metadata.

The existing production player loader was inspected but is **unchanged** here.
Later integration should replace its local `cache`/`loadRouteAnalysis` path with
the shared store consumer, retaining its playback generation/paused-state
guards and allowlisted signal-aware reader—not wrap it in a second cache.
This module does not alter `.1` model semantics or prior shared-helper callers.

Focused tests in `tests/route-overview.mjs` use real verified pack bytes with
delayed/error/abort-aware and abort-ignoring readers, covering progressive
readiness, shared ownership, priority, retry, repeated entry and pack rollover.

## Production model contract — `kotr27-ux1.1`

`routeOverview` from `js/route-overview-model.mjs` is pure presentation, not a
loader or UI. Pass `{catalog, entries, active, partner?, includeDetails?}`:

- `catalog` is the approved `createCatalog` result. `active` and optional
  `partner` are explicit `{routeId, revisionId}` pins; only the current available
  revision is accepted. No replacement, partner or playback choice is selected.
- `entries` is an array of `{routeId, revisionId, status, analysis?}`; status is
  `loading`, `error` or `ready`. Analyses must come from the verified pack loader.
  This model checks catalog/analysis identity, recipe and processed consistency;
  it does **not** authenticate bytes. Missing entries mean loading. Stale entries
  never replace a current revision. Identical repeated responses are harmless;
  conflicting duplicates are unavailable, independent of arrival order. Supply
  one current state per pin, not a history of load events.
- `rides`, `active` and `partner` provide the approved readable names,
  Standard/Long/Warm-up vocabulary, distance and climbing in metres, availability
  reasons and visible source warnings. Processed values carry their recipe;
  `sourceListed` remains separate and is never substituted or calibrated.
- `comparison` contains signed **active minus partner** differences and brief
  factual whole-ride copy, or a reason with null copy/delta. Any two supported
  rides may be compared. Equal and sub-display-unit differences stay truthful.
  A partner matching the active route becomes a single-ride state with an
  explicit “Choose a different comparison ride” reason.
- `axes` contains the shared helper's `distanceM`, `lowM`, `highM` and visible
  Distance/Elevation labels. `profiles` contains pinned identity and samples.
  Both depend only on available members of the explicit pair, never hidden
  inventory, ordering, hover or disclosure. A single available ride still has a
  useful profile; loading completion or an explicit pair change may refit axes.
- `includeDetails:true` adds `details` for the active/partner only; otherwise it
  is null. “What is the climbing like?” includes the existing chronological
  climbs, actual steepest measured stretches, source/raw totals and caveats.
  `steepUphillDistanceM` sums actual window lengths with signed grade **>=8%**.
  `highestFull250m` considers only full 250 m windows (floating-point tolerance
  1e-7 m), never short tails **or the shared recipe's merged longer tail**; it is
  null with a reason when none exist. Grades remain signed and unclamped.
  Every climb/window `section` carries route, revision, geometry, recipe and
  annotation identity plus section ID and start/end metres for map/profile
  linking. It is not a navigation instruction or an attributed extra road.

No fetch, storage, player mutation, UI changes or new dependencies. Shared
comparison/analysis helpers are unchanged. Focused validation:
`node --test tests/route-overview.mjs tests/route-comparison.mjs tests/route-analysis.mjs`.

## Current delta — owner-approved climbing refinement, 11 December 2026

The owner approved the deployed overall design at 13:31:51Z: **“quite a nice
design, I approve”**, while calling **“Climbs & gradient detail”** under-developed.
At 18:23:18Z they authorized implementing and publishing that fix. This supersedes
the pending-approval statements in the historical handoffs below; it does not
authorize downstream epic implementation. This refinement awaits fresh independent
review and parent publication, not another approval questionnaire.

“What is the climbing like?” now has a direct link from the selected ride,
route-level climbing summaries and chronological climb cards: start distance,
length, ascent, average grade and the steepest actual measured window with its
location/length. Method thresholds remain in a secondary disclosure; sparse-data
and extreme-grade warnings remain visible. Comparison explains the measured
whole-ride difference and each ride’s own climbing sections, never an attributed
extra shared-road segment.

Selecting a card marks the same interval on the map and its elevation profile,
without changing selected ride, pair scales or camera. Explicit **See profile**
and **See on map** controls move focus/scroll; the latter deliberately frames the
climb. Both offer **Back to chosen climb**. One available ride reuses the existing
profile renderer; a complete pair retains its two common-scale profiles. Missing
data, no-climb rides, route/partner changes and comparison closure clear invalid
highlights and explain availability. Paused-preview return remains intact.
The only build change is one explicit dependency edge for the already-shipped
`route-analysis.mjs` `positionAt` helper, used to clip map endpoints correctly.

Actual final checks:

- `EVIDENCE_DIR=<session>/files/ux17-climbs-evidence/source node --test prototypes/routes-experience/test.mjs`:
  **10/10**, including all seven existing regressions; facts checked against real
  analyses for all seven routes, keyboard/focus/return, missing partner/selected
  data, no climbs, selection resets, desktop/375px and 200% text.
- `EVIDENCE_DIR=<session>/files/ux17-climbs-evidence/release node --test tests/release.mjs`:
  **8/8**, including both public `/kotr27/preview/routes/` journeys with linked
  climb inspection, hashed imports, production return and unchanged offline graph.
- `node --check` on prototype app/test, release test and build script;
  `git diff --check`: passed. No shared calculation/helper source changed.
- `node tools/build-release.mjs <session>/files/ux17-climbs-evidence/artifact`:
  retained actual build. Against the previous retained publication artifact,
  **43/46 files are byte-identical**; only preview HTML/runtime/style changed,
  with no removed files (`artifact-comparison.json`).

During implementation the first source run was **7/10**: stronger assertions
caught a hidden comparison profile retaining its highlight after closure; fixed
by clearing that content. The first release run was **5/8**: the new direct helper
import lacked a hashed dependency edge; the one-line allowlist correction fixed
the graph and both public-page loads. Final runs above pass without relaxed
assertions or blind input retries. Native dialog-close synchronization and
frame-stable hit-testing are retained, also used for the release journey.

Evidence: `/Users/eric.bowman/.copilot/session-state/c466b4bf-506f-4d42-86e6-3b9b65774575/files/ux17-climbs-evidence/`.
Inspected `source/{1280,375}-climbing-*` captures for single-route profile, chosen
comparison climb, framed map and 200% text; also `release/*-release-climb-*`.
Cards wrap without clipped facts, selected segments are visible, and mobile
profile/map return controls are reachable. Pair profiles require vertical
scrolling on mobile; 200% text retains elevation range and distance endpoints.
These are agent-operated Chrome checks, not Safari, physical-device or human
usability tests. All owned browser processes/listeners closed. No bead writes,
commit, push or live deployment in this pass; no discovered beads or remaining
implementation blockers. Nonprogress recovery allowance: **0/2 consumed**.

## Earlier publication and review handoffs (historical)

**Decision: awaiting owner design approval.** This is the `kotr27-ux1.7`
design preview, not epic completion. Publication for evaluation is authorized;
approval of the design is not. Acceptance criterion 3 is **not passed**;
`.1–.6` remain blocked. Review 1 found four criterion-2 blockers; all four
corrective regressions now pass on the current source. The earlier Chrome
bootstrap error no longer reproduces. Fresh independent review is still
required; no review PASS is inferred from implementation tests.

The subsequent independent review passed the publication changes and criterion 1,
but retained a criterion-2 validation blocker after a **4/7** source run.
The input-synchronization correction below addresses that contradiction;
criterion 2 awaits fresh independent review, and criterion 3 still requires
owner approval.

## Authorized public preview — 11 December 2026

The owner said **“go ahead and just push it live so I can play with it”**.
This supersedes the unpublished-only restriction for owner evaluation, not the
design-approval gate or downstream implementation block. The separately labelled
entry is `/kotr27/preview/routes/` on the same Pages origin
(`https://ebowman.github.io/kotr27/preview/routes/` for the repository Pages URL).
This handoff prepares that artifact; it does **not** assert that deployment has
occurred. The parent must independently review, commit and publish.

The release builder emits only preview HTML, content-hashed runtime/style and
two additional pure helpers. Existing catalog/analysis/pack modules and verified
seven-route bytes are reused. The preview runtime binds the **hashed** pack
pointer; no raw `assets/route-pack.json`, server, tests, docs, unrelated prototype
trees or private files ship. Relative imports and fetches resolve under the Pages
repository prefix. Main home/player source and UI are unchanged. A comparison
against the HEAD builder using the actual project inputs found **all 41 prior
artifact files byte-identical**, including home HTML, production modules,
offline manifest and retirement worker; exactly five preview files were added.
The preview is not added to offline installation and registers no worker.

Current validation commands (all passed; no retry or recovery needed):

```sh
EVIDENCE_DIR=<session>/files/ux17-publish-evidence \
  node --test tests/release.mjs
EVIDENCE_DIR=<session>/files/ux17-publish-evidence/source \
  node --test prototypes/routes-experience/test.mjs
node --test tests/route-analysis.mjs tests/route-comparison.mjs tests/trip-route-graphics.mjs
node --check tools/build-release.mjs
node --check tests/release.mjs
node --check prototypes/routes-experience/app.mjs
git diff --check
```

Results: **8/8 release**, **7/7 prototype**, **62/62 helper** tests; syntax and
whitespace checks passed. Release checks cover deterministic hashes and exact
dependency closure, all seven verified routes through the hashed pointer,
desktop/375px compare/change-partner/advanced/paused-preview/return journeys at
the prefixed URL, Back to main with seven production choices, no third-party
preview requests or runtime exceptions, no source leaks, unchanged offline
contracts, warm-release behavior and installed legacy-worker retirement.
The source suite retains all four corrective regressions, 200% text, reduced
motion, loading/partial/error/retry and overlapping-route selection.

Evidence is outside the repository at
`/Users/eric.bowman/.copilot/session-state/c466b4bf-506f-4d42-86e6-3b9b65774575/files/ux17-publish-evidence/`:

- `1280-release-compare.png`, `375-release-compare.png` and corresponding
  `*-release-compare-full.png`: built preview, not a source-page substitute.
  Inspected directly: selected ride is clear, both profiles use labelled
  0–70 km / 0–1,800 m axes, comparison copy wraps without horizontal overflow,
  and the preview label/back link reflow on mobile. The mobile comparison
  needs vertical scrolling to see both profiles; full captures show both.
- `1280-release-network.json`, `375-release-network.json`: preview page traffic.
- `source/`: regenerated current-source corrective and journey captures.
- `artifact/`: retained actual-source release for independent review; its preview
  bytes match those used for the release captures (the fixture only replaces
  production configuration).

Owned loopback listeners closed, isolated Chrome processes exited and temporary
profiles/build fixtures were removed by test cleanup. No persistent server,
commit, push, merge, bead write or downstream implementation was performed.
Nonprogress recovery allowance remains **0/2 consumed**. This is agent-operated
Chrome evidence, **not native Safari qualification, physical-device testing,
human usability evidence or owner approval**.

## Publication review correction — queued dialog close versus test input

The reviewer observed paused progress `0` instead of `1` after browsing without
preview, and no overlap chooser at either width. The publication diff itself
passed review. These failed assertions are not dismissed as successful checks.

**Established cause:** source tests treated a CDP mouse/key acknowledgement and
the immediate removal of a dialog's `open` attribute as completed dismissal.
Native `close()` queues a later `close` event. The app's listener then restores
browsing scroll/focus, potentially **after the test has aimed its next input**.
The original passing capture runs introduced extra rendering opportunities;
their success did not establish reliable synchronization.

Two instrumented diagnostic runs (7/7 and filtered 3/3) did not reproduce the
reviewer's failures directly, but their actual event traces showed close handlers
running after later Fit/click actions. To establish causality rather than infer
it from passing reruns, a controlled negative-control experiment activated Back
and aimed the next action within one JavaScript task, then awaited the **real
native queued close event** before dispatching native pointer input at that
now-stale point. No fake close event or direct model-state mutation was used:

- At 900px, scroll changed **127 → 41**. The same point changed from Asolo's
  button to **Vicentine Hills · Long**; the pointer selected that different ride,
  so its next preview correctly started at **0**, not Asolo's retained **1**.
- At 1280px, scroll changed **356 → 63**; at 375px, **424 → 93**. Both points
  initially hit the map and no longer did after close restoration. Both stale
  clicks left the overlap chooser closed.

This is a controlled event-order diagnostic, not a human walkthrough or a claim
that those exact coordinates were captured in the reviewer's run. It reproduces
both reported failure mechanisms with the unchanged app. The production
behavior was not modified to accommodate automation.

Only `prototypes/routes-experience/test.mjs` and this record change in this pass:

- Register the actual dialog `close` listener **before** dismissal and await it
  before the next action. Assert the preview's restored focus.
- Aim real pointer input only when target geometry is identical across
  consecutive animation frames and browser hit-testing confirms the target.
  The geographic overlap click uses the same check on the map, still targeting
  the actual trace start. There are no fixed sleeps or repeated input attempts.
- Retain every behavioral assertion, adding explicit checks that the keyboard
  scrub reached `1` and that both intended browsing selections actually occurred.
- Optional `INPUT_TRACE_DIR` records bounded event/aim/focus/scroll diagnostics
  outside the repository. It is not needed for the passing no-capture run.

Current correction validation:

```sh
node --test prototypes/routes-experience/test.mjs
node --test tests/release.mjs
EVIDENCE_DIR=<session>/files/ux17-publish-evidence/input-corrected \
INPUT_TRACE_DIR=<session>/files/ux17-publish-evidence/input-corrected/traces \
  node --test prototypes/routes-experience/test.mjs
node --check prototypes/routes-experience/test.mjs
git diff --check
```

Results: **7/7 without captures or tracing**, unchanged release **8/8**, then
**7/7 with captures and traces**; syntax/whitespace checks passed. Corrected traces
show the actual close event before the next aim, including both overlap journeys.
Inspected `input-corrected/900-preview-inspection-resumes.png` shows Asolo paused
at 0.1 km (slider `1`); `1280-overlap.png` and `375-overlap.png` show the readable
seven named choices. Existing reset, stable camera, section feedback, 200% text,
keyboard, reduced-motion and error assertions remain passing.

Evidence within the existing external `ux17-publish-evidence/` directory:
`input-before/`, `input-no-layout/` (observational traces);
`input-cause/{900,1280,375}-queued-close.json` (controlled negative controls);
`input-corrected/` (final captures and `traces/`). All owned loopback servers and
Chrome profiles/processes were cleaned up. No application, build, release-test,
bead, Git state or unrelated file change is part of this correction.
No new discovered work; nonprogress recovery allowance remains **0/2 consumed**.
Fresh independent review and explicit owner design approval remain pending.

## Run and review

From the physical project root:

```sh
node prototypes/routes-experience/serve.mjs
```

Open `http://127.0.0.1:4177/prototypes/routes-experience/`. Stop with Ctrl-C.
`PORT=4180` can select another loopback port. No build, dependency installation,
Mapbox token, deployment or production page change is needed. The server exposes
only the prototype's page/styles/import graph and verified public pack bytes;
it does not serve repository directories, tests, configuration or private routes.
No review server is left running by the implementer.

Suggested owner review: choose a shorter ride; compare Standard and Long; inspect
a climb; preview and return. Review both a desktop window and 375px width. The
owner must approve this specific hierarchy and loop before engineering proceeds.
Agent checks below are not human usability trials or approval.

## Design decisions

- One Routes destination: seven named choices, one selected ride, one geographic
  diagram and one primary **Preview ride** action. Warm paper, forest green,
  restrained group colours and serif headings follow the existing rider language.
- The selected ride and its action precede the diagram on mobile; the seven
  choices form a full list, not a checkbox matrix. Desktop keeps choices beside
  the selected ride and diagram. A **Selected ride & preview** link returns from
  the list without another route picker or duplicate primary action.
- Distance and climbing lead. **Shortest first** is optional. Factual same-group
  differences answer the trade-off without easy/hard, safety or suitability claims.
- **Compare with** suggests the catalog's same-group Standard/Long partner.
  The chooser can directly select another ride. Two vertically aligned profiles
  share distance and elevation scales computed from **only that pair**. Positions
  are distance from each start, not assertions of shared locations.
- All loaded traces remain in one north-up diagram. The selected trace is thicker
  and brighter; quiet Long traces are dashed. Group markers match named legend
  entries. Nearby/overlapping traces open named choices rather than taking the
  topmost line. The ordinary button list is the equivalent keyboard path.
  Selection never starts preview or changes the camera. Fit all / Focus route
  are deliberate; touch scrolling is not captured.
- Climb/gradient detail stays in the same page, behind a disclosure. A climb
  button marks its actual segment white on the diagram without moving the camera.
  The explicit return link makes this usable on a narrow, scrolling page.
- Native modal dialogs support Escape and focus containment. Preview retains the
  browsing DOM, partner, detail, marked section, camera and scroll; Back restores
  Preview button focus. Only the same current preview ride retains its paused
  scrub position. Previewing a different ride resets to zero, including A → B → A;
  merely browsing another choice does not change the current preview ride.
  No preference storage is written.

## Real data and interpretation

The local source page reads `assets/route-pack.json`; the public build instead
binds its content-hashed pointer. Both verify the hash-pinned manifest, then use
`loadRouteAnalysis` and the existing pack contract for all seven public routes.
Two loader workers share this prototype's one analysis map. No invented route
fixtures, terrain, numbers or place markers are used. The server separately
validates the complete pack before exposing its allowlisted files.

Names come from the catalog with source prefixes/underscores removed. “Standard”
means the catalog's `short` variant (not a newly approved organizer label).
Group membership comes from the catalog, not the prior prototype's shifted day
labels. No calendar is asserted.

| Ride | Derived distance | Processed climbing |
| --- | ---: | ---: |
| Warm-up | 19.7 km | 83 m |
| Vicentine Hills · Standard | 66.9 km | 998 m |
| Vicentine Hills · Long | 86.6 km | 1,789 m |
| Asolo · Standard | 57.5 km | 707 m |
| Monte Grappa · Long | 63.2 km | 1,756 m |
| Brentha Valley · Standard | 53.4 km | 681 m |
| Brentha Valley · Long | 85.2 km | 1,723 m |

Horizontal haversine distance and the existing 250 m elevation-window recipe
are reused without recalibration. Deltas are calculated before rounding:
Asolo is **5.7 km shorter / 1,049 m less climbing** than Monte Grappa;
Vicentine Standard is **19.7 km shorter / 792 m less climbing** than Long.
Source-listed totals differ and are not silently mixed with processed profiles.
Public exports were observed 24 November 2026; provider revision/calendar and road
conditions are not verified.

All seven analyses contain sparse-point warnings, disclosed alongside the ride.
Both Brentha sources have absolute window gradients above 25%, flagged inline
without treating those values as verified road gradients. The Standard source
has a particularly extreme processed uphill window (68.4%); detail keeps the
caution visible. Climbs reuse the existing 500 m / 30 m gain / 3% average
threshold. “8% or more” distance sums qualifying uphill windows; it is not an
instantaneous grade measurement.

## Initial agent walkthroughs and refinements

These were **agent-operated Chrome walkthroughs**, not novice/expert participants.
No human quotes, timing claims, testimonials or approvals are inferred.

1. **Shorter ride:** keyboard-selected Shortest first, found Warm-up at 19.7 km,
   then selected Asolo and read its 5.7 km / 1,049 m trade-off against Monte Grappa.
   Selecting Monte Grappa kept the map framing and did not enter preview.
2. **Climbing comparison:** opened Compare with on Monte Grappa; Asolo was
   suggested. Both profiles used 0–70 km / 0–1,800 m axes despite the other five
   routes. Opened detail and marked Monte Grappa's 10.75–20.5 km section
   (displayed 10.8–20.5 km), about 853 m gain / 8.7% average, on its trace.
   Changed the partner directly to Warm-up. No geographic correspondence between
   equal-distance profile positions is claimed.
3. **Preview/return:** focused the route deliberately, opened the paused
   simulation, used the keyboard scrubber, returned with Escape and Back.
   Tests verified route, partner, open disclosure, marked climb, camera, exact
   browsing scroll and restored button focus; reopening retained paused position.
4. **Resilience/access:** opened overlapping-route choices from the real shared
   start; dismissed with Escape; selected through keyboard buttons; rehearsed
   unavailable map background and confirmed selection did not retry it.
   Used 375px touch scrolling across the map, reduced-motion preference,
   200% root text sizing and a disclosed long-name layout stress string.
   Real HTTP 503 tests cover whole-collection and one-route failure; clearing the
   single-route fault and pressing Retry restores its genuine analysis.

Concrete refinements from inspection: the first layout buried Preview below the
map/list, so the selected card now leads; missing-route map copy incorrectly said
“highlighted”, now explicitly “selected trace unavailable”; list rebuilding now
restores keyboard button focus; heading anchors are focusable. Initial screenshots
were inspected for route emphasis, legible equal axes, overflow, dialogs and
large-text wrapping. At 200% the page is intentionally taller, not compressed.
That initial inspection missed the large-text **preview** ticks and the three
transition edge cases subsequently found by independent review.

Test-harness corrections were also necessary: native key events needed their
text payload, the first scale expectation incorrectly guessed 1,600 m instead of
the verified 1,800 m, and overlap targeting needed to scroll the SVG canvas rather
than its path into view. Earlier runs failed those assertions; they are not
reported as passes. No nonprogress recovery attempts were consumed (allowance: 2).

## Corrective pass 1 — historical findings and validation error

This section records the earlier failed validation; the current passing run and
captures above supersede its final-source bootstrap blocker, not its history.

The live bead remained `in_progress`, assigned to Eric Bowman, with unchanged
scope. The parent's `ux17-corrective1-start.json` baseline was verified before
edits; its newer bead notes supersede the original snapshot.

Four focused regressions were added through real public controls and the existing
Chrome helper. Against the unfixed page all four failed. The initial filtered
invocation accidentally registered no matching top-level tests; that result was
discarded, registration corrected, then the four failing tests actually ran.

Implemented corrections:

1. **Progressive camera stability:** retain the geographic x/y functions and
   expand available bounds as verified inventory arrives. Do not replace the
   coordinate system underneath the camera. A test holds Warm-up's real geometry
   request, focuses Vicentine, releases the request and compares rendered
   bounding boxes plus five screen-space samples, not just camera values.
2. **Truthful section feedback:** derive the live message from the section drawn
   on the map, and invalidate it when it leaves the selected/comparison pair.
   Partner change, route change, closing comparison and reopening the suggested
   comparison all assert zero white paths, zero pressed climb buttons and empty
   feedback after invalidation.
3. **Current preview identity:** replace the per-route position dictionary with
   one current preview position. Keyboard scrub tests cover A → A resume,
   A → B → A zero reset, and browsing B without preview before returning to A.
4. **Large-text ticks:** a narrow typographic container moves the full elevation
   range above the plot and shows only the full-axis distance endpoints below.
   The optional midpoint tick is omitted, not concatenated or wrapped. Data and
   pair scales are unchanged. Tests check visible tick separation and single-line
   value/unit labels, not just page overflow.

The first corrected run (`ux17-c1-green1`) passed **7/7** tests: four new
regressions plus the original three journeys. Inspected captures showed Vicentine
at **344.334 px wide both before and after** late Warm-up arrival, identical x/y/
height and **0 px delta at all five samples**. The 375px/200% preview showed
`Elevation: 0–400 m`, distinct `0 km` / `60 km`, and a readable real Asolo profile.
This is agent evidence, not owner approval.

Inspection also found a coupled regression: retaining geographic units shrank
Fit-all map marker labels. A final narrow adjustment gives markers screen-sized
text/circles, proportional Fit-all padding, and redraws markers on window resize.
It adds a rendered marker-size assertion. **That final adjustment has not received
browser validation or a new capture.**

Final commands:

```sh
node --check prototypes/routes-experience/app.mjs
node --check prototypes/routes-experience/serve.mjs
node --check prototypes/routes-experience/test.mjs
EVIDENCE_DIR=/Users/eric.bowman/.copilot/session-state/c466b4bf-506f-4d42-86e6-3b9b65774575/files/ux17-impl-evidence/corrective1 \
  node --test prototypes/routes-experience/test.mjs
node --test tests/route-analysis.mjs tests/route-comparison.mjs tests/trip-route-graphics.mjs
```

Syntax passed; reused-helper tests again passed **62/62**. The final seven browser
tests could not bootstrap Chrome: `Chrome DevTools pipe transport closed`, no
startup targets, empty stderr, before any page loaded. Two unchanged single-test
retries using `--test-name-pattern='Corrective: late inventory'` failed identically.
No provider, model, browser setting, security setting or automation transport was
changed. Browser retries are **2/2 consumed**; stop pending operator disposition.
Nonprogress recovery allowance remains **0/2 consumed**. Four reported behaviors
were corrected and passed the earlier focused run, but this final-source
validation blocker prevents reporting criterion 2 or the bead as passed.

Evidence under `…/files/ux17-impl-evidence/corrective1/`:

- `1280-progressive-focus-before.png`, `1280-progressive-focus-after.png`,
  `progressive-focus.json`: stable rendered geography from the passing run.
- `1280-section-cleared.png`: comparison after invalidating the marked section.
- `900-preview-A-B-A.png`: Asolo returns paused at zero after previewing Vicentine.
- `375-text-200-preview-bottom.png`, `text-200-preview-ticks.json`: readable
  large-text full-axis labels, inspected directly.
- Standard desktop/mobile/compare/advanced captures were regenerated too.

These captures precede the final marker-only adjustment; do not treat them as
exact-final-source qualification. `corrective1-before/` retains the unfixed
regression captures. Width-named network files were overwritten by failed
bootstrap runs and are **not** traffic evidence for the earlier passing run.

Every invocation reported owned loopback closure and owned Chrome exit/profile
cleanup, including failed bootstraps (whose exit code was reported as null, not
0). No user browser/server was targeted and no persistent review server remains.
Only `app.mjs`, `style.css`, `test.mjs` and this document changed in this pass;
the prototype HTML/server, production, Beads and foreign work were not edited.
Final read-only fingerprint verification against `ux17-corrective1-start` reported
exactly those four paths and `changed_state: []`; HEAD, branch, index, current bead
record and all other file bytes matched. A process-ID check found none of the
passing-run or failed-retry owned Chrome processes remaining. Syntax and changed-
file whitespace checks passed after the final source adjustment.

## Initial validation (historical; not the final corrective source)

```sh
node --check prototypes/routes-experience/app.mjs
node --check prototypes/routes-experience/serve.mjs
node --check prototypes/routes-experience/test.mjs
EVIDENCE_DIR=/Users/eric.bowman/.copilot/session-state/c466b4bf-506f-4d42-86e6-3b9b65774575/files/ux17-impl-evidence \
  node --test prototypes/routes-experience/test.mjs
node --test tests/route-analysis.mjs tests/route-comparison.mjs tests/trip-route-graphics.mjs
```

Results: syntax checks passed; **3/3 focused browser tests passed** in installed
Google Chrome, using the repository CDP helper and isolated owned profiles;
**62/62 reused-helper tests passed**. No separate lint configuration/dependency
was introduced. Browser tests assert no page third-party requests, no runtime
exceptions, no persistent ride storage, no horizontal overflow at 375px or 200%
text, and 404 for repository/test paths outside the server allowlist. This is
focused prototype validation, not release qualification or native Safari evidence.

Evidence directory is the `EVIDENCE_DIR` above. Representative captures:

- `1280-browse.png`, `375-browse.png`: integrated first impression.
- `1280-compare.png`, `375-compare.png`: real contrasting pair, labelled axes.
- `1280-advanced.png`, `375-advanced.png`: climb choice and geographic highlight.
- `1280-preview.png`, `375-preview.png`: actual viewport/modal captures.
- `1280-overlap.png`, `375-overlap.png`: named shared-road candidates.
- `1280-text-200.png`, `375-text-200.png`: full-page text-only enlargement.
- `1280-map-unavailable.png`, `375-map-unavailable.png`: disclosed provider demo.
- `900-loading.png`, `900-partial.png`: explicitly labelled design rehearsals.
- `900-collection-unavailable.png`, `900-actual-partial.png`: real HTTP failures.
- `1280-network.json`, `375-network.json`, `900-network.json`: observed page URLs.

The initial final focused run closed its three loopback listeners and owned Chrome PIDs
9521, 9590 and 9634, with exit code 0 and temporary-profile removal reported.
Earlier validation runs also completed their owned cleanup. No existing browser
or user server was targeted. Source changes are confined to the new prototype
directory and this document; no commit, task-state write, publication or downstream
implementation is part of this handoff.

Initial preservation was verified with the parent's read-only fingerprint helper:
`python3 …/files/oan-check.py verify ux17-claimed-20261210` plus the six exact
changed paths. It reported only those six new files and `changed_state: []`:
HEAD, branch, index, bead record and every pre-existing file (including passive
Beads export and foreign edits) matched the claimed baseline. The shell has
`python3`, not a `python` alias; the initial alias invocation did not run.

## Deliberate prototype limits

- Map background is a **disclosed unavailable-state demonstration**, never a
  successful provider connection. There are no tiles, provider retries on selection
  or third-party traffic. Retry explicitly reopens the disclosure/demo.
- Preview is a **paused design simulation** with real geometry/elevation and a
  manual scrubber, not the production player, real-time animation or navigation.
  It does not integrate production URL/preferences/player lifecycle.
- View context survives preview/return in this page, not reload. No direct route
  deep links, pan/zoom renderer or production cache architecture are implemented.
  Publication adds only the isolated preview release graph described above.
  Focus route may crop other routes until Fit all.
- Loading/partial rehearsals are labelled in-page; actual fetch failures use the
  same unavailable UI. An unavailable route stays named in the list but has no
  fabricated trace or metrics.
- Long-name stress uses explicitly labelled test text, never invented geography.
  Chrome device emulation is not physical-phone or human usability evidence.
  Safari was neither probed nor repaired.

**Owner decision still required:** approve or give concrete feedback on this
specific integrated browsing/comparison/preview experience. Until then leave
`.7` unfinished and production work blocked.
