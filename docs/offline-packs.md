# Optional offline day packs

Implementation: `kotr27-800.20`. Chrome qualification only; Safari and fullscreen
remain explicitly deferred. Parent Chrome DevTools MCP offline qualification
succeeded as recorded below. The candidate is ready for fresh independent review;
that review remains required before acceptance. No deployment is authorized.

## Rider contract

The shared Plan / Explore / Prepare / Ride week shell has an **Offline day packs**
section. First select **Check online revision / preview**, choose source days and
review the exact release, resource count and bytes. **Download selected days /
replace pack** is explicit consent, not a side effect of visiting or remembering
an itinerary. A day includes its cleared variants, not an invented calendar date.
The selection replaces the saved set as a single transaction; Delete removes
the entire set. Reload once after saving before disconnecting.

Coverage: both HTML entries, first-party modules/styles, local GPX/FIT parsers,
model/briefing code, example, approved catalog and selected public geometry,
profiles and available sanitized GPX. Climbs are derived locally from that
revision, not organizer safety advice. FIT exports are unavailable. No participant
content, raw intake, remembered rider values, recordings or other personal files
enter a pack. Local file remembering remains a separate consent/store.

Mapbox/terrain, weather, live alerts and third-party resources are **not covered**.
First-ever offline entry is unavailable. Denied/evicted storage or missing bytes
invalidate the guarantee. Ordinary HTTP caching is not a pack. No persistent
storage permission is requested.

## Release and transaction design

* The builder emits `offline-release.json`, whose full SHA-256 binds the final
  HTML, rewritten dependency graph, approved catalog and every resource's full
  checksum/size. The route/day inventory is cross-checked against the verified
  public catalog; a rehashed contradictory preview is not trusted. The build
  still uses its explicit public input allowlist and atomic output-directory
  rename. The worker never accepts caller-supplied resource bytes or URLs.
* Registration occurs only on explicit save: `/kotr27/` on HTTPS, or a
  same-directory localhost test scope. No root-scope production registration,
  `skipWaiting`, `clients.claim`, wildcard caching, remote tiles or automatic
  update activation into an existing document.
* Cache names are `kotr27-pack:<scope-path>:<random-generation>`. The exact
  scoped database `kotr27-offline:<scope-path>` holds one state record including
  the active pointer, generation metadata, client pins and deletion epoch.
  Staging is reserved before writes. Every successful response is checked for
  exact size and SHA-256; the full staged set is checked again before one IDB
  transaction changes the active pointer. Cache Storage is **not** claimed to
  be transactional with IDB.
* Interruptions, fetch/hash failures and quota failures leave the old complete
  active pointer untouched. Abandoned staging is ignored and removed when the
  worker restarts/receives a status request. Existing document client IDs retain
  their old complete release; old generations are retired only after those
  clients disappear. A new navigation selects the active generation. Hashed
  dedicated-worker module imports can resolve from a retained complete
  generation: the content-addressed import graph is identical, never mutable
  HTML or route metadata from another release.
* Required bytes are rechecked on navigation/status and hashes checked on use.
  Missing/corrupt cached responses cannot be called complete. Online recovery
  may load a fresh whole document; disconnected incomplete entry explains that
  reconnection is required. No geometry/profile substitute is invented.
* The worker always bypasses caches for `offline-release.json` and the
  `X-KOTR-Freshness: 1` HTML probe. Uncontrolled entries retain the existing
  one-replacement entry check. Controlled entries use the explicit pack
  check/update/reload flow, not HTML-only automatic replacement.
* Saved-at and last network verification are separate. Offline/currentness
  failure never means current. Reconnect checks show changed releases. Updating
  the saved pack does not change an old tab's HTML/modules; reload is explicit.
  Old revision links remain blocked until the rider chooses the available
  revision. Existing itinerary revision acknowledgment remains in force.
* Known withdrawal/removal deletes that route's cached payloads **and the old
  shared catalog containing its metrics/annotations**, blocks those old paths
  (including export requests), clears active models/controls and leaves public
  tombstones. Conservatively, that generation now provides the explanatory
  shell only; reconnect and explicitly replace it for remaining permitted days.
  The shell can explain withdrawal offline; it is not labeled route coverage.
  Tombstones are sticky, including
  across pack deletion: an older release cannot silently resurrect a withdrawn
  route. A disconnected device cannot learn a withdrawal or recall an already
  downloaded file.

Limits are 25 MiB per route, 50 MiB selected payload including shell, and
100 MiB of generation payload including staging and retained old clients.
Origin quota must have 20% headroom; native quota errors are also caught.
Public metadata/response overhead is additional and covered by that headroom.
The existing personal library has its own more conservative 20 MiB limit;
packs never evict it. Close old tabs or delete packs explicitly if retention
prevents another stage.

Delete/global Forget increments a durable epoch **before** asynchronous work.
Installations carry the epoch observed at preview; delayed registration, another
tab and terminated workers cannot bypass it. Live worker downloads are aborted
and drained before unregistering. Reads never create caches. Global Forget
awaits independent confirmations for preferences, private files and offline
packs, and reports partial failure without claiming success. Only exact scoped
app cache names/registration are removed; unrelated origin stores survive.
Public lifecycle/withdrawal tombstones contain no personal values.

## Validation and parent MCP rehearsal

