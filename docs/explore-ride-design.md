# Explore the ride — experience contract v1

## Native-detail corrective candidate — 2026-11-29, kotr27-s1m

**Implementation candidate; fullscreen qualification remains blocked. Not independent PASS or publication.**
This supersedes the historical pixel/source caps and foreground-stall/rate-change pause policies below.
Prior native-detail package (retained): `/tmp/kotr27-s1m-final`, release
`82a94063afa64873460d0124d176af06efe4970a1c2100e7ac0a56964dd1ce04`
(76 files, 4,215,233 bytes). No route, physics, credentials or account changes.

### Actual causes and corrections

- Satellite z12 / DEM z11 were app caps, with separate detail sources created
  only by Rider. Now all five presets share one satellite source using provider
  TileJSON (maxzoom 22 observed) and the existing guarded `rider-dem` source at
  tileSize 512 / maxzoom 14 from entry. No route prefetch or forced maximum-zoom
  requests: the SDK chooses view-appropriate tiles. The existing z10 cover is
  retained only underneath refinement for oblique coverage, not as detail proof.
- The global DPR getter and render-event 4m rejection confused valid native
  allocations with failure. Negative control actually rendered DPR 1.3885 rather
  than 2 at 1920×1080; final native canvas/buffer/depth are 8,294,400 pixels there
  and 14,745,600 at 2560×1440 DPR 2. Removed both policies, not just the message.
  ResizeObserver/window resize use `map.resize()`. Pinned 2.15 needs the existing
  synchronous, restored one-CSS-pixel width nudge for DPI-only resize; this is
  custom lifecycle glue, not a private SDK write. Context/auth/allocation failures
  and near-road safety still fail explicitly. The exact reported popup was not
  reproduced in the pre-change native run; downscaling was.
- A second detail bottleneck was the app's global four-image-request throttle:
  the settled-detail probe timed out with high-zoom tiles queued, no HTTP/SDK
  errors and only coarser imagery loaded. SDK-default concurrency removes this
  unnecessary restriction, but does not guarantee completion in five seconds.
  The corrected lifecycle probe below verifies loaded satellite z17 before any
  Rider toggle and z22 in Rider. Geographic imagery may still be upsampled.
- At 1280×560 the 18dvh spacer plus short-height 30dvh margin made the player
  793px tall and put Play at y701. A height-responsive spacer and removal of the
  second margin fit all default controls in 560px (Play y469). Normal
  1280×720, 1440×800/900 and 375×812 remain accessible; 200% text intentionally
  scrolls, including back from mechanics to all camera controls.
- Manual pan/rotation, visible-window blur and Return no longer call Pause in
  the primary app. Camera ownership is separate from the ride clock. Explicit
  Pause, hidden/frozen-page lifecycle, transactional scrub restoration, input/
  mode new-trial semantics and legacy Explore camera/visibility semantics remain intact.

### Playback follow-up: late frames and speed selection

The scheduler's `gap > 250` branch explicitly paused the model; the rate UI,
modeled setter and recorded setter each explicitly paused too. Positive late
frames now drop fractional debt/rebase adjacent snapshots without model writes,
then advance from a fresh wall anchor. No late-frame warning or catch-up burst.
Rate changes preserve playing/paused/finished state and rebase without advancing
model/source time. The UI retains its single RAF, cancels an active scrub safely,
and does not resume a paused user. Shared Explore rate consumers use the same
state-preserving contract; camera manipulation still has its legacy pause policy.
Nonmonotonic clocks, explicit Pause and hidden pages still pause. No physics change.

New package: `/tmp/kotr27-s1m-playback-candidate`, release
`bec6b6dc1d746f78bb7dff0462710c9e41cfdbc1d965375f989b8191b78dd553`
(76 files, 4,215,801 bytes). Playback extension awaits fresh independent review.
Commands used `node --test --test-concurrency=1 --test-reporter=tap`; native tests
used `KOTR_INTEGRATION_BUILD=/tmp/kotr27-s1m-playback-candidate`.

| Arguments | Actual outcome |
|---|---|
| `tests/{ride-simulation,route-playback,recorded-replay,ride-comparison,route-pace}.mjs` | **69 passed**. Strengthened comparison then passed alone with `--test-name-pattern='same scheduler interpolation' tests/ride-comparison.mjs`. Four new unit negative controls failed against the original forced pauses before the fix. |
| `--test-name-pattern='built playback continuity\|built Relive playback continuity' tests/rider-home.mjs tests/ride-relive-browser.mjs` | Relive **passed**; modeled observer literal failed installation. Corrected model-only `--test-name-pattern='built playback continuity' tests/rider-home.mjs`: **passed**. Both final native cases pass; no all-green combined run is claimed. |
| `--test-name-pattern='built transactional scrub\|built Relive scrub\|built cockpit:' tests/rider-home.mjs tests/ride-relive-browser.mjs` | **5 passed**: desktop/phone model and private scrub accounting, finish/input lifecycle, actual 320ms stall and hidden pause. |
| `--test-name-pattern='final public artifact' tests/final-qualification.mjs` | **1 passed**, two independent identical builds, hashes, seven revisions and privacy closure. Syntax and `git diff --check` passed. |

JSON/screenshots: `/tmp/kotr27-s1m-playback-evidence/playback-{model,relive}.*`;
both screenshot outputs inspected. Trusted rate events preserve exact model/source
state; recorded 0.5/1/2/4× deltas match actual adjacent RAF timestamps. Modeled
320/1200/320ms blocks yielded late gaps 300/1199.9/300.1ms with **zero** model
advance/debt and automatic subsequent progress; 281/272 unique modeled/recorded
RAF ticks, no duplicate loop. The initial new native fixture also failed on an
unsupported helper and an already-latched pre-stall RAF; the corrected observer
checks the actual late scheduler boundary, not an assumed first callback.
No deadline inflation, GUI retries or repeat of the prior rendering matrix.

### Mapbox comparison and honest limits

