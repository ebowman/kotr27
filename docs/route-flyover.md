# Route flyover

## Terrain presentation policy contract — kotr27-oan.1

`js/terrain-presentation-state.mjs` is a pure, non-integrated policy module.
`tests/terrain-presentation-state.mjs` is its executable contract, **not**
browser/native-renderer qualification. This section supersedes historical
always-visible-marker/per-frame-whole-view-fallback requirements below. No
production adapter, owner, release allowlist or scheduling changes occur here.

### Approved presentation and ownership

Keep active Mapbox visible through transient marker/route-ink mismatch. Hide the
unverified rider (and any unverified companion overlay); never retain stale
route/position proof. After **400 ms of active pending recovery**, show
“Updating position”. A verified-but-not-yet-presented candidate does not clear
that warning or the outage. The profile, HUD, simulation and current 2D model
remain responsive to the sole authoritative owner clock, independent of this
policy. The 2D surface must always use that owner's **current** data, not a
stored fallback snapshot in the policy.

The three axes are independent:

* Lifecycle: `disabled`, `initializing`, `active`, `failed`, `disposed`.
  Disabled/initializing/failed/disposed select current2D; active selects terrain.
  `renderer-ready` means an actually usable base renderer, not style/source
  readiness alone, and enters terrain once even if marker verification is
  pending. A genuine renderer/resource-budget failure or expired recovery
  latches failure and releases that attempt once. No automatic retry/remount.
* Marker: `unavailable` outside live follow presentation or during deliberate
  inspection; otherwise `pending` or `verified`. A verified candidate permits
  exposing only the currently remeasured marker. `presented` separately records
  usable progress; it does not manufacture verification.
* Detail: `unknown`, `verified`, `warning`. Quality updates cannot hide terrain,
  create marker proof, clear recovery, or fail a renderer.

Only lifecycle transitions produce `select-surface` effects (`terrain` or
`current2D`). Frame/draw/verification/source/request/binding/quality changes
produce none. Selecting a surface already selected is unnecessary: a cold
initialization failure releases its renderer without a redundant 2D switch.
The owner applies `start-renderer`, `release-renderer` and `select-surface`;
marker/status UI is a projection of state. Initial state already means current2D.

### Small event interface and fencing

`createTerrainPresentationState(now)` creates state.
`transitionTerrainPresentation(state, event)` returns `{state, actions, accepted}`
without mutating input; rejected late events retain the original state.
Malformed sequences/identity/booleans, unknown events and backwards current
time throw rather than silently succeeding.

* `enable {identity, request}` from disabled; `retry` with the same fields from
  failed; `enter` from disposed. Each creates a new attempt and binding.
  Explicit `disable`/`exit` stop live work. Thus retry, off/on and exit/reentry
  are the only recovery paths. These are synchronous owner intents, not async
  renderer callbacks.
* `bind {attempt, binding, identity, request}` accepts a strictly newer binding
  only on a live attempt. It hides old overlays without a surface switch,
  invalidates clock callbacks, retains the attempt and existing hard outage
  budget, and starts source work. It never revives a failed attempt.
* `request {attempt, binding, identity, request}` accepts a strictly increasing
  owner request within a binding. Increment for any pose, seek, camera,
  viewport/DPR or overlay invalidation, not just distance changes. Rebinding
  may restart request numbering. Drawing/verification numbering remains
  monotonic within the attempt.
* `renderer-ready`, `renderer-failed`, `work {working}`, `inspection {inspecting}`,
  `quality {detail}`, `draw {draw}`,
  `verify {draw, verification, exposureGeneration, verified}` and
  `presented {draw, verification, exposureGeneration}` all require the current
  `{attempt, binding, identity, request}` envelope. Full identity compares
  **routeId, revisionId, geometrySha256**. Source/camera work has `working:true`;
  settled work has `false`. A renderer-global failure must be reported against
  the live owner envelope; a delayed obsolete-route callback is not that event.
* `draw` records an actual, strictly newer renderer draw and invalidates prior
  marker proof. `verify` requires that exact actual draw and a strictly newer
  verification sequence. `verified:true` is the adapter's **fresh actual
  measurement**, retaining full colour/depth/identity checks and ≤1.5 CSSpx
  actual stroke tolerance for exposed follow markers. Requests, cache hits,
  source-ready, quality-ready, projected geometry or an earlier route proof
  are never sufficient. This module stores no pixels, coordinates or payload.
  An adapter can remeasure a new request against the same retained actual draw;
  it must not simply relabel old proof with a new request/verification number.
* `verify` also captures the current `exposureGeneration` **at measurement
  time**, never at delayed delivery. Both edges of hide/show and enter/leave
  inspection advance this generation, even when attempt, binding, request and
  actual draw are unchanged. Undelivered pre-transition or suspended-period
  verification is rejected, regardless of its verification sequence. Fresh
  post-transition remeasurement can still qualify the same actual draw; do
  not restamp an earlier measurement with the new generation.
* A candidate contains only the fence, draw, verification, exposureGeneration
  and sampled time.
  `presented` must match this still-current, single-use candidate after a later
  composition opportunity. Same-sample-time acknowledgements are rejected.
  Request/draw/failed verification/rebind/visibility/inspection invalidates the candidate;
  superseded receipts cannot reset recovery, including on the same draw.

### Owner/adapter handoff, not a second scheduler

The next children must provide a shared idempotent **start-of-frame checkpoint**
before either the owner's RAF or the adapter's RAF mutates pose/marker/camera.
At that checkpoint acknowledge a candidate only if it survived the preceding
browser composition opportunity, still current and exposed. A render callback
by itself is not a composition acknowledgement. A later clock sample alone is
also not browser paint evidence: the integration owns this observation.

For **owner-first** ordering: checkpoint → new owner request/pose → actual draw
→ fresh verification → composition → next checkpoint acknowledgement.
For **renderer-first** ordering: checkpoint → draw/verification → new owner
request (invalidates earlier candidate) → synchronous adapter handoff remeasures
the new marker against retained actual drawn ink → composition → checkpoint.
This second same-draw verification is explicitly supported. If the new camera
or marker cannot qualify against that actual draw, hide it and obtain another
draw, without clearing recovery. Camera work must not erase every valid
candidate before composition indefinitely. That handoff must use the retained
draw's actual projection/ink, not a camera matrix changed since that draw.
Stage camera application for its corresponding draw where necessary; do not
invalidate the usable canvas on every owner callback before it can compose.
Do not solve ordering by freezing
simulation, exposing an old owner position, treating every GPU success as
progress, or accepting permanent marker suppression.

The two RAF traces exercise this protocol over 200 frames each. They establish
the policy's usable interface, not that the current adapter implements it:
actual DOM/ink/paint evidence and both RAF orders remain next-child integration
and later browser acceptance obligations.

### Exact active-time rules

Use existing `flyoverLimits.loadMs = 12000` and `coverageMs = 2500`, imported
without modifications. Cold initialization/first usable presentation has the
12s active bound. After the first presented verified marker, an outage has the
12s hard active bound and a 2.5s **continuous settled** bound, whichever expires
first. `work:true` resets only the settled counter, never the hard counter.
Binding and source/camera churn cannot extend the hard bound. A successful
intermediate draw, even repeatedly verified, does not reset either bound.
Only acknowledged presented progress ends an outage. A later invalidation
starts another outage; these are usable-view bounds, not a maximum ride duration.
Resource/request/cache lifetime ceilings remain adapter-owned and unchanged.

Time is supplied only by fenced `tick {now, attempt, clockGeneration}` events
using a monotonic millisecond clock. **Sample tick before every externally
timed input**, including visibility, work transitions and presentation receipts;
events following that tick execute synchronously at that sample. At exactly a
deadline (`>=`, not `>`), tick fails the attempt before a receipt can forgive it.
`terrainPresentationTiming(state)` returns `{updatingPosition, wakeAfterMs}`:
the next warning/deadline wake, or null when suspended/healthy/terminal. The
existing owner must arrange that wake even if no render/source callback arrives;
the module creates no timers, RAFs or second playback clock.

`visibility {hidden}` invalidates candidates and increments clockGeneration.
On hide: sample tick, then mark hidden and cancel the wake. On show: sample tick
**while still hidden**, then mark visible and schedule the remaining wake.
This excludes the entire hidden interval without catchup. Callbacks capture
attempt and clockGeneration; cancelled callbacks after hide/show/rebind/retry
are rejected. Suspend overlay exposure while hidden even if diagnostic marker
state is pending. A renderer-ready notification received hidden needs a fresh
visible usability check, not resurrection of pre-hide proof.

Explicit manual/offscreen `inspection:true` suspends follow-marker recovery
and warning while active, without forgiving an existing outage. Returning to
follow requires new verification and resumes the remaining budget. Inspection
does not suspend cold renderer initialization; quality warnings alone never
start an outage. Merely losing a follow rider offscreen is **not** intentional
inspection. Fatal failure still latches while hidden or inspecting.

Validation for this isolated contract: `node --test
tests/terrain-presentation-state.mjs`, syntax checks of the two new modules,
and `git diff --check`. Browser scheduling can delay a wake until the next
available callback; no budget is enlarged to compensate. Composition receipts
must be conservatively withheld if the integration cannot establish exposure.

Corrected candidate validation: focused policy tests **20/20**, existing
`node --test tests/route-flyover.mjs` **55/55**, both new-module
`node --check` commands and `git diff --check` passed. The first focused run
rejected an invalid test receipt (`draw:0`) in the cold hidden-state fixture;
the fixture now uses a well-formed, unproven receipt and verifies rejection.
Independent review then found delayed **verification** (rather than just
delayed presentation) could cross visibility/inspection transitions. Four new
regressions reproduced that failure before the fix: measurements captured
before or during either suspension were accepted after resume. The
exposure-generation correction rejects those measurements and their receipts,
preserves the remaining budget, and permits fresh same-draw verification and
presented recovery. Combined command
`node --test tests/terrain-presentation-state.mjs tests/route-flyover.mjs`
passes **75/75**. No production integration or native-browser result is
claimed; fresh independent review is pending.

## Visible riding telemetry — kotr27-dwy, 2026-12-01

### Review correction — current candidate

Independent review found a task-caused narrow-screen regression at **375×881**:
immediately above 55rem, wrapped telemetry made the HUD start at y=379.56 and
cover the native rider at y=430–450 (`journey-time-in` intercepted its center).
The added regression reproduces that exact failure against the prior candidate.
The existing compact layout now also applies at **widths ≤600px regardless of
height**, retaining its stacked map/HUD regions instead of guessing another
height cutoff. Wider screens keep the existing 55rem rule. This pass changes
only CSS, focused test cases and this evidence; no renderer/model changes.

```sh
# Expected FAIL at 375×881 against the superseded candidate.
KOTR_INTEGRATION_BUILD=/tmp/kotr27-dwy-final-20261201 RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-dwy-phone-negative-20261201 node --test --test-name-pattern='built short-screen phone terrain' tests/rider-home.mjs
node tools/build-release.mjs /tmp/kotr27-dwy-phone-fix-20261201
# PASS 3/3: primary actions, native marker/scroll isolation, journey HUD.
KOTR_INTEGRATION_BUILD=/tmp/kotr27-dwy-phone-fix-20261201 RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-dwy-phone-fix-evidence-20261201 node --test --test-name-pattern='built short-screen phone terrain|built short-screen primary|built journey HUD' tests/rider-home.mjs
node --check tests/rider-home.mjs
git diff --check
node tools/build-release.mjs /tmp/kotr27-dwy-phone-repeat-20261201
```

Native proof/occlusion assertions are unchanged. Added 375×881, 320×881,
375×1100 and both sides of the width boundary (600×900, 601×900) all pass,
alongside the previous desktop/phone/200% cases. Primary actions also pass
at 375×881. Screenshot: `hjz-phone-terrain-375-881-100.png` in the evidence
directory above. Node sorted-file/byte comparison again passed **77/77**;
repeat directory removed. Retained candidate: `/tmp/kotr27-dwy-phone-fix-20261201`,
tree SHA-256 `f13b280f145c5bfabb9e57686ca4a71368c05fcfdf89666955856c367ddadf33`
using the same hash convention below.

Known blocker corrected; fresh independent review pending. Owned isolated
browsers/servers stopped. Native Safari/fullscreen remain unverified.
No bead mutation, commit or release; nonprogress allowance remains **0/2 used**.

### Initial candidate — superseded by the review correction above

The existing `.telemetry` node now lives in `#journey-scroll` above pinned Play;
its original IDs and model/replay renderers are unchanged. Speed, Watts,
Gradient and Cadence are secondary to the six journey values. Adjustment
buttons and `#cockpit` dataset ownership remain in Options. “Processed slope”
replaces the static “slope estimate” label so private replay has no misleading
model label; recorded/missing sensor values still use the existing exact-sample
rules. Root/prototype markup stays paired. No model, renderer or privacy changes.

The existing split/stacked layout now applies through **55rem**. Measurement
caught a failed 52rem attempt: at 1280×833 the ~386px HUD began at y=414.31,
covering the native marker centered at y=416. The final layout passes at
1280×705/760/800/833/**881**/900, including immediately above the new breakpoint.
At 1280×600 and 1024×600 all four readings are visible without Options/scrolling;
844×390, 375×812, 320×568 and 200% phone text retain directly hit-testable
Play/Options/Back, control-owned scrolling and exposed native markers.
Play reserves Pause's width to avoid an observed 44px bar jump at 320px.
Two old background-gap assertions now measure the actual bounded map region.

```sh
# Before production edits: expected FAIL 1/1; all four IDs were outside HUD,
# invisible with Options closed. No baseline mutation or weaker assertion.
node --test --test-name-pattern='built visible telemetry:' tests/rider-home.mjs

node tools/build-release.mjs /tmp/kotr27-dwy-final-20261201
# PASS 5/5: shared snapshot values, seek/play/effort/gears/route/input changes,
# exact/missing recording signals, responsive controls/native map, journey/cockpit.
KOTR_INTEGRATION_BUILD=/tmp/kotr27-dwy-final-20261201 RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-dwy-final-evidence-20261201 node --test --test-name-pattern='built visible telemetry:|built short-screen primary|built short-screen phone|built journey HUD|built cockpit:' tests/rider-home.mjs
# PASS 3/3: recorded samples/gaps, FIT/missing sensors, controls and privacy.
KOTR_INTEGRATION_BUILD=/tmp/kotr27-dwy-final-20261201 RIDE_RELIVE_EVIDENCE_DIR=/tmp/kotr27-dwy-final-relive-20261201 node --test --test-name-pattern='built Relive (1440:|375:|library:)' tests/ride-relive-browser.mjs
node --test tests/release.mjs # PASS 5/5
node --check prototypes/rider-first/app.mjs
node --check tests/rider-home.mjs
node --check tests/ride-relive-browser.mjs
git diff --check
node tools/build-release.mjs /tmp/kotr27-dwy-repeat-20261201
```

Independent rebuild: Node assertions compared sorted file lists and every byte,
**77/77 identical**; comparison directory removed, final candidate retained.
Tree SHA-256 (`path + NUL + bytes + NUL`, sorted relative file paths):
`0d8ab74f5c99d798f4cb00c3482b7bc5d85f879c182399cd06d7f5e1f41e4fb8`.
Evidence directories above contain `dwy-visible-telemetry.png`, `hjz-controls-*`,
`hjz-phone-terrain-*`, `nvn11-*` and `relive-*` screenshots.

Intermediate checks exposed the corrected overlap/bar jump and outdated
gap expectations. One test-only loading predicate was reordered to avoid
reading a snapshot before analysis existed. One isolated Chrome
`Runtime.evaluate` timeout passed on its single retry; the final complete
focused run also passed. No unresolved validation failures or discovered beads.
Owned browsers/servers stopped; unrelated edits/index preserved. Native Safari
and native fullscreen remain unverified, with no permission/settings retries.
Independent fresh review and parent Chrome MCP check remain pending.
No claim, commit, close or push; nonprogress recovery allowance **0/2 used**.

## Hidden playing-ride handoff — kotr27-5uv, 2026-12-01

The app's visibility listener pauses and flushes the authoritative model while
`document.hidden` is already true. The old adapter returned before retaining
that snapshot; showing the page replayed its last painted distance. The owner's
**exact** distance equality then correctly rejected the stale surface handoff,
disposing healthy terrain with:
`Terrain unavailable · A current visible route fallback could not be established. · 2D route preview`.
No network/render fault was needed. This establishes a causal lifecycle defect,
not the precise cause of the user's unobserved latest-Safari session. Reported
duplicate extension scripts, unlocated SyntaxError and ResizeObserver warnings
are not attributed as causes.

The adapter now defers the latest valid bound snapshot and any pending explicit
force until it can paint. It retains the last painted state separately for
relocation/mode resets, keeps the latest refinement options, and flushes sparse
presentation at the deferred target without hidden-time interpolation. Internal
refreshes cannot replace deferred owner state with stale paint. Clear/rebind and
disposal discard it. Hidden updates do no camera/source/repaint work; manual
inspection is not implicitly returned to Follow. No app/clock change, renderer
restart, tolerance, budget extension, proof relaxation or telemetry row. An
already failed session still requires explicit Options → Use 2D only checked,
then unchecked.

Fresh isolated Chrome negative control served the **9e713ff adapter body** under
the candidate import graph. Default Grappa, seek 28%, 60× Play then controlled
hide paused at **17757.010405870962 m**, versus last paint
**17757.00751821054 m**. The old adapter failed with the exact message above and
one removal. The fixed run retained the same canvas, zero removals, exact
distance/identity and **4910.839084194888 s** paused clock; fresh current native
imagery/elevation/depth/road proof measured **0.40979555088304404 CSS px** ink
distance. Play advanced to **17816.1785679232 m / 4951.819084195782 s**.
Paused manual hide/show retained camera/clock; explicit Return restored Follow.

The new playing case uses **controlled `document.hidden` plus
`visibilitychange`**, not native tab hiding or Safari certification. It asserts
no hidden adapter poses/proofs/camera/repaint/source-add work and no clock
advance. Unit tests additionally check no source updates, repeated hidden
snapshots, wrong identity/missing position, sparse owners, hidden readiness,
manual/force/options, route rebinding and abort. Existing slow-worker recovery
cases separately exercised **actual isolated Chrome tab activation/hiding** at
1440 and 375 widths; these begin paused and include test-only worker holds.
Already-issued SDK work is not claimed to be globally cancelled while hidden.

```sh
node tools/build-release.mjs /tmp/kotr27-5uv-candidate-20261201
# PASS 50/50.
node --test tests/route-flyover.mjs
# Expected FAIL 1/1, exact stale-handoff terminal message.
KOTR_INTEGRATION_BUILD=/tmp/kotr27-5uv-candidate-20261201 RIDE_CAMERA_BASELINE=9e713ff3fef22b0c193bd709cc978f04a94a092c RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-5uv-negative-20261201 node --test --test-name-pattern='built playing controlled visibility' tests/rider-home.mjs
# PASS 1/1 focused causal regression.
KOTR_INTEGRATION_BUILD=/tmp/kotr27-5uv-candidate-20261201 RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-5uv-handoff-20261201 node --test --test-name-pattern='built playing controlled visibility' tests/rider-home.mjs
# PASS 11/11: handoff, three inspection cases, five finite recovery cases,
# moving camera inputs and ten actual window resize/Escape transitions.
KOTR_INTEGRATION_BUILD=/tmp/kotr27-5uv-candidate-20261201 RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-5uv-focused-20261201 node --test --test-name-pattern='built playing controlled visibility|built non-follow zoom|built ink recovery|built short-screen Chrome window resize|built moving camera:' tests/rider-home.mjs
node --check js/route-terrain-view.mjs
node --check tests/route-flyover.mjs
node --check tests/rider-home.mjs
git diff --check
```

