import { cameraPose, cameraTransition, createRideCamera, createTerrainBudget, createRoutePresentation, createVisibilityPitch, routeVisibilityPitch, followBearing, routeBounds, routeSection, frameEvidence, markerOpacityReady, riderTerrainCeiling, terrainDetailLimits, flyoverLimits as limits } from './route-flyover.mjs';
import { createTerrainPresentationState, transitionTerrainPresentation, terrainPresentationTiming } from './terrain-presentation-state.mjs';

const sourceCategory=id=>['satellite','sat-cover','rider-dem'].includes(id)?id:
  /^route(?:-\d+)?$/.test(id)?'route':/^selected-section(?:-\d+)?$/.test(id)?'selected-section':'unknown';
// One lazy map, no preloading/retries or independent playback clock.
// Only approved, already verified geometry may reach this adapter.
export async function mountRouteTerrain({container,analysis,snapshot,onStatus,onManual,onPresent,onSurface,signal,
  camera=createRideCamera(),presets=false,onCamera,onDiagnostic}) {
  // Diagnostics must never take ownership of renderer behavior. Only explicit
  // public evidence crosses this callback, never the rider/model snapshot.
  const emit=(type,data={})=>{
    try {onDiagnostic?.(type,{owner:'adapter',route:analysis.identity?.routeId,...data});} catch { /* Evidence only. */ }
  };
  emit('sdk-loading');
  await import('../assets/terrain.js');
  if (signal.aborted) return;
  await import('./config.js');
  const tools=window.kotrTerrainTools;
  if (!await tools.loadSDK() || signal.aborted) {
    if (!signal.aborted) {
      emit('failure',{reason:'Map library unavailable.',fatal:true});
      onStatus('unavailable','Map library unavailable.');
    }
    return;
  }
  const gl=window.mapboxgl;
  emit('sdk-ready',{sdkVersion:gl?.version});
  if (!gl?.supported() || !window.KOTR_CONFIG?.MAPBOX_TOKEN) {
    emit('failure',{reason:'WebGL or provider configuration unavailable.',fatal:true});
    onStatus('unavailable','WebGL or provider configuration unavailable.'); return;
  }
  window.kotrDisposeTerrain?.();
  // Keep the SDK's image-request concurrency; a global four-request throttle
  // unnecessarily queues native-detail refinement behind coarse coverage.
  // Let the SDK allocate native device pixels. No global DPR override or
  // arbitrary pixel ceiling: actual context/allocation failures stay explicit.
  let resizeObserver,lastRatio=devicePixelRatio;
  let map, rider, ghost, ready=false, stopped=false, manual=false, current=snapshot;
  let deferred;
  let refinements={}, lastPaint=-Infinity, lastProof=-Infinity, updating=false;
  let bearing, frame, proofTimer, sequence=0, renderSequence=0, proofSequence=0, proof, status, outageAt;
  let highlighted;
  let imageryReady;
  let selectedView, transition;
  let policy=createTerrainPresentationState(performance.now()), policyTimer, policyVersion=0;
  let drawnInk, exposed, ghostBox, markerObserver, receiptFrame, stagedCamera, cameraTask, verification=0;
  let lastCheckpoint, drawStamp;
  let surfaceChanges=0,tileErrors=0,lastErrorSave=-Infinity;
  const sourceProgress=new Map();
  const visibilityPitch=createVisibilityPitch();
  let visibilityState,visibilitySafety,lastVisibility=-Infinity,routeSpeed=0,velocityAt,velocityDistance;
  let bound=true, bindingGeneration=1, routeSource='route', sectionSource='selected-section';
  const endpoints=[];
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const orbit=()=>({center:map.getCenter().toArray(),zoom:map.getZoom(),pitch:map.getPitch(),bearing:map.getBearing()});
  const budget=createTerrainBudget();
  // Every preset uses the same native-detail sources from first entry.
  budget.enableNativeDetail();
  const zoomIntent=e=> {
    const input=e.originalEvent;
    return input && (input.type==='wheel' || input.type==='dblclick' ||
      input.type==='keydown' && ['+','=','-','_'].includes(input.key) ||
      input.type.startsWith('touch') && input.touches?.length>=2);
  };
  let nativeZoom=false, touching=false, pointing=false, wheelUntil=0;
  const inputCleanup=[];
  let pinch, restoreDrag=false, inputActive;
  function cancelPinch() {
    pinch=undefined;
    if (restoreDrag) {map.dragPan.enable();restoreDrag=false;}
  }
  function configureCameraInput(active) {
    if(inputActive===active)return;
    inputActive=active;
    cancelPinch();
    for (const handler of [map.scrollZoom,map.touchZoomRotate,map.doubleClickZoom,map.keyboard]) {
      if (active) handler.disable();else handler.enable({around:'center'});
    }
    touching=false;nativeZoom=false;wheelUntil=0;
  }
  function installCameraInput() {
    const surface=map.getCanvasContainer();
    const listen=(name,fn)=> {
      surface.addEventListener(name,fn,{capture:true,passive:false});
      inputCleanup.push(()=>surface.removeEventListener(name,fn,true));
    };
    const owned=e=>bound && presets && current.cameraMode==='follow' && !manual && !stopped && !e.defaultPrevented;
    const consume=e=>{e.preventDefault();e.stopImmediatePropagation();};
    const distance=value=>{
      camera.setZoom(value);onCamera?.(camera.zoom);
      container.dataset.input=JSON.stringify({view:camera.view,desiredZoom:camera.zoom,at:performance.now()});
      refresh();
    };
    listen('wheel',e=>{
      if (!owned(e)) return;
      consume(e);
      const pixels=e.deltaY*(e.deltaMode===1?40:e.deltaMode===2?container.clientHeight:1);
      distance(camera.zoom-Math.max(-240,Math.min(240,pixels))*.006);
    });
    listen('keydown',e=>{
      if (!owned(e) || e.target!==map.getCanvas() || e.ctrlKey || e.metaKey || e.altKey) return;
      if (['+','=','-','_'].includes(e.key)) {
        const step=1;
        consume(e);distance(camera.zoom+(['+','='].includes(e.key)?step:-step));
      } else if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) {
        consume(e);inspectCamera();
        const offset={ArrowLeft:[-100,0],ArrowRight:[100,0],ArrowUp:[0,-100],ArrowDown:[0,100]}[e.key];
        map.panBy(offset,{duration:0});
      }
    });
    const gap=e=>Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY);
    listen('touchstart',e=>{
      if (!owned(e) || e.touches.length<2) return;
      consume(e);touching=false;pointing=false;
      if (!pinch) {
        restoreDrag=map.dragPan.isEnabled();
        if (restoreDrag) map.dragPan.disable();
        pinch={gap:gap(e),zoom:camera.zoom};
      }
    });
    listen('touchmove',e=>{
      if (!owned(e) || !pinch || e.touches.length<2) return;
      consume(e);
      if (pinch.gap>0) distance(pinch.zoom+Math.log2(gap(e)/pinch.gap)*3);
    });
    for(const name of ['touchend','touchcancel']) listen(name,e=>{
      if (!pinch) return;
      consume(e);
      if (name==='touchcancel' || e.touches.length<2) {
        cancelPinch();touching=false;
        refresh();
      }
    });
  }
  let presentation=createRoutePresentation(analysis);
  function announce(name,message) {
    const key=name+message;
    if (status===key) return;
    status=key;
    emit('status',{state:name,proof,evidence:'retained-proof',requests:budget.requests,uniqueRequests:budget.unique});
    if(bound)onStatus?.(name,message);
  }
  function announceReady() {
    announce('ready',manual ? 'Manual exploration · Return to rider to follow.' :
      'Satellite terrain · orange route, white-ring rider. Compass: north; route direction shown below.');
  }
  function invalidate() {
    exposed=undefined;
    ghostBox=undefined;
    cancelAnimationFrame(receiptFrame);receiptFrame=undefined;
    beacon.style.visibility='hidden';
    ghostBeacon.style.visibility='hidden';
    if (proof?.current) {
      proof={...proof,current:false};
      container.dataset.frame=JSON.stringify(proof);
    }
  }
  const envelope=()=>({attempt:policy.attempt,binding:policy.binding,
    identity:policy.identity,request:policy.request});
  const policyEvidence=()=>({
    attempt:policy.attempt,binding:policy.binding,request:policy.request,draw:policy.draw,
    sequence,renderSequence,bindingGeneration,
    verification:policy.verification,exposureGeneration:policy.exposureGeneration,
    lifecycle:policy.lifecycle,marker:policy.marker,detail:policy.detail,
    outageMs:policy.outageMs,settledMs:policy.settledMs,
    hidden:policy.hidden,inspecting:policy.inspecting,working:policy.working,
  });
  const diagnosticProof=e=>({
    ...Object.fromEntries(['ok','framed','aligned','elevation','clear','road','imagery','depth','markerVisible']
      .filter(k=>typeof e[k]==='boolean').map(k=>[k,e[k]])),
    sequence,renderSequence,bindingGeneration,
  });
  function dispatch(event,diagnostic={}) {
    const previous=policy;
    const result=transitionTerrainPresentation(policy,event);
    policy=result.state;
    const observation={...policyEvidence(),previousLifecycle:previous.lifecycle,
      previousMarker:previous.marker,previousDetail:previous.detail,
      eventAttempt:event.attempt,eventBinding:event.binding,eventRequest:event.request,
      eventDraw:event.draw,eventVerification:event.verification,eventExposureGeneration:event.exposureGeneration,
      trigger:event.type,accepted:result.accepted,evidence:'unknown',...diagnostic};
    const kind=previous.lifecycle!==policy.lifecycle?'lifecycle':
      previous.marker!==policy.marker?'marker':previous.detail!==policy.detail?'quality':'policy';
    // Ticks/no-op work projections are not draw or verification observations.
    if(kind!=='policy' || ['enable','enter','retry','bind','request','draw','verify','presented'].includes(event.type))
      emit(kind,observation);
    if(previous.lifecycle!=='failed' && policy.lifecycle==='failed')
      emit('failure',{...observation,
        reason:diagnostic.reason??'Terrain did not recover · current 2D route remains available.',fatal:true,
        proof,evidence:'retained-proof',requests:budget.requests,uniqueRequests:budget.unique});
    for(const action of result.actions) {
      if(action.type==='select-surface')surface(action.surface==='terrain','lifecycle',observation);
      if(action.type==='release-renderer' && !stopped) {
        disposeRenderer();
        if(policy.lifecycle==='failed')announce('unavailable','Terrain did not recover · current 2D route remains available.');
      }
    }
    return result.accepted;
  }
  function clock() {
    dispatch({type:'tick',attempt:policy.attempt,clockGeneration:policy.clockGeneration,now:performance.now()});
  }
  function armPolicy() {
    clearTimeout(policyTimer);policyTimer=undefined;
    const version=++policyVersion;
    if(stopped)return;
    const timing=terrainPresentationTiming(policy);
    if(timing.updatingPosition)announce('verifying','Updating position');
    else if(policy.lifecycle==='active' && policy.outageMs===null && policy.detail==='verified')
      announceReady();
    if(timing.wakeAfterMs!==null)policyTimer=setTimeout(()=>{
      if(version!==policyVersion || stopped)return;
      clock();armPolicy();
    },timing.wakeAfterMs);
  }
  // document.timeline.currentTime is shared by callbacks in the same browser
  // animation frame. Merely advancing performance.now (e.g. a timer or an SDK
  // callback in the same batch) is NOT a composition opportunity.
  const frameStamp=()=>document.timeline?.currentTime;
  const markerBox=(element=beacon)=>{
    const b=element.getBoundingClientRect();
    return [b.left,b.top,b.width,b.height].join(',');
  };
  function checkpoint(stamp=frameStamp()) {
    if(stopped)return;
    clock();
    if(stopped)return;
    if(stamp!=null && stamp!==lastCheckpoint) {
      const candidate=policy.candidate;
      if(candidate && drawStamp!==stamp) {
        if(exposed?.candidate===candidate && exposed.box===markerBox() &&
            beacon.style.visibility==='visible' && !document.hidden &&
            markerOpacityReady(beacon) && drawnInk?.key===transformKey())
          dispatch({type:'presented',...candidate});
        else {
          request();
          if(ready && bound && !document.hidden)map.triggerRepaint();
        }
      }
      lastCheckpoint=stamp;
    }
    armPolicy();
  }
  function request() {
    invalidate();
    dispatch({type:'request',...envelope(),request:policy.request+1});
    armPolicy();
  }
  function work() {
    dispatch({type:'work',...envelope(),working:!!(!ready || !bound ||
      map.isSourceLoaded?.(routeSource)===false || transition || visibilityState?.moving)});
    dispatch({type:'inspection',...envelope(),inspecting:manual});
    armPolicy();
  }
  function transformKey() {
    return JSON.stringify([container.clientWidth,container.clientHeight,devicePixelRatio,
      map.transform.projMatrix,map.getCenter().toArray(),map.getZoom(),map.getPitch(),map.getBearing()]);
  }
  function verifyMarkers(retained=false) {
    const key=transformKey();
    if(retained && (!drawnInk || drawnInk.key!==key || drawnInk.binding!==bindingGeneration))return;
    // The pinned SDK queues _updateDOM during movement. Flush ONLY the SDK's
    // own computed marker transform, not a fabricated projection/colour/depth.
    // Queued SDK updates subsequently use the same latest _pos.
    rider?._updateDOM?.();ghost?._updateDOM?.();
    const measure=(position,element,pixels)=>frameEvidence(map,position,element,container,
      imageryReady,'follow',pixels);
    const evidence=measure(current.position,beacon,retained?drawnInk.rider:undefined);
    const ghostEvidence=current.baseline?.position ?
      measure(current.baseline.position,ghostBeacon,retained?drawnInk.ghost:undefined):null;
    if(!retained)drawnInk={key,binding:bindingGeneration,rider:evidence.strokePixels,
      ghost:ghostEvidence?.strokePixels??[]};
    // Imagery refinement is detail quality, not a rider outage. Intrinsic SDK
    // opacity remains mandatory; our imposed visibility never changes opacity
    // or layout, so a hidden marker can be measured and can recover.
    const truthful=e=>!!(e?.framed && e.aligned && e.elevation && e.clear && e.road);
    const verified=!manual && truthful(evidence);
    dispatch({type:'verify',...envelope(),draw:policy.draw,verification:++verification,
      exposureGeneration:policy.exposureGeneration,verified},
      {evidence:retained?'retained-draw':'current-draw',
        proof:{...diagnosticProof(evidence),current:verified}});
    beacon.style.visibility=policy.marker==='verified'?'visible':'hidden';
    ghostBeacon.style.visibility=!manual && truthful(ghostEvidence)?'visible':'hidden';
    exposed=policy.candidate ? {candidate:policy.candidate,box:markerBox()}:undefined;
    ghostBox=ghostBeacon.style.visibility==='visible'?markerBox(ghostBeacon):undefined;
    if(policy.candidate && receiptFrame===undefined) {
      const candidate=policy.candidate;
      receiptFrame=requestAnimationFrame(stamp=>{
        if(stopped || policy.candidate!==candidate)return;
        receiptFrame=undefined;checkpoint(stamp);
      });
    }
    armPolicy();
    return evidence;
  }
  // Only an owner with a synchronous, current-route visible SVG handoff may
  // cover this canvas. Quality warnings alone never swap presentation surfaces.
  function surface(terrain,reason,decision) {
    const name=terrain?'terrain':'outline';
    // The owner can set dataset.surface inside the handoff itself.
    const changed=container.dataset.surface!==name;
    if(changed)status=undefined;
    if(onSurface && onSurface({surface:name,snapshot:deferred?.snapshot??current,bindingGeneration,sequence})!==true) {
      fail('A current visible route fallback could not be established.');return;
    }
    container.style.visibility=terrain?'visible':'hidden';
    container.dataset.surface=name;
    if(changed) {
      const {proof:ignored,...cause}=decision??{};
      emit('surface',{...cause,evidence:'unknown',state:name,count:++surfaceChanges,reason,
        camera:manual?'manual':current.cameraMode,view:camera.view,zoom:camera.zoom,
        sequence,renderSequence,bindingGeneration});
    }
  }
  const beacon=document.createElement('div'); beacon.className='route-rider';
  beacon.style.visibility='hidden';
  beacon.setAttribute('aria-label','Selected rider position');
  const ghostBeacon=document.createElement('div');ghostBeacon.className='route-ghost';
  ghostBeacon.setAttribute('aria-label','Diamond baseline rider');
  ghostBeacon.style.visibility='hidden';
  ghostBeacon.innerHTML='<svg viewBox="-22 -22 44 44" aria-hidden="true"><path class="ghost-diamond" d="M0,-20 L20,0 L0,20 L-20,0 Z"/></svg>';
  for (const key of ['frame','pose','renderSequence','distance','requests','uniqueRequests','camera','input']) delete container.dataset[key];
  // Initializing already selects current2D; there is no transition to report.
  container.dataset.surface='outline';
  container.style.visibility='hidden';
  // SDK opacity timers / deferred DOM tasks can run after our render handler.
  // Mutation delivery precedes composition: reject changed intrinsic evidence
  // without sampling a discarded colour buffer or flashing a stale overlay.
  if(typeof MutationObserver!=='undefined') {
    markerObserver=new MutationObserver(()=>{
      if(stopped || !bound || !ready)return;
      const stale=exposed && (exposed.box!==markerBox() || !markerOpacityReady(beacon)) ||
        ghostBox!==undefined && (ghostBox!==markerBox(ghostBeacon) || !markerOpacityReady(ghostBeacon));
      if(stale) {
        clock();
        if(stopped)return;
        request();
        if(!document.hidden)map.triggerRepaint();
      }
    });
    for(const element of [beacon,ghostBeacon])
      markerObserver.observe(element,{attributes:true,attributeFilter:['style','class','hidden']});
  }
  dispatch({type:'enable',identity:analysis.identity,request:0});
  dispatch({type:'visibility',hidden:!!document.hidden});
  armPolicy();
  function dispose() {
    if(stopped)return;
    clock();
    if(stopped)return;
    dispatch({type:'exit'});
    disposeRenderer();
  }
  function disposeRenderer() {
    if (stopped) return;
    emit('dispose',{...policyEvidence(),proof,evidence:'retained-proof',requests:budget.requests,uniqueRequests:budget.unique});
    stopped=true; clearTimeout(proofTimer);
    clearTimeout(policyTimer);policyVersion++;
    cancelAnimationFrame(frame);cancelAnimationFrame(receiptFrame);
    if(cameraTask!==undefined)map?._cancelRenderFrame?.(cameraTask);
    drawnInk=stagedCamera=undefined;
    deferred=undefined;
    markerObserver?.disconnect();
    resizeObserver?.disconnect();
    window.removeEventListener?.('resize',safeResize);
    cancelPinch();
    for(const cleanup of inputCleanup) cleanup();
    document.removeEventListener('visibilitychange',visibility);
    document.removeEventListener('mouseup',releasePointer);
    signal.removeEventListener('abort',dispose);
    invalidate();
    container.style.visibility='hidden';
    try {map?.remove();}
    finally {
      if (window.kotrDisposeTerrain===dispose) delete window.kotrDisposeTerrain;
    }
  }
  window.kotrDisposeTerrain=dispose;
  signal.addEventListener('abort',dispose,{once:true});
  function fail(reason,error) {
    if (stopped) return;
    try {dispatch({type:'renderer-failed',...envelope()},
      {reason,state:container.dataset.surface,errorType:error?.name,errorCode:error?.code});}
    finally {announce('unavailable',reason);}
  }
  function waiting() {
    if (!bound) return;
    // Coverage is recoverable quality, not renderer availability. Never start
    // an outage deadline, hide the map, or take ownership of playback/input.
    outageAt ??= performance.now();
    if (performance.now()-outageAt>=400)
      announce('verifying','Terrain detail unverified · exploration remains available.');
  }
  function inspectCamera() {
    checkpoint();
    manual=true;transition=undefined;configureCameraInput(false);onManual();
    status=undefined;request();work();waiting();
  }
  function inspectFramedZoom() {
    // Overview/section zoom explores the fitted viewport, not the rider.
    // Like a deliberate pan, it may put the rider outside the frustum.
    // Follow zoom must keep its stricter rider-ink contract and ownership.
    if(!manual && ['overview','section'].includes(current.cameraMode))inspectCamera();
  }
  function knownClearance() {
    const position=map.getFreeCameraOptions().position, point=position.toLngLat();
    const heights=[map.queryTerrainElevation(point),riderTerrainCeiling(map,point,gl.version)?.height]
      .filter(Number.isFinite);
    return heights.length ? position.toAltitude()-Math.max(...heights) : null;
  }
  function visibility() {
    if(stopped)return;
    clock();
    if(stopped)return;
    dispatch({type:'visibility',hidden:!!document.hidden});
    invalidate();drawnInk=undefined;armPolicy();
    if (document.hidden) {
      cancelPinch();
      touching=false;pointing=false;
      cancelAnimationFrame(frame);frame=undefined;
      clearTimeout(proofTimer);proofTimer=undefined;
      cancelAnimationFrame(receiptFrame);receiptFrame=undefined;
      invalidate();
    } else if(!stopped && ready && bound) {
      // Re-arm only the unspent active budget, and request a fresh draw even
      // when the owner remains paused. Never reveal pre-hide proof.
      refresh();
      if(!stopped)map.triggerRepaint();
    }
  }
  document.addEventListener('visibilitychange',visibility);
  function releasePointer() {
    pointing=false;
    if (!stopped && ready) refresh();
  }
  document.addEventListener('mouseup',releasePointer);
  function resize() {
    if(stopped || !map)return;
    checkpoint();if(stopped)return;
    request();drawnInk=undefined;
    const ratio=devicePixelRatio;
    // v2.15 resize() early-returns for DPI-only changes. A synchronous CSS
    // width nudge makes the public resize path refresh all buffers, then
    // restores exact CSS sizing before composition. No private painter patch.
    if(lastRatio!==ratio) {
      const width=container.style.width;
      container.style.width=`${Math.max(1,container.clientWidth-1)}px`;
      try {map.resize();}
      finally {container.style.width=width;}
    }
    lastRatio=ratio;
    invalidate();
    map.resize();
    // A window resize and the ensuing ResizeObserver can report the same
    // dimensions. The SDK's second resize is then a no-op; invalidating after
    // it stranded paused proof at current:false with no subsequent draw.
    // Verify a fresh frame, without moving the camera or advancing the clock.
    if(ready && bound && !document.hidden)map.triggerRepaint();
  }
  function safeResize() {
    try {resize();} catch {fail('Terrain resize allocation failed.');}
  }
  try {
    window.addEventListener?.('resize',safeResize);
    map=new gl.Map({
      container,accessToken:window.KOTR_CONFIG.MAPBOX_TOKEN,
      style:{version:8,sources:{
        // Satellite's regional/native maximum comes from provider TileJSON.
        satellite:{type:'raster',url:'mapbox://mapbox.satellite',tileSize:256},
        'rider-dem':{type:'raster-dem',url:'mapbox://mapbox.mapbox-terrain-dem-v1',tileSize:512,maxzoom:14},
      },layers:[{id:'sky-background',type:'background',paint:{'background-color':'#bdcfdb'}},
        {id:'satellite',type:'raster',source:'satellite',paint:{'raster-fade-duration':0}},
        {id:'sky',type:'sky',paint:{'sky-type':'gradient','sky-gradient-center':[0,0],'sky-gradient-radius':90,
          'sky-gradient':['interpolate',['linear'],['sky-radial-progress'],0,'#a8c4d6',1,'#d7e2e8']}}]},
      ...cameraPose(analysis,current,{zoom:camera.zoom,...(presets?{view:camera.view}:{})}),
      // v2.15 snapshots map.maxZoom when constructing its drape proxy source.
      // Preserve native drape resolution for ALL views; restore the aerial input
      // bound after its first terrain draw. Later setMaxZoom alone cannot refine
      // an already-created proxy and makes close route ink blurred/discontinuous.
      minZoom:limits.minZoom,maxZoom:terrainDetailLimits.proxyMaxZoom,maxPitch:limits.maxPitch,
      scrollZoom:{around:'center'},touchZoomRotate:{around:'center'},
      // Documented SDK retention cap only; do not lower native detail or raise
      // request budgets to make cache measurements look better.
      maxTileCacheSize:limits.tileCache,fadeDuration:0,renderWorldCopies:false,
      antialias:false,refreshExpiredTiles:false,preserveDrawingBuffer:false,
      transformRequest(url,type) {
        // A bounded route-load gap has no tile work of its own. Let source
        // metadata initialization finish: substituting empty TileJSON while
        // rebinding before style.load would permanently corrupt the source.
        if(stopped || signal.aborted || !bound && type==='Tile')return {url:'data:application/json,{}'};
        if (!budget.consume(url,type)) {
          queueMicrotask(()=>fail('This view reached its bounded tile budget. Use 2D/profile, or explicitly enable again.'));
          return {url:'data:application/json,{}'};
        }
        return {url};
      },
    });
    emit('renderer-created');
    if(typeof ResizeObserver!=='undefined') {
      resizeObserver=new ResizeObserver(safeResize);
      resizeObserver.observe(container);
    }
    map.addControl(new gl.NavigationControl({showZoom:false,visualizePitch:true}),'top-right');
    installCameraInput();
    // Requests remain SDK-managed, visible-region only. No route-wide prefetch.
    map.on('error',e=>{
      if (stopped) return;
      const code=e.error?.status;
      tileErrors++;
      if(tileErrors<=4 || Number.isInteger(Math.log2(tileErrors)))
        emit('tile-error',{source:sourceCategory(e.sourceId),count:tileErrors,status:code??null,
          errorType:e.error?.name,errorCode:e.error?.code});
      if (code===401 || code===403) fail('Online terrain authentication failed.');
      else if (!e.sourceId && !e.tile) fail('Online terrain renderer failed.');
      else {
        // An observed request failure is useful even if no fatal teardown ever
        // follows (e.g. missing imagery). Persist at most once per five seconds,
        // independently of the renderer's unchanged recovery/proof policy.
        if(performance.now()-lastErrorSave>=5000) {
          lastErrorSave=performance.now();
          emit('failure',{reason:'Tile/source request error; renderer may recover.',fatal:false,
            ...policyEvidence(),proof,evidence:'retained-proof',source:sourceCategory(e.sourceId),count:tileErrors,status:code??null,
            errorType:e.error?.name,errorCode:e.error?.code,
            requests:budget.requests,uniqueRequests:budget.unique});
        }
        waiting();
      } // Ordinary tile/network failures can recover.
    });
    map.on('webglcontextlost',()=>fail('WebGL context lost.'));
    // SDK source events expose readiness, not proof of HTTP success. Ignore
    // URLs, resource timing and tile IDs; retain bounded aggregate samples.
    for(const event of ['sourcedataloading','sourcedata'])map.on(event,e=>{
      if(stopped)return;
      const source=sourceCategory(e.sourceId),old=sourceProgress.get(source)??{count:0};
      const count=old.count+1,loaded=e.isSourceLoaded;
      if(count===1 || Number.isInteger(Math.log2(count)) ||
        loaded!==old.loaded && performance.now()-(old.at??0)>=1000) {
        emit('source',{source,count,loaded});old.at=performance.now();
      }
      sourceProgress.set(source,{...old,count,loaded});
      if(bound && source==='route') {
        clock();
        if(!stopped)work();
      }
    });
    // Gestures need samples before the SDK calls them zooming/dragging.
    // A follow jumpTo/stop during recognition resets the native handler.
    // Hold only camera following, not the ride clock; actual pan/rotation
    // below explicitly transfers camera ownership, not the ride clock.
    map.on('mousedown',()=>{pointing=true;});
    // Manual/legacy retain SDK wheel recognition. Presets capture distance
    // intent before SDK handlers without taking ownership of the ride clock.
    map.on('wheel',()=>{wheelUntil=performance.now()+120;});
    map.on('touchstart',e=>{touching=e.originalEvent.touches.length>0;});
    map.on('touchend',e=>{touching=e.originalEvent.touches.length>0;});
    map.on('touchcancel',()=>{touching=false;});
    const inspect=e=>{
      if (stopped || !bound || !e.originalEvent || updating) return;
      // Two-finger translation is part of a pinch, not deliberate inspection.
      if (e.type==='dragstart' && e.originalEvent.touches?.length>1) return;
      inspectCamera();
    };
    for (const event of ['dragstart','rotatestart','pitchstart']) map.on(event,inspect);
    map.on('movestart',e=>{
      if (e.originalEvent?.type==='keydown' && e.originalEvent.key.startsWith('Arrow')) inspect(e);
    });
    map.on('zoomstart',e=>{
      if (!updating) {
        nativeZoom=!!zoomIntent(e);
        if(nativeZoom && !stopped && bound)inspectFramedZoom();
      }
    });
    map.on('zoom',e=>{
      if (stopped || !bound || updating || !nativeZoom && !zoomIntent(e)) return;
      inspectFramedZoom();
      const zoom=map.getZoom();
      // SDK terrain anchoring can round an endpoint by a fraction of a pixel.
      camera.setZoom(
        Math.abs(zoom-limits.maxZoom)<.001 ? limits.maxZoom :
        Math.abs(zoom-limits.minZoom)<.001 ? limits.minZoom : zoom);
      onCamera?.(camera.zoom);
    });
    map.on('zoomend',()=>{
      // Finish the SDK's animation before applying follow again. jumpTo during
      // that animation calls stop(), cancelling wheel/keyboard/pinch zoom.
      nativeZoom=false;
      if (!stopped && !updating) refresh();
    });
    map.on('move',()=>{
      if (!stopped) {checkpoint();if(!stopped){request();drawnInk=undefined;}}
    });
    map.on('moveend',()=>{
      if (manual && bound && !stopped) map.triggerRepaint();
    });
    // style.load means the renderer can be configured. Map's later `load`
    // also waits for visible tiles, which must not own an initialization timer.
    map.once('style.load',()=>{
      if (stopped) return;
      emit('style-ready');
      try {
        // As in the example adapter, retain a bounded coarse cover from the
        // SAME imagery source while oblique proxy regions refine. A loaded
        // detailed neighbour alone is not evidence for the entire viewport.
        const sat=map.getSource('satellite').serialize();
        map.addSource('sat-cover',{type:'raster',...(sat.tiles?.length ?
          {tiles:sat.tiles,...(sat.scheme?{scheme:sat.scheme}:{})} : {url:sat.url}),
          tileSize:sat.tileSize,maxzoom:10});
        map.addLayer({id:'sat-cover',type:'raster',source:'sat-cover',
          paint:{'raster-fade-duration':0}},'satellite');
        map.setTerrain({source:'rider-dem',exaggeration:1});
        map.once('render',()=>{
          if (!stopped) {
            updating=true;
            try {map.setMaxZoom(limits.maxZoom);} finally {updating=false;}
          }
        });
        imageryReady=tools.rasterCoverage(map);
        ready=true;
        if(bound)installRoute();
        map.on('render',()=>{
          if (stopped || !ready || !bound || document.hidden) return;
          try {
            checkpoint();
            if(stopped)return;
            const generation=bindingGeneration;
            if(lastRatio!==devicePixelRatio) {safeResize();if(!stopped)map.triggerRepaint();return;}
            const now=performance.now();
            // Finish bounded camera damping after Pause without advancing the
            // shared route distance/time. Otherwise a mid-switchback pause can
            // freeze a lagging heading with the road outside a phone frustum.
            if ((transition || !['overview','section'].includes(current.cameraMode) && (visibilityState?.moving || visibilityState?.pending ||
                visibilityState?.restricted && now-lastVisibility>=200)) && !manual && !frame)
              frame=requestAnimationFrame(()=>{if(generation!==bindingGeneration)return;frame=undefined;refresh();});
            container.dataset.renderSequence=String(++renderSequence);
            invalidate();
            // Read the draw before any subsequent camera update. Feedback is
            // fenced by this route binding and cannot publish old-route proof.
            // Native pixel coordinates belong only to the last-draw cache,
            // not the throttled proof repeatedly serialized into the DOM.
            if(policy.lifecycle==='initializing') {
              const base=frameEvidence(map,null,null,null,imageryReady,'manual');
              if(base.ok)dispatch({type:'renderer-ready',...envelope()});
            }
            if(stopped)return;
            drawStamp=frameStamp();
            dispatch({type:'draw',...envelope(),draw:renderSequence});
            work();
            const measured=policy.lifecycle==='active'?verifyMarkers():null;
            const {strokePixels,...evidence}=manual ?
              frameEvidence(map,null,null,null,imageryReady,'manual') :
              measured??frameEvidence(map,current.position,beacon,container,imageryReady);
            dispatch({type:'quality',...envelope(),detail:evidence.ok?'verified':'warning'},
              {evidence:'current-draw',proof:{...diagnosticProof(evidence),current:false}});
            if(!manual && !['overview','section'].includes(current.cameraMode)) {
              // An unfinished GeoJSON worker tile is not terrain occlusion.
              // Keep its proof false; lowering pitch cannot manufacture ink.
              if(evidence.elevation && map.isSourceLoaded?.(routeSource)!==false)
                visibilityPitch.observe(evidence.road && evidence.clear,now);
              visibilityState=visibilityPitch.state(visibilityState?.desired??map.getPitch());
              container.dataset.visibility=JSON.stringify({...visibilityState,safety:visibilitySafety});
              if((visibilityState.moving||visibilityState.pending) && !frame)
                frame=requestAnimationFrame(()=>{if(generation!==bindingGeneration)return;frame=undefined;refresh();});
            }
            if (now-lastProof<limits.frameMs) {
              proofTimer ??= setTimeout(()=>{
                proofTimer=undefined;
                if (!stopped && bound && generation===bindingGeneration && !document.hidden) map.triggerRepaint();
              },limits.frameMs-(now-lastProof));
              return;
            }
            clearTimeout(proofTimer);proofTimer=undefined;
            lastProof=now;
            proof={...evidence,
              current:false,at:now,sequence,renderSequence,proofSequence:++proofSequence,distanceM:current.distanceM,
              geometrySha256:analysis.identity.geometrySha256,bindingGeneration};
            if(transition)proof={...proof,ok:false,transition:true};
            if(!manual && visibilityState?.moving)proof={...proof,ok:false,visibilityRecovering:true};
            proof.view=presets?camera.view:current.cameraMode;
            proof.current=proof.ok;
            container.dataset.frame=JSON.stringify(proof);
            container.dataset.distance=String(current.distanceM);
            container.dataset.requests=String(budget.requests);
            container.dataset.uniqueRequests=String(budget.unique);
            if (!proof.ok) {
              waiting();
              proofTimer=setTimeout(()=>{
                proofTimer=undefined;
                if (!stopped && bound && generation===bindingGeneration && !document.hidden) map.triggerRepaint();
              },limits.frameMs);
              return;
            }
            outageAt=undefined;
            if(manual || policy.outageMs===null)announceReady();
          } catch { fail('Rendered terrain could not be verified.'); }
        });
      } catch { fail('Terrain setup unavailable.'); }
    });
  } catch (error) { fail('WebGL or terrain setup unavailable.',error); }
  function installRoute() {
    // Route-owned sources get a fresh identity. A worker response for removed
    // geometry cannot populate the new route, even in a rapid A-B-A sequence.
    // Imagery, DEM and coarse cover are never removed/recreated here.
    // Keep source geometry stable for this binding. Sliding a thinned detail
    // window via setData invalidated worker tiles exactly when a seek moved the
    // marker. Approved pack routes have 1,205–8,365 points: preserve ALL source
    // vertices, once, rather than a temporarily absent/replaced route stroke.
    map.addSource(routeSource,{type:'geojson',tolerance:0,data:{type:'Feature',
      properties:{},geometry:{type:'LineString',coordinates:analysis.points.map(p=>[p.lon,p.lat])}}});
    map.addLayer({id:'route',type:'line',source:routeSource,
      layout:{'line-cap':'round'},
      paint:{'line-color':'#ff932e','line-width':5}});
    map.addSource(sectionSource,{type:'geojson',tolerance:0,data:{type:'FeatureCollection',features:[]}});
    map.addLayer({id:'selected-section',type:'line',source:sectionSource,
      layout:{'line-cap':'round'},
      paint:{'line-color':'#ffe097','line-width':7,'line-opacity':0.9}});
    // Retain the SDK's current-frame terrain depth pass, not cached proof.
    map.addLayer({id:'terrain-depth-pass',type:'circle',source:routeSource,paint:{'circle-opacity':0}});
    ghost=new gl.Marker({element:ghostBeacon,anchor:'center'}).setLngLat(cameraPose(analysis,current).center).addTo(map);
    rider=new gl.Marker({element:beacon,anchor:'center'}).setLngLat(cameraPose(analysis,current).center).addTo(map);
    for (const [point,text,offset] of [[analysis.points[0],'S',[-12,-12]],[analysis.points.at(-1),'F',[12,12]]]) {
      const mark=document.createElement('span');mark.className='route-endpoint';mark.textContent=text;
      mark.title=text==='S' ? 'Source route start' : 'Source route finish';
      endpoints.push(new gl.Marker({element:mark,offset}).setLngLat([point.lon,point.lat]).addTo(map));
    }
    refresh(true);
    if(stopped)return;
    if(policy.lifecycle==='active')container.style.visibility='visible';
    announce('available',onSurface && container.dataset.surface==='outline' ?
      '2D route preview · terrain ink loading.' : 'Terrain detail loading · exploration available.');
  }
  function clearRoute() {
    if(stopped)return;
    checkpoint();if(stopped)return;
    emit('route-detach',{...policyEvidence(),proof,evidence:'retained-proof',requests:budget.requests,uniqueRequests:budget.unique});
    bound=false;bindingGeneration++;
    deferred=undefined;
    drawnInk=undefined;
    request();
    stagedCamera=undefined;
    manual=false;
    dispatch({type:'inspection',...envelope(),inspecting:false});
    dispatch({type:'work',...envelope(),working:true});
    visibilityPitch.reset();visibilityState=visibilitySafety=undefined;lastVisibility=-Infinity;routeSpeed=0;
    velocityAt=velocityDistance=undefined;
    cancelAnimationFrame(frame);frame=undefined;
    cancelAnimationFrame(receiptFrame);receiptFrame=undefined;
    clearTimeout(proofTimer);proofTimer=undefined;
    invalidate();proof=undefined;
    container.style.visibility='hidden';
    cancelPinch();touching=false;pointing=false;nativeZoom=false;wheelUntil=0;
    updating=true;
    try {
      map.stop();
      rider?.remove();ghost?.remove();rider=ghost=undefined;
      for(const marker of endpoints.splice(0))marker.remove();
      if(ready) {
        for(const id of ['terrain-depth-pass','selected-section','route'])if(map.getLayer(id))map.removeLayer(id);
        for(const id of [routeSource,sectionSource])if(map.getSource(id))map.removeSource(id);
      }
    } catch {fail('Terrain route detachment unavailable.');}
    finally {updating=false;}
    for(const key of ['frame','pose','renderSequence','distance','camera','input','section','transition','visibility'])delete container.dataset[key];
    // The SAME active-time watchdog bounds route-load gaps; they cannot reset
    // a prior outage or consume the budget while the document is hidden.
    armPolicy();
  }
  function bindRoute(next) {
    if(stopped)return false; // In particular, never reset an exhausted budget.
    clearRoute();
    if(stopped)return false;
    if(next.analysis?.status!=='supported' || !next.snapshot?.position ||
        next.container && next.container!==container || next.presets!==undefined && next.presets!==presets ||
        ['geometrySha256','revisionId','routeId'].some(key=>next.snapshot.identity?.[key]!==next.analysis.identity?.[key])) {
      fail('Verified route binding unavailable.');return false;
    }
    analysis=next.analysis;current=next.snapshot;
    camera=next.camera??createRideCamera();
    onStatus=next.onStatus;onManual=next.onManual;onPresent=next.onPresent;onCamera=next.onCamera;onSurface=next.onSurface;
    onDiagnostic=next.onDiagnostic;
    presentation=createRoutePresentation(analysis);
    manual=false;transition=undefined;bearing=undefined;selectedView=undefined;
    highlighted=undefined;refinements={};status=undefined;outageAt=undefined;
    lastPaint=lastProof=-Infinity;sequence=proofSequence=0;
    routeSource=`route-${bindingGeneration}`;sectionSource=`selected-section-${bindingGeneration}`;
    bound=true;
    dispatch({type:'bind',attempt:policy.attempt,binding:bindingGeneration,
      identity:analysis.identity,request:0});
    armPolicy();
    try {if(ready)installRoute();}
    catch {fail('Terrain route binding unavailable.');}
    return !stopped;
  }
  function refresh(force=false) {
    update(deferred?.snapshot??current,force);
  }
  function update(s,force=false,options=refinements) {
    if(stopped || !bound || !s.position ||
        ['geometrySha256','revisionId','routeId'].some(key=>s.identity?.[key]!==analysis.identity[key]))return;
    checkpoint();if(stopped)return;
    if([s.position,s.baseline?.position].some(p=>p?.identity &&
        ['geometrySha256','revisionId','routeId'].some(key=>p.identity[key]!==analysis.identity[key]))) {
      fail('Selected marker geometry identity does not match the route binding.');return;
    }
    refinements=options;
    force=force || deferred?.force || false;
    if (!ready || document.hidden) {
      // The owner pauses/flushes while hidden, before our visibility listener.
      // Retain its exact latest state, but no camera/source/render work. Keep
      // current as the last paint so relocation and camera-mode resets survive.
      deferred={snapshot:s,force};
      return;
    }
    const flush=!!deferred;
    deferred=undefined;
    cancelAnimationFrame(frame);frame=undefined;
    const now=performance.now();
    const reset=force || current.cameraMode!==s.cameraMode ||
      current.identity?.geometrySha256!==s.identity?.geometrySha256;
    if (reset) status=undefined;
    // Both existing owners publish on RAF and their other projections consume
    // that exact distance. Sparse owners must accept onPresent for their linked
    // profile too; never introduce a private lag behind an unaware consumer.
    paint(presentation.push(s,now,reset || flush || !onPresent),now,force,reset);
    const generation=bindingGeneration;
    function tick(now) {
      if(generation!==bindingGeneration || !bound)return;
      frame=undefined;
      if (stopped || document.hidden) return;
      paint(presentation.sample(now),now);
      if (presentation.pending(now)) frame=requestAnimationFrame(tick);
    }
    if (!stopped && presentation.pending(now)) frame=requestAnimationFrame(tick);
  }
  function paint(s,now,force=false,reset=false) {
    checkpoint();if(stopped)return;
    const elapsed=now-lastPaint;
    const relocated=Math.abs(s.distanceM-current.distanceM)>200 ||
      s.identity?.geometrySha256!==current.identity?.geometrySha256;
    // Measure between distinct owner positions, not camera-only recovery RAFs.
    // Otherwise an intervening pitch frame could inflate the lookahead speed.
    if(relocated||reset||s.phase!=='playing'||velocityAt===undefined) {
      routeSpeed=0;velocityAt=now;velocityDistance=s.distanceM;
    } else if(s.distanceM!==velocityDistance && now>velocityAt) {
      routeSpeed=Math.max(0,Math.min(1500,(s.distanceM-velocityDistance)*1000/(now-velocityAt)));
      velocityAt=now;velocityDistance=s.distanceM;
    }
    current=s;
    request();
    if(stopped)return;
    lastPaint=now;
    try {
      updating=true;
      const changed=selectedView!==undefined && selectedView!==camera.view;
      if(changed && !relocated && s.cameraMode==='follow' && !reduced?.matches) {
        transition={from:orbit(),at:now};
        map.stop();
      } else if(relocated || reset && !changed || reduced?.matches || s.cameraMode!=='follow') transition=undefined;
      selectedView=camera.view;
      if(presets && (!manual || force))configureCameraInput(s.cameraMode==='follow');
      const pose=cameraPose(analysis,s,{...refinements,zoom:camera.zoom,...(presets?{view:camera.view}:{})});
      rider.setLngLat([s.position.lon,s.position.lat]);
      if (s.baseline?.position) {
        ghost.setLngLat([s.baseline.position.lon,s.baseline.position.lat]);
        ghostBeacon.dataset.distance=String(s.baseline.distanceM);
      }
      if (highlighted!==s.selectedChapterId) {
        highlighted=s.selectedChapterId;
        map.getSource(sectionSource).setData(highlighted ? {type:'Feature',properties:{},
          geometry:{type:'LineString',coordinates:routeSection(analysis,highlighted)}} :
          {type:'FeatureCollection',features:[]});
        container.dataset.section=highlighted || '';
      }
      const applyCamera=()=>{
       if ((!manual || force) && ((now>=wheelUntil && !map.isZooming() && !touching && !pointing) || force)) {
        manual=false;
        if (reset || changed) bearing=undefined;
        if (s.cameraMode==='follow') pose.bearing=followBearing(pose.bearing,bearing,elapsed);
        bearing=pose.bearing;
        container.dataset.camera=JSON.stringify({view:camera.view,desiredZoom:camera.zoom,bearing:pose.bearing,pitch:pose.pitch});
        if (['overview','section'].includes(s.cameraMode) && (reset || sequence===0)) map.fitBounds(routeBounds(analysis,
          s.cameraMode==='section' ? s.selectedChapterId : undefined),{
          padding:s.cameraMode==='section' ? refinements.sectionPadding ?? 40 : 40,
          duration:0,bearing:0,pitch:0,maxZoom:limits.maxZoom});
        // Section padding keeps the start/end out from under the cockpit.
        // Explicit Return must not carry that asymmetric framing into Follow.
        else if (!['overview','section'].includes(s.cameraMode)) map.jumpTo({...pose,...(reset ? {padding:0} : {})});
        if(transition) {
          const fraction=(now-transition.at)/1400;
          if(fraction>=1)transition=undefined;
          else {
            const next=cameraTransition(transition.from,orbit(),fraction);
            map.jumpTo({...next,padding:0});
          }
        }
        if(!['overview','section'].includes(s.cameraMode)) {
          if(now-lastVisibility>=80||relocated||reset||changed||!visibilitySafety) {
            visibilitySafety=routeVisibilityPitch(map,analysis,s,map.getBearing(),pose.pitch,routeSpeed);
            lastVisibility=now;
          }
          visibilityState=visibilityPitch.step(map.getPitch(),visibilitySafety,now,
            relocated || reset && !changed);
          if(Math.abs(map.getPitch()-visibilityState.pitch)>.0001)
            map.jumpTo({pitch:visibilityState.pitch});
          container.dataset.visibility=JSON.stringify({...visibilityState,safety:visibilitySafety});
        } else {
          visibilityPitch.reset();visibilityState=visibilitySafety=undefined;lastVisibility=-Infinity;
        }
        // Check the actual SDK result, including interpolated positions. Unknown
        // terrain cannot justify a near-ground transition; widen locally rather
        // than carry a height from a different coordinate or tunnel through DEM.
        if(transition || presets && s.cameraMode==='follow') {
          let clearance=knownClearance(),zoom=map.getZoom();
          while((clearance!==null && clearance<terrainDetailLimits.minClearance ||
              clearance===null && zoom>16) && zoom>10) {
            zoom-=.5;map.jumpTo({zoom});clearance=knownClearance();
          }
          if(clearance!==null && clearance<terrainDetailLimits.minClearance) {
            fail('A safe terrain camera position could not be established.');return;
          }
        }
       }
      };
      // A renderer-first owner must not destroy the drawn transform before
      // same-draw remeasurement. Stage camera work into the SDK's next render
      // task queue (before its DOM queue and native draw), never another clock.
      if(drawStamp!=null && drawStamp===frameStamp() && map._requestRenderFrame) {
        stagedCamera=applyCamera;
        if(cameraTask===undefined)cameraTask=map._requestRenderFrame(()=>{
          cameraTask=undefined;
          checkpoint();
          if(stopped || !bound || document.hidden)return;
          const apply=stagedCamera;stagedCamera=undefined;
          if(!apply)return;
          request();drawnInk=undefined;updating=true;
          try {apply();work();}
          catch {fail('Selected route camera unavailable.');}
          finally {updating=false;}
        });
      } else {
        stagedCamera=undefined;
        drawnInk=undefined;
        applyCamera();
      }
      container.dataset.transition=String(!!transition);
      sequence++;
      container.dataset.pose=JSON.stringify({sequence,at:now,distanceM:s.distanceM,manual});
      container.dataset.distance=String(s.distanceM);
      onPresent?.(s);
      work();
      if(drawnInk && policy.lifecycle==='active')verifyMarkers(true);
      map.triggerRepaint();
    } catch { fail('Selected route position or camera unavailable.'); }
    finally { updating=false; }
  }
  function setZoom(value) {
    if (stopped || !ready || !bound) return;
    checkpoint();if(stopped)return;
    camera.setZoom(value);
    inspectFramedZoom();
    // Button/slider zoom is immediate: no competing native animation and no
    // second clock. Leave inspection ownership and the ride snapshot untouched.
    updating=true;
    try { map.stop();if (manual || !presets) map.jumpTo({zoom:camera.zoom}); }
    finally { updating=false; }
    onCamera?.(camera.zoom);
    refresh();
  }
  return {update,dispose,setZoom,resize,clearRoute,bindRoute,checkpoint,
    get presentation(){return {...policy,identity:policy.identity && {...policy.identity},
      candidate:policy.candidate && {...policy.candidate,identity:{...policy.candidate.identity}},
      ...terrainPresentationTiming(policy)};},
    get disposed(){return stopped;}};
}
