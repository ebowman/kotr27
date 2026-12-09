// Camera geometry, bounded presentation interpolation and paint proof.
// No playback integration, network or route-state mutation.
import { positionAt } from './route-analysis.mjs';

export const cameraJobs = Object.freeze([
  ['follow','Follow','Look ahead along the riding direction.'],
  ['overview',"Overview / Bird’s-eye",'North-up, fit the whole route; the rider stays marked.'],
  ['side','Side','Look across the route from the right-hand side.'],
  ['cinematic','Cinematic','A wide trailing-quarter view turning with route distance, not a second clock.'],
]);
// nvn.5: retain 32 after the fixed 16/32/64 comparison (docs/route-flyover.md).
// This bounds inactive tiles per SDK source, NOT active tiles, terrain proxies
// or total CPU/GPU bytes. Lifetime request safety ceilings are independent.
export const flyoverLimits = Object.freeze({vertices:2048, detailVertices:512, detailStep:128, tileRequests:240, tileCache:32,
  frameMs:200, loadMs:12000, coverageMs:2500, minZoom:10, maxZoom:16, maxPitch:55});
// Viewing distance, not simulation state. Owners keep this across renderer
// remounts/seek/pause/Return and reset it only on an explicit route change.
// All views share native, view-appropriate imagery and DEM detail.
export function createRideCamera() {
  let zoom=12.6, view='aerial';
  return Object.freeze({
    get zoom() { return zoom; },
    get view() { return view; },
    // Retired/stale Rider and every unsupported value explicitly return to
    // Birds-eye, rather than retaining a previous potentially oblique view.
    setView(value) { view=resolveRideView(value); },
    setZoom(value) {
      if (Number.isFinite(value)) zoom=Math.max(flyoverLimits.minZoom,Math.min(flyoverLimits.maxZoom,value));
      return zoom;
    },
    reset() { zoom=12.6;view='aerial'; },
  });
}
export const rideViews=Object.freeze([
  ['chase','Chase'],['aerial','Birds-eye'],['side','Side'],['cinematic','Cinematic'],
]);
export const resolveRideView=value=>rideViews.some(([id])=>id===value)?value:'aerial';