Evidence: `5uv-handoff.json` and `5uv-returned.png` in each browser directory
above; combined directory also contains `inspection-*`, `ink-*` and
`hjz-resize.json`/screenshots. Retained deterministic candidate for parent MCP:
`/tmp/kotr27-5uv-candidate-20261201`, 77 files, tree SHA-256
`9bf552e39a076da89bd09401eb1eb09b8ef10e22c06d4835f6acc9d1a957bf7b`
(sorted relative paths, each `path + NUL + bytes + NUL`).
Rebuilt with `node tools/build-release.mjs /tmp/kotr27-5uv-repeat-20261201`;
Node file-list/byte comparisons passed for all 77 files, then that comparison
directory was removed (the candidate remains).

Owned test browsers/servers stopped; no shared MCP pages touched. Native Safari
and native fullscreen remain unverified; no denied automation retried or
settings changed. No discovered beads or acceptance blockers from these checks;
independent review and parent replay remain pending. No claim/commit/close/push.
This bead's nonprogress allowance remains **0/2 used**; qri 2/2 and hjz 1/2
are unchanged.

## Short screens and resize/focus — kotr27-hjz, 2026-12-01

The confirmed defect was layout, not a demonstrated provider outage. At
1280×600 the old `40rem` rule inserted a **600px-high map before the HUD**:
player scrollHeight 1198, Play y=1108.86–1156.86. Parent live MCP additionally
observed Escape collapse Profile and focus its toggle, scrolling the player
to 510 while the same canvas still had current Follow ink after 14 seconds.

The compact layout now gives the map its own region, a control-owned navigation
scroller and a bounded HUD scroller beside it (stacked on phones). The primary
bar stays outside HUD overflow; the outer player cannot scroll on focus.
All six values remain, without smaller fonts. The cutoff is 44rem: at 683px the
old background layout also covered the centered marker. Taller ordinary layouts
remain unchanged. Sheets end above the measured primary bar, including wrapped
200% text. Section/SVG padding uses actual map-relative, **clipped** occluders.

A separate actual resize failure was reproduced: after a paused window resize
and duplicate ResizeObserver notification, SDK `resize()` could do nothing,
then our invalidation left otherwise good proof `current:false` indefinitely.
Invalidate **before** resizing and explicitly request a fresh draw. No camera
tick, timeout extension, renderer replacement or relaxed imagery/DEM/depth/ink
criterion. The deterministic duplicate-resize test verifies this ordering.

Validation (fresh fixture builds, isolated Chrome; no shared tabs touched):

```sh
# Expected FAIL: restored d12455c CSS/player markup/app/adapter.
RIDE_LAYOUT_BASELINE=d12455c RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-hjz-old-final \
  node --test --test-name-pattern='built short-screen primary' tests/rider-home.mjs
# PASS primary pointer + Space/Tab controls at 1280x600, 1024x600, 844x390,
# 375x812, 320x568; both phone sizes also at 200% root text.
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-hjz-final-controls \
  node --test --test-name-pattern='built short-screen primary' tests/rider-home.mjs
# PASS 10: primary controls, phone terrain, ten window transitions, existing
# short windows, Details keyboard (three subcases), camera-notice stability,
# HUD API values, mechanics, profile and playback. The HUD test now also
# requires current terrain after text enlargement.
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-hjz-acceptance \
  node --test --test-name-pattern='built short-screen|built everyday short windows|built Details keyboard entry|built camera layout|built journey HUD' tests/rider-home.mjs
# PASS 8: all existing Overview/Section zoom + worker/hidden/permanent recovery.
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-hjz-recovery \
  node --test --test-name-pattern='built non-follow zoom|built ink recovery' tests/rider-home.mjs
node --test tests/route-flyover.mjs  # PASS 47, including duplicate resize
node --test tests/release.mjs       # PASS 5; 74 offline resources, seven routes unchanged
node --check prototypes/rider-first/app.mjs
node --check js/route-terrain-view.mjs
node --check tests/rider-home.mjs
git diff --check                   # PASS
node tools/build-release.mjs /tmp/kotr27-hjz-candidate-20261201
```

`/tmp/kotr27-hjz-acceptance/hjz-resize.json` and `hjz-native-*.png` retain ten
**headless Chrome Browser.setWindowBounds** transitions, without device-metrics
override or synthetic resize events: 1280×600 → 1280×720 → 1024×600 →
844×390 → 1280×683, paused and playing, 13s dwell each. Actual inner sizes are
asserted. All retained the same renderer (one creation, zero removals), current
Follow proof with ≤1.5px stroke distance, exposed marker/attribution, unchanged
paused route/time, advancing playback, manual pan/Return and ordinary Escape
without outer scroll. Phone terrain screenshots in that directory separately
use CDP metrics; HUD/Details/Options wheel input cannot mutate paused camera or
clock at 375×812 and 320×568, both normal and 200% text.

Intermediate failures were retained, not counted as passes:
`/tmp/kotr27-hjz-window-v2` captured the stale paused proof before repaint;
`/tmp/kotr27-hjz-hud-proof` captured a candidate enlarged-phone fallback failure.
An earlier combined run's Back/Enter CDP assertion lacked a char event; the
final suite tests trusted Space activation instead (no production key change).
An instrumented, decision-preserving investigation found a 192px occlusion
computed from **scrolled-out navigation** above a 146px map. Intersecting with
the navigation's real scroll clip fixed this; the strengthened HUD and phone
terrain checks pass. This was one bounded nonprogress recovery investigation
(hjz 1/2 consumed); qri's historical 2/2 remains unchanged.

**Fullscreen limitation:** parent live MCP attempted native/API fullscreen once
with a real click: `TypeError: not granted`, no fullscreen element or events.
No retry or permission/settings bypass. This child’s isolated headed launch
also produced no page target within the existing 60s bootstrap budget and was
cleaned up, not retried. Native OS/fullscreen remains **unverified**, not a pass.
Parent's requested 1280×800 was actually OS-capped to **1280×683**. Neither
headless window resizing nor CDP metrics are claimed as OS fullscreen.

Retained candidate: `/tmp/kotr27-hjz-candidate-20261201`, 77 files,
tree SHA-256 `3974be8f8d4fe47d93516b056198d150c9342988c6213231e85f0533643e9519`
(sorted relative paths, each `path + NUL + bytes + NUL`). Task-owned test servers
and Chrome processes are stopped. No commit/closure; independent review and
parent live candidate qualification remain required.

## Natural inspection-zoom correction — kotr27-qri, 2026-12-01 evening

The earlier timeout repair below was published as `b80895c` and is a **partial
historical repair**, not resolution of every reported failure. Parent Chrome
DevTools reproduced the exact terminal message naturally: default Grappa →
Fly → Options → Camera Whole route → Close → focus canvas → native `+`.
No playback, seek, network fault or worker delay is required. The rider leaves
the frustum, but the adapter incorrectly requests Follow rider-ink proof and
destroys a healthy renderer. The original user's precise session is still
unknown; this is a concrete independently reproduced failure path.

The narrow adapter change routes deliberate Overview/Section zoom into the
existing manual inspection contract (native keyboard/wheel/pinch and distance
buttons), with truthful manual status and explicit Return. Follow zoom retains
its strict current-rider proof. No timeout, frame-evidence, geometry, provider,
budget or app/clock changes in this pass.

Isolated Chrome CDP built-root tests reproduced the error on **all three**
`b80895c` negative controls: desktop 1280×683/DPR1 Overview, mobile-emulated
375×812/DPR2 Overview, and phone Main climb Section. One native `+` per case
put the rider demonstrably offscreen. The candidate retains visible native
terrain on the same map/sources beyond **13 seconds**, then Return proves
aligned Follow ink at **0.707/0.354/0.354 CSS px** with identical paused
position, identity, clock and HUD. A subsequent native Follow `+` actually
zooms and remains Follow. No provider-data injection in these three cases.

Commands/results (retained artifact used for both browser runs):

```sh
node tools/build-release.mjs /tmp/kotr27-qri-inspection-candidate-20261201
# PASS 46/46, including inspection input matrix and strict finite failure after Return.
node --test tests/route-flyover.mjs
# Expected FAIL 3/3, each with the exact terminal route-ink message.
KOTR_INTEGRATION_BUILD=/tmp/kotr27-qri-inspection-candidate-20261201 RIDE_CAMERA_BASELINE=b80895c2dd84e298d0b77911757770c536015a10 RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-qri-inspection-negative-20261201 node --test --test-name-pattern='built non-follow zoom' tests/rider-home.mjs
# PASS 13/13: new natural cases, earlier nine terrain cases, moving Follow controls.
KOTR_INTEGRATION_BUILD=/tmp/kotr27-qri-inspection-candidate-20261201 RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-qri-inspection-final-20261201 node --test --test-name-pattern='built non-follow zoom|built ink recovery|built rendered bob:|built bob fallback 375:|built four viewpoints|built moving camera:' tests/rider-home.mjs
```

`node --check` on the three changed `.mjs` files and `git diff --check` pass.
JSON/screenshots: `inspection-*.json/png` in the negative/final directories
above; desktop inspection and phone returned screenshots inspected. Initial
fixture setup caught a wrong CDP modifier (Control instead of Shift) and a tiny
section that never left the frustum; neither was counted as failure reproduction.
The retained 77-file candidate tree SHA-256 (sorted path/file-digest pairs) is
`684033d55cc5eef21778b2fb0d948e55f3dee75523c7462525c79320639a9a7f`.
No server left running, no parent MCP pages touched. Awaiting independent
review and parent MCP candidate verification; no commit/push/close or Beads
writes. Nonprogress allowance remains **2/2 consumed**, not reset.

## Post-release ink recovery — kotr27-qri, 2026-12-01

Bounded fix against `438e927a015750b8d823ec5608209ac9d85aabed`; awaiting
independent review, not committed/deployed. **The user's browser, route, view
and actions remain unknown.** This reproduces the failure class, not their
exact session. Historical qualification and failures below remain unchanged.

The old 2.5s terminal timer charged wall time while route work/camera recovery
was unfinished, and while visibility handling explicitly stopped proof/RAF.
An initial real Chrome seek→background-tab run on narrow Grappa produced the
reported terminal message on return (`/tmp/kotr27-qri-before-20261201/`);
desktop timing did not reliably catch the pending handoff. Deterministic
built-root regressions therefore explicitly cold-clear **only the test's route
source cache** and delay actual tile-worker dispatch 3.5s. No fabricated proof,
ink pixels, DEM, geometry or production cache-policy change. Merely delaying
completion notifications was insufficient: cached parent tiles still drew
valid ink. Those early fixture passes were **not** long-recovery evidence.

The adapter now allows unfinished route-source/camera work within the existing
12s active load budget, retaining 2.5s for a settled ink failure. That hard cap
cannot be reset by repeated missing-ink draws, loading or camera changes.
Hidden documents suspend the remaining ink budget (no ink/proof timer loop);
return re-arms the unspent budget and requests fresh proof, even paused.
Cancellation/generation fences, provider/context failures and request budgets
remain intact. The genuine ≤1.5 CSS-pixel current-ink gate is unchanged.

Isolated Chrome 158, actual built `/kotr27/`, Grappa Birds-eye seek 740/1000
(46,736.766m), DPR 2, no physical-phone claim:

| Viewport | Worker-gap native return | Background-gap native return | Maximum returned native ink gap |
|---|---:|---:|---:|
| 1440×900 | 3522ms | 4315ms | 0.354 CSS px |
| 375×812 | 3522ms | 4305ms | 0.354 CSS px |

Both recover on the **same map and imagery/DEM sources**, same current identity,
paused distance, clock and HUD. All sampled current SVG/native surfaces pass;
maximum SVG gaps 0.525/0.499px. A never-completing real route load disposes once
at the 12s cap, explicitly reports failure, and leaves moving current 2D
playback usable. Unit cases also cover hidden abort/auth/context loss, stale
callbacks/bindings, unspent deadlines and >2.5s bounded pitch recovery.

Exact validation:

```sh
# Release adapter negative control: 4/4 recovery cases FAIL with reported message.
RIDE_CAMERA_BASELINE=438e927a015750b8d823ec5608209ac9d85aabed RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-qri-negative-20261201 node --test --test-name-pattern='built ink recovery' tests/rider-home.mjs
# Final browser run: 9/9 PASS (five new recovery/failure cases plus existing journeys).
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-qri-final-20261201 node --test --test-name-pattern='built ink recovery|built rendered bob:|built bob fallback 375:|built four viewpoints' tests/rider-home.mjs
# Core/clock/release run: 82/82 PASS; subsequent added hidden-cancellation case below.
node --test tests/route-flyover.mjs tests/route-playback.mjs tests/route-state.mjs tests/rider-controls.mjs tests/ride-clock.mjs tests/release.mjs
# Final flyover suite including hidden cancellation: 44/44 PASS.
node --test tests/route-flyover.mjs
# Syntax and whitespace: all PASS; no separate configured lint command used.
node --check js/route-terrain-view.mjs
node --check tests/rider-home.mjs
node --check tests/route-flyover.mjs
git --no-pager diff --check
```

Negative control ran before adding the permanent-failure case; that case is
not expected to fail on the old adapter. Final JSON/screenshots are in
`/tmp/kotr27-qri-final-20261201/ink-*`; returned desktop/phone screenshots were
inspected. Existing rendered journey: 7,430 native + 52 SVG samples, zero
presented-surface failures; 16 failed raw native draws retained, not relabeled
as passes. Phone journey: 297 samples, seven SVG, zero presentation failures.
Readback/SVG rasterization and automated browser evidence are not scanout or
exact-user-session proof. Diagnostic nonprogress allowance conservatively
**2/2 used** (tab scheduling, then controlled worker/cache gap); the latter
restored measurable before-fail/after-pass progress. No further nonprogress
recovery allowance assumed.

## Integrated release qualification — kotr27-nvn.7, 2026-12-01

**Implementation qualification complete; awaiting fresh independent review.
Not a root acceptance, commit or deployment.** This section qualifies the
accepted application at `73fbd1fb2fc2cb0b36a3a8f79d663aa556c9af53` on `goal/nvn`,
not the parked-HUD artifacts below. Those historical failures and measurements
remain unchanged. The live child was verified `in_progress`, assigned to
Eric Bowman; the root's integration criteria were read separately.

Only existing qualification tests and documentation changed in this child.
No application, elevation, provider, cache-policy, credentials, Beads, index,
branch or release changes. Unrelated checkout edits were preserved.
Nonprogress recovery allowance: **0/2 consumed**; the earlier .9/.11 **2/2**
history is not reset. Specific test-contract/observer corrections below made
measurable progress; no timeouts were retried unchanged or extended.

### Exact artifact and environment

Built with `node tools/build-release.mjs /tmp/kotr27-nvn7-20261201-public`
from the current allowlisted public graph into a previously absent destination.
All application inputs were clean and remained unchanged. Browser tests served
the actual `/kotr27/` root. Offline update/withdrawal suites additionally build
their explicit rehearsal revisions; those are not release candidates.

| Identity | Value |
|---|---|
| Offline manifest release | `4043648338c1d27d439b7d22e6d09caf3f85b88b2e1746a4d8d9cfee6e8b8b09` |
| `offline-release.json` SHA-256 | `8ac7fa50f4faaae2749992af161bc37277accf90b6bfec3a8de9d47cf0ca2298` |
| Entire artifact tree digest, 77 files | `b091271ab757e9d1df4cec8da3a3b9b39a3fbdf461bf4a6e7f1acfb931da7481` |
| Matrix runtime graph digest | `dd551def4f0be23cb287d7d960bf2c431567dfe63dba6c1a9e7ae3dbf31e7abf` |
| Runtime | Node `v26.10.0`; isolated Chrome `158.0.8127.88`; Mapbox GL JS `2.15` |
| Downloaded SDK JS SHA-256 | `302ee91531bc123693caa52eb74f71a2fb9ff61311f54d59ec3c04325dc5b2f7` |
| Downloaded SDK CSS SHA-256 | `cf2d07b0a7181ad1d80439432c6aee2fc500331962cc27cafa4a67e8d00e7fef` |

Tree digests here mean SHA-256 of UTF-8 compact JSON containing the sorted
`[relative POSIX path, SHA256(file bytes)]` pairs for **every** file, including
`.nojekyll`. The existing matrix graph digest instead follows its fixture's
extension-filtered inventory; these are different named digests, not a mismatch.
The manifest pins all seven revisions and all 15 route-pack files. Release
tests verified their exact bytes and the transitive import allowlist.
A final build with
`node tools/build-release.mjs /tmp/kotr27-nvn7-20261201-public-verify`
was compared file-by-file and is identical across all 77 files.
Disk checks found 39 GiB initially and 37 GiB before subsequent traces; no
unrelated temporary files, profiles or user browser tabs were deleted/touched.
The final disk check was 29 GiB available.

### Seven public identities and clocks

Fresh built root, unavailable UX, sections, progress and cockpit cases exercised
all identities. These are current UI labels, not the older source-day names.
Processed model distance is distinguished from the rounded source display.

| Public ID | UI route | Processed metres | Current outcome |
|---|---|---:|---|
| `rwgps-57874121` | D0 Warm-up | 19679.205892 | Modeled, seek/play available |
| `rwgps-57873183` | D1 Vicentine Hills Standard | 66899.895314 | Modeled |
| `rwgps-57874024` | D1 Vicentine Hills Long | 86647.403710 | Modeled |
| `rwgps-57873112` | D2 Asolo Standard | 57495.555887 | Modeled; live B journey |
| `rwgps-57873019` | D2 Monte Grappa Long | 63157.792376 | Modeled; bends/climb/live return A |
| `rwgps-57874050` | D3 Brentha Valley Standard | 53419.783864 | Model unavailable; geometry/profile/seek remain usable |
| `rwgps-57874076` | D3 Brentha Valley Long | 85221.360973 | Modeled |

Brentha Standard retains the real **+68.392938%**, 25.50–25.75 km window,
outside the unchanged ±50% solver domain. Readable elevation-data copy,
technical detail, native disabled Play and computed non-wait cursor passed;
terrain status stays separate. Supported-route and invalid-rider correction
recover without substituting a route or fabricating motion. Source-grade
provenance and its decision points remain in [route-time](route-time.md);
no source correction was made.

Six whole-route values reconcile distance/ascent/time totals and the shared
route model. Reverse/finish seeks, preview/cancel/commit, rates and replay
retain their respective clocks. Steady Explore is default; Experiment opens
explicitly and uses a trial clock, unknown whole-route time with live choices,
working effort/gear/coast and pinned comparisons. Recorded replay uses source
seconds/gaps, never modeled time. Quiet Current climb opens context without
seeking or replacing whole-route progress. Rider view is absent; Birds-eye is
the stable default; Chase, Side and Cinematic remain available.

### Actual interaction and presented pixels

This was **automated CDP interaction with inspection of actual browser
screenshots and timestamped motion frames**, not a human physical-device
trial. Trusted pointer, keyboard, touch/pinch, wheel and drag input operated
the built app. Some route/seek/rate helpers dispatch DOM input/change events;
these are not mislabeled trusted gestures. Tests played Grappa bends/climbs,
changed four views and rates, scrubbed both directions, switched routes,
opened/closed Details and Experiment, panned/returned, resized, and used
200% root text. The trusted scrub tests include capture cancellation, hidden
tabs, route replacement and Back/reentry fences.

Final expanded native-provider journey:
`/tmp/kotr27-nvn7-20261201-integration-corrected/bob-pixels.json`.
Grappa Side seek 740/1000 = **46736.766358 m**; playback at 1×/60×,
four-view switchback seeks 210/214/230 and 16× motion, then
Grappa → Asolo → Grappa with the **same map and satellite/DEM/cover objects**.
Live paused HUD boundaries were Asolo **11642.823511 m** and returned Grappa
**13552.753178 m**, with six formatted values and profile position checked
against the current identity/API. No equality-only substitute for ink testing.

