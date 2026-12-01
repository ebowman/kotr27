# Journey-progress HUD · kotr27-nvn.11

## Current disposition and scrub integration correction (2026-12-01)

**Uncommitted, awaiting another fresh independent review.** At 11:49Z the user
approved treating only the historical unreproduced comparison timeout as a
**disclosed limitation**, rather than requiring its root cause before release.
Its cause is still unknown; no repair is claimed, and the failures below remain
evidence. Fresh independent review and integration must pass; every new failure
still blocks. Recovery remains **2/2 plus the one approved extra diagnostic
consumed**, not reset. This correction addresses a new demonstrated integration
gap, not another historical-timeout diagnostic.

Fresh reviewer `e3dceb81` reported **99 passes / 2 failures**: both desktop and
phone transactional scrub cases stopped at the obsolete assertion requiring
visible native terrain on every render. That rejected the independently accepted
`.9` truthful current-SVG handoff during missing native route ink. The reviewer
also observed the comparison journey pass once in 68.32s; this is not a timeout
root-cause finding. Independent review evidence:
`/tmp/kotr27-nvn11-review-20261201-fresh/`.

The correction changes only `tests/rider-home.mjs` and this document:

- Reuses `observeBobPixels`, with an optional read-only composition callback;
  its existing WebGL pixel readback, actual SVG path/CTM rasterization and
  composed marker hit testing are unchanged. Existing marker tests keep their
  default behavior. Accepted application/renderer/camera source is untouched.
- Checks every observed native-render and owner-RAF scrub composition: supported
  current route identity/geometry, exact presented/profile/map distance, visible
  marker, actual route ink within the unchanged **1.5 CSS px**, and enabled,
  hit-testable viewpoint/zoom controls. Native drawn-route identity must match.
  Loading/unsupported/blank/stale/occluded samples cannot pass as a fallback.
  Both native and SVG surfaces must actually occur. Negative controls reject
  wrong identity/distance, hidden/missing ink, loading, unusable controls and
  1.5001px error. Existing viewpoint/zoom and accounting assertions remain.
- Raw failed-native draws are retained, not discarded or relabelled successes.
  Pixel readback is primed before arming assertions. The scrub observation window
  pauses only while the deliberately opened optional Experiment sheet configures
  coast, resuming after its dismissal **before** the next pointerdown. Full raw
  pixel/composition evidence includes that sheet interval; an intentionally
  covering secondary sheet is not misrepresented as a presented scrub surface.
- No route/back, seek/cancel, hidden-tab, native-range or enlarged-text tail was
  removed. Both complete tests now reached and passed all those formerly
  unexecuted tails, including stale pointer-release fences and clock cancellation.

One focused execution after the meaningful correction, no retry:

```sh
node --check tests/rider-home.mjs
git --no-pager diff --check -- tests/rider-home.mjs
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn11-scrub-surfaces-20261201-correction node --test --test-name-pattern='^built transactional scrub (1440|375):' tests/rider-home.mjs
# 2 passed / 0 failed; desktop 9.95s, phone 7.81s, suite 17.92s.
```

Desktop: **129** checked compositions (93 native / 36 SVG), with **15** raw native
missing/misaligned-ink draws retained. Phone: **178** (149 native / 29 SVG), with
**12** such raw native draws retained. Every checked composition matched current
geometry/distance, had usable controls, and was within **0.708px** of route ink.
Both tails ended at 9 seeks / 14 comparison clears, with no browser JS exception.
The evidence directory contains `scrub-{1440,375}-surfaces.json` and new initial,
preview and 200%-text screenshots. Desktop/phone preview and enlarged-phone
controls screenshots were inspected: the visible marker is above the compact
HUD; enlarged paired values and controls remain readable in the scrolling flow.

No new concrete failure was observed in this focused run; this is implementer
evidence, **not** independent PASS or complete integration qualification. The
historical half-screen proxy remains false (343.67 < 406); current 40% section
checks and actual visual evidence support usability, not a claim that the old
threshold passed. No offline test resolution, Safari/physical-device qualification
or new replay-suite result is claimed. No task/index/commit/closure writes.

## Historical approved paired diagnostic (2026-12-01, before disposition)

**Outcome at that time: BLOCKED, uncommitted; timeout cause unknown.** The
explicitly approved extra diagnostic was consumed once, with one pre-HUD run
and one candidate run. Both passed; neither reproduced the historical failure,
so neither establishes a fix. No implementation or harness change is justified
by this result. The Details keyboard correction remains the one resolved review
blocker; comparison reliability remains the one unresolved blocker. Historical
nonprogress recovery remains **2/2 consumed**, plus this one authorized extra
attempt. No further browser run or speculative correction followed it.

### Reproducible source and execution evidence

Evidence root: `/tmp/kotr27-nvn11-paired-20261201-C0vzw1/`.
Temporary diagnostic tools: `/tmp/kotr27-nvn11-pair-tools-20261201/`.
`provenance.json`, per-member `source-hashes.json` / `build-hashes.json`, original
and instrumented harness copies, `test-output.txt`, and `analysis.json` retain
the exact inputs and observations. Each of eight `browser-N/` directories has
CDP command/response records, lifecycle/network/resource records, a CPU profile,
timeline trace, browser version and completion summary.

- Baseline: accepted HEAD `bf561e7ac735fc24dcdc7acbe90e2a3a691226a8`,
  including accepted renderer/cache/marker changes, **not** historical `2dcac7a`.
  Candidate: current pending HUD against that HEAD. Incoming full diff SHA-256
  `f7ac6f418c2073d84f238e6981402c2bb1b464118fb3b6234ec2b7424c2109b4`.
