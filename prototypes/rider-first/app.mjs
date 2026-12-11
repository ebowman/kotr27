import { createRouteOverviewLoader } from '../../js/route-overview-loader.mjs';
import { mountRouteOverviewView } from '../../js/route-overview-view.mjs';
import { positionAt } from '../../js/route-analysis.mjs';
import { verifyAsset } from '../../js/route-catalog.mjs';
import { validatePackPointer, validateRoutePack } from '../../js/route-pack-contract.mjs';
import { createRideSimulation, createSimulationScheduler, rideRiderFromInput } from '../../js/ride-simulation.mjs';
import { rideInsights, sectionName, routeProgress } from '../../js/ride-insights.mjs';
import { routeSection, createRideCamera, rideViews, flyoverLimits } from '../../js/route-flyover.mjs';
import { playbackPreferences, routeChoice, publicRoute } from '../../js/playback-preferences.mjs';
import { displayMass } from '../../js/rider-scenario.mjs';
import { installMapDiagnostics } from '../../js/map-diagnostics.mjs';
import { gradientColumns, gradientColour, gradientScale } from '../../js/profile-gradient.mjs';

const $ = id => document.getElementById(id);
const diagnostics = installMapDiagnostics();
const NS = 'http://www.w3.org/2000/svg';
const groups = [
  {label:'D0 Warm-up', routes:['rwgps-57874121']},
  {label:'D1 Vicentine Hills', routes:['rwgps-57873183','rwgps-57874024']},
  {label:'D2 Asolo / Monte Grappa', routes:['rwgps-57873112','rwgps-57873019']},
  {label:'D3 Brentha Valley', routes:['rwgps-57874050','rwgps-57874076']},
];
const names = {
  'rwgps-57873019':'D2 Monte Grappa', 'rwgps-57873112':'D2 Asolo',
  'rwgps-57873183':'D1 Vicentine Hills', 'rwgps-57874024':'D1 Vicentine Hills',
  'rwgps-57874050':'D3 Brentha Valley', 'rwgps-57874076':'D3 Brentha Valley',
  'rwgps-57874121':'D0 Warm-up',
};
const params = new URLSearchParams(location.search);
document.body.classList.toggle('long-name',params.get('layout') === 'long-name');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const preferences = playbackPreferences();
const restored = preferences.read();
let savedSettings = restored.value;
// Only a weight edit replaces the source quantity. The visible conversion is
// a view, never input to storage, validation, or the simulation.
const weight = {};
const unitChoices = document.querySelectorAll('input[name="weight-unit"]');
function showWeight({mass,enteredUnit,unit}) {
  Object.assign(weight,{mass,enteredUnit,unit});
  $('rider-mass').value = displayMass(mass,enteredUnit,unit);
  $('weight-label-unit').textContent = unit;
  for (const choice of unitChoices) choice.checked = choice.value === unit;
}
showWeight(savedSettings);
$('rider-ftp').value = savedSettings.ftp;
$('storage-notice').textContent = restored.notice;
$('route-storage-notice').textContent = restored.notice;
$('player-storage-notice').textContent = restored.notice;
function layoutSheets() {
  $('player').style.setProperty('--terrain-controls-top',
    `${Math.max(document.querySelector('.camera-distance').getBoundingClientRect().bottom,
      document.querySelector('.player-status').getBoundingClientRect().bottom)+$('player').scrollTop+8}px`);
  // Sheets must end above the actual (possibly wrapped/enlarged) primary bar,
  // not a guessed 90px from the viewport bottom.
  $('player').style.setProperty('--player-actions-top',
    `${document.querySelector('.playbar').getBoundingClientRect().top}px`);
  // Keep the already-mounted 2D surface fitted too. A later renderer failure
  // must not expose padding from the previous, full-background viewport.
  if(inPlayer && analysis && projection)frameFallback();
}
const sheetLayout = new ResizeObserver(layoutSheets);
for (const el of [document.querySelector('.player-header'),document.querySelector('.player-status'),document.querySelector('.camera-distance'),document.querySelector('.playbar'),$('journey-hud'),$('player-surface'),$('player')])
  sheetLayout.observe(el);
let pack, selected, analysis, inPlayer = false, playing = false, distance = 0;
let generation = 0, terrainController, terrainHandle, terrainDeadline, frame, projection;
let inventory, browsing, overview, browsingState, previewConsumer;
let simulation, scheduler, notice = '';
let routeLoading = false;
$('play').setAttribute('aria-describedby','ride-notice');
let scrub, scrubSnapshot;
// A cancelled captured gesture can release over a newly exposed button (Back
// reveals Fly). Fence its compatibility click, not the next deliberate press.
let cancelledPointerId;
document.addEventListener('pointerdown',()=>{cancelledPointerId = undefined;},true);
document.addEventListener('click',event=>{
  if (Number.isFinite(cancelledPointerId) && event.pointerId === cancelledPointerId) {
    event.preventDefault();event.stopImmediatePropagation();cancelledPointerId = undefined;
  }
},true);
let presentedSeconds;
let selectedChapterId, highlightedChapterId, insights, lastHUD = -Infinity;
const mode = 'explore';
let terrainReady = false, terrainFailure, terrainPhase = 'disabled', terrainBindingPending = false;
// Startup has no adapter yet. Once mounted, its policy is the sole lifecycle
// authority; status messages and individual marker checks never select a map.
function presentTerrain() {
  const state = terrainHandle?.presentation;
  if (state?.lifecycle === 'failed') terrainFailure ??= 'Terrain did not recover.';
  const lifecycle = terrainFailure ? 'failed' : state?.lifecycle ?? terrainPhase;
  const active = lifecycle === 'active' && inPlayer && !$('offline').checked &&
    !routeLoading && !terrainBindingPending && !!analysis;
  terrainReady = active;
  $('player').classList.toggle('online',active);
  $('terrain').style.visibility = active ? 'visible' : 'hidden';
  $('terrain').dataset.surface = active ? 'terrain' : 'outline';
  $('terrain').setAttribute('aria-hidden',String(!active));
  $('player-map').style.visibility = active ? 'hidden' : 'visible';
  $('player-map').setAttribute('aria-hidden',String(active || !analysis));
  $('retry-terrain').hidden = !terrainFailure || !inPlayer || $('offline').checked;
  $('retry-terrain').disabled = routeLoading || !analysis;
  if (!active && analysis && projection) frameFallback();
  cameraControls(active);
  const status = routeLoading || terrainBindingPending && !terrainFailure && !$('offline').checked ? 'Loading selected route…' :
    !analysis ? 'Selected route unavailable · return to Routes' :
    $('offline').checked ? '2D route preview · terrain off' :
    lifecycle === 'failed' ? `Terrain unavailable · ${terrainFailure} · 2D route preview. Retry terrain to try again.` :
    lifecycle === 'initializing' ? 'Loading terrain · 2D route ready' :
    active ? state?.updatingPosition ? 'Updating position' :
      manual ? 'Manual terrain view · Return to rider to follow' :
      state?.marker === 'verified' && state.detail === 'warning' ?
        'Terrain detail unverified · exploration available' : 'Approximate terrain' :
    '2D route preview';
  // No per-frame live-region mutations, and no claim that a pending map marker
  // represents the position. The accessible profile/HUD retain the owner clock.
  text('terrain-status',status);
}
let diagnosticCameraAt=-Infinity;
// Export-only session sequence. Adapter policy attempts are local to a mount;
// this distinguishes explicit new owners/retries without changing that policy.
let diagnosticOwnerAttempt=0;
const rideCamera = createRideCamera();
function cameraControls(available = terrainReady) {
  $('zoom-help').title='Satellite imagery and approximate terrain only. Road surfaces and road cuts are not modeled; this is not literal rider eyesight.';
  for (const [view] of rideViews) {
    $(`view-${view}`).disabled = !available;
    pressed($(`view-${view}`),available && !manual && camera==='follow' && rideCamera.view===view);
  }
  $('zoom-nearer').disabled = !available || rideCamera.zoom >= flyoverLimits.maxZoom;
  $('zoom-farther').disabled = !available || rideCamera.zoom <= flyoverLimits.minZoom;
  text('zoom-help', available ? manual ? 'Manual exploration · Return to follow' :
    `Approximate terrain · ${rideViews.find(([id])=>id===rideCamera.view)[1]}` :
    'Camera requires online terrain');
}
for (const [id,delta] of [['zoom-nearer',.5],['zoom-farther',-.5]])
  $(id).addEventListener('click',()=>terrainHandle?.setZoom(rideCamera.zoom+delta));