| Final labeled evidence | Samples | Maximum ink distance |
|---|---:|---:|
| Raw native draws | 2652 | **11 failed native ink draws retained**, not passes |
| Actually exposed native surface | 7865 | 0.707107 CSS px |
| Actually exposed current SVG | 36 | 0.564231 CSS px |
| Explicit unbound route loading | 5 | No stale terrain |

Zero sampled presented-surface visibility/alignment/current-distance failures.
The 1.5 CSS px requirement is unchanged. The observer reads real WebGL route
pixels and rasterizes the bound SVG path/CTM/stroke separately from its marker,
also checking composed marker hit-testing. No live dot is hidden for a pass.
Native failures are covered only by the authorized visible SVG handoff;
loading has no previous-route geometry. Safe Side pitch restored to 55°
without moving the paused **55706.133738 m** position. These callbacks are
not every physical display scanout.
A read-only audit of the retained JSON against the exact manifest geometry
hashes also passed: all 2652 labeled native draws and all 36 SVG samples
(34 Grappa, two Asolo) have the current route's geometry identity.

The separate fresh 375×812 fallback trace has **302 samples / seven SVG
samples**, maximum SVG distance **0.498393 px**, one raw failed native draw,
zero presented failures. The transactional scrub traces additionally exercised
native/SVG preview handoff. All current-route proof, clearance, native detail,
generation fences and finite handoff deadlines remain required.

Inspected actual evidence (directory names indexed below):

- `home`: desktop/375 HUD playing and moving-later images, 320px first-party
  playback, desktop/375 200% text and options, phone fallback motion frame 0,
  desktop `bob-motion-000` and `-010`, Side 60× and safe restoration.
  The marker stays on the visible route above the ordinary HUD. The fallback
  is labeled 2D; subsequent imagery refinement is visible, not claimed settled.
- `integration-corrected`: `bob-live-B-playing.png` and
  `bob-live-return-A-playing.png` show actual changing route names, distance,
  climb context and aligned marker. The recorded sequence and render traces
  show continuous motion without observed shaking in these sampled journeys;
  this is not a universal camera-comfort guarantee.
- At 375px normal text the six values, compact profile and playback remain
  readable together. At 200% text and 1280×560 the accepted layout **scrolls**:
  no claim that map/header/profile/controls all fit simultaneously. Inspected
  `compact-375-text200-controls.png` and
  `everyday-1280-560-controls-reached.png`; real focus/scroll and optional
  mechanics were reachable. The older 50%-height proxy still fails
  (343.671875 < 406); the accepted 40% check and actual visibility/reachability
  replace that proxy, not the historical result.
- Native DPR 2 resize retained 8,294,400 / 14,745,600 / 5,184,000 canvas,
  drawing-buffer and depth pixels at 1920×1080 / 2560×1440 / 1440×900.
  Returning to DPR 1 restored 1,296,000. No app pixel ceiling/downsampling.

Safari, physical phones, native GUI fullscreen, GPU/process-memory bounds and
all-device usability remain **untested**, not PASS. A Chrome user-agent string
containing “Safari” is not Safari evidence. No settings/driver changes or
fallback browser were used.

### Fixed cache workload and finite resources

Exactly one current `nvn3-v1` cold/warm run per synthetic/provider ×
1440×900/375×812, DPR 1, cap 32. Each has 30 phases, **26 strict native-detail
readiness checkpoints**, all passed. It retains the fixed paused seeks,
four presets, A→B→A, exit/reentry and reload sequence. Actual moving
bends/switchbacks are measured separately above, not silently added to this
comparison. No region sweep, downloader or traffic before opt-in.

Both sources retain native resolutions (256px satellite, 512px DEM);
observed source ceilings **22/14**. Cold means a fresh isolated profile, not
cold provider/CDN/OS caches. Warm repeats the identical workload/profile/origin.
Matrix JSON records exact HEAD/source/build/SDK hashes and browser version;
the obsolete “parked HUD” label was replaced, not retroactively applied to
old artifacts. Subsequent test-only corrections do not change this graph.

Whole cold+warm observed accounting; S = satellite, D = DEM.
Cache = HTTP disk responses for synthetic, page-realm fresh SDK matches for
provider. Neither is inferred from zero Resource Timing sizes.

| Scene/width/source | SDK attempts / unique tiles | CDP requests / completed | Cache | Completed encoded-byte lower bound | Canceled |
|---|---:|---:|---:|---:|---:|
| Synthetic 1440 S | 834 / 230 | 772 / 749 | 528 | 439782 | 23 |
| Synthetic 1440 D | 25 / 11 | 25 / 23 | 12 | 713564 | 2 |
| Synthetic 375 S | 300 / 103 | 298 / 274 | 179 | 188195 | 24 |
| Synthetic 375 D | 16 / 9 | 16 / 15 | 7 | 662083 | 1 |
| Provider 1440 S | 987 / 240 | 249 / 217 | 629 | 3744607 | 32 |
| Provider 1440 D | 26 / 11 | 11 / 11 | 15 | 2060001 | 0 |
| Provider 375 S | 355 / 108 | 108 / 103 | 240 | 1780160 | 5 |
| Provider 375 D | 22 / 9 | 9 / 9 | 13 | 1518839 | 0 |

All final pending counts zero. Canceled requests make total bytes **unknown**
for every row except provider DEM. CDP completed bytes exclude unknown
unfinished transfers and are not TLS/IP billing bytes. Provider phone had one
observed 304; zero disk hits is not zero SDK reuse. Unique CDP tiles were
227/11, 103/9, 234/11 and 104/9 respectively.

Every provider switch-B had zero tile-network requests, 44 desktop / 18 phone
fresh SDK matches and bitmap calls; return-A had **zero attempts, requests and
bitmap calls**. Synthetic B used 44/43 desktop and 18/15 phone disk-served
requests (cold/warm), zero completed bytes; A used none. One map/source set
survives A→B→A, a new lifetime follows explicit exit/reentry, and a new document
owns reload. Full matrices observe map counts **2,1,2,1**, including those
intentional boundaries. Separate lifecycle checks prove stable listeners,
two endpoints/one rider and at most one player plus one adapter RAF.
The deterministic eviction test confirms **27** successfully refetched evicted
tiles from HTTP cache, **zero completed bytes**, and fitting warm-set reuse.

Costs are separate action-window observations, not additive CPU categories:

| Scene/width | Sum strict-ready ms | Bitmap calls / async wall ms | Texture creates | TaskDuration ms | Render-method wall ms | Max checkpoint JS heap MiB |
|---|---:|---:|---:|---:|---:|---:|
| Synthetic 1440 | 27742 | 772 / 4987 | 1418 | 10143 | 6965 | 50.6 |
| Synthetic 375 | 28021 | 289 / 775 | 692 | 8235 | 5290 | 38.0 |
| Provider 1440 | 50762 | 831 / 5568 | 1500 | 16078 | 11553 | 41.9 |
| Provider 375 | 38081 | 363 / 2355 | 781 | 11730 | 7833 | 39.2 |

Compared with the historical cap-32 .5 rows below: provider completed
satellite lower bounds were 3912710/1872035, ready sums 21290/22435 ms,
TaskDuration 2830/2138 ms. **Current readiness/render/task costs are higher**;
there is no overall latency/CPU/download/GPU-memory improvement claim.
The camera/ink recovery and accepted application differ from those old
parked-HUD builds; one observation cannot isolate causality. No old failure
was relabeled, threshold relaxed or workload repeated until faster.
No numerical overall latency threshold was an acceptance criterion.

Current provider maxima, desktop/phone: satellite active **102/39**, cached
**32/32**, texture references **130/69**; DEM active **7/5**, cached **10/8**,
textures **10/8**, buffers **11/9**; cover textures **4/3**; terrain proxy
active tiles/textures **18/10**, cached zero. Maxima are sampled separately,
not simultaneous totals. Cap 32 bounds inactive per-source retention, **not
32 total tiles or total memory**. All source retention counts respected the
finite cap. Texture-call counts are API events, not native allocated bytes;
async bitmap wall is not pure decode CPU. Worker decode, GPU/compositor time,
driver/framebuffer/process memory remain unknown. The documented retain-32
decision stands; no unsupported larger-cache recommendation.
Safety limits remain 16000 unique / 60000 total requests per map lifetime,
initial guard 240, with no reset on compatible public-route switches.

### Privacy, failure and offline integration

Fresh tests prove no provider/storage before Fly; explicit terrain-off,
private import/replay and first-party disconnected packs retain their separate
boundaries. Public → private teardown occurred **before parsing**, with zero
requests after the boundary, zero queued public viewport tiles and no private
provider inputs. Remembering private files remains separately opt-in.
GPX/FIT fixtures, gaps, cancellation/stale imports, denied storage, quota
abort, deletion and stale generation passed. No private originals were read.

Actual WebGL context loss, denied SDK and missing imagery/DEM HTTP responses
remain recoverable or explicitly disposed as appropriate; auth/allocation
and lifetime-budget failures have focused deterministic adapter coverage.
Manual viewport proof does not pretend the rider is framed; Return restores
strict follow clearance/ink proof. Native ridge tests still reject actual
foreground occlusion, including during bounded pitch recovery. Attribution
remains visible in inspected native screenshots; first-party SVG retains
route attribution. Owned browser/server teardown completed.

All 11 offline lifecycle cases passed: socket-level disconnection, selected-day
profile/export/local parser graph, atomic commit, fetch/hash/real quota failure,
worker termination, deletion fencing, eviction, withdrawal and explicit
first-ever-offline/denied-storage states. An added Cache API-unavailable branch
also rejects save without registering a worker or caching any bytes while the
online seven-route planner remains usable. Packs contain first-party resources
only, not terrain/weather/private recordings. The separate persistent-terrain
decision in [offline packs](offline-packs.md) remains a decision, not a download
implementation or a new offline terrain guarantee.

### Commands, results and retained failures

Commands ran from the physical project root. For built-home commands below,
`KOTR_INTEGRATION_BUILD=/tmp/kotr27-nvn7-20261201-public`; evidence prefixes
were `/tmp/kotr27-nvn7-20261201-` plus the indicated suffix.
Node's subtest counts are retained, not inflated into independent journeys.

```sh
node --test --test-concurrency=1 tests/route-time.mjs tests/ride-simulation.mjs tests/route-playback.mjs tests/route-flyover.mjs tests/ride-comparison.mjs tests/recorded-replay.mjs tests/release.mjs
node --test --test-concurrency=1 tests/ride-insights.mjs tests/route-analysis.mjs tests/ride-clock.mjs tests/rider-controls.mjs tests/local-routes.mjs tests/rider-preferences.mjs
# home (23/23, including three keyboard subtests)
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn7-20261201-home node --test --test-name-pattern='built journey HUD:|built rendered bob:|built bob fallback 375:|built Details keyboard entry:|built four viewpoints|built compact cockpit|built unavailable UX:|built route progress:|built sections:|built 375px enlarged Profile|built transactional scrub|built playback continuity:|built root:|built root refuses|built camera layout:' tests/rider-home.mjs
node --test --test-concurrency=1 tests/route-flyover-browser.mjs
node --test --test-name-pattern='native rendered terrain depth|native ridge may' tests/route-flyover-browser.mjs
node --test tests/offline-packs.mjs
# These build their own exact worktree graph: KOTR_INTEGRATION_BUILD unset.
KOTR_CACHE_MEASURE=synthetic KOTR_CACHE_CAP=32 node --test --test-name-pattern='cache journey baseline synthetic' tests/rider-home.mjs
KOTR_CACHE_MEASURE=provider KOTR_CACHE_CAP=32 node --test --test-name-pattern='cache journey baseline provider' tests/rider-home.mjs
# integration, then specifically corrected cases
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn7-20261201-integration node --test --test-name-pattern='built rendered bob:|built public renderer reuse:|bounded tile retention|cache journey accounting|cache journey synthetic DEM|detail settlement observer|built baseline:|built everyday native detail|built D1 Long high-DPI|built everyday short windows|built root live Chrome:' tests/rider-home.mjs
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn7-20261201-integration-corrected node --test --test-name-pattern='built rendered bob:|built everyday short windows|built root live Chrome:' tests/rider-home.mjs
KOTR_INTEGRATION_BUILD=/tmp/kotr27-nvn7-20261201-public RIDE_RELIVE_EVIDENCE_DIR=/tmp/kotr27-nvn7-20261201-relive node --test tests/ride-relive-browser.mjs
node --test --test-name-pattern='packaged native-file|packaged recorded replay:|packaged quota abort|packaged corrupt input' tests/local-routes-browser.mjs
node --test tests/release-lifecycle.mjs
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn7-20261201-tail node --test --test-name-pattern='built cockpit:|built moving camera:|built everyday camera ownership' tests/rider-home.mjs
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn7-20261201-tail-corrected node --test --test-name-pattern='built moving camera:' tests/rider-home.mjs
node --test --test-name-pattern='worker-disabled or cache-unavailable' tests/offline-packs.mjs
node --check tests/rider-home.mjs
node --check tests/offline-packs.mjs
node --check tests/route-flyover-browser.mjs
git diff --check
```

- Core/release **122/122**; additional shared model/parser/preferences **120/120**.
  Release graph: 74 offline resources, seven identities/all 15 pack files
  unchanged; all shipped module transitive invalidations and warm entry checks.
- Built-home first group **23/23**. Native terrain initially **12 PASS,
  2 FAIL, 1 deferred fullscreen**. Fixed-pitch equality was obsolete after
  accepted .9 recovery (actual 44.5411°, expected 45°); exact manual-object
  shape omitted binding generation/view. Corrected tests still enforce
  occlusion rejection, current-proof gates, bounded pitch and unchanged clock;
  focused corrective run **2/2 PASS**. Original failed run is not a pass.
- Offline **11/11** after the authorized obsolete-clock update. The earlier
  parent baseline `elapsed=0` versus `100.826…` was an Experiment assumption.
  The test now independently derives steady arrival **and work** from the
  shared model, checks the disconnected HUD and clock, retains committed time
  during preview and checks new arrival after commit. No offline guarantee
  was waived. Later cache-unavailable extension **1/1 PASS**, both branches.
- Matrices **2/2 synthetic, 2/2 provider**, no repeats/stalls.
- Integration initially **8 PASS / 3 FAIL**: old always-open mechanics and
  one-screen short-layout assumptions; newly added observer tried to serialize
  an SDK source object (`Object reference chain is too long`); remaining old
  50%-phone-height assertion. Corrected only test navigation/contracts and
  observer return serialization. Same mandatory ink threshold, clock,
  identity, primary-control hit tests and native proof remain.
  Corrective run **3/3 PASS**, including the expanded live A→B→A regression.
- Fresh comparison case passed **56.02 s**; no new Runtime.evaluate timeout.
  The historical intermittent 15 s timeout remains unknown-root-cause,
  nonreproduced and explicitly accepted by the user as a disclosed limitation.
  Earlier paired 56.97/57.51 s (2628 matched responses) and independent 68.32 s
  are historical, not these fresh results. No “fixed timeout” claim.
- Private replay **10/10**, selected legacy private import **4/4**,
  release lifecycle **2/2**.
- Tail initially **2 PASS / 1 FAIL**: phone test tried the underlying
  `profile-close` while the new Details sheet covered it. The correction uses
  the real Details Close button first, then Profile Close; trusted
  wheel/keyboard/touch/pinch run **1/1 PASS**, desktop and 375.
  No hidden-control click or application change.
- All three scoped syntax checks and whitespace check passed. A read-only
  cost-summary script initially assumed every checkpoint retained a `route`
  source key; it was corrected to summarize the actual stable source keys.
  This did not repeat measurements or change any evidence.

**No current mandatory failure remains in these runs.** Historical failed
commands are explicitly preserved above; Chrome-only/platform and measurement
limits are not silently promoted to passes. Existing ejs/w0a investigations
were not absorbed. Separate fresh independent review and root acceptance are
still required before the parent's authorized Git/Pages follow-up.

### Retained sanitized evidence index

All artifacts are external, local, and not part of the public distribution.
Screenshots contain public routes/example rider values only. Cache identities
are hashed; provider query strings/tokens and private tracks are not retained
in these evidence JSONs. `bob-pixels.json` includes public route/revision,
distance, view label, browser/viewport, failed native draws and presented
surface samples; its SHA-256 is
`339d68b68763bacb46e841a9d5e01443b0d75e986dee6f1f0b69f47e6fb5653b`.
The original and corrected directories are distinct, never overwritten.

Tree-digest algorithm is defined above. Prefix `/tmp/kotr27-nvn7-20261201-`:

| Suffix | Files | Tree SHA-256 |
|---|---:|---|
| `home` | 133 | `5f54a6765c3b7eafa3d3d100d37ac6ce8fe094ca9dd69b3920b2f9f6f7d550d0` |
| `integration` (includes failed-run evidence) | 28 | `fd1f930739c20d0f327f1d8d74f01db82ff2bdf340c7f1c2496b7fcce7ee6d36` |
| `integration-corrected` | 74 | `fa129e24f4f23034d1abaa8162b3351e430f347e9aa1caeb8ed9f345bb5b6325` |
| `relive` | 10 | `55e47d52372d63562940cf5bc67ce02973ef030f9aaf47b0484528b8d5764254` |
| `tail` (includes failed-run evidence) | 10 | `fcbd090154dbedd09fcf1fde24f5cfe4ba7ddbb608a999253c32a2195cddbd93` |
| `tail-corrected` | 8 | `e59140b59be9cff6eb4265e0747768b36eb232abf363ed48ecc10276155892ac` |

Cache/lifecycle prefix:
`/var/folders/ms/8skj9_fx6zs08v2ydsjcjjhc0000gp/T/`.
Each matrix directory contains `baseline.json`:

| Directory / file | SHA-256 |
|---|---|
| `kotr27-nvn3-synthetic-1440-RJq6Xr/baseline.json` | `9955b9a7cb1382e870e90c4f6c851b92180a9a6cffe41d85f530b29f60103c40` |
| `kotr27-nvn3-synthetic-375-HwugfP/baseline.json` | `ae413de4126334e819417ff0f812b680191a255fa2ae23e5f93b0422c7d3d981` |
| `kotr27-nvn3-provider-1440-5fj0aC/baseline.json` | `2b7d0020319d076df2746f89ce6ebac0207cfcd98e1a7c578298616ba31148ed` |
| `kotr27-nvn3-provider-375-n3X9PE/baseline.json` | `b819d84da699bd88c11d46d240d40df94e2fc8b4e424e7b1aaf2e52ed446aca9` |
| `kotr27-nvn4-lifecycle-urnel4/lifecycle.json` | `c4fe4b097838a9fba673f0c6ccd2a67aef1a14d169e5feaef6dd59c95e505b96` |
| `kotr27-nvn5-retention-IgFK6o/retention.json` | `2bc85f4a9c4fba1f16df2579046f3b3d1f453eb1fac890309a0fb1745d4f20d6` |

The report is reviewable local evidence, not durable public artifact hosting.
Keep these paths available to the independent reviewer. The parent owns any
later retention/publication decision and must verify the accepted artifact
against the release manifest before publishing through [release](release.md).
Final read verification still showed `kotr27-nvn.7` in progress with the same
assignee, HEAD and branch. The index remained empty; unrelated tracked-diff
and passive JSONL fingerprints matched the supplied baseline exactly.

## Resumed marker correction — kotr27-nvn.9, 2026-12-01

Implemented, **awaiting independent review; uncommitted**. The historical
unfinished investigation below describes the earlier checkpoint, not today's
production state. Its evidence is retained unchanged. Exact location of the
user's original screenshot is still unknown.

