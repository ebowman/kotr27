import { cameraPose, cameraTransition, createRideCamera, createTerrainBudget, createRoutePresentation, createVisibilityPitch, routeVisibilityPitch, followBearing, routeBounds, routeSection, frameEvidence, riderTerrainCeiling, terrainDetailLimits, flyoverLimits as limits } from './route-flyover.mjs';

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
  let refinements={}, lastPaint=-Infinity, lastProof=-Infinity, timer, updating=false;
  let bearing, frame, proofTimer, sequence=0, renderSequence=0, proofSequence=0, proof, status, outageAt;
  let deadlineVersion=0;
  let highlighted;
  let imageryReady;
  let selectedView, transition;
  let inkTimer, inkRecovery, inkVersion=0, inkVerified=false, drawnInk;
  let surfaceChanges=0,tileErrors=0,lastErrorSave=-Infinity;
  const sourceProgress=new Map();
  const visibilityPitch=createVisibilityPitch();
  let visibilityState,visibilitySafety,lastVisibility=-Infinity,routeSpeed=0,velocityAt,velocityDistance;
  let bound=true, bindingGeneration=0, routeSource='route', sectionSource='selected-section';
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
        consume(e);manual=true;transition=undefined;configureCameraInput(false);onManual();invalidate();waiting();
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
    emit('status',{state:name,proof,requests:budget.requests,uniqueRequests:budget.unique});
    if(bound)onStatus?.(name,message);
  }
  function invalidate() {
    if (proof?.current) {
      proof={...proof,current:false};
      container.dataset.frame=JSON.stringify(proof);
    }
  }
  function clearInkTimer() {
    clearTimeout(inkTimer);inkTimer=undefined;inkVersion++;
  }
  function inkDeadline() {
    clearInkTimer();
    if(stopped || !bound || !inkRecovery)return;
    const now=performance.now();
    if(document.hidden) {inkRecovery.pausedAt??=now;return;}
    if(inkRecovery.pausedAt!==undefined) {
      const gap=now-inkRecovery.pausedAt;
      inkRecovery.started+=gap;
      if(inkRecovery.settledAt!==undefined)inkRecovery.settledAt+=gap;
      inkRecovery.pausedAt=undefined;
    }
    // A worker still loading route tiles, or the bounded camera correction,
    // has not yet had a settled opportunity to draw. It is not a permanent
    // ink failure after 2.5s. Retain the existing 12s *active* load budget as a
    // hard cap on foreground recovery, even under repeated transitions/loading.
    const recovering=map.isSourceLoaded?.(routeSource)===false || transition || visibilityState?.moving;
    if(recovering)inkRecovery.settledAt=undefined;
    else inkRecovery.settledAt??=now;
    const remaining=Math.min(limits.loadMs-(now-inkRecovery.started),
      inkVerified && inkRecovery.settledAt!==undefined ?
        limits.coverageMs-(now-inkRecovery.settledAt) : Infinity);
    if(remaining<=0) {fail('Route ink did not recover · current 2D route remains available.');return;}
    const version=inkVersion,generation=bindingGeneration;
    inkTimer=setTimeout(()=>{
      if(version===inkVersion && generation===bindingGeneration)inkDeadline();
    },remaining);
  }
  // Only an owner with a synchronous, current-route visible SVG handoff may
  // cover this canvas. Quality warnings alone never swap presentation surfaces.
  function surface(terrain,reason,evidence) {
    if(!onSurface)return;
    const name=terrain?'terrain':'outline';
    // The owner can set dataset.surface inside the handoff itself.
    const changed=container.dataset.surface!==name;
    if(changed)status=undefined;
    if(onSurface({surface:name,snapshot:current,bindingGeneration,sequence})!==true) {
      fail('A current visible route fallback could not be established.');return;
    }
    container.style.visibility=terrain?'visible':'hidden';
    container.dataset.surface=name;
    if(changed)emit('surface',{state:name,count:++surfaceChanges,reason,
      camera:manual?'manual':current.cameraMode,view:camera.view,zoom:camera.zoom,
      sequence,renderSequence,bindingGeneration,
      ...(evidence && {gate:{framed:evidence.framed,aligned:evidence.aligned,
        markerVisible:evidence.markerVisible,road:evidence.road}})});
    if(terrain) {
      inkVerified=true;clearInkTimer();inkRecovery=undefined;
    } else {
      inkRecovery??={started:performance.now()};
      inkDeadline();
    }
  }
  const beacon=document.createElement('div'); beacon.className='route-rider';
  beacon.setAttribute('aria-label','Selected rider position');
  const ghostBeacon=document.createElement('div');ghostBeacon.className='route-ghost';
  ghostBeacon.setAttribute('aria-label','Diamond baseline rider');
  ghostBeacon.hidden=true;
  ghostBeacon.innerHTML='<svg viewBox="-22 -22 44 44" aria-hidden="true"><path class="ghost-diamond" d="M0,-20 L20,0 L0,20 L-20,0 Z"/></svg>';
  for (const key of ['frame','pose','renderSequence','distance','requests','uniqueRequests','camera','input']) delete container.dataset[key];
  function dispose() {
    if (stopped) return;
    emit('dispose',{proof,requests:budget.requests,uniqueRequests:budget.unique});
    stopped=true; clearDeadline(); clearTimeout(proofTimer); clearInkTimer();inkRecovery=undefined;cancelAnimationFrame(frame);
    deferred=undefined;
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
    emit('failure',{reason,fatal:true,proof,state:container.dataset.surface,errorType:error?.name,errorCode:error?.code,
      requests:budget.requests,uniqueRequests:budget.unique});
    try {dispose();} finally {announce('unavailable',reason);}
  }
  function clearDeadline() {
    clearTimeout(timer);timer=null;deadlineVersion++;
  }
  function deadline(ms,reason) {
    clearDeadline();
    const version=deadlineVersion;
    timer=setTimeout(()=>{if(version===deadlineVersion)fail(reason);},ms);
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
    manual=true;transition=undefined;configureCameraInput(false);onManual();
    status=undefined;invalidate();waiting();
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
    if (document.hidden) {
      cancelPinch();
      touching=false;pointing=false;
      cancelAnimationFrame(frame);frame=undefined;
      clearTimeout(proofTimer);proofTimer=undefined;
      inkDeadline();
      invalidate();
    } else if(!stopped && ready && bound) {
      // Re-arm only the unspent active budget, and request a fresh draw even
      // when the owner remains paused. Never reveal pre-hide proof.
      inkDeadline();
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
  deadline(limits.loadMs,'Online terrain did not become ready within 12 seconds.');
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
            proof,source:sourceCategory(e.sourceId),count:tileErrors,status:code??null,
            errorType:e.error?.name,errorCode:e.error?.code,
            requests:budget.requests,uniqueRequests:budget.unique});
        }
        invalidate();waiting();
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
    map.on('move',()=>{if (!stopped) invalidate();});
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
            const evidence=frameEvidence(map,current.position,beacon,container,imageryReady,manual?'manual':'follow');
            drawnInk={pixels:evidence.strokePixels??[],width:container.clientWidth,height:container.clientHeight};
            // This runs synchronously after the GPU draw, before composition
            // and before the slower quality/status proof throttle.
            surface(manual || evidence.framed && evidence.aligned && evidence.markerVisible && evidence.road,
              manual?'manual-view':'render-gate',manual?undefined:evidence);
            if(stopped)return;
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
            announce('ready',manual ? 'Manual exploration · Return to rider to follow.' :
              'Satellite terrain · orange route, white-ring rider. Compass: north; route direction shown below.');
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
    clearDeadline();
    refresh(true);
    if(stopped)return;
    if(!onSurface)container.style.visibility='visible';
    announce('available',onSurface && container.dataset.surface==='outline' ?
      '2D route preview · terrain ink loading.' : 'Terrain detail loading · exploration available.');
  }
  function clearRoute() {
    if(stopped)return;
    emit('route-detach',{proof,requests:budget.requests,uniqueRequests:budget.unique});
    bound=false;bindingGeneration++;
    deferred=undefined;
    drawnInk=undefined;
    clearInkTimer();inkRecovery=undefined;inkVerified=false;
    visibilityPitch.reset();visibilityState=visibilitySafety=undefined;lastVisibility=-Infinity;routeSpeed=0;
    velocityAt=velocityDistance=undefined;
    cancelAnimationFrame(frame);frame=undefined;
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
    // A route-load gap is bounded, not an offscreen cache-retention mode.
    if(!stopped)deadline(limits.loadMs,'Selected route binding did not become ready.');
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
    lastPaint=lastProof=-Infinity;sequence=renderSequence=proofSequence=0;
    routeSource=`route-${bindingGeneration}`;sectionSource=`selected-section-${bindingGeneration}`;
    bound=true;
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
    // Discontinuous owner updates can run after the SDK's RAF. Until its next
    // actual draw, the already-updated SVG is the truthful current surface.
    if(onSurface && (relocated || reset || sequence===0))
      surface(false,sequence===0?'initial-paint':relocated?'owner-relocation':'owner-reset');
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
      ghostBeacon.hidden=!s.baseline?.position;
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
      container.dataset.transition=String(!!transition);
      sequence++;
      container.dataset.pose=JSON.stringify({sequence,at:now,distanceM:s.distanceM,manual});
      container.dataset.distance=String(s.distanceM);
      invalidate();
      onPresent?.(s);
      // An owner RAF can follow the SDK RAF in the same composition batch.
      // These are pixels from the still-displayed draw, used ONLY to reject
      // exposure after a DOM marker move, never to mint current DEM/ink proof.
      if(onSurface && !manual && container.dataset.surface==='terrain') {
        const box=container.getBoundingClientRect(),dot=beacon.getBoundingClientRect();
        const x=dot.left+dot.width/2-box.left,y=dot.top+dot.height/2-box.top;
        if(!drawnInk)surface(false,'owner-no-draw');
        else if(drawnInk.width!==container.clientWidth || drawnInk.height!==container.clientHeight)
          surface(false,'owner-size-changed');
        else if(!drawnInk.pixels.some(p=>Math.hypot(p.x-x,p.y-y)<=1.5))surface(false,'owner-marker-off-ink');
      }
      map.triggerRepaint();
    } catch { fail('Selected route position or camera unavailable.'); }
    finally { updating=false; }
  }
  function setZoom(value) {
    if (stopped || !ready || !bound) return;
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
  return {update,dispose,setZoom,resize,clearRoute,bindRoute,get disposed(){return stopped;}};
}