- Separate public-source snapshots and each snapshot's unchanged repository
  `build()` produced isolated actual built roots. Only copied browser harnesses
  were instrumented. No source overwrite, new Git worktree, private intake,
  user-browser connection, command-timeout increase or assertion edit occurred.
  Corresponding comparison tests retain their existing UI-navigation/layout
  differences; these are not claimed to be byte-identical workloads.
- Pre-HUD source/output graph SHA-256:
  `4bae0f63f6cba41586230bad543709d4fde473b930392b6e83a9fd04c78b06b1` /
  `5f8dd30aef760314ff6128d48ace21d6e5d54fbc2be336e02fd66707f285997f`.
  Candidate source/output:
  `b29e52a89274c6c1575f4f9c859edfa5bd991e55f00057dcdbfa36059a94c611` /
  `ec881b22383732fba019ec9888a6ec25190d33e3be065c43aabf1e418767add6`.
- Node `v26.10.0`, isolated Chrome `158.0.8127.88`, Darwin. All four terrain
  instances loaded pinned Mapbox GL JS `v2.15.0`, 985,978 bytes, SHA-256
  `302ee91531bc123693caa52eb74f71a2fb9ff61311f54d59ec3c04325dc5b2f7`.

```sh
node --check /tmp/kotr27-nvn11-pair-tools-20261201/observe.mjs
node --check /tmp/kotr27-nvn11-pair-tools-20261201/run.mjs
node /tmp/kotr27-nvn11-pair-tools-20261201/run.mjs
# Exactly once per member:
# node --test --test-name-pattern=^built baseline: <snapshot>/tests/rider-home.mjs
# KOTR_INTEGRATION_BUILD=<member-build>; isolated evidence/observer enabled.
# Pre-HUD: 1 passed, 56.97s test / 59.15s suite.
# Candidate: 1 passed, 57.51s test / 60.18s suite. Neither retried.
```

### What the capture does and does not establish

All 2,628 sent CDP commands received responses with live matching owners; no
timeouts, orphan responses, unanswered commands, CDP errors, JS exceptions or
browser crashes were recorded. Comparison-state evaluations peaked at 100.78ms
pre-HUD and 127.84ms candidate (candidate phone 2D command 157). The longest
evaluation was a deliberate terrain-readiness promise, 1,381.72ms. Heartbeat
gaps stayed below 906ms. All traces completed (431,387 events total); the longest
captured FunctionCall/Layout/Paint/UpdateLayoutTree/EvaluateScript event was
89.18ms pre-HUD and 65.38ms candidate. Profiles do not show a sustained stall in
these successful runs. Two pre-HUD and three candidate satellite requests were
explicitly cancelled (`net::ERR_ABORTED`); no causal link to the missing failure
is established. High host swap use (~24,808MB of 25,600MB) was observed throughout,
also without evidence that it caused the historical timeout. Instrumentation
itself can affect timing. No failing call or failure stack was captured.

The four cases per member exercised desktop/phone × 2D/terrain comparison,
pause/rate/coast/stall/resume, repin/remove/restart and invalidation. Candidate
motion samples: 119/120 2D frames, 720/721 terrain frames, p95 18.5/18.4/18.1/17.8ms,
zero hidden-map samples and zero status changes during those sample windows.
New built-root desktop/phone terrain hard-gap screenshots and the phone 200%
Details screenshot were inspected: the marker is above the bounded HUD, paired
values remain readable, and enlarged Details uses its scrollable sheet. These
are observations, not a fresh independent marker-alignment or keyboard PASS.
Candidate phone clear-landscape measurement was 353.67px of 812px. Historical
landscape-height/offline-elapsed failures are not waived by this narrower run;
offline, Safari, physical devices and native GUI fullscreen were not rerun here.

Only this durable evidence section changed in the project during this attempt.
Accepted `js/`, `tools/`, `tests/browser.mjs` and `docs/route-flyover.md` remained
clean against HEAD; index stayed empty and Beads JSONL retained SHA-256
`a9c65d3f3eed44d0f268a1f228d64b336255c2e09e8612c3fb1813bfea6a5ff8`.
No Beads write, claim, commit, close, branch switch, push or release occurred.
The November sections below are historical: `.9` is now accepted at this HEAD,
not parked. Fresh independent review remains required before finalization.

## Historical corrective pass after independent FAIL (2026-11-30)

**Status at that time: stopped uncommitted, one blocker resolved, one remains. Fresh independent
review is required; the earlier implementer test passes below are not acceptance.**

1. **Details keyboard entry corrected.** The opener now transfers focus into
   the sheet, so Space → Tab reaches its seek control rather than dismissing
   the sheet at `profile-close`. Escape closes Details, leaves the profile open,
   and returns to the opener. Explicit Close also returns there; Shift+Tab out
   still dismisses the non-modal sheet without stealing the new focus. A current
   climb opener is retained for return, with a Details fallback if it disappears.
   The new regression uses actual CDP Space/Tab/ArrowRight/Escape/Shift+Tab, never
   programmatic focus inside the sheet. It failed at all three sizes before the
   fix and now passes at 1440px, 375px and 375px/200%. Screenshots were inspected.
2. **Comparison completion was BLOCKED at that time.** Independent review observed the
   15-second `Runtime.evaluate` timeout again. One opt-in diagnostic execution
   recorded bounded command/lifecycle/heartbeat rings and was prepared to capture
   a debugger stack on failure, without changing the timeout, model or clock.
   All four journeys completed in 44.6s, so no failure stack was captured.
   Both 2D instances recorded hidden/visible transitions; no freeze/resume event
   or failed command was recorded. This does **not** establish the prior timeout's
   cause or demonstrate a repair. No second probe, speculative comparison fix,
   timeout increase or repeated-until-green run was performed.