The user approved bounded visibility-aware pitch recovery, then the parent
authorized the existing visible 2D fallback for asynchronous ink gaps. Neither
approval changes the **1.5 CSS px** acceptance, source coordinates, physics,
owner clock, native imagery/DEM detail or renderer lifetime budget. Historical
nonprogress recovery **2/2 remains consumed**, not reset. No Beads, index,
commit, closure, branch, push, settings or installation writes were performed.
The ENOSPC stop and unsuccessful earlier runs remain historical evidence;
space was subsequently recovered externally, without implementer deletion.

### Causes and correction

1. The settled Grappa displacement was terrain occlusion of the draped road,
   while its DOM marker remained visible. Current DEM skyline sampling across
   a native-cell corridor bounds pitch; current actual road ink supplies
   feedback. Pitch recovery is limited to 16 degrees/s down, 4 degrees/s up,
   with 24 degrees/s² acceleration, a 50 ms integration cap and sustained-safe
   restoration hysteresis. Camera-only RAFs do not advance position. A final
   less-than-two-degree deadband was corrected: a known safe normal ceiling
   restores 53.4 to 55 degrees. Moving recovery never claims current DEM proof.
2. Sliding `setData` route windows invalidated worker tiles on seeks. The main
   source now binds **all original coordinates once per route generation**
   (approved routes: 1,205–8,365 points). Round caps fix endpoint raster
   coverage. This does not change source data, provider detail or cache sizing.
3. First seek/replacement draws can still precede GeoJSON worker readiness.
   The existing first-party SVG now uses the full player polyline too, with
   its real marker fitted between existing overlays. It receives the same
   owner distance before the terrain update, not a delayed private position.
   The synchronous ink gate runs on every native render, before the 200 ms
   quality-proof throttle. An owner that explicitly confirms a current visible
   fallback may expose SVG until actual native ink/marker alignment passes.
   Ordinary imagery/elevation quality warnings alone do not swap surfaces.
4. An owner RAF can move the DOM marker after the SDK RAF. A small pixel sample
   from the last actual draw is retained **only to reject** exposure after
   such a move. It cannot grant current proof or re-expose terrain. This fixes
   the observed 1.581 px composition gap after a previously valid draw.

Recovery is finite: 12 seconds for initial ink, 2.5 seconds after verified ink;
expiry uses existing disposal/unavailable handling with the current SVG, not
an indefinitely hidden renderer. Clear/bind cancels timers and pixel state.
Selected native view/zoom identity is retained. Before new analysis exists,
route selection explicitly clears the old route and presents loading, never
an old marker under a new identity. No style file was edited.

### Actual rendering and measurement

Final desktop evidence:
`/tmp/kotr27-nvn9-20261201-handoff-final/`

Isolated installed Chrome 158, Mapbox GL JS 2.15, actual provider terrain,
1440×900/DPR 1. Trusted pointer interaction covers four views, playback at
1/16/60×, pause, forward/reverse seeks, restoration and Asolo replacement.
Seek/rate changes use input/change events as in the historical regression.

**2,446 labeled native draws retained**, including **three missing-ink worker
draws**; none was omitted or relabeled as successful WebGL. Across native
render callbacks and subsequent RAF callbacks:

| Actual presented surface/state | Samples | Maximum ink distance |
|---|---:|---:|
| Visible native terrain | 7,277 | 0.707107 CSS px |
| Visible current-route SVG | 7 | 0.560307 CSS px |
| Explicit unbound route loading, no stale terrain | 4 | Not a supported route frame |

Zero displayed-surface alignment/visibility/distance failures. All supported
samples use the same profile/HUD distance. Side restores to 55 degrees, zero
angular velocity, without advancing the paused 55,680.731253 m position.
Fallback samples occur at the first 740 seek and replacement, not throughout
ordinary playback. These callback counts are **not a claim to have captured
every physical display scanout**.

Native ink is read from the actual WebGL color buffer under the DOM marker.
For SVG, the test rasterizes the **bound DOM path**, its actual screen CTM,
computed non-scaling stroke, cap and join through Chrome Canvas2D, separately
from the opaque SVG marker. It also checks actual composed marker hit-testing,
distance and route metadata. This is a screen-space raster measurement, not a
lon/lat assertion; it is not misrepresented as a direct read of an SVG backing
buffer. Real screenshots/screencast frames substantiate the visible surfaces.

Visually inspected:
`bob-first-party-loading.png` (real route and marker above HUD),
`bob-motion-000.png` (740 seek, visible SVG and 46.7 km HUD),
`bob-motion-001.png` (preceding native frame),
`bob-motion-002.png` (native ink restored while imagery refines), and
`bob-safe-restoration.png`. The 24 actual PNG screencast frames have timestamps
in `bob-motion.json`; delivery order can differ from timestamp order. No image
generation or live marker hiding was used to produce passing evidence.
An immediate surface-status correction subsequently prevents the SVG label
lingering on native re-exposure; the focused phone run below validates it.

Narrow-phone ink evidence:
`/tmp/kotr27-nvn9-20261201-handoff-phone-ink/`:
375×812/DPR 1, **291 samples, seven visible SVG samples**, maximum SVG ink
distance **0.498393 px**, one raw missing-ink native draw retained, zero
displayed-surface failures; terrain restores. Includes actual PNG motion frames
and initial/restored screenshots. Separate trusted-touch four-view controls
pass in `/tmp/kotr27-nvn9-20261201-handoff-phone/` (2,542 native samples).
Visually inspected phone motion frames `bob-phone-motion-0.png` and `-1.png`
show the actual fallback marker above the HUD at the same 46.7 km position.
Final desktop four-view controls also pass in
`/tmp/kotr27-nvn9-20261201-handoff-desktop/`.

### Validation and preserved failures

Commands actually run (evidence prefixes shown above):

```sh
node --test --test-name-pattern='visibility controller|owned current SVG handoff|ink handoff' tests/route-flyover.mjs
node --test tests/route-flyover.mjs tests/route-playback.mjs tests/ride-simulation.mjs tests/ride-comparison.mjs
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn9-20261201-handoff-final node --test --test-name-pattern='built rendered bob:' tests/rider-home.mjs
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn9-20261201-handoff-phone node --test --test-name-pattern='built four viewpoints 375:' tests/rider-home.mjs
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn9-20261201-handoff-desktop node --test --test-name-pattern='built four viewpoints 1440:' tests/rider-home.mjs
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn9-20261201-handoff-phone-ink node --test --test-name-pattern='built bob fallback 375:' tests/rider-home.mjs
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn9-20261201-handoff-controls node --test --test-name-pattern='built four viewpoints|built public renderer reuse:' tests/rider-home.mjs
```

- Focused deterministic selector: **3/3 PASS**; combined core: **91/91 PASS**.
- Final rendered journey, desktop/phone controls and phone ink case:
  **1/1 PASS each**. Scoped syntax checks and `git diff --check` pass.
- Combined controls run: desktop and renderer-reuse/privacy lifecycle passed;
  phone initially failed because it attempted to focus the temporarily covered
  native canvas. The corrected test waits for actual native proof before
  native keyboard inspection. It accepts a transient SVG sample only with
  actual ink loss and a visible aligned current fallback. No tolerance changed.
  Lifecycle evidence:
  `/var/folders/ms/8skj9_fx6zs08v2ydsjcjjhc0000gp/T/kotr27-nvn4-lifecycle-jMI3Fk`.
- `/tmp/kotr27-nvn9-20261201-handoff-first/`: implementation helper-scope
  error, corrected before subsequent validation.
- `.../kotr27-nvn9-20261201-handoff-scoped/`: remaining late-owner-RAF
  1.581 px failure, corrected by rejection-only displayed-ink sampling.
- `.../kotr27-nvn9-20261201-handoff-order/`: first successful expanded
  journey (7,408 native / seven SVG / five loading callback samples).
- Earlier pitch-only journey remained **2/2,474 failing frames**, and the
  original investigation **133/1,764**; these are not retroactively passes.
- No broad release suite rerun. Parent-supplied landscape-height/offline
  baseline failures and parked HUD comparison work are not fixed or relabeled.

Review the app delta against the explicit parent snapshot
`nvn9-before-fallback-app.mjs` in session
`49ab9ab2-e5fc-48ac-b138-f097400e00ef/files/`, not the complete parked HUD diff.
Owned shared-test changes are the bob observer/regressions and narrowly
dependent four-view handoff checks. Historical/accepted documentation below
is preserved. No discovered beads or model-selection errors.

## Unfinished marker investigation — kotr27-nvn.9, 2026-11-30

**BLOCKED, not implemented or accepted.** Production JS remains byte-for-byte
at `e7b528410b18a22bbf45ee5294eea00835d9be39`. Only the new failing rendered
regression and this evidence record are retained. No commit or Beads write.
The supplied screenshot's exact route/distance is unknown; the following is a
fresh reproduction of the off-stroke failure class, not that exact location.

### Reproduction and findings

Isolated native Chrome, real Mapbox 2.15 WebGL/provider terrain, built `/kotr27/`,
1440×900/DPR 1. Trusted pointer clicks select Side, zoom, Play and Pause;
DOM input/change events exercise seek and playback-rate controls.

- Monte Grappa Long (`rwgps-57873019`), slider **740/1000** =
  **46,736.766358 m**, position **11.74266411364, 45.82297605547**.
  Side, actual zoom **15.183333**, pitch **55°**; select the main climb first
  so the current chapter is highlighted, then Return and four zoom-nearer clicks.
- After a two-second pause/DEM refinement, the visible bob center is **13.73
  CSS px from opaque route ink**. The final journey also fails at **1×**
  (about 10 px); the earlier 60× journey reached **44.97 px**. Distance equality
  alone passes: profile/cockpit and map use exactly the same presented distance.
- Source route and selected-section segments project within **0.092 px** of
  the SDK marker position; actual tiled/query-rendered geometry within
  **0.076 px**. Both retain the same local segment. Thus local simplification
  and a stale route window do not explain the settled failure at this point.
- DEM refinement changes the marker projection, but it does not remove the
  settled gap. A point-DEM versus draped-triangle/morph projection experiment
  likewise did **not** resolve the visible-stroke failure and was removed.
  That hypothesis must not be reported as the established complete cause.
- A diagnostic-only pitch sweep retained route, position, zoom and terrain.
  At **45°, 35°, 20° and 0°**, opaque ink returns beneath the center
  (**0.707 px**, the diagonal pixel-center sampling distance).
  At 55° the route surface is occluded in this perspective while the DOM bob
  remains visible. Existing `aligned` checks only SDK projection; `clear`
  can remain true with a small positive depth gap even when the stroke is absent.
  This establishes a visibility/occlusion component, not a CSS-anchor fix.

### Evidence and regression

New external artifacts; no historical evidence overwritten:

- `/tmp/kotr27-nvn9-20261130-before-motion/`: paused and 60× screenshots and
  frame measurements; `bob-focus-740.png` is the settled failing example.
- `/tmp/kotr27-nvn9-20261130-before-tilegeometry2/`: same failure with original
  adapter and local/tiled geometry diagnostics (diagnostic output was also
  returned to the caller).
- `/tmp/kotr27-nvn9-20261130-before-pitches2/`: controlled pitch screenshots and
  JSON samples. These are **diagnostic camera changes, not an implemented fix
  or after-fix qualification**.
- `/tmp/kotr27-nvn9-20261130-final-blocker/`: first durable regression run,
  1,763 labeled frames, 154 off-stroke/missing-ink frames. Its replacement
  checkpoint initially reused the last old-map sample; the test now requests
  and waits for a new render with the current route identity before capture.
- `/tmp/kotr27-nvn9-20261130-final-blocker2/`: final test version, **1,764**
  labeled frames, **133** off-stroke/missing-ink frames; paused gap **5.52 px**,
  1× gap **4.74 px** in this run. Tile/camera settlement affects the exact gap,
  not the failure against 1.5px. Asolo replacement is now a fresh frame at
  distance zero. Profile/map distance equality passes across measured frames.

`tests/rider-home.mjs` now reads the actual WebGL color buffer under the DOM
bob on render. It measures distance to opaque 5px orange / 7px selected-section
stroke ink, allowing **1.5 CSS px** raster sampling. It does not infer alignment
from geographic equality, select only passing proof frames, or treat absent ink
as success. It records paused, 1×/16×/60× playback, forward/reverse seek,
four-view and Asolo replacement checkpoints with browser/viewport provenance.
This is an intentionally **failing acceptance regression**, not a completed fix.

Actual final commands:

```sh
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn9-20261130-final-blocker2 \
node --test --test-name-pattern='built rendered bob:' tests/rider-home.mjs

node --test tests/route-flyover.mjs tests/route-playback.mjs tests/ride-simulation.mjs tests/ride-comparison.mjs

RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn9-20261130-unaffected \
node --test --test-name-pattern='four viewpoints|unavailable UX|camera layout' tests/rider-home.mjs

node --test tests/release.mjs tests/site-shell.mjs
node --check tests/rider-home.mjs
git --no-pager diff --check -- tests/rider-home.mjs docs/route-flyover.md
```

Results respectively: **1 failed**, **83/83 passed**, **6/6 passed**,
**8/8 passed**, syntax/whitespace passed. Release validation preserves all seven
route identities and all 15 pack files. No configured lint script. Prior UX
and four-view tests passing does not qualify marker alignment. No after-fix
evidence exists. Final physical root/branch/HEAD, empty index, unrelated tracked
diff fingerprint and passive JSONL fingerprint all match the assignment baseline;
bead read-back remains `in_progress`, Eric Bowman, original revision.

### Remaining decision/blocker

The requirement is visible bob center on visible stroke throughout motion.
Projection alone cannot make an occluded route point visible. A bounded,
non-jittering visibility-aware camera treatment needs disposition: the existing
`tests/route-flyover.mjs` test **“actual occlusion retains honest fallback and
never flattens the selected camera”** explicitly preserves the selected pitch
on occlusion. This pass did not silently weaken that prior camera contract,
shift the bob to a neighboring visible route segment, flatten terrain, change
source geometry or add an overhead-loading branch.

Two bounded nonprogress follow-ups were used: current-frame mesh-draw
observation and the isolated pitch/visibility experiment. Neither delivered an
accepted production correction. **Recovery allowance consumed: 2/2.**
Further implementation requires the parent/operator's bounded disposition of
the camera-visibility contract, then fresh full acceptance evidence and review.
No model-selection error or discovered bead.

## Current everyday views — kotr27-nvn.8, 2026-11-30

Exactly four exposed perspectives remain: **Chase, Birds-eye, Side and
Cinematic**. New routes default to Birds-eye (`aerial`, zoom preference 12.6).
The retired `rider` value, including any unsupported value passed to
`createRideCamera().setView`, explicitly selects Birds-eye instead of retaining
the preceding perspective. Direct preset geometry uses the same fallback.
Changing the view does not change the ride clock, physics or rider inputs.
Manual inspection and Return retain the selected supported perspective and zoom.

The near-ground orbit, clearance/yaw damping, elevated-loading branch and
lift/traverse/dive transition have been removed. All four views retain the
position marker and optional comparison/simulation. This is **not** the marker
alignment correction: the known visible offset remains assigned to nvn.9.

Native source detail is unchanged: provider TileJSON supplies satellite maxzoom,
DEM remains maxzoom 14 / tile size 512, and the Mapbox 2.15 drape proxy still
initializes at maxzoom 24 before the input limit returns to 16. That constructor
quirk serves every view, not just the retired camera. The unchanged finite
60,000 total / 16,000 unique request budget and 32-tile SDK cache now have
native-detail names; the old near-ground measurements do not qualify a new
cache benchmark. DEM safety ceilings, strict current rendered proof, native
device pixels, no-provider/private gates and disposal remain in force.

### Fresh interactive evidence

Built-root `/kotr27/` tests used isolated native Chrome 158 profiles, real
Mapbox WebGL/tiles and trusted pointer, touch, wheel and keyboard input. No
image generation, historical screenshot overwrite, or private-route intake.
These are automated interactive observations plus inspection of the resulting
screenshots, not a claim that a human watched a continuous video.

New session artifacts (outside the checkout):

- Build: `/tmp/kotr27-nvn8-20261130-review/public-final/`.
- Evidence: `/tmp/kotr27-nvn8-20261130-review/browser-final/` (69 PNG/JSON files).
  `presets-{1440,375}-{chase,aerial,side,cinematic}.png` and `*-playing.png`
  show all four views paused/playing, visible white-ring position markers and
  optional diamond comparison markers. Route/reset screenshots show Asolo
  returning to Birds-eye. The known route/marker offset is still visible;
  passing the existing `aligned` proof is not evidence that nvn.9 is fixed.
- `presets-{1440,375}-frames.json`: 862 / 890 actual rendered samples;
  zero hidden/offline samples, zoom 12.6–14.55, pitch 20–55 degrees.
  Minimum known DEM clearance was 1,678 / 1,272 m in these specific journeys,
  not a universal altitude promise. No retired near-ground lift/dive appeared.
- Native drag moved the marker off-screen deliberately; Return restored strict
  follow proof and visible framing without pausing the moving ride. Seek,
  route replacement, pause/play, rapid preset replacement, reduced motion,
  native zoom and resize checks passed. Visible route context and reachable
  controls remained at 375px and with 200% text.
- `everyday-detail.json`: source maxzoom satellite 22 / DEM 14; all four
  final poses settled with loaded imagery at zooms 16/17 (plus context tiles).
  Native device buffers reached 14,745,600 pixels at 2560×1440 / DPR 2.
- `four-view-delayed-imagery*.{png,json}`: real imagery responses held for
  14 seconds; controls/playback stayed usable, quality honestly unverified,
  then current imagery/road/marker proof recovered without a retry action.
- `/tmp/kotr27-nvn8-20261130-review/cache-delay-final/`: separate six-second
  SDK Cache.match completion hold also passed final-pose native-detail checks.

### Commands and results

```sh
node --test tests/route-flyover.mjs tests/route-playback.mjs tests/ride-simulation.mjs tests/ride-comparison.mjs
```

**83/83 passed** after removal of the retired geometry-only tests. Active tests
cover four-view enumeration, fallback, direct transitions, DEM safety,
rendered marker/road proof, unchanged physics and provider disposal. Historical
near-ground browser protocols are explicitly nonregistered in
`historicalNearGroundQualification`; their retired clearance/yaw/sky assertions
are replaced by active four-view/native-detail/delayed-quality checks, not
relaxed aerial proof.

```sh
KOTR_INTEGRATION_BUILD=/tmp/kotr27-nvn8-20261130-review/public-final \
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn8-20261130-review/browser-final \
node --test --test-name-pattern='four viewpoints|four-view delayed|native detail is available|high-DPI|compact cockpit|everyday short windows|camera layout|unavailable UX|built root live Chrome|built root: desktop|moving camera:|detail settlement observer' tests/rider-home.mjs

KOTR_INTEGRATION_BUILD=/tmp/kotr27-nvn8-20261130-review/public-final \
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn8-20261130-review/cache-delay-final \
KOTR_DETAIL_CACHE_DELAY_MS=6000 \
node --test --test-name-pattern='native detail is available' tests/rider-home.mjs

node --test --test-name-pattern='native Chrome packaged controls|native same-preset|native Chrome real WebGL|native manual and follow missing DEM' tests/route-flyover-browser.mjs

node --test tests/release.mjs tests/site-shell.mjs
```

**16/16**, **1/1**, **8/8**, and **8/8 passed**, respectively; no selected tests skipped.
The final release checks preserve all seven route identities and 15 pack files
byte-for-byte and verify offline graph, privacy/history and entry behavior.
The first browser pass had three test assertion failures: two still expected
retired Rider `clearance` proof; one compared paused overview distance against
an earlier moving manual sample. They now require the full aerial proof and
the actual paused distance, respectively. No production marker/clock change
was made to satisfy them. Earlier unavailable-state UX checks still pass.