Relevant commands (Node and installed Chrome; no dependency installation):

```sh
node --test --test-concurrency=1 tests/offline-packs.mjs tests/release.mjs tests/release-lifecycle.mjs tests/preferences-browser.mjs tests/local-routes-browser.mjs tests/trip-planner-browser.mjs
node --test tests/route-pack.mjs tests/trip-planner.mjs tests/route-catalog.mjs tests/rider-preferences.mjs tests/route-analysis.mjs tests/route-state.mjs
git diff --check
```

Implementer run, 2026-11-25: **71/71** ordered browser/release checks and
**122/122** model/catalog checks passed; changed-JavaScript syntax and whitespace
checks passed. The bounded server's A → B → withdrawal HTTP smoke check passed.
Measured D1 generation payload: **780,678 bytes** for this candidate. These are
implementer observations, not independent review or MCP sign-off.

New tests use actual Chrome SW/CacheStorage/IDB, socket-level disconnection plus
Chrome offline emulation, native completed downloads before hashing, native file
input for disconnected parser imports, real worker termination mid-stage, real
quota override, hash/fetch failure, storage/worker denial, cache eviction,
two-document release pinning, changed revision links, verified withdrawal
artifacts and global Forget of remembered local files plus packs. Teardown:
Chrome, server connections, in-flight handlers, then artifact removal.

`tests/site-shell.mjs` has three **pre-existing failures** at line 81:
the broad `mapbox|terrain|flyover|config` request-name assertion also fails at
committed HEAD `e0c57d9`, in an isolated temporary source snapshot at all three
widths. It was not changed or relabeled passing. An initial overloaded parallel
browser run also had a Chrome startup timeout; sequential execution is used.
The parent will handle these tightly coupled prior `.12` regressions during
`.21` final qualification; this evidence update does not modify those tests.

### Recorded parent Chrome DevTools MCP evidence

Parent-reported observations, **2026-11-25, approximately 12:50–12:53 UTC**,
against the unchanged implementation candidate:

```sh
node tools/offline-review.mjs /tmp/kotr27-offline-review-20-parent 48128
```

The parent used isolated context `kotr27-offline20`, owned pages **5 and 6**,
MCP `evaluate_script` for UI button actions and state assertions, and MCP
`navigate_page`, `new_page` and offline emulation for navigation/disconnection.

* Initially there was no registration or cache. Check preview → select D1 →
  Save produced **Saved complete**, **780,678 bytes**, release prefix
  `a05cc651…`, one cache and one registration.
* After a controlled reload, the parent enabled **both MCP offline emulation
  and `POST /__fixture/offline` socket dropping**. Reload still loaded the app
  and ready trip planner; D1 briefing showed two SVGs and source facts.
  No external resources were observed. Currentness was explicitly unverified,
  the online check failed, and the exclusions copy was correct.
  `navigator.onLine` happened to remain **true** despite MCP emulation; the
  socket-level outage, not that flag, established disconnection.
* The actual offline GPX response returned **200**, **84,340 bytes**. Browser
  WebCrypto SHA-256 was
  `2b6de16bdd4c4f7cece67d24b0998456984bf7a38fadf4c4d454c5609c58d925`,
  matching the artifact manifest. This proves **served export bytes**, not
  OS download completion. Automated native completed-download tests provide
  the separate completion evidence.
* After reconnecting MCP and selecting fixture `online`, then `b`, the online
  check reported new release prefix `4acf1333…`. Saving D1 produced
  **780,622 bytes**. Existing page 5 retained revision A while two cache
  generations remained. New page 6 in the same context opened the old
  A-revision link with explicit **revision unavailable** and hidden briefing.
  Selecting B through `#site-revision` revealed B's **OFFLINE REHEARSAL**
  provenance, rather than silently replacing the old link.
* Switching to the withdrawal fixture and checking online hid route details,
  made GPX fetch return **410**, and displayed **saved shell only**.
  With socket dropping and MCP offline emulation restored, reload still
  loaded the shell, showed the D1 withdrawal warning, kept briefing hidden
  and returned **410** for GPX: no resurrection.
* Offline Delete left `caches: []`, no registration, and **Not saved / pending
  saves revoked**. A subsequent disconnected reload reached Chrome's error
  page rather than claiming an installed pack.

The parent closed only owned pages 5/6 and stopped the helper; the parent owns
artifact-directory removal. No implementation source was edited during this
qualification. MCP did **not** repeat private upload/global Forget, quota or
first-ever-offline tests; those retain their explicitly separate automated
evidence. These MCP observations complement the automated coverage, including
its native OS-download completion checks; they are not a claim that every
automated scenario was repeated through MCP. Fresh independent review is pending.

### Simple MCP artifact server

Run from the physical source root, using a **new** external directory:

```sh
node tools/offline-review.mjs /tmp/kotr27-offline-review-20
```

This builds validated A, changed-D1-revision B and D1-withdrawal rehearsal
artifacts, removes its temporary source snapshot, and serves only artifacts on
an automatically assigned `127.0.0.1` port printed at startup. An optional final
port argument selects a fixed port; it never stops another listener.
It stops after 20 minutes (or Ctrl-C). **Do not publish these
rehearsal revisions.** No real calendar/provenance update is asserted.

Substitute the printed port for `PORT` below.