Commands and actual results:

```sh
node --test --test-name-pattern='built Details keyboard entry' tests/rider-home.mjs
# Before fix: all three size subtests failed on retained opener focus.
RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn11-correction-20261130-keyboard node --test --test-name-pattern='built Details keyboard entry|built journey HUD|built 375px enlarged|built sections:' tests/rider-home.mjs
# After fix: 7/7 passed, including the three keyboard size subtests.
KOTR_COMPARISON_DIAGNOSTIC=1 RIDE_EXPLORER_EVIDENCE_DIR=/tmp/kotr27-nvn11-correction-20261130-comparison-probe node --test --test-name-pattern='built baseline:' tests/rider-home.mjs
# One diagnostic run passed; causality and reliable completion remain unresolved.
```

Keyboard screenshots: `/tmp/kotr27-nvn11-correction-20261130-keyboard/`.
Bounded probe records:
`/tmp/kotr27-nvn11-correction-20261130-comparison-probe/comparison-diagnostic.json`.
The diagnostic is opt-in and captures only this public built fixture. Its failure
stack path was not exercised in the successful probe. Recovery remains **2/2
consumed**, not reset. This pass changes only the app, focused home tests and this
evidence summary; no camera, physics, cache, Beads, index or commit changes.

## Current built-home design and evidence (2026-11-30)

This section supersedes the historical prototype description below. The current
shared homepage uses the accepted `.10` steady model, not a 90-second animation.
Implementation is uncommitted pending independent review.

- One 680px-bounded, bottom-centred surface groups **Distance / Ride time · est. /
  Climbing** into three paired columns. Values come exclusively from
  `currentRouteProgress()`: whole-route km covered/left, h:mm in/left, and
  cumulative positive-window metres climbed/left. Tabular text updates at the
  existing HUD cadence; there is no number tween or new estimator.
- Experiment keeps whole-route distance/ascent but displays unknown whole-route
  time, rather than substituting its trial clock. The trial clock, watts,
  cadence, gear and effort/coast controls live once under **Options → Experiment
  · optional**. Replay is a sibling option, uses a recorded-time heading, and
  leaves unavailable whole-route distance/ascent as dashes. Uncertain ascent and
  unavailable estimates are explicitly labelled, not zero-filled.
- The integrated 44px elevation scrub has a muted completed fill and a current
  dot using the same presented distance as the map. Pointer/touch capture,
  keyboard seek, Escape cancellation, reduced motion and the existing one-clock
  accounting remain. Cancelling a captured gesture also fences its compatibility
  click: releasing over newly revealed Fly after Back must not reopen the player.
- Only an actual detected climb gets the quiet **Current climb** line. Remaining
  climb distance/ascent comes from existing insights; no verified name is
  available, so no algorithmic section number or summit claim is promoted.
  The line opens current-section details without seeking or changing the six
  values' scope. Flat/descent/finished states remove the line.
- Route details and Options are bounded scrollable sheets, not a second stack
  of panels. Explicit Close restores opener focus; keyboard focus leaving a
  non-modal sheet dismisses it without moving that focus. Enlarged text/short
  viewports use a font-relative container query to place the landscape in flow
  before the HUD instead of covering its marker. All controls remain reachable
  by scrolling; simultaneous visibility of every disclosure is not promised.
  Attribution stays with the map. Camera/physics/cache source files are unchanged.

### Actual browser observations

New, isolated Chrome/CDP built `/kotr27/` evidence:

- `/tmp/kotr27-nvn11-20261130-final/`: `nvn11-{1440,375,320}-playing.png`,
  `-moving-later.png`, `-text200.png`, `-text200-options.png`, plus comparison,
  unavailable, seek and landing captures.
- `/tmp/kotr27-nvn11-20261130-final-corrections/`: enlarged navigation/sections.
- `/tmp/kotr27-nvn11-20261130-final-views/`: four presets, playback and compact
  disclosure controls. Earlier `journey-a` through `journey-g` directories are
  development evidence, not overwritten historical captures.

Inspected actual desktop 1440×900, phone 375×812 and narrow 320×740 images, plus
200% CSS text. The paired baselines stay aligned; 320px enlarged labels no longer
split their words or collide. Enlarged controls wrap and scroll rather than
clipping. Default desktop/375 terrain remains the dominant background; the
presented marker was above the HUD (bottom 460 vs HUD top 553.6 desktop; bottom
416 vs HUD top 443.9 phone). This is **not** a marker-to-road alignment claim:
the parked `.9` regression remains unchanged and excluded.

During real 16× playback the new HUD run advanced about 49m desktop / 43m phone
over its first 1.4s observation, with unchanged playbar coordinates. Paused API
values, profile dot and completed-fill position reconciled exactly. The full
comparison loop observed 720 rendered frames per 12s terrain interval on both
sizes, p95 intervals 18.7/18.3ms, zero hidden-map samples, zero distance mismatches
and zero repeated status announcements. All four presets, moving zoom, route
reset, actual mouse/keyboard/touch seek and cancellation passed.

### Validation and limits

Pre-review implementer coverage: **85 distinct tests passed across the groups below**.
The 14-case home run first passed 12; the two stale layout/navigation assertions
were corrected for the new disclosed-sheet workflow and separately passed.
Old half-screen cockpit assertions now reserve 40% for the clear landscape plus
profile where whole-route pairs add persistent content; native hit checks and
mechanics/accounting requirements remain, rather than testing hidden controls.

