import { loadRouteAnalysis } from '../../js/route-analysis-loader.mjs';
import { positionAt } from '../../js/route-analysis.mjs';
import { verifyAsset } from '../../js/route-catalog.mjs';
import { validatePackPointer, validateRoutePack } from '../../js/route-pack-contract.mjs';
import { createRideSimulation, createSimulationScheduler, rideRiderFromInput, exampleDrivetrain } from '../../js/ride-simulation.mjs';
import { rideInsights, sectionName, routeProgress } from '../../js/ride-insights.mjs';
import { routeSection, createRideCamera, rideViews, flyoverLimits } from '../../js/route-flyover.mjs';
import { createRideComparison } from '../../js/ride-comparison.mjs';
import { installRideRelive } from '../../js/ride-relive.mjs';

const $ = id => document.getElementById(id);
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
// Keep the shared readouts above Play; only adjustment controls live in Options.
$('journey-scroll').append(document.querySelector('.telemetry'));
$('experiment-panel').append($('ride-mode').closest('label'),$('cockpit'));
const trialClock = document.createElement('p');
trialClock.append($('ride-elapsed'),document.createTextNode(' · '),$('ride-remaining'));
$('experiment-panel').append(trialClock);
const credit = document.querySelector('.player-credit');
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
let generation = 0, routeController, terrainController, terrainHandle, terrainDeadline, frame, projection;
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
let comparison, comparisonSample, comparisonHistory, presentedSeconds, comparisonNotice = '';
let selectedChapterId, highlightedChapterId, insights, lastHUD = -Infinity;
let mode = 'explore';
let privateView = false;
const profileHelp = $('profile-help').textContent;
let terrainReady = false, terrainFailure;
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
    privateView ? 'Private route · 2D only' : 'Camera requires online terrain');
}
for (const [id,delta] of [['zoom-nearer',.5],['zoom-farther',-.5]])
  $(id).addEventListener('click',()=>terrainHandle?.setZoom(rideCamera.zoom+delta));