The existing dependency-free `build('.', destination)` tooling produced both
isolated builds successfully. `node --check` and scoped `git diff --check` pass;
there is no configured package/lint script. No dependencies were installed.
Independent review remains required; no commit, closure, branch switch or push.
Nonprogress recovery allowance consumed: **0/2**.

---

## Historical evidence — official-route flyover, kotr27-800.12

**Everything below is historical evidence and former scope, not current
four-view acceptance or a fresh usability claim.** Existing dated artifacts and
failures are retained unchanged.

Implementation evidence, 2026-11-25. **Ready for fresh independent review under
the current operator scope; not an independent PASS. No commit or bead closure.**

**Current operator scope:** Chrome qualification using Chrome DevTools MCP,
supported by the existing native Chrome regression suite. The user explicitly
directed: “yes let’s just focus on chrome and using chrome dev-tools mcp to
test”. **Safari and native fullscreen qualification are DEFERRED / UNVERIFIED
for this delivery**, not passed and no longer acceptance blockers. All other
camera, progress, revision, privacy and fallback criteria remain unchanged.
The parent completed the MCP journeys below through its working connector;
the child's lack of MCP tools is not an outstanding task blocker.

The Safari-specific 2/2 nonprogress allowance is historical and retired with
that explicit deferral, not reset into permission for more Safari attempts or
unbounded recovery elsewhere. No further Safari/fullscreen work is requested.
The time-stamped investigations later in this document retain their actual
failures and former scope; they do not override this current disposition.

## Fresh-review correction — same-preset selection after manual exploration

Fresh independent review identified one concrete mandatory blocker: after
Follow → native drag → Follow again, the UI claimed Follow but the renderer
retained the dragged camera and Manual status. Return to rider worked, but
selecting the already-active preset did not. This violated usable camera jobs
and honest manual-versus-follow state; it was not a deferred browser issue.

The added packaged native Chrome regression reproduced the failure **before**
the production correction: expected camera longitude `11.803196993340293`,
actual dragged longitude `11.808592421790479`. This was an actual camera-state
assertion, not merely a label check.

`js/route-flyover-view.mjs` now carries an explicit reframe intent through the
shared snapshot draw for every preset selection, even if its mode enum is
unchanged. That draw clears UI manual state and replaces stale Manual status
with “Preparing selected camera…” before using the renderer's existing forced
update, which also exits manual mode and applies the pose. No second clock or
model/geometry change was introduced. Return, reset, pitch/zoom refinements
and side swap use the same path instead of separate redundant forced updates.
Other forced seek/mode draws likewise align the UI with the renderer.

The focused native regression now covers all four jobs:
trusted native drag → native click on the **same** preset → verify restored
camera center/pitch/bearing/zoom, ready frame, selected-button state and
non-Manual orientation/status. Shared distance, position, `estimatedRide` and
`recordedClock` are compared **exactly**. It additionally checks pitch, zoom,
side swap, Return to rider and reset when already at start/Follow after a drag.
The existing native gesture helper is shared with the representative-route
test; it still requires a hit-tested canvas and trusted mouse input.

The first post-fix run restored Follow, then exposed an overly exact test
comparison for terrain-adjusted Overview `fitBounds`: zoom differed by
`0.000002888542963`. Camera zoom comparison now allows `0.0001` (less than
0.06 pixel across the 800px viewport); camera centers remain within `0.000001`
degrees and shared route/model/source projections remain exact. This is
subpixel camera-fit tolerance, not clamping route data or weakening progress
invariants. The original failing camera offset remains far outside it.

Actual corrective commands/results:

```
node --test --test-name-pattern='native same-preset' tests/route-flyover-browser.mjs
```

Before correction: **1 failed**, reproducing the review blocker. Final
corrected run: **1/1 passed**, including all coupled refinement checks.

```
node --test tests/route-flyover-browser.mjs tests/route-flyover.mjs tests/route-playback.mjs tests/route-time.mjs tests/recorded-replay.mjs tests/route-briefing.mjs
node --test tests/release.mjs
node --test --test-name-pattern='quota abort|recorded replay: native upload' tests/local-routes-browser.mjs
node --check js/route-flyover-view.mjs
node --check tests/route-flyover-browser.mjs
git --no-pager diff --check
```

Final results: **53 passed, 0 failed, 1 operator-deferred fullscreen check**;
**3/3 release tests passed**; **2/2 selected native privacy/replay tests
passed**; syntax and whitespace checks passed. The native correction uses
the real Mapbox 2.15 WebGL engine and synthetic rasters with actual D1 geometry.
The parent MCP live-provider evidence below predates this correction and is
retained for its actual observed journeys; it is **not** claimed as a new
live-provider same-preset/drag check.

The concrete review blocker decreased from **one reproduced failure to zero
in implementer validation**. Fresh independent review remains required; no
reviewer PASS is claimed. No Safari/fullscreen work or recovery cycle was
performed, and no arbitrary review-pass limit is introduced.

Only these paths changed in this corrective pass:
`js/route-flyover-view.mjs`, `tests/route-flyover-browser.mjs`,
`docs/route-flyover.md`. All 50 foreign/11 private hashes, HEAD `7f227ca`,
branch `epic/kotr27-800` and the empty index were reverified unchanged.
No Beads writes, staging, commit, closure or discovered task.

## Finite retention decision — kotr27-nvn.5 (2026-11-30)

**Retain `maxTileCacheSize: 32` per source. No production optimization is
claimed.** Compared the explicit finite set **16, 32, 64** after .4 renderer
reuse, using the documented Mapbox constructor option only. Six synthetic and
six provider matrices passed, each with the same 26 strict rendered checkpoints.
No new per-device setting, persistent store, prefetch, source-resolution change,
camera/proof relaxation, or request-budget increase was made.

16 increases repeat bitmap work and cannot retain the demonstrated phone
working set. 64 reduces page bitmap calls, including desktop repeated seeks,
but increases observed texture creation and retained texture references. It
does not establish an overall transfer or latency improvement. **Specific
increase blocker/decision:** the available observations do not justify trading
the current bound for more texture allocation/retention: no supported total
GPU/process-memory or physical-phone headroom measurement accompanies that
tradeoff, and total texture creation actually increases at 64. Keep the current
smallest tested policy that retains the demonstrated phone working set (32),
rather than claim a universally fitting cache or manufacture improvement.
This is the bead's explicit retain-bound outcome, not a claim that desktop
repeat churn is solved or a new hardware qualification requirement.

### Fixed controls and provenance

The workload is still **`nvn3-v1`**, including forward/reverse/replay seeks,
four views, public A→B→A, exit/reentry, reload, and the identical warm sequence.
Each matrix has its own isolated profile/origin; warm cache is never disabled.
No workload retries or extra routes were added. Execution order was synthetic
32/16/64, then provider 16/32/64, desktop then phone for each cap. Browser
matrices did not overlap. A unit suite ran alongside the first 32 synthetic
and first 16 provider measurement; one sample/order/host activity limits all
timing comparisons. Chrome 158.0.8127.88, Node 26.10.0, DPR 1,
1440×900 and 375×812 remain unchanged. **Viewport emulation is not physical
mobile/GPU qualification.**

All six synthetic fixture hash sets match the accepted .3 surface-v2 bytes
(11 desktop / 9 phone DEM tiles), including the spatial public-route-derived
DEM, not the rejected flat-100m fixture. SDK JS SHA256 remains
`302ee91531bc123693caa52eb74f71a2fb9ff61311f54d59ec3c04325dc5b2f7`.
All 18 non-SDK provider attempts in each synthetic matrix were blocked
successfully at Request stage. No private routes or bulk provider requests.
Reports retain hashed identities, not tokens, query strings or coordinates.

Synthetic built graph equals .4:
`bea88d3ba4ee48685273de02b536d7733db235851fe9d25d5516b69303591845`.
Provider graph is
`8b9819569d66ac7ac456ffc88d509e1177c897a723135ed68e0509933c5051ad`:
only the two explanatory production comments were added between synthetic and
provider measurement, not executable behavior. Candidate selection is a
test-only constructor override; every report includes its cap, source hashes,
built graph and SDK hashes. Synthetic test source SHA256 was
`57ac9e31f53852c89514e82474e18fb988e57e99d66b6d87992f79184c1b081d`;
provider source was
`50e4da4995228245f77c1c1bebde357801f5ce484098a74efcb8bb7680b463a1`
(added separate regression, same matrix/instrumentation).
Later strengthening of that regression's HTTP-cache-signal assertion does not
change the measured matrix. These artifacts **include PARKED/unaccepted .11
HUD and unresolved .9 marker work**, as did the .3 baseline. They are not release,
HUD or marker acceptance. .3/.4 evidence and their uncertainty remain intact.

### Churn, transfers and verified readiness

Totals below cover the entire cold+warm workload. “Bitmaps” means observed
page `createImageBitmap` calls, not worker decode or pure decode CPU. Texture
creates are observed WebGL API calls across all page contexts/lifetimes,
not peak live GPU memory. Ready ms is the sum of action-to-strict-usable-imagery
wall times over 26 checkpoints, including unchanged transitions and fixture
generation on cold misses; it is not average interaction latency.

| Scene | Width | Cap | Bitmaps | Texture creates | Satellite completed-byte lower bound | Satellite unfinished | DEM completed bytes | Ready ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Synthetic | 1440 | 16 | 1055 | 1656 | 469497 | 4 | 713564 | 21381 |
| Synthetic | 1440 | **32** | 920 | 1612 | 465535 | 7 | 713564 | 18040 |
| Synthetic | 1440 | 64 | 824 | 1677 | 469497 | 6 | 713564 | 18902 |
| Synthetic | 375 | 16 | 412 | 831 | 211967 | 13 | 677472 | 17396 |
| Synthetic | 375 | **32** | 351 | 851 | 211967 | 16 | 677472 | 18038 |
| Synthetic | 375 | 64 | 324 | 901 | 211967 | 13 | 677472 | 16822 |
| Provider | 1440 | 16 | 1052 | 1665 | 4018697 | 30 | 2059902 | 17422 |
| Provider | 1440 | **32** | 891 | 1618 | 3912710 | 28 | 2059902 | 21290 |
| Provider | 1440 | 64 | 790 | 1687 | 3964627 | 31 | 2059895 | 16749 |
| Provider | 375 | 16 | 424 | 814 | 1852453 | 10 | 1518828 | 14345 |
| Provider | 375 | **32** | 357 | 847 | 1872035 | 9 | 1518826 | 22435 |
| Provider | 375 | 64 | 328 | 909 | 1849733 | 9 | 1518834 | 14378 |

Satellite **total bytes remain unknown** because canceled/unfinished requests
lack `loadingFinished`. Final pending counts were zero; missing totals are
not converted to zero. Provider .4 completed satellite lower bounds were
3982000/1851187 desktop/phone; the new 32 samples are 3912710/1872035 with
unchanged runtime policy. Variation alone cannot establish savings.

Provider A→B→A still had **zero observed tile-network requests** at all three
caps: existing Mapbox persistent caching already saved those transfers.
Return-A had zero bitmap calls at every cap. At 32, B required 44 desktop /
18 phone bitmap calls in both temperatures; at 64 it required 41/42 desktop
and 8/8 phone. Lower decode-call churn is real observed work avoidance, **not
new download savings**. In synthetic desktop cold/warm replay-start +
replay-forward the bitmap counts were 39/40 at 16, 7/8 at 32, and 0/0 at 64;
phone was 20/20 at 16 and 0/0 at both 32 and 64.

Supplementary action-window costs, each cell **16 / 32 / 64**, rounded ms:

| Scene / width | TaskDuration | Render-method wall | Bitmap async wall | Max checkpoint JS heap MiB |
|---|---|---|---|---|
| Synthetic / 1440 | 4031 / 3177 / 2869 | 2070 / 1673 / 1444 | 1981 / 1292 / 1414 | 38.4 / 46.8 / 36.0 |
| Synthetic / 375 | 2395 / 2659 / 2096 | 1032 / 1157 / 894 | 396 / 480 / 330 | 43.1 / 34.5 / 36.9 |
| Provider / 1440 | 2792 / 2830 / 2753 | 1366 / 1420 / 1379 | 1970 / 1626 / 1478 | 39.6 / 40.1 / 42.1 |
| Provider / 375 | 2044 / 2138 / 1994 | 876 / 890 / 863 | 839 / 686 / 638 | 37.3 / 28.1 / 38.4 |

These are not additive CPU categories. Async bitmap wall can overlap; renderer
wall excludes asynchronous GPU/compositor/worker work. TaskDuration includes
parked HUD and instrumentation. JS heap is GC-sensitive, not total memory.
There is no statistical latency/CPU guarantee from these single runs.

### Bounded resources, not a memory guarantee

The supported `maxTileCacheSize` option is a per-source **inactive tile maximum**,
not a requested minimum or a bound on active tiles. SDK viewport sizing can
choose less (e.g. observed DEM cache maximum 20 despite requested 32). Read-only
pinned-SDK observations include active and cached satellite/DEM resources,
the separate `sat-cover` source, route sources and terrain proxy source.
No private cache writes, forced evictions, proxy configuration or texture
patches were used to tune behavior.

Provider checkpoint maxima, each cell **16 / 32 / 64**:

| Resource | Desktop | Phone viewport |
|---|---|---|
| Satellite active tiles | 101 / 105 / 111 | 36 / 39 / 42 |
| Satellite cached tiles | 16 / 32 / 64 | 16 / 32 / 64 |
| Satellite active+cached texture references | 115 / 134 / 169 | 52 / 70 / 93 |
| DEM active tiles | 7 / 7 / 7 | 5 / 5 / 5 |
| DEM cached tiles | 10 / 10 / 10 | 8 / 8 / 8 |
| DEM active+cached textures | 11 / 11 / 11 | 8 / 8 / 8 |
| DEM active+cached decoded buffers | 11 / 11 / 11 | 9 / 9 / 9 |
| Cover active+cached textures | 4 / 4 / 4 | 3 / 3 / 3 |
| Terrain proxy active tiles/textures | 18 / 18 / 18 | 10 / 10 / 10 |

Maxima are separately sampled, **not simultaneous totals**. Proxy cached count
was zero. Synthetic maxima corroborate the increased satellite retention:
115/133/166 desktop and 53/69/92 phone texture references. All observed source
cache counts respected their requested finite maxima. Active resources exceed
32 even with cap 32; a “32 tiles total” or “32 × tile bytes total” claim would
be false. Texture dimensions, buffers, framebuffers, pool retention, driver
overhead and context memory are not comprehensively observable here.

The transparent texture-call probe uses weak object tracking. Its JSON
`live`/`peak` fields are **create-minus-explicit-delete API balances** only:
context destruction can release resources without individual delete calls.
They remain positive after `map.remove()` and must not be interpreted as a
leak, peak native allocation, or total memory. Cleanup is independently tested
by renderer removal, no canvas/listeners/application frames/timers, no new tile
requests and fatal-state fencing. Total GPU/process bytes remain `null`.

The existing 16000 unique / 60000 total native-detail lifetime request budgets,
initial 240 request guard, 256px satellite and 512px DEM, satellite native
TileJSON ceiling, DEM maxzoom 14, proxy native detail, four camera modes,
elevation/clearance/depth proof and disposal/privacy gates are unchanged.

### Focused regressions and actual validation

New native cacheable-fixture regression uses **production 32 without an
override**. After 0→200→100 it repeats 0→200 with no new transform attempts,
page bitmap calls, CDP tile requests or server requests. Normal view changes
then evict previously visited tiles; 26 observed refetches complete with HTTP
cache signals and zero completed transfer bytes, while strict production
imagery/elevation proof passes. It neither pokes SDK caches nor redefines
readiness. Explicit off removes the canvas and starts no further tile work.

Unit coverage now explicitly injects a resize allocation exception and checks
fallback, single disposal, empty listeners/timers/frames and no resurrection,
alongside initialization/auth/context/budget failures. Native lifecycle and
legacy browser coverage also exercise genuine WebGL context loss.

```sh
for cap in 16 32 64; do
  KOTR_CACHE_CAP=$cap KOTR_CACHE_MEASURE=synthetic node --test \
    --test-name-pattern='cache journey baseline synthetic' tests/rider-home.mjs
  KOTR_CACHE_CAP=$cap KOTR_CACHE_MEASURE=provider node --test \
    --test-name-pattern='cache journey baseline provider' tests/rider-home.mjs
done
# Reproduction recipe; actual execution order stated above. 12/12 passed.
node --test tests/route-flyover.mjs tests/route-playback.mjs
# 55 passed.
node --test --test-name-pattern='bounded tile retention|built public renderer reuse|cache journey synthetic DEM|cache journey accounting|detail settlement observer' tests/rider-home.mjs
# 5 passed.
node --test --test-name-pattern='native Chrome packaged controls|native focus refresh|native same-preset|native Chrome real WebGL|native rendered road proof' tests/route-flyover-browser.mjs
# 5 passed.
node --test --test-name-pattern='built public terrain → private → public|built Relive rejects stale import|built Relive library' tests/ride-relive-browser.mjs
# 3 passed.
node --test --test-name-pattern='built four viewpoints|built root live Chrome' tests/rider-home.mjs
# 2 four-view cases passed; root live case failed at known phone-height baseline.
node --test tests/offline-packs.mjs
# 10 passed; known elapsed-time baseline case failed.
node --check js/route-flyover.mjs
node --check js/route-terrain-view.mjs
node --check tests/rider-home.mjs
git diff --check
```

Fresh failures match the independently established .4 baselines exactly:
phone spatial height **343.671875 < 406**, and offline elapsed
**100.8263195497712 instead of 0**. Downstream assertions in those failed cases
remain unexecuted, not waived. Neither failure was chased or fixed here.
Parked .9 marker occlusion and .11 comparison-timeout blockers remain unresolved.
No new selection error or discovered bead. Nonprogress recovery **0/2**.

### Raw evidence locations

All paths below are under
`/var/folders/ms/8skj9_fx6zs08v2ydsjcjjhc0000gp/T/`; each matrix directory
contains `baseline.json` with raw sanitized source/network events, complete
cost/checkpoint observations and hashes:

| Mode / cap | Desktop directory | Phone directory |
|---|---|---|
| Synthetic / 16 | `kotr27-nvn3-synthetic-1440-F2saIO` | `kotr27-nvn3-synthetic-375-ekj0sD` |
| Synthetic / 32 | `kotr27-nvn3-synthetic-1440-7bh7H7` | `kotr27-nvn3-synthetic-375-tLyWxK` |
| Synthetic / 64 | `kotr27-nvn3-synthetic-1440-fXemVU` | `kotr27-nvn3-synthetic-375-S5AdQk` |
| Provider / 16 | `kotr27-nvn3-provider-1440-QC7xzS` | `kotr27-nvn3-provider-375-twgAaA` |
| Provider / 32 | `kotr27-nvn3-provider-1440-jIgj7I` | `kotr27-nvn3-provider-375-BSevih` |
| Provider / 64 | `kotr27-nvn3-provider-1440-EAu8iu` | `kotr27-nvn3-provider-375-6Qqoy4` |

First focused retention evidence: `kotr27-nvn5-retention-sQDY43/retention.json`.
Final strengthened HTTP-cache-signal regression: **1 passed**,
`kotr27-nvn5-retention-glSGNu/retention.json` (26 successful cached refetches).
Native lifecycle: `kotr27-nvn4-lifecycle-pckNbe/lifecycle.json` and `reused-A.png`.
Prior accepted comparison roots remain `/tmp/kotr27-nvn3-final-4ao5x70o/` and
`/tmp/kotr27-nvn4-final-_kl66teo/`. This .5 section is an isolated addition;
pre-existing shared documentation and parked test hunks remain intact.