```sh
node --test tests/ride-insights.mjs tests/ride-simulation.mjs tests/route-time.mjs tests/ride-comparison.mjs
# 49 passed
node --test tests/release.mjs tests/site-shell.mjs
# 8 passed; 74 offline resources, seven identities and all 15 pack files retained
node --test --test-name-pattern='built journey HUD|built baseline:|built sections:|built 375px enlarged|built cockpit:|built route progress|built unavailable UX|built transactional scrub|built playback continuity|built camera layout|built root:' tests/rider-home.mjs
# 12 passed initially; the two corrected cases below complete these 14
node --test --test-name-pattern='built sections:|built 375px enlarged' tests/rider-home.mjs
# 2 passed
node --test --test-name-pattern='built four viewpoints|built compact cockpit' tests/rider-home.mjs
# 4 passed
node --test tests/ride-relive-browser.mjs
# 10 passed; synthetic recordings only
```

Browser evidence commands set `RIDE_EXPLORER_EVIDENCE_DIR` to the unique
directories above. Syntax checks and scoped `git diff --check` pass.
The comparison test's final run took 70.3s; an earlier development run had a
15s Runtime.evaluate timeout of unresolved cause. It was not presumed unrelated
or accepted as a pass; subsequent runs followed concrete layout/navigation fixes.

Nonprogress recovery consumed **2/2**: bounded details removed invalid oversized
section framing; gesture-click fencing resolved the reproducible touch
Back/re-entry failure after scrolling alone did not. Both restored measurable
progress. No Beads writes, commit, branch change, model/configuration change,
private intake, or sibling checkout access occurred. A preservation probe found
`python` unavailable; the equivalent read-only Node probe succeeded.

Safari, physical devices and native GUI fullscreen were **not tested here**;
fullscreen controls/code were not removed. This is finite Chrome interaction
and screenshot evidence, not universal smoothness or device qualification.
Independent review remains required. The parked 127-line rendered-bob addition
and `docs/route-flyover.md` retain their incoming bytes.

---

# Historical rider-first preview · kotr27-n00.1 / n00.10 correction

**Owner approval is pending.** This is an isolated design prototype, not a
production redesign, itinerary assignment or deployment. Independent review
assesses readiness to present it; only the human can pass kotr27-n00.2.

## View it

From the physical project root:

```sh
node prototypes/rider-first/serve.mjs 4177
```

Open **http://127.0.0.1:4177/prototypes/rider-first/**.
Stop with Ctrl-C. The helper binds only loopback, uses a finite public dependency
allowlist, rejects symlink substitutions and foreign Host headers, and serves no
repository directories, private intake, production HTML, tests or documentation.
Nothing is published. Validation helpers stop their own server and Chrome.

Review at **1440×900** and **375×812**. Useful deliberate states:

- `?terrain=off`: first-party 2D only, including after Fly.
- `?route=standard-only`: the actual Warm-up route, Standard only.
- `?layout=long-name&terrain=off`: explicitly labelled landing-title stress sample,
  still using actual Monte Grappa geometry and metrics.
- Browser reduced-motion preference: paused initially and on every route change.

## What changed in the experience

Warm limestone, deep green, restrained ochre, large route typography and actual
geometry replace the technical preamble. The normal opening contains **60 desktop
/ 56 phone visible whitespace tokens**, even including attribution and symbols.
Event/place/date, the selected route, both metrics and Fly are above the fold.

Fly replaces the page with the available viewport. Back, route, Play/Pause and
Profile remain visible; camera and demo details live under More. Profile seeking
and route changes work. Focus is retained across entry/back, variant rebuilding
and keyboard navigation. There is no auto-play, including with reduced motion.
My week / Essentials open explicitly preview-only information, not fake planners.

The 2D surface is labelled as an outline, **not 3D**. Playback is an illustrative
90-second traversal of real geometry, not a pacing/ride-time model. Terrain is
real when available, but this is not a full production integration: no saved
preferences, itinerary writes, imports, offline install, fullscreen or publication.
No application storage API or production state/session module is used.

## Sources and intentional provider entry

The current public `assets/route-pack.json` pins the existing approved manifest.
The prototype reuses its hash-verified sanitized geometry and the existing pure
analysis loader. No second route dataset or private originals are copied.
Featured **Monte Grappa / rwgps-57873019: 63.2 km, 1,835 m** uses RWGPS-listed
totals; outline/profile elevations come from the source track and need not equal
listed gain. Standard changes that source group to **Asolo: 57.6 km, 837 m**,
not shortened Monte Grappa geometry. Other groups retain actual names and totals.
Standard maps the source “short” variant (or Warm-up).

Owner-confirmed ride order is now **D0, D1, D2, D3**, displayed in that order
in the chooser and consistently in selected identities/player options. Monte
Grappa stays featured by default. This shifts display labels only: immutable
catalog names/IDs/statistics remain unchanged, and no calendar dates are assigned.

| Source label | Display identity / variant | Canonical route ID |
|---|---|---|
| D1 | D0 Warm-up · Standard only | rwgps-57874121 |
| D2S | D1 Vicentine Hills · Standard | rwgps-57873183 |
| D2L | D1 Vicentine Hills · Long | rwgps-57874024 |
| D3S | D2 Asolo · Standard | rwgps-57873112 |
| D3L | D2 Monte Grappa · Long | rwgps-57873019 |
| D4S | D3 Brentha Valley · Standard | rwgps-57874050 |
| D4L | D3 Brentha Valley · Long | rwgps-57874076 |

