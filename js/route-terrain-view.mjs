import { cameraPose, cameraTransition, createRideCamera, createTerrainBudget, createRoutePresentation, followBearing, shortestAngle, routeBounds, routeLine, routeSection, frameEvidence, riderGeometry, riderOrbit, riderFrameEvidence, riderRasterEvidence, riderTerrainElevation, riderTerrainCeiling, terrainPixelRatio, riderLimits, flyoverLimits as limits } from './route-flyover.mjs';

// One lazy map, no preloading/retries or independent playback clock.
// Only approved, already verified geometry may reach this adapter.
export async function mountRouteTerrain({container,analysis,snapshot,onStatus,onManual,onPresent,signal,
  camera=createRideCamera(),presets=false,onCamera}) {
  await import('../assets/terrain.js');
  if (signal.aborted) return;
  await import('./config.js');
  const tools=window.kotrTerrainTools;
  if (!await tools.loadSDK() || signal.aborted) {
    if (!signal.aborted) onStatus('unavailable','Map library unavailable.');
    return;
  }
  const gl=window.mapboxgl;
  if (!gl?.supported() || !window.KOTR_CONFIG?.MAPBOX_TOKEN) {
    onStatus('unavailable','WebGL or provider configuration unavailable.'); return;
  }
  window.kotrDisposeTerrain?.();
  const imageConcurrency=gl.maxParallelImageRequests;
  gl.maxParallelImageRequests=4;
  // Pinned v2.15 has no per-map pixelRatio option. Its canvas, painter and
  // terrain buffers all read window.devicePixelRatio. Scope that public DOM
  // getter to this single owned map and restore the exact descriptor on exit.
  // Do not patch SDK camera constraints, canvas sizing or private flags.
  const ratioDescriptor=Object.getOwnPropertyDescriptor(window,'devicePixelRatio');
  const initialRatio=devicePixelRatio;
  const nativeRatio=()=>ratioDescriptor?.get ? ratioDescriptor.get.call(window) : ratioDescriptor?.value ?? initialRatio;
  const renderRatio=()=>terrainPixelRatio(container.clientWidth,container.clientHeight,nativeRatio());
  let resizeObserver,lastRatio,ratioOwned=false;
  let map, rider, ghost, ready=false, stopped=false, manual=false, current=snapshot;
  let refinements={}, lastPaint=-Infinity, lastProof=-Infinity, timer, updating=false;
  let bearing, frame, proofTimer, sequence=0, renderSequence=0, proofSequence=0, proof, status, outageAt;
  let deadlineVersion=0, elevated=false;
  let highlighted, routeDetail;
  let forward, riderView=false, riderRelocation=false, imageryReady, zoomStart, zoomPreference;
  let selectedView, transition;
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const orbit=()=>({center:map.getCenter().toArray(),zoom:map.getZoom(),pitch:map.getPitch(),bearing:map.getBearing()});
  const budget=createTerrainBudget();
  const wantsRider=s=>camera.view==='rider' && s.cameraMode==='follow';
  const detailAt=s=>Math.floor((s.position?.pointIndexes?.[0] ?? 0)/limits.detailStep)*limits.detailStep;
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
  function configureRiderInput(active) {
    if(inputActive===active)return;
    inputActive=active;
    cancelPinch();
    for (const handler of [map.scrollZoom,map.touchZoomRotate,map.doubleClickZoom,map.keyboard]) {
      if (active) handler.disable();else handler.enable({around:'center'});
    }
    touching=false;nativeZoom=false;wheelUntil=0;
  }
  function installRiderInput() {
    const surface=map.getCanvasContainer();
    const listen=(name,fn)=> {
      surface.addEventListener(name,fn,{capture:true,passive:false});
      inputCleanup.push(()=>surface.removeEventListener(name,fn,true));
    };
    const owned=e=>(riderView || presets && current.cameraMode==='follow') && !manual && !stopped && !e.defaultPrevented;
    const consume=e=>{e.preventDefault();e.stopImmediatePropagation();};
    const distance=value=>{
      camera.setZoom(value);onCamera?.(camera.zoom);
      container.dataset.input=JSON.stringify({view:camera.view,desiredZoom:camera.zoom,at:performance.now()});
      update(current);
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
        // Keep the SDK's full-step elevated-view keyboard intent; Rider's
        // near-ground distance control retains its existing half-step.
        const step=riderView?.5:1;
        consume(e);distance(camera.zoom+(['+','='].includes(e.key)?step:-step));
      } else if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) {
        consume(e);manual=true;transition=undefined;configureRiderInput(false);onManual();invalidate();waiting();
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
        update(current);
      }
    });
  }
  const presentation=createRoutePresentation(analysis);
  function announce(name,message) {
    const key=name+message;
    if (status===key) return;
    status=key;onStatus(name,message);
  }
  function invalidate() {
    if (proof?.current) {
      proof={...proof,current:false};
      container.dataset.frame=JSON.stringify(proof);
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
    stopped=true; clearDeadline(); clearTimeout(proofTimer); cancelAnimationFrame(frame);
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
      if(ratioOwned) {
        if(ratioDescriptor)Object.defineProperty(window,'devicePixelRatio',ratioDescriptor);
        else delete window.devicePixelRatio;
        ratioOwned=false;
      }
      gl.maxParallelImageRequests=imageConcurrency;
      if (window.kotrDisposeTerrain===dispose) delete window.kotrDisposeTerrain;
    }
  }
  window.kotrDisposeTerrain=dispose;
  signal.addEventListener('abort',dispose,{once:true});
  function fail(reason) {
    if (stopped) return;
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
    // Coverage is recoverable quality, not renderer availability. Never start
    // an outage deadline, hide the map, or take ownership of playback/input.
    outageAt ??= performance.now();
    if (performance.now()-outageAt>=400)
      announce('verifying',elevated && !manual ? 'Rider · elevated framing while terrain loads; near-road view unverified.' :
        'Terrain detail unverified · exploration remains available.');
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
      invalidate();
    }
  }
  document.addEventListener('visibilitychange',visibility);
  function releasePointer() {
    pointing=false;
    if (!stopped && ready) update(current);
  }
  document.addEventListener('mouseup',releasePointer);
  function resize() {
    if(stopped || !map)return;
    const ratio=renderRatio();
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
    map.resize();invalidate();
  }
  function safeResize() {
    try {resize();} catch {fail('Terrain resize allocation failed.');}
  }
  deadline(limits.loadMs,'Online terrain did not become ready within 12 seconds.');
  try {
    Object.defineProperty(window,'devicePixelRatio',{configurable:true,get:renderRatio});
    ratioOwned=true;lastRatio=renderRatio();
    window.addEventListener?.('resize',safeResize);
    map=new gl.Map({
      container,accessToken:window.KOTR_CONFIG.MAPBOX_TOKEN,
      style:{version:8,sources:{
        satellite:{type:'raster',url:'mapbox://mapbox.satellite',tileSize:256,maxzoom:12},
        dem:{type:'raster-dem',url:'mapbox://mapbox.mapbox-terrain-dem-v1',tileSize:512,maxzoom:11},
      },layers:[{id:'sky-background',type:'background',paint:{'background-color':'#bdcfdb'}},
        {id:'satellite',type:'raster',source:'satellite',paint:{'raster-fade-duration':0}},
        {id:'sky',type:'sky',paint:{'sky-type':'gradient','sky-gradient-center':[0,0],'sky-gradient-radius':90,
          'sky-gradient':['interpolate',['linear'],['sky-radial-progress'],0,'#a8c4d6',1,'#d7e2e8']}}]},
      ...cameraPose(analysis,current,{zoom:camera.zoom,...(presets?{view:camera.view}:{})}),
      // v2.15 snapshots map.maxZoom when constructing its drape proxy source.
      // Initialize that render resolution for Rider; restore the aerial input
      // bound after its first terrain draw. Later setMaxZoom alone cannot refine
      // an already-created proxy and makes close route ink blurred/discontinuous.
      minZoom:limits.minZoom,maxZoom:riderLimits.maxZoom,maxPitch:limits.maxPitch,
      scrollZoom:{around:'center'},touchZoomRotate:{around:'center'},
      maxTileCacheSize:limits.tileCache,fadeDuration:0,renderWorldCopies:false,
      antialias:false,refreshExpiredTiles:false,preserveDrawingBuffer:false,
      transformRequest(url,type) {
        if (!budget.consume(url,type)) {
          queueMicrotask(()=>fail('This view reached its bounded tile budget. Use 2D/profile, or explicitly enable again.'));
          return {url:'data:application/json,{}'};
        }
        return {url};
      },
    });
    if(typeof ResizeObserver!=='undefined') {
      resizeObserver=new ResizeObserver(safeResize);
      resizeObserver.observe(container);
    }
    map.addControl(new gl.NavigationControl({showZoom:false,visualizePitch:true}),'top-right');
    installRiderInput();
    // Requests remain SDK-managed, visible-region only. No route-wide prefetch.
    map.on('error',e=>{
      if (stopped) return;
      const code=e.error?.status;
      if (code===401 || code===403) fail('Online terrain authentication failed.');
      else if (!e.sourceId && !e.tile) fail('Online terrain renderer failed.');
      else { invalidate();waiting(); } // Ordinary tile/network failures can recover.
    });
    map.on('webglcontextlost',()=>fail('WebGL context lost.'));
    map.on('sourcedata',e=>{
      // The SDK updates its elevation lookup and constrains the camera before
      // its next draw. Account for newly loaded DEM data before that boundary,
      // not on the render event after an already-displaced frame.
      if(e.sourceId==='rider-dem' && ready && riderView && !manual && !updating && !stopped)
        update(current);
    });
    // Gestures need samples before the SDK calls them zooming/dragging.
    // A follow jumpTo/stop during recognition resets the native handler.
    // Hold only camera following, not the ride clock; actual pan/rotation
    // below explicitly transfers ownership and pauses the ride.
    map.on('mousedown',()=>{pointing=true;});
    // Aerial/manual retain SDK wheel recognition. FOLLOW Rider captures wheel
    // before SDK handlers and applies its own distance intent instead.
    map.on('wheel',()=>{wheelUntil=performance.now()+120;});
    map.on('touchstart',e=>{touching=e.originalEvent.touches.length>0;});
    map.on('touchend',e=>{touching=e.originalEvent.touches.length>0;});
    map.on('touchcancel',()=>{touching=false;});
    const inspect=e=>{
      if (stopped || !e.originalEvent || updating) return;
      // Two-finger translation is part of a pinch, not deliberate inspection.
      if (e.type==='dragstart' && e.originalEvent.touches?.length>1) return;
      manual=true; transition=undefined;configureRiderInput(false);onManual();
      status=undefined;
      invalidate();
      waiting();
    };
    for (const event of ['dragstart','rotatestart','pitchstart']) map.on(event,inspect);
    map.on('movestart',e=>{
      if (e.originalEvent?.type==='keydown' && e.originalEvent.key.startsWith('Arrow')) inspect(e);
    });
    map.on('zoomstart',e=>{
      if (!updating) {
        nativeZoom=!!zoomIntent(e);
        if (nativeZoom) {zoomStart=map.getZoom();zoomPreference=camera.zoom;}
      }
    });
    map.on('zoom',e=>{
      if (stopped || updating || !nativeZoom && !zoomIntent(e)) return;
      const zoom=map.getZoom();
      // SDK terrain anchoring can round an endpoint by a fraction of a pixel.
      camera.setZoom(riderView ? zoomPreference+zoom-zoomStart :
        Math.abs(zoom-limits.maxZoom)<.001 ? limits.maxZoom :
        Math.abs(zoom-limits.minZoom)<.001 ? limits.minZoom : zoom);
      onCamera?.(camera.zoom);
    });
    map.on('zoomend',()=>{
      // Finish the SDK's animation before applying follow again. jumpTo during
      // that animation calls stop(), cancelling wheel/keyboard/pinch zoom.
      nativeZoom=false;
      if (!stopped && !updating) update(current);
    });
    map.on('move',()=>{if (!stopped) invalidate();});
    map.on('moveend',()=>{
      if (manual && !stopped) map.triggerRepaint();
    });
    // style.load means the renderer can be configured. Map's later `load`
    // also waits for visible tiles, which must not own an initialization timer.
    map.once('style.load',()=>{
      if (stopped) return;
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
        routeDetail=detailAt(current);
        map.addSource('route',{type:'geojson',tolerance:0,data:{type:'Feature',
          properties:{},geometry:{type:'LineString',coordinates:routeLine(analysis,routeDetail)}}});
        map.addLayer({id:'route',type:'line',source:'route',
          paint:{'line-color':'#ff932e','line-width':5}});
        map.addSource('selected-section',{type:'geojson',tolerance:0,
          data:{type:'FeatureCollection',features:[]}});
        map.addLayer({id:'selected-section',type:'line',source:'selected-section',
          paint:{'line-color':'#ffe097','line-width':7,'line-opacity':0.9}});
        // 2.15 produces its terrain depth texture for circle/symbol layers.
        // No visible geometry or extra source/request: this enables the SDK's
        // own current-frame occlusion pass, read by frameEvidence on render.
        map.addLayer({id:'terrain-depth-pass',type:'circle',source:'route',
          paint:{'circle-opacity':0}});
        map.setTerrain({source:'dem',exaggeration:1});
        map.once('render',()=>{
          if (!stopped && !riderView) {
            updating=true;
            try {map.setMaxZoom(limits.maxZoom);} finally {updating=false;}
          }
        });
        ghost=new gl.Marker({element:ghostBeacon,anchor:'center'}).setLngLat(cameraPose(analysis,current).center).addTo(map);
        // Live rider paints last if the hollow ghost crosses its position.
        rider=new gl.Marker({element:beacon,anchor:'center'}).setLngLat(cameraPose(analysis,current).center).addTo(map);
        for(const [point,text,offset] of [[analysis.points[0],'S',[-12,-12]],[analysis.points.at(-1),'F',[12,12]]]) {
          const mark=document.createElement('span');mark.className='route-endpoint';mark.textContent=text;
          mark.title=text==='S' ? 'Source route start' : 'Source route finish';
          new gl.Marker({element:mark,offset}).setLngLat([point.lon,point.lat]).addTo(map);
        }
        imageryReady=tools.rasterCoverage(map);
        ready=true;
        clearDeadline();
        container.style.visibility='visible';
        announce('available','Terrain detail loading · exploration available.');
        map.on('render',()=>{
          if (stopped || !ready || document.hidden) return;
          try {
            if(lastRatio!==renderRatio()) {safeResize();if(!stopped)map.triggerRepaint();return;}
            const canvas=map.getCanvas();
            if(canvas.width*canvas.height>limits.maxPixels) {
              fail('Terrain rendering exceeded its pixel allocation budget.');return;
            }
            const now=performance.now();
            // Finish bounded camera damping after Pause without advancing the
            // shared route distance/time. Otherwise a mid-switchback pause can
            // freeze a lagging heading with the road outside a phone frustum.
            if (transition && !manual && !frame)
              frame=requestAnimationFrame(()=>{frame=undefined;update(current);});
            if (riderView && !manual && !frame && now>=wheelUntil && !map.isZooming() && !touching && !pointing &&
                (!forward && now-lastPaint>=limits.frameMs || forward && (
                  Math.abs(map.queryTerrainElevation(forward.position)-forward.ground)>.25 ||
                  Math.abs(map.getFreeCameraOptions().position.toAltitude()-forward.altitude)>.5 ||
                  current.phase!=='playing' && (Math.abs(shortestAngle(forward.bearing,forward.target))>.1 ||
                    Math.abs(forward.yawRate)>.1 || Math.abs(forward.pitch-forward.targetPitch)>.1 ||
                    Math.abs(forward.support-forward.neededSupport)>.01))))
              frame=requestAnimationFrame(()=>{frame=undefined;update(current);});
            container.dataset.renderSequence=String(++renderSequence);
            invalidate();
            if (now-lastProof<limits.frameMs) {
              proofTimer ??= setTimeout(()=>{
                proofTimer=undefined;
                if (!stopped && !document.hidden) map.triggerRepaint();
              },limits.frameMs-(now-lastProof));
              return;
            }
            clearTimeout(proofTimer);proofTimer=undefined;
            lastProof=now;
            proof={...(riderView && !manual ? riderFrameEvidence(map,forward,points=>riderRasterEvidence(map,points),xy=>{
              const box=container.getBoundingClientRect();
              return document.elementFromPoint(box.left+xy.x,box.top+xy.y)===map.getCanvas();
            },gl.version,current.distanceM) :
              frameEvidence(map,current.position,beacon,container,imageryReady,manual?'manual':'follow')),
              current:false,at:now,sequence,renderSequence,proofSequence:++proofSequence,distanceM:current.distanceM,
              geometrySha256:analysis.identity.geometrySha256};
            if(transition)proof={...proof,ok:false,transition:true};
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
                if (!stopped && !document.hidden) map.triggerRepaint();
              },limits.frameMs);
              return;
            }
            outageAt=undefined;
            announce('ready',manual ? 'Manual exploration · Return to rider to follow.' : riderView ?
              'Rider · 2–9 m above approximate terrain; lifts on steep DEM. Not Street View.' :
              'Satellite terrain · orange route, white-ring rider. Compass: north; route direction shown below.');
          } catch { fail('Rendered terrain could not be verified.'); }
        });
        update(current,true);
      } catch { fail('Terrain setup unavailable.'); }
    });
  } catch { fail('WebGL or terrain setup unavailable.'); }
  function update(s,force=false,options=refinements) {
    refinements=options;
    if (stopped || !ready || !s.position || document.hidden) return;
    cancelAnimationFrame(frame);frame=undefined;
    const now=performance.now();
    const reset=force || current.cameraMode!==s.cameraMode ||
      current.identity?.geometrySha256!==s.identity?.geometrySha256;
    if (reset) status=undefined;
    // Both existing owners publish on RAF and their other projections consume
    // that exact distance. Sparse owners must accept onPresent for their linked
    // profile too; never introduce a private lag behind an unaware consumer.
    paint(presentation.push(s,now,reset || !onPresent),now,force,reset);
    function tick(now) {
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
    current=s;
    lastPaint=now;
    try {
      updating=true;
      const applied=presets?orbit():undefined;
      const changed=selectedView!==undefined && selectedView!==camera.view;
      if(presets && camera.view!=='aerial')budget.enableRider();
      if(changed && !relocated && s.cameraMode==='follow' && !reduced?.matches) {
        transition={from:orbit(),at:now};
        map.stop();
      } else if(relocated || reset && !changed || reduced?.matches || s.cameraMode!=='follow') transition=undefined;
      selectedView=camera.view;
      if(presets && (!manual || force))configureRiderInput(s.cameraMode==='follow');
      // Deliberate inspection pauses and uses the existing aerial/manual proof
      // (no sky exemption). Return restores the requested Rider view/distance.
      const nextRider=wantsRider(s) && (!manual || force);
      if (nextRider!==riderView) {
        riderView=nextRider;forward=undefined;reset=true;
        riderRelocation=riderView;
        configureRiderInput(riderView || presets && s.cameraMode==='follow' && (!manual || force));
        // Close imagery/DEM at two separated switchback regions needs more
        // distinct visible tiles than aerial z12/z11. One lifetime ceiling,
        // never reset by toggling views; concurrency 4/cache 32 remain fixed.
        if (riderView) budget.enableRider();
        // Public v2.15 APIs only. Detail is lazy, visible-region only and uses
        // the stated Rider request bounds and unchanged concurrency/cache,
        // not a route prefetch.
        if (riderView && !map.getSource('rider-dem')) {
          map.addSource('rider-dem',{type:'raster-dem',url:'mapbox://mapbox.mapbox-terrain-dem-v1',tileSize:512,maxzoom:14});
          map.addSource('rider-satellite',{type:'raster',url:'mapbox://mapbox.satellite',tileSize:256,maxzoom:18});
          map.addLayer({id:'rider-satellite',type:'raster',source:'rider-satellite',
            paint:{'raster-fade-duration':0}},'route');
        }
        // Once requested, retain the same detail source through preset changes.
        // Swapping coarse/detail DEM mid-transition changes the actual surface.
        const detail=!!map.getSource('rider-dem');
        if (map.getLayer('rider-satellite'))
          map.setLayoutProperty('rider-satellite','visibility','visible');
        map.setTerrain({source:detail?'rider-dem':'dem',exaggeration:1});
        map.setMaxZoom(detail?riderLimits.maxZoom:limits.maxZoom);
        map.setMaxPitch(detail?riderLimits.maxPitch:limits.maxPitch);
        imageryReady=tools.rasterCoverage(map,map.getStyle().layers.filter(l=>l.type==='raster' &&
          l.layout?.visibility!=='none'));
      }
      if(!riderView)elevated=false;
      beacon.hidden=riderView;
      const pose=cameraPose(analysis,s,{...refinements,zoom:camera.zoom,...(presets?{view:camera.view}:{})});
      rider.setLngLat([s.position.lon,s.position.lat]);
      const detail=detailAt(s);
      if (detail!==routeDetail) {
        routeDetail=detail;
        map.getSource('route').setData({type:'Feature',properties:{},
          geometry:{type:'LineString',coordinates:routeLine(analysis,routeDetail)}});
      }
      ghostBeacon.hidden=riderView || !s.baseline?.position;
      if (s.baseline?.position) {
        ghost.setLngLat([s.baseline.position.lon,s.baseline.position.lat]);
        ghostBeacon.dataset.distance=String(s.baseline.distanceM);
      }
      if (highlighted!==s.selectedChapterId) {
        highlighted=s.selectedChapterId;
        map.getSource('selected-section').setData(highlighted ? {type:'Feature',properties:{},
          geometry:{type:'LineString',coordinates:routeSection(analysis,highlighted)}} :
          {type:'FeatureCollection',features:[]});
        container.dataset.section=highlighted || '';
      }
      if ((!manual || force) && ((now>=wheelUntil && !map.isZooming() && !touching && !pointing) || force)) {
        manual=false;
        if (reset || changed) bearing=undefined;
        if (s.cameraMode==='follow' && !riderView) pose.bearing=followBearing(pose.bearing,bearing,elapsed);
        bearing=pose.bearing;
        container.dataset.camera=JSON.stringify({view:camera.view,desiredZoom:camera.zoom,bearing:pose.bearing,pitch:pose.pitch});
        if (riderView) {
          // Continuous geometry needs the same current-source DEM lookup as frame proof.
          // The public lookup can omit an uploaded tile just outside the active
          // frustum. Dropping the pose there freezes the camera while the one
          // ride clock continues. This reads guarded current texels, not a held
          // height, route elevation or an invented surface.
          // Entry/seeks still require the local active viewport: a cached tile
          // at a distant destination cannot establish its SDK camera orbit.
          const continuousDEM=s.phase==='playing' && !reset && !riderRelocation;
          let next=riderGeometry(analysis,s,camera.zoom,p=>continuousDEM ?
            riderTerrainElevation(map,p,gl.version)?.height : map.queryTerrainElevation(p),forward,elapsed,reset);
          const ceiling=riderTerrainCeiling(map,next?.position ?? pose.center,gl.version);
          const missingDetail=!next || !ceiling || Math.abs(ceiling.height-next.ground)>.01;
          // A mismatching pending DEM is unsafe in motion too, not just on
          // entry. Never apply the old scalar to a new coordinate.
          if(missingDetail) next=null;
          riderRelocation=missingDetail;
          if(next && elevated && !transition && presets && !reduced?.matches && !relocated)
            transition={from:applied,at:now};
          elevated=false;
          forward=next ?? undefined;
          if (next) {
            if(ceiling && ceiling.height>next.ground) {
              next.clearance=Math.max(next.clearance,Math.min(riderLimits.maxClearance,
                ceiling.height-next.ground+riderLimits.minClearance));
              next.altitude=next.ground+next.clearance;
              next.terrainCeiling=ceiling;
            }
            if (reset) map.setPadding({top:0,bottom:0,left:0,right:0});
            const origin=gl.MercatorCoordinate.fromLngLat(next.position),unit=origin.meterInMercatorCoordinateUnits();
            const yaw=next.bearing*Math.PI/180;
            const point=r=>new gl.MercatorCoordinate(origin.x+Math.sin(yaw)*r*unit,
              origin.y-Math.cos(yaw)*r*unit).toLngLat();
            // A kilometre-away valley intersection changes center DEM/LOD and
            // can recenter the actual camera hundreds of metres off the road.
            // On a descending DEM aim down its real slope instead. Never
            // accept that far orbit or raise the camera to hide the failure.
            const opticalPitch=next.pitch;
            let range=riderOrbit(next,r=>map.queryTerrainElevation(point(r)),128);
            while(!range && next.pitch>45) {
              next.pitch=Math.max(45,next.pitch-1);
              range=riderOrbit(next,r=>map.queryTerrainElevation(point(r)),128);
            }
            if(next.pitch<opticalPitch)next.targetPitch=Math.min(next.targetPitch,next.pitch);
            if (range) {
              const orbit=range/Math.sin(next.pitch*Math.PI/180)*unit;
              // v2.15's fixed vertical FOV is 2 atan(1/3), tileSize 512.
              const zoom=Math.log2(container.clientHeight*1.5/(orbit*512));
              const centerGround=map.queryTerrainElevation(point(range));
              map.jumpTo({center:point(range),zoom,pitch:next.pitch,bearing:next.bearing});
              let actual=map.getFreeCameraOptions().position;
              const firstAltitude=actual.toAltitude();
              // jumpTo applies zoom, center, bearing, pitch sequentially in
              // 2.15. A constraint against the intermediate old orientation
              // can displace an otherwise legal final pose. Reconcile once at
              // the now-current orientation, before any render; no flag patch.
              if(Math.abs(actual.toAltitude()-next.altitude)>.1) {
                map.jumpTo({center:point(range),zoom,pitch:next.pitch,bearing:next.bearing});
                actual=map.getFreeCameraOptions().position;
              }
              next.orbit={range,zoom,centerGround,centerAfter:map.queryTerrainElevation(point(range)),
                groundAfter:map.queryTerrainElevation(next.position),firstAltitude,altitude:actual.toAltitude(),
                position:actual.toLngLat()};
              const clearance=knownClearance();
              if (clearance!==null && clearance<riderLimits.minClearance) forward=undefined;
            } else forward=undefined;
            container.dataset.camera=JSON.stringify({...next,view:'rider',desiredZoom:camera.zoom});
          }
          if (!forward) {
            // Oblique, local elevated framing requests the destination detail
            // without a nadir/2D flash or an indefinitely frozen old location.
            // Public SDK terrain constraints remain enabled. This is NOT a
            // near-road geometry/proof claim; preference and playback survive.
            elevated=true;
            let zoom=Math.max(16.5,Math.min(18,camera.zoom+4));
            map.jumpTo({...pose,zoom,pitch:45,padding:0});
            // A newly loaded DEM may precede the SDK lookup-cache reset.
            // Expand framing if its known ceiling makes this pose unsafe.
            let clearance=knownClearance();
            while (clearance!==null && clearance<50 && zoom>10) {
              zoom-=1;
              map.jumpTo({...pose,zoom,pitch:45,padding:0});
              clearance=knownClearance();
            }
            if (clearance!==null && clearance<riderLimits.minClearance) {
              fail('A safe terrain camera position could not be established.');return;
            }
            container.dataset.camera=JSON.stringify({view:'rider',quality:'elevated',desiredZoom:camera.zoom,
              requestedDistanceM:s.distanceM,position:pose.center,knownClearance:clearance});
            invalidate();waiting();
          }
        }
        else if (['overview','section'].includes(s.cameraMode) && (reset || sequence===0)) map.fitBounds(routeBounds(analysis,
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
        // Check the actual SDK result, including interpolated positions. Unknown
        // terrain cannot justify a near-ground transition; widen locally rather
        // than carry a height from a different coordinate or tunnel through DEM.
        if(transition || !riderView && presets && s.cameraMode==='follow') {
          let clearance=knownClearance(),zoom=map.getZoom();
          while((clearance!==null && clearance<riderLimits.minClearance ||
              clearance===null && zoom>16) && zoom>10) {
            zoom-=.5;map.jumpTo({zoom});clearance=knownClearance();
          }
          if(clearance!==null && clearance<riderLimits.minClearance) {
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
      map.triggerRepaint();
    } catch { fail('Selected route position or camera unavailable.'); }
    finally { updating=false; }
  }
  function setZoom(value) {
    if (stopped || !ready) return;
    camera.setZoom(value);
    // Button/slider zoom is immediate: no competing native animation and no
    // second clock. Leave inspection ownership and the ride snapshot untouched.
    updating=true;
    try { map.stop();if (manual || !presets && !riderView) map.jumpTo({zoom:camera.zoom}); }
    finally { updating=false; }
    onCamera?.(camera.zoom);
    update(current);
  }
  return {update,dispose,setZoom,resize};
}
