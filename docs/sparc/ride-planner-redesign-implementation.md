# SPARC: A rider-first trip planner

Companion PRD: `docs/prd/ride-planner-redesign.md`.
Scope: one integrated presentation feature, with independent verification.

Revision: the first implementation was functionally reviewed but rejected by
the user on visual quality. The next pass must satisfy the revised PRD's
world-class design requirement before it can be called shippable.

## Specification

The public Plan entry must start with actionable route choices rather than
provenance and optional-service instructions. Preserve all existing route,
itinerary, consent, revision and download contracts. All nine PRD P0 criteria
are mandatory, including world-class visual design. Comparison deltas remain
optional; meaningful route graphics, art direction and polished interactions
are no longer deferred polish.

Start with a working, visually ambitious desktop/phone candidate on the
existing functional baseline. Capture initial and selected states and inspect
the actual motion before the longer regression phase. Do not repeat the
rejected form layout with only different colors, spacing or borders.

Primary flow: open Plan, choose rides, replace one alternative, preview a
route, return without losing choices, remove a choice, download selected GPX.
Secondary flows: inspect route sources, review a changed saved revision,
explicitly opt into remembering, inspect event information, optionally request
weather or save offline packs using their existing controls.

## Pseudocode and contracts

```text
initialize shell:
  mount existing service components exactly once
  create stable Plan layout and supporting details wrappers
  mount planner before supporting components

show area:
  set area-scoped layout state
  on normal Plan entry:
    show concise event context, heading and planner
    suppress duplicate route picker and empty-preview warnings
    place existing event/weather/offline roots in stable secondary wrappers
    keep comparison workspaces secondary, not another default Plan section
  for genuine catalog/link/revision failure:
    retain an actionable notice and recovery path
  outside Plan:
    preserve existing component visibility and navigation behavior

mount planner:
  create persistent polite summary/status node
  create fieldsets for catalog choice groups plus saved tombstones
  create route cards with native labelled radios and stable control IDs
  create separate preview, GPX and source-details controls
  preserve original route/revision IDs and source provenance in details

on explicit radio choice or Remove:
  call existing chooseRoute and riderState.setItinerary
  do not mutate preview selection or other groups
  update checked/selected states and unrounded-analysis-derived totals
  retain current focused control
  after removal focus first available choice, or tombstone group heading

on itinerary/consent/pace/analysis/download update:
  derive UI from existing authoritative state
  update text/state without replacing focused controls or disclosures
  reflect persistence consent and actual storage outcome, not stale labels
  suppress empty modeled-time estimate; label partial/unsupported results
  keep critical changed/withdrawn selection notice beside affected group

preview(route):
  use existing revision-pinned same-document Explore link/navigation
  normal activation updates shell/history, not itinerary
  modified clicks retain normal browser link behavior

download:
  reuse downloadRoutes and existing generation/currentness checks
  preserve checksums and independent per-file success/failure reporting
  announce handoff honestly, never claim that the user saved the file

open supporting details:
  reveal existing controls only
  do not request weather, save packs or enable persistence
```

## Architecture

- `js/trip-planner-view.mjs`: stable cards, radios/removal, summary,
  human-facing labels, secondary model/source information, focus/state
  preservation and existing verified downloads.
- `js/site-shell.mjs`: Plan-specific composition, concise ordinary-entry
  context, existing service placement, preview callbacks and preferences
  navigation. Scope visibility changes by area.
- `assets/site.css`: scoped editorial Plan layout, paired/stacked cards,
  metric hierarchy, focus and selected states, target sizes and wrapping.
- `js/trip-route-graphics.mjs`: local SVG atlas and actual derived-window
  profiles. Fit atlas bounds to route data, require current public approved
  route/revision/analysis identities, reject unavailable/nonfinite geometry,
  and share both profile axes within each group. No provider requests,
  invented basemap, private geometry or extra persistence.
- Existing `js/event-guide-view.mjs`, `js/route-weather-view.mjs`,
  `js/offline-view.mjs` or `js/preferences-view.mjs` may receive only narrowly
  necessary presentation/root-exposure changes; do not duplicate their
  subscriptions or alter service/storage semantics.
- Keep `itinerary.mjs`, `trip-planner.mjs`, catalog, preferences/storage and
  route/pace engines unchanged unless a demonstrated directly coupled bug
  prevents a P0 criterion. Do not import the executable rider-first app to
  reuse its label constants. A small local mapping with catalog fallback is
  sufficient. Any new runtime module must be added to the explicit release
  dependency allowlist.
- Extend existing planner, shell, preferences and related browser tests;
  add one focused planner usability browser file only if it keeps the
  established fixture/test ownership clearer. No new testing dependency.