for (const [view] of rideViews)
  $(`view-${view}`).addEventListener('click',()=>{
    if (!terrainReady) return;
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
const cache = new Map();
const withdrawn = new Set();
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
function profile(svg, height) {
  const points = analysis.points;
  const low = Math.min(...points.map(p => p.elevationM));
  const high = Math.max(...points.map(p => p.elevationM));
  const step = Math.max(1,Math.floor(points.length/600));
  const coords = points.filter((p,i) => i%step === 0 || i === points.length-1)
    .map(p => `${(p.distanceM/analysis.distanceM*640).toFixed(2)},${(height-5-(p.elevationM-low)/(high-low || 1)*(height-12)).toFixed(2)}`);
  const line = 'M'+coords.join(' L');
  svg.replaceChildren(
    node('path',{d:line+` L640,${height} L0,${height} Z`,class:'profile-fill'}),
    node('path',{d:line,class:'profile-line'}),
  );
  if (svg.id === 'player-profile') {
    const clip = node('clipPath',{id:'profile-completed-clip'});
    clip.append(node('rect',{id:'profile-completed',x:0,y:0,width:0,height}));
    const defs = node('defs',{});defs.append(clip);svg.prepend(defs);
    svg.append(node('path',{d:line+` L640,${height} L0,${height} Z`,class:'profile-completed','clip-path':'url(#profile-completed-clip)'}));
    svg.prepend(node('rect',{id:'profile-range',class:'profile-range',x:0,y:0,width:0,height}));
    svg.append(node('line',{id:'profile-cursor',x1:0,x2:0,y1:0,y2:height,stroke:'#f2efe5','stroke-width':2}));
    svg.append(node('ellipse',{id:'profile-dot',cx:0,cy:height-5,rx:4,ry:7,fill:'#fff'}));
    svg.dataset.low = low;svg.dataset.high = high;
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
    const ghost = node('g',{id:'outline-ghost','aria-label':'Diamond baseline rider',visibility:'hidden'});
    ghost.append(node('path',{d:'M0,-20 L20,0 L0,20 L-20,0 Z',class:'ghost-diamond'}));
    svg.append(ghost);
    const [x,y] = projection(positionAt(analysis,distance));
    svg.append(node('circle',{id:'outline-rider',cx:x,cy:y,r:8,fill:'#dfb767',stroke:'white','stroke-width':4}));
  }
  $('peak-label').textContent = `${format(peak.elevationM)} m`;
}
function snapshot() {
  return {...(scrubSnapshot || (simulation?.status === 'available' ? simulation.snapshot() : {})),
    identity:analysis.identity,position:positionAt(analysis,distance),distanceM:distance,
    phase:playing?'playing':'paused',cameraMode:camera,selectedChapterId:highlightedChapterId,
    baseline:!scrub && comparisonSample?.status === 'available' ?
      {distanceM:comparisonSample.ghost.distanceM,position:positionAt(analysis,comparisonSample.ghost.distanceM)} : null};
}
const text = (id, value) => {if ($(id).textContent !== value) $(id).textContent = value;};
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
    return {kind:'rider-input',summary:'Ride estimates unavailable: invalid rider input. Correct the highlighted values in Setup.',
      advice:'Correct inputs to restore estimates; geometry is unchanged.',details};
  if (issues.some(issue=>['unsupported-analysis','invalid-analysis'].includes(issue.code)))
    return {kind:'route-data',summary:'Ride estimates unavailable: the route geometry or elevation data is not supported.',
      advice:'Choose another route. Changing rider values will not repair route data.',details};
  if (issues.some(issue=>issue.code === 'route-load'))
    return {kind:'route-load',summary:'Selected route unavailable. Choose another route or return to Routes.',
      advice:'Reload to try loading this route again.',details};
  return {kind:'unknown',summary:'Ride estimates unavailable: an unexpected model problem prevents playback. See Setup for technical details.',
    advice:'Try another route or reload. No riding estimates have been substituted.',details};
}
function renderSections() {
  $('section-list').replaceChildren();
  text('section-count',`(${analysis.chapters.length})`);
  for (const chapter of analysis.chapters) {
    const li = document.createElement('li'),button = document.createElement('button');
    const info = rideInsights(analysis,chapter.startM,chapter.id);
    button.dataset.chapterId = chapter.id;
    button.dataset.startM = chapter.startM;button.dataset.endM = chapter.endM;
    button.textContent = `${sectionName(analysis,chapter)} · ${km(chapter.startM)}–${km(chapter.endM)}`;
    const detail = document.createElement('small');
    detail.textContent = info.selectedSummary.inputAnomaly ? 'Processed input anomaly · unverified grade' :
      `${km(chapter.distanceM)} · +${format(chapter.ascentM)} m gain · ${grade(chapter.gradePercent)} processed average`;
    button.append(detail);
    button.addEventListener('click',()=>selectSection(chapter.id));
    li.append(button);$('section-list').append(li);
  }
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
  for (const button of $('section-list').querySelectorAll('button'))
    pressed(button,button.dataset.chapterId === chapter.id);
}
function renderInsights() {
  if (mode === 'relive') return;
  insights = rideInsights(analysis,distance,selectedChapterId);
  $('road-card').dataset.status = insights.status;
  for (const button of document.querySelectorAll('[data-frame]')) button.disabled = insights.status !== 'available';
  if (insights.status !== 'available') {
    text('road-current','Section unavailable');text('road-ahead','');
    text('section-detail','Selected route unavailable.');text('road-transition','');
    $('main-climb').disabled = true;$('retry-section').disabled = true;
    $('player-profile').setAttribute('aria-disabled','true');
    for (const key of ['revision','current','selected']) delete $('road-card').dataset[key];
    return;
  }
  const {current,next,selected:section,remaining,ahead,selectedRemaining,selectedSummary,finished,mainClimb} = insights;
  $('road-card').dataset.revision = analysis.identity.revisionId;
  $('road-card').dataset.current = current.id;
  $('road-card').dataset.selected = section.id;
  $('main-climb').disabled = !mainClimb;
  $('retry-section').disabled = false;
  $('player-profile').setAttribute('aria-disabled','false');
  text('road-current',finished ? 'Route complete · 0.0 km / +0 m left' :
    remaining.inputAnomaly ? `${sectionName(analysis,current)} · slope uncertain` :
    `${sectionName(analysis,current)} · ${km(remaining.distanceM)} / +${format(remaining.ascentM)} m left`);
  text('road-ahead',finished ? 'End of route · seek to explore again' :
    ahead.inputAnomaly ? 'Ahead: slope uncertain' :
    `Next ${km(ahead.distanceM)} · ${grade(ahead.minGradePercent)} to ${grade(ahead.maxGradePercent)}`);
  text('section-detail',`${sectionName(analysis,section)} selected · ${
    selectedRemaining.distanceM === 0 ? 'section complete; Play continues without resetting this trial.' :
    `${km(selectedRemaining.distanceM)} / +${format(selectedRemaining.ascentM)} m left.`} ${
    selectedSummary.inputAnomaly ? 'Processed input anomaly; not a verified road grade.' :
    `${grade(section.gradePercent)} processed average.`}`);
  text('road-transition',next ? `Next: ${sectionName(analysis,next)} in ${km(remaining.distanceM)} · ${
    rideInsights(analysis,next.startM,next.id).selectedSummary.inputAnomaly ? 'unverified input anomaly' :
    `${grade(next.gradePercent)} processed average, +${format(next.ascentM)} m over ${km(next.distanceM)}`}.` :
    finished ? 'No next section.' : 'Last section · no further section after the finish.');
  highlightSection(section);
}
function frameRoute(value) {
  if (!analysis) return;
  camera = value;$('camera').value = value;
  $('player-map').dataset.framing = value;
  manual = false;
  $('player-map').setAttribute('viewBox',mode === 'relive' ? '0 0 400 400' : '0 0 640 580');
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
function seekTo(target, chapterId) {
  if (mode === 'relive') {
    const second = relive.replay?.secondAtDistance(target);
    if (second === null) {
      pause();text('relive-message','Distance ambiguous at a gap. Use elapsed or sample controls; no distance inferred.');
    } else if (second !== undefined) seekRecorded(second);
    return;
  }
  if (!analysis) return;
  pause();distance = Math.max(0,Math.min(analysis.distanceM,target));
  if (simulation?.status === 'available') simulation.seek(distance);
  selectedChapterId = chapterId;
  notice = mode === 'experiment' ? 'New ride here · paused' : 'Steady arrival time · paused';
  clearComparison('Seek starts a new trial.');
  renderInsights();
  frameRoute(chapterId ? 'section' : 'follow');
  renderCockpit();
}
function selectSection(id) {
  const chapter = analysis?.chapters.find(c=>c.id === id);
  if (chapter) seekTo(chapter.startM,id);
}
// Read-only projection for the HUD; no new clock or persisted state.
export function currentRouteProgress() {
  return routeProgress(analysis,distance,{mode,estimate:simulation?.routeTime,
    trial:simulation?.status === 'available' ? simulation.snapshot() : null,
    recorded:mode === 'relive' ? relive.actual() : null});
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
  text('journey-time-label',mode === 'relive' ? 'Recorded time' : 'Ride time · est.');
  text('journey-time-in',mode === 'relive' ? 'source · h:mm' : 'time in · h:mm');
  text('journey-time-remaining',mode === 'relive' ? 'recorded left' : 'left');
  text('journey-basis',mode === 'relive' ? 'Recording · whole-route distance & ascent unavailable' :
    mode === 'experiment' ? 'Whole route · time unknown with live choices' :
    p.time.status !== 'available' ? 'Whole route · time estimate unavailable' :
    'Whole route · steady estimate');
  if (p.ascent.status === 'uncertain') text('journey-basis',$('journey-basis').textContent+' · ascent uncertain');
  const climb = mode !== 'relive' && insights?.status === 'available' && !insights.finished &&
    insights.current.kind === 'ascent' && analysis.climbs.some(c=>c.chapterId === insights.current.id);
  $('current-climb').hidden = !climb;
  if (climb) text('current-climb',insights.remaining.inputAnomaly ? 'Current climb · elevation uncertain ↗' :
    `Current climb · ${km(insights.remaining.distanceM)} · ${format(insights.remaining.ascentM)} m ascent remaining ↗`);
  $('journey-hud').dataset.mode = mode;
}
function renderCockpit() {
  renderJourney();
  $('player').classList.toggle('reliving',mode === 'relive');
  if (mode === 'relive') {
    delete $('ride-notice').dataset.state;
    delete $('cockpit').dataset.work; // No modeled work may leak into actual replay.
    const available = !!relive.clock;
    $('player-profile').setAttribute('aria-disabled',String(!available));
    for (const id of ['seek','restart','play']) $(id).disabled = !available;
    for (const button of document.querySelectorAll('[data-effort], #coast, #gear-easier, #gear-harder, #main-climb, #retry-section, [data-frame="section"]'))
      button.disabled = true;
    renderComparison();
    $('cockpit').setAttribute('aria-label','Recorded riding cockpit');
    if (available) relive.render();
    else {
      $('player-profile').setAttribute('aria-valuenow','0');
      $('player-profile').setAttribute('aria-valuetext','No recording selected');
      for (const id of ['ride-speed','ride-power','ride-grade','ride-gear','ride-cadence','ride-elapsed','progress'])
        text(id,'—');
      text('speed-provenance','km/h · recorded');
      text('ride-effort','No recording selected');
      text('road-current','Choose a timestamped recording');text('road-ahead','Private first-party 2D only');
      text('ride-notice','Paused · no actuals loaded');
      for (const key of ['motion','seconds','distance','sample','age','exact','origin','history']) delete $('cockpit').dataset[key];
      $('cockpit').dataset.status = 'unavailable';
    }
    return;
  }
  $('cockpit').setAttribute('aria-label','Modeled riding cockpit');
  for (const key of ['sample','age','exact']) delete $('cockpit').dataset[key];
  const available = simulation?.status === 'available';
  const unavailable = available ? null : modelUnavailable(simulation);
  $('ride-notice').dataset.state = unavailable?.kind || 'ready';
  const s = available ? scrubSnapshot || simulation.snapshot() : null;
  const progress = currentRouteProgress();
  const interactive = available && !scrub && mode === 'experiment' && s.motion !== 'finished';
  $('seek').disabled = !analysis;$('restart').disabled = !analysis;
  $('play').disabled = !available || (s.motion === 'finished' && s.trialOriginM === analysis.distanceM);
  for (const button of document.querySelectorAll('[data-effort], #coast, #gear-easier, #gear-harder'))
    button.disabled = !interactive;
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
  text('ride-elapsed', mode === 'explore' && progress.time.status === 'available' ?
    `${duration(progress.time.elapsedSeconds)} estimated from start` :
    mode === 'experiment' && s ? `${duration(s.simulationSeconds)} trial` : 'Estimates unavailable');
  text('ride-remaining', mode === 'explore' && progress.time.status === 'available' ?
    `${duration(progress.time.remainingSeconds)} estimated remaining` :
    scrub && mode === 'experiment' ? 'Preview · time & work unchanged until release' :
    mode === 'experiment' && s ? (s.remainingSeconds === null ? 'ETA unknown · live choices' :
    `${duration(s.remainingSeconds)} remaining · trial`) : analysis ? 'Profile & seek still available' :
    routeLoading ? 'Loading route…' : 'Route unavailable');
  text('model-provenance', s ? `${mode === 'experiment' ? 'Experiment' : 'Explore · Steady'} · ${
    s.provenance.telemetry === 'example-model' ? 'Example model' : 'Personal inputs · model'}` : 'Model unavailable');
  text('rider-errors', unavailable ? `${unavailable.summary}${unavailable.details ? ' Technical details: '+unavailable.details : ''}` : '');
  text('rider-assumptions', s ? `Rider ${s.assumptions.riderKg} kg · FTP ${s.assumptions.ftpW} W · bike + kit ${s.assumptions.bikeKitKg} kg. ${
    s.assumptions.defaultedInputs.length ? 'Example fields: '+s.assumptions.defaultedInputs.map(k=>({riderKg:'rider mass',ftpW:'FTP',bikeKitKg:'bike + kit'}[k])).join(', ')+'.' : 'All three inputs supplied.'}` : unavailable.advice);
  text('drivetrain-assumptions', `Example drivetrain: ${exampleDrivetrain.frontTeeth.join('/')} rings, ${
    exampleDrivetrain.rearTeeth.join('/')} cassette, ${exampleDrivetrain.circumferenceM} m wheel. Gears change cadence, not speed. Grade is processed from the route, not a live measurement.`);
  text('physics-assumptions', s ? `Assumed still air, CdA ${s.assumptions.dragAreaM2} m², rolling coefficient ${
    s.assumptions.rollingCoefficient}, drivetrain efficiency ${s.assumptions.drivetrainEfficiency*100}%. A ${
    s.assumptions.speedCapMps*3.6} km/h model cap is not a safe descent speed. Delivered power can be below your FTP target at the cap.` :
    'No riding estimates until the route and inputs are within the shared model’s supported range.');
  for (const button of document.querySelectorAll('[data-effort]'))
    pressed(button,!!s && s.effortFraction === Number(button.dataset.effort));
  pressed($('coast'),!!s?.coast);
  text('ride-notice', !available ? unavailable.summary : scrub ? (mode === 'experiment' ? 'Preview · release for new segment; Esc cancels' :
    'Preview · release for steady arrival; Esc cancels') :
    s.motion === 'finished' ? 'Finished · restart or seek' :
    s.motion === 'stalled' ? 'Coasting · stopped; choose effort' :
    notice || (playing ? 'Playing' : 'Paused'));
  renderComparison();
}
const signed = (n,decimals=0) => {
  const rounded = Number(n.toFixed(decimals));
  return `${rounded>0?'+':''}${rounded.toFixed(decimals)}`;
};
function clearComparison(reason) {
  if (comparison) {
    comparisonNotice = `Baseline cleared · ${reason}`;
    notice = comparisonNotice;
  }
  comparison = undefined;comparisonSample = undefined;comparisonHistory = undefined;
  $('outline-ghost')?.setAttribute('visibility','hidden');
  for (const key of ['distanceDelta','seconds','baselineDistance','commonM','arrivalDelta','workDelta'])
    delete $('comparison-hud').dataset[key];
}
function sampleComparison() {
  if (scrub) return; // A preview is not a new trial or a comparison sample.
  if (!comparison || simulation?.status !== 'available') {comparisonSample = undefined;return;}
  const s = simulation.snapshot();
  if (comparisonHistory !== s.historyLength) {
    const result = comparison.sync(simulation.exportTrial());
    if (result.status !== 'available') {clearComparison(result.reason);return;}
    comparisonHistory = s.historyLength;
  }
  comparisonSample = comparison.sample(s,{seconds:playing ? presentedSeconds : s.simulationSeconds,distanceM:distance});
  if (comparisonSample.status !== 'available') clearComparison(comparisonSample.reason);
  if (comparisonSample) {
    const sample = comparisonSample, hud = $('comparison-hud');
    hud.dataset.distanceDelta = sample.distanceDeltaM;
    hud.dataset.seconds = sample.seconds;
    hud.dataset.baselineDistance = sample.ghost.distanceM;
    hud.dataset.commonM = sample.commonM;
    hud.dataset.arrivalDelta = sample.arrivalDeltaSeconds ?? '';
    hud.dataset.workDelta = sample.pedalWorkDeltaKJ ?? '';
  }
}
function renderComparison() {
  const enabled = !scrub && simulation?.status === 'available' && mode === 'experiment';
  $('pin-baseline').disabled = !enabled || !!comparison;
  $('repin-baseline').disabled = !enabled || !comparison;
  $('remove-baseline').disabled = !!scrub || !comparison;
  $('comparison-hud').hidden = !!scrub || !comparisonSample;
  text('comparison-notice',comparisonNotice || 'Pin the applied strategy, then change effort. Nothing is saved.');
  if (!comparisonSample) {
    text('comparison-detail','No active baseline.');return;
  }
  const s = comparisonSample;
  text('comparison-gap',`◇ Baseline · live ${signed(s.distanceDeltaM)} m at equal ride time`);
  const detail = s.arrivalDeltaSeconds === null ? 'Common-distance arrival unavailable.' :
    `${signed(s.arrivalDeltaSeconds,1)} s arrival · ${signed(s.pedalWorkDeltaKJ,2)} kJ pedal work at ${(s.commonM/1000).toFixed(3)} km`;
  text('comparison-arrival',detail);
  text('comparison-detail',`Live minus baseline: ${detail}. Negative time = live arrived sooner. ${
    s.baselineFinishSeconds === null ? 'Baseline has no finish estimate within 24 ride hours (it may be stalled).' :
    'Baseline holds its position and work after finishing.'}`);
}
function pinBaseline() {
  if (simulation?.status !== 'available' || mode !== 'experiment') return;
  const next = createRideComparison({analysis,trial:simulation.exportTrial()});
  if (next.status !== 'available') {
    comparisonNotice = next.reason;renderComparison();return;
  }
  comparison = next;comparisonHistory = simulation.snapshot().historyLength;
  notice = '';
  comparisonNotice = 'Pinned current choices and history; holds the last effort/gear/coast. Future timed commands are excluded.';
  sampleComparison();updatePosition();renderCockpit();
}
$('pin-baseline').addEventListener('click',pinBaseline);
$('repin-baseline').addEventListener('click',pinBaseline);
$('remove-baseline').addEventListener('click',()=>{
  clearComparison('Removed by you.');updatePosition();renderCockpit();
});
function buildModel(originM = distance) {
  clearComparison('Rider or model changed; comparison needs the same identity.');
  scheduler = undefined;simulation = undefined;
  if (!analysis || mode === 'relive') {renderCockpit();return;}
  const rider = rideRiderFromInput({mass:$('rider-mass').value,enteredUnit:'kg',ftp:$('rider-ftp').value});
  if (rider.status !== 'available') simulation = rider;
  else {
    const bike = $('rider-bike').value.trim();
    // Keep an invalid numeric value invalid; never drop it into example defaults.
    const bikeKitKg = /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(bike) ? Number(bike) : NaN;
    try {
      simulation = createRideSimulation({analysis,mode,originM,rider:{
        ...rider.rider,...(bike === '' ? {} : {bikeKitKg}),
      }});
    } catch (error) {
      simulation = {status:'unavailable',issues:[{code:'unexpected-model',message:errorDetail(error)}]};
    }
  }
  if (simulation.status === 'available') {
    scheduler = createSimulationScheduler(simulation,{rate:Number($('playback-rate').value)});
    distance = simulation.snapshot().distanceM;
  }
  for (const [id,field] of [['rider-mass','mass'],['rider-ftp','ftp']]) {
    $(id).setAttribute('aria-invalid',String(rider.issues?.some(issue=>issue.field === field) || false));
    $(id).setAttribute('aria-describedby','rider-errors');
  }
  $('rider-bike').setAttribute('aria-invalid',String(simulation.issues?.some(issue=>riderIssueField(issue) === 'bike') || false));
  $('rider-bike').setAttribute('aria-describedby','rider-errors');
  renderCockpit();
}
function command(action) {
  cancelScrub(false);
  if (simulation?.status !== 'available' || mode !== 'experiment') return;
  const before = simulation.snapshot(), s = simulation.command(action);
  notice = action.type === 'gear' ?
    `${s.cadenceRpm > before.cadenceRpm ? 'Faster' : s.cadenceRpm < before.cadenceRpm ? 'Slower' : 'Same'} legs · ${Math.round(s.cadenceRpm)} rpm · same km/h` :
    s.coast ? 'Coasting · 0 W, 0 rpm' : `${Math.round(s.pedalPowerW)} W estimated · ${playing ? 'playing' : 'paused'}`;
  sampleComparison();renderCockpit();
}
function updatePosition(force = false) {
  if (mode === 'relive') {
    if (relive.clock) {distance = relive.actual().distanceM;renderCockpit();}
    return;
  }
  if (!analysis) return;
  sampleComparison();
  if (force) manual = false;
  returnRider.hidden = !manual && camera === 'follow';
  if (force || !playing || performance.now()-lastHUD >= 100) {
    renderInsights();renderCockpit();lastHUD = performance.now();
    $('player-profile').setAttribute('aria-valuenow',String(Math.round(distance/analysis.distanceM*1000)));
    const label = `${km(distance)} · ${sectionName(analysis,insights.current)}${scrub ?
      mode === 'experiment' ? ' · preview, release for new segment' : ' · preview, release for steady arrival' : ''}`;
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
  const ghost = $('outline-ghost');
  if (ghost) {
    ghost.setAttribute('visibility',comparisonSample && !scrub ? 'visible' : 'hidden');
    if (comparisonSample && mapScale > 0) {
      const xy = projection(positionAt(analysis,comparisonSample.ghost.distanceM));
      ghost.setAttribute('transform',`translate(${xy[0]} ${xy[1]}) scale(${1/mapScale})`);
      ghost.dataset.distance = comparisonSample.ghost.distanceM;
    }
  }
  const ratio = distance/analysis.distanceM;
  $('seek').value = Math.round(ratio*1000);
  $('profile-cursor')?.setAttribute('x1',ratio*640);
  $('profile-cursor')?.setAttribute('x2',ratio*640);
  $('profile-completed')?.setAttribute('width',ratio*640);
  $('profile-dot')?.setAttribute('cx',ratio*640);
  $('profile-dot')?.setAttribute('rx',3*640/Math.max(1,$('player-profile').clientWidth));
  const profileLow = Number($('player-profile').dataset.low), profileHigh = Number($('player-profile').dataset.high);
  $('profile-dot')?.setAttribute('cy',95-(p.rawElevationM-profileLow)/(profileHigh-profileLow || 1)*88);
  $('position').value = `${(distance/1000).toFixed(1)} km`;
  $('height').value = `${format(p.rawElevationM)} m`;
  $('progress').textContent = `${(distance/1000).toFixed(1)} km`;
  $('cockpit').dataset.distance = String(distance);
  const sectionPadding = camera === 'section' ? surfacePadding(16,24) : undefined;
  terrainHandle?.update(snapshot(),force,{sectionPadding});
}
function pause() {
  cancelScrub(false);
  relive.clock?.pause();
  scheduler?.pause();
  playing = false;cancelAnimationFrame(frame);
  $('play').innerHTML = '▶ <span>Play</span>';
  $('play').setAttribute('aria-label','Play route preview');
  if (mode !== 'relive' && simulation?.status === 'available') distance = simulation.snapshot().distanceM;
  // Flush the exact model boundary to every surface, without recentering a manual map.
  if (analysis) {updatePosition();renderCockpit();}
}
function tick(time) {
  if (!playing || !inPlayer) return;
  if (mode === 'relive') {
    const state = relive.clock.tick(time);
    updatePosition();
    if (state.phase !== 'playing') pause();
    else frame = requestAnimationFrame(tick);
    return;
  }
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
  terrainDeadline?.();
  if(resetFailure)terrainFailure=undefined;
  else if(terrainHandle?.disposed)terrainFailure??='Renderer lifetime ended.';
  terrainReady = false;
  cameraControls(false);
  $('camera').disabled = !analysis;
  manual = false;returnRider.hidden = camera === 'follow';
  $('player').classList.remove('online');
  terrainController?.abort();terrainController = undefined;
  terrainHandle?.dispose();terrainHandle = undefined;
  $('terrain').replaceChildren();$('terrain').style.visibility = 'hidden';
  for (const key of ['frame','pose','renderSequence','distance','requests','uniqueRequests','camera','input']) delete $('terrain').dataset[key];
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
  // Privacy boundary is checked before any provider import/mount. It remains
  // closed during parsing, unavailable files and modeled local alternatives.
  if (privateView) {
    stopTerrain();
    $('provider-credit').hidden = true;
    text('terrain-status','Private local · first-party 2D only');
    return;
  }
  if ($('offline').checked) {
    stopTerrain();
    $('terrain-status').textContent = '2D route preview · terrain off';
    return;
  }
  if (!analysis) return;
  if(terrainFailure) {
    text('terrain-status','Terrain unavailable · turn terrain off and on to explicitly enable again.');
    return;
  }
  const request=generation, selectedAnalysis=analysis;
  const controller = terrainController ?? new AbortController();
  terrainController = controller;
  const current=()=>!controller.signal.aborted && terrainController===controller &&
    generation===request && analysis===selectedAnalysis && inPlayer && !privateView && !$('offline').checked;
  const status = text => {if (current()) $('terrain-status').textContent = text;};
  // The current first-party surface is already usable while the SDK/source
  // initializes; fit its real marker before any asynchronous renderer work.
  frameFallback();
  status('Loading terrain · 2D route ready');
  $('provider-credit').hidden = false;
  // The reused SDK loader itself has no timeout. Bound this prototype request.
  const deadline = setTimeout(() => {
    finishDeadline();
    if(!current())return;
    status('Terrain unavailable · 2D route preview');
    terrainFailure='Renderer initialization timed out.';stopTerrain(false);
  },15000);
  const finishDeadline=()=>{
    clearTimeout(deadline);controller.signal.removeEventListener('abort',finishDeadline);
    if(terrainDeadline===finishDeadline)terrainDeadline=undefined;
  };
  terrainDeadline?.();terrainDeadline=finishDeadline;
  controller.signal.addEventListener('abort',finishDeadline,{once:true});
  try {
    const { mountRouteTerrain } = await import('../../js/route-terrain-view.mjs');
    if (!current()) {finishDeadline();return;}
    const binding={
      container:$('terrain'),analysis:selectedAnalysis,snapshot:snapshot(),signal:controller.signal,
      camera:rideCamera,presets:true,onCamera:()=>{if(current())cameraControls();},
      onSurface:({surface,snapshot:s})=>{
        if(!current() || s.identity.geometrySha256!==analysis.identity.geometrySha256 ||
            s.distanceM!==distance || Number($('outline-rider')?.dataset.distance)!==distance)return false;
        if(surface==='outline' && !frameFallback())return false;
        const changed=$('terrain').dataset.surface!==surface;
        $('terrain').dataset.surface=surface;
        if(surface==='outline')status('2D route preview · terrain ink recovering');
        else if(changed)status('Terrain route visible · detail verifying');
        return true;
      },
      onManual:()=>{
        if (!current()) return;
        manual = true;returnRider.hidden = false;cameraControls();
      },
      onStatus:(state,reason) => {
        if (!current()) return;
        if (state === 'ready' || state === 'available') {
          finishDeadline();terrainReady = true;$('player').classList.add('online');
          cameraControls(true);
          $('camera').disabled = false;
          status(state === 'available' ? reason : manual ? 'Manual terrain view' : 'Approximate terrain');
        }
        if (state === 'verifying') {
          status(reason);
        }
        if (state === 'unavailable') {
          terrainFailure=reason;
          finishDeadline();
          terrainReady = false;$('player').classList.remove('online');
          cameraControls(false);
          $('camera').disabled = !analysis;
          manual = false;returnRider.hidden = camera === 'follow';
          status(`Terrain unavailable · ${reason} · 2D route preview`);
        }
      },
    };
    if (terrainHandle) {
      // A fatal renderer/budget failure stays latched until explicit off/on or
      // exit/reentry. Switching routes is not permission for a fresh budget.
      if(!terrainHandle.bindRoute(binding)) {
        finishDeadline();
        terrainFailure='Renderer lifetime ended.';
        status('Terrain unavailable · turn terrain off and on to explicitly enable again.');
      }
      updatePosition(true);
      return;
    }
    const handle = await mountRouteTerrain(binding);
    if (!current()) {finishDeadline();handle?.dispose();}
    else {terrainHandle = handle;updatePosition(true);}
  } catch (error) {
    finishDeadline();
    if (!current()) return;
    status(`Terrain unavailable · 2D route preview. Details: ${errorDetail(error)}`);
    terrainFailure='Renderer initialization failed.';stopTerrain(false);
  }
}
async function choose(id) {
  cancelScrub(false);
  const request = ++generation;
  pause();
  if(inPlayer && !privateView && !$('offline').checked && terrainHandle) {
    terrainDeadline?.();
    terrainHandle.clearRoute();
    terrainReady=false;cameraControls(false);$('player').classList.remove('online');
    manual=false;returnRider.hidden=true;
  } else stopTerrain(false);
  rideCamera.reset();
  relive.library.cancelPending();relive.clear();
  if (privateView) {
    privateView = false;mode = 'explore';$('ride-mode').value = mode;
    configureRate(false);
  }
  $('player-route').querySelector('[data-private]')?.remove();
  credit.firstChild.textContent='Route: Ride with GPS · Route preview ';
  $('offline').disabled = false;
  $('profile-help').textContent = profileHelp;
  clearComparison('Route changed.');
  routeController?.abort();
  const controller = new AbortController();routeController = controller;
  analysis = null;projection = undefined;selected = id;distance = 0;
  routeLoading = true;
  $('camera').disabled = true;
  selectedChapterId = undefined;highlightedChapterId = undefined;insights = undefined;
  camera = 'follow';$('camera').value = camera;
  $('player-map').dataset.framing = camera;
  $('section-list').replaceChildren();text('section-count','');
  $('sections').open = false;
  for (const id of ['landing-map','player-map','player-profile','landing-profile']) $(id).replaceChildren();
  $('player-map').setAttribute('viewBox','0 0 640 580');
  renderInsights();
  simulation = undefined;scheduler = undefined;
  renderCockpit();
  text('progress','—');
  $('fly').disabled = true;$('play').disabled = true;
  $('load-status').textContent = 'Loading the cleared route…';
  if (inPlayer) $('terrain-status').textContent = 'Loading selected route…';
  try {
    const summary = pack.routes.find(r=>r.routeId===id);
    if (!summary || withdrawn.has(id)) throw Error('Unavailable preview route');
    const next = cache.get(id) || await loadRouteAnalysis({pack,routeId:id,revisionId:summary.revisionId,
      readAsset:path=>readAsset(path,controller.signal)});
    if (request !== generation || withdrawn.has(id)) return;
    if (next.status !== 'supported') throw Error('Route analysis unavailable');
    cache.set(id,next);
    selected = id;analysis = next;distance = 0;
    routeLoading = false;
    notice = '';buildModel(0);
    const groupIndex = groups.findIndex(g=>g.routes.includes(id)), group = groups[groupIndex];
    $('landing-route').value = groupIndex;
    $('player-route').value = id;
    $('route-title').textContent = params.get('layout') === 'long-name' ?
      `${names[id]} — long-name layout sample` : names[id];
    $('distance').textContent = (summary.listed.distanceM/1000).toFixed(1);
    $('ascent').textContent = format(summary.listed.gainM);
    $('variants').replaceChildren();
    if (group.routes.length === 1) {
      const label = document.createElement('span');label.className = 'only';label.textContent = 'Standard only';
      $('variants').append(label);
    } else for (const route of group.routes) {
      const button = document.createElement('button');
      button.textContent = variant(route);button.setAttribute('aria-pressed',String(route===id));
      button.addEventListener('click',async()=>{
        await choose(route);
        // Recreated variant buttons must not leave focus on the body.
        $('variants').querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
      });
      $('variants').append(button);
    }
    drawMap($('landing-map'));drawMap($('player-map'),true);
    profile($('landing-profile'),70);profile($('player-profile'),100);
    renderSections();$('camera').disabled = false;
    frameRoute('follow');
    $('load-status').textContent = '';
    $('fly').disabled = false;$('landing-route').disabled = false;
    if (inPlayer) void terrain();
  } catch (error) {
    if (request !== generation) return;
    stopTerrain(false);
    routeLoading = false;
    analysis = null;
    simulation = {status:'unavailable',issues:[{code:'route-load',message:errorDetail(error)}]};
    renderCockpit();
    $('load-status').textContent = 'Route unavailable. Reload to try this public preview again.';
    $('terrain-status').textContent = 'Selected route unavailable · return to Routes';
    // Never let an old route stand in for the failed requested selection.
    $('play').disabled = true;
    $('landing-map').replaceChildren();$('player-map').replaceChildren();
    $('player-profile').replaceChildren();$('landing-profile').replaceChildren();
    $('route-title').textContent = 'Route unavailable';
    $('distance').textContent = '—';$('ascent').textContent = '—';
  }
}
window.addEventListener('kotr-offline-withdrawn',event=>{
  for (const id of event.detail) {withdrawn.add(id);cache.delete(id);}
  if (withdrawn.has(selected)) {stopTerrain();void choose(selected);}
});
async function enter() {
  if (!analysis) return;
  inPlayer = true;$('landing').hidden = true;$('player').hidden = false;
  document.body.style.overflow = 'hidden';
  layoutSheets();
  $('back').focus({preventScroll:true});
  await terrain();
}
function back() {
  pause();stopTerrain();inPlayer = false;
  if (privateView) void choose(selected);
  else relive.library.cancelPending();
  $('player').hidden = true;$('landing').hidden = false;
  $('provider-credit').hidden = true;
  document.body.style.overflow = '';
  $('fly').focus({preventScroll:true});
}
$('fly').addEventListener('click',enter);
$('back').addEventListener('click',back);
$('landing-route').addEventListener('change',e=>choose(groups[Number(e.target.value)].routes[0]));
$('player-route').addEventListener('change',e=>choose(e.target.value));
$('play').addEventListener('click',()=>{
  cancelScrub(false);
  if (playing) {pause();return;}
  if (mode === 'relive') {
    if (!relive.clock) return;
    relive.clock.play();playing = true;
    $('play').innerHTML = 'Ⅱ <span>Pause</span>';
    $('play').setAttribute('aria-label','Pause recorded replay');
    frame = requestAnimationFrame(tick);return;
  }
  if (!scheduler) return;
  if (distance >= analysis.distanceM) {
    clearComparison('Restart starts a new trial.');
    distance = simulation.restart().distanceM;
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
  return mode === 'relive' ? relive.replay?.durationSeconds : analysis?.distanceM;
}
function beginScrub(element, pointerId) {
  if (scrub || !scrubLimit()) return false;
  const wasPlaying = playing;
  pause(); // Flush interpolation to the exact model boundary once.
  scrub = {generation,mode,simulation,clock:relive.clock,wasPlaying,element,pointerId,
    distance,notice,target:mode === 'relive' ? relive.actual().elapsedSeconds : distance};
  $('player').dataset.scrubbing = 'true';
  return true;
}
function currentScrub() {
  return scrub && scrub.generation === generation && scrub.mode === mode &&
    scrub.simulation === simulation && scrub.clock === relive.clock;
}
function previewScrub(target) {
  if (!currentScrub() || !Number.isFinite(target)) return;
  scrub.target = Math.max(0,Math.min(scrubLimit(),target));
  if (mode === 'relive') relive.preview(scrub.target);
  else {
    distance = scrub.target;
    scrubSnapshot = simulation?.status === 'available' ? simulation.preview(distance) : undefined;
  }
  updatePosition();
}
function releaseScrub() {
  const saved = scrub;
  scrub = scrubSnapshot = undefined;
  lastHUD = -Infinity;
  delete $('player').dataset.scrubbing;
  relive.preview(undefined);
  if (saved?.pointerId !== undefined && saved.element.hasPointerCapture(saved.pointerId))
    saved.element.releasePointerCapture(saved.pointerId);
  return saved;
}
function resumeScrub(wasPlaying) {
  if (!wasPlaying || !inPlayer || document.hidden) return;
  if (mode === 'relive') {
    if (!relive.clock || relive.actual().elapsedSeconds >= relive.replay.durationSeconds) return;
    relive.clock.play();
  } else {
    if (!scheduler || ['finished','stalled'].includes(simulation.snapshot().motion)) return;
    scheduler.play();presentedSeconds = simulation.snapshot().simulationSeconds;
  }
  playing = true;
  $('play').innerHTML = 'Ⅱ <span>Pause</span>';
  $('play').setAttribute('aria-label',mode === 'relive' ? 'Pause recorded replay' : 'Pause route preview');
  frame = requestAnimationFrame(tick);
}
function finishScrub() {
  if (!currentScrub()) {cancelScrub(false);return;}
  const saved = releaseScrub();
  if (mode === 'relive') relive.clock.seekRecordedSeconds(saved.target);
  else {
    distance = saved.target;
    selectedChapterId = undefined;
    if (simulation?.status === 'available') simulation.seek(distance);
    clearComparison('Seek starts a new segment/trial; time and work reset in Experiment.');
    notice = mode === 'experiment' ? 'New segment/trial · time & work reset' : 'Steady arrival at selected position';
  }
  resumeScrub(saved.wasPlaying);
  updatePosition();renderCockpit();
}
function cancelScrub(restorePlayback = true) {
  if (!scrub) return;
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
  if (mode === 'relive' && relive.clock) {
    const a=relive.actual(), times=relive.replay.times;
    const targets={Home:0,End:relive.replay.durationSeconds,
      ArrowLeft:times[Math.max(0,a.sampleIndex-1)],ArrowDown:times[Math.max(0,a.sampleIndex-1)],
      ArrowRight:times[Math.min(times.length-1,a.sampleIndex+1)],ArrowUp:times[Math.min(times.length-1,a.sampleIndex+1)],
      PageDown:a.elapsedSeconds-10,PageUp:a.elapsedSeconds+10};
    if (e.key in targets) {
      e.preventDefault();if (!scrub) beginScrub(e.currentTarget);previewScrub(targets[e.key]);
    }
    return;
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
$('main-climb').addEventListener('click',()=>selectSection(insights?.mainClimb?.id));
$('retry-section').addEventListener('click',()=>selectSection(insights?.selected?.id));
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
$('current-climb').addEventListener('click',()=>{
  profileDetailsOpener = $('current-climb');
  $('profile-panel').hidden = false;$('profile-toggle').setAttribute('aria-expanded','true');
  $('profile-details').hidden = false;$('profile-details-toggle').setAttribute('aria-expanded','true');
  // Inspect the actual current climb without seeking or resetting a trial.
  selectedChapterId = insights.current.id;renderInsights();
  $('section-detail').tabIndex = -1;$('section-detail').focus();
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
$('camera').addEventListener('change',e=>{pause();frameRoute(e.target.value);});
$('offline').checked = params.get('terrain') === 'off';
$('offline').addEventListener('change',()=>{pause();void terrain();});
$('restart').addEventListener('click',()=>{
  if (mode === 'relive') {seekRecorded(0);return;}
  pause();
  clearComparison('Restart starts a new trial.');
  distance = simulation?.status === 'available' ? simulation.restart().distanceM : 0;
  notice = 'Restarted · paused';updatePosition(true);renderCockpit();
});
$('playback-rate').addEventListener('change',()=>{
  // Cancel an active scrub without resuming it. Otherwise retain the owner's
  // phase and single pending RAF; a rate change is not a Play/Pause command.
  cancelScrub(false);
  if (mode === 'relive') {
    relive.clock?.setAnimationRate(Number($('playback-rate').value));renderCockpit();return;
  }
  const state=scheduler?.setRate(Number($('playback-rate').value));
  if (state) {distance=state.current.distanceM;presentedSeconds=state.current.simulationSeconds;}
  notice = 'Playback rate changed. Riding speed is unchanged.';
  updatePosition();renderCockpit();
});
$('ride-mode').addEventListener('change',e=>{
  cancelScrub(false);
  if (e.target.value === 'relive') {
    if (relive.record && relive.replay.status === 'available') {
      pause();mode='relive';configureRate(true);simulation=scheduler=undefined;
      relive.library.cancelPending();relive.clearComparison();relive.clock.setAnimationRate(1);
      text('relive-message','Recording retained unchanged · paused.');
      clearComparison('Recorded replay is not a strategy ghost.');relive.draw();renderCockpit();
    } else beginPrivate();
    relive.root.open=true;return;
  }
  if (privateView && (!relive.record || $('relive-alternative').disabled)) {
    $('ride-mode').value=mode;
    text('relive-message','Modeled alternative unavailable without continuous supported geometry; recording and gaps are unchanged.');
    return;
  }
  if (mode === 'relive') {
    configureRate(false);distance=0;
    drawMap($('player-map'),true);profile($('player-profile'),100);renderSections();
    $('profile-help').textContent=profileHelp;
  }
  relive.library.cancelPending();
  relive.clearComparison();
  if(privateView)text('relive-message','Modeled alternative · recording retained unchanged. Select Relive to return to source time.');
  pause();mode = e.target.value;notice = 'Mode changed · new model, paused.';
  buildModel();updatePosition(true);
});
for (const button of document.querySelectorAll('[data-effort]'))
  button.addEventListener('click',()=>command({type:'effort',value:Number(button.dataset.effort)}));
$('coast').addEventListener('click',()=>command({type:'coast'}));
// Sort only the shared example drivetrain's legal ratios. No speed/cadence solver here.
const gears = exampleDrivetrain.frontTeeth.flatMap(frontTeeth=>
  exampleDrivetrain.rearTeeth.map(rearTeeth=>({frontTeeth,rearTeeth})))
  .sort((a,b)=>a.frontTeeth/a.rearTeeth-b.frontTeeth/b.rearTeeth);
for (const [id,delta] of [['gear-easier',-1],['gear-harder',1]])
  $(id).addEventListener('click',()=>{
    const gear = simulation.snapshot().gear;
    const i = gears.findIndex(g=>g.frontTeeth === gear.frontTeeth && g.rearTeeth === gear.rearTeeth);
    const next = Math.max(0,Math.min(gears.length-1,i+delta));
    if (i === next) {notice = delta < 0 ? 'Already in the easiest example gear.' : 'Already in the hardest example gear.';renderCockpit();return;}
    command({type:'gear',value:gears[next]});
  });
for (const id of ['rider-mass','rider-ftp','rider-bike'])
  $(id).addEventListener('input',()=>{
    pause();notice = 'Inputs changed · new model here, paused. Not saved.';
    buildModel();updatePosition(true);
  });
$('rider-reset').addEventListener('click',()=>{
  pause();
  for (const id of ['rider-mass','rider-ftp','rider-bike']) $(id).value = '';
  notice = 'Example rider restored · new model here, paused.';buildModel();updatePosition(true);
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
const dialogText = {
  week:['My week','Preview only. Ride order is D0 Warm-up, D1 Vicentine Hills, D2 Asolo / Monte Grappa, D3 Brentha Valley. Dates are not assigned; no itinerary is saved here.'],
  essentials:['Essentials','KOTR 2027 · Bassano del Grappa · May 20–24, 2027. Logistics are not part of this prototype. Standard labels the source short variant (or warm-up); Long may be a different route, not merely an extension.'],
};
document.querySelectorAll('[data-dialog]').forEach(button=>button.addEventListener('click',()=>{
  const [title,copy] = dialogText[button.dataset.dialog];
  $('dialog-title').textContent = title;$('dialog-copy').textContent = copy;$('info-dialog').showModal();
}));
$('dialog-close')?.addEventListener('click',()=>$('info-dialog').close());
$('routes-nav').addEventListener('click',()=>$('landing-route').focus());

function configureRate(recorded) {
  $('playback-rate').replaceChildren(...(recorded?[.5,1,2,4]:[1,4,16,60]).map(n=>new Option(`${n}×`,n)));
  $('playback-rate').value=recorded?'1':'16';
  document.querySelector('.playback-rate').firstChild.textContent=recorded?'Replay':'Playback';
  $('profile-help').textContent=recorded ?
    'Drag to preview recorded elapsed; release resumes only if previously playing. Escape cancels. Arrow keys step exact samples; Page keys 10 s; Home / End. Gaps remain unknown.' : profileHelp;
}
function beginPrivate() {
  // Dispose the public provider BEFORE the importer may parse/derive anything.
  pause();stopTerrain();generation++;routeController?.abort();
  routeLoading=false;
  privateView=true;$('offline').checked=true;$('offline').disabled=true;
  cameraControls(false);
  credit.firstChild.textContent='Private local recording / course · first-party 2D ';
  $('provider-credit').hidden=true;text('terrain-status','Private local · first-party 2D only');
  relive.clear();clearComparison('Private recording selected.');
  mode='relive';$('ride-mode').value=mode;configureRate(true);
  simulation=scheduler=undefined;analysis=null;distance=0;
  projection=undefined;camera='follow';$('camera').value=camera;
  selectedChapterId=highlightedChapterId=insights=undefined;
  $('player-route').querySelector('[data-private]')?.remove();
  for (const id of ['player-map','player-profile','section-list']) $(id).replaceChildren();
  for (const id of ['position','height','section-detail','road-transition','model-provenance','ride-remaining'])
    text(id,'');
  renderCockpit();
}
function seekRecorded(seconds) {
  pause();
  if (!relive.clock || !Number.isFinite(seconds)) {
    text('relive-message','Recorded seek unavailable. Choose a valid timestamped recording.');return;
  }
  relive.clock.seekRecordedSeconds(seconds);updatePosition();
}
const relive = installRideRelive({
  beforeOpen:beginPrivate,pause,seek:seekRecorded,changed:()=>{},
  cancelled:()=>{beginPrivate();text('relive-message','Import cancelled; playback and derived view cleared.');},
  removed:id=>{
    if (relive.record?.id===id) {beginPrivate();text('relive-message','Local file removed; playback and derived view cleared.');}
  },
  publicPlan:()=>{
    const a=cache.get(selected);
    return a && !withdrawn.has(selected) ? {name:names[selected],analysis:a} : null;
  },
  open:async record=>{
    const request=generation;
    const replay=await relive.load(record);
    if(request!==generation)return;
    analysis=record.analysis;
    const option=new Option(`${record.name} · private ${record.decoded.kind}`,record.id);
    option.dataset.private='true';$('player-route').add(option);$('player-route').value=record.id;
    if(replay.status==='available') {
      relive.draw();renderCockpit();
    } else if(analysis.status==='supported') {
      mode='explore';$('ride-mode').value=mode;configureRate(false);
      drawMap($('player-map'),true);profile($('player-profile'),100);renderSections();
      buildModel(0);updatePosition();
      text('ride-notice','Geometry only · no complete actual timestamps. Modeled, not recorded.');
    } else {
      renderCockpit();
      text('relive-message',`${replay.reason} Continuous geometry analysis also unavailable; no model or gaps invented.`);
    }
  },
});
$('ride-mode').add(new Option('Relive · recorded source time','relive'));
// Replay is a sibling option, not nested under the Experiment disclosure.
$('experiment-panel').after($('relive-sheet'));
relive.root.addEventListener('toggle',()=>{
  if(relive.root.open && !privateView)beginPrivate();
});
$('relive-alternative').addEventListener('click',()=>{
  $('ride-mode').value='experiment';$('ride-mode').dispatchEvent(new Event('change'));
});
$('relive-public').addEventListener('click',()=>choose(selected));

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
  for (const [i,g] of groups.entries()) $('landing-route').add(new Option(g.label,String(i)));
  for (const g of groups) for (const id of g.routes) $('player-route').add(new Option(`${names[id]} · ${variant(id)}`,id));
  $('landing-route').disabled = false;
  await choose(params.get('route') === 'standard-only' ? 'rwgps-57874121' : 'rwgps-57873019');
} catch {
  $('load-status').textContent = 'Cleared routes unavailable. Reload to try again.';
}