## Cache measurement baseline — kotr27-nvn.3, 2026-11-30

**Measurement awaiting fresh independent review, not an accepted release or a
closure PASS.** Real-provider desktop/phone cold/warm journeys completed in the
initial pass. Following explicit authorization to correct the synthetic
fixture, both synthetic matrices now also pass. Initial stalls and a subsequent
desktop command failure remain recorded below; each new evaluation followed a
specific fixture correction, not an unchanged retry until green. No terrain
proof was weakened and no production app/renderer/cache/style file was changed.

This measures `goal/nvn`, HEAD
`22994d6ce5eb1b16b030df747827a016ac8520b5`, **including the parked, unaccepted
.11 HUD implementation**. The parked .9 rendered-marker failure and .11
comparison timeout remain unresolved. Neither was edited, repaired, waived,
or reclassified by these cache results. The accepted .8 removal is retained;
there is no retired-view workload. The measurement avoids comparison/pinning.

### Fixed comparison conditions (`nvn3-v1`)

Use the opt-in tests at the end of `tests/rider-home.mjs`. Each test builds the
current worktree, starts an isolated native Chrome profile and local release
server, and tears both down. Existing build overrides are rejected. Desktop is
1440×900, phone-sized is 375×812, DPR 1, headless Chrome **158.0.8127.88**, Node
**26.10.0**, macOS. Phone means viewport emulation, **not iOS/Safari/hardware**.
No browser settings, user profiles, service workers, or production defaults
are modified; warm cases never disable/clear cache.

Each viewport/mode has exactly this cold sequence, then the **same sequence**
warm in the same profile and origin:

1. Navigate; select public A, D1 Vicentine Hills short (`rwgps-57873183`),
   then explicitly enter terrain.
2. Paused seeks at slider 200/1000, reverse to 100, replay from 0 to 200.
   This is a fixed-distance replay, **not a timed autoplay/full-route ride**.
3. Birds-eye, Chase, Side, Cinematic, at their normal native presets.
4. Public B, D1 Vicentine Hills long (`rwgps-57874024`), then A. These overlap
   at the start; returned-source identity sets expose that reuse.
5. Exit (assert canvas removal), reenter, page reload, select A and reenter,
   then exit. A new warm navigation begins the identical next sequence.

Every rendering checkpoint requires the existing strict settlement observer:
actual final-pose SDK idle, no transition/movement, all tiles loaded, and fresh
matching production `proof.ok`, view, pose sequence and distance. No synthetic
readiness result replaces that proof. Satellite native source maximum remains
at least 18 (observed provider maximum 22), DEM maximum 14. Visible requested
zooms depend on the unchanged camera; they are not artificially raised/lowered
or used for prefetch. The independent existing native-detail selector also
passed all four views at its stronger close-detail conditions.

Cold means fresh **browser** storage, not a flushed provider/CDN/OS. Only
normal visible-tile SDK requests occur. Synthetic mode serves deterministic
textured 256px RGB imagery and a **512px spatially varying public-route-derived
DEM (`public-route-surface-v2`)** via actual local HTTP with
`public, max-age=3600`, CORS and Timing-Allow-Origin; it does not use no-store
or intercepted tile bodies as cache evidence. Its source ceilings are 22/14.
The pinned SDK/CSS are still real. Non-SDK provider requests in synthetic mode
are blocked at CDP's Request stage, not silently fulfilled or sent. The final
matrix records 20 telemetry and 10 map-session attempts per viewport, all
successfully blocked. The guard verifies block-command completion rather than
mistaking an SDK attempt for actual outbound traffic. Local synthetic URLs
are not eligible for the SDK's Mapbox-only persistent cache.

### Observations: real provider (one sample, not a performance guarantee)

Counts are per complete cold/warm sequence, **satellite and DEM separated**.
“Fresh SDK” means observed page-realm `Cache.match` responses satisfying the
pinned SDK freshness predicate, not proof every matched request survived
cancellation or rendered. “CDP/finished” counts request events/completions;
neither attempts nor unique identities are download counts.

| Viewport / run | Source | SDK transform attempts | Unique identities | CDP / finished | Observed encoded bytes | Fresh SDK matches | Unfinished/failed |
|---|---|---:|---:|---:|---:|---:|---:|
| Desktop cold | Satellite | 559 | 242 | 244 / 223 | 3,849,659 | 262 | 21 |
| Desktop warm | Satellite | 543 | 241 | 18 / 6 | 96,571 | 509 | 12 |
| Desktop cold | DEM | 15 | 11 | 11 / 11 | 2,059,993 | 4 | 0 |
| Desktop warm | DEM | 15 | 11 | 0 / 0 | 0 observed | 15 | 0 |
| Phone cold | Satellite | 199 | 113 | 113 / 106 | 1,811,676 | 81 | 7 |
| Phone warm | Satellite | 194 | 111 | 5 / 1 | 17,597 | 189 | 4 |
| Phone cold | DEM | 13 | 9 | 9 / 9 | 1,518,825 | 4 | 0 |
| Phone warm | DEM | 13 | 9 | 0 / 0 | 0 observed | 13 | 0 |

Satellite byte **totals are unknown** because canceled/unfinished requests
lack `Network.loadingFinished`; the numbers above are observed lower bounds.
Warm DEM had no observed network request, alongside fresh SDK matches for all
13/15 attempts; this does not assert zero decoding or zero provider metadata.
Transient transition attempts/unique sets differ despite identical input
positions; retain those differences, do not manufacture equal sample counts.

Both A→B→A switches, exit/reentry, and reload/reentry produced fresh satellite
and DEM SDK matches with no observed tile-network request in those phases.
Desktop had 53 satellite/1 DEM attempts per such entry; phone 19/1. This is
observed SDK persistence across renderer replacement and page reload, **not a
new cache implementation**. The main journey created four maps before reload,
and one after reload, in each cold/warm sequence.

No disk/service-worker or `requestServedFromCache` signal was observed in the
provider samples. Dedicated memory-hit counts remain **unknown**; CDP does
not uniquely identify that tier. One satellite wire **304** was observed in
phone cold Cinematic. Wire status was absent for 32 desktop / 6 phone
satellite events; “no additional observed 304” is not proof no revalidation.
Warm SDK reuse bypasses HTTP request events entirely. Cache API `put` counts
also include the SDK's LRU refresh, not just newly downloaded tiles.

The inspected **actual pinned 2.15 SDK** uses the origin's `mapbox-tiles`
Cache Storage, strips auth/SKU query material from keys (retaining
language/worldview), checks expiry/no-cache, and performs delete/put LRU
refreshes. Its fetch path is Mapbox/SKU gated, honors no-store, and only stores
sufficiently long-lived responses (seven-minute threshold in this version).
These mechanics plus fresh-match observations establish existing caching;
they are **not provider licensing/permission conclusions**. That decision
belongs to .6. No redundant persistent cache is recommended here.

### Readiness and work that remains despite reuse

Action-to-strict-usable-imagery latency includes input/CDP overhead and the
production proof cadence. Successful entry observations in ms:

| Viewport | Cold initial / warm initial | Cold reentry / warm reentry | Cold reload / warm reload |
|---|---:|---:|---:|
| Desktop | 1561 / 537 | 444 / 630 | 646 / 507 |
| Phone | 803 / 527 | 217 / 223 | 606 / 303 |

Desktop cold Chase took 7075 ms; warm Chase 1434 ms. This single sample is not
a cache-only causal speedup. Other transitions still took roughly 1.4–1.7 s,
including warm transitions, and include the normal camera animation.

Summed **action windows**, excluding page navigation/bootstrap, rounded ms:

| Viewport / run | Main-thread TaskDuration | Synchronous map render method wall time | Page createImageBitmap async wall time / calls | Maximum sampled JS heap |
|---|---:|---:|---:|---:|
| Desktop cold | 1641 | 795 | 905 / 498 | 40,303,912 B |
| Desktop warm | 1359 | 685 | 1077 / 524 | 33,485,624 B |
| Phone cold | 1128 | 476 | 421 / 200 | 49,543,056 B |
| Phone warm | 972 | 436 | 515 / 202 | 36,919,560 B |

Reduced observed transfers did **not** eliminate image decoding, renderer
creation or rendering. Bitmap time is asynchronous wall time, not CPU, and
has **unknown satellite/DEM attribution**. Page-only hooks miss worker
decoding. Render timing wraps the unchanged SDK method; asynchronous
GPU/compositor time, texture memory, whole-process/native memory and pure
decode CPU are **unknown**, not zero. TaskDuration includes HUD, instrumentation
and all other page work. Heap/node samples are not a leak or steady-state
memory budget; no forced GC or memory-limit conclusion is made. Long-task
observations and source/map counters are in JSON, not inferred from transfers.

Resource Timing includes 19 desktop / 8 phone zero-size entries whose cause
(cache, cancellation, missing TAO) cannot be resolved. The normalized report
represents these sizes as **null/unknown**. It also distinguishes unfinished
transfer totals and failed-readiness waits from successful readiness latency.
Main-thread/bitmap/render costs cannot honestly be source-separated with the
available passive hooks; only request/cache/byte/source counters are separated.

### Synthetic correction, retained failures and unchanged acceptance boundaries

**Initial flat-fixture run:** both entries reached fresh usable imagery (desktop 789 ms, phone
725 ms). At the first forward seek, both exhausted the existing **14-second**
measurement deadline: SDK tiles were loaded, imagery/road/alignment checks
were true, but **elevation and current/ok proof were false**.
The concrete mismatch is now established: public A at slider 200 has raw
elevation **465.8m**, versus the constant synthetic DEM's **100m**.
`frameEvidence` correctly requires the sampled DEM to be within **300m** of
that raw elevation; **365.8m** cannot pass. This was an invalid fixture scene,
not evidence of a production elevation defect.

Observed through that stall: desktop satellite 86 attempts / 86 completed
requests / 170,366 bytes, DEM 2 / 2 / 4,280 bytes; phone satellite
36 / 36 / 71,316 bytes, DEM 1 / 1 / 2,140 bytes. The local server independently
saw those same request counts. Each synthetic browser also attempted three
non-SDK provider requests, all blocked by the test gate; their category was
not retained in that initial evidence. That run supplies **no** reverse/
replay/four-view/switch/reentry/reload/warm result and establishes no savings.

**Correction 1 — valid supported scene:** replace only fixture DEM bytes with
a static field built from **1,536 samples**, spaced every 100m across both
complete public routes. Eight-nearest-sample inverse-distance weighting with
25 Mercator-metre softening yields a spatially varying surface (anchor range
75.09–1271.98m). It is independent of request ordering, current seek, selected
view and route switching. Every requested native 512px tile evaluates the same
world-coordinate function. No public route elevation/geometry, camera, source
maximum, proof threshold, readiness result or production scene was changed.
This is a deterministic supported test surface, **not real provider geography**.

New fixture tests decode actual PNG pixels and interpolate them at the public
checkpoints for z10/12/14. Errors must stay **under 100m**, stricter than the
unchanged 300m production threshold; the old 365.8m discrepancy is a negative
control. The first corrected matrix passed the **entire phone** cold/warm
workload and desktop forward/reverse/replay, but desktop failed at cold Chase
with a command failure. The original sanitized error did not preserve the
command name, so it is **unknown**, not retrospectively asserted to be a
particular CDP timeout. Evidence:

- `.../T/kotr27-nvn3-synthetic-1440-UtOYzy/baseline.json`: incomplete desktop.
- `.../T/kotr27-nvn3-synthetic-375-Tv49Z0/baseline.json`: complete phone.
- Here `...` is `/var/folders/ms/8skj9_fx6zs08v2ydsjcjjhc0000gp`.

**Correction 2 — avoid fixture-generation CPU starvation:** the synchronous
generator's axis-only nearest-neighbour search scans too many route anchors
for far-off-route pixels. Nine native tile unit fixtures took **12.83s**.
The materially different action was exact subtree bounding-box pruning plus
bounded sorted-neighbour insertion/direct pixel writes, **not lower detail,
longer deadlines, prefetch, different terrain or different camera actions**.
The unit run then took **3.21s**, with 2.99s generation and maximum 459ms/tile.
Two pinned DEM hashes are regression assertions. All **11 desktop / 9 phone**
tiles common to the before/after browser runs were also independently compared
and were **byte-identical**. This supports fixture CPU starvation as the
remaining command-failure explanation, without inventing the lost command name.

One new full matrix with that optimized generator passed **2/2**. Every cold/
warm native imagery/elevation/current-frame checkpoint passed at both widths.
Final generation was bounded to the requested 11/9 DEM tiles, 4.43/3.70s total,
maximum **499ms** per tile. No region/bulk fetch or browser-cache priming occurs.
Both corrective passes made measurable progress; **nonprogress recovery remains
0/2** (not a count of total corrective passes). No failed test was skipped.

Final synthetic observations, same `nvn3-v1` input sequence, surface-v2:

| Viewport / run | Source | Attempts / unique | CDP / finished | Observed encoded bytes | Disk-cache response flags | Canceled |
|---|---|---:|---:|---:|---:|---:|
| Desktop cold | Satellite | 541 / 236 | 505 / 498 | 467,516 | 262 | 7 |
| Desktop warm | Satellite | 522 / 237 | 520 / 515 | 1,981 | 515 | 5 |
| Desktop cold | DEM | 15 / 11 | 15 / 15 | 713,564 | 4 | 0 |
| Desktop warm | DEM | 15 / 11 | 15 / 15 | 0 observed | 15 | 0 |
| Phone cold | Satellite | 194 / 108 | 192 / 182 | 204,043 | 79 | 10 |
| Phone warm | Satellite | 187 / 107 | 187 / 186 | 7,924 | 182 | 1 |
| Phone cold | DEM | 13 / 9 | 13 / 13 | 677,472 | 4 | 0 |
| Phone warm | DEM | 13 / 9 | 13 / 13 | 0 observed | 13 | 0 |

These are real HTTP-cache response flags with cacheable fixture bytes, not
Mapbox persistent-cache hits (no page-realm SDK Cache.match calls occurred for
these local URLs). Flags and completions are different events; they need not
form an exclusive partition. The server independently saw 241 satellite/11 DEM
desktop and 114/9 phone requests over both sequences. Warm action windows still
spent **1226/942ms** main-thread TaskDuration and **611/414ms** synchronous
render-method time (desktop/phone), with **530/199** page bitmap calls.
Warm cache reuse does not eliminate decoding/rendering. Synthetic entry
readiness was 1085→325ms desktop and 1033→327ms phone, but cold timing includes
local DEM generation and is **not a real-provider optimization prediction**.

**Transfer accounting:** a new one-second-maximum passive drain observes
terminal request events without reissuing any requests. Final synthetic runs
had **zero pending** requests; satellite incompletes were terminal cancellations,
not unfinished work that a longer wait would complete. New `dataReceived`
chunk counts are separate partial payload observations, never substituted for
`loadingFinished` total bytes. No chunk observation exists for the canceled
requests in these runs, so actual canceled transfer bytes remain **unknown**.
Inspection of the *preserved original provider events* likewise classifies all
33 desktop / 11 phone satellite incompletes as terminal cancellations, with
zero observed pending requests. Provider bytes/timings were not rerun or
changed, and historical chunk observations remain unknown. All satellite
transfer totals remain unknown; only the completed-event lower bounds are
reported. No cache-hit/request count is converted into bytes.

### Artifact provenance, evidence and actual validation

All initial and corrected measurements used the same built-graph SHA256:
`25fa1acea30fa33feda93dcae4a46dee25f761dabe169c888375da9289043706`.
The hash covers sorted built path/content-hash pairs, including route packs;
it retains no config/token contents. Relevant full SHA256 values:

| Component | SHA256 |
|---|---|
| HUD app source (parked .11) | `2a25d22b1c5f62179a625a7ae7e2bfe3636d9bf29d73c6dd548102cfbfad2aec` |
| HUD style source (parked .11) | `c4f0b7f9d2462ebb5d1718c9490d89b70be4143822f22a59f6bec9143b89757f` |
| Terrain adapter source | `ad460ef9265ed3f3ab207c1b1cb8da5021dfa1544d77a068f5412835e3118258` |
| Flyover source | `b22b7cea25909d2b2f338d01c5874986f47ea62bd0070b807194ffc8ca1049fc` |
| Built home module | `1d5f2f763f8e87d9420607ba94fbde5773f7057f0b185c73067d03421b2c1b9c` |
| Built terrain module | `5444640c6101fb5d5e3a4fedf8ed4c6b187048c253fc182aa26a826a5a53e365` |
| Built flyover module | `02b5f6f9bc98b5608558510b8308b2f97b6669df5223569821cde1772f760e21` |
| Actual downloaded SDK JS | `302ee91531bc123693caa52eb74f71a2fb9ff61311f54d59ec3c04325dc5b2f7` |
| Measurement harness at execution | `1f80d82525c203c9d0eb1e2638f3982195fa0f900d904bbca61ff8566c8e913f` |
| Initial reporting-only corrected harness | `23173b379e95be856bbe124c039d51b2f5b1c3555116748f80bd1429ba8b222d` |
| Final surface-v2/optimized/accounting harness | `7e13afb628686ed27285067469bf6857255c119ca0663d8edf654d636b8c078b` |

After the initial measurements, reporting-only corrections explicitly mapped opaque resource
sizes/unfinished byte totals/failed readiness to unknown, and deduplicate
document archives on error. **No workload, input, timeout, proof, fixture,
production artifact or result changed in that reporting-only pass.** The
separately authorized surface corrections and their new measurements are
described above; the real-provider matrix has not been rerun.

Final review bundle: **`/tmp/kotr27-nvn3-final-4ao5x70o/`**, containing the two
unchanged provider runs (with terminal-cancellation classification derived
from their original events) and the two final synthetic passes:
`provider-1440.json`, `provider-375.json`, `synthetic-1440.json`,
`synthetic-375.json`. Bundle provenance pins each input path/SHA256 and the
current harness. Final raw synthetic evidence is in
`.../T/kotr27-nvn3-synthetic-1440-qMSJAr/baseline.json` and
`.../T/kotr27-nvn3-synthetic-375-20wPlm/baseline.json` (same prefix as above).

Initial normalized evidence remains **`/tmp/kotr27-nvn3-report-lpcolz/`**, containing
`provider-1440.json`, `provider-375.json`, `synthetic-1440.json`,
`synthetic-375.json`. Each records its immutable original path/SHA256, measured
harness hash, final reporting hash, source/build hashes, per-phase source
metrics, map/source counters, costs and limitations. Original raw files remain
under the unique `kotr27-nvn3-{mode}-{width}-*` directories named there.
Tile keys are hashed after source/z/x/y/format normalization; no auth/query
strings, raw tile coordinates, request headers, private-route geometry or
provider response bodies are retained. The final normalized JSON was checked
for URLs, token query fields and raw coordinate/key fields.

Actual commands/results:

```sh
KOTR_CACHE_MEASURE=synthetic node --test --test-name-pattern='cache journey baseline synthetic' tests/rider-home.mjs
# 0 passed, 2 failed: first forward seek, no retry.
KOTR_CACHE_MEASURE=provider node --test --test-name-pattern='cache journey baseline provider' tests/rider-home.mjs
# 2 passed: complete desktop/phone cold/warm matrices.
node --test --test-name-pattern='cache journey synthetic DEM|cache journey accounting|detail settlement observer' tests/rider-home.mjs
# Corrective fixture/accounting/settlement: 3 passed.
KOTR_CACHE_MEASURE=synthetic node --test --test-name-pattern='cache journey baseline synthetic' tests/rider-home.mjs
# Surface-v2 first evaluation: 1 passed, 1 desktop command failure.
# After byte-identical generator optimization: one new evaluation, 2 passed.
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn3-existing-rf6cBH \
node --test --test-name-pattern='built everyday native detail|built camera layout' tests/rider-home.mjs
# 2 passed; existing four-view native detail and camera-layout tests.
node --check tests/rider-home.mjs
git --no-pager diff --check -- tests/rider-home.mjs docs/route-flyover.md
```