`riderState` remains the sole itinerary/consent store. The shared analysis
store remains the metric source. URL preview selection is not the shortlist.
No schema migration, service endpoint, new persistence or private provider
input is introduced.

## Refinement

### Edge and failure cases

Empty selection; short/long replacement; all groups chosen; incomplete
metrics; unsupported timing; stale revision; removed route/group tombstone;
withdrawal; corrupt GPX batch member; concurrent choice during download;
analysis or download completion while focus is inside route details; consent
changes with identical itinerary; persistence denial; global Forget; direct
invalid link; private selection while visiting Plan; browser Back/Forward;
modifier-click preview; narrow viewport and enlarged text.

Progressive disclosure must not conceal actionable selection failures.
Unknown schedule, services or facilities remain unknown. Source details
retain the distinctions among model-derived, raw and source-listed metrics.
Existing offline entry/reconnect verification remains allowed; merely
opening its new wrapper does not initiate an optional download.

### Verification

1. Extend packaged planner tests for seven radios/four groups, consistent
   totals, native selection/replacement/removal, exact focus destination,
   preview/return/history, exact GPX bytes and batch faults, tombstones,
   acknowledgement, consent/denial/forget and source details.
2. Add initial-viewport geometry assertions at 1440 x 900 and 375 x 812:
   first route name, distance, ascent and complete selection target are
   visible. Verify 320 px and 200% text without horizontal overflow or
   clipped controls. Inspect actual screenshots, not only geometry values.
3. Test async focus and disclosure preservation, including focused preview
   controls and open details. Verify the persistent polite status region.
   Assert that support-disclosure opening adds no optional provider request,
   offline installation or persistence.
4. Run focused model tests and serial browser regressions covering the
   changed planner/shell and retained preferences/event/weather/offline
   contracts. Update obsolete copy/dropdown expectations without weakening
   privacy, revision, checksum or failure checks.
5. Build the publishable artifact and run the repository-wide suite serially
   to avoid concurrent browser workloads. Use fresh task-owned Chrome
   profiles; never terminate shared Chrome. The MCP connector failed before
   opening a page, so the existing isolated Chrome helper supplies actual
   browser acceptance. Baseline unrelated failures and uncertainty honestly.
6. Complete a natural desktop/phone walkthrough against the packaged build.
   Negative controls must demonstrate that new first-screen/native-flow
   checks reject the old presentation.

Relevant commands:

```sh
node --test tests/trip-planner.mjs tests/rider-preferences.mjs tests/route-state.mjs
node --test --test-concurrency=1 tests/trip-planner-browser.mjs tests/site-shell.mjs tests/preferences-browser.mjs tests/event-guide-browser.mjs tests/offline-packs.mjs
node --test --test-concurrency=1 tests/*.mjs
node tools/build-release.mjs <new-task-owned-external-output-directory>
```

Use the real existing filenames and include other directly affected browser
selectors when source discovery establishes them. Test temporary directories
and generated evidence are task-owned external artifacts, not repository
source changes. Do not increase deadlines or force-exit to hide failures.

## Four-dimensional evaluation

- **Usability:** first-screen direct choice, familiar native selection,
  concise summary and progressive disclosure; explicit phone/keyboard proof.
- **Visual quality:** distinctive landscape-led composition, expressive
  typography, meaningful route graphics and polished motion; actual rendered
  desktop/phone evidence and an explicit independent P0.9 judgment.
- **Value:** removes the documented 3,800 px barrier and makes route
  comparison, shortlist and downloads one coherent task.
- **Feasibility:** existing verified data, state, downloads and service
  components; no backend or new dependency; tightly bounded presentation work.
- **Viability:** no duplicate stores/components, no changed public identities
  or consent contract, focused regression protection and shared metric basis.

## Completion

The original functional bead is closed; its review does not certify the
rejected visual design. Track the authorized visual revision as a separate
bounded follow-up, preserving the existing functional contracts. It includes
an early rendered candidate, visual refinement, relevant validation and
independent functional AND visual acceptance. Do not weaken existing safety,
privacy or accessibility requirements to achieve the visual result.
The parent claims/read-verifies the bead on a dedicated non-default branch,
then dispatches one native implementer followed by a fresh read-only reviewer.
Concrete review blockers return to the same implementer; advisory suggestions
do not create mandatory work.

After independent PASS, the parent makes one scoped local commit containing
the bead ID and closes/read-verifies that bead. Preserve all pre-existing
installer/instruction edits and unrelated untracked PRD/SPARC documents.
Beads is stealth/local: do not commit its passive export or database.
No automatic merge, push or Pages publication. Hand off the reviewed result
and local preview; publication requires separate user authorization.
