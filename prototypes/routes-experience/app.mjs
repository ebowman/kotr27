import { loadRouteAnalysis } from '../../js/route-analysis-loader.mjs';
import { validatePackPointer, validateRoutePack } from '../../js/route-pack-contract.mjs';
import { verifyAsset } from '../../js/route-catalog.mjs';
import { comparisonRow, comparisonScales, profileSamples } from '../../js/route-comparison.mjs';
import { createCatalog } from '../../js/route-catalog.mjs';
import { tripAtlasProjection } from '../../js/trip-route-graphics.mjs';
import { positionAt } from '../../js/route-analysis.mjs';

const $ = id => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const demo = new URLSearchParams(location.search).get('demo');
const colors = ['#8b6824','#396c69','#855774','#516f93'];
const mapColors = ['#e4c77c','#9cd4bb','#e4b0cb','#a9c9ef'];
let pack, catalog, routes = [], selected, partner, comparing = false, projection, camera;
let section, previewRoute, previewFraction = 0, returnScroll = 0;
const analyses = new Map(), failed = new Set(), pending = new Set();
const km = m => (m / 1000).toFixed(1);
const metres = m => Math.round(m).toLocaleString('en-GB');
const escape = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const variant = r => catalog.data.variants.find(v => v.id === r.variantId);
const group = r => catalog.data.days.findIndex(d => d.id === variant(r).dayId);
const name = r => r.name.replace(/^D\d+[LS]?[_ ]/, '').replaceAll('_',' ');
const type = r => variant(r).name === 'long' ? 'Long' : variant(r).name === 'short' ? 'Standard' : 'Warm-up';
const label = r => `${name(r)}${type(r) === 'Warm-up' ? '' : ' · '+type(r)}`;
const analysis = r => analyses.get(r?.currentRevisionId);
const suggested = r => routes.find(other => other.id !== r.id && variant(other).dayId === variant(r).dayId);
const row = r => comparisonRow(catalog, r.id, r.currentRevisionId, analysis(r));
const pointPath = ps => 'M'+ps.map(p => p.map(n=>n.toFixed(2)).join(',')).join('L');
function svg(tag, attrs, parent, text) {
  const e = document.createElementNS(NS,tag);
  for (const [k,v] of Object.entries(attrs)) e.setAttribute(k,v);
  if (text !== undefined) e.textContent = text;
  parent.append(e); return e;
}
async function readAsset(path) {
  if (!/^assets\/route-(?:pack(?:\.[a-f0-9]{24})?\.json|(?:manifest-|profile-)?[a-f0-9]{64}\.(?:json|gpx))$/.test(path)) throw Error('Not public route data');
  const response = await fetch(new URL('../../'+path,import.meta.url),{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000)});
  if (!response.ok) throw Error('Public route asset unavailable');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > 20*1024*1024) throw Error('Asset too large');
  return bytes;
}
function announce() {
  const loaded = analyses.size;
  $('status').textContent = `${demo ? 'Demonstration: '+(demo === 'loading' ? 'loading held until you continue. ' : 'Warm-up analysis deliberately unavailable. ') : ''}${loaded} of 7 rides ready.${failed.size ? ' Some route data is unavailable; other rides still work.' : pending.size ? ' Loading the remaining rides…' : ''}`;
  document.body.dataset.ready = pending.size ? 'loading' : 'true';
}
function routeList() {
  const focused=document.activeElement;
  const sorted = [...routes].sort((a,b) => $('sort').value === 'distance' ?
    (analysis(a)?.distanceM ?? Infinity)-(analysis(b)?.distanceM ?? Infinity) :
    group(a)-group(b) || (type(a)==='Long' ? 1 : -1));
  // Keep existing buttons/focus alive while progressive loads complete.
  for (const r of sorted) {
    let b = document.querySelector(`[data-choice="${r.id}"]`);
    if (!b) {
      b = document.createElement('button'); b.className = 'route-choice'; b.dataset.choice = r.id;
      b.onclick = () => choose(r); $('route-list').append(b);
    }
    const a = analysis(r);
    b.style.setProperty('--route-color',colors[group(r)]);
    b.setAttribute('aria-pressed',String(r === selected));
    b.innerHTML = `<span class="swatch"></span><span><strong>${escape(label(r))}</strong><small>${a ? `${km(a.distanceM)} km · ${metres(a.processedTotals.ascentM)} m climbing` : failed.has(r.id) ? 'Analysis unavailable' : 'Loading distance & climbing…'}</small>${r === selected ? '<small class="choice-state">Selected ride</small>' : ''}</span>`;
    $('route-list').append(b);
  }
  if (focused?.matches('[data-choice]')) focused.focus({preventScroll:true});
}
function warnings(r) {
  const a = analysis(r); if (!a) return '';
  const steep = a.windows.some(w=>Math.abs(w.gradePercent)>25);
  return `${steep ? '<p class="warning">Elevation needs caution: this source includes a gradient over 25%. Do not treat it as a verified road gradient.</p>' : ''}${a.warnings.length ? '<p class="quiet">Some GPS points are widely spaced; short features may be missed.</p>' : ''}`;
}
function difference(a,b) {
  const da = analysis(a), db = analysis(b);
  if (!da || !db) return '';
  const d = da.distanceM-db.distanceM, g = da.processedTotals.ascentM-db.processedTotals.ascentM;
  return `${label(a)} is ${km(Math.abs(d))} km ${d<0?'shorter':'longer'} with ${metres(Math.abs(g))} m ${g<0?'less':'more'} climbing than ${label(b)}.`;
}
function selectedCard() {
  if (!selected) return;
  const a = analysis(selected), peer = suggested(selected);
  $('ride-title').textContent = label(selected);
  document.querySelector('.selected').setAttribute('aria-busy',String(!a && !failed.has(selected.id)));
  $('preview').disabled = !a; $('compare').disabled = !a; $('focus').disabled = !a;
  $('ride-summary').innerHTML = a ?
    `<div class="metrics"><div><strong>${km(a.distanceM)} km</strong><small>distance</small></div><div><strong>${metres(a.processedTotals.ascentM)} m</strong><small>climbing</small></div></div><p class="ride-fact">${escape(peer && analysis(peer) ? difference(selected,peer) : `${name(selected)} covers ${km(a.distanceM)} km of the published route.`)}</p>${warnings(selected)}` :
    `<p>${failed.has(selected.id) ? 'This ride’s analysis could not be loaded. No substitute numbers are shown. Choose another ride or retry.' : 'Checking this ride’s geometry and elevation…'}</p>${failed.has(selected.id) ? '<button id="retry-data">Retry this ride</button>' : ''}`;
  $('retry-data')?.addEventListener('click',async()=>{await load(selected); refresh();});
}
function choose(r) {
  selected = r; section = null;
  if (partner === r || !partner || suggested(r)) partner = suggested(r) || routes.find(x=>x!==r && analysis(x));
  refresh();
  $('status').textContent = `${demo ? 'Demonstration: '+(demo==='partial'?'Warm-up analysis deliberately unavailable. ':'loading rehearsal. ') : ''}${label(r)} selected. ${analysis(r) ? `${km(analysis(r).distanceM)} km, ${metres(analysis(r).processedTotals.ascentM)} m climbing.` : 'Analysis unavailable or loading.'}`;
}
function geometry(r, p = projection, range) {
  const pts = analysis(r).points;
  const filtered = range ? [positionAt(analysis(r),range.startM),
    ...pts.filter(v=>v.distanceM>range.startM && v.distanceM<range.endM),
    positionAt(analysis(r),range.endM)] : pts;
  const step = range ? 1 : Math.max(1,Math.floor(filtered.length/1800));
  return filtered.filter((_,i)=>i%step===0 || i===filtered.length-1).map(v=>[p.x(v.lon),p.y(v.lat)]);
}
function drawMap() {
  const ready = routes.filter(analysis);
  if (section && (!analysis(section.route)?.climbs.includes(section.climb) ||
      section.route!==selected && (!comparing || section.route!==partner))) section=null;
  const marked=section ? `${label(section.route)}, ${km(section.climb.startM)}–${km(section.climb.endM)} km · Climb ${analysis(section.route).climbs.indexOf(section.climb)+1}` : '';
  $('section-status').textContent=section ?
    `Showing ${marked}. White on the map; shaded and outlined on its elevation profile. Your selected ride is unchanged.` : '';
  $('map-section').hidden=!section;
  $('map-section-label').textContent=section ? `White section: ${marked}.` : '';
  if (!ready.length) return;
  // Keep one geographic coordinate system, including during progressive loading.
  // New routes expand the available bounds, not the projection under the camera.
  if (!projection || projection.count!==ready.length) {
    const extent=tripAtlasProjection(ready,analyses);
    if (!projection) projection=extent;
    else {
      const {x,y}=projection;
      const width=x(extent.east)-x(extent.west), height=y(extent.south)-y(extent.north);
      // Match the helper's fit padding in the fixed coordinate system.
      const unit=Math.max(width/510,height/275);
      projection={...extent,x,y,bounds:[
        x(extent.west)-30*unit,y(extent.north)-28*unit,
        width+60*unit,height+60*unit,
      ]};
    }
    projection.count=ready.length;
    if (!camera) camera = projection.bounds;
  }
  const canvas = $('map'); canvas.replaceChildren(); canvas.setAttribute('viewBox',camera.join(' '));
  for (let lat = Math.ceil(projection.south*20)/20;lat<=projection.north;lat+=.05)
    svg('line',{x1:projection.bounds[0],x2:projection.bounds[0]+projection.bounds[2],y1:projection.y(lat),y2:projection.y(lat),class:'grid'},canvas);
  for (const r of [...ready.filter(r=>r!==selected),...ready.filter(r=>r===selected)]) {
    const d = pointPath(geometry(r));
    if (r===selected) svg('path',{d,stroke:'#102b24','stroke-width':8},canvas);
    svg('path',{d,stroke:mapColors[group(r)],'stroke-width':r===selected?3.5:1.6,opacity:r===selected?1:.5,
      'stroke-dasharray':type(r)==='Long' && r!==selected ? '6 3' : '', 'data-trace':r.id},canvas);
  }
  if (section) svg('path',{d:pointPath(geometry(section.route,projection,section.climb)),stroke:'#fff','stroke-width':6,'data-map-climb':section.route.id},canvas);
  const rect=canvas.getBoundingClientRect();
  const markerUnit=1/Math.min(rect.width/camera[2],rect.height/camera[3]);
  for (let i=0;i<4;i++) {
    const local=ready.filter(r=>group(r)===i); if (!local.length) continue;
    const pts=local.flatMap(r=>geometry(r));
    const top=pts.reduce((a,b)=>a[1]<b[1]?a:b);
    svg('circle',{cx:top[0],cy:top[1]-12*markerUnit,r:10*markerUnit,fill:'#173c32',
      stroke:mapColors[i],'vector-effect':'non-scaling-stroke'},canvas);
    svg('text',{x:top[0],y:top[1]-8*markerUnit,'text-anchor':'middle',
      style:`font-size:${11*markerUnit}px`},canvas,String(i+1));
  }
  $('map-caption').textContent = `Route diagram · ${ready.length} routes · ${selected && analysis(selected) ? label(selected)+' highlighted' : 'selected trace unavailable'}`;
  if (!$('map-legend')) {
    const p=document.createElement('p'); p.id='map-legend'; p.className='quiet';
    p.textContent='1 Warm-up · 2 Vicentine Hills · 3 Asolo / Monte Grappa · 4 Brentha Valley';
    $('map-caption').after(p);
  }
}
function chart(r,scale,inspect=false) {
  const a=analysis(r), samples=profileSamples(a);
  const x=d=>d/scale.distanceM*600, y=h=>130-(h-scale.lowM)/(scale.highM-scale.lowM)*130;
  const d=pointPath(samples.map(p=>[x(p.distanceM),y(p.elevationM)]));
  const c=inspect && section?.route===r ? section.climb : null;
  const mark=c ? `<g data-profile-climb="${r.id}" data-start="${c.startM}" data-end="${c.endM}"><rect x="${x(c.startM)}" y="0" width="${x(c.endM-c.startM)}" height="130" fill="#dfb767" fill-opacity=".35"/><path d="${pointPath(samples.filter(p=>p.distanceM>=c.startM && p.distanceM<=c.endM).map(p=>[x(p.distanceM),y(p.elevationM)]))}" fill="none" stroke="#193f34" stroke-width="5"/><path d="M${x(c.startM)},0V130 M${x(c.endM)},0V130" stroke="#193f34" stroke-dasharray="4 3"/></g>` : '';
  return `<div class="profile-frame"${inspect ? ` id="profile-${r.id}" tabindex="-1" role="group" aria-label="${escape(label(r))} elevation profile"` : ''}><div class="profile-chart" data-scale="${scale.distanceM}/${scale.lowM}/${scale.highM}"><p class="compact-elevation">Elevation: ${scale.lowM}–${scale.highM} m</p><div class="y-axis"><span>${scale.highM} m</span><span>${(scale.lowM+scale.highM)/2} m</span><span>${scale.lowM} m</span></div><svg viewBox="0 0 600 130" preserveAspectRatio="none" role="img" aria-label="${escape(label(r))}: elevation by distance, ${scale.lowM} to ${scale.highM} metres, 0 to ${scale.distanceM/1000} kilometres${c ? `; highlighted climb ${km(c.startM)}–${km(c.endM)} kilometres` : ''}"><path d="M0,0H600 M0,65H600 M0,130H600" fill="none" stroke="#c9cec1"/><path d="${d}L${x(a.distanceM)},130L0,130Z" fill="${colors[group(r)]}18"/><path d="${d}" fill="none" stroke="${colors[group(r)]}" stroke-width="2"/>${mark}</svg><div class="x-axis"><span>0 km</span><span>${scale.distanceM/2000} km</span><span>${scale.distanceM/1000} km</span></div></div>${c ? `<p class="profile-selection">${escape(label(r))} · Climb ${a.climbs.indexOf(c)+1}: ${km(c.startM)}–${km(c.endM)} km shaded. <a href="#climb-${r.id}-${a.climbs.indexOf(c)}" data-return-climb>Back to chosen climb ↓</a></p>` : ''}</div>`;
}
function comparePanel() {
  $('comparison').hidden = !comparing; $('compare').setAttribute('aria-expanded',String(comparing));
  if (!comparing) {
    $('profiles').replaceChildren(); $('delta').textContent=''; $('axes').textContent=''; return;
  }
  const old = partner;
  $('partner').replaceChildren();
  for (const r of routes.filter(r=>r!==selected)) {
    const o=new Option(label(r)+(analysis(r)?'':' — unavailable'),r.id); o.disabled=!analysis(r); $('partner').add(o);
  }
  partner = old && old!==selected ? old : suggested(selected);
  if (partner) $('partner').value=partner.id;
  const pair=[selected,partner];
  if (!pair.every(r=>r && analysis(r))) {
    $('delta').textContent=!analysis(selected) ? 'The selected ride’s profile is unavailable. Choose another ride or retry its data.' :
      'The other ride’s profile is unavailable. Choose a different comparison partner.';
    $('profiles').replaceChildren(); $('axes').textContent=''; return;
  }
  const scale=comparisonScales(pair.map(row));
  $('delta').textContent=difference(selected,partner);
  $('axes').textContent=`Same scale for these two rides: 0–${scale.distanceM/1000} km distance · ${scale.lowM}–${scale.highM} m elevation. Read left to right from each ride’s start, not as shared locations.`;
  $('profiles').innerHTML=pair.map(r=>`<div class="profile-row"><div class="profile-name" style="--route-color:${colors[group(r)]}"><strong>${escape(label(r))}</strong><small>${km(analysis(r).distanceM)} km · ${metres(analysis(r).processedTotals.ascentM)} m climbing</small>${warnings(r)}</div>${chart(r,scale,true)}</div>`).join('');
}
function singleProfile() {
  // Reuse the pair chart; never add another independently scaled profile to a pair.
  const r=analysis(selected) ? selected : comparing && analysis(partner) ? partner : null;
  $('single-profile').innerHTML=r && (!comparing || !analysis(selected) || !analysis(partner)) ?
    `<h3>${escape(label(r))} · elevation</h3>${chart(r,comparisonScales([row(r)]),true)}` : '';
}
function returnToClimb() {
  if (!section) return;
  $('advanced').open=true;
  const b=$(`climb-${section.route.id}-${analysis(section.route).climbs.indexOf(section.climb)}`);
  b?.focus(); b?.scrollIntoView({block:'center'});
}
function seeProfile(r) {
  const target=$(`profile-${r.id}`);
  target?.focus({preventScroll:true}); target?.scrollIntoView({block:'center'});
}
function climbDetails() {
  const focused=$('climbs').contains(document.activeElement) ? document.activeElement.id : null;
  const pair = comparing && partner ? [selected,partner] : [selected];
  $('climbing-context').textContent=comparing && analysis(selected) && analysis(partner) ?
    `${difference(selected,partner)} That is a whole-ride difference, not an extra shared-road segment. Each ride’s main climbs are listed below; distances start at its own beginning.` :
    'Distances below are from this ride’s start. Choose a climb to see the same section on the map and elevation profile.';
  singleProfile();
  $('climbs').replaceChildren();
  for (const r of pair.filter(Boolean)) {
    const a=analysis(r), box=document.createElement('section'); box.className='climb-group';
    box.dataset.climbRoute=r.id;
    if (!a) {
      box.innerHTML=`<h3>${escape(label(r))}</h3><p>Climbing detail ${failed.has(r.id) ? 'unavailable' : 'loading'} for this ride. No climb locations or grades are shown.</p>`;
      $('climbs').append(box); continue;
    }
    const steep=a.windows.filter(w=>w.gradePercent>=8).reduce((s,w)=>s+w.endM-w.startM,0);
    const gain=a.climbs.reduce((s,c)=>s+c.ascentM,0), longest=a.climbs.reduce((best,c)=>!best || c.distanceM>best.distanceM ? c : best,null);
    box.innerHTML=`<h3>${escape(label(r))}${comparing ? `<small>${r===selected ? 'Selected ride' : 'Comparison ride'}</small>` : ''}</h3><p class="climb-summary">${longest ?
      `${a.climbs.length} measured climb${a.climbs.length===1?' accounts':'s account'} for ${metres(gain)} m of the ride’s ${metres(a.processedTotals.ascentM)} m climbing; the rest comes from smaller rises. The longest starts ${km(longest.startM)} km into the ride and lasts ${km(longest.distanceM)} km.` :
      `No sustained climbs meet this method’s threshold. The ride still has ${metres(a.processedTotals.ascentM)} m of climbing from smaller rises.`}</p><p class="quiet">Across the whole ride: ${km(steep)} km measured at 8% uphill or steeper.</p>${warnings(r)}`;
    box.querySelector('h3').id=`climbs-label-${r.id}`;
    box.setAttribute('aria-labelledby',`climbs-label-${r.id}`);
    const buttons=document.createElement('ol'); buttons.className='climb-buttons'; box.append(buttons);
    for (const [i,c] of a.climbs.entries()) {
      const windows=a.windows.filter(w=>w.startM>=c.startM && w.endM<=c.endM);
      const peak=windows.reduce((best,w)=>!best || w.gradePercent>best.gradePercent ? w : best,null);
      const item=document.createElement('li');
      const b=document.createElement('button'); b.dataset.climb=`${r.id}/${i}`;
      b.id=`climb-${r.id}-${i}`;
      b.setAttribute('aria-describedby',`climbs-label-${r.id}`);
      b.innerHTML=`<strong>Climb ${i+1} <span>Starts at ${km(c.startM)} km</span></strong><span>${km(c.distanceM)} km climbing · ↑ ${metres(c.ascentM)} m · ${c.gradePercent.toFixed(1)}% average</span><small>${peak ? `Steepest measured stretch: ${peak.gradePercent.toFixed(1)}% over ${metres(peak.endM-peak.startM)} m, at ${km(peak.startM)}–${km(peak.endM)} km.` : 'Steeper-stretch detail unavailable.'}</small><span class="climb-action">Show on profile &amp; map</span>`;
      b.setAttribute('aria-pressed',String(section?.route===r && section?.climb===c));
      b.onclick=()=>{
        section={route:r,climb:c};
        for (const button of $('climbs').querySelectorAll('[data-climb]')) button.setAttribute('aria-pressed',String(button===b));
        drawMap(); comparePanel(); singleProfile();
      };
      const links=document.createElement('div'); links.className='climb-links';
      const profile=document.createElement('button'); profile.textContent='See profile ↑'; profile.onclick=()=>seeProfile(r);
      profile.id=`${b.id}-profile`;
      const map=document.createElement('button'); map.textContent='See on map ↑'; map.onclick=()=>{
        const pts=geometry(r,projection,c), xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
        const x=Math.min(...xs),y=Math.min(...ys);
        camera=[x-22,y-22,Math.max(...xs)-x+44,Math.max(...ys)-y+44];
        $('map').dataset.interacted='true'; drawMap();
        $('map-title').focus({preventScroll:true}); $('map-title').scrollIntoView({block:'start'});
      };
      map.id=`${b.id}-map`;
      links.append('Shown on both. ',profile,map);
      item.append(b,links); buttons.append(item);
    }
    $('climbs').append(box);
  }
  if (focused) $(focused)?.focus({preventScroll:true});
}
function refresh() { routeList(); selectedCard(); drawMap(); comparePanel(); climbDetails(); }
async function load(r) {
  if (analysis(r)) return;
  pending.add(r.id); failed.delete(r.id); announce(); selectedCard();
  try {
    if (demo==='partial' && r.name==='D1_Warm-up') throw Error('Disclosed missing analysis demonstration');
    const a=await loadRouteAnalysis({pack,routeId:r.id,revisionId:r.currentRevisionId,readAsset});
    if (a.status!=='supported') throw Error('Unsupported profile');
    analyses.set(r.currentRevisionId,a);
  } catch { failed.add(r.id); }
  finally { pending.delete(r.id); announce(); refresh(); }
}
function hitDistance(p,a,b) {
  const dx=b.x-a.x,dy=b.y-a.y;
  const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy || 1)));
  return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
}
$('map').onclick=e=>{
  if (!projection) return;
  const matrix=$('map').getScreenCTM(), p={x:e.clientX,y:e.clientY};
  const candidates=routes.filter(r=>{
    if (!analysis(r)) return false;
    const pts=geometry(r).map(([x,y])=>new DOMPoint(x,y).matrixTransform(matrix));
    return pts.some((a,i)=>i && hitDistance(p,pts[i-1],a)<12);
  });
  if (!candidates.length) return;
  if (candidates.length===1) { choose(candidates[0]); return; }
  $('candidate-list').replaceChildren();
  for (const r of candidates) {
    const b=document.createElement('button'); b.textContent=label(r);
    b.onclick=()=>{choose(r); $('candidates').close(); document.querySelector(`[data-choice="${r.id}"]`).focus({preventScroll:true});};
    $('candidate-list').append(b);
  }
  $('candidates').showModal();
};
$('fit').onclick=()=>{if (projection) {camera=projection.bounds; drawMap();}};
$('focus').onclick=()=>{
  if (!analysis(selected)) return;
  const pts=geometry(selected), xs=pts.map(p=>p[0]), ys=pts.map(p=>p[1]);
  const x=Math.min(...xs), y=Math.min(...ys);
  camera=[x-22,y-22,Math.max(...xs)-x+44,Math.max(...ys)-y+44]; drawMap();
};
$('sort').onchange=routeList;
$('climbing-link').onclick=e=>{e.preventDefault(); $('advanced').open=true; $('advanced').querySelector('summary').focus(); $('advanced').scrollIntoView({block:'start'});};
$('map-return').onclick=returnToClimb;
document.addEventListener('click',e=>{if(e.target.closest('[data-return-climb]')) {e.preventDefault(); returnToClimb();}});
$('compare').onclick=()=>{comparing=true; section=null; partner=suggested(selected)||routes.find(r=>r!==selected && analysis(r)); comparePanel(); drawMap(); climbDetails(); $('comparison').scrollIntoView({block:'start'}); $('partner').focus({preventScroll:true});};
$('close-compare').onclick=()=>{comparing=false; section=null; refresh(); $('compare').focus();};
$('partner').onchange=()=>{partner=routes.find(r=>r.id===$('partner').value); section=null; comparePanel(); climbDetails(); drawMap();};
$('background').onclick=()=>{$('map-consent').showModal();};
$('try-background').onclick=()=>{
  $('map-consent').close();
  $('map-note').textContent='Demo: map background unavailable. No provider was contacted. Your route diagram still works; retry is deliberate, never automatic.';
  $('background').textContent='Retry map background';
};
for (const b of document.querySelectorAll('[data-close]')) b.onclick=()=>$(b.dataset.close).close();
function previewPosition() {
  const a=analysis(previewRoute), fraction=Number($('seek').value)/1000, distance=fraction*a.distanceM;
  previewFraction=fraction;
  const p=a.points.reduce((best,v)=>Math.abs(v.distanceM-distance)<Math.abs(best.distanceM-distance)?v:best);
  const map=$('preview-map'), proj=tripAtlasProjection([previewRoute],analyses);
  map.replaceChildren(); map.setAttribute('viewBox',proj.bounds.join(' '));
  svg('path',{d:pointPath(geometry(previewRoute,proj)),fill:'none',stroke:mapColors[group(previewRoute)],'stroke-width':3,'vector-effect':'non-scaling-stroke'},map);
  svg('circle',{cx:proj.x(p.lon),cy:proj.y(p.lat),r:5,fill:'#fff',stroke:'#173c32','stroke-width':2},map);
  $('position').textContent=`Paused at ${km(distance)} of ${km(a.distanceM)} km · ${Math.round(p.elevationM)} m source elevation`;
}
$('preview').onclick=()=>{
  if (!analysis(selected)) return;
  if (previewRoute!==selected) previewFraction=0;
  previewRoute=selected; returnScroll=scrollY;
  $('preview-title').textContent=label(selected);
  $('seek').value=previewFraction*1000;
  $('preview-profile').innerHTML=chart(selected,comparisonScales([row(selected)]));
  previewPosition(); $('ride-preview').showModal(); $('back').focus();
};
$('seek').oninput=previewPosition;
$('back').onclick=()=>$('ride-preview').close();
$('ride-preview').addEventListener('close',()=>{window.scrollTo(0,returnScroll); $('preview').focus({preventScroll:true});});
async function start() {
  try {
    const pointer=JSON.parse(new TextDecoder().decode(await readAsset('assets/route-pack.json')));
    validatePackPointer(pointer);
    const bytes=await readAsset(pointer.path); await verifyAsset(pointer,bytes);
    pack=JSON.parse(new TextDecoder().decode(bytes)); await validateRoutePack(pack,{metadataOnly:true});
    catalog=createCatalog(pack.catalog); routes=catalog.data.routes;
    selected=routes.find(r=>r.name==='D2S_Vicentine Hills');
    partner=suggested(selected);
    for (const r of routes) pending.add(r.id);
    routeList(); selectedCard();
    const queue=[selected,...routes.filter(r=>r!==selected)];
    async function worker() { while(queue.length) await load(queue.shift()); }
    await Promise.all([worker(),worker()]);
    // The first provisional fit used only loaded geometry. Fit complete geography
    // once at initial entry, unless the rider deliberately changed the camera.
    if (!$('map').dataset.interacted) {camera=projection?.bounds; drawMap();}
    announce();
  } catch {
    $('status').textContent='The public route collection is unavailable. Reload to try again; no substitute routes are shown.';
    document.body.dataset.ready='error';
  }
}
for (const id of ['fit','focus']) $(id).addEventListener('click',()=>{$('map').dataset.interacted='true';});
window.addEventListener('resize',()=>{if(projection) drawMap();});
if (demo==='loading') {
  $('status').textContent='Demonstration: loading held. Real route checks begin when you continue.';
  $('continue').hidden=false; $('continue').onclick=()=>{$('continue').hidden=true; start();};
} else start();