No external request occurs before Fly. Its adjacent disclosure names Mapbox and
map-area requests. Explicit entry reuses the existing public configuration,
pinned Mapbox GL 2.15 loader and bounded terrain adapter. The SDK makes provider
imagery/elevation and telemetry requests; no private geometry is available.
Observed SDK storage: `mapbox.eventData.uuid:` on the **loopback preview origin**;
session storage stayed empty. This is provider telemetry, not a production
preference write; “no storage writes” in the deterministic test refers to the
application/2D path, not to the third-party SDK.
Mapbox / OpenStreetMap / Maxar attribution and Mapbox logo are retained on the
live map. The app adds no credentials and changes no provider settings.
Failed or timed-out imagery leaves the real route outline and working profile.
No provider retries run automatically; route changes / a new entry are intentional
new attempts. Network access is needed for terrain, not for rendering the outline
once the local public assets have loaded.

## 2026 browser comparison (provenance matters)

The **parent's actual Chrome MCP walkthrough** visited
https://ebowman.github.io/kotr26/ and played
https://ebowman.github.io/kotr26/flyover.html?route=KOTR_D3_Long.fit.
Parent observations: geographic hero, prominent place/date, readable day cards,
direct flyover entry; terrain fills the player and overlays recede during playback.
This prototype adopts that spatial priority, not the crowded control inventory.
It does not copy 2026 logistics, contacts or charity facts.

Implementer inspected these parent-captured screenshots (not a new live walkthrough):

- `/var/folders/ms/8skj9_fx6zs08v2ydsjcjjhc0000gp/T/chrome-devtools-mcp-1Q8JAA/screenshot.png`
  — **player overview**, with expanded help/profile; not a homepage screenshot.
- `/var/folders/ms/8skj9_fx6zs08v2ydsjcjjhc0000gp/T/chrome-devtools-mcp-ItsJx3/screenshot.png`
  — actual desktop playback, large terrain/rider surface, receded panels.
- `/var/folders/ms/8skj9_fx6zs08v2ydsjcjjhc0000gp/T/chrome-devtools-mcp-xYK35j/screenshot.png`
  — phone title/back collision and crowded narrow profile/telemetry: do not copy.

Parent's fresh MCP connection initially failed at `Target.setDiscoverTargets`
(`Target closed`). After the user quit Chrome and requested retry, the parent
reported MCP reconnected and independently observed continuous terrain followed
by one terminal fallback. That is parent evidence, not this implementer's browser
run. The checks below use the repository's existing **native installed Chrome/CDP**
helper, as separately authorized, not MCP or a claim of owner approval.

## Playback corrections

The original adapter hid its container on **every camera update**, then revealed
it on valid render proof; transient failed coverage/clearance also hid it. The
outline underneath therefore flashed even during successful playback. A new
deterministic adapter test failed on the original code at the first successful
motion update (`hidden`, expected `visible`).

The minimal shared-adapter correction separates presentation from verification:
initial terrain still requires valid proof; subsequently it stays visible during
the existing bounded verification interval, explicitly labelled “verifying view.”
Motion invalidates old frame evidence; invalid proofs remain false. Persistent
failure still disposes the map once, with honest stable 2D fallback. No camera,
proof threshold, tile budget, timeout or automatic-retry policy was relaxed.

**Historical n00.10 baseline (superseded by the full runs below):** In an isolated live-provider comparison,
the exact baseline adapter from `d26a263` was supplied only to the owned test
browser's local module request (no file/provider substitution). Baseline produced
74 hides before terminal fallback at **12.9 km / 18.3 s**; corrected code produced
zero hides before the same terminal location/time, then one stable fallback.
The corrected failed frame had `clear:false`, marker opacity 1 and a **34.8 m**
mesh-pick discrepancy against the unchanged **8 m** clearance rule; other proof
flags were true. Thus early clearance fallback predates this correction, but is
not proven unavoidable. Follow-up **kotr27-7k3** separately authorizes
camera/mesh-clearance remediation; it is not folded into the visibility fix.
Parent MCP independently reported the same pattern near
12.8 km. The user's preview listener on 4177 was not restarted or stopped.

### Grappa clearance and calmer follow camera — kotr27-7k3

The new isolated native-Chrome baseline again fell back at 12.9 km: its last
inverse pick missed by 53 m with opacity 1 and every other proof flag true.
Mapbox GL 2.15 `DEMMinMaxQuadTree.raycast` intersects simplified leaf triangles;
`project` samples the DEM. The inverse pair is not an exact identity on that
surface. An initial correction steepened the camera until that identity passed,
but retained only 2–4° pitch. Parent inspection correctly rejected this as a
task-caused UX regression. **That workaround and its UI label are removed.**

The replacement checks actual rendered terrain depth. A transparent circle
layer using the existing route source enables Mapbox 2.15's native terrain-depth
pass; it adds no visible geometry or provider source. After render, one pixel
from that depth framebuffer is compared with the rider's projected clip depth.
It uses **exactly the SDK's `isOccluded` 0.0005 NDC bias**, not a larger metre
radius around an approximate inverse pick. The framebuffer binding is restored
even on read failure. Unknown/missing/stale depth never means clear.

Current DEM bindings must cover every visible terrain proxy, reusing the
repository's existing pinned-SDK coverage rule. Marker opacity, actual road
query, framing, registration, raw elevation agreement and raster coverage remain
mandatory. The 2.5 s outage deadline, 12 s load deadline, 240-tile budget, 32-tile
cache and 4-million-pixel bound are unchanged. There are no retries or camera
adjustments in the proof path. The cost is one SDK viewport-sized depth pass and
one 1-pixel read per rendered proof, within the existing pixel bound.