1. MCP open the printed `http://127.0.0.1:PORT/kotr27/index.html?area=plan`.
   Wait for `#site-shell[data-ready=true]` and `#trip-planner[data-ready=true]`.
   Click `#offline-check`, check `#offline-days input[value=kotr-d1]`,
   then `#offline-save`. Wait for **Saved complete** in `#offline-status`;
   inspect bytes, saved revision and exclusions. Click `#offline-reload`.
2. Disconnect using MCP network emulation and/or
   `curl -X POST http://127.0.0.1:PORT/__fixture/offline` (drops app sockets).
   Reload. Open D1 via its Plan preview link, inspect the linked profile/text,
   return to Plan and click `#trip-gpx-rwgps-57874121`. Await the browser's
   completed download; compare its SHA-256 with the artifact manifest. Check
   offline/currentness copy and FIT/terrain/weather exclusions.
3. Reconnect MCP and `curl -X POST http://127.0.0.1:PORT/__fixture/online`.
   Preserve an old tab/link. Switch fixture with
   `curl -X POST http://127.0.0.1:PORT/__fixture/b`. Click `#offline-check`,
   review changed revision, reselect D1 and save. The old tab remains pinned;
   reload enters B. An A-revision link must not silently select B; explicitly
   choose B with `#site-revision`. Remembered itinerary changes require ACK.
4. `curl -X POST http://127.0.0.1:PORT/__fixture/withdrawn`, then
   `#offline-check`. D1 details/export must disappear; an old GPX fetch returns
   410. Disconnect/reload to confirm the tombstone, not a permitted rollback.
5. Click `#offline-delete`: verify deletion, then disconnected reload cannot
   claim an installed pack. For global Forget, also import/remember a harmless
   test file and use `#preference-forget`; verify all three confirmations and
   no remaining local file view. Leave unrelated origin storage untouched.

The recorded MCP evidence complements these automated checks, never being
replaced by a headless pass. The recipe above includes optional repetitions
beyond the recorded MCP run; independent review remains required.

## Persistent public-corridor cache decision — kotr27-nvn.6 (2026-11-30)

**Decision: reuse the existing SDK's ordinary visited-tile cache; do not build
a second cache or corridor downloader.** This is a design/evidence decision,
not a feature, deployment approval, entitlement certification, or new offline
guarantee. Extra storage/download budget authorized by this decision: **zero**.
Any cache controls, retention enforcement, prefetch, downloadable map pack,
self-hosting or provider change require separate owner approval and decomposition.
The retention/licensing questions below also apply to continued SDK reuse;
the recommendation does not silently certify the old SDK against current terms.

### Evidence and permission boundary

All external sources below were retrieved **2026-11-30 UTC**, successfully over
HTTPS without credentials. These are primary publisher sources, not search
snippets. Public terms are evidence, not proof of this account's agreement,
entitlement, applicable jurisdiction, pricing or permission.

