import { routeOverview } from './route-overview-model.mjs';
import { mountRouteOverviewMap } from './route-overview-map.mjs';

const colors = ['#8b6824', '#396c69', '#855774', '#516f93'];
const same = (a, b) => a?.routeId === b?.routeId && a?.revisionId === b?.revisionId;
const pin = r => ({routeId:r.id, revisionId:r.currentRevisionId});
const km = m => (m / 1000).toFixed(1);
const metres = m => Math.round(m).toLocaleString('en-GB');
const escape = s => String(s).replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
let serial = 0;

/**
 * Presentation owner only. Feed snapshots from ONE shared loader consumer through
 * update({entries}); retry/preview/back are intents, never loads or player state.
 * Dispose this view synchronously before the owner mounts the real player.
 */
export function mountRouteOverviewView({container, catalog, entries = [], active = null,
  twoDOnly = false, state = null, onIntent = () => {}, signal}) {
  const doc = container.ownerDocument, win = doc.defaultView;
  const prefix = `routes-${++serial}-`;
  const root = doc.createElement('section');
  root.className = 'route-overview';
  root.setAttribute('aria-label', 'Routes');
  container.append(root);
  root.innerHTML = `
    <div class="ov-intro"><div><p class="ov-eyebrow">Bassano del Grappa &amp; beyond</p><h1>Find your ride.</h1></div><p>Take a closer look<br> before you roll.</p></div>
    <p class="ov-status" role="status" data-part="status"></p>
    <div class="ov-workspace">
      <section class="ov-selected" aria-labelledby="${prefix}ride">
        <p class="ov-eyebrow">Your selected ride</p>
        <h2 id="${prefix}ride" tabindex="-1" data-focus="ride"></h2>
        <div data-part="summary"></div>
        <button data-action="retry-active" data-focus="retry-active" hidden>Retry this ride</button>
        <div class="ov-actions"><button class="ov-primary" data-action="preview" data-focus="preview">Preview ride <span aria-hidden="true">↗</span></button><button data-action="compare" data-focus="compare" aria-expanded="false" aria-controls="${prefix}comparison">Compare with…</button></div>
        <a class="ov-selection-link" href="#${prefix}advanced" data-action="detail" data-focus="detail-link">What is the climbing like? ↓</a>
      </section>
      <section class="ov-atlas" aria-label="The rides on a map"><div data-part="map"></div><div class="ov-map-return" hidden data-part="map-return"><button data-action="return-climb" data-focus="map-return">Back to chosen climb ↓</button></div></section>
      <section class="ov-choices" aria-labelledby="${prefix}choices">
        <div class="ov-section-heading"><h2 id="${prefix}choices">The rides</h2><label>Order <select data-part="sort" data-focus="sort"><option value="group">By ride group</option><option value="distance">Shortest first</option></select></label></div>
        <div class="ov-list" data-part="list"></div>
        <p data-part="empty" hidden>No public rides are available. Try loading the route list again.</p>
        <button data-action="retry-inventory" data-focus="retry-inventory" hidden>Retry route list</button>
        <a class="ov-selection-link" href="#${prefix}ride" data-action="selected" data-focus="selected-link">Selected ride &amp; preview ↑</a>
        <p class="ov-quiet">Distance · climbing<br>Calculated from the published routes.</p>
      </section>
    </div>
    <section class="ov-comparison" id="${prefix}comparison" hidden aria-labelledby="${prefix}compare-title">
      <div class="ov-section-heading"><div><p class="ov-eyebrow">A little perspective</p><h2 id="${prefix}compare-title">Two rides, side by side.</h2></div><button data-action="close-compare" data-focus="close-compare">Close comparison</button></div>
      <label class="ov-partner-label">Compare selected ride with <select data-part="partner" data-focus="partner"></select></label>
      <p class="ov-comparison-copy" data-part="delta"></p>
      <button data-action="retry-partner" data-focus="retry-partner" hidden>Retry comparison ride</button>
      <p class="ov-quiet" data-part="axes"></p><div data-part="profiles"></div>
    </section>
    <details class="ov-advanced" id="${prefix}advanced" data-part="advanced">
      <summary data-focus="advanced">What is the climbing like?</summary>
      <p data-part="climbing-context"></p><p class="ov-section-status" role="status" data-part="section-status"></p>
      <div data-part="single-profile"></div><div data-part="climbs"></div>
      <details data-part="method"><summary data-focus="method">How these climbs are measured</summary><p data-part="method-copy"></p><p>Smaller rises still count towards total climbing. Short ramps may be missed. These are measured sections, not navigation directions, difficulty ratings or estimates of rider effort.</p></details>
    </details>
    <details data-part="about"><summary data-focus="about">About the route numbers</summary><p>Distance follows the published GPS line. Climbing and profiles use processed distance windows, so they differ from organizer totals and can miss short ramps. Comparisons use the same method for both rides. They are not difficulty or safety ratings. “Standard” is the source’s short variant. Route groups are source labels, not a verified calendar. No road conditions, facilities or navigation are verified.</p><div data-part="sources"></div></details>`;
  const part = key => root.querySelector(`[data-part="${key}"]`);
  const action = key => root.querySelector(`[data-action="${key}"]`);
  const focusTarget = key => [...root.querySelectorAll('[data-focus]')].find(e => e.dataset.focus === key);
  const route = p => catalog.data.routes.find(r => same(pin(r), p));
  const group = p => {
    const r = route(p), v = catalog.data.variants.find(v => v.id === r?.variantId);
    return catalog.data.days.findIndex(d => d.id === v?.dayId);
  };
  const color = p => colors[group(p)] ?? colors[0];
  const suggest = p => catalog.data.routes.find(r => !same(pin(r), p) && group(pin(r)) === group(p) &&
    group(p) >= 0 && (() => { try { catalog.resolve(r.id, r.currentRevisionId); return true; } catch { return false; } })());
  let partner = null, comparing = false, section = null, model, map, disposed = false;
  let order = [], sort = 'group', lastFocus = 'preview', renderedDetailOpen = false;
  const rows = new Map(), listeners = [];
  const listen = (el, type, fn) => {
    el.addEventListener(type, fn); listeners.push(() => el.removeEventListener(type, fn));
  };
  function moveFocus(key) {
    const target = focusTarget(key);
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'center', behavior:'instant'});
  }
  function snapshot() {
    return structuredClone({active, partner, comparing, section, sort, order,
      detail:part('advanced').open, method:part('method').open, about:part('about').open,
      listScroll:part('list').scrollTop, scroll:{x:win.scrollX,y:win.scrollY},
      camera:map?.snapshot().camera ?? null, focus:lastFocus});
  }
  const emit = (type, extra = {}) => onIntent({type, ...extra, state:snapshot()});
  const warnings = r => r.warnings.map(w => `<p class="ov-warning">${escape(w)}</p>`).join('');
  const metric = r => r.status === 'ready' ? `${km(r.distanceM)} km · ${metres(r.climbingM)} m climbing` : r.reason;
  function select(p) {
    if (disposed || same(active, p)) return;
    active = {...p}; section = null;
    if (comparing) {
      const next = suggest(active);
      if (next) partner = pin(next);
      else if (same(active, partner)) partner = null;
    }
    render(); emit('select', {pin:{...active}});
  }
  function setOrder() {
    const rides = [...model.rides];
    rides.sort(sort === 'distance' ?
      (a,b) => (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity) :
      (a,b) => group(a.identity)-group(b.identity) || Number(a.type === 'Long')-Number(b.type === 'Long'));
    order = rides.map(r => r.identity.routeId);
  }
  function renderList() {
    if (!order.length) setOrder();
    // The catalog is fixed for a mount. Late analysis updates values in place,
    // never re-sort/reparent a focused row. Sorting happens only by user intent.
    for (const id of order) {
      const r = model.rides.find(r => r.identity.routeId === id);
      if (!r) continue;
      let b = rows.get(id);
      if (!b) {
        b = doc.createElement('button'); b.type = 'button'; b.className = 'ov-route-choice';
        b.dataset.choice = id; b.dataset.focus = `route:${id}`;
        b.innerHTML = '<span class="ov-swatch" aria-hidden="true"></span><span><strong></strong><small></small><small class="ov-choice-state"></small></span>';
        part('list').append(b); rows.set(id, b);
      }
      b.style.setProperty('--route-color', color(r.identity));
      b.setAttribute('aria-pressed', String(same(active,r.identity)));
      b.querySelector('strong').textContent = r.label;
      b.querySelector('small').textContent = metric(r);
      b.querySelector('.ov-choice-state').textContent = same(active,r.identity) ? 'Selected ride' : '';
    }
    part('empty').hidden = model.rides.length > 0;
    action('retry-inventory').hidden = model.rides.length > 0;
  }
  function chart(r) {
    const profile = model.profiles.find(p => same(p.identity,r.identity)), scale = model.axes;
    if (!profile || !scale) return `<p>${escape(r.reason ?? 'Profile unavailable.')}</p>`;
    const x = d => d/scale.distanceM*600, y = h => 130-(h-scale.lowM)/(scale.highM-scale.lowM)*130;
    const path = ps => 'M'+ps.map(p => `${x(p.distanceM)},${y(p.elevationM)}`).join('L');
    const samples = profile.samples, d = path(samples);
    const marked = same(section, r.identity) ? section : null;
    // Interpolate on the SAME processed profile, not the raw GPS elevation.
    // Exact section endpoints therefore remain aligned even between samples.
    const at = distanceM => {
      const i = samples.findIndex(p => p.distanceM >= distanceM);
      const b = samples[Math.max(0,i)], a = samples[Math.max(0,i-1)];
      return {distanceM, elevationM:a.elevationM+(b.elevationM-a.elevationM)*
        ((distanceM-a.distanceM)/(b.distanceM-a.distanceM || 1))};
    };
    const mark = marked ? `<g data-profile-section="${escape(marked.sectionId)}"><rect x="${x(marked.startM)}" y="0" width="${x(marked.endM-marked.startM)}" height="130" fill="#dfb767" fill-opacity=".35"/><path d="${path([at(marked.startM),...samples.filter(p => p.distanceM>marked.startM && p.distanceM<marked.endM),at(marked.endM)])}" fill="none" stroke="#193f34" stroke-width="5"/><path d="M${x(marked.startM)},0V130 M${x(marked.endM)},0V130" stroke="#193f34" stroke-dasharray="4 3"/></g>` : '';
    return `<div class="ov-profile-frame" tabindex="-1" data-focus="profile:${escape(r.identity.routeId)}" role="group" aria-label="${escape(r.label)} elevation profile"><div class="ov-profile-chart" data-scale="${scale.distanceM}/${scale.lowM}/${scale.highM}"><p class="ov-compact-elevation">${escape(scale.elevationLabel)}</p><div class="ov-y-axis" aria-hidden="true"><span>${scale.highM} m</span><span>${(scale.lowM+scale.highM)/2} m</span><span>${scale.lowM} m</span></div><svg viewBox="0 0 600 130" preserveAspectRatio="none" role="img" aria-label="${escape(r.label)}. ${escape(scale.distanceLabel)}. ${escape(scale.elevationLabel)}${marked ? `. Highlighted climb ${km(marked.startM)}–${km(marked.endM)} km` : ''}"><path d="M0,0H600 M0,65H600 M0,130H600" fill="none" stroke="#c9cec1"/><path d="${d}L${x(r.distanceM)},130L0,130Z" fill="${color(r.identity)}18"/><path d="${d}" fill="none" stroke="${color(r.identity)}" stroke-width="2"/>${mark}</svg><div class="ov-x-axis" aria-hidden="true"><span>0 km</span><span>${scale.distanceM/2000} km</span><span>${scale.distanceM/1000} km</span></div></div>${marked ? `<p class="ov-profile-selection">${escape(r.label)} · ${km(marked.startM)}–${km(marked.endM)} km shaded. <button data-action="return-climb" data-focus="profile-return">Back to chosen climb ↓</button></p>` : ''}</div>`;
  }
  const climbKey = (p,c) => `climb:${p.routeId}:${c.sectionId}`;
  function renderDetails() {
    const pair = [model.active,model.partner].filter(Boolean);
    part('climbing-context').textContent = model.comparison.text ?
      `${model.comparison.text} ${model.comparison.caveat} Each ride’s main climbs are listed below; distances start at its own beginning.` :
      'Distances below are from this ride’s start. Choose a climb to see the same section on the map and elevation profile.';
    part('single-profile').innerHTML = !comparing && part('advanced').open ?
      `<h3>${escape(model.active.label)} · elevation</h3>${chart(model.active)}` : '';
    part('climbs').innerHTML = (model.details ?? []).map((detail,i) => {
      const r = pair[i];
      return `<section class="ov-climb-group" data-climb-route="${escape(r.identity?.routeId ?? '')}" aria-labelledby="${prefix}climbs-${i}"><h3 id="${prefix}climbs-${i}" style="--route-color:${color(r.identity)}">${escape(r.label)}${comparing ? `<small>${i ? 'Comparison ride' : 'Selected ride'}</small>` : ''}</h3>${detail.status !== 'ready' ? `<p>${escape(detail.reason)} No climb locations or grades are shown.</p>` :
        `<p>${escape(detail.summary)}</p><p class="ov-quiet">Across the whole ride: ${km(detail.steepUphillDistanceM)} km ${escape(detail.steepUphillLabel.toLowerCase())}.</p>${warnings(r)}<ol class="ov-climb-buttons">${detail.climbs.map((c,j) => {
          const peak = c.steepestMeasured, key = climbKey(detail.identity,c.section);
          return `<li><button data-climb="${i}/${j}" data-focus="${escape(key)}" aria-describedby="${prefix}climbs-${i}" aria-pressed="${same(section,detail.identity) && section?.sectionId === c.section.sectionId}"><strong>${escape(c.label)} <span>Starts at ${km(c.startM)} km</span></strong><span>${km(c.distanceM)} km climbing · ↑ ${metres(c.ascentM)} m · ${c.gradePercent.toFixed(1)}% average</span><small>${peak ? `Steepest measured stretch: ${peak.gradePercent.toFixed(1)}% over ${metres(peak.distanceM)} m, at ${km(peak.section.startM)}–${km(peak.section.endM)} km.` : 'Steeper-stretch detail unavailable.'}</small><span class="ov-climb-action">Show on profile &amp; map</span></button><div class="ov-climb-links">Shown on both. <button data-action="see-profile" data-focus="${escape(key)}:profile">See profile ↑</button><button data-action="see-map" data-focus="${escape(key)}:map">See on map ↑</button></div></li>`;
        }).join('')}</ol><p class="ov-quiet">${escape(detail.highestFull250mLabel)}: ${detail.highestFull250m ? `${detail.highestFull250m.gradePercent.toFixed(1)}% over 250 m, at ${km(detail.highestFull250m.section.startM)} km.` : escape(detail.highestFull250mReason)}</p>`}</section>`;
    }).join('');
    part('method-copy').textContent = model.details?.find(d => d.status === 'ready')?.method ??
      'Measured climb detail is available after this ride’s verified analysis loads.';
    part('sources').innerHTML = pair.map(r => `<p><strong>${escape(r.label)}</strong> — ${r.sourceListed ?
      `Source-listed distance: ${r.sourceListed.distanceM == null ? 'not listed' : km(r.sourceListed.distanceM)+' km'}; ascent: ${r.sourceListed.gainM == null ? 'not listed' : metres(r.sourceListed.gainM)+' m'}. These are not substituted for the processed numbers above.` :
      'Source-listed totals unavailable; no substitute is shown.'}</p>`).join('');
  }
  function render() {
    if (disposed) return;
    renderedDetailOpen = part('advanced').open;
    const focused = root.contains(doc.activeElement) ? doc.activeElement.dataset.focus : null;
    model = routeOverview({catalog,entries,active,partner:comparing ? partner : null,includeDetails:true});
    if (section && !model.details.some(d => d.climbs?.some(c =>
      JSON.stringify(c.section) === JSON.stringify(section)))) section = null;
    renderList();
    focusTarget('ride').textContent = model.active.label;
    root.querySelector('.ov-selected').setAttribute('aria-busy',String(model.active.status === 'loading'));
    const peer = suggest(active);
    const glance = peer && routeOverview({catalog,entries,active,partner:pin(peer)}).comparison;
    part('summary').innerHTML = model.active.status === 'ready' ?
      `<div class="ov-metrics"><div><strong>${km(model.active.distanceM)} km</strong><small>distance</small></div><div><strong>${metres(model.active.climbingM)} m</strong><small>climbing</small></div></div><p class="ov-ride-fact">${escape(glance?.text ?? model.active.fact)}</p>${warnings(model.active)}` :
      `<p>${escape(model.active.reason)} ${!model.rides.length ? 'Use Retry route list to check again.' : !active ? 'Choose a ride from the list.' : ''}</p>`;
    action('preview').disabled = model.active.status !== 'ready';
    action('compare').disabled = !active || !model.rides.length;
    action('retry-active').hidden = model.active.status !== 'unavailable' || !active;
    root.querySelector('.ov-comparison').hidden = !comparing;
    action('compare').setAttribute('aria-expanded',String(comparing));
    const chooser = part('partner');
    // Native select retains focus while its option labels reflect late results.
    const choices = model.rides.filter(r => !same(r.identity,active));
    const choiceHTML = `<option value="">Choose another ride…</option>`+choices.map(r =>
      `<option value="${escape(r.identity.routeId)}">${escape(r.label)}${r.status === 'ready' ? '' : ` — ${r.status}`}</option>`).join('');
    if (chooser.innerHTML !== choiceHTML) chooser.innerHTML = choiceHTML;
    chooser.value = choices.some(r => same(r.identity,partner)) ? partner.routeId : '';
    part('delta').textContent = model.comparison.text ?? model.comparison.reason;
    action('retry-partner').hidden = model.partner?.status !== 'unavailable';
    part('axes').textContent = model.axes ?
      `${model.axes.distanceLabel} · ${model.axes.elevationLabel}. Same scale for these rides. Read from each ride’s own start, not as shared locations.${model.comparison.caveat ? ' '+model.comparison.caveat : ''}` : 'Profiles unavailable until verified data loads.';
    part('profiles').innerHTML = comparing ? [model.active,model.partner].filter(Boolean).map(r =>
      `<div class="ov-profile-row"><div class="ov-profile-name" style="--route-color:${color(r.identity)}"><strong>${escape(r.label)}</strong><small>${escape(metric(r))}</small>${warnings(r)}</div>${chart(r)}</div>`).join('') : '';
    renderDetails();
    part('section-status').textContent = section ?
      `Showing ${[model.active,model.partner].find(r => same(r?.identity,section))?.label} · ${km(section.startM)}–${km(section.endM)} km. White on the map; shaded and outlined on its elevation profile. Your selected ride is unchanged.` : '';
    part('map-return').hidden = !section;
    const count = model.rides.filter(r => r.status === 'ready').length;
    part('status').textContent = `${count} of ${model.rides.length} rides ready.${model.rides.some(r => r.status === 'unavailable') ? ' Some route data is unavailable; other rides still work.' : ''}`;
    map?.update({entries,active,partner:comparing ? partner : null,section,twoDOnly});
    if (focused && doc.activeElement.dataset.focus !== focused) {
      const target = focusTarget(focused);
      (target && !target.closest('[hidden]') && !target.disabled ? target : focusTarget('ride')).focus({preventScroll:true});
    }
  }
  function mountMap(camera) {
    map?.dispose();
    map = mountRouteOverviewMap({container:part('map'),catalog,entries,active,
      partner:comparing ? partner : null,section,camera,twoDOnly,onSelect:select,routeChooser:false});
    // Stable focus tokens also cover the renderer's public controls on Back.
    for (const [i,e] of part('map').querySelectorAll('button,select').entries()) e.dataset.focus = `map:${i}`;
    const heading = part('map').querySelector('.om-caption');
    heading.tabIndex = -1; heading.dataset.focus = 'map-heading';
  }
  function applyState(saved) {
    active = saved.active ?? null; partner = saved.partner ?? null;
    comparing = Boolean(saved.comparing); section = saved.section ?? null;
    sort = saved.sort === 'distance' ? 'distance' : 'group';
    order = Array.isArray(saved.order) ? [...new Set(saved.order.filter(id => catalog.data.routes.some(r => r.id === id)))] : [];
    for (const r of catalog.data.routes) if (order.length && !order.includes(r.id)) order.push(r.id);
    part('sort').value = sort;
    part('advanced').open = Boolean(saved.detail); part('method').open = Boolean(saved.method); part('about').open = Boolean(saved.about);
    lastFocus = saved.focus ?? 'preview';
  }
  function restore(saved) {
    if (disposed) return;
    applyState(structuredClone(saved));
    render();
    for (const id of order) if (rows.has(id)) part('list').append(rows.get(id));
    mountMap(saved.camera);
    restorePosition(saved);
  }
  function restorePosition(saved) {
    part('list').scrollTop = saved.listScroll ?? 0;
    const target = focusTarget(lastFocus);
    (target && !target.closest('[hidden]') && !target.disabled ? target : focusTarget('ride')).focus({preventScroll:true});
    if (saved.scroll) win.scrollTo(saved.scroll.x,saved.scroll.y);
  }
  listen(root,'focusin',e => { if (e.target.dataset.focus) lastFocus = e.target.dataset.focus; });
  listen(root,'click',e => {
    const button = e.target.closest('[data-action],[data-choice],[data-climb]');
    if (!button || !root.contains(button)) return;
    if (button.dataset.choice) return select(pin(catalog.data.routes.find(r => r.id === button.dataset.choice)));
    if (button.dataset.climb) {
      const [i,j] = button.dataset.climb.split('/').map(Number);
      section = model.details[i].climbs[j].section; render(); emit('detail',{section:{...section}}); return;
    }
    e.preventDefault();
    switch (button.dataset.action) {
      case 'preview': if (model.active.status === 'ready') emit('preview',{pin:{...active}}); break;
      case 'compare': {
        comparing = true;
        if (!partner || same(active,partner)) { const s = suggest(active); partner = s ? pin(s) : null; }
        render(); moveFocus('partner'); emit('compare',{partner}); break;
      }
      case 'close-compare': comparing = false; partner = null; section = null; render(); moveFocus('compare'); emit('compare',{partner:null}); break;
      case 'detail': part('advanced').open = true; render(); moveFocus('advanced'); break;
      case 'selected': moveFocus('ride'); break;
      case 'retry-active': emit('retry',{pin:{...active}}); break;
      case 'retry-partner': emit('retry',{pin:{...partner}}); break;
      case 'retry-inventory': emit('retry-inventory'); break;
      case 'see-profile': if (section) moveFocus(`profile:${section.routeId}`); break;
      case 'see-map': if (section) { map.focusSection(); moveFocus('map-heading'); } break;
      case 'return-climb': if (section) { part('advanced').open = true; moveFocus(climbKey(section,section)); } break;
    }
  });
  listen(part('partner'),'change',() => {
    const r = catalog.data.routes.find(r => r.id === part('partner').value);
    partner = r && !same(pin(r),active) ? pin(r) : null; section = null; render(); emit('compare',{partner});
  });
  listen(part('sort'),'change',() => {
    sort = part('sort').value; setOrder();
    for (const id of order) part('list').append(rows.get(id));
  });
  listen(part('advanced'),'toggle',() => {
    // Programmatic open already rendered synchronously. Its queued native toggle
    // must not replace a climb button under a subsequent pointer/key gesture.
    if (!disposed && part('advanced').open !== renderedDetailOpen) render();
  });
  if (state) applyState(structuredClone(state));
  render(); mountMap(state?.camera);
  if (state) restorePosition(state);
  const api = {
    update(next) {
      if (disposed) return;
      if ('entries' in next) entries = next.entries;
      if ('active' in next && !same(active,next.active)) { active = next.active; section = null; }
      if ('twoDOnly' in next) twoDOnly = next.twoDOnly;
      render();
    },
    snapshot, restore,
    requestBack() { if (!disposed) emit('back'); },
    dispose() {
      if (disposed) return;
      disposed = true; map?.dispose();
      for (const off of listeners.splice(0)) off();
      signal?.removeEventListener('abort',api.dispose); root.remove();
    },
  };
  signal?.addEventListener('abort',api.dispose,{once:true});
  if (signal?.aborted) api.dispose();
  return api;
}