for (const [view] of rideViews)
  $(`view-${view}`).addEventListener('click',()=>{
    if (!terrainReady) return;
    terrainHandle?.checkpoint();
    rideCamera.setView(view);cameraControls();frameRoute('follow');
  });
let manual = false;
const returnRider = document.createElement('button');
returnRider.id = 'return-rider';returnRider.textContent = 'Return to rider';returnRider.hidden = true;
document.querySelector('.camera-return').append(returnRider);
function followRider() {
  frameRoute('follow');
}
returnRider.addEventListener('click',followRider);
let camera = 'follow';
const format = n => new Intl.NumberFormat('en-GB').format(Math.round(n));
// Both the finite local preview and the public entry bind an explicit pointer.
// Release tooling replaces it with the validated content-addressed pointer.
const pointerURL = new URL(document.querySelector('link[title="Approved route catalog"]').href);
const assetRoot = new URL('../',pointerURL);
const readAsset = async (path, signal) => {
  if (!/^assets\/route-(?:pack(?:\.[a-f0-9]{24})?\.json|(?:manifest-|profile-)?[a-f0-9]{64}\.(?:json|gpx))$/.test(path))
    throw Error('Asset outside public route allowlist');
  const res = await fetch(new URL(path,assetRoot), {
    credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
    signal:signal ? AbortSignal.any([signal,AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  });
  if (!res.ok) throw Error('Cleared route asset unavailable');
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > 20*1024*1024) throw Error('Route asset exceeds limit');
  return bytes;
};
function node(tag, attrs, text) {
  const el = document.createElementNS(NS,tag);
  for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
  if (text) el.textContent = text;
  return el;
}
function variant(id) {
  const group = groups.find(g => g.routes.includes(id));
  return group.routes.length === 1 || id === group.routes[0] ? 'Standard' : 'Long';
}
let bandAnalysis, bandWidth, bandLayer;
function updateProfileBands() {
  const svg = $('player-profile'), layer = $('profile-bands');
  const width = svg.getBoundingClientRect().width;
  if (!Number.isFinite(width) || width <= 0) return;
  // Hidden profiles keep their small initial radius. Size the visible marker
  // with the bands on resize/reopen, never from a zero-width playback frame.
  $('profile-dot')?.setAttribute('rx',3*640/width);
  if (!analysis || !layer ||
      bandAnalysis === analysis && bandWidth === width && bandLayer === layer) return;
  const columns = gradientColumns(analysis,width);
  layer.replaceChildren(...columns.map((value,i)=>node('rect',{
    x:i/columns.length*640,y:0,width:(i+1)/columns.length*640-i/columns.length*640,
    height:100,fill:gradientColour(value),
  })));
  bandAnalysis = analysis;bandWidth = width;bandLayer = layer;
}
const profileSize = new ResizeObserver(updateProfileBands);
profileSize.observe($('player-profile'));
for (const {label,color} of gradientScale) {
  const item = document.createElement('span');
  item.textContent = label;item.style.setProperty('--gradient-colour',color);
  $('profile-gradient-key').append(item);
}
function profile(svg, height) {
  const points = analysis.points;
  const low = Math.min(...points.map(p => p.elevationM));
  const high = Math.max(...points.map(p => p.elevationM));
  const step = Math.max(1,Math.floor(points.length/600));
  const coords = points.filter((p,i) => i%step === 0 || i === points.length-1)
    .map(p => `${(p.distanceM/analysis.distanceM*640).toFixed(2)},${(height-5-(p.elevationM-low)/(high-low || 1)*(height-12)).toFixed(2)}`);
  const line = 'M'+coords.join(' L');
  const silhouette = line+` L640,${height} L0,${height} Z`;
  svg.replaceChildren(
    node('path',{d:silhouette,class:'profile-fill'}),
    node('path',{d:line,class:'profile-line'}),
  );
  if (svg.id === 'player-profile') {
    const clip = node('clipPath',{id:'profile-completed-clip'});
    clip.append(node('rect',{id:'profile-completed',x:0,y:0,width:0,height}));
    const shape = node('clipPath',{id:'profile-shape-clip'});
    shape.append(node('path',{d:silhouette}));
    const defs = node('defs',{});defs.append(clip,shape);svg.prepend(defs);
    svg.insertBefore(node('g',{id:'profile-bands','clip-path':'url(#profile-shape-clip)',
      'aria-hidden':'true','pointer-events':'none','shape-rendering':'crispEdges'}),svg.querySelector('.profile-line'));
    svg.append(node('path',{d:line,class:'profile-completed','clip-path':'url(#profile-completed-clip)'}));
    svg.prepend(node('rect',{id:'profile-range',class:'profile-range',x:0,y:0,width:0,height}));
    svg.append(node('line',{id:'profile-cursor',x1:0,x2:0,y1:0,y2:height,stroke:'#f2efe5','stroke-width':2}));
    svg.append(node('ellipse',{id:'profile-dot',cx:0,cy:height-5,rx:4,ry:7,fill:'#fff'}));
    svg.dataset.low = low;svg.dataset.high = high;
    updateProfileBands();
  }
}
function drawMap(svg, rider = false) {
  const points = analysis.points;
  const minLon = Math.min(...points.map(p=>p.lon)), maxLon = Math.max(...points.map(p=>p.lon));
  const minLat = Math.min(...points.map(p=>p.lat)), maxLat = Math.max(...points.map(p=>p.lat));
  const scaleLon = Math.cos((minLat+maxLat)/2*Math.PI/180);
  const width = (maxLon-minLon)*scaleLon, height = maxLat-minLat;
  const scale = Math.min(450/width,420/height);
  projection = p => [320+(p.lon-(minLon+maxLon)/2)*scaleLon*scale,290-(p.lat-(minLat+maxLat)/2)*scale];
  const step = Math.max(1,Math.ceil(points.length/2000));
  // The live fallback shares positionAt's complete polyline, not a decimated
  // overview which can cut across the current marker at a switchback.
  const line = 'M'+(rider?points:points.filter((p,i)=>i%step===0 || i===points.length-1))
    .map(p=>projection(p).map(n=>rider?String(n):n.toFixed(2)).join(',')).join(' L');
  svg.replaceChildren();
  for (let x=40;x<=640;x+=70) svg.append(node('line',{x1:x,x2:x,y1:0,y2:580,class:'grid'}));
  for (let y=10;y<=580;y+=70) svg.append(node('line',{x1:0,x2:640,y1:y,y2:y,class:'grid'}));
  svg.append(node('path',{d:line,class:'track-shadow'}),node('path',{d:line,class:'track'}));
  const peak = points.reduce((a,b)=>a.elevationM>b.elevationM?a:b);
  for (const [p,label] of [[points[0],'Start/finish'],[peak,`${format(peak.elevationM)} m`]]) {
    const [x,y] = projection(p);
    svg.append(node('circle',{cx:x,cy:y,r:5,class:'point'}),
      node('text',{x:x+12,y:y-10},label));
  }
  if (rider) {
    svg.append(node('path',{id:'outline-section',class:'section-track'}));
    const [x,y] = projection(positionAt(analysis,distance));
    svg.append(node('circle',{id:'outline-rider',cx:x,cy:y,r:8,fill:'#dfb767',stroke:'white','stroke-width':4}));
  }
}
function snapshot() {
  return {...(scrubSnapshot || (simulation?.status === 'available' ? simulation.snapshot() : {})),
    identity:analysis.identity,position:positionAt(analysis,distance),distanceM:distance,
    phase:playing?'playing':'paused',cameraMode:camera,selectedChapterId:highlightedChapterId};
}
const text = (id, value) => {
  if ($(id).textContent !== value) $(id).textContent = value;
  if (id === 'storage-notice') {
    $('route-storage-notice').textContent = value;
    $('player-storage-notice').textContent = value;
  }
};
const pressed = (button, value) => {
  const next = String(value);
  if (button.getAttribute('aria-pressed') !== next) button.setAttribute('aria-pressed',next);
};
const duration = seconds => {
  if (seconds === null || seconds === undefined) return '—';
  const minutes = Math.floor(seconds/60);
  return `${Math.floor(minutes/60)}:${String(minutes%60).padStart(2,'0')}:${String(Math.floor(seconds%60)).padStart(2,'0')}`;
};
const km = m => `${(m/1000).toFixed(1)} km`;
const grade = n => `${n>0?'+':''}${n.toFixed(1)}%`;
const errorDetail = error => error instanceof Error ? `${error.name}: ${error.message}` : String(error);
function riderIssueField(issue) {
  if (['mass','ftp','bike'].includes(issue.field)) return issue.field;
  // The shared numeric validator reports bike bounds without a field. Match
  // that specific validation result, not arbitrary model-domain failures.
  if (issue.code === 'model-domain' &&
      issue.message === 'bikeKitKg must be a finite number in [3, 60]') return 'bike';
}
function modelUnavailable(model) {
  if (routeLoading) return {kind:'loading',summary:'Loading selected route and ride model…',
    advice:'Estimates will be checked when loading finishes.',details:''};
  const issues = Array.isArray(model?.issues) ? model.issues : [];
  const details = issues.length ? JSON.stringify(issues) :
    model?.unavailableReasons?.join(' ') || 'No diagnostic details were supplied.';
  const window = issues.find(issue=>issue.code === 'model-domain' && issue.field === 'window grade');
  if (window) {
    const percent = window.unit === 'rise/run' && Number.isFinite(window.value) ? grade(window.value*100) : '';
    const interval = Number.isFinite(window.startM) && Number.isFinite(window.endM) &&
      window.startM >= 0 && window.endM > window.startM ?
      `${Number((window.startM/1000).toFixed(3))}–${Number((window.endM/1000).toFixed(3))} km` : '';
    const bounds = window.unit === 'rise/run' && Number.isFinite(window.minimum) && Number.isFinite(window.maximum) ?
      ` (${grade(window.minimum*100)} to ${grade(window.maximum*100)})` : '';
    return {kind:'route-data',summary:`Ride estimates unavailable: route elevation-data limitation. Processed grade${
      percent ? ' '+percent : ''}${interval ? ' at '+interval : ''} is outside the model’s supported range${bounds}. `+
      'This is an input discrepancy, not a verified road gradient. Profile & seek still work.',
    advice:'Rider values cannot resolve this route elevation-data limitation.',details};
  }
  if (issues.length && issues.every(issue=>riderIssueField(issue) || issue.code === 'invalid-rider'))
    return {kind:'rider-input',summary:'Ride estimates unavailable: invalid rider input. Correct the highlighted values in Settings.',
      advice:'Correct inputs to restore estimates; geometry is unchanged.',details};
  if (issues.some(issue=>['unsupported-analysis','invalid-analysis'].includes(issue.code)))
    return {kind:'route-data',summary:'Ride estimates unavailable: the route geometry or elevation data is not supported.',
      advice:'Choose another route. Changing rider values will not repair route data.',details};
  if (issues.some(issue=>issue.code === 'route-load'))
    return {kind:'route-load',summary:'Selected route unavailable. Choose another route or return to Routes.',
      advice:'Reload to try loading this route again.',details};
  return {kind:'unknown',summary:'Ride estimates unavailable: an unexpected model problem. Try another route or reload.',
    advice:'Try another route or reload. No riding estimates have been substituted.',details};
}
function highlightSection(chapter) {
  if (highlightedChapterId === chapter.id) return;
  highlightedChapterId = chapter.id;
  const path = routeSection(analysis,chapter.id).map(([lon,lat])=>projection({lon,lat}));
  $('outline-section').setAttribute('d','M'+path.map(p=>p.join(',')).join(' L'));
  $('outline-section').dataset.chapterId = chapter.id;
  $('profile-range').setAttribute('x',chapter.startM/analysis.distanceM*640);
  $('profile-range').setAttribute('width',(chapter.endM-chapter.startM)/analysis.distanceM*640);
  $('profile-range').dataset.chapterId = chapter.id;
}
function renderInsights() {
  insights = rideInsights(analysis,distance,selectedChapterId);
  if (insights.status !== 'available') {
    $('player-profile').setAttribute('aria-disabled','true');
    return;
  }
  $('player-profile').setAttribute('aria-disabled','false');
  highlightSection(insights.selected);
}
function frameRoute(value) {
  terrainHandle?.checkpoint();
  if (!analysis) return;
  diagnostics.record('camera',{camera:value,view:rideCamera.view,zoom:rideCamera.zoom});
  camera = value;
  $('player-map').dataset.framing = value;
  manual = false;
  $('player-map').setAttribute('viewBox','0 0 640 580');
  if (camera === 'section' && highlightedChapterId) {
    const points = routeSection(analysis,highlightedChapterId).map(([lon,lat])=>projection({lon,lat}));
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
    $('player-map').setAttribute('viewBox',
      `${Math.min(...xs)-25} ${Math.min(...ys)-25} ${Math.max(...xs)-Math.min(...xs)+50} ${Math.max(...ys)-Math.min(...ys)+50}`);
  }
  for (const button of document.querySelectorAll('[data-frame]')) pressed(button,button.dataset.frame === camera);
  cameraControls();
  updatePosition(true);
}
// Read-only projection for the HUD; no new clock or persisted state.
export function currentRouteProgress() {
  return routeProgress(analysis,distance,{mode,estimate:simulation?.routeTime,
    trial:simulation?.status === 'available' ? simulation.snapshot() : null});
}
function renderJourney() {
  const p = currentRouteProgress();
  const value = (n, digits = 0) => Number.isFinite(n) ? n.toLocaleString('en-GB',{
    minimumFractionDigits:digits,maximumFractionDigits:digits,useGrouping:false}) : '—';
  const time = n => Number.isFinite(n) ? duration(n).slice(0,-3) : '—';
  text('journey-distance',value(p.distance.coveredKm,1));
  text('journey-distance-left',value(p.distance.remainingKm,1));
  text('journey-ascent',value(p.ascent.completedM));
  text('journey-ascent-left',value(p.ascent.remainingM));
  text('journey-time',time(p.time.elapsedSeconds));
  text('journey-time-left',time(p.time.remainingSeconds));
  text('journey-time-label','Ride time · est.');
  text('journey-time-in','time in · h:mm');
  text('journey-time-remaining','left');
  text('journey-basis',p.time.status !== 'available' ? 'Whole route · time estimate unavailable' :
    'Whole route · steady estimate');
  if (p.ascent.status === 'uncertain') text('journey-basis',$('journey-basis').textContent+' · ascent uncertain');
  $('journey-hud').dataset.mode = mode;
}
function renderCockpit() {
  renderJourney();
  $('cockpit').setAttribute('aria-label','Modeled riding cockpit');
  for (const key of ['sample','age','exact']) delete $('cockpit').dataset[key];
  const available = simulation?.status === 'available';
  const unavailable = available ? null : modelUnavailable(simulation);
  $('ride-notice').dataset.state = unavailable?.kind || 'ready';
  $('ride-notice').title = unavailable?.details || '';
  const s = available ? scrubSnapshot || simulation.snapshot() : null;
  $('seek').disabled = !analysis;$('restart').disabled = !analysis;
  $('play').disabled = !available || (s.motion === 'finished' && s.trialOriginM === analysis.distanceM);
  $('cockpit').dataset.status = available ? 'available' : 'unavailable';
  $('cockpit').dataset.motion = s?.motion || 'unavailable';
  $('cockpit').dataset.seconds = s?.simulationSeconds ?? '';
  $('cockpit').dataset.origin = s?.trialOriginM ?? '';
  $('cockpit').dataset.history = s?.historyLength ?? '';
  $('cockpit').dataset.work = s?.pedalWorkKJ ?? '';
  text('ride-speed', s ? (s.speedMps*3.6).toFixed(1) : '—');
  text('speed-provenance',s ? 'km/h · estimate' : 'km/h · unavailable');
  text('ride-power', s ? `${Math.round(s.pedalPowerW)} W` : '—');
  text('ride-effort', s ? `${s.coast ? 'Coasting' : s.effortFraction === .6 ? 'Easy' : s.effortFraction === .9 ? 'Hard' : 'Steady'} · estimate` : 'Unavailable');
  text('ride-grade', s ? `${(s.grade*100).toFixed(1)}%` : '—');
  text('ride-gear', s ? `${s.gear.frontTeeth}×${s.gear.rearTeeth}` : '—');
  text('ride-cadence', s ? `${Math.round(s.cadenceRpm)} rpm` : '— rpm');
  text('ride-notice', !available ? unavailable.summary : scrub ?
    'Preview · release to seek; Esc cancels' :
    s.motion === 'finished' ? 'Finished · restart or seek' :
    notice || (playing ? 'Playing' : 'Paused'));
}
function draftRider() {
  const {mass,enteredUnit} = weight, ftp = $('rider-ftp').value;
  const rider = rideRiderFromInput({mass,enteredUnit,ftp});
  // The shared simulator allows an example rider; Settings requires both
  // entries, so a cleared field must not silently model the example.
  const issues = [...(rider.issues || [])];
  if (!mass) issues.push({field:'mass',message:'Enter rider weight.'});
  if (!ftp) issues.push({field:'ftp',message:'Enter FTP in watts.'});
  return issues.length ? {status:'unavailable',issues} : rider;
}
function showRiderErrors(rider) {
  for (const [id,field] of [['rider-mass','mass'],['rider-ftp','ftp']])
    $(id).setAttribute('aria-invalid',String(!!rider.issues?.some(issue=>issue.field === field)));
  text('rider-errors',rider.issues?.map(issue=>issue.message.replace(/, or leave .* blank\.$/,'.')).join(' ') || '');
}
function buildModel(originM = distance) {
  terrainHandle?.checkpoint();
  scheduler = undefined;simulation = undefined;
  if (!analysis) {renderCockpit();return;}
  const rider = draftRider();
  if (rider.status !== 'available') simulation = rider;
  else {
    try {
      simulation = createRideSimulation({analysis,mode,originM,rider:rider.rider,gearing:'automatic-example'});
    } catch (error) {
      simulation = {status:'unavailable',issues:[{code:'unexpected-model',message:errorDetail(error)}]};
    }
  }
  if (simulation.status === 'available') {
    scheduler = createSimulationScheduler(simulation,{rate:Number($('playback-rate').value)});
    distance = simulation.snapshot().distanceM;
  }
  showRiderErrors(rider);
  renderCockpit();
}
function updatePosition(force = false) {
  terrainHandle?.checkpoint();
  if (!analysis) return;
  if (force) manual = false;
  returnRider.hidden = !manual && camera === 'follow';
  if (force || !playing || performance.now()-lastHUD >= 100) {
    renderInsights();renderCockpit();lastHUD = performance.now();
    $('player-profile').setAttribute('aria-valuenow',String(Math.round(distance/analysis.distanceM*1000)));
    const localGrade = analysis.windows?.find(w=>distance >= w.startM &&
      (distance < w.endM || distance === analysis.distanceM && distance === w.endM))?.gradePercent;
    const gradient = Number.isFinite(localGrade) ? `${grade(localGrade)} processed gradient` : 'Gradient unknown';
    const label = `${km(distance)} · ${sectionName(analysis,insights.current)} · ${gradient}${scrub ? ' · preview, release to seek' : ''}`;
    $('player-profile').setAttribute('aria-valuetext',label);
    $('seek').setAttribute('aria-valuetext',label);
  }
  const p = positionAt(analysis,distance), xy = projection(p);
  if($('terrain').dataset.surface==='outline')frameFallback();
  $('outline-rider')?.setAttribute('cx',xy[0]);
  $('outline-rider')?.setAttribute('cy',xy[1]);
  if($('outline-rider')) {
    $('outline-rider').dataset.distance=String(distance);
    $('player-map').dataset.geometry=analysis.identity.geometrySha256;
  }
  // Keep the rider a legible point, not a giant symbol when inspecting a short
  // section in the same SVG projection.
  const mapScale = $('player-map').getScreenCTM()?.a;
  if (mapScale > 0) {
    $('outline-rider')?.setAttribute('r',8/mapScale);
    $('outline-rider')?.setAttribute('stroke-width',4/mapScale);
  }
  const ratio = distance/analysis.distanceM;
  $('seek').value = Math.round(ratio*1000);
  $('profile-cursor')?.setAttribute('x1',ratio*640);
  $('profile-cursor')?.setAttribute('x2',ratio*640);
  $('profile-completed')?.setAttribute('width',ratio*640);
  $('profile-dot')?.setAttribute('cx',ratio*640);
  const profileLow = Number($('player-profile').dataset.low), profileHigh = Number($('player-profile').dataset.high);
  $('profile-dot')?.setAttribute('cy',95-(p.rawElevationM-profileLow)/(profileHigh-profileLow || 1)*88);
  $('position').value = `${(distance/1000).toFixed(1)} km`;
  $('height').value = `${format(p.rawElevationM)} m`;
  $('cockpit').dataset.distance = String(distance);
  const sectionPadding = camera === 'section' ? surfacePadding(16,24) : undefined;
  terrainHandle?.update(snapshot(),force,{sectionPadding});
  presentTerrain();
}
function pause() {
  terrainHandle?.checkpoint();
  cancelScrub(false);
  scheduler?.pause();
  playing = false;cancelAnimationFrame(frame);
  $('play').innerHTML = '▶ <span>Play</span>';
  $('play').setAttribute('aria-label','Play route preview');
  if (simulation?.status === 'available') distance = simulation.snapshot().distanceM;
  // Flush the exact model boundary to every surface, without recentering a manual map.
  if (analysis) {updatePosition();renderCockpit();}
}
function tick(time) {
  if (!playing || !inPlayer) return;
  // Acknowledge the preceding composition BEFORE advancing the owner model.
  terrainHandle?.checkpoint(time);
  const {previous,current,alpha,notice:late} = scheduler.frame(time);
  // Interpolate only the adjacent fixed model steps, never extrapolate using
  // watts, speed or a second travel clock. All spatial consumers use this value.
  distance = current.phase === 'playing' ?
    previous.distanceM+(current.distanceM-previous.distanceM)*alpha : current.distanceM;
  presentedSeconds = current.phase === 'playing' ?
    previous.simulationSeconds+(current.simulationSeconds-previous.simulationSeconds)*alpha : current.simulationSeconds;
  updatePosition();
  if (late === 'non-monotonic-frame') notice = 'Playback paused after a non-monotonic clock. Press Play to continue.';
  if (current.phase !== 'playing') pause();
  else frame = requestAnimationFrame(tick);
}
function stopTerrain(resetFailure=true) {
  diagnostics.record('dispose',{owner:'owner'});
  // Superseding a route while the SDK is still loading is not a new budget.
  if(resetFailure || terrainHandle || terrainFailure)terrainDeadline?.();
  if(resetFailure)terrainFailure=undefined;
  else if(terrainHandle?.disposed)terrainFailure??='Renderer lifetime ended.';
  terrainPhase = 'disabled';
  terrainBindingPending = false;
  manual = false;returnRider.hidden = camera === 'follow';
  terrainController?.abort();terrainController = undefined;
  terrainHandle?.dispose();terrainHandle = undefined;
  $('terrain').replaceChildren();
  for (const key of ['frame','pose','renderSequence','distance','requests','uniqueRequests','camera','input']) delete $('terrain').dataset[key];
  presentTerrain();
}
// Fit only the existing SVG into genuinely unobscured space. This neither
// moves the HUD nor changes the selected native camera/view/zoom.
function surfacePadding(gap=12,side=20) {
  const rect=$('player-surface').getBoundingClientRect();
  const overlaps=r=>r.right>rect.left&&r.left<rect.right&&r.bottom>rect.top&&r.top<rect.bottom;
  const navigation=$('player-navigation');
  const clip=getComputedStyle(navigation).display==='contents'?null:navigation.getBoundingClientRect();
  const tops=['.player-header','.player-status','.camera-distance']
    .map(s=>{
      const r=document.querySelector(s).getBoundingClientRect();
      // Scrolled-out navigation is not an occluder. Its un-clipped client rect
      // can extend over the entire small map at enlarged text sizes.
      return clip?{left:Math.max(r.left,clip.left),right:Math.min(r.right,clip.right),
        top:Math.max(r.top,clip.top),bottom:Math.min(r.bottom,clip.bottom)}:r;
    }).filter(r=>r.bottom>r.top&&r.right>r.left&&overlaps(r));
  const bottom=document.querySelector('.player-bottom').getBoundingClientRect();
  return {top:Math.max(0,...tops.map(r=>r.bottom-rect.top))+gap,
    bottom:(overlaps(bottom)?rect.bottom-bottom.top:0)+gap,left:side,right:side};
}
function frameFallback() {
  const svg=$('player-map'),rect=$('player-surface').getBoundingClientRect();
  const {top,bottom}=surfacePadding();
  if(rect.height-top-bottom<32)return false;
  svg.style.padding=`${top}px 20px ${bottom}px`;
  svg.setAttribute('viewBox','0 0 640 580');
  const scale=svg.getScreenCTM()?.a,marker=$('outline-rider');
  if(!marker||!(scale>0))return false;
  marker.setAttribute('r',8/scale);marker.setAttribute('stroke-width',4/scale);
  return true;
}
async function terrain() {
  if (!inPlayer) {stopTerrain();return;}
  if ($('offline').checked) {
    stopTerrain();
    return;
  }
  if (!analysis) return;
  if(terrainFailure) {
    terrainBindingPending=false;
    presentTerrain();
    return;
  }
  const request=generation, selectedAnalysis=analysis;
  if(!terrainController)diagnosticOwnerAttempt++;
  const ownerAttempt=diagnosticOwnerAttempt;
  const controller = terrainController ?? new AbortController();
  terrainController = controller;
  const ownsAttempt=()=>!controller.signal.aborted && terrainController===controller &&
    inPlayer && !$('offline').checked;
  const current=()=>ownsAttempt() && generation===request && analysis===selectedAnalysis;
  // The current first-party surface is already usable while the SDK/source
  // initializes; fit its real marker before any asynchronous renderer work.
  frameFallback();
  terrainPhase='initializing';
  presentTerrain();
  diagnostics.record('initializing',{owner:'owner',ownerAttempt,route:selected,camera,view:rideCamera.view});
  $('provider-credit').hidden = false;
  // Bound cold entry including async import/SDK work, which precedes the
  // adapter's own watchdog. Stop at actual base-renderer availability, not a
  // source/status notification. Hidden time and route changes cannot reset it.
  // After entry, only the adapter owns load/coverage recovery and route gaps.
  if(!terrainHandle && !terrainDeadline) {
    let deadline, remaining=flyoverLimits.loadMs, sampled=performance.now(), hidden=document.hidden;
    const checkDeadline=()=>{
      if(terrainDeadline!==finish)return;
      const now=performance.now();
      if(!hidden)remaining-=now-sampled;
      sampled=now;hidden=document.hidden;
      clearTimeout(deadline);
      if(remaining<=0) {
        finish();
        terrainFailure='Renderer initialization timed out.';
        ownerFailure(terrainFailure);stopTerrain(false);
      } else if(!hidden)deadline=setTimeout(checkDeadline,remaining);
    };
    const finish=()=>{
      clearTimeout(deadline);
      document.removeEventListener('visibilitychange',checkDeadline);
      if(terrainDeadline===finish)terrainDeadline=undefined;
    };
    terrainDeadline=finish;
    document.addEventListener('visibilitychange',checkDeadline);
    checkDeadline();
  }
  const finishDeadline=terrainDeadline??(()=>{});
  try {
    const { mountRouteTerrain } = await import('../../js/route-terrain-view.mjs');
    if (!current()) return;
    const binding={
      container:$('terrain'),analysis:selectedAnalysis,snapshot:snapshot(),signal:controller.signal,
      onDiagnostic:(type,data)=>type==='failure'?diagnostics.failure({...data,ownerAttempt}):
        diagnostics.record(type,{...data,ownerAttempt}),
      camera:rideCamera,presets:true,onCamera:()=>{
        if(current())cameraControls();
        if(performance.now()-diagnosticCameraAt>=500) {
          diagnosticCameraAt=performance.now();
          diagnostics.record('camera',{camera,view:rideCamera.view,zoom:rideCamera.zoom});
        }
      },
      onSurface:({surface,snapshot:s})=>{
        if(!ownsAttempt())return false;
        if(surface==='terrain' && (!current() || terrainFailure ||
          ['routeId','revisionId','geometrySha256'].some(key=>s.identity[key]!==analysis.identity[key])))return false;
        // Lifecycle-only callback. A failure during route loading still belongs
        // to this attempt, not the detached route. Never draw its old snapshot.
        terrainPhase=surface==='terrain'?'active':'failed';
        finishDeadline();
        if(surface==='outline')terrainFailure??='Terrain did not recover.';
        presentTerrain();
        return true;
      },
      onManual:()=>{
        if (!current()) return;
        diagnostics.record('camera',{camera:'manual',view:rideCamera.view});
        manual = true;returnRider.hidden = false;presentTerrain();
      },
      onStatus:(state,reason) => {
        if (!ownsAttempt() || state!=='unavailable' && !current()) return;
        diagnostics.record('status',{owner:'owner',state,reason});
        if (state === 'unavailable') {
          terrainFailure=reason;
          finishDeadline();
          manual = false;returnRider.hidden = camera === 'follow';
        }
        presentTerrain();
      },
    };
    if (terrainHandle) {
      // A fatal renderer/budget failure stays latched until explicit off/on or
      // exit/reentry. Switching routes is not permission for a fresh budget.
      if(!terrainHandle.bindRoute(binding)) {
        finishDeadline();
        terrainFailure='Renderer lifetime ended.';
        ownerFailure(terrainFailure);
      }
      terrainBindingPending=false;
      updatePosition(true);
      return;
    }
    const handle = await mountRouteTerrain(binding);
    if (!current()) handle?.dispose();
    else {
      terrainHandle = handle;
      terrainBindingPending=false;
      if(!handle) {
        finishDeadline();
        terrainFailure??='Renderer unavailable.';
      }
      updatePosition(true);
    }
  } catch (error) {
    if (!current()) return;
    finishDeadline();
    terrainFailure='Renderer initialization failed.';
    ownerFailure(terrainFailure,error);stopTerrain(false);
  }
}
function ownerFailure(reason,error) {
  let proof;
  try {proof=JSON.parse($('terrain').dataset.frame || 'null');} catch { /* Missing evidence stays unknown. */ }
  diagnostics.failure({owner:'owner',ownerAttempt:diagnosticOwnerAttempt,reason,fatal:true,proof,
    evidence:'retained-proof',errorType:error?.name,errorCode:error?.code,
    route:selected,camera,view:rideCamera.view});
}
async function choose(id, explicit = false, pending) {
  diagnostics.record('route',{route:id});
  cancelScrub(false);
  pause();
  const request = ++generation;
  if(inPlayer && !$('offline').checked && terrainHandle) {
    terrainHandle.clearRoute();
    manual=false;returnRider.hidden=true;
  } else stopTerrain(false);
  terrainBindingPending=!!terrainHandle;
  rideCamera.reset();
  // The shared store is the only analysis/request owner. Acquire the new pin
  // before releasing the old consumer; shared work must not be aborted.
  const consumer = pending?.consumer ?? inventory.consumer();
  let result;
  try { result = pending?.result ?? consumer.request(routePin(id)); }
  catch (error) { result = Promise.reject(error); }
  previewConsumer?.dispose();previewConsumer = consumer;
  analysis = null;projection = undefined;selected = id;distance = 0;
  routeLoading = true;
  selectedChapterId = undefined;highlightedChapterId = undefined;insights = undefined;
  camera = 'follow';
  $('player-map').dataset.framing = camera;
  for (const id of ['player-map','player-profile']) $(id).replaceChildren();
  $('player-map').setAttribute('viewBox','0 0 640 580');
  renderInsights();
  simulation = undefined;scheduler = undefined;
  renderCockpit();
  $('play').disabled = true;
  presentTerrain();
  try {
    const entry = await result;
    if (request !== generation) return;
    const next = entry.analysis;
    if (entry.status !== 'ready' || !next) throw Error(entry.reason || 'Route analysis unavailable');
    if (next.status !== 'supported') throw Error('Route analysis unavailable');
    selected = id;analysis = next;distance = 0;
    routeLoading = false;
    notice = '';buildModel(0);
    $('player-route').value = id;
    drawMap($('player-map'),true);
    profile($('player-profile'),100);
    frameRoute('follow');
    $('load-status').textContent = '';
    // Only the current, successfully verified public load can change choices.
    savedSettings = routeChoice(savedSettings,id,explicit);
    const saved = preferences.save(savedSettings);
    if (!saved.ok) text('storage-notice',saved.notice);
    if (inPlayer) void terrain();
  } catch (error) {
    if (request !== generation) return;
    // A rejected route is not permission to dispose/restart a healthy renderer
    // and reset its lifetime. clearRoute already removed all old overlays.
    if(!terrainHandle) {
      terrainController?.abort();terrainController=undefined;
    }
    routeLoading = false;
    analysis = null;
    terrainBindingPending=false;
    simulation = {status:'unavailable',issues:[{code:'route-load',message:errorDetail(error)}]};
    renderCockpit();
    $('load-status').textContent = 'Route unavailable. Return to Routes to retry this ride.';
    presentTerrain();
    // Never let an old route stand in for the failed requested selection.
    $('play').disabled = true;
    $('player-map').replaceChildren();$('player-profile').replaceChildren();
  }
}
function routePin(id) {
  const route = inventory.catalog.data.routes.find(r=>r.id===id);
  if (!route) throw Error('Unavailable public ride');
  return {routeId:id,revisionId:route.currentRevisionId};
}
function browse() {
  text('load-status',''); // The view now owns per-route loading/error/retry copy.
  browsing = inventory.browse({selected:browsingState.active,
    onChange:entries=>overview?.update({entries})});
  overview = mountRouteOverviewView({container:$('route-overview'),
    catalog:inventory.catalog,entries:browsing.entries(),active:browsingState.active,
    state:browsingState,twoDOnly:$('offline').checked,onIntent:intent=>{
      browsingState = intent.state;
      if (intent.type==='preview') void enter(intent.pin);
      else if (intent.type==='select' || intent.type==='retry') {
        void browsing.request(intent.pin,{retry:intent.type==='retry'}).catch(error=>{
          if (error.name!=='AbortError') text('load-status','This route is unavailable.');
        });
      } else if (intent.type==='compare' && intent.partner) {
        void browsing.request(intent.partner).catch(error=>{
          if (error.name!=='AbortError') text('load-status','Comparison route unavailable.');
        });
      }
    }});
  // Keep the long-standing entry selector on the real primary control.
  $('route-overview').querySelector('[data-action="preview"]').id = 'fly';
}
async function enter(pin) {
  if (inPlayer || !overview) return;
  // Pin equality is checked by the store, including current revision/recipe.
  const consumer = inventory.consumer();
  const pending = consumer.request(pin);
  browsingState = overview.snapshot();
  overview.dispose();overview = undefined;
  browsing.dispose();browsing = undefined;
  inPlayer = true;$('landing').hidden = true;$('player').hidden = false;
  document.body.style.overflow = 'hidden';
  layoutSheets();
  $('back').focus({preventScroll:true});
  if (analysis?.identity.routeId===pin.routeId && analysis.identity.revisionId===pin.revisionId) {
    previewConsumer?.dispose();previewConsumer = consumer;
    try { await pending; } catch (error) {
      if (error.name!=='AbortError') text('load-status','This route is unavailable.');
      return;
    }
    if (inPlayer && previewConsumer===consumer) {updatePosition(true);void terrain();}
  } else {
    await choose(pin.routeId,true,{consumer,result:pending});
  }
}
function back() {
  if (!inPlayer) return;
  ++generation;
  pause();stopTerrain();inPlayer = false;
  routeLoading = false;
  $('player').hidden = true;$('landing').hidden = false;
  $('provider-credit').hidden = true;
  document.body.style.overflow = '';
  // Reacquire browsing before releasing the player. Completed analyses remain
  // in the bounded store; only no-longer-owned pending work may be cancelled.
  browse();
  previewConsumer?.dispose();previewConsumer = undefined;
}
$('back').addEventListener('click',back);
$('retry-terrain').addEventListener('click',()=>{
  if(!terrainFailure || !analysis || routeLoading || !inPlayer || $('offline').checked)return;
  diagnostics.record('intent',{owner:'owner',trigger:'retry',ownerAttempt:diagnosticOwnerAttempt});
  // Explicit new lifecycle; preserve position, playback, selected camera and
  // the sole scheduler. Route/source/camera callbacks cannot call this path.
  $('play').focus({preventScroll:true});
  stopTerrain();
  void terrain();
});
$('player-route').addEventListener('change',e=>choose(e.target.value,true));
$('play').addEventListener('click',()=>{
  terrainHandle?.checkpoint();
  cancelScrub(false);
  if (playing) {pause();return;}
  if (!scheduler) return;
  if (distance >= analysis.distanceM) {
    distance = simulation.seek(0).distanceM;
  }
  if (manual || camera === 'section') followRider();
  notice = '';scheduler.play();
  presentedSeconds = simulation.snapshot().simulationSeconds;
  playing = true;$('play').innerHTML = 'Ⅱ <span>Pause</span>';
  $('play').setAttribute('aria-label','Pause route preview');
  frame = requestAnimationFrame(tick);
});
// One gesture owns one route/model/clock. Preview never writes into that model
// or source clock; losing the route, focus or document cancels before replacement.
function scrubLimit() {
  return analysis?.distanceM;
}
function beginScrub(element, pointerId) {
  if (scrub || !scrubLimit()) return false;
  const wasPlaying = playing;
  pause(); // Flush interpolation to the exact model boundary once.
  scrub = {generation,mode,simulation,wasPlaying,element,pointerId,
    distance,notice,target:distance};
  $('player').dataset.scrubbing = 'true';
  return true;
}
function currentScrub() {
  return scrub && scrub.generation === generation && scrub.mode === mode &&
    scrub.simulation === simulation;
}
function previewScrub(target) {
  if (!currentScrub() || !Number.isFinite(target)) return;
  terrainHandle?.checkpoint();
  scrub.target = Math.max(0,Math.min(scrubLimit(),target));
  distance = scrub.target;
  scrubSnapshot = simulation?.status === 'available' ? simulation.preview(distance) : undefined;
  updatePosition();
}
function releaseScrub() {
  const saved = scrub;
  scrub = scrubSnapshot = undefined;
  lastHUD = -Infinity;
  delete $('player').dataset.scrubbing;
  if (saved?.pointerId !== undefined && saved.element.hasPointerCapture(saved.pointerId))
    saved.element.releasePointerCapture(saved.pointerId);
  return saved;
}
function resumeScrub(wasPlaying) {
  if (!wasPlaying || !inPlayer || document.hidden) return;
  if (!scheduler || ['finished','stalled'].includes(simulation.snapshot().motion)) return;
  scheduler.play();presentedSeconds = simulation.snapshot().simulationSeconds;
  playing = true;
  $('play').innerHTML = 'Ⅱ <span>Pause</span>';
  $('play').setAttribute('aria-label','Pause route preview');
  frame = requestAnimationFrame(tick);
}
function finishScrub() {
  if (!currentScrub()) {cancelScrub(false);return;}
  terrainHandle?.checkpoint();
  const saved = releaseScrub();
  distance = saved.target;
  selectedChapterId = undefined;
  if (simulation?.status === 'available') simulation.seek(distance);
  notice = 'Paused at selected position';
  resumeScrub(saved.wasPlaying);
  updatePosition();renderCockpit();
}
function cancelScrub(restorePlayback = true) {
  if (!scrub) return;
  terrainHandle?.checkpoint();
  cancelledPointerId = scrub.pointerId;
  const valid = currentScrub(), saved = releaseScrub();
  if (!valid) return;
  distance = saved.distance;notice = saved.notice;
  if (restorePlayback) resumeScrub(saved.wasPlaying);
  updatePosition();renderCockpit();
}
const profileTarget = e => {
  const box = e.currentTarget.getBoundingClientRect();
  return (e.clientX-box.left)/box.width*scrubLimit();
};
const profileElement = $('player-profile');
profileElement.addEventListener('pointerdown',e=>{
  if (e.button !== 0 || !e.isPrimary || !beginScrub(e.currentTarget,e.pointerId)) return;
  e.preventDefault();e.currentTarget.focus({preventScroll:true});
  e.currentTarget.setPointerCapture(e.pointerId);
  previewScrub(profileTarget(e));
});
profileElement.addEventListener('pointermove',e=>{
  if (scrub?.element === e.currentTarget && scrub.pointerId === e.pointerId) previewScrub(profileTarget(e));
});
profileElement.addEventListener('pointerup',e=>{
  if (scrub?.element !== e.currentTarget || scrub.pointerId !== e.pointerId) return;
  previewScrub(profileTarget(e));finishScrub();
});
for (const type of ['pointercancel','lostpointercapture']) profileElement.addEventListener(type,e=>{
  if (scrub?.element === e.currentTarget && scrub.pointerId === e.pointerId) cancelScrub();
});
$('seek').addEventListener('input',e=>{
  if (scrub && scrub.element !== e.currentTarget) return;
  const target = Number(e.target.value)/1000*scrubLimit();
  if (!scrub) beginScrub(e.currentTarget);
  previewScrub(target);
});
$('seek').addEventListener('pointerdown',e=>{
  if (e.button === 0 && e.isPrimary) beginScrub(e.currentTarget);
});
$('seek').addEventListener('pointerup',()=>{if (scrub?.element === $('seek')) finishScrub();});
$('seek').addEventListener('pointercancel',()=>{if (scrub?.element === $('seek')) cancelScrub();});
$('seek').addEventListener('change',()=>{if (scrub?.element === $('seek')) finishScrub();});
for (const element of [profileElement,$('seek')])
  element.addEventListener('blur',()=>{if (scrub?.element === element) cancelScrub(false);});
const scrubKeys = /^(Arrow(Left|Right|Up|Down)|Page(Up|Down)|Home|End)$/;
function scrubKeydown(e) {
  if (scrubKeys.test(e.key) && (scrub?.pointerId !== undefined ||
      scrub && scrub.element !== e.currentTarget || !scrub && e.repeat)) {
    e.preventDefault();return; // A held key cannot begin again on a replacement route.
  }
  if (!analysis) return;
  const targets = {ArrowLeft:distance-250,ArrowDown:distance-250,ArrowRight:distance+250,ArrowUp:distance+250,
    PageDown:distance-1000,PageUp:distance+1000,Home:0,End:analysis.distanceM};
  if (!(e.key in targets)) return;
  e.preventDefault();if (!scrub) beginScrub(e.currentTarget);previewScrub(targets[e.key]);
}
for (const element of [profileElement,$('seek')]) {
  element.addEventListener('keydown',scrubKeydown);
  element.addEventListener('keyup',e=>{
    if (scrubKeys.test(e.key) &&
        scrub?.element === e.currentTarget && scrub.pointerId === undefined) finishScrub();
  });
}
$('profile-close').addEventListener('click',()=>{
  cancelScrub(false);
  $('profile-panel').hidden = true;$('profile-toggle').setAttribute('aria-expanded','false');$('profile-toggle').focus();
});
let profileDetailsOpener = $('profile-details-toggle');
$('profile-details-toggle').addEventListener('click',()=>{
  const details = $('profile-details');
  details.hidden = !details.hidden;
  $('profile-details-toggle').setAttribute('aria-expanded',String(!details.hidden));
  if (!details.hidden) {
    profileDetailsOpener = $('profile-details-toggle');
    $('profile-details-close').focus();
  }
});
$('profile-details-close').addEventListener('click',()=>{
  $('profile-details').hidden = true;$('profile-details-toggle').setAttribute('aria-expanded','false');
  (profileDetailsOpener.hidden ? $('profile-details-toggle') : profileDetailsOpener).focus();
});
for (const button of document.querySelectorAll('[data-frame]'))
  button.addEventListener('click',()=>{pause();frameRoute(button.dataset.frame);});
for (const [button,panel] of [
  ['profile-toggle','profile-panel'],
  ['tools-toggle','tools-panel'],
]) $(button).addEventListener('click',()=>{
  cancelScrub(false);
  $(panel).hidden = !$(panel).hidden;
  $(button).setAttribute('aria-expanded',String(!$(panel).hidden));
  layoutSheets();
  if (!$(panel).hidden) $(panel === 'profile-panel' ? 'player-profile' : 'tools-close').focus();
});
$('tools-close').addEventListener('click',()=>{
  $('tools-panel').hidden = true;$('tools-toggle').setAttribute('aria-expanded','false');$('tools-toggle').focus();
});
// Non-modal sheets must not obscure keyboard focus when the reader leaves
// them. Preserve that new focus; only explicit Close returns it to the opener.
$('player').addEventListener('focusin',event=>{
  for (const [panel,toggle] of [['tools-panel','tools-toggle'],['profile-details','profile-details-toggle']]) {
    if (!$(panel).hidden && !$(panel).contains(event.target) && event.target !== $(toggle)) {
      $(panel).hidden = true;$(toggle).setAttribute('aria-expanded','false');
    }
  }
});
$('offline').checked = params.get('terrain') === 'off';
$('offline').addEventListener('change',()=>{pause();void terrain();});
$('restart').addEventListener('click',()=>{
  pause();
  distance = simulation?.status === 'available' ? simulation.seek(0).distanceM : 0;
  notice = 'Restarted · paused';updatePosition(true);renderCockpit();
});
$('playback-rate').addEventListener('change',()=>{
  terrainHandle?.checkpoint();
  // Cancel an active scrub without resuming it. Otherwise retain the owner's
  // phase and single pending RAF; a rate change is not a Play/Pause command.
  cancelScrub(false);
  const state=scheduler?.setRate(Number($('playback-rate').value));
  if (state) {distance=state.current.distanceM;presentedSeconds=state.current.simulationSeconds;}
  notice = 'Playback rate changed. Riding speed is unchanged.';
  updatePosition();renderCockpit();
});
for (const id of ['rider-mass','rider-ftp'])
  $(id).addEventListener('input',()=>{
    if (id === 'rider-mass') Object.assign(weight,{mass:$(id).value,enteredUnit:weight.unit});
    pause();notice = 'Rider changed · paused';
    text('storage-notice','Unsaved rider changes.');
    buildModel();updatePosition(true);
  });
for (const choice of unitChoices) choice.addEventListener('change',()=>{
  if (!choice.checked) return;
  if (weight.mass && draftRider().issues?.some(issue=>issue.field === 'mass')) {
    showWeight(weight);
    text('storage-notice','Correct or clear the weight before switching units.');
    return;
  }
  showWeight({...weight,unit:choice.value});
  text('storage-notice','Unsaved rider changes.');
});
$('rider-save').addEventListener('click',()=>{
  pause();
  const rider = draftRider();
  if (rider.status !== 'available') {
    showRiderErrors(rider);
    text('storage-notice','Invalid rider settings. Not saved.');
    return;
  }
  savedSettings = {...savedSettings,...weight,ftp:$('rider-ftp').value.trim()};
  const result = preferences.save(savedSettings);
  text('storage-notice',result.notice);
  buildModel();updatePosition(true);
});
$('rider-reset').addEventListener('click',()=>{
  pause();
  savedSettings = {...savedSettings,mass:'75',enteredUnit:'kg',unit:'kg',ftp:'220'};
  showWeight(savedSettings);$('rider-ftp').value = savedSettings.ftp;
  text('storage-notice',preferences.save(savedSettings).notice);
  notice = 'Default rider · paused';buildModel();updatePosition(true);
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();});
reduced.addEventListener('change',()=>pause());
document.addEventListener('keydown',e=>{
  if (e.key !== 'Escape' || !inPlayer) return;
  if (scrub) {e.preventDefault();cancelScrub();return;}
  if (!$('profile-details').hidden && !$('profile-panel').hidden) {
    e.preventDefault();$('profile-details-close').click();return;
  }
  for (const [panel,toggle] of [['tools-panel','tools-toggle'],['profile-panel','profile-toggle']]) {
    if (!$(panel).hidden) {
      $(panel).hidden = true;$(toggle).setAttribute('aria-expanded','false');$(toggle).focus();return;
    }
  }
  back();
});
$('routes-nav').addEventListener('click',()=>$('fly')?.focus());

try {
  if (pointerURL.origin !== location.origin ||
      !/^route-pack(?:\.[a-f0-9]{24})?\.json$/.test(pointerURL.pathname.split('/').pop()))
    throw Error('Invalid public pointer URL');
  const pointer = JSON.parse(new TextDecoder().decode(await readAsset('assets/'+pointerURL.pathname.split('/').pop())));
  validatePackPointer(pointer);
  const bytes = await readAsset(pointer.path);
  await verifyAsset(pointer,bytes);
  pack = JSON.parse(new TextDecoder().decode(bytes));
  await validateRoutePack(pack,{metadataOnly:true});
  for (const g of groups) for (const id of g.routes) $('player-route').add(new Option(`${names[id]} · ${variant(id)}`,id));
  inventory = await createRouteOverviewLoader({pack,readAsset});
  const explicit = params.get('route');
  if (explicit && !publicRoute(explicit))
    text('storage-notice','That route link is unavailable. Showing your last valid ride.');
  browsingState = {active:routePin(publicRoute(explicit) ? explicit : savedSettings.route)};
  $('player-route').value = browsingState.active.routeId;
  text('load-status','');
  browse();
} catch {
  $('load-status').textContent = 'Cleared routes unavailable. Reload to try again.';
}