Followed: [satellite coverage/zoom reference](https://docs.mapbox.com/data/tilesets/reference/mapbox-satellite/),
[official terrain example](https://docs.mapbox.com/mapbox-gl-js/example/add-terrain/)
(`style.load`, raster-dem 512/14, `setTerrain`), and
[public map lifecycle](https://docs.mapbox.com/mapbox-gl-js/api/map/#map#resize).
Satellite coverage is global z16, regional z18 and selected z21+; TileJSON's
maximum is not a promise of new photographic detail at every coordinate.
Native pixels cannot create missing imagery or model road cuts. The near-road
view still stretches aerial photography; it is not Street View.
Still custom: camera geometry/transitions, lifetime request/cache limits, coarse
cover, and pinned 2.15 read-only DEM/depth/raster proof. Those private proof reads
are **not** official APIs. No SDK upgrade, DPR spoof or new private mutation.

### Reproduction and evidence

All Node tests used TAP and natural process exits, with our browsers serialized.
For browser commands below set `KOTR_INTEGRATION_BUILD=/tmp/kotr27-s1m-final`;
set `RIDE_EXPLORER_EVIDENCE_DIR` to a new evidence directory.

| Actual command (`node --test --test-reporter=tap`, plus `--test-concurrency=1` for multiple files) | Outcome |
|---|---|
| `--test-name-pattern='detail settlement observer\|built everyday native detail' tests/rider-home.mjs` | Final correction **2 passed**: final-pose idle, all tiles loaded, fresh exact-sequence proof in all five views. |
| `--test-name-pattern='browser startup\|browser bootstrap' tests/release.mjs` | **2 passed**: exact startup-target selection and unchanged 60s bootstrap / 15s command gates. |
| `--test-name-pattern='built D1 Long high-DPI\|built everyday short windows\|built everyday camera ownership\|built public terrain\|native Chrome real WebGL' tests/rider-home.mjs tests/ride-relive-browser.mjs tests/route-flyover-browser.mjs` | Final **5 passed**: native DPR/dimensions, wheel/pinch, changed heights/focus/scroll, text recovery, explicit/hidden pause, privacy, synthetic-provider legacy context loss. 43 already queued **public** requests after private entry; zero private provider inputs/requests. |
| `--test-name-pattern='all presets start\|manual missing viewport\|route replacement resets\|genuine initialization' tests/route-flyover.mjs` | Final **4 passed**: native pixels/default concurrency and unchanged fatal-failure/budget isolation. Initial full adapter run was 31 pass / 3 obsolete 240-budget failures; those three now test the shared full-detail lifetime budget, not relaxed failure handling. |
| `--test-name-pattern='final public artifact' tests/final-qualification.mjs` | Final **1 passed**: independent repeat build, bytes/hashes, seven revisions and privacy closure. |
| `tests/ride-simulation.mjs tests/ride-clock.mjs tests/ride-comparison.mjs tests/ride-insights.mjs tests/route-playback.mjs` | **54 passed**, unchanged by the final concurrency-only correction. |
| `--test-name-pattern='release/offline graph\|final public artifact\|real pack has seven\|closed publication graph' tests/release.mjs tests/final-qualification.mjs tests/route-pack.mjs` | Earlier candidate **4 passed**. |
| `--test-name-pattern='integrated packaged\|terrain readiness\|built Relive scrub\|built Relive (1440\|375):\|built public terrain\|opt-in →\|native Chrome packaged controls\|native Chrome real WebGL\|native manual and follow missing' tests/explore-integration.mjs tests/ride-relive-browser.mjs tests/offline-packs.mjs tests/route-flyover-browser.mjs` | Earlier candidate **16 passed**: both integrated motion journeys, private scrub/replay, truly disconnected save/reload/export/delete, legacy denied/missing providers. Final differs only by removing the global image throttle. |

Final screenshots/JSON: `/tmp/kotr27-s1m-correction-reviewed-candidate/everyday-detail*` and
`/tmp/kotr27-s1m-final-evidence/{native-pixels*,everyday-*}`. Opened and inspected
settled aerial/Rider, short desktop, phone 200%-text camera and Retina views.
Earlier native control/scrub/integration images remain in `/tmp/kotr27-s1m-evidence`.
Before/failing evidence remains in `/tmp/kotr27-s1m-before-evidence` and
`/tmp/kotr27-s1m-detail-diagnostic`; no earlier failure is relabelled PASS.

**Review correction (test-only; package/runtime unchanged):** the fresh reviewer
reproduced the five-second polling failure in Rider despite current coverage.
`/tmp/kotr27-s1m-correction-diagnostic/everyday-detail.json` records a paused,
nonmoving final camera at 25,079.8ms, with 57 satellite tiles pending; actual SDK
idle at 25,806.6ms has zero pending tiles. High-zoom HTTP requests completed in
50–167ms after the queue released. Follow-up passive Cache API observations in
`/tmp/kotr27-s1m-correction-cache-gui/everyday-detail.json` measured
`Cache.match` delays up to 3,406ms, before fetch. Pinned 2.15's
[cache-before-fetch path](https://github.com/mapbox/mapbox-gl-js/blob/v2.15.0/src/util/ajax.js)
and [tile cache](https://github.com/mapbox/mapbox-gl-js/blob/v2.15.0/src/util/tile_request_cache.js)
explain why healthy queued work need not finish within that arbitrary poll.
No permanently stuck/offscreen load, continuous camera motion or provider error
was observed. Cache contents, source limits and SDK behavior were not bypassed.

The fixture now uses one event-based readiness promise (existing 14s bound,
inside unchanged 15s CDP limit), replacing coverage → 5s polling → coverage.
It ignores idle during custom transitions and requires final-pose idle,
`areTilesLoaded() === true`, and fresh matching proof for that same pose.
Deterministic observer cases reject early idle, pending tiles, stale/wrong-view
proof and changed poses. A native timing control holds **one real cache result**
for 6,001.5ms; Rider then qualifies after 7,456.7ms with loaded z22 and current
proof. Command: `KOTR_DETAIL_CACHE_DELAY_MS=6000 node --test --test-reporter=tap
--test-name-pattern='detail settlement observer|built everyday native detail'
tests/rider-home.mjs` with the package/evidence environment above: **2 passed**.
Durable timing, HTTP completion, source states, camera/frame and worker-target
evidence: `/tmp/kotr27-s1m-correction-held-cache/everyday-detail.json`.
No model/privacy suites were repeated for this test-only correction.

**Remaining qualification:** after three failed pipe GUI launches, a distinct
owned-profile localhost WebSocket launch established DevTools in 2.44s, exposed
only extension-worker targets (no page), then closed its transport at 7.37s
while the owned launch PID had not yet exited. Cleanup then exited that PID
normally. Stderr contained only the DevTools endpoint. Aqua was available; no
application page or permission denial was observed, so no application defect
or extension/policy cause is inferred. Exact evidence:
`/tmp/kotr27-s1m-correction-cache-gui/gui-startup.json`; the opt-in command was
`KOTR_RIDE_FULLSCREEN=1` with `--test-name-pattern='built everyday visible browser'`
on `tests/rider-home.mjs`. It **failed before application entry**, not PASS.
The fixture's optional port transport retains unique-profile and exact-target
checks; it never attaches to foreign pages. Recovery allowance **2/2 consumed**;
no further GUI launch attempts. Real DOM Fullscreen API return and native
browser-menu zoom remain unverified; DPR/viewport and CSS text tests do not
substitute for them. Earlier intermittent Asolo timeouts passed their focused
reruns and integrated journeys, but their original cause remains unestablished.
Parent owns fresh review and environment disposition. No foreign browsers,
preview 4177, Beads, index, commits or publication were changed.

## Qualified candidate handoff — 2026-11-28, kotr27-qy7.4

**Ready for fresh independent review, not independent PASS or publication.**
The parent retained the literal half-viewport criterion and authorized the
bounded compact-layout correction. The initial blocked handoff below remains
historical; its geometry blocker and previously unreachable integration steps
are now resolved. Root, branch, HEAD and already-owned assignment remain as
recorded below. No task/Git/publication writes were performed.

### Final artifact and bounded changes

`Q=/tmp/kotr27-qy7-4-qualification.2ndh7k`; use **`$Q/candidate-release`**,
not any earlier candidate directory.

- Release: **`380a0c830538e53610ea1442c301ba17c1d69123e75b48ea4c3c672ea3c6a488`**
- Full sorted-tree SHA-256:
  `9e0bda11a1c16cea529056c33e3f1e6cf6719b0453cf8dc23ff763666172a5da`
- `node tools/build-release.mjs "$Q/candidate-release"` and
  `node tools/build-release.mjs "$Q/release-rebuild"` produced **76 identical
  files / 73 manifest resources**. Compared sorted inventories and every byte;
  tree digest hashes each relative `path + NUL + bytes + NUL`.

The camera utilities now share a compact row, with a reserved Return slot that
does not move the seven persistent viewpoint/zoom targets. Cadence/gear are a
fourth telemetry reading; phone gearing and effort share a row. Actual label
widths fit without reducing text size. Removed unnecessary phone credit margin
and the now-empty private-replay gearing container's 12px padding. Private
cadence remains visible; simulated gear/effort controls remain unavailable as
before. No physics, provider, terrain-proof or route-data changes.

Clear-road checks now subtract the lowest of header, camera strip and status,
not camera controls counted as road. **No half-height threshold was lowered.**
These existing checks explicitly collapse Profile before measuring. Default
Profile remains visible and **96px** high; it meets the separate useful-road
criterion, not a claim of half-height road while open.

| Rendered condition | Desktop 1440×900 | Phone 375×812 |
|---|---:|---:|
| Root-live, Profile collapsed | 476.16px | 416.83px |
| Integrated, collapsed with baseline HUD | 459.92px | 407.75px |
| Default visible 96px Profile, compact journey | 376.16px | 316.83px |

### Actual final validation and rendered evidence

All commands below use `node --test --test-reporter=tap`. For final browser
commands, `KOTR_INTEGRATION_BUILD="$Q/candidate-release"`; evidence directories
were `$Q/root-final` and `$Q/integrated-final-ready`. Relive checks emit TAP
evidence but do not save screenshots through the evidence-directory variable.

| Exact command / selection | Actual result |
|---|---|
| `node --test --test-reporter=tap --test-name-pattern='built Relive scrub\|built Relive (1440\|375):' tests/ride-relive-browser.mjs` | **4 passed**, 33.32s. Both source-time scrub and layout/private checks, zero external requests; recorded cadence retained. |
| `node --test --test-reporter=tap --test-name-pattern='built root live Chrome\|built camera layout' tests/rider-home.mjs` | **2 passed**, 76.61s. Root-live covers both sizes, native pan/Return, route changes and Back. Seven targets stable with wrapped notices and visible Return at both sizes and 100%/200% text. |
| `node --test --test-reporter=tap tests/explore-integration.mjs` | **3 passed**, 119.91s after the readiness-fixture correction below. Both complete journeys reached private import, recorded replay and public return; zero private provider inputs and zero queued public requests in these runs. |
| `node --test --test-reporter=tap --test-name-pattern='release/offline graph\|real pack has seven\|closed publication graph' tests/release.mjs tests/route-pack.mjs` | **3 passed**, 6.82s; unchanged route bytes, pinned resources and closed publication graph. |

The immediately preceding compact-v5 package also passed **11 native checks**
in 303.05s, with
`KOTR_INTEGRATION_BUILD="$Q/candidate-compact-v5"`
and `RIDE_EXPLORER_EVIDENCE_DIR="$Q/native-v5"`:
`node --test --test-reporter=tap --test-name-pattern='built camera layout|built compact cockpit|built five viewpoints|built transactional scrub|built 375px enlarged|built root live Chrome|built baseline:|built sections:' tests/rider-home.mjs`.
This covered five-view journeys, native mouse/touch/key scrubbing, prior-play
restoration, 200% text, mechanics, baseline/2D return and seven identities.
Final runtime differs from that package only in hiding the empty Relive gear
container; the directly affected Relive checks and full integration/root
journeys were rerun above. The earlier **111 model/package**, three controlled
14-second delays, offline and legacy/missing-data results below remain evidence
for unchanged areas, not falsely reported as rerun on this final hash.

Final 30-second integrated motion runs each produced **1,800 poses**, p95
19.0/18.8ms, with zero ≥200ms holds, hidden-map samples, model mismatches or
status churn. Both Asolo manual pan/Return journeys passed. Root-live recorded
720 poses per 12-second interval. These are bounded observations, not a
long-duration or physical-phone performance certification.

Final rendered inspection at **1440×1000** used
`node "$Q/journey.mjs" candidate-release` and native screenshot-visible controls:
Fly, drag to the Grappa climb, five views, zoom while playing, pause, harder
gear, collapse Profile and Routes. Screenshots
`qualified-1440x1000-{entry,fly,rider,chase,aerial,side,cinematic,mechanics,collapsed,returned}.png`
show stable controls, visible default profile, 165W / 41rpm / 34×24 after the
gear change, and the actual returned route page. The final Cinematic frame
honestly says terrain detail unverified; it is not claimed as near-road proof.
No horizontal overflow was observed.

Also opened and inspected final
`integrated-final-ready/integrated-{1440,375}-grappa-ghost.png` and
`integrated-final-ready/integrated-375-private-actual.png`, plus
`native-v5/compact-{1440,375}-text200-controls.png`.
Public phone controls/status remain readable with genuine clear road. At 200%
text, scrolling retains access rather than forcing everything onscreen.
Advisory polish: enlarged desktop “Steady” and phone private cadence provenance
wrap awkwardly, but values, provenance and controls remain visible/readable.
No new panel or broader product change was pursued.

### Failed corrections retained as history, not relabelled green

- Compact v1/v2 improved desktop but phone remained **393.75px < 406px**.
  Strengthened Return/200% coverage exposed another **2.45px** target movement.
  Measured actual label widths and removed an inline-button baseline strut by
  using a flex Return slot, rather than weakening target comparisons.
- v3 root-live passed, but Coasting provenance wrapped and failed compact
  geometry. v4 fixed that width; full desktop integration passed, while phone
  with pinned HUD remained **399.75px < 406px**.
- v5 removed unnecessary 8px credit spacing: full integration **3 passed**
  (134.55s) and native selection **11 passed**. Follow-up Relive was **3 passed /
  1 failed**, phone `309.953125 + 96 < 406`; removing the empty gearing padding
  restored the existing criterion. Final Relive is **4 passed** above.
- First final-hash integration was **2 passed / 1 failed**: desktop observer
  setup ran before terrain markup existed. The fixture used
  `!document.getElementById('fly')?.disabled`, which accepts absent markup
  (`!undefined`). Changed it to `?.disabled===false`, requiring an actual
  enabled Fly before setup. No added sleep, timeout inflation or automatic
  assertion retry. The subsequent complete run passed both sizes.

All runners exited naturally, with unchanged 60s bootstrap / 15s command
deadlines. Corrections used concrete changed hypotheses and measurable checks;
no unchanged-finding retry loop was used. Historical unexplained phone SDK
failure below remains uncertainty, not silently classified as unrelated.

### Parent handoff

Same seven owned paths listed below; no discovered beads or new planning file.
`node --check prototypes/rider-first/app.mjs`, both changed test files, and
`git diff --check` passed. Final comparison against `correction-baseline.json`
found exactly those seven changed paths, all other **281** fingerprints and
the exact index/HEAD preserved. An initial comparison to the older baseline
also flagged `.beads/issues.jsonl`: reconciled against the parent's intervening
disposition handoff, its current bytes exactly match the correction baseline.
No child Beads write occurred. Final read verification remained
`kotr27-qy7.4 / in_progress / Eric Bowman`.
Candidate and evidence remain available; owned helper/browser exited normally
with zero reported exceptions. Existing preview/user browsers were preserved.
Fresh independent reviewer must repeat black-box packaged desktop/phone
journeys **before source inspection**, then assess the diff and child/root
prepublication criteria. Independent PASS, commit/closure and publication are
still parent responsibilities.

Public smoke after approved publication: compare live manifest and every
resource hash; cold/warm desktop and phone Grappa/Asolo/D1; Fly, five views,
moving zoom, bidirectional scrub/play restoration, power/cadence/gear and Back;
delayed-data recovery plus private/offline behavior. Record live URL/hash and
actual outcomes before root closure. This handoff makes no live-site claim.

## Initial blocked qualification — 2026-11-28, kotr27-qy7.4 (historical)

**BLOCKED, not a publication PASS.** Owned assignment read-verified as
`in_progress / Eric Bowman`, physical root
`/Users/eric.bowman/Projects/src/kotr27`, branch `epic/kotr27-qy7`,
HEAD `012cc565439b3036c27b5a71ddd5dcb540ce6e00`. No claim, Beads write,
stage, commit, close, merge, push or deployment by this child. Earlier sections
are historical evidence, not claims that this candidate has independent review.

### Candidate and exact byte identity

Owned evidence directory `Q=/tmp/kotr27-qy7-4-qualification.2ndh7k`.

- Initial, pre-correction artifact: `$Q/candidate`, release
  `9ebecc1746c27ae497640eca8dd369a81843e95bea5cdc79069c6e682e24d99f`.
- Handoff candidate: `$Q/candidate-final`, release
  **`eb577601348950cd591e2ea93121697e416d0f79d48cd337667f7de3363e40af`**.
- Independent second build: `$Q/rebuild`; all **76 files byte-identical**,
  including HTML, worker and manifest, with 73 manifest resources. Full tree
  SHA-256 `c3fd00f4097742f9f771f6ab138a3c14d1015ca2b74d14854424a1d70f849d21`
  uses sorted relative paths, each hashed as `path + NUL + bytes + NUL`.
  This is a local candidate, **not the live Pages artifact**.

Commands: `node tools/build-release.mjs "$Q/candidate"`, then after the
layout correction `node tools/build-release.mjs "$Q/candidate-final"` and
`node tools/build-release.mjs "$Q/rebuild"`. A Node `readdir/readFile`
comparison asserted identical sorted inventories and every file's bytes;
the release IDs above came from the built `offline-release.json`.

### First-person rendered journeys and bounded correction

Before player selector/source inspection, the initial exact package was
explored through screenshot-visible controls using native CDP mouse/touch/key
input, in a fresh isolated Chrome profile. Desktop **1440×1000** and touch
**375×812** both reached Grappa, Asolo and D1 Vicentine Hills, entered Fly and
returned to Routes. Initial route loading briefly disabled Fly; an early
Asolo click landed before loading completed, so the subsequent actual Fly
journey was recorded separately, not counted from that missed click.

The visible profile made finding the mountain easy without Details. Desktop
all-five comparisons, zoom while playing, forward/backward dragging, immediate
grade/cadence feedback and release-to-resume worked. Gear/effort controls showed
34×24 / 49 rpm / 198 W on the phone climb after a harder gear/Hard selection.
Birds-eye supplied orientation; Chase looked along the climb; Side exposed its
flank; Cinematic changed the oblique bearing without fast spinning. At the flat
start the oblique views were less obviously different than on the climb.
Rider sometimes remained honestly disclosed elevated/unverified framing while
data arrived, not an always-near-road promise.

**Concrete disruption found:** on the phone the longer Rider/terrain notice
moved camera/zoom targets about **40.16 px**. Two intended camera taps at the
previous position missed; screenshots retain those misses rather than falsely
counting their filenames as successful selections. Retargeting worked.

The scoped correction places the camera strip before the variable-height
status in both entries, moves the existing clear-road margin after the status,
and positions the SDK compass below both panels. No text is hidden, no extra
panel, physics, renderer proof or provider behavior changed. The new
`built camera layout` test failed on the original layout at 375px/100%, then
passed at both widths and 100%/200% text. It is an explicit DOM-layout negative
control, not invented terrain proof. Native final-package journeys separately
exercise enabled buttons.

Final mixed repeats (`node "$Q/mixed.mjs" http://127.0.0.1:64331`, helper retained
for evidence, **server now stopped**) used 30 preset selections with moving
zoom, 36 bidirectional drags, paused/playing restoration and native keyboard
seeks. Six active observation windows totalled **90.3 s / 5,431 RAF samples**:
zero hidden-map/disabled-camera samples; camera-button y was constant at
119px desktop / 84.5px phone despite changing notices. Desktop repeated Grappa,
Asolo, Asolo (the attempted native third-route selection did not change it;
not falsely counted as D1). Phone repeated Grappa, Asolo, D1. The earlier
black-box desktop D1 and final focused high-DPI D1 journeys provide separate
D1 coverage. Both actual play restoration assertions passed throughout.
This is bounded mixed-use evidence, not a long-duration performance guarantee.

Opened and inspected screenshots include initial
`desktop-{entry,first-fly,rider,chase,birds-eye,side,cinematic,scrub-preview,scrub-released}.png`,
phone equivalents, Asolo/D1 entry/Fly captures, final
`final-375-{rider,chase,aerial,side,cinematic}.png`,
`final-1440-cinematic.png`, and
`focused/scrub-375-text200-{road,controls}.png`.
The 200% views retain readable controls with vertical scrolling, not simultaneous
visibility of everything. A rapid distant Rider scrub captured temporarily
blank/pale imagery with a truthful loading notice; subsequent views recovered
imagery without map/2D toggling. The misleadingly named
`final-phone-rider-recovered.png` actually shows **elevated/unverified** D1
framing after five seconds, not proof of recovered near-road terrain.
The controlled delayed cases below establish automatic verified recovery.

### Actual checks (all Node browser checks used TAP and natural runner exits)

For artifact-aware commands below:
`KOTR_INTEGRATION_BUILD="$Q/candidate-final"` and
`RIDE_EXPLORER_EVIDENCE_DIR="$Q/focused"` (or the named `delays`, `private`,
`integrated` evidence subdirectory) were supplied in the command environment.
No deadline inflation, retries to obtain green, force-exit flag or altered
safety/privacy assertion was used. Shared 60s bootstrap / 15s ordinary CDP
limits remain unchanged.

| Exact command / selection | Actual result |
|---|---|
| `node --test --test-reporter=tap --test-name-pattern='built camera layout' tests/rider-home.mjs` | Red before fix: 1 failed, 40.16px target movement. Green after fix: 1 passed, 0 failed. |
| `node --test --test-reporter=tap tests/ride-simulation.mjs tests/recorded-replay.mjs tests/ride-comparison.mjs tests/ride-insights.mjs tests/route-flyover.mjs tests/ride-clock.mjs tests/route-playback.mjs tests/release.mjs tests/route-pack.mjs` | **111 passed**, 144.69s; accounting, physics, safe camera geometry, source clocks, packaging allowlist/closure, all route bytes and release invalidation. |
| `node --test --test-reporter=tap --test-name-pattern='built camera layout\|built five viewpoints\|built transactional scrub\|built compact cockpit\|built 375px enlarged\|built root live Chrome\|built D1 Long\|built moving camera' tests/rider-home.mjs` | **10 passed, 1 failed**, 188.41s. Both five-preset, both transactional scrub, both compact cockpit, enlarged text, moving native wheel/pinch/key and high-DPI checks passed. Root live failed the spatial assertion described below. Maximum actual depth allocation 3,999,930 pixels under the unchanged 4m ceiling. Both scrub SDK loads returned HTTP 200; 38/69 render samples retained scene and controls. |
| `RIDER_ENTRY_CASE=metadata:14000 node --test --test-reporter=tap --test-name-pattern='built Rider entry ordering' tests/rider-home.mjs`, then `tile:14000`, `satellite:14000` | **All 3 cases passed** (6 TAP tests including parent groups); 85/84/91 samples, zero hidden/disabled/falsely-current samples; each recovered verified proof without reentry. |
| `node --test --test-reporter=tap --test-name-pattern='built Relive scrub\|built public terrain → private → public' tests/ride-relive-browser.mjs` | **3 passed**, 40.12s. Native source-time/gap/cancel/endpoint semantics; zero requests after private boundary, zero queued public requests in this run, zero private provider inputs. Synthetic recording only. |
| `node --test --test-reporter=tap --test-name-pattern='opt-in → truly disconnected\|offline navigation waits\|offline save waits' tests/offline-packs.mjs` | **3 passed**, 94.89s. Fixture builds current release itself; real disconnected reload/profile/export/delete, no private/provider cache; unchanged navigation/atomic-save checks. |
| `node --test --test-reporter=tap --test-name-pattern='native Chrome packaged controls\|native focus refresh\|native same-preset\|native manual and follow missing DEM' tests/route-flyover-browser.mjs` | **8 passed** including 4 missing-data subcases, 120.17s. Real missing DEM/imagery HTTP failures in manual/follow remain recoverable with honest proof and no storms; ordered legacy focus/reselection cases exited normally. |
| `node --test --test-reporter=tap tests/explore-integration.mjs` | Initial **1 passed / 2 failed**: obsolete unconditional Profile toggle closed the now-default-visible profile. Corrected fixture explicitly requires visible initial profile and opens Details; second run **1 passed / 2 failed** at the unchanged half-screen assertion, after both 30s motion checks passed. Subsequent integrated private/return steps were **not reached**, not counted as passing. |
| `KOTR_INTEGRATION_BUILD="$Q/candidate" node --test --test-reporter=tap --test-name-pattern='built root live Chrome' tests/rider-home.mjs` | Pre-correction comparison **failed**, but later at obsolete pitch `20 !== 45`. Desktop old spatial assertion passed (501.55px), despite counting the camera strip as spatial content. Its 12s motion sample had 718 poses, p95 18.8ms. This does **not** baseline away the new spatial failure. |
| `node --check prototypes/rider-first/app.mjs`; `node --check tests/rider-home.mjs`; `node --check tests/explore-integration.mjs`; `git diff --check` | Passed. |

Two intentionally superseded fixture expectations are corrected: initial
Profile is visible (qy7.3), and selected Birds-eye remains **20°**, not retired
45° follow (qy7.2), consistent with the already updated baseline journey.
Later integrated Profile accesses now open only when hidden. The final pitch
assertion edits are syntax-checked but blocked from end-to-end execution by the
earlier spatial assertion; no final full-suite PASS is inferred.

### Remaining acceptance blocker / narrow disposition required

The root-live test and integrated journeys require
`playerBottom.top - status.bottom >= height / 2`. With status now after the
camera controls, desktop root-live measured **430.05 / 900px**, below 450px.
The old metric included the intervening camera strip and was not a truthful
clear-terrain measurement. Current compact/profile criteria and accepted child
evidence instead describe a useful viewport with accessible five cameras and
persistent profile; those focused checks pass. This does not authorize quietly
changing the older half-screen requirement. **All half-screen assertions are
left intact; publication remains blocked.**

Parent/reviewer must decide whether to explicitly reconcile those old layout
assertions with the current compact-profile policy, or retain the literal
half-screen constraint and authorize a bounded layout correction. Required
success check: rerun root-live and both integrated journeys, including their
currently unreached steps, then obtain fresh independent PASS. No blind retry
can resolve this numeric/policy conflict. No nonprogress recovery attempt was
spent on it; the ordinary corrective passes made measurable progress, and the
user's extended recovery authorization is not treated as an old two-pass cap.

The prior child's unexplained one-phone “Map library unavailable” remains
historical uncertainty, not an unrelated-baseline claim. It did not recur in
this qualification; this run's observed SDK loads were HTTP 200. No physical
phone/Safari certification, continuous screenshot video or public deployment
is claimed.

### Parent/reviewer handoff

Changed paths: `index.html`, `prototypes/rider-first/{index.html,style.css,app.mjs}`,
`tests/{rider-home.mjs,explore-integration.mjs}`, this document. No new planning
document or discovered bead; Beads writes were prohibited. Owned helpers and
candidate artifacts remain in `$Q`; both helper servers/browsers exited cleanly.
User preview `127.0.0.1:4177`, tabs, private files and unrelated installer/
instruction changes were not touched. Initial 288 visible-file fingerprints
and exact index were recorded in `$Q/baseline.json` for preservation checking.
Final comparison found exactly these seven changed paths, all other **281**
fingerprints unchanged, exact index and HEAD unchanged. Final read verification
still reports `kotr27-qy7.4 / in_progress / Eric Bowman`.

Fresh independent reviewer must start with black-box packaged desktop/phone
journeys **before source inspection**, then inspect these seven paths, the
remaining blocker and child/root prepublication criteria. No commit/closure
until independent PASS.

Minimal public smoke after parent publication: verify live manifest release
and every served resource hash against the approved candidate; check ordinary
cold/warm Pages entry on desktop and phone; Grappa/Asolo/D1 Fly, all five views,
moving zoom, bidirectional scrub and paused/playing restoration, mechanics and
Back; verify delayed-data recovery and local private/offline behavior. Parent
records public URL/hash and desktop/phone outcomes before closing the root.

## Persistent transactional profile — 2026-11-28, kotr27-qy7.3

Implementation candidate **ready for independent review**, uncommitted on
`epic/kotr27-qy7`, based on `0ea16362b0ade17b4c7a38b4d257028a20fda109`.
This section supersedes earlier tap-to-seek/closed-by-default profile semantics;
earlier validation sections below remain historical evidence. No independent
PASS, commit, task closure or publication is claimed by this implementation.

### Interaction and accounting

- Both player entries show the compact elevation profile immediately on Fly.
  Details remain closed/secondary. The minus button or Profile toggle explicitly
  collapses it; opening Setup does not silently discard the profile preference.
  No new panel, dependency, provider or physics equation was added.
- Primary mouse/touch pointers capture the profile. Every move previews a clamped
  position, including outside its bounds; pointerup commits once. Arrow keys move
  250 m, Page keys 1 km, Home/End reach endpoints. Key repeat previews one
  transaction until keyup, including in the secondary range control. Escape
  cancels; stale repeat/pointer events cannot resume a cancelled route gesture.
- Gesture start flushes interpolation to the exact model boundary and pauses the
  existing scheduler. `simulation.preview(distance)` reuses the same window
  solver, applied effort and drivetrain. Position, terrain/outline, cursor,
  grade, speed, cadence and local road insights update without a seek, elapsed
  increment, pedal-work increment, history reset or comparison invalidation.
  The original baseline is retained but its ghost/HUD is hidden during preview,
  rather than present a fictitious comparison at the preview location.
- Commit calls the established model seek exactly once. Experiment starts a
  labelled **new segment/trial · time & work reset**, retains rider/effort/gear,
  viewpoint/zoom/framing and playback rate, and clears a baseline once with the
  explicit seek/new-trial reason. No skipped-section work is credited.
  Explore retains its existing **steady arrival** time/work domain; it is not
  presented as newly performed Experiment work.
- Successful release resumes only if playback was previously running and the
  destination is resumable: end/stall remains paused. Paused stays paused.
  Escape/pointer cancellation restores original position, trial, comparison and
  prior resumable playback. Focus loss, hidden document, route/Back, mode or
  rider/control changes cancel safely **without** restarting playback. The
  transaction binds the route generation, simulation and recorded clock.
- Relive previews `replay.atSecond` without writing its recorded clock. Release
  seeks that clock once; keyboard arrows select exact source samples, Page keys
  step 10 source seconds. Source gaps, missing telemetry, exact endpoints and
  supported-edge distance subtotals are unchanged. Endpoint feedback explicitly
  says finished. Private routes stay first-party local 2D with no provider calls.

### Rendered/native evidence

Isolated installed Chrome profiles and ephemeral built-release servers only;
the user's port 4177 preview was untouched. Screenshots are outside the checkout
in `/tmp/kotr27-qy7-3-evidence/`. Opened and visually inspected:
`scrub-{1440,375}-{initial,preview,text200-road,text200-controls}.png` and
`relive-scrub-{1440,375}-gap.png` (representative images from each group).

- Normal desktop/phone profile height is **96 px**, with **356.66 / 245.33 px**
  clear road between the camera strip and profile. At 375×812 the initial
  profile, all five viewpoint choices, zoom, play, gear/cadence and effort are
  visible without scrolling or horizontal overflow.
- At actual 200% CSS text, the phone keeps an unoccluded 18dvh road strip and
  scrolls primary controls into native hit targets instead of overlapping or
  shrinking text. The enlarged negative slope wraps its percent sign rather
  than clipping it. Simultaneous visibility of every control at 200% is not
  claimed; both road and scrolled play/cadence screenshots were inspected.
- Trusted mouse/touch journeys cover continuous forward/backward motion,
  paused/playing, Escape, native TouchCancel, keyboard repeat/cancel, secondary
  range keyboard input, rapid repeated gestures, release above/outside the
  profile, both clamped endpoints, stall, route replacement, Back and actual
  Chrome-tab visibility loss while playing. Passive served-artifact probes
  read the actual live model (not comparison replay models) and count seeks
  and invalidations; no production test hooks or synthetic physics.
- Final dedicated native run sampled **37 desktop / 60 phone render events**:
  no hidden terrain, lost camera controls or changed selected Side/zoom while
  scrubbing. Cancel restored the pinned ghost; committing cleared it once.
  The standard five-preset/moving-zoom, baseline, cockpit and section journeys
  also passed on this candidate.
- Native Relive previews show disconnected source runs, no rider/sensors in a
  timestamp gap, and exact telemetry only at source samples. Private-boundary
  coverage observed **zero requests after the boundary and zero private
  provider inputs**, with no implicit IndexedDB save. Disconnected saved-route
  keyboard preview/commit retains the old origin until keyup and credits zero
  skipped work.

### Exact commands and results

```sh
node --test --test-reporter=tap tests/ride-simulation.mjs tests/recorded-replay.mjs tests/ride-comparison.mjs tests/ride-insights.mjs tests/route-flyover.mjs tests/ride-clock.mjs tests/route-playback.mjs
```

**101 passed**, including the new immutable spatial-preview test, queued-command
preservation, shared-physics reconciliation, accounting, camera and source clocks.

```sh
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-qy7-3-evidence \
RIDE_RELIVE_EVIDENCE_DIR=/tmp/kotr27-qy7-3-evidence \
node --test --test-reporter=tap --test-concurrency=1 \
  --test-name-pattern='built transactional scrub|built compact cockpit|built sections:|built 375px enlarged|built cockpit:|built baseline:|built five viewpoints|built moving camera|built Relive|built public terrain → private → public|opt-in → truly disconnected|offline save waits for the real atomic commit' \
  tests/rider-home.mjs tests/ride-relive-browser.mjs tests/offline-packs.mjs
```

**20 passed, 1 failed**, natural exit 1, 542.40 s. All offline, eight Relive/
privacy journeys, moving camera, five viewpoints, compact layouts, comparison,
sections, enlarged targets, cockpit and desktop scrub passed. The final phone
scrub stopped at its **initial Fly**, before scrub interaction, with
`Map library unavailable`. This aggregate run is not reported as green.
One bounded external-read retry added passive SDK request/response diagnostics:

```sh
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-qy7-3-evidence \
node --test --test-reporter=tap --test-name-pattern='built transactional scrub' tests/rider-home.mjs
```

**2 passed**, natural exit 0, 71.21 s; SDK **HTTP 200 + completed download** on
both desktop and phone, then the full final native transactions passed.
No provider fallback, deadline inflation, credentials or model changes.
External provider availability remains a test/environment limitation.

```sh
node --test --test-reporter=tap tests/release.mjs tests/route-pack.mjs
```

**10 passed**, natural exit 0. All shipped-module transitive invalidation and
both entry markers, warm release switching, private-file exclusion, 73 offline
resources, seven route identities and all 15 route-pack files verified.
`node --check` passed for `prototypes/rider-first/app.mjs`,
`js/ride-simulation.mjs`, `js/ride-relive.mjs`, `tests/rider-home.mjs`,
`tests/ride-relive-browser.mjs`, `tests/ride-simulation.mjs` and
`tests/offline-packs.mjs`; scoped `git diff --check` passed.

### Corrections exposed during implementation

Initial runs were not silently retried for green:

- Fixed an actual coupled range-input bug: snapshot flushing during pause
  overwrote the entered range value before preview read it. Capture the target
  first, share transactional keyboard handling, and test native range keys.
- Native touch dispatch can acknowledge before delivery. New scrub tests wait
  for the actual trusted pointer event; the existing rapid-preset test now waits
  for its actual trusted click before examining the last applied selection.
  Assertions/deadlines remain intact.
- Updated only superseded fixture assumptions: initial profile-opening clicks,
  old closed-profile-only spatial budgets (now explicitly account for the 96px
  persistent profile and assert collapse restores that road space), and one
  legacy 45° expectation. Baseline HEAD's shared Birds-eye preset already has
  pitch **20°**; the corrected test asserts both the selected preset and 20°.
- A comparison test exposed delayed SDK storage initialization after readiness.
  It now attributes the sole permitted new `mapbox.eventData.uuid:` key to an
  observed `mapbox-gl.js` writer, retaining exact session/cookie/other-key
  checks; it does not ignore arbitrary storage changes. No runtime storage or
  provider behavior was changed.
- The new unit fixture initially omitted required `scenario:'custom'` when
  supplying an explicit fraction; corrected the fixture, not model validation.
  Relive's new endpoint test also prompted truthful finished endpoint feedback.

All changes remain in the assigned source/tests and this existing document.
No new planning files, discovered beads, staging, commits, Beads writes, push or
cleanup of unrelated/private workspace files.

## Five primary viewpoints — 2026-11-28, kotr27-qy7.2

Implementation candidate: **ready for narrow independent offline re-review**.
The latest independent review passed camera/model, native desktop/375/moving-input,
legacy/fixture and private-boundary checks, with no camera gap. It found an offline
initialization failure. The subsequent startup-only correction proves/fixes a
fixture synchronization race; the full journey then reached a separate save
completion timeout. An explicitly assigned follow-up corrected that fixture's
missing save-promise synchronization, with red/green atomic-commit evidence and
passing disconnected/negative journeys. No overall independent PASS is claimed.
Scope excludes scrubbing and publication. The 2026 source controls are the
interaction reference; no new successful live-2026 comparison is claimed.

- A labelled, always-visible **Viewpoint** strip offers Rider, Chase,
  **Birds-eye** (the existing `aerial` API value), Side and Cinematic. Zoom is
  adjacent and remains usable while playing. Both public HTML entries agree.
  At 375px zoom wraps as a pair; the compass sits below, not behind the strip.
  Whole-route Overview and selected Section remain separate framing operations.
- Shared `createRideCamera` / `cameraPose` retain the same zoom preference.
  Chase targets 70 m ahead with a closer trailing, 55° view. Birds-eye is wider,
  north-up, 20° context. Side turns 90° across the course at 55° to expose the
  hillside/climbing profile. Cinematic is a wider 50° trailing-quarter view:
  only ±12° composition drift over kilometres, with existing bounded follow yaw;
  no independent orbit clock or fast spinning. Each elevated preset maps the
  entire zoom preference range monotonically, without dead zones at the limits.
- Rider retains the existing DEM-relative 2–9 m geometry and truthful elevated
  fallback. These are approximate terrain views, not reconstructed road surfaces,
  road cuts, literal eyesight or Street View.
- Preset changes interpolate over 1.4 s from the **actually applied** SDK orbit.
  Near-road changes lift before translating/turning and descend at the destination.
  Actual interpolated clearance is checked before composition; unknown near-ground
  geometry widens instead of borrowing another coordinate's elevation. Late DEM
  recovery also transitions from the applied elevated pose. Pending target proof
  is explicitly noncurrent during transitions. Rapid selection replaces the old
  transition; seeks/framing/manual inspection cancel it, and disposal owns its RAF.
  Reduced motion applies the safe destination without animated interpolation.
- Once Rider detail is requested, retain that DEM/imagery source through preset
  changes rather than switch surfaces mid-transition. The existing bounded
  detailed-view lifetime budget, concurrency/cache limits and pixel ceiling are
  unchanged. No SDK constraint flags, physics or route data were patched.
  Primary preset handling is an explicit adapter opt-in; merely owning zoom state
  does not override the legacy adapter's cameraMode/pitch refinements.
  Native follow wheel/keyboard/pinch express the shared zoom preference;
  inspection remains manual and Return restores the selected viewpoint.

### Actual evidence and validation history

All helpers use ephemeral builds/servers and isolated Chrome profiles; port 4177
and user tabs were untouched. Screenshots are outside the repository in
`/tmp/kotr27-qy7-2-final-evidence/presets-{1440,375}-{chase,aerial,side,cinematic,rider}.png`.
They were opened and visually inspected, not inferred from dataset flags.
These ten images were refreshed after the final primary/legacy opt-in correction.
Earlier partial/resumed evidence remains separately in
`/tmp/kotr27-qy7-2-evidence/` and `/tmp/kotr27-qy7-2-resumed-evidence/`.

- Desktop images show the trailing road/switchbacks in Chase, surrounding valley
  and route in Birds-eye, the cross-slope road in Side, the offset wide composition
  in Cinematic and forward near-road ink in Rider. They include the final
  compass-spacing/recovery refinements.
- Phone images show all five views, visible playback,
  gear/cadence and effort, no horizontal overflow, and the separated compass/zoom
  controls. At the sampled climb the actual zoom/pitch were Chase **14.3/55°**,
  Birds-eye **12.6/20°**, Side **14.017/55°**, Cinematic **13.733/50°** and
  Rider **22.144/77.912°**, with **3.361 m** DEM clearance. Desktop Rider measured
  **22.263/78.521°**, also **3.361 m** clearance.
- Native mouse (desktop) / touch (phone) journeys selected all modes, exercised
  moving zoom, checked paused distance/time/work/control/comparison equality and
  retained zoom preference. Both completed runs also switched each preset
  during playback at 16×, verified rapid replacement at the actual click boundary,
  reduced motion and keyboard inspection/Return. Native Back → Standard variant
  → Fly while a transition was pending replaced the route and restored its
  default camera without a stale transition overwriting it.
- Render-time sampling passed: no hidden/2D frames during the measured journey,
  no transition pretending to have current target proof, and every numeric
  sampled camera/DEM clearance ≥1.9 m. Unknown DEM remains unknown, not a proven
  clearance. This supplements the actual screenshots and strict final Rider proof.

| Command | Actual result |
|---|---|
| `node --test tests/route-flyover.mjs tests/ride-simulation.mjs tests/ride-clock.mjs tests/ride-comparison.mjs` | **66 passed**, final run. New tests cover all-route distinct preset geometry, monotonic zoom, untouched snapshots, near-road transition stages, shortest yaw, rapid replacement, seek cancellation, reduced motion, explicit legacy opt-in boundary and cleanup. Existing delayed-tile, unsafe DEM, budgets, DPR and model/accounting regressions pass. |
| Earlier `--test-name-pattern='built five viewpoints'` and width-focused runs | **Not passed then.** Partial journeys ended at native select-keyboard route selection; subsequent Chrome startup failures exhausted two retries. The operator explicitly authorized resumption after quitting Chrome. These failures are not erased by the new passes. |
| `DEBUG_CHROME=1 RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-qy7-2-resumed-evidence node --test --test-name-pattern='built five viewpoints 1440' tests/rider-home.mjs` | **Passed**, ~29.8 s test time. Existing 15-second startup timeout unchanged; no implementation/test edits were needed. |
| Same environment, `node --test --test-name-pattern='built five viewpoints 375\|built moving camera' tests/rider-home.mjs` | Earlier resumed run: **1 passed, 1 failed.** Full 375px journey passed; moving-input startup exceeded 15 s. Work stopped pending the second operator-authorized recovery below. |
| `node --test --test-name-pattern='browser startup\|browser bootstrap' tests/release.mjs` | **2 passed.** Shared finite bootstrap deadline, no commands after exhaustion, unique blank-page selection and unchanged 15 s ordinary-command budget. |
| `RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-qy7-2-final-evidence node --test --test-name-pattern='built five viewpoints' tests/rider-home.mjs` | **2 passed** on the final primary/legacy wiring, ~56.0 s desktop / 30.3 s phone test duration. These durations include setup/journeys, not measured bootstrap duration. |
| `RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-qy7-2-resumed-evidence node --test --test-name-pattern='built moving camera' tests/rider-home.mjs` | **Passed**, desktop and 375px wheel/buttons/keyboard/pinch, actual camera scale, clock/rate, pan/Return, bounds, seek and offline disposal. 510/518 sampled render frames, 41 valid proofs each; 18/14 tile requests under the unchanged 240 limit. Initial run exposed the keyboard-step regression corrected below. |
| `node --test --test-name-pattern='built public terrain → private → public' tests/ride-relive-browser.mjs` | **Passed**, including final opt-in wiring: provider removed before upload, zero requests after the boundary and zero private provider inputs. An earlier pass saw seven already-queued public viewport tile requests, no private requests. |
| `node --test --test-name-pattern='opt-in → truly disconnected' tests/offline-packs.mjs` | Final run **passed**: actual disconnected reload/profile/export, cache isolation and deletion. Earlier run timed out waiting for “Saved complete”; no offline runtime code or assertion/timing was changed. Added read-only failure diagnostics before the final run. Cause of the earlier timeout is **unproven**, not called an unrelated baseline failure. |
| `node --test --test-name-pattern='native Chrome packaged controls\|native focus refresh\|native same-preset reselection' tests/route-flyover-browser.mjs` | Final run **3 passed**: seven-route packaged controls, reduced motion/rapid cameras/denied SDK/exact times; focus-refresh proof/drag; same-preset reselect, pitch/zoom refinements, swap-side and Return. Initial selection was 2 passed/1 failed, identifying the explicit opt-in bug corrected below. |
| `node --check` on all changed `.mjs` files; scoped `git diff --check` | **Passed**. |

Earlier deterministic expectation corrections reflect intentional Birds-eye 20°
and transition-noncurrent proof, not weakened terrain gates. A new shortest-yaw
test was corrected to compare wrapped angles, and the native rapid-switch check
now reads before/after the same trusted click rather than conflating touch delivery
latency with a jump.
Final static inspection also caught and corrected Rider → manual input ownership:
SDK keyboard/zoom are restored, and the transition diagnostic clears on manual
entry. The deterministic test now explicitly covers both that handoff and Return.
The final native journeys include the final runtime; the explicit Rider manual
handler-state assertion remains deterministic coverage, not an assertion that
every manual gesture was exercised in these screenshots.

### Bounded recovery and concrete corrections

The operator authorized recovery **2/2** after the renewed 15 s startup failure:
one **60-second total bootstrap deadline** in `tests/browser.mjs`, covering target
discovery, attachment and initial Runtime enable, not 60 s per command. Failure
includes at most the last 8,192 stderr bytes. Every post-bootstrap command stays
at 15 s; application waits, tile budgets, simulation accounting and privacy gates
were not extended. No command retry was added. All subsequent qualification
processes started within that bound; exact startup durations were not instrumented.
This restores measurable progress, not proof of the shared-host hypothesis.

The earlier failed startup's captured stderr contained
`Trying to load the allocator multiple times. This is *not* supported.`
Successful Chrome processes also emitted that warning and repeated
`CVDisplayLinkCreateWithCGDisplay failed. CVReturn: -6670`. Neither message,
quitting Chrome, nor the subsequent success proves a contention/root cause.

Two actual coupled regressions were fixed rather than waived:

1. Elevated-view keyboard zoom had inherited Rider's half-step, unlike the SDK's
   full step. Restored full-step keyboard intent for elevated presets; Rider keeps
   its existing half-step. The failing `key.zoom < far.zoom` assertion now passes
   unchanged. The per-frame no-pitch-change assertion compares against the selected
   Birds-eye starting pitch (20°), not obsolete Aerial 45°; its invariant is intact.
2. The legacy adapter also owns `createRideCamera` zoom state. Inferring primary
   presets from that ownership overrode its explicit pitch refinement. Only the
   primary player now passes `presets:true`; the legacy unchanged refinement test
   and a new deterministic boundary test pass.

At the end of implementer validation no focused assertion failed, but the earlier offline-save timeout remains
an unattributed validation concern for independent review; a later pass is not
proof that it was unrelated. Optional visible fullscreen remains deferred, and
this is not full release qualification. Nonprogress allowance **2/2 consumed**,
never reset. Isolated helper cleanup completed; no MCP, alternate transport/model,
OS/browser configuration change, foreign-process cleanup, staging, commits,
Beads writes or publication were performed.

### Independent-review failure and first corrective diagnostic

The subsequent independent reviewer passed 66 camera/model tests, two bootstrap
tests and three desktop/375/moving-input cases, but reported **FAIL** on
`native focus refresh retains terrain but invalidates stale proof before a verified drag`.
Two sibling legacy cases passed. The failed case printed failure at ~11.26 s;
the runner remained alive for over 3m46s without an assertion summary. Private
and offline cases queued behind it did not run. No cause was established from
the reported output; passing drag observations do not prove the final body
assertions or fixture cleanup passed.

The authorized first corrective diagnostic ran **only**
`node --test --test-reporter=tap --test-name-pattern='native focus refresh' tests/route-flyover-browser.mjs`.
TAP stdout/stderr were streamed and retained outside the checkout at
`/tmp/kotr27-qy7-2-focus-corrective.tap`. The unchanged case **passed in 6.05 s**,
with **1 passed / 0 failed**, complete TAP summary (~6.14 s runner duration) and
**exit code 0**. No forced process termination was necessary.

The final snapshot equality, exception assertion and fixture after hook therefore
passed in this particular run. Inspection covered the fixture's Fetch-job/error
tracking and teardown ordering, plus the test's final snapshot/exception checks.
However, there is **no captured failure evidence establishing the review run's
root cause**, and no runtime or fixture fix is justified by this successful run.
Only this evidence document changed during the corrective diagnosis. No baseline
classification or repeated suite/retry was attempted.

**Remaining acceptance blocker:** the independent-review failure/nontermination
is still unexplained, not dismissed as a flake or overridden by this pass.
The spent **2/2** nonprogress allowance is unchanged; diagnosis stops rather than
looping until green or making an unsupported cleanup change. Fresh independent
PASS remains required before any commit/closure.

### Operator-extended diagnosis and fixture correction

The operator explicitly authorized continued evidence-driven recovery on
2026-11-28 at 19:59Z (“keep trying until you get it”). The prior two recovery
approaches remain recorded, not reset. This extension used two further bounded
approaches: persistent ordered/baseline diagnostics, then deterministic teardown
fault injection and correction. There was no repeat-until-green loop.

`tests/route-flyover-browser.mjs` now optionally records immediate external JSONL
via `FLYOVER_DIAGNOSTICS`: final snapshot assertions, browser/Node exceptions,
probe disposal, browser exit/profile cleanup, server close, Fetch/serve jobs and
errors, and active resource types. Records are bounded (128 per fixture, ≤16,384
characters each); an unref'ed 10-second watchdog cannot keep the runner alive.
`tests/browser.mjs` supplies optional cleanup-stage diagnostics without changing
its command deadlines or Chrome shutdown semantics.

The original ordered three-case selection was run with TAP:

```
node --test --test-reporter=tap --test-name-pattern='native Chrome packaged controls|native focus refresh|native same-preset reselection' tests/route-flyover-browser.mjs
```

- Instrumented candidate before the cleanup correction: **3 passed**, exit 0,
  **53.20 s** runner duration. Logs:
  `/tmp/kotr27-qy7-2-ordered-diagnostic.{tap,jsonl}`.
- Exact pre-camera public build, using the same harness with
  `FLYOVER_BASELINE=f80e0fa78f20314cb9638fb36a521bc20c39cba9`:
  **3 passed**, exit 0, **65.40 s**. Logs:
  `/tmp/kotr27-qy7-2-baseline-diagnostic.{tap,jsonl}`.
  Public inputs came from `git archive` into temporary storage; no checkout reset.
  Both builds passed the final four snapshot equalities, empty browser-exception
  assertion and all teardown stages. Both had zero pending jobs/errors and no
  listening fixture server at completion. **Neither reproduced the review error;
  this comparison does not establish an unrelated baseline failure.**

Inspection identified a directly testable teardown defect: a rejected browser
cleanup immediately skipped later browser cleanups, HTTP server closure, job
draining and temporary-build removal. A deterministic injected cleanup rejection
against the extracted **unchanged** teardown reproduced a still-listening server:
`native fixture teardown releases later resources and preserves cleanup failures`
failed with `true !== false`. The external red log is
`/tmp/kotr27-qy7-2-cleanup-red.tap`. Its emergency test-only cleanup prevented the
diagnostic itself from leaking resources.

The fixture now attempts every owned cleanup step before rethrowing the original
failure (or an `AggregateError` retaining every failure). It drains all pending
jobs and still asserts the complete fixture error list. No errors are suppressed,
assertions weakened, product waits extended, runtime code changed or passing
runner force-exited. Two deterministic regressions pass: cleanup rejection
releases later resources while retaining exact error identity; rejected jobs are
drained and reported alongside the unchanged fixture-error assertion.
**This proves and fixes a teardown leak mechanism, not the original review run's
unknown triggering error.**

Final validation after that correction:

| Command | Actual result |
|---|---|
| `node --test --test-reporter=tap --test-name-pattern='native fixture teardown' tests/route-flyover-browser.mjs` | **2 passed**, natural exit. |
| Original ordered three-case TAP command above, with external diagnostics | **3 passed**, exit 0, **70.30 s**; all final focus assertions and cleanup stages completed, zero jobs/errors/listeners. Logs `/tmp/kotr27-qy7-2-cleanup-final.{tap,jsonl}`. |
| `node --test --test-name-pattern='browser startup\|browser bootstrap' tests/release.mjs` | **2 passed**; bootstrap/ordinary-command bounds unchanged. |
| `node --test --test-reporter=tap --test-name-pattern='built public terrain → private → public' tests/ride-relive-browser.mjs` | **1 passed**, ~14.85 s test duration; provider removed before upload, zero post-boundary requests and zero private provider inputs. |
| `node --test --test-reporter=tap --test-name-pattern='opt-in → truly disconnected' tests/offline-packs.mjs` | **1 passed**, ~28.30 s test duration; disconnected reload/profile/export, cache isolation and deletion. |
| Scoped syntax and `git diff --check` | **Passed**, empty index preserved. |

No long camera journey/model rerun was needed: the runtime candidate is unchanged
from the independently passing desktop/375/moving-input and 66-model checks.
The earlier unexplained offline-save timeout and review failure remain explicit
uncertainties, not retroactively called unrelated. The corrected candidate and
durable diagnostics are ready for **fresh independent review**, which must
adjudicate those findings; there is no implementer claim of independent PASS.

### Narrow offline-startup correction — subsequent independent review

Reviewer `bc185878-f926-4461-9a9d-8581d8be9c48` independently passed **66**
camera/model tests, **4** bootstrap/teardown checks, the **3** ordered legacy
cases, **3** desktop/375/moving-input cases and **1** public/private boundary.
Its remaining failure was the offline journey's initial `fixture.go()` readiness
predicate, before save or disconnection (natural exit 1, ~65.55 s). This was not
the historical save timeout. The parent authorized diagnosis of that startup
blocker only; successful camera cases were not rerun.

`tests/offline-packs.mjs` now accepts external `OFFLINE_DIAGNOSTICS` for bounded
JSONL evidence: navigation/loader timestamps, URL/document/shell/planner state,
error/status DOM, complete Runtime exception details, network status/failures,
local response completion and pending handlers. TAP is retained separately.
One instrumented unchanged full journey **passed** (~51.42 s test duration);
that did not reproduce or explain the review failure. Logs:
`/tmp/kotr27-qy7-2-offline-initial.{tap,jsonl}`.

A controlled delayed-catalog regression then established the missing lifecycle
synchronization:

- Holding the valid public catalog response left `document.readyState` **complete**
  while shell readiness was absent, the planner was absent, and the catalog UI
  said “Loading approved provisional routes.” The offline control already existed.
- The old `go()` exhausted its DOM poll ~5.17 s after document completion.
  Evidence showed **one pending catalog request**, **zero Runtime exceptions**,
  **zero failed requests/HTTP errors**. The unchanged helper failed naturally;
  the fixture released its held response during cleanup.
- Red evidence: `/tmp/kotr27-qy7-2-offline-held-red.{tap,jsonl}`.
  This reproduces the failure mechanism under a controlled valid delay, not
  proof of the uninstrumented review run's exact timing or network cause.

The fixture now waits for the destination loader's `DOMContentLoaded`, retains
its exact-URL/document-complete check, and—only when the legacy shell exists—
awaits the existing exported `shellReady` promise. The ordinary CDP deadline
remains **15 seconds**. The original DOM readiness predicate is still required
afterward. No legacy shell is imported into the rider-first homepage, and no
runtime code, general polling limit, save/disconnection/cache/IDB assertion or
Chrome configuration changed.

The regression releases the valid held catalog after 8 s and now passes with
shell and planner ready, no pre-opt-in IDB/cache/service-worker state. It then
returns a real HTTP **503** for a fresh catalog navigation: `shellReady` settles,
but the unchanged DOM assertion still rejects, with explicit unavailable UI and
no planner. Readiness is therefore not silently accepted on initialization error.

Final command:

```
node --test --test-reporter=tap --test-name-pattern='offline navigation waits|opt-in → truly disconnected' tests/offline-packs.mjs
```

Actual result: **1 passed / 1 failed**, natural exit 1, ~104.78 s runner duration.
The new lifecycle regression passed (~72.59 s including rehearsal builds and both
controlled cases). The full offline journey passed initial navigation/readiness
in ~2.73 s, then failed the unchanged **“Saved complete”** wait (~30.86 s test
duration), before disconnection. Its save diagnostic showed:

- status: “Staging — not yet saved. Previous complete pack retained until
  verification finishes.”
- progress/total: **762,030 / 762,030** bytes;
- currentness text referenced a saved revision and verified online release;
- recorded browser exceptions: **[]**.

Logs: `/tmp/kotr27-qy7-2-offline-synchronized.{tap,jsonl}`. Downloaded byte progress
does **not** prove atomic pack completion or a correct UI; no save-success claim
is made. The delayed-catalog startup correction is supported by red/green
evidence, but the final full offline journey is **not passed**. The separate
post-initialization save-completion blocker needs a narrowly expanded follow-up,
not an unapproved save/runtime change within this startup-only assignment.
This additional diagnostic approach uses the operator's recovery extension;
prior counts remain recorded. Scoped syntax/diff checks passed. No runtime,
Beads, index, branch, user preview or publication changes were made in this pass.

### Assigned save-completion correction — actual atomic lifecycle, not byte counts

The parent explicitly extended the bounded assignment to the observed save
completion blocker under the existing operator recovery authorization. Only
`tests/offline-packs.mjs` and this document changed; no offline worker/client/view,
camera or other production runtime code changed.

The test can now observe actual page/worker MessageChannel requests/replies,
last-byte progress, broadcasts and status DOM mutations. On save failure it
captures bounded pending-operation history, local request completion, existing
public lifecycle IDB state, cache entry counts and worker activation state.
The probe never supplies a worker reply, changes cached bytes, writes IDB state
or sets successful UI. The ordinary full journey installs these probes only when
diagnostics are requested; the controlled regression explicitly enables them.

The first instrumented full journey **passed** (~30.48 s test duration). Its trace
showed the actual distinction: all **762,030 bytes** arrived at page time
~2.047 s, but the worker's install reply arrived at ~5.044 s, followed by two real
status requests and “Saved complete” at ~5.073 s. The worker code verifies the
staged cache, commits the active pointer in IDB, and broadcasts before resolving;
the UI then refreshes verified status. Byte transfer alone is not that contract.
Evidence: `/tmp/kotr27-qy7-2-save-lifecycle.{tap,jsonl}`.

A deterministic real-transaction regression established the fixture defect.
After opt-in and first download progress, it opens a **readonly** transaction on
the existing public lifecycle DB, keeping it alive through successive reads and
releasing it 8 s after the last byte. The worker's genuine activation write must
wait; no state or response is fabricated. Against the old click-and-poll fixture:

- the unchanged “Saved complete” assertion **failed**;
- all bytes had transferred, zero local requests remained, the install request
  was still pending, and the held transaction observed `active:null` with a
  `staging:true` generation;
- after the gate released, the real install reply arrived and the public IDB
  state contained a nonstaging active generation with a saved timestamp and
  **61** cached resources.

Red evidence: `/tmp/kotr27-qy7-2-save-commit-red.{tap,jsonl}`. This demonstrates a
premature test assertion while legitimate completion is pending, rather than a
proven application deadlock. The exact timing cause of earlier uninstrumented
failures is not asserted and need not be invented.

The surgical correction is a fixture `saveThroughUI()` helper. It temporarily
observes the existing async button handler's returned promise, invokes the actual
DOM click, awaits that promise (including install, verification, atomic commit
and status refresh), then restores the handler. It does **not** substitute a
direct install API call. The existing **15-second CDP command deadline** remains;
the original “Saved complete”, active-pack integrity and all subsequent offline
assertions remain unchanged. No general polling/operation timeout was enlarged.
The regression also corrupts a subsequent update and requires the actual UI
error plus retention of the old complete pack, so handler settlement alone is
not silently treated as a successful save.

| Command | Actual result |
|---|---|
| `node --test --test-reporter=tap --test-name-pattern='offline save waits for the real atomic commit\|opt-in → truly disconnected' tests/offline-packs.mjs` with external diagnostics | **2 passed**, natural exit 0, ~98.61 s runner duration (~49.62 s controlled commit/corruption regression; ~45.93 s full disconnected journey). Both had real complete active generations, no pending worker replies or local requests. |
| `node --test --test-reporter=tap --test-name-pattern='opt-in → truly disconnected\|atomic update:\|delete fences' tests/offline-packs.mjs` **without diagnostic/save probes** | **3 passed**, natural exit 0, ~125.85 s. Full disconnected reload/profile/export/private-cache isolation/deletion; hash/fetch/quota rejection and old-pack retention; explicit B reload/freshness; in-flight deletion/stale-epoch fencing and incomplete eviction. |
| `node --check tests/offline-packs.mjs`; scoped `git diff --check` | **Passed**. |

Final logs:
`/tmp/kotr27-qy7-2-save-commit-final.{tap,jsonl}` and
`/tmp/kotr27-qy7-2-offline-no-probe.tap`.
The original startup regression's prior PASS remains applicable: this follow-up
did not alter navigation synchronization. Prior independent camera/legacy/private
PASS evidence remains applicable to the unchanged runtime; those long journeys
were not unnecessarily repeated. There is no remaining observed focused
assertion failure on this candidate; **fresh independent narrow review remains
mandatory**. Earlier failed runs remain documented, not relabelled as unrelated.
No commit, staging, Beads write, branch change, publication, foreign-process
cleanup or user-preview change occurred.

---

## Interaction reset: tolerant terrain lifecycle — 2026-11-28, kotr27-qy7.1

This implementation supersedes the older coverage-deadline/presentation rules
below; it changes neither physics nor camera presets/scrubbing.

- Renderer availability starts at SDK `style.load`, not complete viewport tile
  coverage. Initialization remains bounded; ordinary tile errors, missing DEM,
  occlusion and late imagery have **no terminal coverage timer**. The map and
  camera controls remain live. Both adapter consumers understand availability.
- Failed or displaced frame proof is explicitly noncurrent. Proof still requires
  actual imagery, depth, road ink and geometry; it no longer gates presentation.
  Deduplicated quality notices follow a 400 ms grace period, not every frame.
- Rider entry/seeks retain the selected view and zoom intent. Missing/mismatched
  current DEM or an unsolved local orbit uses disclosed **oblique elevated
  framing**, following the requested location rather than freezing elsewhere.
  Source arrivals and bounded render checks recover automatically. A pending
  higher DEM rejects unsafe candidates during playback too. Known actual camera
  clearance is checked before composition; no carried elevation scalar, GPX
  substitute height, near-road proof fabrication, or SDK constraint-flag patch.
- Authentication, renderer/setup, context, tile-budget and actual allocation
  failures remain explicit 2D fallbacks. Disposal still owns listeners, timers,
  the one map and provider settings; private/offline behavior is unchanged.
- D1 Long high-DPI admission now caps **actual rendering resolution**, not CSS
  viewport size. The unchanged ceiling is 4,000,000 pixels, including upward
  depth-buffer rounding. Pinned Mapbox 2.15 has no per-map pixel-ratio API:
  the single owned map temporarily scopes the public `window.devicePixelRatio`
  getter, restoring its exact descriptor on disposal. CSS layout/input/markers
  are not scaled. ResizeObserver/window resize use public `map.resize()`; a
  synchronous, restored one-pixel CSS-width nudge handles SDK DPI-only early
  returns. Review caveat: this assumes the existing one-map-per-page ownership.

### Actual validation

All browser helpers used isolated temporary Chrome profiles and ephemeral local
servers/builds; the existing port 4177 preview and user tabs were untouched.
Native input below is CDP mouse/wheel/keyboard/touch, not synthetic DOM clicks
masquerading as trusted input. Terrain proof is supplemented by actual map
camera, DOM hit targets, framebuffer dimensions and GPU road/depth observations.

| Command / focused selection | Observed result |
|---|---|
| `node --test tests/route-flyover.mjs tests/ride-simulation.mjs tests/ride-clock.mjs tests/ride-comparison.mjs` | **62 passed**. Includes missing-data continuity, rapid distant seeks, stale callbacks, unsafe pending DEM rejection, pixel rounding, fatal failures and unchanged model/accounting. |
| `RIDER_ENTRY_CASE=metadata:14000 node --test --test-name-pattern='built Rider entry ordering' tests/rider-home.mjs` (also `tile:14000`, `satellite:14000`) | **All three passed** on the packaged real provider. At 13.2 s, playback remains active and Rider/zoom intent survive native controls. Whole-interval observers recorded 112/69/104 samples over 22.86/14.18/14.24 s: **zero hidden, disabled-control or falsely current samples**; all recover current rendered proof without reentry/retry. |
| `node --test --test-name-pattern='built D1 Long high-DPI\|built moving camera' tests/rider-home.mjs` | **2 passed**. D1 Long at 2560×1440 DPR 3, 3840×2160 DPR 2, then 1440×900 DPR 3/2: actual canvas ≤3,995,820 pixels, depth ≤3,999,930; native wheel and pinch plus aligned rendered road/marker proof; native DPR restored on Back. Desktop/375px wheel/buttons/keyboard/pinch retain zoom and active 16× playback. |
| `node --test tests/route-flyover-browser.mjs` | Final full run: **11 passed, 1 startup failure, 1 preexisting operator-deferred visible-fullscreen skip**. The startup-only `native Chrome packaged controls` case passed on its isolated retry. Actual missing imagery/DEM HTTP 404s retain visible, controllable maps for 13 s without request storms; actual ridge/road proof stays strict; context loss disposes. |
| `node --test --test-name-pattern='built public terrain → private → public' tests/ride-relive-browser.mjs` | **Passed**: provider disposed before parsing; zero requests after the private boundary, zero private provider inputs. |
| `node --test --test-name-pattern='opt-in → truly disconnected' tests/offline-packs.mjs` | Initial disconnected-navigation wait timed out. The same test passed against pristine HEAD `5f68f8426b4af212d9204ee08888f2b2c403dae7`, then **passed unchanged current code on bounded retry**. Not represented as an unrelated baseline failure or a clean first run. |
| `node --check` on changed runtime modules/tests; `git diff --check` | Passed. Browser fixtures build the exact current public artifact. |

Earlier qualification failures were corrected rather than waived: obsolete
terminal/hidden expectations, canceled intercepted requests (accepted only with
independent Network cancellation evidence), CDP wheel-delta calibration at high
DPI, and early-style coarse-source serialization/schema handling. Several Chrome
`Target.getTargets` startups exceeded the helper's 15 s timeout; bounded isolated
retries passed. No provider/geometry/privacy assertion was relaxed. No claim,
stage, commit, close, push or branch change was performed by this child.

---

**2026-11-26 · kotr27-1ry.1 · design, not implemented behavior.**
Scope: one rider-first player for **Explore / Experiment / Relive**, starting
with Monte Grappa, then the seven approved routes. This proposal is authorized
by the current request; it introduces no additional human-design approval gate.
Older `n00` approval/workflows are not dependencies or authority for this epic.

## 1. Evidence and improvement over 2026

Canonical source read directly from **ebowman/kotr26**, then byte-checked against
commit `98cd86dc6443dcf713e125fa2ef53cee629c4339`:

| Verified source | Relevant behavior, not a feature-copy instruction |
|---|---|
| [flyover.html](https://github.com/ebowman/kotr26/blob/98cd86dc6443dcf713e125fa2ef53cee629c4339/flyover.html) | Camera buttons, effort presets, progress/ascent/elapsed and uploaded-FIT sensor ribbon. |
| [js/flyover-engine.js](https://github.com/ebowman/kotr26/blob/98cd86dc6443dcf713e125fa2ef53cee629c4339/js/flyover-engine.js) | `animate` advances route fraction by movie duration, not power. `buildElapsedTimeSeries` supplies separate estimated time. `buildTelemetryIndex`/`updateTelemetryHUD` read uploaded sensors; their distance/index-fraction fallback is **not** our recorded-time contract. |
| [js/power-calculator.js](https://github.com/ebowman/kotr26/blob/98cd86dc6443dcf713e125fa2ef53cee629c4339/js/power-calculator.js) | Gravity/rolling/aero model; All Day duration heuristic; speed solver has a 0.5 m/s floor. Do not copy that floor into uphill coasting. |

**Actual browser inspection:** isolated installed headless Chrome, fresh temporary
profile, 1440×900, on
[the live 2026 D3 Long flyover](https://ebowman.github.io/kotr26/flyover.html?route=KOTR_D3_Long.fit).
Play changed distance from 0.0 to 0.1 km during a three-second observation.
Clicking the four modes produced Chase Cam, Bird's Eye, Side View (Auto), and
Cinematic labels. All Day/Steady/Hard showed 110 W/55%, 150 W/75%, and
180 W/90%; Personalize opened 75 kg and 200 W inputs. Course power, cadence,
speed and HR remained `--`: **no simulated sensor observation**. No profile
was saved or private file imported. At 375×812, with personalization still
open, the All Day button's layout began at x≈−8.7 px; that is a specific layout
observation, not a complete phone usability assessment. DOM retained “Loading
route…” and a canvas existed; neither establishes terrain quality or frame rate.
Parent's separate live walkthrough corroborates controls, not measured physics.
The isolated browser was stopped; existing tabs and preview port 4177 were untouched.

Current source baseline: `f11d1372a1ea016e0fd0d03733a2045a41e2ca70`.
[home-entry](../js/home-entry.mjs) loads the
[rider-first app](../prototypes/rider-first/app.mjs), whose `tick` uses
`distanceM / 90000`: a fixed 90-second traverse. Separately,
[terrain update](../js/route-terrain-view.mjs) gates moving poses with
[frameMs:200](../js/route-flyover.mjs), then calls `jumpTo`.
These explain discrete presentation opportunities; this inspection did not
measure current-browser frame performance.

**Parent's independent live baseline (not this implementer's run):** on public
`f11d137`, default 90-second Grappa traversal, 1440×1000 desktop, isolated MCP
page 22, a 12-second observation recorded 721 RAF observations (median interval
16.7 ms, p95 17.6 ms, maximum 23.6 ms), but only 59
`terrain.dataset.camera` command changes (median 200.3 ms, p95 216.9 ms,
maximum 217 ms). Parent reported zero hidden frames, 8.4 km progressed and
21 requests. This separates healthy RAF delivery from stepped camera commands:
the observed stepping is not explained simply by network fallback. RAF cadence
alone does not prove smooth painted terrain. Page 22 remains parent-owned.

**New value:** effort changes actual modeled progress; gearing explains the
cadence/torque tradeoff without free speed; coasting has consequences; sections
explain the next road; a frozen strategy makes tradeoffs visible; private replay
compares a real recording without fabricating missing observations. A smooth
camera and compact cockpit support these jobs, rather than adding a dashboard.

## 2. First compelling journey: Grappa

1. Keep the calm Routes landing and D2 Monte Grappa / Long default, source-listed
   63.2 km / 1,835 m. Distinguish those organizer totals from processed geometry.
   Enter **Explore the ride** explicitly; offer first-party 2D without terrain.
2. Show route overview, elevation silhouette and selectable sections. Offer
   **Try the main climb**: on the current pinned `rwgps-57873019` revision
   `rwgps-57873019-v-34d3d7bbc5683ba77cc17b5c0381b1c5a70a73f5ed17ce410ead468b7dd22751`,
   analysis `chapter-22` spans 10,750–20,500 horizontal metres, approximately
   853 m processed ascent / 8.75% mean grade. These values were obtained from
   `readRoutePack` → `loadRouteAnalysis`, not invented road measurements.
   This is a derived section label, not a verified summit or named road boundary.
3. Seek there **paused**, with Example rider 75 kg / FTP 220 W / bike+kit 12 kg,
   Steady 75% (165 W). The 2027 default is deliberately not 2026's 200 W.
   Pin Steady, then Play at clearly labelled **16× ride time**; 1× remains
   available. No automatic movement or provider entry on landing.
4. On the climb, choose Hard 90%: speed/progress respond and the ghost shows
   the time/work tradeoff. Shift to an easier gear: cadence rises at the same
   power/speed, crank torque falls. Coast: 0 W, no uphill progress, visible
   **Stalled — choose an effort to resume**. Steady recovers without restart.
5. The next-road card names the next derived section, distance to it, its
   processed grade range and ascent. Chapter/profile seek never starts playback.
   Finish the section with modeled elapsed and pedal kJ versus the pinned run;
   offer continue, retry, or full-route overview. No fitness score or victory claim.
6. **Relive a recording** opens the existing private local import flow in the
   same player. Actual source-time replay and explicit planned comparison replace
   simulation controls; unknown samples/gaps remain visible.

## 3. Cockpit and navigation

| Surface | Required hierarchy |
|---|---|
| Desktop 1440×900 | Terrain/outline is the main surface. Top: Back, route/variant, mode, source badge. Bottom: compact speed / power / grade / cadence+gear strip, Play/Pause, effort and Coast, profile/progress. Adjacent small next-section card and optional ghost delta. Sections and assumptions expand on demand. |
| Phone 375×812 | Back and truncated route title on separate, non-overlapping targets. Two-row cockpit: speed/power/grade, then gear/cadence and provenance. Persistent Play/Pause + effort/Coast; profile seek below. Sections, comparison and rider settings in one dismissible sheet, not stacked panels. Gear controls remain directly reachable in Experiment. At least half the viewport remains spatial content with sheets closed. |
| No network / terrain off | Same controls, profile, sections and modeled ride on first-party 2D **if required public assets are loaded or explicitly installed**. Label “2D route outline,” not terrain. Cold offline without assets shows “Route not available offline” and recovery; never an endless spinner or fake map. |

Controls have text/accessibility names, ≥44 CSS px touch targets, visible focus,
keyboard equivalents and non-colour status. No horizontal page scroll at 375 px.
Expanded sheets may scroll; never cover the only Pause/Close control. Announce
state changes, not every telemetry frame. Preserve attribution.

Follow answers “where am I going?”; Overview answers “where is this section?”.
Side is an optional gradient-inspection view under More. Existing Cinematic
may remain secondary; no automatic orbit or requirement to recreate old pitch,
zoom, panic and shortcut inventories. Manual map movement pauses the ride;
**Return to rider** reframes while paused. Reduced motion starts paused and
uses static/reframed camera transitions, never forced cinematic motion.

Overview uses exact analysis chapter IDs/ranges. With 55 Grappa chapters, do
not put 55 chips over the map: a compact list can group contiguous ranges for
display, retaining underlying IDs and expandable detail. No new climb detector.
Next-road insight reads the next chapter and the next 1,000 m of processed
windows (clipped at finish); label grade as processed, not instantaneous GPS.
No surface, weather, traffic, corner safety, facility or fatigue inference.

## 4. One player, explicit state and provenance

Modes: **Explore** reads the selected shared scenario; **Experiment** adds
live effort/gear/coast and a pin; **Relive** reads the recorded adapter.
Mode changes pause. One controller owns selection, cursor and play state;
maps, profile, HUD and comparison consume the same immutable snapshot.

| Action/state | Contract |
|---|---|
| Load/change route | Pause, increment request generation, abort/dispose old view work, clear run and cross-route pin/comparison; reject stale success and failure. Start overview paused. Preserve valid rider inputs in document memory, not old route results. |
| Play / Pause / hidden | Play only with valid selected data. Pause freezes ride time/work; hidden pauses and clears wall-time anchor. Returning requires explicit Play. No catch-up for time away. |
| Effort / gear / Coast | Apply at next simulation-step boundary; record action with simulation time. Effort resumes from a coasting stall. Gear alone does not resume a stall. Separate UI pause from simulated zero-speed stall. |
| Seek/chapter/restart | Pause and reset presentation interpolation. Explore seeks the shared model's arrival time. Experiment starts a clearly labelled new trial at the selected distance, elapsed/work zero; no invented history through skipped road. Restart returns to trial origin. |
| Stop/finish | Planned chapter-entry stops use the existing half-open arrival/departure semantics; no progress/work during a stop. A finish is exact and paused. Seek cannot select a hidden point within a stop. |
| Invalid/missing data | Unavailable with reason, never zero or stale values. Geometry navigation can remain available when physics cannot. Invalid rider input disables estimates until corrected/cleared, not silently defaulted. |
| Terrain failure | Initial valid proof gates display. Once shown, retain it during bounded verification with honest status, then one stable 2D fallback. Failure does not fabricate movement or reset the ride. No automatic retries. |

Every quantity carries provenance: `source-listed`, `processed-route`,
`example-model`, `personal-model`, or `recorded-sample`, plus unit, identity and
availability. “Personal” means supplied inputs, **not an actual ride**.
Show example/defaulted fields explicitly, including bike+kit. Modeled speed,
watts and cadence never appear as actual sensors; HR is only a valid recording
sample. Pedal work is mechanical kJ, not calories. FTP fractions are comparisons,
not sustainable-effort, health or pacing guarantees.

## 5. Shared interfaces and gaps

Existing APIs remain authoritative; proposed names below describe new adapters,
not claims that they already exist.

| Reuse | Interface and required integration |
|---|---|
| [route-analysis-loader](../js/route-analysis-loader.mjs), [route-analysis](../js/route-analysis.mjs) | Hash-verified `loadRouteAnalysis`, `identity`, `windows`, `chapters`, `positionAt`. Preserve geometry, recipes, source/processed totals and IDs. |
| [route-time](../js/route-time.mjs) | `estimateRouteTime(analysis, options)`, `routeTimeAtDistance`. Authoritative steady scenarios, stops, assumptions and unavailable domain; never re-estimate from screen totals. |
| [route-pace](../js/route-pace.mjs) | `createRoutePace().model/snapshot/setScenario/setRider`; reuse validated input ownership/cache keys. Add a document-memory live-control adapter, not another persisted profile. Resolve All Day once on the whole route, not each section. |
| [ascent-estimator](../js/ascent-estimator.mjs) | `estimateEffort` and existing window solver/validation. Extract a shared window-motion primitive without changing legacy positive-power results; add explicitly tested zero-power/stall support for the live adapter. Do not make a second physics engine. |
| [ride-clock](../js/ride-clock.mjs) | `createRouteClock(result).atSecond` drives Explore and baseline positions. New interactive advance traverses the same window solutions and splits steps at window/control/stop boundaries. Existing `createRideClock` example behavior remains intact. |
| [route-playback](../js/route-playback.mjs), [route-session](../js/route-session.mjs) | Reuse immutable snapshot, request-generation, pause/visibility and route lifecycle patterns. Replace the rider-first app's private distance timer; keep legacy geometry-only playback honestly labelled, not called simulation. |
| [recorded-replay](../js/recorded-replay.mjs) | `createRecordedReplay`, `actualAtSample`, `matchRecordedRoute`, `compareRecorded`; no parser or sensor interpolation fork. |
| [local-route-import](../js/local-route-import.mjs) | `importLocalFile`, existing worker, limits, cancellation and explicit storage consent. Retain the existing library/removal/export controls. |

Proposed pure boundary:

```text
createRideSimulation({analysis, rider, scenario, originM, modelVersion})
  command({type: effort|gear|coast, value})   // validated, step-boundary action
  advance(stepSeconds) -> RideSnapshot
  seek(distanceM) / pause() / pinBaseline()

RideSnapshot v1:
  identity, modelVersion, mode, phase, sequence, trialOriginM,
  simulationSeconds, distanceM, position, chapterId,
  speedMps, pedalPowerW, cadenceRpm, gear, pedalWorkKJ,
  motion: moving|planned-stop|stalled|finished,
  assumptions, provenance, unavailableReasons, baseline
```

Controller-owned scheduling wraps this pure core; the core performs no I/O,
RAF, storage or map calls. Recorded mode supplies its own source elapsed,
sample identity/age and signals rather than pretending to be this simulation.

#### Implemented pure boundary (kotr27-1ry.3)

`js/ride-simulation.mjs` now exports `createRideSimulation(options)`,
`createSimulationScheduler(model, {rate:16})`, `rideRiderFromInput(input)`,
`rideSimulationModel`, `simulationStepSeconds` and `exampleDrivetrain`.
The proposed names above are design intent; **no cockpit or ghost UI is added**.

- Options: complete supported `analysis`; optional numeric `rider` with
  `riderKg/bikeKitKg/ftpW`; shared `scenario` (default Steady), custom `fraction`,
  chapter-entry `stops`; `mode:'explore'|'experiment'` (default Experiment);
  `originM` (default 0); example `gear:{frontTeeth,rearTeeth}`; optional exact
  exported `modelVersion`. All Day resolves once on the whole route.
  Invalid options return `status:'unavailable'`, `issues` and
  `unavailableReasons`, without a usable model. Omitted rider fields alone
  use labelled examples. `rideRiderFromInput({mass,enteredUnit,ftp})` reuses
  the existing text validator and returns either `{status:'available',rider}`
  or unavailable; never pass an unavailable result's missing rider as `{}`.
- An available model exposes `snapshot()`, `play()`, `pause()`,
  `advance(seconds)`, `command(action)`, `seek(distanceM)`, `restart()` and
  `exportTrial()`. It starts paused; advance while paused is a no-op.
  Commands are Experiment-only: `{type:'effort',value:0.4..0.9}`,
  `{type:'gear',value:{frontTeeth,rearTeeth}}`, or `{type:'coast'}`.
  They apply at the next advance boundary. Optional `atSeconds` schedules
  a non-past simulation-time action; integration splits there, with stable
  insertion order for ties. Invalid runtime actions throw before mutation.
- Explore uses `createRouteClock` directly; seek chooses shared arrival
  seconds/work. Experiment seek starts a new zero-time/zero-work trial with
  the current applied controls, clearing applied and pending actions.
  Restart resets to that trial's origin and initial controls, also clearing
  actions. Both pause. Instantiate a new model for route/rider/scenario/mode
  changes; do not amend old history. Full route finish is exact and paused.
- Frozen snapshots include route `identity`, full `modelIdentity`,
  `sequence`, `phase`, `motion`, `positionAt` position, horizontal distance,
  simulation seconds, delivered/target crank watts, fractional FTP, gear,
  cadence, crank torque (null at zero rpm), mechanical kJ, units and
  provenance. Processed grade remains visible during a stop. `coast` is an
  explicit control choice; requested positive effort may also deliver zero
  watts at a gravity-only cap, with zero modeled cadence. No HR is generated.
  `remainingSeconds` is available only for steady Explore or at finish,
  otherwise null (no speculative interactive ETA).
- `exportTrial()` freezes model identity (route revision, rider, resolved
  scenario, assumptions and version), origin, initial controls, applied
  action history, capture time and stops. Pending future actions are excluded;
  replay holds the last applied action. A later pin consumer can construct
  the same model/origin/controls and schedule those actions; seek or changed
  model identity must clear its comparison. This task does not implement a
  second replay controller or pin persistence.
- The optional pure scheduler has `play/pause/setRate/frame(timestampMs)`.
  Frame results contain adjacent `previous/current` snapshots, fractional
  `alpha`, `steps`, `rate` and `notice`. It uses 0.02-second steps, ≤750 per
  callback; positive >250 ms gaps discard debt/rebase while retaining play.
  Non-monotonic timestamps pause. Rate changes rebase while preserving phase.
  Hidden pages require explicit Play on return; manual camera movement does not.
  External seek/restart/pause rebases by
  sequence. No extrapolation across discontinuities; camera/UI integration
  belongs to the next task.

### Units and gearing: explicit v1 simplification

Use SI internally: horizontal route metres, road speed m/s, seconds, kg, watts,
joules (display kJ), grade rise/run (display percent). For a window with run
`r`, rise `h`, road length `L=hypot(r,h)`, horizontal progress is road speed
times `r/L`; do not integrate road speed directly onto the horizontal axis.

**Quasi-steady**, matching current analysis: no inertia, acceleration, flywheel,
fatigue or braking skill model. Effort changes equilibrium speed at a step
boundary; camera smoothing must not imply a different physical speed.
Reuse current gravity 9.81, air density 1.2, CdA 0.35, rolling coefficient
0.005, efficiency 0.95 and road-speed cap 12.5 m/s (45 km/h). The cap is a
model bound, not a safe descent speed. Show reduced delivered watts at the cap.
Keep current validated rider/FTP/grade bounds and positive-power solver.

Zero-power extension: load `N = mass*g*(h + Crr*r)/L`, drag factor
`D = rho*CdA/2`. If `N >= 0`, coast speed is zero; if `N < 0`, equilibrium
coast speed is `min(cap, sqrt(-N/D))`. No positive minimum speed, negative
progress, infinite ETA, NaN, or infinite-work loop. A stalled run can accrue
elapsed time but no distance/work; remaining arrival time is unavailable until
an effort is chosen. Explicitly label the immediate stop as this model's
no-momentum approximation, not what a real bicycle does.

Example drivetrain: 34/50 tooth rings, cassette
11/13/15/17/19/21/24/28/32/34, wheel circumference 2.105 m; default 34×28.
`cadenceRpm = speedMps * 60 / (circumferenceM * frontTeeth/rearTeeth)` while
pedaling; coast cadence is zero. Crank torque is `powerW / (2π*rpm/60)` when
rpm > 0, otherwise unavailable. Easier/harder controls expose the actual ratio.
At fixed delivered power, gears change cadence/torque, **not speed or work**.
Gear insight is this mechanical tradeoff, not invented fatigue or a hidden
cadence-based power multiplier. These are example equipment assumptions, not
decoded actual gearing.

### Three independent clocks

1. **Simulation/source clock:** one controller consumes monotonic wall-time
   deltas. Fixed 0.02 s simulation steps; rate choices 1/4/16/60× for modeled
   exploration, default 16×, prominently labelled. Keep fractional accumulator.
   A foreground gap >250 ms keeps playing without a warning, discarding
   unsimulated debt; at ≤250 ms and 60×, at most 750 steps per callback.
   Rate changes preserve phase/rebase, not alter physics. Recorded replay defaults 1×
   and retains existing 0.5/1/2/4× source-time behavior.
2. **Presentation clock:** one RAF renders every available frame, interpolating
   between adjacent simulation snapshots, evaluating `positionAt` on the same
   distance axis. Never extrapolate across seek, pause, route change or gaps.
   Camera may filter heading/pose using wall seconds (e.g. 0.25 s smoothing
   constant, existing 12°/s shortest-angle heading bound); marker/profile share
   one presented distance. HUD may refresh at 100 ms; immediate controls and
   final paused values flush synchronously. No 200 ms pose throttle, queued
   `easeTo` animations or second distance integrator.
3. **Verification/diagnostic clock:** expensive depth/coverage proof at most
   every 200 ms, after render, for that rendered pose/identity/sequence.
   Proof freshness is not animation cadence and proof callbacks never advance
   the rider. Preserve initial proof, 12 s map load / existing outer SDK
   deadline, 2.5 s outage deadline, 240 tile requests, 32-tile cache and
   4-million-pixel bound. Movement cannot extend an outage deadline.
   Reduced diagnostic frequency must not weaken proof predicates or relabel
   stale evidence as current. Keep diagnostics local and free of private data.

## 6. Pinning, replay and privacy

**Pin baseline** freezes full route identity, model version, validated rider
assumptions, trial origin, stops and the current trial's control history.
Beyond the last recorded action, hold its selected effort/gear/coast.
Replay that frozen strategy at the same trial elapsed; do not mutate it when
live controls change. Show both markers and signed distance delta
`liveM − pinnedM`. At a common reached distance, show
`liveArrivalSeconds − pinnedArrivalSeconds` (negative = live arrived sooner).
Do not mix equal-time and equal-distance comparisons. A stalled baseline has
no future arrival estimate. Seek starts a new trial and clears the active pin;
changed rider/model identity invalidates comparison with an explanation.
Pinning itself neither seeks nor saves anything. Explicit Repin replaces it.

Relive uses complete strictly increasing source timestamps, not movie fraction.
Preserve [recorded-replay semantics](recorded-replay.md): exact-sample-only
telemetry; between samples any last coordinate is labelled with sample age;
>30 s/coordinate/segment gaps have no current position or inferred chord.
No smoothing across gaps and no forward-filled sensor values. Sample-step and
elapsed seek stay usable; ambiguous collapsed-distance seeks decline.
Partial/ambiguous route matches cannot become whole-route or time comparisons.
Planned revision and elapsed-versus-distance basis require explicit selection.
Effort/gear controls are disabled for actuals; “Try a modeled alternative”
switches to Experiment without overwriting recording data.

Private imports stay on device, memory-first, with existing opt-in persistence.
No filename, coordinates, timestamp, sensor data or comparison association in
URLs, analytics, provider requests or exports without explicit existing export
action. Private geometry uses first-party surfaces only, never the terrain
provider. Public terrain remains an explicit disclosed entry. No credentials,
permissions, settings, backend or route-wide provider prefetch is introduced.

## 7. Seven-route extension and release checks

Keep the existing display mapping, immutable IDs and variant distinction:

| Display | Route ID | Current steady-model read |
|---|---|---|
| D0 Warm-up · Standard only | `rwgps-57874121` | available |
| D1 Vicentine Hills · Standard | `rwgps-57873183` | available |
| D1 Vicentine Hills · Long | `rwgps-57874024` | available |
| D2 Asolo · Standard | `rwgps-57873112` | available |
| D2 Monte Grappa · Long | `rwgps-57873019` | available |
| D3 Brentha Valley · Standard | `rwgps-57874050` | unavailable |
| D3 Brentha Valley · Long | `rwgps-57874076` | available |

The read-only verified-pack probe on this date reproduced Brentha Standard's
existing rejection: window 102, `chapter-68`, 25,500–25,750 m, processed rise/run
0.6839293801825441 outside ±0.5. See [route-time](route-time.md) for the second
known offending window. These are unverified input discrepancies, **not actual
road-grade claims**. Preserve overview/profile navigation and explain unavailable
physics; do not flatten, clip, borrow another route or claim seven successful
simulations. This is a known capability limit for parent qualification, not
authority for data repair. Asolo must load its own Standard geometry, never a
shortened Grappa. Display days are not verified calendar/departure assignments.

### Evidence required from implementation children

These are prospective checks, **not tests passed by this documentation bead**.

- **Physics:** deterministic flat/climb/descent and zero-power fixtures; positive
  steady motion reconciles with `estimateEffort`/`createRouteClock` using
  numerical tolerances, not claims of GPS accuracy.
  Compare distance in metres and elapsed in seconds separately,
  each within 1e-6; work within 1e-6 kJ. Higher effort increases uncapped climb
  speed; gear-only changes leave speed/work invariant; coast on nonnegative
  load stalls and effort recovers; boundaries/stops/cap/finish remain finite.
- **Clock independence:** identical action log at identical simulation times
  gives equal state under 30/60/120 Hz callback schedules and every playback
  rate. Pause/hidden/stall/seek do not accumulate catch-up or corrupt work.
  Camera mode, proof frequency, provider latency and terrain failure cannot
  change ride results. Run full Grappa climb and all seven navigation cases.
- **Motion evidence:** instrument presentation timestamps, model steps and
  proof sequences separately. On the declared test device, record 30 seconds
  of Follow; target median presentation gap ≤33 ms and p95 ≤50 ms, with no
  periodic 200 ms pose holds. Report actual frame distribution and video/trace,
  not RAF count as proof of smooth imagery. Verify rider/profile registration,
  calm heading and no terrain/outline flashing; distinguish provider failure
  from local rendering. Do not loosen occlusion/coverage gates to hit targets.
- **Real browser:** desktop and 375-phone Grappa journey: entry, main climb,
  pin, effort, gear, stall/recover, sections, manual map/return, hidden/resume,
  finish; then Asolo switch and each remaining variant. Inspect actual usable
  viewports, keyboard/focus, reduced motion, sheet collisions and long titles.
  State values and cockpit must remain readable at 200% text zoom.
- **Replay/privacy/offline:** synthetic recording with gaps and missing sensors,
  course-not-activity rejection, partial/ambiguous match, removal and consent;
  observe network/storage to prove no private transmission. Test terrain denied,
  timed out, offline warm assets, and cold unavailable assets without fake success.
- **Regression/release:** preserve old deep links, secondary tools, explicit
  provider/storage consent, route hashes and source IDs. Runtime additions use
  existing content-addressed build conventions; update only directly dependent
  build/offline/preview allowlists. Qualify packaged-prefix loading and offline
  assets; do not broadly expose repository/private paths or cache terrain.

For this bead only: bounded canonical source/browser inspection and read-only
seven-route model probe completed; no feature implementation, suite, release,
performance qualification or publication is claimed. Parent owns independent
review and lifecycle. No newly discovered bead is needed for the already
documented Brentha limitation.

## 8. Final integration qualification — 2026-11-26, kotr27-1ry.8

**Corrected qualification candidate; fresh independent review still required.**
The first independent review failed the desktop Asolo post-pan readiness wait.
The bounded correction and its remaining causal uncertainty are recorded below;
earlier passing runs do not override that review. The original failures and
exhausted recovery history are retained. Keep this task in progress until fresh
independent PASS; parent publication and public verification remain separate.
Nothing here claims deployment.

### Artifact and preservation

Built from runtime at `27c6000f151da7799b870aa7f319a8f0741200c7`, on
`epic/kotr27-1ry`, using `tools/build-release.mjs`, served only at `/kotr27/`
by isolated ephemeral test servers. Retained artifact:

- `/tmp/kotr27-1ry8-release`
- Offline release: `aed13a4ad9de129216de604881e8c930bd4854588e55251708f7dd225f1514b8`
- Homepage entry: `98f0088d76e5bf8ccf185684`
- 76 files, 4,160,700 bytes; 73 manifest-bound resources.

Independent repeated builds matched byte for byte. The full relative dependency
graph, including dynamic parser/worker references, resolves inside the artifact.
Every hashed filename matches its final bytes; all seven pinned route revisions
remain unchanged. Explicit allowlisting excludes private originals, tests,
documentation, screenshots, development trees and arbitrary extra assets.
All 54 packaged JavaScript/module syntax checks passed.

Only test synchronization, a new acceptance test, and this document were edited;
**no runtime or allowlist change**. Parent preview 4177 needs no refresh for
these edits. User Chrome and parent pages were not used. No dependency install,
Beads write, commit, close, push or deployment was performed.
Fingerprint comparison preserved all 47 unrelated tracked edits and every
other baseline file outside the four edited tracked paths (297-file execution
baseline). The new integration test is the fifth owned path. Index, HEAD and
branch are unchanged. All 91 canonical Beads fingerprints match the parent's
correction baseline, which includes the parent's review-failure note;
`.8` remains assigned to Eric Bowman, `in_progress`.

### What was observed

| Root requirement | Evidence and limits |
|---|---|
| Compelling Grappa climb | Continuous desktop/phone journeys passed main-climb selection, section/profile pointer and keyboard seek, live effort, gear, coast/stall/recovery, separate rate, pinned equal-time gap and common-distance arrival/work, late switchbacks, then Asolo and private Relive/public return. At the measured hard-effort endpoint: 198 W, 8.1 km/h, 53 rpm; about +217 m at equal trial time, −78.1 s arrival and +0.527 kJ at the common reached distance. Existing tests also cover repin/remove/reset. |
| Calm continuous terrain | Pre-review 30-second samples at 1440×900 and 375×812 recorded **1,801 / 1,800 changing rendered poses**. Desktop median/p95/max gaps: **16.7/18.0/21.2 ms**; phone: **16.7/18.0/19.7 ms**. Both had zero ≥200 ms holds, hidden frames, cockpit/map distance mismatches or terrain-status mutations. Real-provider screenshots show actual public switchbacks, rider, ghost and road-ahead information. Corrective-run measurements appear below; none are universal FPS claims. |
| Honest camera failure/manual behavior | The continuous journey passed Asolo native pan, wheel zoom and paused Return at both sizes, plus Grappa's later switchback segment with current proof and 45° Follow. Existing Grappa manual regression also passed. Separate WebGL fixtures passed denied SDK, missing imagery/DEM, context loss and foreground-ridge rejection without weakening clearance. Earlier four full-route Grappa/Asolo traversals from `.2` remain prior evidence, not rerun here; no runtime changed. |
| Phone usability | The integrated closed ghost scene retained **417.59/812 px** spatial height; existing active-ghost terrain case retained 406.91 px and first-party 2D 420.91 px. Existing 200% text tests and the integrated Relive sheet passed actual navigation, seek, Play/sample-step and sheet-close hit targets without horizontal scrolling. Expanded sheets intentionally occupy spatial space. |
| Seven routes and old tools | All seven D0–D3 IDs/variants, existing public deep links, malformed/retired-link recovery, My week/Essentials and secondary briefing/pace/comparison/planner/Prepare/preferences tests passed. Brentha Standard `rwgps-57874050` still has unavailable physics because existing processed windows exceed the ±50% model domain; geometry/profile/sections remain usable. No clipping, route substitution or source rewrite. |
| Private actual replay | Seven focused Relive tests and both continuous journeys passed. Synthetic FIT/GPX exact samples retain source time, sensors and provenance; between samples telemetry is unavailable, not forward-filled. Gaps remain unknown without connecting chords; sample stepping is readable. Modeled alternatives remain distinct. The continuous fixture uses public Grappa coordinates with invented times/sensors, not a real person's recording. |
| Privacy and consent | First-party-only Relive journeys recorded **zero external requests**. The focused public-terrain → private → public test recorded **12 queued public viewport tile requests after disposal**, each checked against prior public bounds, and **zero private provider inputs/requests**. The longer integrated journey had zero queued tiles after its later boundary; do not generalize that to all transitions. Private geometry remains first-party 2D only. Memory-first import, explicit persistence, export/remove, cancellation, stale callbacks and cross-tab Forget passed. |
| Offline and stale entry | Nine offline tests passed installation/disconnected reload, explicit update, retained old complete packs on failures, withdrawal/tombstones, deletion, cold-unavailable and denied-storage behavior. Two lifecycle tests passed after synchronizing completed old-document requests before the positive-control replacement. |

Screenshots are local evidence, **not shipped**:
`/tmp/kotr27-1ry8-evidence/`. Useful inspected examples:
`integrated-1440-grappa-ghost.png`, `integrated-375-grappa-ghost.png`,
`integrated-1440-grappa-profile.png`, `integrated-375-grappa-switchbacks.png`,
`integrated-375-asolo-return.png`, `integrated-375-private-actual.png`,
`integrated-375-text-200.png`, `integrated-375-public-return.png`, and
`baseline-375-text-200-profile.png`. Integrated images were refreshed by passing
complete runs. The older straight-line Relive fixture tests provenance/gaps;
the public Grappa/Asolo and new synthetic-on-public-geometry images provide
meaningful route shapes. No screenshot alone proves motion or privacy.

### Reproduction and actual results

Run from the physical project root. The build destination must not already
exist; use a new temporary destination for a fresh build.

```sh
node tools/build-release.mjs /tmp/kotr27-1ry8-release
node --test tests/ascent-estimator.mjs tests/route-time.mjs tests/route-pace.mjs \
  tests/ride-clock.mjs tests/ride-simulation.mjs tests/route-flyover.mjs \
  tests/route-playback.mjs tests/route-analysis.mjs tests/ride-insights.mjs \
  tests/ride-comparison.mjs tests/recorded-replay.mjs tests/local-routes.mjs \
  tests/route-comparison.mjs tests/rider-controls.mjs tests/release.mjs tests/route-pack.mjs
node --test --test-name-pattern='final public artifact' tests/final-qualification.mjs
```

Results: **183/183**, then **1/1** graph/privacy/deterministic-artifact check.

```sh
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-1ry8-evidence \
RIDE_RELIVE_EVIDENCE_DIR=/tmp/kotr27-1ry8-evidence \
node --test --test-concurrency=1 tests/rider-home.mjs tests/ride-relive-browser.mjs \
  tests/offline-packs.mjs tests/release-lifecycle.mjs tests/local-routes-browser.mjs \
  tests/route-flyover-browser.mjs
```

Initial combined result: **56 pass, 2 fail, 1 deferred fullscreen check**.
The failures were an empty export read before download completion and an
unexpected stale CDP continuation during the lifecycle positive control.
Corrections preserve the exact-byte and no-unexpected-protocol-error assertions:
wait for `Browser.downloadProgress: completed`, and wait for old-document
resources to terminate before releasing the deliberate freshness replacement.
Focused reruns passed **7/7 Relive** and **2/2 lifecycle**. The entire combined
coverage was subsequently rerun together with the new integration test below.

```sh
KOTR_INTEGRATION_BUILD=/tmp/kotr27-1ry8-release \
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-1ry8-evidence \
node --test --test-concurrency=1 tests/explore-integration.mjs tests/ride-relive-browser.mjs

KOTR_INTEGRATION_BUILD=/tmp/kotr27-1ry8-release \
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-1ry8-evidence \
node --test --test-concurrency=1 tests/explore-integration.mjs tests/release-lifecycle.mjs

KOTR_INTEGRATION_BUILD=/tmp/kotr27-1ry8-release \
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-1ry8-evidence \
node --test tests/explore-integration.mjs

node --test --test-concurrency=1 tests/trip-planner-browser.mjs \
  tests/route-briefing-browser.mjs tests/route-pace-browser.mjs \
  tests/route-comparison-browser.mjs tests/event-guide-browser.mjs tests/preferences-browser.mjs
node --check tests/explore-integration.mjs
node --check tests/ride-relive-browser.mjs
node --check tests/release-lifecycle.mjs
node --check tests/local-routes-browser.mjs
git --no-pager diff --check
```

Secondary tools: **55/55 passed**. Edited-test syntax and diff checks passed.
During the initial stopped phase, the first two integration commands retained
two failing integration cases while passing their seven Relive/two lifecycle
companions; the standalone integration command also failed both cases. After
the authorized, traced correction, standalone integration passed **2/2**.

Pre-review combined command:

```sh
KOTR_INTEGRATION_BUILD=/tmp/kotr27-1ry8-release \
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-1ry8-evidence \
RIDE_RELIVE_EVIDENCE_DIR=/tmp/kotr27-1ry8-evidence \
node --test --test-concurrency=1 tests/explore-integration.mjs tests/rider-home.mjs \
  tests/ride-relive-browser.mjs tests/offline-packs.mjs tests/release-lifecycle.mjs \
  tests/local-routes-browser.mjs tests/route-flyover-browser.mjs
```

Pre-review result: **60 passed, 0 failed, 1 explicitly deferred fullscreen check**
(61 including nested cases). This includes both continuous journeys, all
seven Relive cases, nine offline cases, both lifecycle cases, 22 legacy local
file cases, seven home cases and camera/failure regressions. The final artifact
audit also passed again with the same 76 files and release hash.

The first continuation run of this combined command had **59 pass, 1 fail,
1 deferred**: the legacy keyboard-consent test timed out awaiting “Remembered
on”. It was not reported as passing. A traced isolated run passed, then a
controlled tab return demonstrated that activation alone left Chrome visible
but unfocused and library refresh replaced the previously focused button.
The first controlled probe stopped at that focus gate. Using the existing
terrain fixture's trusted-hover focus technique, then waiting for the actual
library refresh before focusing the current consent button, produced a trusted
Enter/click on a connected button and completed the unchanged save, reload,
stale-save rejection and deletion assertions. The focused command was:

```sh
node --test --test-name-pattern='packaged explicit IndexedDB consent' tests/local-routes-browser.mjs
```

That corrected case and the subsequent complete combined command passed.
This fixes test input synchronization; it does not claim that background
library refresh preserves an old DOM button or certify all focus behavior.

### Root cause, retained recovery history and review handoff

The initial motion observer included deliberate Pause; stopping observation
before Pause resolved that distinct issue. Native selection then stopped
progress. Recovery **2/2 consumed**: (1) opened-select relative arrows still
failed; (2) native type-ahead worked in a minimal isolated control probe but
still failed in the actual page. Work stopped and the parent retained that
history. The operator then explicitly authorized continued diagnosis and
completion; **this did not reset the original 2/2 allowance**.

The requested hypothesis—`pause()` rendering over the newly chosen rate—was
**disproved**. Source inspection found no rate-value write in that render path.
An actual-artifact event/value-write trace of the failing helper showed:

1. Trusted pointer focus on `playback-rate`, value 16, player visible.
2. The helper's trusted Escape reached the app's documented Back handler.
3. Focus moved to `fly`, player hidden; subsequent trusted characters went to
   `fly`. No select input/change event or app rate-value write occurred.

The correction focuses the closed select without clicking then escaping its
native popup. It uses native character input and requires a **trusted change
event on the requested control/value**, preserved visible player, and exact
selected value. No `.value` assignment or synthetic change event substitutes
for this qualification. Primary actions remain actual hit-tested pointer
press/release; profile navigation also uses native keyboard input. This
preserved the original 16-versus-4 assertion and passed both viewports without
changing runtime code.

Subsequent progress exposed two distinct new-fixture errors: a redundant Return
click after seek had already entered Follow, and missing GPX/telemetry
namespaces in the invented recording. The test now asserts current 45° Follow
there (the later real Asolo pan/Return remains mandatory), and validates its
properly namespaced fixture through the unchanged parser before browser import.
Neither correction weakens product assertions. All remaining journey stages,
including actual parser/worker HTTP requests, now pass.

That was the initial implementer handoff, not independent PASS; the subsequent
review and correction below supersede its readiness claim. No discovered bead
was created and no task bookkeeping was changed by the child. All child-owned
test browsers/servers exited; parent preview and browser pages were untouched.

### Independent review: desktop Asolo readiness correction

The fresh review returned **FAIL**: 59 pass, one desktop post-pan timeout,
one deferred fullscreen check. Phone completed; the reviewer also reported
43 model/release, 55 secondary and one artifact check passing. The timeout
contained no final proof/viewport state or failure screenshot. The current
operator authorized this distinct correction; the original **2/2** nonprogress
history remains consumed, not reset.

Diagnostics were added **before** changing the wait: bounded proof-transition
history, final proof/status, visibility/focus, native drag hit targets, map
movement/bounds and sanitized network-failure paths (no token query strings).
Every readiness failure now captures `integrated-WIDTH-terrain-timeout-LABEL.png`
in the selected evidence directory. Observation stops before private import.

One diagnostic desktop run against `/tmp/kotr27-1ry8-review-release` passed
without changing the original 500 ms polling. Both drag endpoints hit the real
canvas; its observed successful post-pan/Return path had valid terrain. The
run did **not reproduce the reviewer's timeout**, and there is no evidence
justifying a claim that the historical failure was a provider outage or an app
defect.

The source and live trace do establish a test weakness: proof is invalidated on
later renders, while expensive verification runs at a separate 200 ms cadence.
The trace recorded both current-valid and stale transitions. A 500 ms poll is
not guaranteed to observe a valid interval. The test now observes mutations and
reports the **same `online && proof.ok && proof.current` predicate at the actual
observation**, with an additional distance-registration assertion. It does not
relabel a previously stale proof, reuse a last-good fallback, retry the provider
or increase the **17-second** deadline. Production terrain, coverage/clearance
predicates, native drag/zoom/Return and fallback assertions are unchanged.

A deterministic test demonstrates a valid proof arriving and being invalidated
between polls; it also rejects failed-current/offline states, reports terminal
failure and verifies cancellation. This establishes the polling weakness, **not
conclusive retrospective causation of the uninstrumented reviewer timeout**.
That uncertainty must remain visible to the next independent reviewer.

```sh
node --test --test-name-pattern='terrain readiness observer' tests/explore-integration.mjs
KOTR_INTEGRATION_BUILD=/tmp/kotr27-1ry8-review-release \
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-1ry8-correction-evidence \
node --test tests/explore-integration.mjs

KOTR_INTEGRATION_BUILD=/tmp/kotr27-1ry8-review-release \
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-1ry8-correction-evidence \
RIDE_RELIVE_EVIDENCE_DIR=/tmp/kotr27-1ry8-correction-evidence \
node --test --test-concurrency=1 tests/explore-integration.mjs tests/rider-home.mjs \
  tests/ride-relive-browser.mjs tests/offline-packs.mjs tests/release-lifecycle.mjs \
  tests/local-routes-browser.mjs tests/route-flyover-browser.mjs
```

Focused results: **1/1 observer regression; 3/3 including both complete native
journeys**. Both observed manual proofs had imagery/elevation/depth/current/ok
true; Return restored current Follow proof at unchanged distance while paused.
Corrective combined result: **61 passed, 0 failed, 1 deferred fullscreen check**
(62 including nested cases). This is implementer evidence for fresh review,
not an override of the prior independent FAIL.
The corrective combined journey samples each recorded **1,800 changing poses**
in 30 seconds; desktop median/p95/max **16.7/17.9/21.0 ms**, phone
**16.6/18.4/20.6 ms**, with zero ≥200 ms holds, hidden frames, mismatches or
status changes. The artifact audit passed again: same 76 files, bytes and hash.
New screenshots are under `/tmp/kotr27-1ry8-correction-evidence`; original review
evidence was not overwritten. No production/allowlist bytes changed, so parent
preview 4177 needs no refresh.

Environment: **Apple M4 Max**, installed headless **Chrome 158.0.8127.88**, macOS, desktop and
emulated 375 px phone at DPR 1—not physical-phone, Safari or fullscreen
qualification. Fullscreen remains explicitly deferred; existing Safari/CDP
diagnostics are not newly certified. No source sensor, road-condition, safety,
fatigue or pacing guarantees follow from modeled speed/work. Parent must assess
root experience criteria independently and verify actual public homepage and
Explore interactions **after** any authorized publication.

## 9. Moving Rider release qualification — kotr27-svk.4

Implementer qualification on `epic/kotr27-svk`, based on
`0bacc1e91ba917b17afc92bcc4fcf03d86cee8af`. **Not independent PASS or publication.**
The fresh reviewer must start with an amateur black-box browser journey on the
retained artifact **before reading this walkthrough or implementation**.

### Artifact and scope

Final retained directory: **`/tmp/kotr27-svk4-release-r3`**, served by the tests
under `/kotr27/`, not the prototype URL. Release:
`39b767274f50dfc62e14a55882f1413e11feb81c80e0427fa91616c9e89e826a`.
The deterministic independent-build audit passed: **76 files, 4,200,381 bytes**,
all seven original route IDs/revisions and geometry hashes unchanged, final-byte
content hashes and transitive imports closed. Explicit allowlist excludes
private imports, original FITs, fixtures, tests, docs and evidence.
Earlier `/tmp/kotr27-svk4-release` and `-r2` are superseded diagnostic artifacts.

One runtime integration fix: continuous Rider geometry now uses the same guarded
current-source DEM sampler already used by rendered-frame verification. It
does not reuse a previous height, substitute GPX elevation, relax depth/road
proof, change provider budgets, or alter the model clock/rate. Entry and seeks
still require the active local viewport, not a cached remote destination.
Test changes exercise this handoff, permit the retained artifact in the home
fixture, and open the intentional Profile → Details disclosure before main-climb
and baseline actions. Playback selection now requires a visible, ≥44 px,
hit-testable control and trusted native change, including **1×**.

### Experience, actual rendering and honest limits

* **Desktop 1440×900 and emulated 375×812:** visible Rider/Aerial and ± controls,
  trusted wheel/keyboard/buttons and phone CDP pinch changed the actual rendered
  camera while playback continued; chosen distance survived follow, pause/resume,
  pan/Return and distant seek. Aerial return retained rate, route and model
  identity/history. No silent “slow down when choosing Rider” behavior.
* **Sustained lower/upper Grappa and Asolo, 1× and 16×:** twelve observed regions,
  **33,804 actual render frames**, no hidden frames or unknown under-camera DEM,
  actual clearance **2.524–7.404 m**, and no disagreement between bounded heading
  and actual SDK heading. Of **2,713 current proof samples**, **2,704** passed
  location/elevation/nearby-road proof. Nine isolated 16× samples rejected road
  ink (one also rejected imagery); subsequent proof recovered, without hiding
  terrain. These are not nine successful proofs, nor continuous pixel-level
  visibility certification. Ground sampling was public for 33,802 frames and
  guarded current-source texels for two.
* **Motion/appearance:** Rider is unmistakably forward rather than helicopter
  framing; the near route line and approaching bends can be followed, with
  hills/valley orientation especially clear on upper Grappa. Satellite pixels
  stretch into coarse sloping surfaces; the road is an overlay, not a reconstructed
  road cut or Street View. Asolo shows the next bend but not road-surface detail.
  At 1× the observed regional maximum yaw rates were about **23–58°/s**; at 16×
  some turns reached **1,440°/s**. Accelerated tight turns are emphatically **not
  a calm normal-speed ride**. Playback is persistently labelled beside Play,
  and native 1× selection is reachable at both widths without opening Setup.
  Normal rate is the useful choice for inspecting a bend; 16× remains a fast
  preview. Independent amateur judgement of usability/information/fun remains
  mandatory, not inferred from these numbers.
* **Continuous integrated aerial journey:** 30-second Grappa observations gave
  1,801/1,800 changing poses (desktop/phone); median **16.7 ms**, p95 **18.6/18.3 ms**,
  max **23.5/20.0 ms**. Zero ≥200 ms holds, hidden frames, model-distance
  mismatches or status churn. Asolo native pan produced verified manual terrain;
  Return restored current Follow proof at unchanged distance while paused.
* **Climb and immediate controls:** at the test climb, paused Hard changed
  165→198 W and 6.4→7.7 km/h; Easier changed 50→57 rpm at the same speed.
  Coast immediately showed 0 W/0 rpm and genuine uphill stall. Elapsed,
  distance and work stayed fixed until Play. The 96 px profile stayed above,
  not over, the cockpit; closed-profile phone road space was 408.8/812 px.
  Native 200% text journeys scrolled to Back/Play/Close without horizontal
  overflow; this is not a promise that all controls fit simultaneously.
* **Privacy/data:** all seven approved variants retain exact identities;
  Brentha Standard's unsupported physics remains explicitly unavailable, not
  normalized into fabricated estimates. First-party 2D and installed offline
  paths remain usable; cold offline/denied storage remain honest. Relive fixtures
  are explicitly synthetic recordings, not a person's ride or measured field
  study. Integrated private import had zero private provider inputs/requests;
  the dedicated transition test separately observed twelve queued **old public**
  viewport tiles after disposal, checked against those bounds. Storage withdrawal,
  Forget, stale grants, private deeplinks and provider-failure paths remain tested.

### Reproduction and correction history

Run from the physical project root. Build to a **new absent** external directory
for reproduction; do not overwrite the retained review artifact.

```sh
node tools/build-release.mjs /tmp/kotr27-svk4-release-r3
KOTR_INTEGRATION_BUILD=/tmp/kotr27-svk4-release-r3 \
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-svk4-r3-evidence \
node --test --test-name-pattern='built forward rider|built Asolo Rider DEM handoff|built moving camera|built compact cockpit' tests/rider-home.mjs

node --test tests/route-flyover.mjs
node --test --test-name-pattern='final public artifact' tests/final-qualification.mjs
node --check js/route-terrain-view.mjs
node --check tests/explore-integration.mjs
node --check tests/rider-home.mjs
node --check tests/route-flyover.mjs
```

Final results: **8/8 browser cases**, **25/25 camera/DEM/model cases**,
**1/1 deterministic artifact audit**, syntax checks passed.
Before the camera-only correction, the broad model/release command from §8
(ascent/time/pace/clock/simulation/flyover/playback/analysis/insights/comparison/
recorded/local/controls/release/pack files) passed **195/195**. No physics or
route-data implementation changed; this is baseline evidence, not a claim
that those 195 cases were all rerun after the camera fix.

Final stable-source integrated/legacy command:

```sh
KOTR_INTEGRATION_BUILD=/tmp/kotr27-svk4-release-r3 \
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-svk4-r3-legacy-evidence \
RIDE_RELIVE_EVIDENCE_DIR=/tmp/kotr27-svk4-r3-legacy-evidence \
node --test --test-concurrency=1 \
  --test-name-pattern='terrain readiness|integrated packaged|packaged|built baseline|built sections|built 375px|built cockpit|built root|built Relive|built public terrain|built denied|native |manifest binds|opt-in|atomic update|worker termination|delete fences|network withdrawal|homepage withdrawal|first-ever|worker-disabled|preferences fixture|held planner' \
  tests/explore-integration.mjs tests/rider-home.mjs tests/ride-relive-browser.mjs \
  tests/offline-packs.mjs tests/release-lifecycle.mjs tests/local-routes-browser.mjs \
  tests/route-flyover-browser.mjs tests/trip-planner-browser.mjs \
  tests/route-briefing-browser.mjs tests/route-pace-browser.mjs \
  tests/route-comparison-browser.mjs tests/event-guide-browser.mjs \
  tests/preferences-browser.mjs
```

Result: **116 passed, zero failed, one explicitly deferred fullscreen case**
(117 including nested cases). This is a complete green **selected invocation**,
not every test in the repository. The name filter excludes the separately run
sustained Rider/resource diagnostics. Home/integration consumed the retained
artifact; companion fixtures independently built the same stable source.
Real-provider cold WebGL, legacy Grappa/Asolo manual controls, road/depth
negative controls, denied SDK, imagery/DEM HTTP failure and context-loss
fallback completed in this invocation. That establishes availability during
these observations, not a provider uptime guarantee or an explanation for
earlier uninstrumented connection failures.

Failures are retained, not relabelled:

1. Initial integration: **1 pass, 2 fail**, both hit-testing hidden main-climb
   controls. Opening Details and asserting the seek's already-active Follow
   state fixed the obsolete test journey; unchanged native Asolo pan/Return
   remained mandatory. Corrected integration passed **3/3**.
2. Initial sustained camera selection: **6 pass, 1 fail**. At Asolo 14.609–14.651 km,
   26 phone render frames held the camera while model distance advanced; the
   heading equality assertion caught it. This was **not attributed to provider
   connection timeout**. Public-only geometry can return no pose at a DEM
   handoff although guarded current-source texels remain usable. The new
   deterministic unit case demonstrates that null-pose mechanism and preserves
   wrong-source/stale/LOD/upload/expiry fail-closed checks for geometry too.
   The new 35-second Asolo diagnostic crosses the affected region and records
   actual lookup misses/fallbacks without altering returned provider values.
3. An overly broad first correction also admitted cached terrain on distant
   paused seeks. Its focused run passed the Asolo case but failed the existing
   Grappa 80% seek proof (requested and actual cameras differed). Restricting
   fallback to established **continuous playback** preserved relocation. The
   final complete eight-case run passed, including both distant seeks. A new
   synthetic unit fixture initially lacked supported-analysis metadata; that
   fixture was completed, not its assertions relaxed.
4. One broad diagnostic invocation was stopped when its negative name filter
   unexpectedly admitted expensive already-qualified cases; it has **no whole-run
   PASS**. A subsequent explicitly selected run passed **113**, with **one
   operator-deferred fullscreen case**. Earlier inherited legacy invocations
   that each had failures remain failed invocations; passing cases spread across
   them never became a green whole run.

Evidence retained outside the release:
`/tmp/kotr27-svk4-r3-evidence/` contains regional `rider-{1,16}x-{1440,375}-*.json`,
native-control/seek records, current-camera/DEM/depth/road proof and
`*-approach.png`, `*-moving.png`, `*-native-return.png` images.
`asolo-dem-handoff.json` contains the separate actual handoff observation
(2,107 render frames, six public-query misses with guarded fallback available).
`/tmp/kotr27-svk4-r3-legacy-evidence/` contains the integrated/Relive images.
Original failure evidence remains under `/tmp/kotr27-svk4-evidence/` and
`/tmp/kotr27-svk4-r2-evidence/`, not overwritten with successful results.

Environment: Apple M4 Max, macOS, installed isolated headless Chrome
158.0.8127.88, DPR 1. No human study, physical phone, Safari, fullscreen or Pages
publication claimed. Parent owns fresh independent review, scoped commit and
actual public desktop/phone verification after publication.

Final preservation check matched all 298 baseline fingerprints except the five
owned runtime/test/doc paths; the 47 unrelated instruction edits' binary diff,
empty index, HEAD and branch were unchanged. The retained artifact matched an
independent final-source build byte-for-byte (76 files). Scoped `git diff
--check` passed. Own test browsers/servers exited; parent preview 4177 was left
running. No Beads writes, discovered adjacent tasks, commits, merge or push.

### Independent review FAIL: Asolo entry investigation

The subsequent independent review **did not PASS**. Its 16× desktop case failed
entering Rider at Asolo **12,074.07 m** after the Grappa regions: `loading-rider`,
pitch 0°, missing ground/clearance and false proofs ended in the existing bounded
2D fallback. The other seven camera cases, 25 unit cases, artifact audit and
complete selected legacy invocation (116 pass, zero fail, one fullscreen
deferral) passed. This does **not** make the root release qualified. Original
failure evidence is preserved at
`/tmp/kotr27-svk4-review-independent-camera/rider-16x-1440-failure.json` and
`rider-16x-1440-asolo-failed.png`. That run did not capture request/source events,
so a provider failure is **not established** retrospectively.

Correction work first adds bounded, public-only diagnostics to the existing
browser tests: query-free snapshots of source load/active DEM/tiles/upload state,
actual camera and ownership events; original geometry/orbit query results and
their viewport coordinates; sanitized request start/response/finish/failure
timings/status. URL query strings are discarded. No SDK result, height, proof,
clock, rate, deadline or source cache is changed. Extra diagnostic elevation
queries were removed after inspecting the pinned SDK's memoized lookup behavior;
the passive trace observes calls the app already makes, rather than priming it.

The proposed **entry-frustum deadlock is not supported at this exact point**.
In `/tmp/kotr27-svk4-entry-passive/entry-16x-1440-asolo.json`, all 22 missing
geometry-query observations were at the rider center or its forward aim, both
inside the initial viewport and the same z14 tile **8730/5842**. The center is
at least about 340 m from that tile's edges, beyond the 10 m aim and bounded
128 m orbit search. The actual DEM request returned HTTP 200 in **55.7 ms**;
geometry became available after its arrival, and all 20 recorded orbit queries
were finite. No wider framing, stale-height fallback or longer timer was added
on the strength of the unconfirmed hypothesis. This successful trace does not
explain why the reviewer's tile/ground remained unavailable.

The focused ordering matrix uses actual provider response bodies, with selected
metadata, DEM tile or satellite tile arrivals held by 600 ms, plus uncached and
preceding-Grappa-scene controls. Every delayed case asserts that its intended
real response was actually held and still requires unchanged current
location/elevation/road/imagery proof. An early broad Fetch interceptor captured
an obsolete old-Grappa request and produced `Invalid InterceptionId`; that
diagnostic invocation failed (seven pass, two fail including the parent case).
The interceptor now exists only for a delayed case and its explicitly selected
entry resource, not disposed-map traffic; the protocol-error assertion remains.

```sh
KOTR_INTEGRATION_BUILD=/tmp/kotr27-svk4-release-r3 \
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-svk4-entry-passive \
node --test --test-name-pattern='built forward rider 16x 1440|built Rider entry ordering' tests/rider-home.mjs
```

Result: **10 passed, zero failed** (eight ordering/history subcases, their parent,
and the full desktop 16× journey). Earlier progressively instrumented desktop
diagnostics also completed, under `/tmp/kotr27-svk4-entry-diagnostic/` and
`/tmp/kotr27-svk4-entry-query-diagnostic/`; these are successful observations,
**not a correction or a retrospective explanation of the independent failure**.
Public runtime bytes still match release
`39b767274f50dfc62e14a55882f1413e11feb81c80e0427fa91616c9e89e826a`.

The full review-order selection was then run with passive diagnostics to test
cross-case request pressure, rather than only isolated desktop entry:

```sh
KOTR_INTEGRATION_BUILD=/tmp/kotr27-svk4-release-r3 \
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-svk4-entry-review-order \
node --test --test-name-pattern='built forward rider|built Asolo Rider DEM handoff|built moving camera|built compact cockpit' tests/rider-home.mjs
node --check tests/rider-home.mjs
git --no-pager diff --check -- tests/rider-home.mjs docs/explore-ride-design.md
node tools/build-release.mjs /tmp/kotr27-svk4-entry-observation
```

Result: **8/8 passed**, syntax/diff checks passed. The new observation artifact
matched all **76 r3 files byte-for-byte**, with the same release ID; it is **not
a product correction**. The correction-baseline's 298 fingerprints changed only
for `tests/rider-home.mjs` and this document; runtime, unrelated work, index,
HEAD and branch were preserved.

**State after those diagnostic-only passes:** why the independent failed entry never acquired
its current DEM is still unknown. Neither an application cause nor an external
request failure has been established for that invocation. Do not waive it based
on these green diagnostic runs or call it provider flakiness. The missing
evidence is a failed entry's correlated request completion/failure, active-source
tile/upload state and original query results; the updated test now retains
those under `entry-16x-1440-failure.json` if the refusal recurs. No speculative
runtime change or altered acceptance is justified by the observed healthy
cases. Further disposition/reproduction must retain this blocker and original
failure evidence. Own helpers exited; parent previews 4177/4189 were not changed.

### Controlled scene-acquisition deadline correction

A different, falsifiable policy hypothesis **did reproduce an application
defect**. After aerial proof clears the initial 12-second timer, the old adapter
gave a newly selected Rider source only the **2.5-second established-coverage
budget**. Holding its actual successful DEM metadata response for 3.5 seconds
reproduced `loading-rider`, pitch 0°, missing ground and terminal 2D fallback.
This is not evidence that the historical independent failure had that precise
network timing; that invocation's external cause remains unknown.

Negative control, unchanged retained r3:

```sh
KOTR_INTEGRATION_BUILD=/tmp/kotr27-svk4-release-r3 \
RIDER_ENTRY_CASE=metadata:3500 \
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-svk4-entry-deadline-before \
node --test --test-name-pattern='built Rider entry ordering' tests/rider-home.mjs
```

Result: **zero pass, two fail** including the parent case, as expected for this
negative control. The trace records initial load timers cleared by aerial proof,
then a 2,500 ms timer starting at browser time **2,824.1 ms** and firing at
**5,325.0 ms**. The intercepted real HTTP 200 response was held **3,501 ms**.
The map was removed before it could acquire that healthy response. No request
failure or invented DEM was needed to reproduce the defect.

The adapter now starts one **existing `loadMs=12000` acquisition deadline** for
explicit Rider entry or a new forced destination after prior proof. It stays
honestly 2D until first current proof. Render/source/damping retries and repeated
resets at the same destination cannot renew it. Success clears it; mode exit,
replacement and disposal cancel it, and obsolete callbacks are inert. Initial
SDK setup/mode flips before any proof retain the original mount deadline rather
than extending it. Established coverage still gets exactly **`coverageMs=2500`**;
continuous playback does not enter the relocation/hiding path. Geometry,
current-source/upload/expiry checks, rendered road/depth/imagery proof, camera
motion, rate and the single model clock are unchanged.

The final retained artifact is `/tmp/kotr27-svk4-release-r5`, release
`9d39629ec23741cfac34907ac1c121b4e5dbefe7bdf4172f6589cb3c2bebc2c9`
(**76 files, 4,201,762 bytes**). A separate final-source build at
`/tmp/kotr27-svk4-release-r5-verify` matches every byte. Original r3 and all
historical failure evidence remain intact. No tests/docs/evidence/private
fixtures enter the explicit public graph; all seven route revisions remain
identical.

Actual final-artifact delayed-source observations in
`/tmp/kotr27-svk4-r5-evidence/entry-order-{metadata-3500,tile-3500,metadata-13000}.json`:

* Metadata held 3.5 s: one 12 s timer, cleared after **3,730.8 ms**, actual
  current Rider location/elevation/road/imagery proof passed.
* DEM tile held 3.5 s: one 12 s timer, cleared after **3,595.4 ms**, the same
  strict rendered proof passed.
* Metadata held 13 s: the one timer fired after **12,001.0 ms**; zero online
  presentation observations, explicit terminal 2D status, and late HTTP 200
  arrival did not resurrect the map. All three had zero interception errors.

These are real provider bodies held at the response boundary, not substituted
terrain. Reproduce an individual case with `RIDER_ENTRY_CASE=metadata:3500`,
`tile:3500` or `metadata:13000`, the r5 build path and the ordering-test command
above. Bounded test-only timer observations retain actual start/clear/fire
events without changing deadlines or SDK query results.

```sh
node --test tests/route-flyover.mjs
node --test --test-name-pattern='release/offline graph' tests/release.mjs
node --test --test-name-pattern='final public artifact' tests/final-qualification.mjs
node tools/build-release.mjs /tmp/kotr27-svk4-release-r5-verify
```

Results: **28/28** camera/lifecycle unit cases; **1/1** release graph test;
**1/1** independent public-artifact audit. New deterministic real-adapter tests
cover missing DEM to the exact deadline, source/frame nonrenewal, initial SDK
delay, mode flips, explicit seek, stale callbacks and disposal. Existing
continuous-coverage/visibility tests remain green. Those lifecycle fixtures
deliberately have no Rider geometry; they are timer evidence, not claims about
WebGL. The browser cases above supply actual rendered proof.

Final built-candidate browser commands:

```sh
KOTR_INTEGRATION_BUILD=/tmp/kotr27-svk4-release-r5 \
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-svk4-r5-evidence \
node --test --test-name-pattern='built Rider entry ordering|built forward rider|built Asolo Rider DEM handoff|built moving camera|built compact cockpit' tests/rider-home.mjs

KOTR_INTEGRATION_BUILD=/tmp/kotr27-svk4-release-r5 \
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-svk4-r5-focused-evidence \
RIDE_RELIVE_EVIDENCE_DIR=/tmp/kotr27-svk4-r5-focused-evidence \
node --test --test-concurrency=1 \
  --test-name-pattern='built Rider entry ordering|terrain readiness|integrated packaged|built public terrain' \
  tests/rider-home.mjs tests/explore-integration.mjs tests/ride-relive-browser.mjs
```

The first invocation had **18 pass, two fail** including the ordering parent:
all **eight sustained/native camera/cockpit cases passed**, but a new diagnostic
assertion incorrectly required entry to wait for one specific satellite
refinement. Actual current imagery already passed strict proof after 207.7 ms,
before that 600 ms refinement arrived. Existing rendered-pixel proof permits
real bound parent imagery; waiting for that particular high-resolution tile was
never an acceptance requirement. The timing assertion now applies to the
necessary held DEM, not optional satellite refinement. All location, DEM,
depth, road, imagery, actual-held-response and protocol-error assertions remain.
The failed invocation/evidence are retained, **not called a whole-run PASS**.
One early new unit fixture also requested two proofs at the same fake instant
(three pass, one fail); advancing by the existing 200 ms proof cadence fixed the
fixture, not the proof rules.

The second, corrected invocation passed **16/16, zero failures**: all eleven
entry scenarios plus their parent, readiness observer, desktop/375 integrated
journeys and public→private→public disposal. No runtime change or repeated
long-camera run was needed for that test-only correction.

The eight successful camera cases on the unchanged r5 runtime include the
previously failing **16× desktop Asolo entry after Grappa**, both remote seeks,
native zoom/pinch/keyboard/buttons and aerial return. All twelve regional
observations total **33,764 actual render frames**, **zero hidden or
unknown-ground frames**, zero actual-heading mismatches and **2.524–7.404 m**
clearance. Of **2,705** current proof samples, **2,699** passed: six isolated
road-ink rejections, one also imagery, remained honestly rejected and recovered
within the unchanged coverage budget without hiding terrain. Separate Asolo
handoff evidence has **2,108 frames**, six public-query misses and six guarded
current-texel fallbacks.

Integrated native journeys each observed 1,800 poses, median 16.7 ms spacing,
p95 18.7/18.1 ms, no >200 ms holds, hidden frames, mismatches or status chatter.
Asolo native pan/Return and paused native Playback 1× remained usable; camera
operations did not change rate. Private input/request counts were zero. The
separate disposal case identified twelve queued **old public** viewport requests,
not private geometry leakage. The earlier complete legacy116/model195 results
remain baseline evidence; those whole selections were not rerun after this
timer-only correction.

Visual checks still show forward route ink/turns, visible camera and effort/
climb controls, but coarse/stretched imagery and DEM slopes that do not model
road cuts. Normal 1× regional yaw peaks remain approximately 23–58°/s; default
16× accelerated turns can reach 1,440°/s. No Street View, human study, physical
phone, Safari, fullscreen or Pages publication claim is added.

**Handoff:** the demonstrated premature-entry policy defect is corrected and
the candidate is ready for **fresh independent review**, not declared root PASS.
The precise historical review request timing remains unknown. Review the
retained r5 artifact, not parent server 4189's old r3. Parent owns independent
acceptance, commit and public verification. No adjacent task was discovered;
no Beads writes, commits or publication were performed.

Final syntax/scoped diff checks passed. All 298 recorded file fingerprints
matched except the four correction-owned paths (adapter, its unit/browser tests
and this document); HEAD, branch and empty index were unchanged. Own isolated
browsers/servers exited; only the two parent previews remained running, with
4177 and old-r3 4189 still listening. Retained artifacts/evidence remain available.