Syntax/whitespace checks passed. Earlier existing native-detail/layout passes
are retained, not represented as a new run after fixture correction.
There is no configured lint script. Reproduce
with the same selectors; each measurement automatically allocates new evidence,
profiles and builds. For other screenshot selectors allocate a **new**
`RIDE_EXPLORER_EVIDENCE_DIR`, never overwrite the path above.

**Downstream .4/.5:** retain this workload, source-separated metrics, native
detail/proof and the full history of failed checkpoints. Pin surface-v2 and its
generated tile hashes for synthetic comparisons; do not compare flat-fixture
timings as if they were the same supported scene. Compare source/artifact hashes before
interpreting changes. If HUD/marker or other code changes, first establish a
new same-artifact control; do not attribute unrelated .11 HUD work to caching.
No cache-size/default, renderer-reuse, licensing, or performance guarantee is
established by these samples. The new synthetic test failures are resolved;
.3 remains uncommitted for fresh independent review, with transfer-byte,
worker/GPU/memory and real-geography limitations explicit. The parked .9/.11
acceptance blockers remain untouched. No Beads/branch/config writes,
commits, discovered beads, or model-selection errors occurred.

## Public renderer lifecycle reuse — kotr27-nvn.4, 2026-11-30

### Lifetime and binding contract

`mountRouteTerrain(options)` remains compatible with legacy mount/dispose
consumers. Its signal owns the **map lifetime**, not an individual route.
The returned handle adds:

- `clearRoute()`: invalidate the binding generation and rendered proof, cancel
  owned presentation/proof frames and camera transitions, remove route-owned
  layers/sources and markers, and hide the obsolete route immediately.
- `bindRoute({analysis, snapshot, camera, onStatus, onManual, onPresent,
  onCamera})`: bind an already verified public analysis and matching identity;
  return false if the lifetime has ended. Container and preset mode cannot
  change. Each binding gets new GeoJSON source identities, so late worker
  geometry cannot populate the next route, including A→B→A.
- `disposed`: read-only lifetime state. Existing `update`, `setZoom`, `resize`
  and `dispose` remain available. Callbacks are replaced, not accumulated.

The homepage retains exactly one renderer across compatible public selections,
including rebinding before adapter style readiness. Satellite, DEM and coarse
cover source objects survive; no private SDK cache mutation, map pool,
resolution reduction or new playback clock is introduced. Route loading and
callbacks are fenced by selection generation and analysis identity; adapter
frames additionally carry a binding generation. Presentation, camera bearing,
manual ownership, highlights and current-frame proof reset on binding. Cached
imagery/DEM are **not** proof for the new route: unchanged native-detail,
elevation, rendered-road, occlusion and camera-clearance checks must pass again.

A load gap is bounded to 12 seconds, not a supported hidden suspension mode.
It schedules no application presentation/proof RAF and admits no new tile
requests; already-started source metadata initialization may finish (replacing
TileJSON with empty data would corrupt a source). Failure disposes the map.
Explicit off, exit, private/import entry, selected-route withdrawal and fatal
renderer/context loss still hard-dispose. SDK requests already in flight may
complete/cancel; this is not a promise to erase prior network traffic.
Transform calls after disposal cannot issue provider requests.

The existing **16,000 distinct / 60,000 total tile** budget is per map lifetime,
never reset by binding. Exhaustion/fatal failure remains latched across route
switches, including a failed selection followed by a valid one. Explicit off/on
or exit/reentry can start a new lifetime. No cache-size policy changed.

### Same fixed workload, new artifact

Final evidence: **`/tmp/kotr27-nvn4-final-_kl66teo/`** — four complete matrices,
`lifecycle.json` and `reused-A.png`. All four have 26 strict rendered checkpoints.
The lifecycle case uses real native Chrome input, the pinned SDK and the
unchanged public-route-derived synthetic DEM; the screenshot is synthetic,
not provider-geography or marker/HUD acceptance.

Comparison remains **`nvn3-v1`**, against
`/tmp/kotr27-nvn3-final-4ao5x70o/`. The prior dirty artifact
`25fa1acea30fa33feda93dcae4a46dee25f761dabe169c888375da9289043706`
explicitly includes unaccepted .11 HUD. That provenance and the historical
synthetic command-failure uncertainty above remain unchanged.

New built graph:
`bea88d3ba4ee48685273de02b536d7733db235851fe9d25d5516b69303591845`.
Only the app/terrain adapter change in the shipped graph; parked HUD styles,
HTML, focus work and `route-flyover.mjs` remain unchanged. Source SHA256:

| Component | SHA256 |
|---|---|
| App | `5bcf72a06b7872e7a49686c4c02323a88e568da8e62758948993407e0a499f8e` |
| Terrain adapter | `29a2d2c8e47b27934c598a86da79401c7b061fef071a7bef5583029a7025c48e` |
| Browser tests, including separate lifecycle probe | `9e43c211364fd838ea34bd52cd57bf740c180a51b8bd146ced66ceeb49aa5b49` |

Chrome was **158.0.8127.88**, SDK JS hash remains `302ee915…5b2f7`
(full value in the .3 table and every report). Desktop/phone are still
1440×900/375×812, DPR 1. All 11 desktop / 9 phone synthetic DEM hashes match
the accepted surface-v2 bytes exactly. No fixture, timeout, proof, journey,
provider endpoint or cache-default change was used for these comparisons.
Fresh profiles/origins, no warm cache disabling, and independent teardown
remain in effect. Earlier successful development matrices remain at their
unique temporary paths; the bundle above is the final source fingerprint.

### Transfers versus retained renderer work

Each cold/warm journey now creates **one map through A→B→A**, then a second
after explicit exit/reentry; reload creates one more in a new document.
Previously it created four before reload and one afterwards. Native lifecycle
assertions independently check identical map and satellite/DEM/cover objects,
stable map/DOM listener counts, two endpoints/one rider, and at most one
player RAF plus one adapter presentation RAF.

Whole cold+warm workload, source-separated **observed completed CDP bytes**:

| Scene / viewport | Satellite before → after | DEM before → after | Satellite canceled before → after |
|---|---:|---:|---:|
| Provider desktop | 3,946,230 → 3,982,000 | 2,059,993 → 2,059,910 | 33 → 38 |
| Provider phone | 1,829,273 → 1,851,187 | 1,518,825 → 1,518,832 | 11 → 11 |
| Synthetic desktop | 469,497 → 467,516 | 713,564 → 713,564 | 12 → 6 |
| Synthetic phone | 211,967 → 209,986 | 677,472 → 677,472 | 11 → 16 |

Satellite totals remain **unknown**, not those lower bounds: canceled transfers
lack `loadingFinished`. Phone provider has 896 bytes of partial chunk evidence,
not a completed-transfer total. Final pending counts are zero. Request counts,
fresh SDK matches and HTTP-cache response flags remain separate in the JSON.
The real-provider satellite lower bound did **not** decrease overall; small
identity/HTTP-byte differences and one sample cannot establish causal savings.

All A→B→A phases had **no observed provider tile-network requests before or
after**: the existing SDK persistent cache already removed those transfers.
After reuse, switch-B makes 44 desktop / 18 phone satellite transform attempts
and fresh SDK matches, with zero DEM attempts. Return-A makes zero satellite
or DEM attempts. Previously each switch made 53/19 satellite plus one DEM
attempt, satisfied by fresh SDK matches. The same deterministic synthetic
journey shows 44/18 HTTP-cache-served satellite requests on B and none on A,
versus 53/19 plus one DEM on *each* switch before. This is retained-resource
reuse, not a claim that new visible terrain downloads nothing.

Readiness and decode/render remain separate. Provider observations:

| Viewport / phase | Strict usable imagery ms before → after | Page bitmap calls before → after | Render-method wall ms before → after |
|---|---:|---:|---:|
| Desktop cold B / A | 272 / 446 → 305 / 258 | 54 / 54 → 44 / 0 | 27 / 32 → 44 / 20 |
| Desktop warm B / A | 662 / 442 → 281 / 252 | 54 / 54 → 44 / 0 | 30 / 32 → 29 / 17 |
| Phone cold B / A | 479 / 246 → 301 / 255 | 20 / 20 → 18 / 0 | 21 / 21 → 21 / 12 |
| Phone warm B / A | 256 / 243 → 284 / 240 | 20 / 20 → 18 / 0 | 21 / 18 → 19 / 9 |

Across *all* provider action windows, desktop cold/warm TaskDuration was
2451/2322 ms versus 1641/1359 before; phone 1970/1687 versus 1128/972.
New render-method wall sums were 1161/1185 and 834/735 ms. Page bitmap async
wall sums were 1437/1645 ms over 454/461 calls desktop, and 747/866 over
179/180 calls phone. Thus fewer creations/decodes at route switching do **not**
establish a whole-workload CPU or latency improvement. Single-run variability,
pending HUD, instrumentation and all .3 worker/GPU/source-attribution/memory
limitations still apply. No performance threshold or release promise is inferred.

### Actual validation and remaining unrelated blockers

```sh
node --test tests/route-flyover.mjs tests/route-playback.mjs
# 55 passed; includes pre-style binding, stale callbacks, finite non-resettable budget.
node --test --test-name-pattern='built public renderer reuse' tests/rider-home.mjs
# 1 passed: pre-style A-B-A, delayed success/failure, all four views, trusted
# play/pause, source/listener/frame ownership, off/re-enable, real context loss,
# fatal latch through failed selection, and exit. Off observed zero new tile requests.
KOTR_CACHE_MEASURE=synthetic node --test --test-name-pattern='cache journey baseline synthetic' tests/rider-home.mjs
KOTR_CACHE_MEASURE=provider node --test --test-name-pattern='cache journey baseline provider' tests/rider-home.mjs
# Final source: 2 + 2 passed, no stalled checkpoint/retry.
node --test --test-name-pattern='cache journey synthetic DEM|cache journey accounting|detail settlement observer' tests/rider-home.mjs
# 3 passed.
node --test --test-name-pattern='native Chrome packaged controls|native focus refresh|native same-preset|native Chrome real WebGL|native rendered road proof' tests/route-flyover-browser.mjs
# 5 passed: legacy adapter, real input/focus, native renderer/proof and context failure.
node --test --test-name-pattern='built public terrain → private → public|built Relive rejects stale import|built Relive library' tests/ride-relive-browser.mjs
# 3 passed; private/import entry disposed before parsing, zero new provider tiles.
node --test --test-name-pattern='built four viewpoints|built root live Chrome|built root refuses malformed|built unavailable UX: Brentha|built transactional scrub' tests/rider-home.mjs
# Four-view desktop/phone, malformed/failed routes, Brentha and scrub: 6 passed.
# Root live case: old remount assertion updated for reuse; desktop then passes,
# phone still fails its pre-existing landscape-height requirement (below).
node --test tests/offline-packs.mjs
# 10 passed, 1 baseline failure (below); no expectation weakened.
node --check prototypes/rider-first/app.mjs
node --check js/route-terrain-view.mjs
node --check tests/rider-home.mjs
git diff --check
```

Two failures were independently reproduced against the supplied **pre-.4**
app/test snapshots and HEAD terrain adapter using bounded Node module-load
hooks in disposable served/build fixtures, without changing checkout bytes:

- `tests/offline-packs.mjs:401`, `opt-in → truly disconnected…`: expected
  cockpit seconds `0`, actual `100.8263195497712`, identical before/after.
  Existing section/trial expectation conflicts with the retained steady UI.
- `tests/rider-home.mjs:3613`, `built root live Chrome…`: phone landscape
  height `343.671875` is below `812/2`, with identical bounding boxes
  before/after. This is retained parked HUD/layout work, not waived or fixed.

The first new lifecycle-probe run incorrectly counted nested SDK RAF calls as
adapter-owned; immediate-caller attribution corrected the probe, then it passed.
An initial unit regression caught duplicate initial camera painting; the
duplicate call was removed, not the assertion. These are retained validation
history, not hidden passes. Nonprogress recovery **0/2**.

Parked .9 rendered-bob and .11 HUD/focus changes and their acceptance blockers
remain unchanged/unaccepted. The unrelated comparison timeout was not pursued.
No independent review or release acceptance is claimed here; changes remain
uncommitted for fresh review. No discovered-bead writes or model-selection
errors occurred.

## Current Chrome DevTools MCP evidence — parent, approximately 12:00 UTC

**Provenance:** the native parent performed these operations through the actual
Chrome DevTools MCP connector and supplied this bounded evidence handoff on
2026-11-25. This child records that evidence; it did not execute or reconstruct
the MCP session and does not claim an independent review.

### Packaged artifact, ownership and readiness

- Parent built the release with `build('.', temp/kotr27)` and served it using
  Python's standard-library HTTP server on `127.0.0.1:48127`. The initial
  readiness curl raced startup and returned exit 7; the next returned HTTP 200.
  The initial connection failure is not represented as a successful check.
- MCP `new_page` used isolated context `kotr27-800-12-mcp`. Owned page IDs were
  **2, 3 and 4**; initial page 1 was not owned or closed. Reported Chrome UA:
  **158.0.0.0 on macOS**.
- Navigated the approved actual **D3L, D1 and D4L current-revision URLs** in the
  packaged release. Shared session module:
  `route-session.fd7e86c3fc1ae6dc69ef976a.mjs`.
- Before Enable, the measured remote-resource count was **zero for each route**.
  Existing automated local-import/replay checks separately cover private tracks;
  this public-route MCP observation is not substituted for those privacy tests.

### Actual operations and outcomes

**D3L — steep/bendy representative route**

1. At approximately **31,578.896 m**, MCP `evaluate_script` invoked the four
   camera buttons through DOM clicks. Follow, Overview/Bird's-eye, Side and
   Cinematic preserved shared distance and `estimatedRide`.
2. Native MCP `press_key` ArrowRight advanced the seek by exactly **100 m**, to
   approximately **31,678.896 m**. Native MCP `click` on Follow selected
   `follow`, paused, without changing that selected position.
3. MCP `emulate` selected **375×850 mobile/touch**. It caused navigation/reload:
   old snapshot UIDs and page globals became invalid. The parent refreshed
   the MCP snapshot and imported the current session module before continuing.
   This context replacement was handled as harness lifecycle, not called a
   product failure.
4. Native MCP `click` on Enable loaded the **real Mapbox GL 2.15 SDK and real
   satellite/DEM tiles**, with successful tile HTTP 200 responses and observed
   Mapbox session/events requests. The provider IP/region disclosure was
   already visible before opt-in. These were not synthetic raster responses.
5. At actual document width **375 px**, terrain reached `ready`, with exactly
   **one canvas** and rider opacity **1**. All four presets remained `ready`
   at **31,678.896 m**, with unchanged shared position.
6. An inline MCP screenshot visibly showed textured mountain terrain, the
   orange winding route, centered white-ring rider and north compass. No
   screenshot file was saved: a requested session-folder snapshot destination
   was rejected by the connector's workspace policy, and was not retried or
   bypassed. The parent used inline snapshots.
7. Cinematic playback at animation rate **2×** advanced shared distance from
   **31,678.896 m to 32,703.637076 m**, then paused, retaining Cinematic and a
   ready terrain state.
8. A subsequent native map ArrowLeft check encountered the safety fallback:
   **“Imagery, elevation or an unobstructed rider view could not be verified.”**
   Status became `unavailable`, canvas count became **0**, and exact distance
   **32,703.637076 m** was preserved. The linked briefing seek remained enabled
   and its fallback link present. No automatic retry followed.

That last observation is an explicit fallback outcome, **not an MCP manual
drag/Return-to-rider PASS**. Native manual gesture/Return evidence remains the
separate automated Chrome check, which targets the actual unobstructed canvas.
The provider-view failure was not hidden, converted into a continuously
successful terrain claim, or used to infer a new route position.

**D1 and D4L — additional route/long-route coverage**

| Actual route | Shared selected distance | Real-provider outcome after opt-in |
| --- | ---: | --- |
| D1 | 9,839.602946 m | Follow, Overview, Side and Cinematic each `ready`; exact distance unchanged |
| D4L | 42,610.680486 m | Follow, Overview, Side and Cinematic each `ready`; exact distance unchanged |

Together these are **12 real-provider MCP camera-state checks** across three
approved current routes, complementing—not relabeling—the earlier **12
synthetic-raster real-WebGL frame probes**. They do not certify every geographic
location, every provider failure, or physical-device performance.

Reduced-motion evidence remains the existing native Chrome automated test;
no MCP reduced-motion emulation capability or journey is claimed. Source/model
distinctions, D4S solver-unavailable behavior and private replay/gap invariants
remain supported by the existing focused/native regression evidence below.
Safari and fullscreen remain expressly deferred/unverified.

### Cleanup and review handoff

The parent closed only owned MCP pages **2/3/4**, leaving page 1, and stopped
the owned temporary server. Temporary-artifact removal remains parent-owned;
completion of that removal was not included in this handoff. The parent made
no source edits for these MCP checks. No connector-policy bypass, publication,
settings change, Beads write, staging, commit or closure is claimed.

Under the current explicit Chrome-only scope, there is **no remaining
implementer-identified mandatory blocker**. The actual live-provider fallback
and historical browser failures remain visible evidence for the fresh
independent reviewer, who must assess the diff and acceptance evidence rather
than treating this handoff as PASS.

Automated commands/results at the preceding MCP documentation handoff
(superseded by the corrective results above):

```
node --test tests/route-flyover-browser.mjs tests/route-flyover.mjs tests/route-playback.mjs
node --test tests/release.mjs
node --test --test-name-pattern='quota abort|recorded replay: native upload' tests/local-routes-browser.mjs
```

Respectively: **23 passed, 0 failed, 1 explicitly deferred fullscreen check**;
**3/3 passed**; **2/2 passed**. Earlier broader packaged regressions were
**39/39 passed**, and the camera/model/briefing/replay/time unit group was
**50/50 passed**. Those remain their actual latest runs, not new runs or
cross-browser certification. That documentation-only handoff edited this
evidence document and ran `git --no-pager diff --check`.

## Integration and behavior

The approved organizer route's pinned analysis drives the optional flyover in
Explore. Follow, Overview/Bird's-eye, Side and Cinematic consume the existing
document-wide playback snapshots. There is no second distance/time integrator.
Camera changes pause without seeking or recomputing model/recording projections.
`play({preserveCamera:true})` retains an explicitly chosen job; the default
preserves legacy behavior. D4S's solver-unavailable state remains unavailable.

The panel explains online Mapbox disclosure before Enable, all four jobs,
fullscreen, speed, reset, distance seeking, scoped shortcuts and optional
pitch/zoom/side controls. Native map manipulation pauses playback and labels
manual exploration; Return to rider restores Follow. North compass, view
bearing, source start/finish and rider markers distinguish orientation from
route progress. Local/private or unsupported analyses cannot enable this view.

Necessary architecture adaptation: the example's authored Semonzo coordinates,
ridge choreography and retry/promotion machinery cannot describe arbitrary
revision-bound routes. The new modules use generic route-distance chords and
bounded camera poses, retaining the existing pinned SDK's actual raster-cover
check and the legacy mesh-pick/marker-registration approach. The example player
is otherwise retained. A shared disposer prevents overlapping official/example
maps; leaving the example stops its map, with explicit Retry on return.

The map is lazy, with no route-wide prefetch. Limits per activation:

