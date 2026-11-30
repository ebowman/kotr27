# PRD: A rider-first trip planner

Status: Visual redesign required. The user rejected the first implementation;
its functional review is not approval of the revised visual requirements.

## Origin and evidence

User observation: "Now let's turn our attention and love to https://ebowman.github.io/kotr27/explore.html?area=plan -- it's a total train wreck. Unusable. \"source label; calendar unverified\" in the UI. Needs a thorough /feature-forge pass"

Subsequent requirement: "Beautifully designed as if by a world-class designer
is one more thing to add to the list of requirements"

The user rejected the initial result as "by agents for agents" and "HTML 2
walls of text", asking for an amazing, user-friendly website with incredible
graphic effects and appeal. This feedback supersedes the original internal
visual approval. A tidier form is not an acceptable design outcome.

Fresh isolated Chrome inspection of the published site found the trip builder
starting 3,800 CSS pixels below the top on a 1440 x 1000 desktop. The document
was 13,922 pixels tall. At 375 x 812 the first viewport contained repeated
warnings and a generic route-picker button, but no trip choice. Actual
selection worked and retained keyboard focus; the main failure is the
information architecture, not missing route data.

The current page puts event provenance, pending logistics, weather policy and
offline storage internals ahead of seven routes in four choice groups. It
repeats source labels, revision hashes and provisional status beside each
route. Previewing a route and adding it to a trip are separate operations,
but competing controls obscure that distinction.

Feature Forge uses five native Copilot expert perspectives here; the named
claude-flow hive-mind service is unavailable. Consensus must be recorded from
actual expert responses, not simulated votes.

## Product outcome

Help a rider choose the rides they want, compare alternatives, understand the
size of their trip and take the next useful action. No account, server,
terrain request or rider measurements are required.

Make that experience beautiful and compelling enough to inspire a rider to
explore. World-class visual design is a core product requirement, alongside
usability and correctness, not a finishing touch or a synonym for clean CSS.

This is a personal ride shortlist, not an organizer-published calendar.
Retain the listed event dates and explain once that the riding schedule is
still to be confirmed. Do not turn source D1-D4 labels into verified dates,
silently add routes or conceal a changed saved revision.

## P0 user stories and acceptance criteria

1. **Start planning immediately.** A compact heading and event context lead
   directly into the trip summary and route choices. The first actual trip
   card's name, distance, ascent and complete selection target are visible
   without scrolling at 1440 x 900 and 375 x 812. Weather, offline settings
   and lengthy provenance cannot
   precede it. There is no duplicate generic route picker in the Plan
   primary flow. Genuine invalid-link/catalog failures remain actionable.
2. **Compare and choose rides.** Show all seven current public routes in
   four clearly named ride groups, using readable route names rather than
   internal source labels. Alternatives sit together on desktop and stack
   on phones. Each route presents its name, variant, distance, ascent,
   selection state and a distinct preview action. One explicit choice per
   group; replacing or removing a choice affects only that group. Nothing
   is selected initially. Use one native radio group per ride group, with
   each labelled radio in its route card and an explicit Remove choice
   action. Do not retain a duplicate selection dropdown. Preview/download
   controls are outside the radio label, with no nested interactive
   elements. Use visible focus and an unmistakable selected state, not
   colour alone.
3. **Understand my trip.** Keep a compact selected-count, distance and
   ascent summary near the choices with consistent, disclosed metric
   basis. Empty choices get a helpful next action, not a zero-minute
   pseudo-estimate. Missing or changed routes produce labelled partial
   totals, never invented zeroes. Optional modeled time is secondary and
   retains its scenario/assumption disclosure.
4. **Preview without losing choices.** Preview opens the selected
   revision's existing route experience through same-document navigation.
   Preview alone does not add a ride. Returning to Plan and browser
   Back/Forward preserve the memory-only shortlist. Existing revisioned
   public links and private-route isolation remain intact.
5. **Download and remember intentionally.** Provide an obvious selected
   GPX download and per-route GPX actions. Keep checksum verification,
   independent batch outcomes and truthful browser-handoff messages.
   Unsupported FIT is explained in secondary information, not presented
   as a promising primary action. Clearly distinguish tab-only choices
   from opted-in persistence and expose the existing explicit preferences
   without silently enabling either persistence consent. Put concise
   tab-only/remembering status beside the summary and a "Remember
   choices..." action that opens and focuses the existing preferences.
   Opening it grants no consent. Reflect consent-only changes and storage
   denial correctly; a storage failure leaves a usable memory-only plan.
6. **Find supporting information when needed.** Event details, weather
   and offline packs remain available under discoverable secondary
   disclosures below the builder. Keep existing request, consent, quota,
   withdrawal and storage protections. Opening a disclosure alone must
   not fetch weather, install a pack or persist a choice.
7. **See important changes, not internal machinery.** Move original
   source labels, revision hashes, observation dates, raw/source/derived
   metric explanations and detailed limitations behind route/event
   details. On ordinary entry, "source label; calendar unverified" is not
   rendered as a heading or choice label. A stale, missing or withdrawn
   saved selection remains prominently blocked until explicit review or
   removal. No false calendar assignment, facility or logistics claim.
