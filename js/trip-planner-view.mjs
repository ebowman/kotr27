import { emptyItinerary, itineraryRows, chooseRoute, tripTotals } from './itinerary.mjs';
import { plannerAnalysis, routeSourceLink, downloadRoutes, browserDownload } from './trip-planner.mjs';
import { routePace, paceScenarios, formatDuration } from './route-pace.mjs';
import { createCatalog } from './route-catalog.mjs';
import { installTripAtlas, drawTripProfile, installTripTrace, publicGraphicRoutes } from './trip-route-graphics.mjs';

const node = (tag, text, parent) => {
  const e = document.createElement(tag); e.textContent = text; parent.append(e); return e;
};
const km = n => (n/1000).toFixed(1);
const text = (element, value) => { if (element.textContent !== value) element.textContent = value; };
const groups = {'kotr-d1':'Warm-up', 'kotr-d2':'Vicentine Hills',
  'kotr-d3':'Monte Grappa / Asolo', 'kotr-d4':'Brentha Valley'};
const routeName = route => route.name.replace(/^D[1-4][LS]?[_ ]/, '').replaceAll('_', ' ');

export function installTripPlanner(parent, {pack, catalog, read, preferences, preview, openRoute, openPreferences, analysisFor, atlasParent}) {
  const analyses = new Map(), errors = new Set(), dayNodes = new Map();
  let itinerary = preferences.snapshot().itinerary ?? emptyItinerary();
  let generation = 0, busy = false, outcomes = [], pending = true;
  const root = node('section', '', parent);
  root.id = 'trip-planner'; root.setAttribute('aria-label', 'Choose your rides');
  const atlas = atlasParent ? installTripAtlas(atlasParent) : null;
  function button(parent, text, id, action) {
    const b = node('button', text, parent); b.type = 'button'; b.id = id; b.onclick = action; return b;
  }
  function details(parent, text, id) {
    const d = node('details', '', parent); d.id = id; node('summary', text, d); return d;
  }
  function update(dayId, routeId, acknowledge = false) {
    preferences.setItinerary(chooseRoute(catalog, itinerary, dayId, routeId, {acknowledge}));
    if (acknowledge || routeId === null) {
      const group = dayNodes.get(dayId);
      (group.cards.find(c => !c.radio.disabled)?.radio ?? group.legend).focus();
    }
  }
  async function download(choices) {
    if (busy) return;
    const request = generation;
    busy = true; outcomes = []; render();
    await downloadRoutes({catalog, choices, format:'gpx', read, handoff:browserDownload,
      isCurrent:() => generation === request,
      report:result => { outcomes.push(result); render(); }});
    busy = false; render();
  }

  // Mount once. Async analysis, preferences, pace and download emissions only
  // update leaf text/state: native focus and disclosure state belong to the user.
  const overview = node('div', '', root); overview.className = 'trip-overview';
  const overviewText = node('div', '', overview); overviewText.className = 'trip-overview-text';
  node('h2', 'Your selected rides', overviewText);
  const summary = node('p', '', overviewText); summary.id = 'trip-summary'; summary.tabIndex = -1;
  summary.setAttribute('role', 'status'); summary.setAttribute('aria-live', 'polite'); summary.setAttribute('aria-atomic', 'true');
  const persistence = node('div', '', overviewText); persistence.className = 'trip-persistence';
  const memory = node('span', '', persistence); memory.id = 'trip-persistence';
  button(persistence, 'Remember choices…', 'trip-remember', openPreferences);
  const actions = node('div', '', overview); actions.className = 'site-actions';
  const batch = button(actions, 'Download selected GPX', 'trip-download-gpx',
    () => download(itinerary.choices.map(c => ({...c}))));
  const results = node('p', '', overview); results.id = 'trip-download-results';
  results.setAttribute('role', 'status'); results.setAttribute('aria-live', 'polite');
  const trace = installTripTrace(overview);
  const choicesRoot = node('div', '', root);
  choicesRoot.className = 'trip-choices';
  const choicesHeading = node('div', '', choicesRoot); choicesHeading.className = 'trip-choices-heading';
  node('h2', 'Choose your rides', choicesHeading);
  node('p', 'Four chapters. Your kind of week.', choicesHeading);
  const more = details(root, 'Totals, modeled time & download details', 'trip-totals-details');
  node('p', 'The atlas is a simplified north-up diagram of the cleared public tracks, not a navigation map or verified road conditions. Numbered markers identify ride groups, not towns or departure points. Elevation profiles use the derived 250 m windows, with identical distance and elevation axes within each group; shapes are not difficulty ratings.', more);
  node('p', 'Cards and totals use the same unrounded horizontal distance and derived ascent (250 m windows), rounded only for display. Window ascent can omit short hills; source-listed and raw point gains differ and are not calibrated to agree. Totals cover selected rides only, not a calendar.', more);
  const timing = node('p', '', more); timing.id = 'trip-time';
  const list = node('ul', '', more); list.id = 'trip-itinerary';
  node('p', 'GPX is a sanitized track without cues, timestamps or device metadata. FIT unavailable: no sanitized writer; GPX is never renamed to FIT. No verified facility POIs.', more);
  node('p', 'Browsers may block multiple downloads. “Handed to browser” is not proof of saving; check your Downloads, allow multiple files if wanted, or retry individual files. Shared files are offered once per batch.', more);

  function mountDay(day) {
    const section = node('fieldset', '', choicesRoot); section.className = 'trip-day'; section.id = `trip-group-${day.id}`;
    section.dataset.group = String(catalog.data.days.findIndex(d => d.id === day.id)+1);
    const legend = node('legend', groups[day.id] ?? day.name, section); legend.tabIndex = -1;
    const notice = node('div', '', section); notice.className = 'trip-change'; notice.setAttribute('role', 'status');
    const warning = node('p', '', notice), changeText = node('p', '', notice);
    const ack = button(notice, 'Acknowledge changes and use current revision', `trip-ack-${day.id}`, () => {
      const saved = itineraryRows(catalog, itinerary).find(r => r.choice.dayId === day.id);
      update(day.id, saved.route.id, true);
    });
    const remove = button(section, 'Remove choice', `trip-remove-${day.id}`, () => update(day.id, null, true));
    const cardsRoot = node('div', '', section); cardsRoot.className = 'trip-cards';
    const variants = catalog.data.variants.filter(v => v.dayId === day.id);
    const cards = catalog.data.routes.filter(r => variants.some(v => v.id === r.variantId)).map(route => {
      const article = node('article', '', cardsRoot); article.className = 'trip-route';
      const info = node('div', '', article); info.className = 'trip-route-info';
      const title = node('h3', routeName(route), info); title.id = `trip-name-${route.id}`;
      const variant = variants.find(v => v.id === route.variantId);
      const variantLabel = node('p', variant.name === 'warm-up' ? 'Warm-up ride' : `${variant.name[0].toUpperCase()}${variant.name.slice(1)} route`, info);
      variantLabel.className = 'trip-variant'; variantLabel.id = `trip-variant-${route.id}`;
      const metrics = node('p', '', info); metrics.className = 'trip-metrics'; metrics.id = `trip-metrics-${route.id}`;
      const graphic = node('div', '', article); graphic.className = 'trip-profile';
      const label = node('label', '', article); label.className = 'trip-select';
      const radio = node('input', '', label); radio.type = 'radio'; radio.name = `trip-choice-${day.id}`;
      radio.id = `trip-choice-${route.id}`; radio.value = route.id;
      radio.setAttribute('aria-labelledby', `${title.id} ${variantLabel.id} trip-selection-${route.id}`);
      radio.setAttribute('aria-describedby', metrics.id);
      const selected = node('span', 'Choose this ride', label); selected.id = `trip-selection-${route.id}`;
      radio.onchange = () => { if (radio.checked) update(day.id, route.id); };
      const controls = node('div', '', article); controls.className = 'site-actions';
      const a = node('a', 'Preview route', controls); a.id = `trip-preview-${route.id}`;
      a.onclick = event => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        const current = catalog.data.routes.find(r => r.id === route.id);
        if (current?.currentRevisionId) openRoute(current);
      };
      const gpx = button(controls, 'Download GPX', `trip-gpx-${route.id}`, () => {
        const current = catalog.data.routes.find(r => r.id === route.id);
        download([{dayId:day.id, routeId:route.id, revisionId:current.currentRevisionId}]);
      });
      const source = details(article, 'Route & source details', `trip-details-${route.id}`);
      const provenance = node('p', '', source), raw = node('p', '', source);
      const sourceLink = routeSourceLink(route);
      if (sourceLink) {
        const a = node('a', 'View on Ride with GPS (may require access)', source);
        a.href = sourceLink; a.rel = 'noreferrer'; a.referrerPolicy = 'no-referrer';
      }
      return {id:route.id, article, radio, selected, metrics, a, gpx, provenance, raw, graphic, graphicKey:null};
    });
    const group = {section, legend, notice, warning, changeText, ack, remove, cards};
    dayNodes.set(day.id, group); return group;
  }

  function render() {
    root.dataset.ready = String(!pending);
    const rows = itineraryRows(catalog, itinerary), total = tripTotals(catalog, itinerary, analyses);
    const graphicRoutes = publicGraphicRoutes(catalog, analyses);
    atlas?.update(catalog, analyses, rows);
    trace(catalog.data.days, rows);
    text(summary, `${total.selected} of ${catalog.data.days.length} rides selected` +
      (total.selected ? total.available ? ` · ${km(total.distanceM)} km · ${Math.round(total.gainM)} m ascent` :
        ' · Totals unavailable' : ' · Choose a ride below.') +
      (total.missing.length ? ` · Partial subtotal: ${total.available}/${total.selected} available. Review blocked or missing metrics below.` : ''));
    summary.dataset.distanceM = String(total.distanceM); summary.dataset.gainM = String(total.gainM);
    const state = preferences.snapshot();
    memory.textContent = !state.usable ? 'Tab only · device storage unavailable.' :
      state.consent.preferences && state.rememberTrip ?
        (/Saving|Updating/.test(state.status) ? 'Remembering · save pending.' : 'Remembering on this device.') :
        'Tab only · not saved.';
    batch.disabled = !rows.length;
    batch.setAttribute('aria-disabled', String(busy || !rows.length));
    text(results, (busy ? 'Checking revision checksums… ' : '') + outcomes.map(result => {
      const route = catalog.data.routes.find(r => r.id === result.routeId);
      return `${route ? routeName(route) : result.routeId} · GPX: ${result.message ?? result.status}.`;
    }).join(' '));
    const time = routePace.trip(rows, analyses);
    timing.textContent = !rows.length ? 'Choose a ride to see optional modeled time.' :
      `${paceScenarios[routePace.snapshot().scenario]} · Estimated trip: ${formatDuration(time.total.movingSeconds)} moving + ` +
      `${formatDuration(time.total.stopSeconds)} planned stops = ${formatDuration(time.total.elapsedSeconds)} elapsed. ` +
      (time.missing.length ? `Partial subtotal; unavailable: ${time.missing.join(', ')}. No substituted profile. ` : '') +
      'Same unrounded route models as Explore pace / ride clock. Edit optional rider inputs, scenario and revision-bound chapter stops in Explore. Mechanical work is not food calories; estimates are not arrival promises.';
    for (const [k,v] of Object.entries(time.total)) timing.dataset[k] = String(v);
    list.replaceChildren(...rows.map(row => {
      const li = document.createElement('li');
      li.textContent = `${groups[row.choice.dayId] ?? row.choice.dayId}: ${row.route ? routeName(row.route) : row.choice.routeId} · ${row.choice.revisionId} · ${row.status}`;
      return li;
    }));
    const days = [...catalog.data.days, ...rows.filter(r => !catalog.data.days.some(d => d.id === r.choice.dayId))
      .map(r => ({id:r.choice.dayId, name:'Unavailable saved group'}))];
    // Keep a removed tombstone's heading mounted and visible as the explicit
    // removal focus destination. It has no route/card and cannot be selected.
    for (const [id, group] of dayNodes) if (!days.some(d => d.id === id)) {
      group.notice.hidden = true; group.remove.disabled = true;
      group.legend.textContent = 'Unavailable saved group · removed';
    }
    for (const day of days) {
      const group = dayNodes.get(day.id) ?? mountDay(day);
      const saved = rows.find(r => r.choice.dayId === day.id), blocked = saved && saved.status !== 'ready';
      group.notice.hidden = !blocked;
      group.remove.disabled = !saved;
      group.section.dataset.chosen = String(Boolean(saved));
      group.remove.textContent = blocked ? 'Acknowledge and remove saved selection' : 'Remove choice';
      group.ack.hidden = !(saved?.status === 'changed' && saved.route?.currentRevisionId);
      if (blocked) {
        group.warning.textContent = `Saved selection ${saved.status}: ${saved.choice.revisionId}. Downloads for this group are blocked. Geometry, totals, sections and files may have changed; the old selection has NOT been replaced. Review current metrics and revision below.`;
        const change = pack.changeReport.changes.find(c => c.routeId === saved.choice.routeId && c.beforeRevisionId === saved.choice.revisionId);
        group.changeText.textContent = change?.beforeTotals && change.afterTotals ?
          `Importer change report (raw point basis): ${km(change.beforeTotals.horizontalDistanceM)} → ${km(change.afterTotals.horizontalDistanceM)} km; ${Math.round(change.beforeTotals.rawGainM)} → ${Math.round(change.afterTotals.rawGainM)} m raw ascent. Sections, annotations and downloads must be reviewed again.` :
          'Prior metrics are not in this pack; no old/new metric agreement is asserted. Current route facts are shown below.';
      }
      for (const c of group.cards) {
        const route = catalog.data.routes.find(r => r.id === c.id);
        const available = route.currentRevisionId && route.status !== 'withdrawn';
        c.radio.checked = saved?.choice.routeId === route.id;
        c.radio.disabled = Boolean(blocked || !available);
        c.article.dataset.selected = String(c.radio.checked);
        c.selected.textContent = c.radio.checked ? 'Selected ride' : 'Choose this ride';
        c.a.hidden = !available;
        if (available) c.a.href = preview(route); else c.a.removeAttribute('href');
        c.gpx.disabled = Boolean(blocked || pending || !available);
        c.gpx.setAttribute('aria-disabled', String(busy || c.gpx.disabled));
        const analysis = analyses.get(route.currentRevisionId);
        const peers = group.cards.map(card => {
          const r = graphicRoutes.find(r => r.id === card.id);
          return analyses.get(r?.currentRevisionId);
        });
        const graphicKey = peers.map(a => a?.revisionId ?? '').join('|');
        if (c.graphicKey !== graphicKey) {
          drawTripProfile(c.graphic, graphicRoutes.some(r => r.id === route.id) ? analysis : null, peers);
          c.graphicKey = graphicKey;
        }
        c.metrics.textContent = analysis?.status === 'supported' ?
          `${km(analysis.distanceM)} km · ${Math.round(analysis.processedTotals.ascentM)} m ascent` :
          errors.has(route.id) ? 'Metrics unavailable: route files could not be verified. Reload to retry; no zero-elevation substitute.' :
          available ? 'Verifying route metrics…' : 'Withdrawn · geometry and metrics unavailable.';
        c.provenance.textContent = `${route.name} · ${day.name} · ${route.status} · ${route.currentRevisionId ?? 'No available revision'}. ${route.provenance.source}. Observed ${route.provenance.observedOn}; provider revision date unknown. Short/long are source variants, not difficulty recommendations.`;
        c.raw.textContent = analysis?.status === 'supported' ?
          `Derived ascent: 250 m windows. Raw point ascent: ${Math.round(analysis.rawTotals.ascentM)} m. RWGPS source-listed: ${km(analysis.sourceTotals.listed.distanceM)} km / ${analysis.sourceTotals.listed.gainM} m gain.` : 'Verified metrics unavailable.';
      }
    }
  }
  preferences.subscribe(state => {
    const next = state.itinerary ?? emptyItinerary();
    if (JSON.stringify(next) !== JSON.stringify(itinerary)) { itinerary = next; generation++; }
    render(); // Consent-only emissions matter even when choices are identical.
  });
  routePace.subscribe(render);
  render();
  const ready = Promise.all(catalog.data.routes.map(async route => {
    if (!route.currentRevisionId) return;
    try {
      const analysis = await (analysisFor ? analysisFor(route.id, route.currentRevisionId) : plannerAnalysis(pack, read, route));
      if (catalog.data.routes.find(r => r.id === route.id)?.currentRevisionId === route.currentRevisionId)
        analyses.set(route.currentRevisionId, analysis);
    } catch { errors.add(route.id); }
  })).then(() => { pending = false; render(); });
  return {root, ready, withdraw(ids) {
    const data = structuredClone(catalog.data);
    for (const route of data.routes) if (ids.includes(route.id)) {
      for (const revision of route.revisions) analyses.delete(revision.id);
      route.status = 'withdrawn'; route.currentRevisionId = null; route.revisions = [];
    }
    data.annotations = data.annotations.filter(a => !ids.includes(a.routeId));
    catalog = createCatalog(data); generation++; render();
  }};
}