- 2,048 rendered route vertices; exact shared rider position is not decimated.
- 5 Hz moving camera updates, immediate paused commands.
- Four parallel SDK image requests; previous concurrency restored on disposal.
- 32 cached tiles per source, 240 tile requests, zoom at most 13, pitch at most 55°.
- Four-million-pixel frame-size gate, 12-second startup deadline, 2.5-second
  continuous coverage-loss deadline.
- One map/canvas; hidden tabs dispose it and require explicit re-enabling.

A coarse cover from the **same** imagery source preserves oblique texture
coverage; no second provider or canvas. Actual drawn imagery, local rendered
route, GPX/DEM agreement, mesh picking, rider opacity, registration and frame
margin gate reveal. Unverified frames are hidden and end in an explicit linked
2D/profile fallback, not a blank frame or automatic retry loop. SDK failure can
be retried only through another explicit Enable.

## Earlier automated validation — historical commands and outcomes

Combined focused command at that stage:

```
node --test tests/route-flyover.mjs tests/route-flyover-browser.mjs tests/route-playback.mjs tests/route-briefing.mjs tests/recorded-replay.mjs tests/route-time.mjs
```

**51 passed, 1 failed (native fullscreen; details below), 52 total.**

- All seven actual approved analyses: camera/state invariants at start,
  steepest window, quarter/middle/90%/finish; exact model/source projections;
  explicit unsupported/private/revision mismatch gates.
- Native installed Chrome **158.0.8127.88**, macOS, existing headless CDP
  harness, packaged `/kotr27/` artifact, fresh isolated profiles.
- 375px, reduced motion, rapid camera controls, native keyboard and touch
  camera selection; no provider requests before opt-in; denied SDK produces
  linked fallback without changing distance.
- Real pinned Mapbox GL 2.15 WebGL, with **synthetic local provider rasters**,
  not real geographic DEM/satellite qualification. Actual D1, D3L and D4L
  geometry at mid-route, four jobs each: all 12 frame/registration/road/imagery
  checks succeeded. Independent GL pixel sampling found over 96% fixture
  imagery and visible orange route pixels in the targeted frames.
- Native mouse drag was observed after the SDK's gesture frame, then Return
  to rider retained position. Injected missing DEM and mesh occlusion ended
  in explicit fallback. The corrective diagnostic run described below also
  completed native cinematic motion, background disposal/no automatic resume,
  explicit re-enable and context-loss fallback, independently of fullscreen.

Final regression command:

```
node --test tests/release.mjs tests/route-briefing-browser.mjs tests/local-routes.mjs tests/local-routes-browser.mjs
```

**39/39 passed.** Includes allowlisted deterministic builds and transitive
fingerprints, release lifecycle, 320/375/1280px linked briefings, all seven
routes, native private GPX/FIT imports, timestamp/spatial gaps, recording
navigation, source-time preservation, no external private centers, storage
denials and cross-tab deletion. Build tests write disposable artifacts outside
the source root and preserve private intake.

`node --check` on both changed classic scripts, three new modules, site shell
and build tool passed. `git diff --check` passed.

Earlier failures were retained as failures until corrected: an oblique
imagery-cover gap led to the same-source coarse-cover correction; release
expectations were updated for the actual new dependency graph; native gesture
assertions now wait for the SDK gesture frame rather than asserting before it.
No acceptance criteria were weakened.

## Historical browser blockers — superseded by the current explicit deferrals

1. **Safari execution unavailable, not a product PASS.**
   `/usr/bin/safaridriver --version` returned
   `Included with Safari 27.2 (21625.2.8.18.4)`.
   Started `/usr/bin/safaridriver --port 48112`, then requested
   `POST /session` with Safari capabilities using curl's 20-second deadline.
   It timed out with zero response bytes and no session ID. A read-only
   `GET /status` returned `ready:true`; `GET /sessions` was unsupported.
   Neither proved a usable session or the outcome of the original creation.
   The owned driver process was stopped; no blind second creation, settings
   change or permission bypass occurred. The caller/operator must reconcile
   Safari's automation availability. The caller subsequently authorized the
   longer diagnostic attempt below; that attempt returned a definitive session
   creation failure. Safari task journeys remain unverified.
2. **Historical headless Chrome fullscreen rejection — now operator-deferred.**
   The native mouse click hit `flyover-fullscreen`, focused that button, and
   the API reported `document.fullscreenEnabled === true`, but no fullscreen
   element appeared and the UI reported “Fullscreen unavailable in this
   browser. All controls remain available here.” The targeted rerun retained
   the failure with those diagnostics. The corrective run below captured the
   actual rejection, `TypeError: not granted`, with trusted input, active user
   activation and a connected, correct element. No activation/connectivity
   defect was found. The caller/operator must disposition this native denial
   before fullscreen qualification; no settings or alternative browser harness
   were substituted. Moving/background/context-loss checks are now complete.

At that stage no live geographic provider, physical-device, Safari, or
production-origin qualification was claimed. The parent-supplied live-provider
MCP observations above are later evidence, not retroactive passes for these
earlier runs. The independent reviewer still owns acceptance.
No discovered beads were created (Beads writes were explicitly forbidden).
Nonprogress recovery allowance remains **0/2**: corrections above produced
specific progress; the outstanding availability failures were diagnosed and
suspended, not bypassed.

## Historical differential diagnostic pass (09:42–09:44 UTC)

Only `tests/route-flyover-browser.mjs` and this evidence document changed in
this pass. Production code was not changed to evade an availability failure.
The test records the trusted click in capture phase, activation/connectivity
immediately before invoking the actual native API, and the rejected exception.
It retains the native fullscreen assertion at the end, allowing independent
motion/background/context-loss assertions to run even if fullscreen fails.

### Chrome command and result

```
node --test --test-name-pattern='real WebGL' tests/route-flyover-browser.mjs
```

**1 test failed; no overall PASS.** All 12 representative-route camera/frame
checks passed again. Native fullscreen evidence:

```
click: isTrusted=true; target=currentTarget=flyover-fullscreen;
       connected=true; userActivation.isActive=true; hasBeenActive=true
invocation: id=route-flyover; tag=SECTION; connected=true; sameRoot=true;
            activeDocument=true; document.hidden=false; fullscreenEnabled=true;
            userActivation.isActive=true; hasBeenActive=true
rejection: name=TypeError; message="not granted"; fullscreenElement=null
```

This rules out the proposed lost-activation and detached/incorrect-target
hypotheses for the observed failure. It establishes an actual browser refusal,
not its underlying OS/harness policy reason. No further fullscreen attempt or
permission bypass was made after capturing this denial.

Independently completed in that same native run:

- Cinematic playback advanced the shared distance by more than ten metres
  while retaining Cinematic; pause/seek restored the exact selected distance.
- Activating a fresh `about:blank` target made the route tab genuinely hidden.
  Its sole canvas was disposed and route distance stayed unchanged.
- Closing only that owned target restored visibility without automatic 3D
  resume. Explicit Enable produced a ready frame again.
- Injected WebGL context loss disposed the canvas, retained distance and
  produced the explicit linked fallback.

### Safari commands and result

Before the fresh attempt, `curl --silent --show-error --max-time 5
http://127.0.0.1:48112/status` failed with connection refused (curl exit 7).
Read-only `ps` inspection confirmed no old safaridriver process; a transient
`--help` process was separately rechecked and was gone. No live old endpoint
or owned session remained. The 50 foreign and 11 private hashes matched.

Exactly one fresh driver and session request were made:

```
/usr/bin/safaridriver --port 48112 --diagnose
curl --silent --show-error --max-time 120 \
  -H 'Content-Type: application/json' \
  -d '{"capabilities":{"alwaysMatch":{"browserName":"safari"}}}' \
  -w '\nHTTP %{http_code}; elapsed %{time_total}s\n' \
  http://127.0.0.1:48112/session
```

Response at **30.009091 seconds: HTTP 500**, not the client's 120-second
timeout. Curl exited 0 because it successfully received the HTTP response;
**session creation failed**:

```
error: "session not created"
message: "Could not create a session: The session timed out while connecting
to a Safari instance. The following asynchronous operation timed out:
Request creation of a new automation session"
```

The owned native diagnostic file
`~/Library/Logs/com.apple.WebDriver/safaridriver.28735.sgojay.txt`
records the POST at `09:42:37.477` and the HTTP 500 at `09:43:07.485`.
`GET /status` subsequently returned HTTP 200 / `ready:true`; that is a driver
status, not a Safari session. No session ID, disabled-automation error or
interactive prompt was reported in the diagnostics.

`ps -p 28735 -o pid=,ppid=,etime=,command=` and
`lsof -nP -a -p 28735 -iTCP:48112 -sTCP:LISTEN` identified the owned
WebDriver HTTPService XPC PID matching the diagnostic log and loopback port.
The driver tool session `safari12long` was stopped normally. Afterwards the
endpoint again refused connections and PID 28735 no longer existed. No Safari
application, other driver's session, or shared process was killed.

Required disposition is now concrete: resolve Safari's automation-session
startup/connection failure and Chrome's fullscreen refusal in the existing
native environment. If Safari displays an authorization prompt, the operator
must handle it directly. The evidence does **not** establish a particular
disabled setting, so no setting change is prescribed or applied. Original
task testing remains authorized; this is an observed environment blocker, not
a new request for testing consent.

Nonprogress allowance remains **0/2**: the authorized diagnostic approach
produced a precise Chrome rejection, completed three previously unreached
native checks, and replaced Safari's unknown HTTP outcome with a definitive
internal startup timeout. Availability criteria remain unmet; no PASS,
commit, closure, model/tool fallback or blind retry is claimed.

Final checks after the diagnostic-only edit:

```
node --test tests/route-flyover.mjs tests/route-playback.mjs tests/route-briefing.mjs tests/recorded-replay.mjs tests/route-time.mjs
node --test --test-name-pattern='native Chrome packaged controls' tests/route-flyover-browser.mjs
node --check tests/route-flyover-browser.mjs
git --no-pager diff --check
git --no-pager diff --cached --exit-code
git --no-pager log -1 --format='%h'
git branch --show-current
```

Results respectively: **50/50 passed; 1/1 passed; syntax passed; whitespace
passed; empty index unchanged; `7f227ca`; `epic/kotr27-800`.** These commands
did not repeat the rejected fullscreen call. All 50 protected foreign and
11 private SHA-256 hashes still match the supplied baseline. The earlier
39/39 packaged regressions remain the latest run of those unchanged production
paths; they were not redundantly rerun for this test/documentation-only edit.

## Historical bounded follow-up and fullscreen deferral (after 11:42 UTC)

The operator confirmed Safari's **Allow Remote Automation is already enabled**.
It was not toggled, questioned again, or treated as a new consent prerequisite.
During this follow-up the operator separately deferred native fullscreen
qualification, explicitly permitting later bugfixing. Fullscreen remains
implemented with its error fallback, **UNVERIFIED / DEFERRED**, not a PASS.
No further fullscreen request or visible Chrome launch was made after that
disposition.

### Accurate test separation

`tests/browser.mjs` now has a narrowly scoped `{headless = true}` option.
Default callers receive the identical existing startup flags and isolated
profile/owned-process cleanup. The opt-in qualification test selects
`headless:false`: a normal visible installed Chrome, no permission overrides
or CDP grants. It records real click activation/connectivity, API rejection,
browser version and native window bounds/state, and retains the assertion that
`document.fullscreenElement.id` must actually equal `route-flyover`.

Future optional command (**not run in this pass**):

```
KOTR_FLYOVER_FULLSCREEN=1 node --test --test-name-pattern='native visible Chrome fullscreen' tests/route-flyover-browser.mjs
```

Without that opt-in, the separate check is explicitly skipped with
`DEFERRED / UNVERIFIED by operator; not a product PASS`. The mandatory camera,
progress, manual, privacy and fallback checks do not invoke fullscreen.
The prior `TypeError: not granted` is evidence about the **headless** harness,
not proof that visible native Chrome cannot provide fullscreen.

An initial non-fullscreen rerun returned 22 passed, 1 failed, 1 deferred:
the D4L native drag did not enter Manual before the assertion deadline.
The old gesture aimed at the rider's DOM marker in the canvas center. The
harness now waits for scrolled layout to settle, selects empty map space,
asserts the actual hit-tested element is the canvas, and records native/SDK
gesture events on failure. The unchanged Manual and return-to-rider assertions
then passed. This changes the input target/readiness, not product behavior or
an acceptance threshold; the earlier failure is not labeled a pass.

Actual final commands:

```
node --test tests/route-flyover-browser.mjs tests/route-flyover.mjs tests/route-playback.mjs
node --test tests/release.mjs
node --test --test-name-pattern='quota abort|recorded replay: native upload' tests/local-routes-browser.mjs
node --check tests/browser.mjs
node --check tests/route-flyover-browser.mjs
git --no-pager diff --check
```

Results: **23 passed, 0 failed, 1 explicitly deferred fullscreen check**;
**3/3 release tests passed**; **2/2 selected native privacy/replay tests passed**;
syntax and whitespace checks passed. All 12 actual-route/synthetic-raster frame
checks, native drag/Return, cinematic advancement, hidden-tab disposal,
explicit re-enable and context-loss fallback completed. No real geographic
DEM/satellite or physical-device qualification is implied.

### Safari differential diagnosis: no unchanged session retry

Read only the known owned log:
`~/Library/Logs/com.apple.WebDriver/safaridriver.28735.sgojay.txt`.
It contains the same 30-second automation-session handoff timeout, with no
additional application error or permission denial. The old loopback endpoint
still refused connections:

```
curl --silent --show-error --max-time 5 http://127.0.0.1:48112/status
/usr/bin/safaridriver --version
sw_vers
launchctl managername
launchctl manageruid
stat -f '%Su' /dev/console
```

Results: curl exit 7 / connection refused; Safari driver
`27.2 (21625.2.8.18.4)`; macOS `26.7.3 (25G342)`; `Aqua`; UID `502`;
console user `eric.bowman`. Targeted read-only `ps` process names/start times
and application `Info.plist` fields showed Safari PID **19168**, started
2026-11-24 22:02:53, using the same cryptex Safari **27.2 / 21625.2.8.18.4**.
No driver/service from the prior attempt remained.

The following AppKit query reads launch-state metadata, not Safari Apple
Events, tabs, history or page contents:

```
osascript -l JavaScript -e 'ObjC.import("AppKit"); var apps=$.NSWorkspace.sharedWorkspace.runningApplications; var result=[]; for (var i=0;i<apps.count;i++){var a=apps.objectAtIndex(i); if(ObjC.unwrap(a.bundleIdentifier)==="com.apple.Safari") result.push({pid:Number(a.processIdentifier),finishedLaunching:Boolean(a.isFinishedLaunching),active:Boolean(a.active),hidden:Boolean(a.hidden),terminated:Boolean(a.terminated),bundleURL:ObjC.unwrap(a.bundleURL.path)});} JSON.stringify(result);'
```

It returned PID 19168, `finishedLaunching:true`, `active:false`,
`hidden:false`, `terminated:false`, with the expected installed Safari path.
Thus this is not an absent/unlaunched app, a driver/app version mismatch, or
an obvious non-Aqua execution context. The precise remaining Safari handshake
cause is **not established** by these non-private observations. No
operator-free changed-context hypothesis was established; consequently no
new driver or identical session POST was started.

**Narrow prerequisite:** bring the already-running Safari to the foreground,
finish/dismiss any visible blocking startup/modal dialog if present, and leave
it foreground for the next bounded handoff test. Report whether a dialog was
present. This tests the remaining foreground/modal handoff hypothesis against
the observed background-but-launched app and the driver's timed-out request;
it is not a claim that a dialog exists or foregrounding is a proven fix.
Do not toggle the already-enabled setting, close user tabs, or restart Safari.
That operator-supplied context change would justify a differential retry;
without it, repeating the unchanged request would not add evidence.

Safari qualification remains the concrete mandatory blocker; fullscreen no
longer blocks acceptance under the explicit disposition. Count this unresolved
Safari differential investigation as **1/2 cumulative nonprogress recovery
attempts**, conservatively: the native Safari acceptance gap did not decrease.
The successful Chrome suite does not reset that count. No further recovery
cycle was spent on fullscreen.

This pass changes only `tests/browser.mjs`,
`tests/route-flyover-browser.mjs`, and this document. All original production
edits remain unchanged from the parent's blocked baseline; 50 foreign and
11 private hashes, HEAD `7f227ca`, branch `epic/kotr27-800` and the empty index
are preserved. No Beads writes, commit, closure or discovered task.

## Historical final owned Safari attempt after routine focus (11:51–11:53 UTC)

The caller focused the existing Safari using normal `open -a Safari`.
The initial app-state read no longer showed it active, so this implementer also
used the same ordinary focus command—no human ceremony, permission change,
restart, tab inspection or shared-process termination was necessary.
AppKit then reported `frontmostBundle: com.apple.Safari`, PID 19168,
`isActive:true`, `finishedLaunching:true`, `isHidden:false`,
`isTerminated:false`.

The previous driver PID/service and endpoint were absent. Started exactly one
owned driver:

```
/usr/bin/safaridriver --port 48112 --diagnose
```

The first curl invocation raced listener startup and failed to connect:
curl exit 7, HTTP 000, elapsed 0.000378 seconds. It delivered no HTTP request.
A read-only `GET /status` then returned HTTP 200 / `ready:true`, identifying
owned launcher PID **62004** and HTTPService PID **62080**. Only after that
reconciliation was the sole delivered session POST sent:

```
curl --silent --show-error --max-time 120 \
  -H 'Content-Type: application/json' \
  -d '{"capabilities":{"alwaysMatch":{"browserName":"safari"}}}' \
  -w '\nHTTP %{http_code}; elapsed %{time_total}s\n' \
  http://127.0.0.1:48112/session
```

**Evidence limitation:** the non-private foreground metadata query immediately
before this POST reported another application (`com.p5sys.jump.mac.viewer`),
not Safari. Safari had been focused successfully but did not retain foreground.
This attempt therefore does **not** establish the result of a sustained-
foreground experiment. The request was delivered once; there was no additional
refocus-and-create loop after this observation.

Actual response: **HTTP 500 at 30.189771 seconds**, error `session not created`:

```
Could not create a session: The session timed out while connecting to a
Safari instance. The following asynchronous operation timed out:
Request creation of a new automation session
```

The owned native log
`~/Library/Logs/com.apple.WebDriver/safaridriver.62080.srthjp.txt`
records exactly **one** POST at `11:52:33.724`, then HTTP 500 at
`11:53:03.908`. There was no session ID, explicit permission denial or reported
dialog. No native Safari route/camera/control/fallback journey could run.
This is not a product PASS, nor evidence that the already-enabled Remote
Automation setting should be toggled.

Stopped tool session `safari12foreground`. Afterwards:

```
ps -p 62004,62080 -o pid=,command=
curl --silent --show-error --max-time 5 http://127.0.0.1:48112/status
```

returned no owned processes and connection refused, respectively. Shared Safari
and every user window/tab were untouched. No Safari driver remains from this
attempt.

**Scoped STOP: cumulative nonprogress recovery 2/2 exhausted.** The same internal
timeout remains and Safari qualification is still mandatory. Do not repeat
session creation or request another routine focus action as though it were a
permission prerequisite. The parent must retain this concrete unfinished
criterion when deciding subsequent scope; no acceptance deferral for Safari
has been granted. Fullscreen alone remains expressly deferred/unverified.

This final attempt changes only this evidence document. The latest mandatory
Chrome/model run remains 23 passed, 0 failed, 1 operator-deferred fullscreen
check; release 3/3 and targeted privacy/replay 2/2 results remain unchanged.
All original production edits, 50 foreign and 11 private hashes, HEAD
`7f227ca`, branch `epic/kotr27-800`, and empty index were reverified unchanged.
No Beads writes, staging, commit, closure or discovered task.