8. **Use it comfortably on a phone or keyboard.** No horizontal overflow
   at 320 px or 200% text; no clipped controls, sticky overlay obstruction
   or focus loss on selection, estimates, download completion or async
   loading. Route selection, preview, removal, download and disclosures
   must be exercised with native browser interaction, not only DOM calls.
   Keep stable focus for every control, including preview links, and
   retain open disclosures across asynchronous updates. After removal,
   focus that group's first available choice, or its heading when no
   choice remains. Use a persistent polite status region for concise
   totals updates without replacing the focused content or announcing
   the entire planner. Primary targets should be at least 44 x 44 px.
9. **Experience world-class visual design.** Deliver a distinctive,
   landscape-led cycling experience with an art-directed composition,
   expressive typography, rich route/elevation graphics, coherent visual
   hierarchy and polished interaction states. Graphics must carry useful
   information or establish a deliberate sense of place; a stack of
   bordered text cards with decorative icons does not meet this criterion.
   Selection, comparison and transitions should feel direct and tactile,
   with purposeful motion, reduced-motion alternatives and no loss of
   accessibility or responsiveness. Keep first-screen choices discoverable;
   do not exchange the wall of text for an obstructive splash screen.
   Judge actual rendered desktop and phone views, including initial and
   selected states, and observe motion in the browser. Passing functional
   tests or geometry checks cannot substitute for visual acceptance.
   Independent review must explicitly assess this criterion and cite the
   rendered evidence. The rejected initial design is not an acceptable
   visual reference or a previously approved treatment to preserve.

## P1 design opportunities

Comparison deltas and additional route context remain optional. Meaningful
route graphics and art direction are now mandatory under P0.9. Avoid turning
the redesign into a dashboard of competing widgets.

The existing palette is available, not a restriction on creative quality.
Build a coherent visual system rather than inheriting the rejected form's
typography, spacing and button treatment.

## Revised design direction

Use "Choose your rides" and "Your selected rides", not a completed calendar.
The four groups are Warm-up, Vicentine Hills, Monte Grappa / Asolo and
Brentha Valley; retain the supplied spelling and source identities. The
listed event range is 20-24 May 2027, with riding dates and departure
details still to be confirmed. Short/long are source variants, not fitness
or difficulty recommendations.

Aim for a premium editorial cycling experience and an interactive route
atlas, not an administrative dashboard. Establish a strong visual opening,
make route alternatives visually distinctive, and let the selected trip take
shape graphically. Use real cleared route data for meaningful diagrams;
decorative landscape artwork must not pretend to be verified terrain.
Preserve explicit units, accessible native selection and independent preview/
download actions. Choose exact composition and typography from rendered
desktop/phone evidence rather than treating the previous font sizes and
plain-card layout as binding. No unsolicited external provider requests or
uncleared imagery; rich local SVG/CSS graphics are viable on a static site.

Use the existing unrounded analysis distance and derived 250 m-window
ascent consistently for cards and aggregate totals; round only for display.
Source-listed/raw metrics remain labelled in details. Optional timing
retains unsupported-profile handling and is never an arrival promise.

Large comparison workspaces should be reached through secondary navigation,
not rendered as another competing Plan dashboard. Keep the current weather,
offline, preferences and organizer-information features discoverable without
duplicating their state or implying currentness.

## Architecture and risk boundaries

Prefer presentation changes in `js/trip-planner-view.mjs`,
`js/site-shell.mjs` and `assets/site.css`, plus narrowly related presentation
helpers if warranted. Reuse the verified catalog, itinerary/preferences
state, shared analysis store and download implementation. Do not change
public catalog identities, provenance, privacy consent defaults or saved
schemas merely to improve display names.

Existing event, weather and offline components should retain their behavior;
change their Plan placement/disclosure rather than duplicate their logic.
Other areas and the newly released primary riding controller are regression
boundaries. No new service, SDK upgrade, itinerary calendar editor,
fundraising/contact invention, training prescription or route re-import.

## Verification and completion

Focused model and packaged browser checks cover selection/replacement/
removal, revision acknowledgement, tombstones, download bytes/failures,
persistence opt-in/forget, same-document navigation, accessibility and
responsive geometry. New usability checks must fail against the old layout.
Retain privacy/weather/offline and legacy routing regressions. Inspect actual
desktop and phone screenshots and complete a natural end-to-end walkthrough.
Evaluate P0.9 as its own acceptance gate: the visual design must be compelling,
coherent and polished, not merely usable or free of overflow. Show a working
visual candidate before spending another long cycle certifying its behavior.
Build the public artifact and use the repository's broader suite to detect
regressions; report any baseline failure honestly.

Deliver this PRD, a SPARC implementation plan and a bounded Beads assignment.
Implementation requires a fresh independent reviewer PASS before the parent
commits/closes it. Preserve unrelated installer edits and existing untracked
documents. Do not publish automatically; hand off the reviewed local result.

## Consensus

The following is historical approval of the first functional brief, not
approval of P0.9 or of the user's rejected visual result.

Round one: product, design, engineering and cycling-trip domain approved.
UX requested direct native card selection, decision-point persistence
discovery, and stable focus/disclosures/announcements. All three corrections
are incorporated above.

Round two: five fresh final expert contexts each approved both the revised
PRD and SPARC plan, with no remaining mandatory corrections. Product and
engineering explicitly accepted the single integrated bead and the plan's
usability, value, feasibility and viability. Fresh contexts were necessary
because the runtime could not deliver follow-up messages to the original
synchronous experts. These are actual native expert votes; no external
hive-mind service was used.