// Presentation only: interpolate from the ACTUALLY applied orbit, not the last
// requested preset. All four views interpolate directly, without a retired
// near-ground lift/dive phase. The adapter additionally checks real DEM
// clearance before composition. No SDK easing clock can outlive a selection.
export function cameraTransition(from,to,fraction) {
  const smooth=t=>t*t*(3-2*t);
  const mix=(a,b,t)=>a+(b-a)*t;
  const blend=(a,b,t)=>({
    center:a.center.map((v,i)=>mix(v,b.center[i],t)),
    zoom:mix(a.zoom,b.zoom,t),pitch:mix(a.pitch,b.pitch,t),
    bearing:a.bearing+shortestAngle(a.bearing,b.bearing)*t,
  });
  const t=Math.max(0,Math.min(1,fraction));
  return blend(from,to,smooth(t));
}
// Historical near-ground measurement (not a current aerial benchmark):
// dense whole-Grappa seeks used ~4,900 unique / 12,400 total tiles. The measured
// sustained upper-climb burst (923 unique / 2,940 loads per ~17 simulated min)
// projects to ~13,000 / 41,000 over its 3.9 h example ride. Allow finite headroom
// for continuous viewpoints; this projection is not a full-duration run claim.
// The budget is retained because all views already used this
// source/proxy allocation. Retuning the finite budget belongs to the cache bead.
export const terrainDetailLimits=Object.freeze({minClearance:2,proxyMaxZoom:24,tileRequests:16000,totalTileRequests:60000});
// One map lifetime, not one view selection. A small SDK tile cache revisits
// resources on bends; separately bound distinct coverage and repeated loads.
// No URLs leave this closure and an exhausted budget cannot be revived.
export function createTerrainBudget() {
  let requests=0,nativeDetail=false,exhausted=false;
  const resources=new Set();
  return {
    enableNativeDetail(){nativeDetail=true;},
    get requests(){return requests;},
    get unique(){return resources.size;},
    consume(url,type) {
      if(type!=='Tile')return true;
      if(exhausted)return false;
      requests++;resources.add(url);
      exhausted=requests>(nativeDetail?terrainDetailLimits.totalTileRequests:flyoverLimits.tileRequests) ||
        resources.size>terrainDetailLimits.tileRequests;
      return !exhausted;
    },
  };
}
// Pinned, read-only DEM utilities retained for terrain safety and diagnostics.
export function riderTerrainElevation(map,point,version) {
  const publicHeight=map.queryTerrainElevation(point);
  if(Number.isFinite(publicHeight)) return {height:publicHeight,via:'public'};
  // Pinned 2.15 Elevation.getAtPoint searches active tiles, not SourceCache's
  // retained loaded tiles. At a tile edge the underfoot tile leaves the frustum
  // before the camera crosses its boundary. Read the actual current tile, never
  // a retained elevation scalar. No cache removal, reload or SDK state mutation.
  return loadedRiderDEM(map,point,version,false);
}
// A loaded current-source DEM can precede the SDK's per-frame lookup-cache
// reset/upload. It is a safety ceiling for the imminent refinement, NOT proof
// that this surface has rendered. Current-frame proof remains independent.
export const riderTerrainCeiling=(map,point,version)=>loadedRiderDEM(map,point,version,true);
function loadedRiderDEM(map,point,version,allowPending) {
  const terrain=map.painter?.terrain,cache=terrain?.sourceCache,source=cache?.getSource();
  if(version!=='2.15.0' || !terrain?.enabled || map.getTerrain()?.exaggeration!==1 ||
    map.getTerrain()?.source!=='rider-dem' || map.getSource('rider-dem')!==source ||
    source?.type!=='raster-dem' || source.url!=='mapbox://mapbox.mapbox-terrain-dem-v1' ||
    source.maxzoom!==14 || !cache._sourceLoaded) return null;
  const lon=Array.isArray(point)?point[0]:point.lng,lat=Array.isArray(point)?point[1]:point.lat;
  if(!Number.isFinite(lon+lat) || Math.abs(lat)>=85 || Math.abs(lon)>180)return null;
  const mx=(lon+180)/360,my=(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2;
  const covers=tile=>{
    const c=tile?.tileID?.canonical;
    return c && c.z===14 && !tile.tileID.wrap && Math.floor(mx*2**c.z)===c.x && Math.floor(my*2**c.z)===c.y;
  };
  // Never substitute an old cached revision for an active (possibly reloading)
  // revision. Source reload clears this cache in pinned SourceCache.reload.
  const active=Object.values(cache._tiles ?? {}).filter(covers);
  if(active.length && !allowPending)return null;
  const candidates=active.length?active:Object.values(cache._cache?.data ?? {}).flat().map(x=>x.value).filter(covers);
  if(candidates.length!==1)return null;
  const tile=candidates[0],dem=tile.dem,c=tile.tileID.canonical;
  if(tile.state!=='loaded' || tile.aborted || (active.length?tile.uses<1:tile.uses!==0) || !tile.hasData?.() ||
    !dem || dem.uid!==tile.uid || dem.dim!==512 ||
    !allowPending && (!tile.demTexture || tile.needsDEMTextureUpload) ||
    Number.isFinite(tile.expirationTime) && tile.expirationTime<=Date.now())return null;
  const x=(mx*2**c.z-c.x)*dem.dim,y=(my*2**c.z-c.y)*dem.dim,i=Math.floor(x),j=Math.floor(y);
  if(i<0 || j<0 || i>=dem.dim || j>=dem.dim)return null;
  const q=[dem.get(i,j),dem.get(i+1,j),dem.get(i,j+1),dem.get(i+1,j+1)];
  if(!q.every(Number.isFinite))return null;
  const height=(q[0]*(1-x+i)+q[1]*(x-i))*(1-y+j)+(q[2]*(1-x+i)+q[3]*(x-i))*(y-j);
  return {height,via:allowPending?'loaded-source-ceiling':'current-source-tile',
    source:source.id,tile:[c.z,c.x,c.y],uid:tile.uid,demUid:dem.uid};
}
export const followMotion = Object.freeze({behindM:1500,aheadM:2500,yawDegreesPerSecond:12});
export const shortestAngle = (from,to)=>((to-from+540)%360+360)%360-180;
// Visibility is a camera constraint, not a second ride clock. Look along the
// actual viewing direction through currently available DEM, including the
// upcoming presented corridor. No requests, retained elevation or source edits.
export function routeVisibilityPitch(map,analysis,snapshot,bearing,desiredPitch,speed=0) {
  const ground=map.getFreeCameraOptions().position.toLngLat(),p=snapshot.position;
  const metres=111195,cos=Math.cos(p.lat*Math.PI/180);
  const span=Math.min(4000,Math.max(64,Math.hypot(
    (ground.lng-p.lon)*metres*cos,(ground.lat-p.lat)*metres)));
  const radians=(bearing+180)*Math.PI/180;
  // A single ray can run between DEM samples or skim the edge of a ridge.
  // Cover one native DEM cell on either side (512px, z14), not a guessed
  // vertical clearance. This changes neither the DEM nor source resolution.
  const radius=40075016.686*cos/(2**14*512);
  let limit=desiredPitch,known=true,samples=0;
  const lead=Math.max(0,Math.min(1500,speed))*2;
  for(const ahead of lead?[0,lead/2,lead]:[0]) {
    const point=ahead?positionAt(analysis,Math.min(analysis.distanceM,snapshot.distanceM+ahead)):p;
    const z=map.queryTerrainElevation([point.lon,point.lat]);
    if(!Number.isFinite(z)){known=false;continue;}
    let slope=0;
    // Dense near the rider; never skip more than 32m of the foreground skyline.
    for(let d=2;d<=span;d+=Math.min(32,Math.max(2,d*.2))) {
      for(const side of [-radius,0,radius]) {
        const location=[point.lon+(Math.sin(radians)*d+Math.cos(radians)*side)/(metres*Math.cos(point.lat*Math.PI/180)),
          point.lat+(Math.cos(radians)*d-Math.sin(radians)*side)/metres];
        const height=map.queryTerrainElevation(location);samples++;
        if(!Number.isFinite(height)){known=false;continue;}
        slope=Math.max(slope,(height-z)/d);
      }
    }
    // Angular margin for the sampled skyline; actual ink/depth must STILL pass.
    // This does not claim clearance or replace the current rendered proof.
    limit=Math.min(limit,Math.max(0,Math.atan2(1,slope)*180/Math.PI-5));
  }
  // Missing tiles are unknown, not evidence that the view is occluded. Do not
  // invent a nadir/loading camera; retain known restrictions and failed proof.
  return {limit,known,samples};
}

// Lower promptly, restore slowly only after a continuously safe interval.
// Acceleration/rate bounds prevent frame-rate-dependent steps and sawtoothing.
// Discontinuous seeks may reframe immediately, as they already do horizontally.
export function createVisibilityPitch() {
  let pitch,velocity=0,target,at,safeSince,lastBad=-Infinity,known=false;
  return {
    reset() {pitch=target=at=safeSince=undefined;velocity=0;lastBad=-Infinity;known=false;},
    observe(visible,now) {
      if(visible || pitch===undefined)return;
      lastBad=now;safeSince=undefined;target=Math.max(0,Math.min(target,pitch-6));
    },
    step(desired,safety,now,reset=false) {
      known=safety.known;
      const ceiling=Math.max(0,Math.min(desired,safety.limit));
      if(reset||pitch===undefined) {
        pitch=target=ceiling;velocity=0;at=now;safeSince=undefined;lastBad=-Infinity;
      } else {
        if(ceiling<target) {target=ceiling;safeSince=undefined;}
        else if(known && (ceiling>=target+2 || ceiling>=desired-.000001&&ceiling>target+.01) && now-lastBad>=1500) {
          safeSince??=now;
          if(now-safeSince>=1500)target=ceiling;
        } else safeSince=undefined;
        const dt=Math.max(0,Math.min(50,now-at))/1000,error=target-pitch;
        const wanted=Math.sign(error)*Math.min(error<0?16:4,Math.sqrt(2*24*Math.abs(error)));
        velocity+=Math.max(-24*dt,Math.min(24*dt,wanted-velocity));
        const step=velocity*dt;
        if(Math.sign(step)===Math.sign(error)&&Math.abs(step)>=Math.abs(error)) {pitch=target;velocity=0;}
        else pitch=Math.max(0,Math.min(desired,pitch+step));
        at=now;
      }
      return this.state(desired);
    },
    state(desired) {
      return {pitch,target,desired,known,velocity,
        moving:Math.abs((target??0)-(pitch??0))>.01||Math.abs(velocity)>.01,
        pending:safeSince!==undefined,restricted:pitch<desired-.01};
    },
  };
}
// Dense controllers already supply one route position per frame: preserve that
// exact shared position. Sparse controllers can present between KNOWN targets,
// never extrapolate a velocity. onPresent in the adapter exposes this same
// distance to linked projections. Gaps/commands flush rather than catch up.
export function createRoutePresentation(analysis) {
  let target, shown, start, at, duration=0;
  return {
    push(snapshot,now,reset=false) {
      const gap=now-at;
      const continuous=!reset && target?.phase==='playing' && snapshot.phase==='playing' &&
        !snapshot.reducedMotion && !snapshot.hidden &&
        target.cameraMode===snapshot.cameraMode &&
        target.identity?.revisionId===snapshot.identity?.revisionId &&
        target.identity?.geometrySha256===snapshot.identity?.geometrySha256 &&
        snapshot.distanceM>=target.distanceM && snapshot.distanceM<analysis.distanceM &&
        gap>50 && gap<=250;
      start=this.sample(now) ?? snapshot;
      target=snapshot;at=now;duration=continuous ? gap : 0;
      return this.sample(now);
    },
    sample(now) {
      if (!target) return;
      const fraction=duration ? Math.max(0,Math.min(1,(now-at)/duration)) : 1;
      const distanceM=start.distanceM+(target.distanceM-start.distanceM)*fraction;
      shown=fraction===1 ? target : {...target,distanceM,position:positionAt(analysis,distanceM)};
      return shown;
    },
    pending:now=>duration>0 && now<at+duration,
  };
}
// This is an update filter, not another playback clock. Explicit framing
// commands reset it; suspended time cannot be accumulated into a large turn.
export function followBearing(target,prior,elapsedMs) {
  if (!Number.isFinite(prior)) return target;
  const step=followMotion.yawDegreesPerSecond*Math.max(0,Math.min(250,elapsedMs))/1000;
  return prior+Math.max(-step,Math.min(step,shortestAngle(prior,target)));
}
export function officialFlyover(resolved) {
  const {bundle:b, profile:a, state:s} = resolved;
  return s?.area==='explore' && s.view==='flyover' && b?.route.kind==='organizer' &&
    b.route.rights?.redistribution==='approved' && b.revision.rights?.redistribution==='approved' &&
    !b.route.id.startsWith('user:') && a?.status==='supported' &&
    a.identity?.routeId===b.route.id && a.identity?.revisionId===b.revision.id;
}
export function routeBounds(a, chapterId) {
  const points=chapterId ? sectionPoints(a,chapterId) : a.points;
  const xs=points.map(p=>p.lon), ys=points.map(p=>p.lat);
  return [[Math.min(...xs),Math.min(...ys)],[Math.max(...xs),Math.max(...ys)]];
}
function sectionPoints(a,chapterId) {
  const c=a.chapters.find(c=>c.id===chapterId);
  if (!c) throw Error('Section outside selected revision');
  return [positionAt(a,c.startM),...a.points.filter(p=>p.distanceM>c.startM && p.distanceM<c.endM),
    positionAt(a,c.endM)];
}
export function routeSection(a,chapterId) {
  return routeLine({points:sectionPoints(a,chapterId)});
}
export function routeLine(a,focusIndex) {
  // Spend part of the SAME vertex budget on consecutive source points near
  // the rider. Uniform thinning alone cuts across switchbacks at closer zoom.
  // Retained for bounded preview/section callers. The terrain adapter binds
  // the complete source line once; shifting worker geometry caused seek gaps.
  const detailed=Number.isInteger(focusIndex) && focusIndex>=0 && focusIndex<a.points.length;
  const from=detailed ? Math.max(0,focusIndex-flyoverLimits.detailStep) : 0;
  const to=detailed ? Math.min(a.points.length-1,from+flyoverLimits.detailVertices-1) : -1;
  const budget=flyoverLimits.vertices-(to-from+1);
  const step=Math.max(1,Math.ceil((a.points.length-1)/(budget-1)));
  return a.points.filter((p,i)=>i%step===0 || i===a.points.length-1 || i>=from && i<=to).map(p=>[p.lon,p.lat]);
}
export function cameraPose(a, snapshot, refinements={}) {
  const p=snapshot.position;
  if (!p || snapshot.identity?.revisionId!==a.identity.revisionId ||
      snapshot.identity?.geometrySha256!==a.identity.geometrySha256 ||
      !Number.isFinite(p.rawElevationM)) throw Error('Exact route position/elevation unavailable');
  const d=snapshot.distanceM;
  const mode=snapshot.cameraMode;
  const before=positionAt(a,Math.max(0,d-(mode==='follow' ? followMotion.behindM : 180)));
  const after=positionAt(a,Math.min(a.distanceM,d+(mode==='follow' ? followMotion.aheadM : 300)));
  const course=Math.atan2((after.lon-before.lon)*Math.cos(p.lat*Math.PI/180),after.lat-before.lat)*180/Math.PI;
  // Follow's perspective is independent of whole-route / selected-section
  // framing (and the legacy adapter's cameraMode contract).
  if(mode==='follow' && Object.hasOwn(refinements,'view')) {
    const zoom=Math.max(flyoverLimits.minZoom,Math.min(flyoverLimits.maxZoom,
      Number.isFinite(refinements.zoom)?refinements.zoom:12.6));
    const view=resolveRideView(refinements.view);
    const ahead=positionAt(a,Math.min(a.distanceM,d+70));
    return {
      center:view==='chase'?[ahead.lon,ahead.lat]:[p.lon,p.lat],
      bearing:view==='aerial'?0:view==='side'?course+90:
        view==='cinematic'?course-35+12*Math.sin(d/4000):course,
      pitch:view==='aerial'?20:view==='side'?55:view==='cinematic'?50:55,
      zoom:view==='chase'?13+(zoom-10)/2:view==='side'?12.5+(zoom-10)*3.5/6:
        view==='cinematic'?12+(zoom-10)*2/3:zoom,
    };
  }
  const side=refinements.side===-1 ? -1 : 1;
  const bearing=mode==='overview' ? 0 : mode==='side' ? course+90*side :
    mode==='cinematic' ? course-35+20*Math.sin(d/3000) : course;
  return {center:[p.lon,p.lat], bearing,
    pitch:mode==='overview' ? 0 : Math.max(20,Math.min(flyoverLimits.maxPitch,refinements.pitch ?? (mode==='side' ? 55 : 45))),
    zoom:Math.max(flyoverLimits.minZoom,Math.min(flyoverLimits.maxZoom,
      Number.isFinite(refinements.zoom) ? refinements.zoom : (mode==='cinematic' ? 12 : 12.6)))};
}
// Pinned Mapbox 2.15 rendered-terrain depth, using the SAME NDC bias as its
// _prelude_terrain.vertex.glsl isOccluded(). CPU unproject instead raycasts
// simplified DEM-tree triangles: it is not the inverse of DEM-sampled project.
// A transparent circle layer requests the SDK's normal depth pass. Read only
// the rider pixel after that draw; never manufacture a second terrain mesh.
function depthState(map,local) {
  const terrain=map.painter?.terrain, t=map.transform;
  const c=local && t.locationCoordinate({lng:local.lon,lat:local.lat});
  const proxies=(terrain?.proxyCoords ?? []).filter(id=>{
    if (!c) return true;
    const tile=id.canonical,n=2**tile.z;
    return Math.floor((c.x-(id.wrap || 0))*n)===tile.x && Math.floor(c.y*n)===tile.y;
  });
  const covered=!!proxies.length && proxies.every(id=>terrain.terrainTileForTile[id.key]?.dem);
  const fbo=terrain?._depthFBO, gl=map.painter?.context?.gl;
  // SDK 2.15 drawDepth allocates ceil(painter dimensions) at fractional DPR.
  const ready=covered && !!fbo && !!gl && !gl.isContextLost() &&
    t.projection?.name==='mercator' && fbo.width===Math.ceil(map.painter.width) &&
    fbo.height===Math.ceil(map.painter.height);
  return {covered,ready,fbo,gl,t};
}
function surfaceDepth({gl,fbo,t},xy) {
  const rgba=new Uint8Array(4), previous=gl.getParameter(gl.FRAMEBUFFER_BINDING);
  try {
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo.framebuffer);
    gl.readPixels(Math.floor(xy.x/t.width*fbo.width),
      Math.min(fbo.height-1,Math.floor((1-xy.y/t.height)*fbo.height)),
      1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
  } finally {gl.bindFramebuffer(gl.FRAMEBUFFER,previous);}
  // SDK pack_depth/unpack_depth stores clip depth in RGBA, not metres.
  return 2*(rgba[0]/255**4+rgba[1]/255**3+rgba[2]/255**2+rgba[3]/255)-1;
}
// At pitch 85 the SDK selects distant proxies behind local hills. Require
// current raster bindings at every depth-verified nearby road/terrain probe,
// not at naturally hidden regions. No inference from empty depth pixels:
// pinned drawTerrainDepth clears depth, NOT its colour attachment, so sky can
// retain old encoded values. Aerial/manual retain their all-proxy contract.
export function riderRasterEvidence(map,points=[]) {
  const tr=map.painter?.terrain,samples=[];
  if(!tr?.proxyCoords?.length || !tr.proxyToSource)return {ok:false,samples};
  const caches=map.getStyle().layers.filter(l=>l.type==='raster' && l.layout?.visibility!=='none')
    .map(l=>({source:l.source,cache:map.style._getSourceCache(l.source)}));
  const contains=(id,x,y)=>{
    const c=id.canonical,n=2**c.z;
    return Math.floor((x-(id.wrap||0))*n)===c.x && Math.floor(y*n)===c.y;
  };
  for(const p of points.filter(p=>p.covered && p.visible)) {
    if(!Number.isFinite(p.lon+p.lat))return {ok:false,samples};
    const {x,y}=map.transform.locationCoordinate({lng:p.lon,lat:p.lat});
    if(!Number.isFinite(x+y))return {ok:false,samples};
    const proxies=tr.proxyCoords.filter(p=>contains(p,x,y));
    const sources=proxies.flatMap(p=>caches.flatMap(({source,cache})=>
      (tr.proxyToSource[p.key]?.[cache.id]||[]).filter(id=>contains(id,x,y)&&!!cache.getTile(id)?.texture)
        .map(id=>({source,z:id.canonical.z}))));
    samples.push({lon:p.lon,lat:p.lat,textured:sources.length>0,sources});
  }
  return {ok:samples.length>=2 && samples.every(p=>p.textured),samples};
}
export function terrainDepthEvidence(map,p,xy,z,local=false) {
  const state=depthState(map,local?p:undefined), {covered,ready,t}=state;
  const unknown={covered,visible:false,gap:null};
  if (!ready || !Number.isFinite(z) || !Number.isFinite(xy.x+xy.y) ||
      xy.x<0 || xy.y<0 || xy.x>=t.width || xy.y>=t.height) return unknown;
  const c=t.locationCoordinate({lng:p.lon,lat:p.lat});
  const x=c.x*t.worldSize,y=c.y*t.worldSize,m=t.projMatrix;
  const w=m[3]*x+m[7]*y+m[11]*z+m[15];
  const depth=(m[2]*x+m[6]*y+m[10]*z+m[14])/w;
  if (!(w>0) || !Number.isFinite(depth) || depth < -1 || depth > 1) return unknown;
  const surface=surfaceDepth(state,xy);
  const gap=depth-surface;
  return {covered,visible:gap<=.0005 && (!local || surface>-1 && surface<1),gap};
}
// Screen-point feature picking in SDK 2.15 raycasts the simplified DEM tree;
// at close zoom it can miss a visibly drawn road under the rider. Require a
// rendered route feature AND actual route/section ink in the current colour
// buffer near that pixel instead. Satellite/DEM coverage and occlusion remain
// separate mandatory gates. This reads the existing draw, not a second render.
export function renderedRoadEvidence(map,xy) {
  if (!map.queryRenderedFeatures({layers:['route']}).length) return false;
  return renderedRoadInk(map,xy);
}
function renderedRoadInk(map,xy) {
  const gl=map.painter?.context?.gl,t=map.transform;
  if (!gl || gl.isContextLost() || !Number.isFinite(xy.x+xy.y)) return false;
  const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight;
  const left=Math.max(0,Math.floor((xy.x-8)/t.width*width));
  const right=Math.min(width,Math.ceil((xy.x+8)/t.width*width));
  const bottom=Math.max(0,Math.floor((1-(xy.y+8)/t.height)*height));
  const top=Math.min(height,Math.ceil((1-(xy.y-8)/t.height)*height));
  if (!(right>left && top>bottom)) return false;
  const pixels=new Uint8Array((right-left)*(top-bottom)*4);
  const previous=gl.getParameter(gl.FRAMEBUFFER_BINDING);
  try {
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.readPixels(left,bottom,right-left,top-bottom,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  } finally { gl.bindFramebuffer(gl.FRAMEBUFFER,previous); }
  // Opaque #ff932e route or the #ffe097, .9-opacity selected-section over it.
  // Allow byte rounding only, not a broad satellite-colour/brightness heuristic.
  let ink=0;
  for(let i=0;i<pixels.length;i+=4) if (pixels[i]>=253 && pixels[i+3]>=253 &&
    (Math.abs(pixels[i+1]-147)<=2 && Math.abs(pixels[i+2]-46)<=2 ||
     Math.abs(pixels[i+1]-216)<=2 && Math.abs(pixels[i+2]-140)<=2)) ink++;
  return ink>=2;
}
// Stricter than "some road within eight pixels": the marker CENTER must be on
// the actual stroke. Return null for no ink/unknown, never coerce it to zero.
export function routeStrokeDistance(map,xy,inkPixels,radius=3) {
  const gl=map.painter?.context?.gl,t=map.transform;
  if(!gl||gl.isContextLost()||!Number.isFinite(xy.x+xy.y))return null;
  const sx=gl.drawingBufferWidth/t.width,sy=gl.drawingBufferHeight/t.height;
  const left=Math.max(0,Math.floor((xy.x-radius)*sx)),right=Math.min(gl.drawingBufferWidth,Math.ceil((xy.x+radius)*sx));
  const bottom=Math.max(0,Math.floor((t.height-xy.y-radius)*sy)),top=Math.min(gl.drawingBufferHeight,Math.ceil((t.height-xy.y+radius)*sy));
  const w=right-left,h=top-bottom;
  if(w<=0||h<=0)return null;
  const pixels=new Uint8Array(w*h*4),previous=gl.getParameter(gl.FRAMEBUFFER_BINDING);
  try {
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.readPixels(left,bottom,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  } finally {gl.bindFramebuffer(gl.FRAMEBUFFER,previous);}
  let nearest=Infinity;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
    const i=(y*w+x)*4;
    if(pixels[i]>=253&&pixels[i+3]>=253&&
      (Math.abs(pixels[i+1]-147)<=2&&Math.abs(pixels[i+2]-46)<=2||
       Math.abs(pixels[i+1]-216)<=2&&Math.abs(pixels[i+2]-140)<=2)) {
      const point={x:(left+x+.5)/sx,y:t.height-(bottom+y+.5)/sy};
      inkPixels?.push(point);
      nearest=Math.min(nearest,Math.hypot(point.x-xy.x,point.y-xy.y));
    }
  }
  return Number.isFinite(nearest)?nearest:null;
}
// HTTP success/queued tiles and the marker's delayed opacity alone are not
// paint evidence. Require current DEM bindings and actual rendered depth too.
export function markerOpacityReady(marker) {
  // Pinned SDK CSS transitions opacity for 200ms. Computed opacity can still
  // be 1 when the SDK has just changed its target to occluded/fogged. Reject
  // that target immediately, and also wait for the computed recovery to finish.
  const target=marker.style?.opacity;
  return (target===undefined || target==='' || Number(target)===1) &&
    Number(getComputedStyle(marker).opacity)===1;
}
export function frameEvidence(map, p, marker, container, imageryReady, mode='follow', retainedInk) {
  if (mode==='manual') {
    // Manual exploration proves the visible terrain, NOT an off-screen rider.
    // Require every current proxy's DEM binding and the existing whole-view
    // raster coverage gate, plus actual depth/DEM at a viewport sampling grid.
    // Unproject is only a ground sample here, never an inverse-rider/occlusion
    // test. No raw route elevation or route pixel is expected in this view.
    const state=depthState(map), imagery=imageryReady();
    let elevation=state.covered, depth=state.ready;
    if (state.ready) for(const x of [.05,.5,.95]) for(const y of [.05,.5,.95]) {
      const xy={x:x*state.t.width,y:y*state.t.height};
      const ground=map.unproject(xy), z=map.queryTerrainElevation(ground);
      elevation &&= Number.isFinite(z);
      const surface=surfaceDepth(state,xy);
      depth &&= Number.isFinite(surface) && surface>-1 && surface<1;
    }
    return {mode,imagery,elevation,depth,ok:imagery && elevation && depth};
  }
  const gps=[p.lon,p.lat], xy=map.project(gps), z=map.queryTerrainElevation(gps);
  const box=container.getBoundingClientRect(), dot=marker.getBoundingClientRect();
  const framed=Number.isFinite(xy.x+xy.y) &&
    Math.min(xy.x,xy.y,box.width-xy.x,box.height-xy.y)>=14 &&
    Math.min(dot.left-box.left,box.right-dot.right,dot.top-box.top,box.bottom-dot.bottom)>=2;
  const aligned=Math.hypot(dot.left+dot.width/2-box.left-xy.x,dot.top+dot.height/2-box.top-xy.y)<2;
  const depth=terrainDepthEvidence(map,p,xy,z);
  const elevation=depth.covered && Number.isFinite(z) && Math.abs(z-p.rawElevationM)<=300;
  const markerVisible=markerOpacityReady(marker);
  const clear=depth.visible && markerVisible;
  const center={x:dot.left+dot.width/2-box.left,y:dot.top+dot.height/2-box.top};
  const strokePixels=[];
  // Cache a bounded neighbourhood from this draw for a later owner marker
  // move. This extends sample coverage, NOT the <=1.5px acceptance tolerance.
  // Retained ink is captured only inside the actual render callback. A late
  // owner may remeasure against that draw while its transform/depth is intact,
  // never reread the unpreserved default colour buffer after composition.
  const nearest=retainedInk && Math.min(...retainedInk.map(p=>Math.hypot(p.x-center.x,p.y-center.y)));
  const strokeDistance=retainedInk ? (Number.isFinite(nearest)?nearest:null) :
    routeStrokeDistance(map,center,strokePixels,8);
  const road=strokeDistance!==null&&strokeDistance<=1.5&&
    (retainedInk ? retainedInk.filter(p=>Math.abs(p.x-xy.x)<=8 && Math.abs(p.y-xy.y)<=8).length>=2 &&
      map.queryRenderedFeatures({layers:['route']}).length>0 : renderedRoadEvidence(map,xy));
  return {mode,framed,aligned,elevation,clear,markerVisible,road,strokeDistance,strokePixels,depthGap:depth.gap,imagery:imageryReady(),
    ok:framed && aligned && elevation && clear && road && imageryReady()};
}