| Source | Relevant finding / limitation |
|---|---|
| [Mapbox Terms of Service](https://www.mapbox.com/legal/tos), page last updated March 31, 2024 | Says these terms govern unless there is an active executed order. Owner must identify the governing agreement; no account or credential inspection was performed. |
| [Product Terms landing page](https://www.mapbox.com/legal/product-terms) | The former `/legal/service-terms/` redirects here. The substantive current terms are a linked PDF, not the landing page's hidden FAQ text. |
| [Linked Product Terms, October 20, 2026](https://cdn.prod.website-files.com/609ed46055e27a02ffc0749b/6ad79764a359d21b46049ea4_Mapbox%20Product%20Terms%20%28October%2020%2C%202026%29.pdf) | §1.9 defaults to human-interaction queries, prohibits bulk/automated queries and systematic downloading, and restricts storage except where expressly permitted. §2.8.1 expressly allows Mapping API content caching on the requesting end user's same device for **at most 30 days**, populated directly from Mapping APIs; prohibits distribution/proxying and changing mobile SDK cache limits. §1.10 separately restricts redistribution. This is not blanket permission for a web offline downloader. |
| [Maps APIs caching](https://docs.mapbox.com/help/dive-deeper/api-caching/) and [Raster Tiles API](https://docs.mapbox.com/api/maps/raster-tiles/) | Device freshness and CDN freshness differ. Raster defaults are `max-age=43200,s-maxage=300` (12 h device / 5 min CDN); actual response headers govern. Clearing the device cache cannot invalidate the CDN. A cache header alone is not a storage/download license. |
| [Offline maps](https://docs.mapbox.com/help/dive-deeper/mobile-offline/) | Describes **Android/iOS** offline regions, their resources and 750 unique tile-pack limit. Neither that limit nor mobile MAU billing is a GL JS offline-pack entitlement or a count of individual tiles. |
| [Terrain-DEM v1](https://docs.mapbox.com/data/tilesets/reference/mapbox-terrain-dem-v1/) | Available **only through Mapbox SDKs**, not the Raster Tiles API. Data ceiling z14; higher zoom interpolates, not new elevation detail. Updates have no fixed schedule. Do not substitute another endpoint or copy this DEM into a self-hosted pack. |
| [Satellite reference](https://docs.mapbox.com/data/tilesets/reference/mapbox-satellite/) | Global coverage through z16, regional z18, select z21+ detail; no fixed imagery update schedule. A source's reported maxzoom is not proof of native imagery detail everywhere. |
| [Attribution guide](https://docs.mapbox.com/help/dive-deeper/attribution/) and Product Terms §1.4 | Keep the Mapbox logo, linked © Mapbox / © OpenStreetMap notices, Improve this map, and applicable supplier/TileJSON attribution visible and legible, including when displaying cached data. Do not copy mobile-specific examples as an exhaustive web supplier list. A future offline display must preserve required attribution resources; hiding controls to save space is not permitted. |
| [GL JS clearStorage](https://docs.mapbox.com/mapbox-gl-js/api/properties/#clearstorage) | Clears the library tile cache, not necessarily the browser HTTP cache. Current API documentation is not used as a substitute for the pinned implementation below. |

The PDF was read with `pdftotext -layout - -` from the linked download (344,156
bytes; SHA-256 `e92f762d954e30fb637b24863898779ad9bbe167fd927d735266bfacb0c55ec2`).
The landing page also points Japanese customers to separate Japan terms; those
were not assessed. No source was inaccessible, but no signed order, legal
interpretation from Mapbox, billing arrangement or account-specific approval
was available. Owner must confirm those, including whether the intended cycling
use falls under the additional vehicle-use licensing in §1.2.2. This study does
not decide that classification.

**Distinguish five activities:**

* **Ordinary visited-tile retention:** SDK fetches for the explicit public terrain
  view and reuses fresh responses. Public §2.8.1 supports bounded same-device
  caching, subject to the applicable agreement and SDK/source restrictions.
* **Speculative prefetch:** requests ahead of visibility, including a corridor
  sweep or preload-only camera journey. Not authorized here; a human clicking
  “download” does not by itself resolve §1.9's systematic-download restriction.
* **Downloadable offline packs:** require a complete resource inventory,
  licensing, user consent, transactional completeness and expiry handling.
  Mobile documentation does not grant this to GL JS. Current first-party packs
  explicitly exclude Mapbox and remain unchanged.
* **Self-hosting:** not permission to redistribute Mapbox cached content.
  Atlas has separate licensing and restrictions (§2.1); it is not a workaround.
* **Provider change:** evaluate independently licensed imagery/DEM, attribution,
  redistribution/offline rights, native detail, provenance, costs and renderer
  compatibility first. No provider migration is recommended or performed here.

### What pinned GL JS 2.15.0 actually does

Canonical source, all retrieved 2026-11-30:
[tile_request_cache.js](https://github.com/mapbox/mapbox-gl-js/blob/v2.15.0/src/util/tile_request_cache.js),
[ajax.js](https://github.com/mapbox/mapbox-gl-js/blob/v2.15.0/src/util/ajax.js),
[mapbox.js](https://github.com/mapbox/mapbox-gl-js/blob/v2.15.0/src/util/mapbox.js),
[raster_tile_source.js](https://github.com/mapbox/mapbox-gl-js/blob/v2.15.0/src/source/raster_tile_source.js),
and [index.js](https://github.com/mapbox/mapbox-gl-js/blob/v2.15.0/src/index.js).
Raw source was read at the corresponding
`https://raw.githubusercontent.com/mapbox/mapbox-gl-js/v2.15.0/` paths.
`tile_request_cache.js` SHA-256:
`e505c78c98870a6aecad22b57d9944424a68fbf9845582c8aeff9ea2f1d0df17`.
The [actual pinned distribution](https://api.mapbox.com/mapbox-gl-js/v2.15.0/mapbox-gl.js)
was also retrieved: 985,978 bytes, SHA-256
`302ee91531bc123693caa52eb74f71a2fb9ff61311f54d59ec3c04325dc5b2f7`,
matching the .3/.4/.5 measurement pin.

* In the Fetch path, `hasCacheDefeatingSku` requires a Mapbox HTTP URL containing
  `sku=`. It consults origin Cache Storage **`mapbox-tiles`**, not the first-party
  service worker. This is not a general-purpose cache for arbitrary URLs;
  the XHR fallback does not run this Cache API path.
* **Actual SDK keys:** `stripQueryParameters` removes all query parameters
  except `language` and `worldview`; it preserves the URL path/format. Thus SDK
  storage keys omit token/SKU even though network requests remain authenticated.
  This is verified SDK behavior, **not an instruction to strip authentication
  from application requests or keys**. Do not replace real cache keys with the
  token-free source/z/x/y identities used only for evidence accounting. The SDK
  namespace has no app-scope, account or schema-version partition.
* `ajax.js` only passes successful `response.ok` network responses to caching,
  after fully reading the body and checking cancellation. `cachePut` refuses
  `no-store`; sets `Expires` from request time plus `max-age` when present; needs
  an expiry at least seven minutes from request time. `isFresh` requires future
  expiry and no `no-cache`. `no-cache` responses can be stored but are not served
  as fresh. Failed/unauthorized fetches are not saved via this path.
* Reads delete the matched entry and reinsert a clone only if fresh, producing
  access-order LRU. A stale response triggers ordinary fetch, **not a stale
  offline fallback**. The SDK explicitly avoids its own `If-None-Match`
  revalidation because of CORS; browser/CDN caching and revalidation remain
  separate layers.
* Defaults: **500 entries**, enforcement threshold **50** (triggered when the
  counter exceeds it), first check after page load because the counter starts
  at Infinity. Raster loads notify `cacheEntryPossiblyAdded`; a worker removes
  oldest keys above the limit. Checks/deletes are asynchronous: 500 is not a
  strict instantaneous ceiling. The “50MB / 100KB” source comment is an
  approximation, **not byte accounting or a 50 MiB quota**.
* Expiry is tested on access, not by an idle TTL sweeper. Unvisited expired
  entries can remain until eviction/clear/browser deletion. In particular,
  **this code does not establish a hard 30-day physical-retention ceiling**.
  Owner/provider disposition of that mismatch with current §2.8.1 is needed;
  an old SDK's availability is not proof of current contractual compliance.
  Even a future foreground cleanup cannot promise deletion while a browser is
  suspended. Do not invent such a guarantee.
* Cache Storage can survive page reload; browser eviction, quota denial,
  disabled storage and site-data clearing can remove/prevent it. There is no
  persistence permission or guaranteed complete geographic coverage.
  `mapboxgl.clearStorage` delegates to deletion of `mapbox-tiles`; it is
  origin-wide for this SDK, not a per-route/per-tab erase, and does not erase
  browser HTTP cache, personal stores or first-party packs.

This persistence is **distinct from `maxTileCacheSize: 32` per-source in-memory
retention**. Accepted .3 observations in [route-flyover.md](route-flyover.md#cache-measurement-baseline--kotr27-nvn3-2026-11-30)
show fresh satellite/DEM SDK matches on A→B→A, exit/reentry and reload with no
observed tile-network requests in those phases. Whole-matrix desktop satellite
finished bytes fell from 3,849,659 cold to 96,571 warm; phone 1,811,676 to 17,597.
Those are **lower bounds**, not complete totals: 21/12 desktop and 7/4 phone
satellite requests were unfinished/failed. DEM completed cold bytes were
2,059,993 for 11 desktop tiles and 1,518,825 for 9 phone tiles; warm had no
observed DEM network request. Decoding/rendering still occurs; request counts,
normalized identity counts and Cache `put` counts are not download counts.

Assignment/live .3 closure records independent acceptance; its earlier doc
“awaiting review” wording is historical, not a fresh release claim. Accepted
.4 (`9edc847`) reused one public map/source set. Accepted .5 (`d4ba961`) retained
32 after twelve fixed 16/32/64 matrices: 64 reduced bitmap calls but increased
texture allocations/retention. Neither network, latency nor total-memory
improvement is inferred. .3/.4 artifacts include **pending, unaccepted .11 HUD**
code; retain that provenance, not a clean-baseline fiction. Evidence roots:
`/tmp/kotr27-nvn3-final-4ao5x70o/`, `/tmp/kotr27-nvn4-final-_kl66teo/`;
.5 matrix names and validation are recorded in the finite-retention section
of `route-flyover.md`. No browser/provider journey was rerun for this design.
The parked .9 marker and .11 final-HUD acceptance blockers remain unchanged.

### Public-corridor sizing, not a download manifest

Only the seven current, public, redistribution-approved sanitized GPX geometries
in `assets/route-pack.json` were used. `readRoutePack` validated the whole
allowlisted public graph. Pointer SHA-256:
`e6981c902cd148518f2c7035b2f67c40003fe200e69cb30d582df7950b70c993`;
manifest SHA-256:
`7f5e6be4133ce03c983e53194e491aa8580638c6f2c8bb5cfb36a768d2709fdc`.
Its approval is **route names and sanitized geometry/downloads only**, dated
2026-11-24, not a license to redistribute provider tiles or original intake.
Route labels/dates remain provisional. The pinned manifest supplies all seven
geometry paths/hashes; the command below prints and verifies them. No private
route, participant store, source FIT or raw intake was opened. Total catalog
distance is 432.521 km **before overlap deduplication**.

Method: Web Mercator XYZ, radius 6,378,137 m, straight segments through every
GPX point (no simplification); one GPX track segment per route verified.
Intersect each segment's circular buffer with z18 tile rectangles, then union
sets and derive lower-zoom ancestors. Buffer half-widths **250 m / 500 m**
give nominal **0.5 km / 1 km full corridor widths**, including endpoints.
Projection radius is conservatively scaled using the northernmost latitude
plus the half-width latitude margin, not one degree treated as a metre.
The local latitude span is 45.7010–45.9579°; scale variation is below 0.5%.
Projected radii are 359.630614 / 719.290733 m. Segment-to-rectangle distance
tests, floor-rounded inclusive candidate bounds and set unions avoid sparse
point-only undercounts and double-counting crossings/shared routes.
Longest input segment is about 312 m; this estimates the published polyline,
not unrecorded road geometry.

| Source zoom | All seven, 0.5 km | All seven, 1 km | Sum of seven separately, 1 km | A∪B, 1 km |
|---|---:|---:|---:|---:|
| 10 | 4 | 5 | 15 | 2 |
| 11 | 9 | 10 | 24 | 4 |
| 12 | 21 | 22 | 48 | 9 |
| 13 | 54 | 56 | 105 | 22 |
| 14 | 154 | 166 | 284 | 64 |
| 15 | 423 | 501 | 804 | 194 |
| 16 | 1,205 | 1,624 | 2,492 | 601 |
| 17 | 3,758 | 5,656 | 8,503 | 2,092 |
| 18 | 12,889 | 20,749 | 30,886 | 7,681 |

A/B are `rwgps-57873183` / `rwgps-57874024`, the public Vicentine short/long
pair used in .3. For all seven, z10–18 sum is **28,789 unique vs 43,161**
separately counted tiles at 1 km: overlap is material. Deduplication is within
each provider/source/format/zoom, **never between satellite and DEM**.

Sizing assumptions, **not measured complete-corridor averages or hard maxima**:
satellite 256px encoded payload **15–80 KiB/tile**; DEM 512px
**100–400 KiB/tile** (provider buffering may add edge pixels). .3's finished
satellite subset is about 17–18 kB/tile and DEM about 169–187 kB/tile, useful
only as a plausibility check. Canceled satellite bodies remain unknown; samples
do not establish a distribution over all routes/zooms. Assume a separate
**20% planning allowance** on payload for metadata, headers, format variation
and bookkeeping; this is not a measured browser-overhead bound. No sample
tiles were downloaded for this estimate.

| Coverage (source zooms inclusive) | Unique tiles, 0.5 / 1 km | Encoded payload MiB, 0.5 km | Encoded payload MiB, 1 km |
|---|---:|---:|---:|
| Seven routes, satellite overview/detail z10–16 | 1,870 / 2,384 | 27.39–146.09 | 34.92–186.25 |
| Seven routes, satellite closer detail z10–18 | 18,517 / 28,789 | 271.25–1,446.64 | 421.71–2,249.14 |
| Seven routes, DEM z10–14 | 242 / 259 | 23.63–94.53 | 25.29–101.17 |
| A∪B satellite z10–18 | 6,839 / 10,669 | 100.18–534.30 | 156.28–833.52 |
| A∪B DEM z10–14 | 94 / 101 | 9.18–36.72 | 9.86–39.45 |

MiB = 2²⁰ bytes; row range = tiles × assumed KiB / 1024, rounded to two
decimals. Seven-route 1 km satellite z10–18 plus DEM totals **447–2,350 MiB
payload**, or about **536–2,820 MiB** with the 20% planning allowance.
Even the z10–16 alternative plus DEM is about **72–345 MiB** with allowance.
This would dwarf the existing 50 MiB first-party active-pack limit.
Reducing detail is a different product choice, **not an authorized optimization**.

These are source zooms, not necessarily camera zooms (satellite tileSize 256,
DEM 512). At this latitude z16/z18 satellite tile footprints are about 425/106 m,
nominal pixel spacing 1.66/0.42 m; z14 DEM is about 1.7 km / 3.3 m per pixel.
Pixel spacing is not imagery or elevation accuracy. Counts exclude z0–9,
satellite z19–22, styles/TileJSON/SDK/attribution resources, transfer retries,
revalidation, retained older generations and decoded/GPU memory. DPR/@2x
imagery or different formats need new byte assumptions. Native views can request
outside the strip, especially pitched horizon/side views, or higher detail;
this is **not complete offline camera coverage** or a whole-world/all-zoom plan.

#### Reproduce locally (Python 3 standard library; no network or writes)

First validate the actual public graph:

```sh
node --input-type=module -e 'import {readRoutePack} from "./tools/route-pack.mjs"; const p=await readRoutePack(process.cwd()); console.log(p.pointerBytes.toString(), p.pack.catalog.routes.length);'
```

Run this Python block from the project root (e.g. paste into `python3` stdin).
It prints only public IDs/hashes and aggregate counts, never request URLs or
credentials. Changing the pinned input must produce a new estimate, not reuse
the table.

```python
import json, hashlib, math, xml.etree.ElementTree as ET
from pathlib import Path
H = "7f5e6be4133ce03c983e53194e491aa8580638c6f2c8bb5cfb36a768d2709fdc"
pointer = Path("assets/route-pack.json").read_bytes()
assert hashlib.sha256(pointer).hexdigest() == "e6981c902cd148518f2c7035b2f67c40003fe200e69cb30d582df7950b70c993"
assert json.loads(pointer)["sha256"] == H
raw = Path(json.loads(pointer)["path"]).read_bytes()
assert hashlib.sha256(raw).hexdigest() == H
C, Z = 2 * math.pi * 6378137, 18
tile = C / 2**Z
routes, latitudes = {}, []
for route in json.loads(raw)["catalog"]["routes"]:
    rev = next(v for v in route["revisions"] if v["id"] == route["currentRevisionId"])
    assert all(o["rights"]["access"] == "public" and
               o["rights"]["redistribution"] == "approved" and
               o["status"] != "withdrawn" for o in (route, rev))
    g = rev["geometry"]
    b = Path(g["path"]).read_bytes()
    assert hashlib.sha256(b).hexdigest() == g["sha256"]
    xml = ET.fromstring(b)
    assert len(list(xml.iter("{http://www.topografix.com/GPX/1/1}trkseg"))) == 1
    points = [(float(p.attrib["lon"]), float(p.attrib["lat"]))
              for p in xml.iter("{http://www.topografix.com/GPX/1/1}trkpt")]
    latitudes.extend(abs(lat) for lon, lat in points)
    routes[route["id"]] = [(C * (lon / 360 + .5),
        C * (.5 - math.asinh(math.tan(math.radians(lat))) / (2 * math.pi)))
        for lon, lat in points]
    print("input", route["id"], len(points), g["sha256"])

def intersects(a, b, x, y, radius):
    lo, hi = (x * tile, y * tile), ((x + 1) * tile, (y + 1) * tile)
    d = (b[0] - a[0], b[1] - a[1])
    t0, t1 = 0., 1.
    for i in (0, 1):  # Segment/rectangle intersection via slab clipping.
        if d[i] == 0:
            if not lo[i] <= a[i] <= hi[i]:
                t0 = 2.
                break
        else:
            u, v = (lo[i] - a[i]) / d[i], (hi[i] - a[i]) / d[i]
            t0, t1 = max(t0, min(u, v)), min(t1, max(u, v))
    if t0 <= t1:
        return True
    dist = min(sum(max(lo[i] - p[i], 0, p[i] - hi[i])**2 for i in (0, 1))
               for p in (a, b))
    dd = d[0]**2 + d[1]**2
    for p in ((lo[0], lo[1]), (lo[0], hi[1]), (hi[0], lo[1]), (hi[0], hi[1])):
        t = max(0, min(1, sum((p[i] - a[i]) * d[i] for i in (0, 1)) / dd)) if dd else 0
        dist = min(dist, sum((p[i] - a[i] - t * d[i])**2 for i in (0, 1)))
    return dist <= radius**2

def count(tiles, z):
    return len({(x >> (Z - z), y >> (Z - z)) for x, y in tiles})

assert intersects((-tile, tile / 2), (2 * tile, tile / 2), 0, 0, 0)
assert not intersects((-tile, -tile), (-tile, -tile), 0, 0, tile)
assert intersects((-tile, -tile), (-tile, -tile), 0, 0, 1.415 * tile)
for half in (250, 500):
    radius = half / math.cos(math.radians(max(latitudes) + half / 110000))
    sets = {}
    for rid, points in routes.items():
        s = set()
        for a, b in zip(points, points[1:]):
            for x in range(math.floor((min(a[0], b[0]) - radius) / tile),
                           math.floor((max(a[0], b[0]) + radius) / tile) + 1):
                for y in range(math.floor((min(a[1], b[1]) - radius) / tile),
                               math.floor((max(a[1], b[1]) + radius) / tile) + 1):
                    if (x, y) not in s and intersects(a, b, x, y, radius):
                        s.add((x, y))
        sets[rid] = s
    union = set().union(*sets.values())
    ab = sets["rwgps-57873183"] | sets["rwgps-57874024"]
    print("width", 2 * half, "projected radius", round(radius, 6))
    for z in range(10, 19):
        print(z, count(union, z), sum(count(s, z) for s in sets.values()), count(ab, z))
    for label, s in (("all", union), ("AB", ab)):
        for top in (14, 16, 18):
            n = sum(count(s, z) for z in range(10, top + 1))
            print(label, "10-" + str(top), n,
                  "sat MiB", [round(n * k / 1024, 2) for k in (15, 80)],
                  "DEM MiB", [round(n * k / 1024, 2) for k in (100, 400)] if top == 14 else "n/a")
```

### Conditional lifecycle design — proposals, not current SDK behavior

The following is a bounded follow-up specification **only if separately
approved and licensed**. Do not patch SDK internals, alter real cache keys,
extend server expiry, or claim these policies already exist.

* **Budget choice:** default remains no additional store/prefetch. Candidate
  visited-response budgets for owner selection: 64 MiB mobile / 128 MiB desktop,
  **including metadata and staging**, with at least 20% origin quota headroom.
  Check `navigator.storage.estimate()` before admission; unknown quota means
  no new persistent writes, not unlimited space. Protect personal-library and
  first-party-pack reservations and never evict their bytes. Count any SDK
  cache against a total terrain allocation rather than duplicate it invisibly.
  These limits do not fit a guaranteed seven-route close-detail pack; an owner
  choosing one must explicitly choose a different budget/coverage contract.
* **Transfer choice:** no extra download by default. An approved trial could
  propose a user-visible 25 MiB/session extra-transfer ceiling, two concurrent
  requests and zero background retries. These are proposed limits, not permission
  to prefetch or existing SDK throttles. Meter actual streamed bytes including
  failed/partial bodies where observable; unknown transfer totals cannot be
  advertised as under budget. Ordinary interactive rendering needs its own
  preserved finite request budget; do not silently count all rendering as a
  25 MiB download or degrade source resolution to fit it.
* **Admission/eviction:** only entitled, successful, complete, readable,
  validated responses; reject opaque/error/401/403/429/no-store bodies. Reserve
  bytes before writing, catch quota failure, discard incomplete entries. Evict
  expired entries first, then least-recently-used unpinned terrain entries until
  within quota; never evict first-party or personal data. Account for temporary
  old/new overlap. If current visible resources prevent staying within budget,
  skip persistence rather than exceed it. Do not assume a count cap is a byte cap.
* **Age/freshness:** proposed serve-until = minimum of actual provider expiry,
  contractual expiry and a 24 h product recheck ceiling; no stale-on-error
  override. Respect `no-cache` revalidation and `Vary`; if required validation
  is unavailable, do not serve the entry as fresh. Proposed retained age ≤7
  days from original successful acquisition,
  never renewed by reads and never above the public 30-day permission ceiling.
  Expired bytes should be removed on startup/access and while active, with
  failure reported. Owner/provider must resolve dormant-device physical
  retention before promising a hard deadline; do not use “7 days” UI copy as
  proof of deletion. Store saved-at and last-network-verified separately.
  “Cached” is not “current”; reconnect checks cannot defeat upstream CDN TTL.
* **Keys/versioning:** for any approved app-owned cache, preserve actual
  authenticated request semantics, relevant query/headers, provider, source,
  source revision where available, format, tileSize/DPR, language/worldview and
  schema version. Bind authorization/account context and purge/invalidate on
  its change; never share responses across entitlements. Do not expose tokens
  in diagnostics or exports. Do not “upgrade” the SDK's shared normalized keys
  into an app-owned cache; reusing the SDK means leaving that implementation
  alone and explicitly resolving its limitations. Mutable satellite/DEM
  versions require freshness checks, not a fictitious immutable source hash.
* **Consent/privacy:** retain explicit public-terrain opt-in and terrain-off
  behavior; no private route may enter a provider request, estimate or cache
  index. A future map download needs a separate exact public-route/zoom/width,
  estimated-byte/expiry/attribution preview and explicit consent; remembering
  an itinerary is not consent. Tile access itself can reveal viewed areas;
  keep diagnostics aggregate and token-free. No sync/export of provider cache.
* **Clear/cancel:** a separate terrain-clear control must explain origin-wide
  SDK scope and possible HTTP-cache remnants. Quiesce every owned renderer and
  coordinate tabs before clearing; prevent late writes using a durable cancel
  epoch, abort/drain work and verify deletion before reporting success.
  No promise to clear another app's stores or all browser history. Integrate
  global Forget only through separately reviewed confirmations; denial or a
  racing tab is a partial failure, not success. User cancel stops scheduling and
  aborts requests, removes staging, preserves the previous valid generation,
  and never silently resumes after reload.
* **Partial/offline failure:** ordinary visited caching has no “download
  complete” state. Missing/expired/evicted tiles show unavailable terrain and
  keep the first-party route/profile usable; never claim an offline terrain
  guarantee or invent elevation. A future licensed pack would need a verified
  complete inventory including styles/attribution, transactional activation,
  explicit currentness and expiry, rollback-safe staging, corruption/quota
  tests, and an honest incomplete state. Cache Storage alone is not atomic.
* **First-party separation:** `tools/offline-worker.js` and
  `js/offline-contract.mjs` retain their exact allowlist/checksum contract,
  25 MiB route / 50 MiB active / 100 MiB generations limits, 20% quota headroom,
  explicit save/replace, epoch fencing and sticky withdrawal tombstones.
  Do not add provider URLs to that manifest or worker. Known withdrawn public
  routes must cease eligibility for any future corridor plan; remove route
  associations and unneeded owned tiles without removing another permitted
  route's shared coverage. Offline devices cannot learn a new withdrawal.
  Provider expiry/revocation is separate from route withdrawal and must not
  erase or weaken the existing first-party tombstone/privacy contract.

### Owner decisions and future acceptance gates

Before any implementation, owner must settle: governing account agreement and
jurisdiction; continued pinned-SDK storage/30-day-retention compliance; web
prefetch/offline permission for **both** satellite and SDK-only DEM; direct
API versus qualified-renderer billing and supplier attribution; public-route
eligibility on withdrawal; intended camera/DPR/zoom/width coverage; mobile vs
desktop byte limits, session download cost and freshness UX; cross-tab/shared
origin ownership; and deletion expectations while devices are dormant.
No account entitlement is inferred from a working token or from these estimates.

A separately authorized follow-up must demonstrate:

1. Written applicable permission/owner decisions and pinned provider/SDK/source
   constraints before any new prefetch or persistent-write path.
2. The same `.3` finite cold/warm/reload A-B-A workload and source-separated
   completed transfers, canceled-byte uncertainty, decode/render and supported
   memory evidence; improvement beyond existing caching, not just fewer
   request events. Preserve native detail, public-only routing and attribution.
3. Measured response-size distributions within a separately permitted finite
   sample; recomputed corridor counts for chosen coverage; explicit bounds for
   bytes, age, quota, concurrent/staging work and download costs. Reject any
   “complete offline” claim without whole-inventory evidence.
4. Fresh independent tests for denied/evicted storage, expired/unauthorized
   responses, no-store, corruption, interruption/cancel/late writes, reload,
   multi-tab clear/Forget, entitlement/source-version changes, withdrawal and
   partial/offline states, preserving unrelated origin stores and first-party
   pack behavior. Legal/product acceptance of dormant-retention limitations
   must precede any hard-retention promise.

**Validation for this decision:** public graph validator passed; local
standard-library corridor calculation completed for both widths and both
all-route/A-B unions; the embedded Python block was executed verbatim, including
its three geometric assertions. Direct enumeration at each coarse z10–16
independently matched the 1 km union's z18-derived ancestor counts. Expected
totals, hashes and table arithmetic checked;
`git diff --check -- docs/offline-packs.md` passed. Canonical SDK,
current legal PDF and provider documentation were read as listed above.
Documentation-only scope: no browser workloads, tile fetches, bulk requests,
provider switch, credentials access, service-worker changes or full test suite.
Only this file is changed by .6; independent review remains required.