Pinned implementation references:
[DEM-tree raycast](https://github.com/mapbox/mapbox-gl-js/blob/v2.15.0/src/data/dem_tree.js),
[native depth pass](https://github.com/mapbox/mapbox-gl-js/blob/v2.15.0/src/terrain/draw_terrain_raster.js),
[SDK occlusion rule](https://github.com/mapbox/mapbox-gl-js/blob/v2.15.0/src/shaders/_prelude_terrain.vertex.glsl).
This intentionally relies on the already-pinned SDK internals, like raster
coverage does; an SDK upgrade requires requalification, not a permissive fallback.

Follow alone now derives its target heading from 1.5 km behind / 2.5 km ahead,
then applies a shortest-angle rate limiter: 12°/s, maximum 250 ms accumulated
per update (3°). This covers several switchbacks rather than steering with each
480 m tangent. There is no new playback timer, route mutation or rider-position
smoothing. Other modes retain their orientation formulas. Explicit framing
commands reset heading history; manual exploration and reduced-motion pause
semantics remain intact. The final position bypasses the update throttle so
the camera/rider reach the exact source endpoint.

On the actual cleared `rwgps-57873019` geometry, the old local heading jumps up
to **153.50°** per 200 ms preview step. Broad-context target angular travel is
**1,577.90° versus 8,806.44°** over the route; filtered steps are at most **2.4°**
at that cadence. Live rendered steps remain at most **3°** (render timestamp
jitter is separately recorded, not represented as a second clock).

Complete normal-speed, start-to-finish live previews at **1440×900** and
**375×812** both finish at **63.2 km in approximately 90 seconds**, with zero
hidden frames and zero terminal fallbacks, **with pitch fixed at 45° throughout
both runs**. Each has verified proof in all 64 kilometre buckets, including
12–13 km and the 37 km descent. Transient missing-imagery proofs remain false.
Captured runs used 49 desktop / 22 phone tile requests, below the unchanged 240
cap; provider responses were HTTP 200, telemetry 204, with no network failures.
Desktop: 90.135 s, 5,409 observation frames, 4,957 valid / 18 failed proof
samples, maximum yaw step 2.613°, 2,334,207 provider bytes.
Phone: 90.049 s, 5,403 frames, 4,969 valid / 0 failed proof samples,
maximum yaw step 2.618°, 1,054,817 provider bytes. The other samples
fall between an update invalidating proof and its next rendered proof. Both
reach the exact 63,157.792 m endpoint, with all final proof flags true.
`evidence/{desktop,phone}-full.json` holds exact run metrics, proof checkpoints,
surface transitions, request counts and encoded transfer sizes.

Concrete false-positive evidence: actual inverse discrepancies reach **136.50 m
desktop / 133.24 m phone**, with **268 / 258** rendered samples simultaneously
showing >8 m inverse discrepancy and valid current depth/road/elevation/opacity.
Maximum rendered depth gaps are only **0.00005948 / 0.00008257 NDC**, below the
unchanged native shader bias. Conversely, an actual synthetic DEM ridge 3 km
above the rider, 800–1600 m in front of it, produces **0.016938 NDC**: clearance
fails at 45° while the rider's own DEM remains present/plausible. The occluded
initial view stays hidden and terminates on the existing deadline. This test
renders the ridge through real Chrome/WebGL; it does not stub `clear:false`.
The shared native suite also requests actual HTTP-404 DEM tiles and verifies
fallback. Unit negatives cover absent/unbound DEM, stale-size/missing depth,
readback failure with GL-state restoration, marker dimming and both sides of
the exact SDK depth-bias boundary. The first ridge-test setup was accidentally
Overview; explicit Follow corrected the fixture, not the runtime camera.

Eight `*-full-{clearance,switchbacks,summit,descent}.png` captures show the actual
oblique live views at both sizes, replacing the rejected near-overhead captures.
All eight were visually inspected for terrain perspective, route/rider visibility
and unobstructed controls. Names identify observation sections,
not new POIs. Existing n00.10 captures remain historical evidence.

Native validation also intentionally takes a live map offline then seeks to an
uncached region, loses the actual GPU context with `WEBGL_lose_context`, and
exhausts the real configured request hook at its unchanged boundary. The last
is a **boundary injection**, not a claim that normal playback used 241 remote
requests. All three produce stable 2D fallback, remove the canvas and initiate
no retries. An initial provider-test attempt merely reloaded SDK-cached tiles
and did not cause an outage; the corrected test uses actual offline networking.
Denied SDK, manual input, explicit seek/reset, back/re-entry, route switching,
reduced motion and shared-consumer state checks remain covered.

Normal tests do not write captures or evidence JSON. Explicit capture command:

```sh
RIDER_FIRST_EVIDENCE_DIR=prototypes/rider-first/evidence node --test --test-name-pattern='complete normal-speed' prototypes/rider-first/terrain-check.mjs
```

Before the fractional-DPR review correction below, the combined focused command
passed **16 tests, 0 failed, with 1 pre-existing
explicitly deferred native-fullscreen check**. This includes another complete
live oblique run at both sizes, true foreground-ridge/missing-DEM negatives,
manual/seek/back/re-entry and provider/context/budget fallback. Six changed-module
syntax checks and `git diff --check` pass. Normal tests preserved the SHA-256
hashes of all **22 evidence files**. Independent fresh review is still required.
**kotr27-n00.2 remains open**;
neither this correction nor these observations approve the overall design.

### Review1 correction: fractional device-pixel ratios

The reviewer found that SDK 2.15 allocates depth dimensions with `Math.ceil`:
375×812 at DPR 1.25 has painter 468.75×1015 but depth 469×1015. The guard now
matches those exact allocated dimensions, still rejecting a framebuffer even
one pixel too small or large. No smoothing, depth calculation, bias or budget
changed. The new unit regression failed before this two-comparison correction.

Final-byte targeted validation:

```sh
env -u RIDER_FIRST_EVIDENCE_DIR node --test tests/route-flyover.mjs tests/route-flyover-browser.mjs
env -u RIDER_FIRST_EVIDENCE_DIR node --test --test-name-pattern='live fractional-DPR' prototypes/rider-first/terrain-check.mjs
```

Results: **13 passed / 0 failed / 1 existing fullscreen deferral**, then **1
passed / 0 failed**. Actual isolated Chrome verified 375×812 DPR 1.25, resizing
to 375×813 DPR 1.25, 377×815 DPR 1.5 and 384×812 DPR 1.25, then four seconds of
playback back at the reported dimensions: proof true, visible terrain, 45° pitch.
The resize probe waits for the replacement depth framebuffer, not stale proof;
changing DPR alone without changing CSS size is an SDK resize no-op. Existing
real-ridge, missing-DEM, stale-size and lifecycle negatives still pass.
Three changed-module syntax checks and `git diff --check` pass. All 22 evidence
files retain identical hashes; no captures were regenerated. Complete integer-DPR
runs above predate this rounding-only change and were not rerun in this pass.
Parent reports independent full-route/MCP corroboration; fresh review of this
correction remains pending. Owner approval is still open.

## Validation and evidence

```sh
node --test prototypes/rider-first/check.mjs prototypes/rider-first/terrain-check.mjs tests/route-flyover.mjs tests/route-flyover-browser.mjs
node --check prototypes/rider-first/app.mjs
node --check js/route-terrain-view.mjs
git diff --check
```

Historical n00.10 correction: combined focused run **10 passed, 0 failed, 1 explicitly
deferred fullscreen check**. Syntax checks pass for all six changed `.mjs` files;
`git diff --check` passes. This is not a project-wide lint/regression claim.
Deterministic Chrome checks pass for both target sizes, copy budget,
no horizontal overflow, opening CTA visibility, actual route totals, all seven
route selections, Standard/Long distinction, Standard-only, long-title layout,
entry/back, play/pause, seeking, keyboard focus, profile/header separation,
reduced motion, denied provider, no application storage writes and server isolation.
All seven route labels/order, variants and totals pass at both sizes. Phone
spacing retains the opening CTA **and full provider disclosure**. No dependencies
were installed. Deterministic adapter checks cover transient imagery/clearance/
road/elevation failure, seek, fixed outage/load deadlines, tile-budget exhaustion,
provider/context failure, disposal and rejection of late events.

Historical n00.10 live provider: HTTP 200 imagery/SDK, telemetry 204. At each size, eight seconds
from start advanced **0→5.6 km** with zero hides; the halfway seek at **31.6 km**
had all proof flags true. A further eight-second post-seek observation advanced
to **37.2 km**, including a persistent `clear:false` and exactly one stable terminal
fallback. Continuous RAF + style-mutation observation found no hidden-online
frames or repeated surface switching. Route change/back/re-entry cleanup passed.
This proves bounded continuity and honest fallback, not uninterrupted terrain
through the route. No new services were left running.

Existing native adapter tests initially assumed visible meant verified; those
assertions now require current proof/status while confirming focus refresh keeps
terrain visible. A separate fixture race sought a null controller position
before terrain was enabled; navigation now waits for the exact shared route/
revision position. Native input, real WebGL pixel/proof and terminal-fallback
checks all pass, with synthetic provider rasters explicitly distinct from live
geographic imagery. The final normal run with capture unset preserved all 12
capture SHA-256 hashes exactly.

`prototypes/rider-first/evidence/` contains actual Chrome captures:

- `desktop-landing.png`, `phone-landing.png`: normal first views.
- `desktop-live-provider.png`: real terrain immediately after entry.
- `desktop-live-summit.png`, `phone-live-summit.png`: actual verified terrain paused
  at halfway after start playback, before the longer post-seek observation
  (filename is descriptive, not a summit POI or whole-route qualification).
- `desktop-player-unavailable.png`, `phone-player-unavailable.png`: intentionally
  blocked provider, honest 2D fallback.
- `desktop-profile.png`, `phone-profile.png`: working profile/seek in fallback.
- `phone-standard-only.png`, `phone-long-name.png`,
  `phone-reduced-motion-2d.png`: deliberate edge layouts.

All 12 captures displayed changed route labels, so they were regenerated and
visually inspected. Normal checks do not create directories or write screenshots.
The actual opt-in refresh commands were:

```sh
RIDER_FIRST_EVIDENCE_DIR=prototypes/rider-first/evidence node --test prototypes/rider-first/check.mjs
RIDER_FIRST_EVIDENCE_DIR=prototypes/rider-first/evidence node --test prototypes/rider-first/terrain-check.mjs
```

Existing filenames in that explicitly selected destination are overwritten.
Unset `RIDER_FIRST_EVIDENCE_DIR` for independent read-only review.
Review images as well as assertions. Screenshots are evidence, never runtime
backgrounds. Fresh independent review and human pixel approval remain outstanding;
production changes stay blocked by kotr27-n00.2.

## Manual exploration correction — kotr27-1gp

Bounded correction, not overall design approval. User report:
“I finished Grappa L, then did the D2 short and was scrolling around a bit and
it switched to outline mode.” The original user tab had already returned to
landing; its incident reason was **not captured**. Shared Chrome tabs and the
existing port-4177 preview were not touched. Tests below used isolated profiles
in installed native Chrome 158.0.8127.88 (headless CDP, real WebGL); phone means
375×812 emulation, not physical-device/Safari qualification.

### Reproduction and correction

Before changing runtime bytes at `89a09d1`, the new same-page regression played
Grappa (`rwgps-57873019`) completely, then selected and played D2 Asolo Standard
(`rwgps-57873112`) completely. At 1440×900:

| Observation | Before | Final corrected run |
|---|---|---|
| Grappa normal-speed finish | 90.054 s; 63,157.792 m; 49 tile requests | 90.233 s; same endpoint; 49 requests |
| D2 Standard normal-speed finish | 90.040 s; 57,495.556 m; 43 requests | 90.082 s; same endpoint; 44 requests |
| Hidden / terminal-fallback samples during either route | 0 / 0 | 0 / 0 |
| Follow pitch throughout both routes | 45° | 45° |
| Off-rider pan, then 3.5 s wait | hidden; online false; 48 requests | visible; online true; 48 requests |

Pan input was mousedown on the canvas, then sixteen document mousemoves of
60 CSS px at 40 ms intervals (960 px total), then document mouseup. This
reproduces the parent's input class using DOM input events on the isolated
actual SDK map, not a mocked camera or proof. Before: `framed:false`,
`clear:false`, `road:false`, `depthGap:null`, **imagery/elevation/alignment true**.
The regression failed at “Healthy off-rider exploration survives coverage
deadline.” This establishes the fallback class, not the original tab's cause.

The shared paint gate now explicitly distinguishes `mode:manual` from
`mode:follow`. Manual proof requires existing whole-viewport bound raster
coverage, DEM bindings for every current terrain proxy, a valid current-size
depth framebuffer, and numeric DEM/nonempty rendered depth on a 3×3 viewport
grid (5%, 50%, 95% along each axis). It does not assert rider framing,
alignment, route pixels or rider occlusion. The grid supplements whole-view
resource bindings; it is not an exhaustive per-pixel proof. Follow retains
all previous rider checks and the exact SDK depth bias and DPR rounding.
No limits, deadlines, yaw filter, pitch, route geometry or identities changed.

Both desktop and phone retained valid manual viewport proof after the pan
(rider independently confirmed outside the viewport), then actual CDP wheel
zoom and another 3.5 s wait. Return to rider restored **all six strict follow
flags**, the same exact selected distance and paused state; a further 3 s
wait found no stale deadline. Phone switched routes after short playback of
each, then panned while playing: playback paused at **2,363.578 m**, terrain
remained online with **18 requests**, and return preserved that distance.
The prototype exposes a visible Return to rider button during exploration,
manual/paused status, and the adapter's actual failure reason. Pause flushes
the last throttled terrain snapshot without rewriting an in-flight seek input.
Play from manual explicitly resumes follow.

### Final validation and limits

```sh
env -u RIDER_FIRST_EVIDENCE_DIR node --test prototypes/rider-first/terrain-check.mjs
env -u RIDER_FIRST_EVIDENCE_DIR node --test tests/route-flyover.mjs tests/route-flyover-browser.mjs prototypes/rider-first/check.mjs
```

Final results: **5 passed / 0 failed** live checks; **24 passed / 0 failed /
1 existing fullscreen deferral** focused/control checks (including subtests).
Seven changed-module `node --check` commands and `git diff --check` pass.

- Additional complete Grappa runs at desktop and phone: **90.080 / 90.140 s**,
  exact 63,157.792 m endpoint, **64 verified kilometre buckets each**, zero
  hidden/fallback samples, 45° throughout, **49 / 22** tile requests, maximum
  observed yaw steps **2.610° / 2.728°**. Transient invalid proofs remained
  invalid (18 / 8 sampled frames), without hiding the already-presented map.
  Final settled proofs passed; provider responses were 200/204, with no
  loading failures. Fractional-DPR resize/playback checks also passed.
- Both modes: actual DEM and imagery HTTP 404s on native WebGL fixtures,
  live-provider offline failures, actual `WEBGL_lose_context`, and unchanged
  240-request boundary injection all terminate honestly, dispose the canvas
  and remain stopped. Budget testing injects calls into the real request hook;
  it does not claim natural exhaustion or send 240 wasteful requests.
- Actual GPU-rendered synthetic 3 km foreground ridge: follow rejects rider
  occlusion; manual verifies the viewport without calling the rider visible;
  Return to rider restores strict rejection and bounded fallback. The hidden
  initial ridge canvas uses an explicitly labelled manual-mode event injection;
  separate native pointer tests exercise ordinary trusted drag.
- Deterministic tests cover manual DEM holes, empty/stale depth, readback
  failure, fixed outage/load deadlines, old-map events/timers, fresh route
  request budgets and late failures. Real-map route replacement leaves one
  canvas and removes the old map. Existing D0–D3 labels, variants, controls,
  source geometry, reduced motion and denied-provider checks pass.

Intermediate checks caught a pause-flush seek-input regression and a
final-render sampling race; both were corrected before the final commands
above. The new ridge fixture was corrected to explicitly select Follow, and
the existing exact status assertion now expects the truthful SDK failure
reason. Earlier failed runs are not counted as passing. Nonprogress recovery
allowance remains **0/2 used**; corrections addressed distinct observed gaps.

All 22 existing evidence files are unchanged; capture output was unset.
No new dependency, persistent service, Beads write, staging, commit, closure,
push or deployment. The 289-file execution baseline differs only at the eight
assigned paths; unrelated diff and index hashes match exactly. Unrelated
installer/instruction edits, local exports and private inputs remain outside
this diff. **Fresh independent review is pending**;
there is no reviewer PASS or human overall-design approval in this handoff.
Safari and native fullscreen remain unverified/deferred.
