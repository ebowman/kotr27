import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readRoutePack } from '../tools/route-pack.mjs';
import { createAnalysisStore } from '../js/trip-planner.mjs';
import { createAnalysisPlaybackRoute } from '../js/route-playback-adapters.mjs';
import { createRoutePlayback } from '../js/route-playback.mjs';
import { estimateRouteTime } from '../js/route-time.mjs';
import { positionAt } from '../js/route-analysis.mjs';
import { riderTerrainElevation, riderTerrainCeiling, riderRasterEvidence, createTerrainBudget, cameraTransition, rideViews, createVisibilityPitch, routeVisibilityPitch } from '../js/route-flyover.mjs';
import { cameraJobs, cameraPose, createRideCamera, createRoutePresentation, followBearing, shortestAngle, followMotion, officialFlyover, routeLine, routeBounds, frameEvidence, markerOpacityReady, routeStrokeDistance, terrainDepthEvidence, renderedRoadEvidence, terrainDetailLimits, flyoverLimits } from '../js/route-flyover.mjs';
import { createTerrainPresentationState, transitionTerrainPresentation, terrainPresentationTiming } from '../js/terrain-presentation-state.mjs';

test('camera distance is finite bounded state, independent of model and explicit route reset',()=>{
  const c=createRideCamera();
  assert.equal(c.zoom,12.6);
  assert.equal(c.setZoom(15),15);
  for (const invalid of [NaN,Infinity,-Infinity,undefined,null,'14'])
    assert.equal(c.setZoom(invalid),15);
  assert.equal(c.setZoom(999),16);
  assert.equal(c.setZoom(-999),10);
  c.reset();assert.equal(c.zoom,12.6);
  assert.equal(flyoverLimits.tileRequests,240);
  assert.equal(flyoverLimits.tileCache,32);
});

test('four shared viewpoints: distinct geometry, monotonic zoom, restrained orbit and no model writes',async()=>{
  const {pack}=await readRoutePack('.'),load=createAnalysisStore(pack,p=>readFile(p));
  assert.deepEqual(rideViews.map(([id])=>id),['chase','aerial','side','cinematic']);
  const camera=createRideCamera();
  for(const r of pack.catalog.routes) {
    const a=await load(r.id,r.currentRevisionId),distanceM=a.distanceM*.4;
    const s={identity:a.identity,distanceM,position:positionAt(a,distanceM),cameraMode:'follow'};
    const original=structuredClone(s),poses=[];
    for(const [view] of rideViews) {
      camera.setView(view);assert.equal(camera.view,view);
      const pose=cameraPose(a,s,{view,zoom:12.6});poses.push(pose);
      assert.ok([...pose.center,pose.zoom,pose.pitch,pose.bearing].every(Number.isFinite));
      let prior=0;
      for(let zoom=10;zoom<=16;zoom+=.5) {
        const z=cameraPose(a,s,{view,zoom}).zoom;
        assert.ok(z>prior && z>=10 && z<=16);prior=z;
      }
      if(view==='chase')assert.notDeepEqual(pose.center,[s.position.lon,s.position.lat]);
      if(view==='aerial')assert.equal(pose.bearing,0);
      if(view==='side') {
        const chase=cameraPose(a,s,{view:'chase',zoom:12.6});
        assert.ok(Math.abs(shortestAngle(chase.bearing,pose.bearing)-90)<1e-8);
      }
      if(view==='cinematic') {
        const chase=cameraPose(a,s,{view:'chase',zoom:12.6});
        assert.ok(shortestAngle(chase.bearing,pose.bearing)>=-47 &&
          shortestAngle(chase.bearing,pose.bearing)<=-23,'Restrained trailing-quarter composition, not spins');
      }
      assert.deepEqual(cameraPose(a,{...s,cameraMode:'overview'},{view}),
        cameraPose(a,{...s,cameraMode:'overview'}),'Viewpoint never replaces framing');
    }
    assert.equal(new Set(poses.map(p=>JSON.stringify(p))).size,4);
    assert.deepEqual(s,original);
    assert.equal(camera.zoom,12.6);
  }
});

test('camera transition moves directly without lift/dive, takes shortest yaw and starts at actual pose',()=>{
  const from={center:[11,45],zoom:16,pitch:20,bearing:170};
  const to={center:[11.001,45.001],zoom:14,pitch:55,bearing:-170};
  assert.deepEqual(cameraTransition(from,to,0),from);
  assert.notDeepEqual(cameraTransition(from,to,.2).center,from.center,'No near-ground lift phase');
  assert.equal(cameraTransition(from,to,.5).zoom,15);
  for(let t=0;t<=1;t+=.01) {
    const p=cameraTransition(from,to,t);
    const yaw=shortestAngle(from.bearing,p.bearing);
    assert.ok(yaw>=-1e-8 && yaw<=20+1e-8,'No full-circle spin');
    assert.ok(p.pitch>=20 && p.pitch<=55);
  }
  const applied=cameraTransition(from,to,.4),replacement={...to,zoom:15,bearing:90};
  assert.deepEqual(cameraTransition(applied,replacement,0),applied,'Rapid switch starts at applied intermediate pose');
  const end=cameraTransition(from,to,1);
  assert.deepEqual(end.center,to.center);assert.equal(end.zoom,to.zoom);
  assert.equal(shortestAngle(end.bearing,to.bearing),0);
  const reverse=cameraTransition(to,from,.8);
  assert.notDeepEqual(reverse.center,from.center,'No near-ground dive phase');
});

test('stale Rider and unsupported camera values explicitly fall back to Birds-eye',async()=>{
  const {pack}=await readRoutePack('.'),load=createAnalysisStore(pack,p=>readFile(p));
  const r=pack.catalog.routes[0],a=await load(r.id,r.currentRevisionId);
  const s={identity:a.identity,distanceM:0,position:positionAt(a,0),cameraMode:'follow'};
  const c=createRideCamera();
  assert.equal(c.view,'aerial');
  for(const value of ['rider','Rider','unknown','',null,undefined]) {
    c.setView('side');c.setZoom(15);c.setView(value);
    assert.equal(c.view,'aerial');assert.equal(c.zoom,15);
    assert.deepEqual(cameraPose(a,s,{view:value}),cameraPose(a,s,{view:'aerial'}));
  }
});

test('native rendering has no app pixel ceiling or global DPR override',async()=>{
  const source=await readFile(new URL('../js/route-terrain-view.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(source,/Object\.defineProperty\(window,'devicePixelRatio'|maxPixels|terrainPixelRatio/);
  assert.match(source,/new ResizeObserver\(safeResize\)/);
  assert.match(source,/map\.resize\(\)/);
});

test('terrain budget bounds unique coverage and reloads for one map lifetime, with no view-toggle reset',()=>{
  const aerial=createTerrainBudget();
  assert.equal(aerial.consume('metadata','Source'),true);
  assert.equal(aerial.requests,0);
  for(let i=0;i<240;i++)assert.equal(aerial.consume('same','Tile'),true);
  assert.equal(aerial.consume('same','Tile'),false);
  aerial.enableNativeDetail();
  assert.equal(aerial.consume('new','Tile'),false,'Exhaustion cannot be undone by changing view');
  for(const unique of [false,true]) {
    const b=createTerrainBudget();b.enableNativeDetail();
    const limit=unique?terrainDetailLimits.tileRequests:terrainDetailLimits.totalTileRequests;
    for(let i=0;i<limit;i++) {
      b.enableNativeDetail();
      assert.equal(b.consume(unique?String(i):'same','Tile'),true);
    }
    assert.equal(b.requests,limit);
    assert.equal(b.unique,unique?limit:1);
    assert.equal(b.consume('over','Tile'),false);
    const atLimit=[b.requests,b.unique];
    for(let i=0;i<100;i++)assert.equal(b.consume(String(i),'Tile'),false);
    assert.deepEqual([b.requests,b.unique],atLimit,'Failure cannot grow URL storage');
  }
  assert.equal(createTerrainBudget().consume('fresh-map','Tile'),true);
});

test('pinned current DEM read fails closed for absent, obsolete, wrong-source and ambiguous tiles',()=>{
  const source={id:'rider-dem',type:'raster-dem',url:'mapbox://mapbox.mapbox-terrain-dem-v1',maxzoom:14};
  const dem={uid:57,dim:512,get:(x,y)=>100+x+2*y};
  const tile={uid:57,dem,demTexture:{},needsDEMTextureUpload:false,uses:0,state:'loaded',hasData:()=>true,
    tileID:{wrap:0,canonical:{z:14,x:8192,y:8192}}};
  const cache={getSource:()=>source,_sourceLoaded:true,_tiles:{},_cache:{data:{a:[{value:tile}]}}};
  const map={queryTerrainElevation:()=>null,getTerrain:()=>({source:'rider-dem',exaggeration:1}),
    getSource:()=>source,painter:{terrain:{enabled:true,sourceCache:cache}}};
  const p=[.001,-.001],read=()=>riderTerrainElevation(map,p,'2.15.0');
  assert.ok(Number.isFinite(read().height));assert.equal(read().via,'current-source-tile');
  const before=JSON.stringify(cache._cache);read();assert.equal(JSON.stringify(cache._cache),before,'Read does not mutate cache');
  assert.equal(riderTerrainElevation(map,p,'3.0.0'),null);
  for(const [object,key,value] of [
    [map.painter.terrain,'enabled',false],[cache,'_sourceLoaded',false],[source,'maxzoom',13],
    [source,'url','mapbox://other'],[tile,'state','reloading'],[tile,'aborted',true],
    [tile,'uses',1],[tile,'demTexture',null],[tile,'needsDEMTextureUpload',true],
    [tile,'expirationTime',1],[dem,'uid',58],[dem,'dim',256],
    [tile.tileID.canonical,'x',8193],[tile.tileID.canonical,'z',13],
  ]) {
    const old=object[key];object[key]=value;
    assert.equal(read(),null,key);
    object[key]=old;
  }
  map.getSource=()=>({...source});assert.equal(read(),null,'Source instance replaced');
  map.getSource=()=>source;
  cache._tiles.a=tile;assert.equal(read(),null,'An active revision is never replaced with cached data');delete cache._tiles.a;
  cache._tiles.a=tile;tile.uses=1;tile.needsDEMTextureUpload=true;tile.demTexture=null;
  assert.equal(riderTerrainCeiling(map,p,'2.15.0').via,'loaded-source-ceiling');
  assert.equal(read(),null,'Pending upload is a safety ceiling, never current rendered proof');
  tile.state='loading';assert.equal(riderTerrainCeiling(map,p,'2.15.0'),null);
  tile.state='loaded';tile.uses=0;tile.needsDEMTextureUpload=false;tile.demTexture={};delete cache._tiles.a;
  cache._cache.data.b=[{value:tile}];assert.equal(read(),null,'Ambiguous revisions');delete cache._cache.data.b;
  cache._cache.data={};assert.equal(read(),null,'Absent tile');
  map.queryTerrainElevation=()=>321;
  assert.deepEqual(read(),{height:321,via:'public'},'Public numeric query remains authoritative');
});

test('forward imagery requires currently bound textures at depth-verified terrain, never empty sky pixels',()=>{
  const map=depthFixture({}),tile={texture:{}},id={key:'current',wrap:0,canonical:{z:0,x:0,y:0}};
  map.transform.locationCoordinate=p=>({x:p.lng,y:p.lat});
  const points=[{lon:.2,lat:.2,visible:true,covered:true},{lon:.5,lat:.5,visible:true,covered:true}];
  const tr=map.painter.terrain;tr.proxyCoords=[id];tr.proxyToSource={current:{sat:[id]}};
  map.getStyle=()=>({layers:[{type:'raster',source:'sat'}]});
  map.style={_getSourceCache:()=>({id:'sat',getTile:()=>tile})};
  const check=()=>riderRasterEvidence(map,points);
  assert.equal(check().ok,true);
  assert.equal(check().samples.length,2);
  assert.ok(check().samples.every(s=>s.textured));
  tr.proxyCoords.push({key:'behind',canonical:{z:0,x:1,y:0}});
  assert.equal(check().ok,true,'Unseen selected proxy is not a visible imagery hole');
  tile.texture=null;assert.equal(check().ok,false,'No texture at actual visible surface');
  tile.texture={};tr.proxyToSource.current.sat=[];
  assert.equal(check().ok,false,'Loaded but unbound tile is not current coverage');
  tr.proxyToSource.current.sat=[id];
  points[0].visible=false;assert.equal(check().ok,false,'Occluded/missing depth is not a raster sample');
  points[0].visible=true;points[0].covered=false;assert.equal(check().ok,false);
  points[0].covered=true;points[0].lon=NaN;assert.equal(check().ok,false);
  assert.equal(riderRasterEvidence(map,[]).ok,false,'Empty/sky pixels never become terrain evidence');
});

// Deterministic packed-depth fixture. Real GPU terrain/ridge coverage is tested
// separately in route-flyover-browser, never inferred from this fixture.
function depthFixture(map) {
  let bound=null;
  const gl={FRAMEBUFFER:1,FRAMEBUFFER_BINDING:2,RGBA:3,UNSIGNED_BYTE:4,
    isContextLost:()=>false,getParameter:()=>bound,bindFramebuffer:(_,value)=>{bound=value;},
    drawingBufferWidth:200,drawingBufferHeight:200,
    readPixels:(_x,_y,_w,_h,_format,_type,pixels)=>{
      if (bound===null) {
        for(let i=0;i<pixels.length;i+=4)pixels.set(map.road===false ? [40,130,80,255] : [255,147,46,255],i);
      } else pixels.set([0,0,0,map.clear===false ? 102 : 128]);
    }};
  map.transform={width:200,height:200,worldSize:1,projection:{name:'mercator'},
    locationCoordinate:()=>({x:0,y:0}),projMatrix:[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1]};
  map.painter={width:200,height:200,context:{gl},terrain:{
    proxyCoords:[{key:'current'}],terrainTileForTile:{current:{dem:{}}},
    _depthFBO:{width:200,height:200,framebuffer:{}}}};
  return map;
}

// Spatial colour buffer: readPixels crops real fixture pixels, rather than
// painting orange wherever the implementation happens to request a sample.
// Packed terrain depth still comes from depthFixture; this is not GPU evidence.
function nativeColourFixture(map,{dpr=1,ink=(x)=>Math.abs(x-100)<=.5,
  colour=[255,147,46,255]}={}) {
  const gl=map.painter.context.gl,readDepth=gl.readPixels;
  const width=gl.drawingBufferWidth=Math.round(map.transform.width*dpr);
  const height=gl.drawingBufferHeight=Math.round(map.transform.height*dpr);
  const buffer=new Uint8Array(width*height*4),reads=[];
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)
    buffer.set(ink((x+.5)/dpr,map.transform.height-(y+.5)/dpr)?
      colour:[40,130,80,255],(y*width+x)*4);
  gl.readPixels=(x,y,w,h,format,type,pixels)=>{
    if(gl.getParameter(gl.FRAMEBUFFER_BINDING)!==null)
      return readDepth(x,y,w,h,format,type,pixels);
    assert.ok(x>=0&&y>=0&&x+w<=width&&y+h<=height,'Read stays inside the native buffer');
    reads.push({x,y,w,h});
    for(let row=0;row<h;row++)
      pixels.set(buffer.subarray(((y+row)*width+x)*4,((y+row)*width+x+w)*4),row*w*4);
  };
  return {reads};
}

test('bounded stroke cache clips native DPR2.5 edges without extending ink or ordinary reads',()=>{
  for(const center of [{x:.2,y:.2},{x:199.8,y:199.8}]) {
    const map=depthFixture({});
    const {reads}=nativeColourFixture(map,{dpr:2.5,ink:(_x,y)=>Math.abs(y-center.y)<.1});
    const pixels=[];
    assert.ok(routeStrokeDistance(map,center,pixels,8)<1e-10);
    assert.ok(pixels.every(p=>p.x>0&&p.x<200&&p.y>0&&p.y<200));
    assert.ok(reads[0].w<=41&&reads[0].h<=41,'Eight CSS pixels, with native rounding only');
    const target={x:center.x<100?6.2:193.8,y:center.y};
    assert.ok(pixels.some(p=>Math.hypot(p.x-target.x,p.y-target.y)<1e-10));
    const local=[];
    routeStrokeDistance(map,center,local);
    assert.ok(!local.some(p=>Math.hypot(p.x-target.x,p.y-target.y)<=1.5),
      'Default callers still sample only +/-3 CSSpx');
  }
  for(const colour of [[255,147,46,252],[255,150,46,255],[252,147,46,255]]) {
    const map=depthFixture({});
    nativeColourFixture(map,{dpr:2.5,colour});
    const pixels=[];
    assert.equal(routeStrokeDistance(map,{x:100,y:100},pixels,8),null);
    assert.deepEqual(pixels,[],'Wider cache does not relax colour/alpha or fabricate ink');
  }
});

test('all actual approved routes: camera jobs at start, steepest, bends, middle and finish preserve every shared projection',async()=>{
  const {pack}=await readRoutePack('.');
  const load=createAnalysisStore(pack,path=>readFile(path));
  for (const r of pack.catalog.routes) {
    const a=await load(r.id,r.currentRevisionId), estimate=estimateRouteTime(a);
    const c=createRoutePlayback({loadRoute:()=>createAnalysisPlaybackRoute(a,{estimate})});
    await c.selectRoute({routeId:r.id,revisionId:r.currentRevisionId});
    const steep=a.windows.reduce((p,w)=>Math.abs(w.gradePercent)>Math.abs(p.gradePercent) ? w : p);
    const distances=[0,steep.startM,a.distanceM*.25,a.distanceM*.5,a.distanceM*.9,a.distanceM];
    for (const d of distances) {
      const before=c.seekDistance(d);
      for (const [mode] of cameraJobs) {
        c.seekDistance(d);
        const after=c.setCameraMode(mode), pose=cameraPose(a,after);
        for (const key of ['distanceM','position','estimatedRide','recordedClock']) assert.deepEqual(after[key],before[key]);
        assert.deepEqual(pose.center,[before.position.lon,before.position.lat]);
        assert.ok(Object.values(pose).flat().every(Number.isFinite));
        assert.ok(pose.pitch<=flyoverLimits.maxPitch && pose.zoom<=flyoverLimits.maxZoom);
        assert.equal(c.play({preserveCamera:true}).cameraMode,mode);
        c.pause();
      }
    }
    if (r.name.startsWith('D4S')) assert.equal(c.getSnapshot().estimatedRide.status,'unavailable');
    const line=routeLine(a), bounds=routeBounds(a);
    assert.ok(line.length<=flyoverLimits.vertices);
    assert.deepEqual(line[0],[a.points[0].lon,a.points[0].lat]);
    assert.deepEqual(line.at(-1),[a.points.at(-1).lon,a.points.at(-1).lat]);
    assert.ok(line.every(([x,y])=>x>=bounds[0][0] && x<=bounds[1][0] && y>=bounds[0][1] && y<=bounds[1][1]));
    for(let i=0;i<a.points.length-1;i+=17) {
      const block=Math.floor(i/flyoverLimits.detailStep)*flyoverLimits.detailStep;
      const detail=routeLine(a,block);
      assert.ok(detail.length<=flyoverLimits.vertices,'Near detail never expands the vertex budget');
      // Consecutive source segments under the rider survive, not a shortcut
      // which merely happens to be within the 8px road check at aerial zoom.
      assert.ok(detail.some((p,j)=>p[0]===a.points[i].lon && p[1]===a.points[i].lat &&
        detail[j+1]?.[0]===a.points[i+1].lon && detail[j+1]?.[1]===a.points[i+1].lat),
      'Preserve the segment in source order, including routes that revisit a coordinate');
      assert.deepEqual(detail[0],line[0]);assert.deepEqual(detail.at(-1),line.at(-1));
    }
    const resolved={bundle:{route:r,revision:r.revisions[0]},profile:a,state:{area:'explore',view:'flyover'}};
    assert.equal(officialFlyover(resolved),true);
    assert.equal(officialFlyover({...resolved,bundle:{...resolved.bundle,route:{...r,kind:'local'}}}),false);
    assert.equal(officialFlyover({...resolved,profile:{...a,status:'unsupported'}}),false);
    assert.equal(officialFlyover({...resolved,bundle:{...resolved.bundle,revision:{id:'stale'}}}),false);
    assert.throws(()=>cameraPose(a,{...c.getSnapshot(),identity:{...a.identity,geometrySha256:'stale'}}));
  }
});

test('actual paint gate rejects missing imagery/elevation, rider occlusion, stale registration and absent route',()=>{
  const p={lon:11,lat:45,rawElevationM:100}, box={left:0,top:0,right:200,bottom:200,width:200,height:200};
  const dot={left:89,top:89,right:111,bottom:111,width:22,height:22};
  const map=depthFixture({project:()=>({x:100,y:100}),queryTerrainElevation:()=>100,
    unproject:()=>{throw Error('Approximate inverse picks are not visibility proof');},queryRenderedFeatures:()=>[{}]});
  const marker={getBoundingClientRect:()=>dot},container={getBoundingClientRect:()=>box};
  const old=globalThis.getComputedStyle;globalThis.getComputedStyle=()=>({opacity:1});
  try {
    assert.equal(frameEvidence(map,p,marker,container,()=>true).ok,true);
    assert.equal(frameEvidence(map,p,marker,container,()=>true,'follow',[{x:100,y:100}]).road,false,
      'Retained ink keeps the existing at-least-two-native-pixels gate');
    assert.equal(frameEvidence(map,p,marker,container,()=>true,'follow',
      [{x:100,y:100},{x:100.4,y:100}]).ok,true);
    assert.equal(frameEvidence(map,p,marker,container,()=>false).ok,false);
    for (const change of [
      {queryTerrainElevation:()=>null},{queryTerrainElevation:()=>999},
      {painter:depthFixture({clear:false}).painter},{project:()=>({x:-1,y:100})},{painter:null},
      {queryRenderedFeatures:()=>[]},
    ]) assert.equal(frameEvidence({...map,...change},p,marker,container,()=>true).ok,false);
    globalThis.getComputedStyle=()=>({opacity:.2});
    assert.equal(frameEvidence(map,p,marker,container,()=>true).ok,false);
  } finally {globalThis.getComputedStyle=old;}
});

test('road evidence requires actual current route ink, not an inverse pick or a feature elsewhere',()=>{
  const map=depthFixture({queryRenderedFeatures:()=>[{}]}),xy={x:100,y:100};
  assert.equal(renderedRoadEvidence(map,xy),true);
  map.road=false;
  assert.equal(renderedRoadEvidence(map,xy),false,'A feature plus satellite pixels is not a painted road');
  map.road=true;
  map.queryRenderedFeatures=()=>[];
  assert.equal(renderedRoadEvidence(map,xy),false,'Orange pixels without a rendered route feature fail');
  map.queryRenderedFeatures=()=>[{}];
  const gl=map.painter.context.gl,prior={};
  gl.bindFramebuffer(gl.FRAMEBUFFER,prior);
  gl.readPixels=(_x,_y,_w,_h,_f,_t,pixels)=>{
    for(let i=0;i<pixels.length;i+=4)pixels.set([255,216,141,255],i);
  };
  assert.equal(renderedRoadEvidence(map,xy),true,'Current selected-section over route ink');
  assert.equal(gl.getParameter(),prior,'Colour read restores framebuffer too');
  gl.readPixels=()=>{throw Error('colour read failure');};
  assert.throws(()=>renderedRoadEvidence(map,xy),/colour read failure/);
  assert.equal(gl.getParameter(),prior);
});

test('rendered depth rejects occlusion, missing/unbound DEM, stale depth and preserves framebuffer binding',()=>{
  const map=depthFixture({}),p={lon:11,lat:45},xy={x:100,y:100};
  assert.equal(terrainDepthEvidence(map,p,xy,100).visible,true);
  assert.equal(map.painter.context.gl.getParameter(),null,'Read restores GL state');
  map.clear=false;
  const blocked=terrainDepthEvidence(map,p,xy,100);
  assert.equal(blocked.visible,false);
  assert.ok(blocked.gap>.0005,'Foreground depth, not inverse ground-coordinate discrepancy, blocks');
  map.clear=true;
  assert.equal(terrainDepthEvidence(map,p,xy,null).visible,false);
  const dem=map.painter.terrain.terrainTileForTile.current.dem;
  delete map.painter.terrain.terrainTileForTile.current.dem;
  assert.equal(terrainDepthEvidence(map,p,xy,100).covered,false,'A numeric rider elevation cannot cover an unbound foreground region');
  map.painter.terrain.terrainTileForTile.current.dem=dem;
  map.painter.terrain._depthFBO.width=100;
  assert.equal(terrainDepthEvidence(map,p,xy,100).visible,false,'Stale resize depth is unknown');
  map.painter.terrain._depthFBO.width=200;
  for(const [surface,visible] of [[-.00049,true],[-.00051,false]]){
    map.painter.context.gl.readPixels=(_x,_y,_w,_h,_format,_type,pixels)=>{
      let value=(surface+1)/2;
      for(let i=3;i>=0;i--){value*=255;pixels[i]=Math.floor(value);value-=pixels[i];}
    };
    assert.equal(terrainDepthEvidence(map,p,xy,100).visible,visible,'Exactly the pinned SDK .0005 NDC bias');
  }
  map.painter.context.gl.readPixels=()=>{throw Error('readback failure');};
  assert.throws(()=>terrainDepthEvidence(map,p,xy,100),/readback/);
  assert.equal(map.painter.context.gl.getParameter(),null,'Failed reads also restore GL state');
});

test('fractional-DPR depth allocation accepts SDK ceiling sizes but rejects genuinely stale dimensions',()=>{
  const map=depthFixture({}),p={lon:11,lat:45};
  for(const [width,height,dpr] of [[375,812,1.25],[375,813,1.25],[375,813,1.5],[1440,900,1]]){
    map.transform.width=width;map.transform.height=height;
    map.painter.width=width*dpr;map.painter.height=height*dpr;
    const fbo=map.painter.terrain._depthFBO;
    fbo.width=Math.ceil(map.painter.width);fbo.height=Math.ceil(map.painter.height);
    const xy={x:width/2,y:height/2};
    assert.equal(terrainDepthEvidence(map,p,xy,100).visible,true,`${width}x${height} DPR ${dpr}`);
    for(const axis of ['width','height']){
      const current=fbo[axis];
      for(const stale of [current-1,current+1]){
        fbo[axis]=stale;
        assert.equal(terrainDepthEvidence(map,p,xy,100).visible,false,`Stale ${axis} ${stale}`);
        assert.equal(terrainDepthEvidence(map,p,xy,100).gap,null);
      }
      fbo[axis]=current;
    }
    map.clear=false;
    assert.equal(terrainDepthEvidence(map,p,xy,100).visible,false,'Fractional DPR does not excuse occlusion');
    map.clear=true;
    assert.equal(terrainDepthEvidence(map,p,xy,null).visible,false,'Missing DEM remains unknown');
  }
});

test('manual proof verifies viewport resources without asserting rider framing, road or occlusion',()=>{
  const map=depthFixture({unproject:xy=>({lng:xy.x,lat:xy.y}),queryTerrainElevation:()=>100});
  const check=()=>frameEvidence(map,null,null,null,()=>true,'manual');
  assert.deepEqual(check(),{mode:'manual',imagery:true,elevation:true,depth:true,ok:true});
  assert.equal(frameEvidence(map,null,null,null,()=>false,'manual').ok,false);
  map.queryTerrainElevation=p=>p.lng===10?null:100;
  assert.equal(check().elevation,false,'One missing viewport DEM sample fails');
  map.queryTerrainElevation=()=>100;
  delete map.painter.terrain.terrainTileForTile.current.dem;
  assert.equal(check().ok,false,'All current viewport proxy regions need DEM');
  map.painter.terrain.terrainTileForTile.current.dem={};
  map.painter.terrain._depthFBO.width--;
  assert.equal(check().depth,false,'Stale depth fails in manual too');
  map.painter.terrain._depthFBO.width++;
  map.painter.context.gl.isContextLost=()=>true;
  assert.equal(check().depth,false);
  map.painter.context.gl.isContextLost=()=>false;
  map.painter.context.gl.readPixels=(_x,_y,_w,_h,_f,_t,pixels)=>pixels.fill(255);
  assert.equal(check().depth,false,'Clear/empty depth is not terrain');
  map.painter.context.gl.readPixels=()=>{throw Error('GPU readback failure');};
  assert.throws(check,/GPU readback/);
});

test('follow yaw uses broad actual Grappa context and bounded shortest-angle turns',async()=>{
  assert.equal(shortestAngle(179,-179),2);
  assert.equal(shortestAngle(-179,179),-2);
  assert.equal(followBearing(-179,179,200),181);
  assert.equal(followBearing(179,-179,200),-181);
  assert.equal(followBearing(120,0,10000),3,'Suspension never accumulates a large turn');
  assert.equal(followBearing(120,0,0),0,'No elapsed update means no autonomous rotation');
  assert.equal(followBearing(-90,undefined,0),-90,'Explicit reset starts at selected context');
  const {pack}=await readRoutePack('.');
  const route=pack.catalog.routes.find(r=>r.id==='rwgps-57873019');
  const a=await createAnalysisStore(pack,path=>readFile(path))(route.id,route.currentRevisionId);
  let priorLocal,priorTarget,bearing,localMax=0,targetTravel=0,localTravel=0,smoothedMax=0;
  for(let distanceM=0;distanceM<=a.distanceM;distanceM+=a.distanceM/450) {
    const snapshot={identity:a.identity,position:positionAt(a,distanceM),distanceM,cameraMode:'follow'};
    const pose=cameraPose(a,snapshot);
    const local=cameraPose(a,{...snapshot,cameraMode:'side'}).bearing-90;
    const next=followBearing(pose.bearing,bearing,200);
    assert.deepEqual(pose.center,[snapshot.position.lon,snapshot.position.lat]);
    if(bearing!==undefined)smoothedMax=Math.max(smoothedMax,Math.abs(shortestAngle(bearing,next)));
    if(priorLocal!==undefined){
      const step=Math.abs(shortestAngle(priorLocal,local));
      localMax=Math.max(localMax,step);localTravel+=step;
      targetTravel+=Math.abs(shortestAngle(priorTarget,pose.bearing));
    }
    bearing=next;priorLocal=local;priorTarget=pose.bearing;
  }
  assert.ok(localMax>90,'Actual route contains abrupt local hairpin heading changes');
  assert.ok(targetTravel<localTravel/2,'Broad context materially reduces route tangent coupling');
  assert.ok(smoothedMax<=followMotion.yawDegreesPerSecond*.2+1e-9);
  console.log('Actual Grappa yaw regression:',{localMax,localTravel,targetTravel,smoothedMax});
});

// Execute the actual adapter with a deterministic SDK/clock, retaining the real
// camera and frame-proof functions. This is lifecycle evidence, not map imagery.
async function terrainFixture({initialView='aerial',loadDelay=0,load=true,
  ceiling=()=>null,reducedMotion=false,presets=true,withFallback=false,acceptSurface=()=>true,
  nativePixels,scheduled=false,dynamicMarkers=false}={}) {
  const source=(await readFile(new URL('../js/route-terrain-view.mjs',import.meta.url),'utf8'))
    .replace(/^import .*;\n/gm,'')
    .replace(/await import\('[^']+'\);/g,'')
    .replace('export async function mountRouteTerrain','async function mountRouteTerrain');
  let now=0, map, visibility='hidden', manualCalls=0,markerShift=0,markerShiftY=0,nativeColour,delayDOM=false;
  const timers=new Map(), frames=new Map(), tasks=new Map(), observers=new Set(), elements=[], transitions=[], statuses=[], poses=[], presented=[], surfaces=[], diagnostics=[];
  const surface={events:new Map(),addEventListener(name,fn){this.events.set(name,fn);},
    removeEventListener(name,fn){assert.equal(this.events.get(name),fn);this.events.delete(name);}};
  const box={left:0,top:0,right:200,bottom:200,width:200,height:200};
  const container={clientWidth:200,clientHeight:200,dataset:{},
    getBoundingClientRect:()=>box,
    style:{get visibility(){return visibility;},set visibility(v){
      if(v!==visibility)transitions.push(v);visibility=v;
    }}};
  class FixtureMap {
    events={}; imagery=true; elevation=100; clear=true; road=true; removed=0; fits=0;
    sources=new Map(); layers=new Map(); listens=0;
    constructor(options){this.options=options;map=this;depthFixture(this);
      if(nativePixels)nativeColour=nativeColourFixture(this,nativePixels);}
    on(name,fn){this.events[name]=fn;this.listens++;}
    once(name,fn){this.on(name,fn);}
    emit(name,e={}){
      if(name==='render')for(const [id,fn] of [...tasks]){tasks.delete(id);fn();}
      this.events[name]?.({type:name,...e});
    }
    addControl(){} setTerrain(){} triggerRepaint(){} resize(){}
    addSource(id,source){this.sources.set(id,{...source,setData(data){this.data=data;},serialize:()=>source});}
    removeSource(id){this.sources.delete(id);}
    addLayer(layer){this.layers.set(layer.id,layer);}
    removeLayer(id){this.layers.delete(id);}
    // SDK lifecycle stubs exercise the real adapter, not a GPU render proof.
    scrollZoom={enabled:true,enable(){this.enabled=true;},disable(){this.enabled=false;}};touchZoomRotate=this.scrollZoom;
    doubleClickZoom=this.scrollZoom;keyboard=this.scrollZoom;
    setMaxZoom(){} setMaxPitch(){} getLayer(id){return this.layers.get(id);}
    getStyle(){return {layers:[]};}
    getSource(id){return this.sources.get(id)??{serialize:()=>({tiles:[],tileSize:256,url:'mapbox://mapbox.satellite'})};}
    getCanvasContainer(){return surface;}
    getCanvas(){return {width:200,height:200};}
    zooming=false;zoom=12.6;
    isZooming(){return this.zooming;} getZoom(){return this.zoom;}
    stop(){this.zooming=false;}
    jumpTo(pose){poses.push({at:now,...pose});if(pose.center)this.center=pose.center;if(pose.pitch!==undefined)this.pitch=pose.pitch;if(pose.zoom!==undefined)this.zoom=pose.zoom;if(pose.bearing!==undefined)this.bearing=pose.bearing;}
    getPitch(){return this.pitch??45;} fitBounds(){this.fits++;}
    getCenter(){return {toArray:()=>this.center};} getBearing(){return this.bearing??0;}
    project(gps){return {x:100+(dynamicMarkers && Array.isArray(gps)?(gps[0]-11)*10000:0),y:100};}
    queryTerrainElevation(){return this.elevation;}
    getFreeCameraOptions(){return {position:{
      toLngLat:()=>({lng:this.center[0],lat:this.center[1]}),toAltitude:()=>1000}};}
    unproject(){return {lng:this.center[0]+(this.clear?0:.01),lat:this.center[1]};}
    queryRenderedFeatures(){return this.road?[{}]:[];}
    remove(){this.removed++;}
  }
  class Marker {
    constructor({element}){this.element=element;}
    setLngLat(gps){this.pos=map.project(gps);return this;}
    _updateDOM(){if(dynamicMarkers && !delayDOM)this.element.point=this.pos;}
    addTo(){return this;} remove(){}
  }
  const gl={Map:FixtureMap,Marker,NavigationControl:class {},supported:()=>true,maxParallelImageRequests:16};
  const window={mapboxgl:gl,KOTR_CONFIG:{MAPBOX_TOKEN:'fixture'},
    events:{},addEventListener(name,fn){this.events[name]=fn;},
    removeEventListener(name){delete this.events[name];},
    matchMedia:()=>({matches:reducedMotion}),
    kotrTerrainTools:{loadSDK:async()=>true,rasterCoverage:m=>()=>m.imagery}};
  const document={hidden:false,timeline:{currentTime:0},
    events:{},addEventListener(name,fn){this.events[name]=fn;},
    removeEventListener(name){delete this.events[name];},createElement:()=>{
      const element={style:{},dataset:{},point:{x:100,y:100},setAttribute(){},
        getBoundingClientRect:()=>({left:element.point.x-10+markerShift,top:90+markerShiftY,
          right:element.point.x+10+markerShift,bottom:110+markerShiftY,width:20,height:20})};
      elements.push(element);return element;
    }};
  if(scheduled) {
    FixtureMap.prototype._requestRenderFrame=fn=>{const id=++nextTimer;tasks.set(id,fn);return id;};
    FixtureMap.prototype._cancelRenderFrame=id=>tasks.delete(id);
  }
  const withStyle=fn=>(...args)=>{
    const old=globalThis.getComputedStyle;
    globalThis.getComputedStyle=element=>({opacity:element.computedOpacity??element.style.opacity??1,visibility:element.style.visibility});
    try {return fn(...args);} finally {globalThis.getComputedStyle=old;}
  };
  let nextTimer=0;
  const mount=new Function('window','document','devicePixelRatio','performance','setTimeout','clearTimeout',
    'cameraPose','createRideCamera','followBearing','routeBounds','routeLine','frameEvidence','limits',
    'createRoutePresentation','requestAnimationFrame','cancelAnimationFrame','terrainDetailLimits','createTerrainBudget',
    'riderTerrainCeiling','cameraTransition','createVisibilityPitch','routeVisibilityPitch',
    'createTerrainPresentationState','transitionTerrainPresentation','terrainPresentationTiming',
    'markerOpacityReady',
    'MutationObserver',
    source+'\nreturn mountRouteTerrain;')(window,document,nativePixels?.dpr??1,{now:()=>now},
    (fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,at:now+ms});return id;},
    id=>timers.delete(id),cameraPose,createRideCamera,followBearing,routeBounds,routeLine,withStyle(frameEvidence),flyoverLimits,
    createRoutePresentation,fn=>{const id=++nextTimer;frames.set(id,fn);return id;},id=>frames.delete(id),terrainDetailLimits,createTerrainBudget,
    ceiling,cameraTransition,createVisibilityPitch,routeVisibilityPitch,
    createTerrainPresentationState,transitionTerrainPresentation,terrainPresentationTiming,
    withStyle(markerOpacityReady),
    class {constructor(fn){this.fn=fn;} observe(){observers.add(this);} disconnect(){observers.delete(this);}});
  const identity={routeId:'test',revisionId:'test',geometrySha256:'test'};
  const position={lon:11,lat:45,rawElevationM:100,elevationM:100,distanceM:0};
  const analysis={identity,status:'supported',distanceM:100,
    points:[position,{...position,lon:11.001,distanceM:100}],
    windows:[{startM:0,endM:100,startElevationM:100,endElevationM:100}],
    chapters:[{id:'one',startM:0,endM:100}]};
  const snapshot={identity,position:positionAt(analysis,0),distanceM:0,phase:'playing',cameraMode:'follow'};
  const controller=new AbortController();
  const camera=createRideCamera();
  camera.setView(initialView);
  const handle=await mount({container,analysis,snapshot,camera,presets,signal:controller.signal,
    onDiagnostic:(type,data)=>diagnostics.push({type,data,removed:map?.removed??0}),
    onSurface:withFallback?s=>{surfaces.push(s);return acceptSurface(s);}:undefined,
    onPresent:s=>presented.push(s),
    onStatus:(state,message)=>statuses.push({state,message}),onManual(){manualCalls++;}});
  now=loadDelay;if(load)map.emit('style.load');
  return {map,handle,camera,container,statuses,transitions,controller,gl,snapshot,timers,frames,poses,presented,surfaces,analysis,document,window,surface,diagnostics,
    nativeColour,elements,tasks,observers,mutations(){for(const observer of observers)observer.fn();},
    delayDOM(value){delayDOM=value;},
    elapse(ms){now+=ms;},
    shiftMarker(value,y=0){markerShift=value;markerShiftY=y;},
    manualCalls:()=>manualCalls,
    async replace(){
      const handle=await mount({container,analysis,snapshot,signal:new AbortController().signal,
        onStatus:(state,message)=>statuses.push({state,message}),onManual(){manualCalls++;}});
      map.emit('style.load');return {map,handle};
    },
    advance(ms){now+=ms;if(document.timeline)document.timeline.currentTime=now;
      for(const [id,t] of [...timers])if(t.at<=now){timers.delete(id);t.fn();}
      for(const [id,fn] of [...frames]){frames.delete(id);fn(now);}}};
}

test('hidden owner flush retains latest exact snapshot without work; sparse presentation resumes at that target',async()=>{
  let owner;
  const f=await terrainFixture({withFallback:true,acceptSurface:({snapshot:s})=>!owner || s===owner});
  const target=distanceM=>({...f.snapshot,distanceM,position:positionAt(f.analysis,distanceM)});
  f.map.emit('render');
  f.advance(100);f.handle.update(target(10)); // A sparse target is not yet fully presented.
  const poses=f.poses.length,presented=f.presented.length,surfaces=f.surfaces.length;
  let work=0;
  f.map.triggerRepaint=()=>work++;
  for(const source of f.map.sources.values())source.setData=()=>work++;
  f.document.hidden=true;
  // Owner listener runs first and publishes its authoritative paused clock.
  owner={...target(12.3456789),phase:'paused',clock:{elapsedSeconds:3.25}};
  f.handle.update(owner);
  f.document.events.visibilitychange();
  owner={...target(13.000001),phase:'paused',clock:{elapsedSeconds:3.5}};
  f.handle.update(owner);
  for(const key of ['geometrySha256','revisionId','routeId'])
    f.handle.update({...target(90),identity:{...f.snapshot.identity,[key]:'wrong'}},true,{pitch:60});
  f.handle.update({...target(90),position:null},true,{pitch:60});
  // Queued SDK events must not overwrite the deferred owner with last paint.
  f.map.emit('zoomend');f.document.events.mouseup();
  f.advance(100);
  assert.equal(f.poses.length,poses);assert.equal(f.presented.length,presented);
  assert.equal(f.surfaces.length,surfaces);assert.equal(work,0);assert.equal(f.frames.size,0);
  f.document.hidden=false;f.document.events.visibilitychange();f.map.emit('render');
  assert.equal(f.map.removed,0);
  assert.equal(f.presented.at(-1),owner);
  assert.equal(f.container.dataset.surface,'terrain','Hidden resume is not a new surface transition');
  assert.equal(JSON.parse(f.container.dataset.frame).distanceM,owner.distanceM);
  assert.equal(JSON.parse(f.container.dataset.frame).current,true);
  f.handle.dispose();
  // Even a still-playing sparse owner must flush rather than interpolate from
  // pre-hide state on a short hide (inside the ordinary interpolation window).
  const sparse=await terrainFixture();
  sparse.advance(100);sparse.document.hidden=true;
  sparse.document.events.visibilitychange();
  const latest={...sparse.snapshot,distanceM:20,position:positionAt(sparse.analysis,20)};
  sparse.handle.update(latest);sparse.advance(100);
  sparse.document.hidden=false;sparse.document.events.visibilitychange();
  assert.equal(sparse.presented.at(-1),latest);assert.equal(sparse.frames.size,0);
  sparse.handle.dispose();
});

test('hidden manual updates preserve inspection; deferred force, mode reset and latest options survive show',async()=>{
  const f=await terrainFixture({presets:false});
  const paused={...f.snapshot,phase:'paused'};
  f.handle.update(paused);f.map.emit('dragstart',{originalEvent:{}});
  const poses=f.poses.length;
  f.document.hidden=true;f.document.events.visibilitychange();
  f.handle.update({...paused,distanceM:10,position:positionAt(f.analysis,10)});
  f.document.hidden=false;f.document.events.visibilitychange();
  assert.equal(f.poses.length,poses);assert.equal(JSON.parse(f.container.dataset.pose).manual,true);
  f.document.hidden=true;f.document.events.visibilitychange();
  f.handle.update(paused,true,{pitch:35});
  f.handle.update(paused,false,{pitch:40});
  f.document.hidden=false;f.document.events.visibilitychange();
  assert.equal(JSON.parse(f.container.dataset.pose).manual,false);
  assert.equal(f.poses.at(-1).pitch,40,'Latest options and earlier explicit Return are retained');
  f.document.hidden=true;f.document.events.visibilitychange();
  f.handle.update({...paused,cameraMode:'overview'});
  f.document.hidden=false;f.document.events.visibilitychange();
  assert.equal(f.map.fits,1,'Compare deferred mode with last paint, not itself');
  f.handle.dispose();
});

test('hidden initial readiness, clear/rebind and abort cannot replay another binding or resurrect a handle',async()=>{
  const f=await terrainFixture({load:false});
  f.document.hidden=true;
  const latest={...f.snapshot,phase:'paused',distanceM:25,position:positionAt(f.analysis,25)};
  f.handle.update(latest);
  f.map.emit('style.load');
  assert.equal(f.poses.length,0);assert.equal(f.presented.length,0);
  f.document.hidden=false;f.document.events.visibilitychange();
  assert.equal(f.presented.at(-1),latest,'Style readiness cannot overwrite pre-load owner updates');
  f.document.hidden=true;f.document.events.visibilitychange();
  f.handle.update({...latest,distanceM:50,position:positionAt(f.analysis,50)},true);
  f.handle.clearRoute();
  f.handle.update(latest,true);
  const identity={...f.analysis.identity,geometrySha256:'B'};
  const next={...f.snapshot,identity,position:{...f.snapshot.position,identity},phase:'paused'};
  const presented=[];
  assert.equal(f.handle.bindRoute({analysis:{...f.analysis,identity},snapshot:next,
    onPresent:s=>presented.push(s),onManual:()=>{}}),true);
  f.handle.update(latest,true);
  f.document.hidden=false;f.document.events.visibilitychange();
  assert.deepEqual(presented,[next]);
  assert.equal(JSON.parse(f.container.dataset.pose).distanceM,0);
  f.document.hidden=true;f.document.events.visibilitychange();
  f.handle.update({...next,distanceM:30,position:positionAt({...f.analysis,identity},30)},true);
  const show=f.document.events.visibilitychange,poses=f.poses.length;
  f.controller.abort();
  f.document.hidden=false;show();f.handle.update(next,true);f.advance(20000);
  assert.equal(f.poses.length,poses);assert.equal(f.map.removed,1);
  assert.equal(f.handle.bindRoute({analysis:f.analysis,snapshot:f.snapshot}),false);
});

test('paused duplicate resize invalidates before SDK resize and requests fresh proof without a camera tick',async()=>{
  const f=await terrainFixture();
  f.map.emit('render');f.advance(250);f.map.emit('render');
  assert.equal(JSON.parse(f.container.dataset.frame).current,true);
  const poses=f.poses.length,presented=f.presented.length;
  let repaints=0,resizes=0;
  f.map.resize=()=>{
    resizes++;
    assert.equal(JSON.parse(f.container.dataset.frame).current,false,'Never expose old-sized proof during resize');
  };
  f.map.triggerRepaint=()=>repaints++;
  f.window.events.resize();
  f.handle.resize(); // Same dimensions, as the following ResizeObserver reports.
  assert.equal(resizes,2);assert.equal(repaints,2);
  assert.equal(f.poses.length,poses);assert.equal(f.presented.length,presented);
  f.advance(250);f.map.emit('render');
  assert.equal(JSON.parse(f.container.dataset.frame).current,true);
  f.handle.dispose();
});

test('public binding A-B-A retains one map, sources, listeners and lifetime budget; stale work cannot publish',async()=>{
  const f=await terrainFixture(),map=f.map,cover=map.getSource('sat-cover');
  const listeners=map.listens,surface=f.surface.events.size,events=Object.keys(f.document.events);
  const b={...f.analysis,identity:{...f.analysis.identity,geometrySha256:'B'},
    points:f.analysis.points.map(p=>({...p,lon:p.lon+.01}))};
  const next=analysis=>({analysis,snapshot:{...f.snapshot,identity:analysis.identity,position:positionAt(analysis,0)},
    onStatus:(state)=>published.push([analysis.identity.geometrySha256,state]),
    onPresent:s=>presented.push(s.identity.geometrySha256),onManual:()=>{}});
  const published=[],presented=[];
  f.camera.setView('side');f.handle.update(f.snapshot,true);map.emit('render');
  const staleFrames=[...f.frames.values()],staleTimers=[...f.timers.values()].map(t=>t.fn);
  const oldStatuses=f.statuses.length,oldPresented=f.presented.length;
  f.handle.clearRoute();
  assert.equal(f.frames.size,0);assert.equal(f.container.style.visibility,'hidden');
  assert.equal(map.layers.has('route'),false);
  assert.equal(map.options.transformRequest('https://tile/pending','Tile').url,'data:application/json,{}');
  assert.equal(map.options.transformRequest('https://source/metadata','Source').url,'https://source/metadata',
    'A route-load gap must not replace pending source metadata with empty TileJSON');
  map.emit('render');assert.equal(f.container.dataset.frame,undefined);
  assert.equal(f.handle.bindRoute(next(b)),true);
  const sourceB=map.layers.get('route').source;
  assert.equal(f.handle.bindRoute(next(f.analysis)),true);
  assert.notEqual(map.layers.get('route').source,sourceB);
  assert.equal(map.sources.has(sourceB),false,'Old worker geometry has no destination');
  const poses=f.poses.length;
  for(const fn of staleFrames)fn(2000);
  for(const fn of staleTimers)fn();
  f.handle.update(next(b).snapshot,true);
  assert.equal(f.poses.length,poses,'Old frames and old route snapshots cannot move the camera');
  assert.equal(f.statuses.length,oldStatuses);assert.equal(f.presented.length,oldPresented);
  map.emit('render');
  assert.equal(JSON.parse(f.container.dataset.frame).geometrySha256,'test');
  assert.equal(f.handle.disposed,false);assert.equal(map.removed,0);
  assert.equal(map.getSource('sat-cover'),cover);
  assert.equal(map.listens,listeners);assert.equal(f.surface.events.size,surface);
  assert.deepEqual(Object.keys(f.document.events),events);
  assert.deepEqual(presented,['B','test']);assert.ok(published.length);
  // Split a finite request budget over bindings; changing routes is no reset.
  for(let i=0;i<30000;i++)map.options.transformRequest('same','Tile');
  assert.equal(f.handle.bindRoute(next(b)),true);
  for(let i=0;i<30000;i++)map.options.transformRequest('same','Tile');
  assert.equal(map.options.transformRequest('over','Tile').url,'data:application/json,{}');
  await Promise.resolve();
  assert.equal(map.removed,1);assert.equal(f.handle.bindRoute(next(f.analysis)),false);
  assert.equal(map.options.transformRequest('after-disposal','Tile').url,'data:application/json,{}');
  f.handle.dispose();assert.equal(map.removed,1);
});

test('public binding before style readiness and a failed pending load never resurrect old terrain',async()=>{
  const pending=await terrainFixture({load:false});
  pending.handle.clearRoute();
  const identity={...pending.analysis.identity,geometrySha256:'before-style'};
  assert.equal(pending.handle.bindRoute({
    analysis:{...pending.analysis,identity},snapshot:{...pending.snapshot,identity,position:{...pending.snapshot.position,identity}},
    onStatus:(state)=>pending.statuses.push({state}),onManual:()=>{},
  }),true);
  pending.map.emit('style.load');pending.map.emit('render');
  assert.equal(JSON.parse(pending.container.dataset.frame).geometrySha256,'before-style');
  assert.equal(pending.map.removed,0);
  pending.handle.dispose();
  const f=await terrainFixture({load:false});
  f.handle.clearRoute();f.map.emit('style.load');f.map.emit('render');
  assert.equal(f.container.style.visibility,'hidden');assert.equal(f.statuses.length,0);
  assert.equal(f.map.layers.has('route'),false);assert.equal(f.frames.size,0);
  f.advance(flyoverLimits.loadMs);
  assert.equal(f.map.removed,1);assert.equal(f.handle.disposed,true);
  f.map.emit('render');assert.equal(f.container.dataset.frame,undefined);
  assert.equal(f.statuses.length,0,'No callback belongs to the cleared route');
});

test('preset transition replacement, seek cancellation, reduced motion and owned cleanup',async()=>{
  for(const reducedMotion of [false,true]) {
    const f=await terrainFixture({reducedMotion}),s={...f.snapshot,phase:'paused'};
    f.handle.update(s);const original=structuredClone(s);
    f.camera.setView('side');f.handle.update(s,true);f.map.emit('render');
    assert.equal(f.container.dataset.transition,String(!reducedMotion));
    f.advance(400);const applied={zoom:f.map.zoom,pitch:f.map.pitch,bearing:f.map.bearing};
    f.camera.setView('chase');f.handle.update(s,true);
    if(!reducedMotion) {
      assert.equal(f.map.zoom,applied.zoom);assert.equal(f.map.pitch,applied.pitch);
      assert.equal(f.map.bearing,applied.bearing);
      f.map.emit('render');assert.equal(JSON.parse(f.container.dataset.frame).current,false);
    }
    f.map.emit('render');f.advance(1500);f.map.emit('render');
    assert.equal(f.container.dataset.transition,'false');
    assert.equal(JSON.parse(f.container.dataset.camera).view,'chase');
    assert.equal(f.map.zoom,14.3);
    f.camera.setView('cinematic');f.handle.update(s,true);
    f.handle.update({...s,distanceM:80,position:positionAt(f.analysis,80)},true);
    assert.equal(f.container.dataset.transition,'false','Explicit seek cancels old transition');
    f.camera.setView('rider');f.handle.update(s,true);
    assert.equal(f.map.keyboard.enabled,false,'Follow uses preference-aware input');
    f.map.emit('dragstart',{originalEvent:{}});
    f.handle.update(s);
    assert.equal(f.map.keyboard.enabled,true,'Manual inspection restores native SDK keyboard/zoom');
    assert.equal(f.container.dataset.transition,'false','Manual inspection cancels pending transition diagnostics');
    f.handle.update(s,true);
    assert.equal(f.map.keyboard.enabled,false,'Return restores preference-aware input');
    assert.deepEqual(s,original);
    assert.equal(f.camera.zoom,12.6);
    f.handle.dispose();f.advance(5000);
    assert.equal(f.frames.size,0);assert.equal(f.timers.size,0);assert.equal(f.map.removed,1);
  }
});

test('all presets start with provider detail; ordinary native Retina canvas is not an allocation failure',async()=>{
  const f=await terrainFixture();
  const sources=f.map.options.style.sources;
  assert.equal(sources.satellite.maxzoom,undefined);
  assert.equal(sources['rider-dem'].maxzoom,14);
  assert.equal(sources['rider-dem'].tileSize,512);
  assert.equal(sources.dem,undefined);
  assert.equal(f.gl.maxParallelImageRequests,16,'Do not globally throttle native-detail refinement');
  // Adapter-level reproduction of the old render-event guard. This is not a
  // GPU-allocation claim; packaged native tests measure the actual buffers.
  f.map.getCanvas=()=>({width:3840,height:2160});
  f.map.emit('render');
  assert.equal(f.map.removed,0);
  assert.ok(f.statuses.every(s=>s.state!=='unavailable'));
  f.handle.dispose();
});

test('legacy camera ownership alone does not opt into primary presets or override refinements',async()=>{
  const f=await terrainFixture({presets:false});
  assert.equal(f.map.pitch,45);
  assert.equal(f.map.keyboard.enabled,true);
  f.handle.update(f.snapshot,true,{pitch:40});
  assert.equal(f.map.pitch,40);
  f.handle.setZoom(12);
  assert.equal(f.map.zoom,12);assert.equal(f.camera.zoom,12);
  f.handle.dispose();
});

test('terrain presentation stays continuous through successful motion and transient failed proofs',async()=>{
  const f=await terrainFixture();
  assert.equal(f.container.style.visibility,'hidden','Cold renderer waits for an actual usable base draw');
  f.map.emit('render');
  assert.equal(JSON.parse(f.container.dataset.frame).ok,true);
  assert.equal(f.container.style.visibility,'visible');
  for(let i=1;i<=8;i++) {
    f.advance(210);
    f.handle.update({...f.snapshot,distanceM:i});
    // This fails on the original adapter on every camera update, even when
    // the immediately following frame has fully valid coverage and geometry.
    assert.equal(f.container.style.visibility,'visible','Camera motion must not reveal the outline');
    f.map.emit('render');
  }
  for(const field of ['imagery','clear','road','elevation']) {
    const valid=f.map[field];
    f.map[field]=field==='elevation'?null:false;
    f.advance(400);
    f.map.emit('render');
    assert.equal(JSON.parse(f.container.dataset.frame).ok,false,'Never relabel invalid proof');
    f.advance(400);f.map.emit('render');
    assert.equal(f.statuses.at(-1).state,'verifying');
    assert.equal(f.container.style.visibility,'visible','Transient verification must not swap surfaces');
    f.advance(200);f.map[field]=valid;f.map.emit('render');
    for(let i=0;i<1000&&f.statuses.at(-1).state!=='ready';i++) {
      f.advance(16);f.map.emit('render');
      assert.equal(f.container.style.visibility,'visible');
    }
    assert.equal(f.statuses.at(-1).state,'ready');
  }
  f.handle.update({...f.snapshot,distanceM:50,phase:'paused'},true);
  f.map.emit('render');
  assert.deepEqual(f.transitions,['visible'],'Seek also retains the presented terrain');
  f.controller.abort();
  assert.equal(f.surface.events.size,0,'Captured Rider input listeners are removed on disposal');
  assert.equal(f.map.removed,1);
  assert.equal(f.gl.maxParallelImageRequests,16);
  assert.equal(f.timers.size,0);
});

test('late owner remeasures retained native ink without late colour reads; off-stroke hides only marker',async()=>{
  const f=await terrainFixture({withFallback:true,scheduled:true,nativePixels:{dpr:2.5,
    ink:(x,y)=>x>=92&&x<=108&&Math.abs(y-100)<=.21}});
  f.map.emit('render');
  assert.equal(f.container.dataset.surface,'terrain');
  const proof=JSON.parse(f.container.dataset.frame);
  assert.equal(proof.ok,true);
  assert.ok(proof.strokeDistance<=1.5);
  assert.ok(!('strokePixels' in proof),'Private last-draw cache is not serialized into the DOM proof');
  const reads=f.nativeColour.reads.length,render=f.container.dataset.renderSequence;
  f.shiftMarker(6);f.map.project=()=>({x:106,y:100});f.handle.update(f.snapshot);
  assert.equal(f.container.dataset.surface,'terrain',
    'Current marker is on real pixels at x106, outside the original x97..103 sample');
  assert.equal(f.elements[0].style.visibility,'visible');
  f.shiftMarker(6,1.6);f.handle.update(f.snapshot);
  assert.equal(f.container.dataset.surface,'terrain','Nearest native pixel is 1.4 CSSpx away');
  assert.equal(f.elements[0].style.visibility,'visible');
  f.shiftMarker(6,1.8);f.handle.update(f.snapshot);
  assert.equal(f.container.dataset.surface,'terrain');
  assert.equal(f.elements[0].style.visibility,'hidden','Nearest native pixel is 1.6 CSSpx away');
  assert.equal(f.container.style.visibility,'visible');
  assert.equal(f.nativeColour.reads.length,reads,'Late owner updates must not re-read the GL buffer');
  // The existing nearby-road normalized arithmetic floors its bottom to 229
  // (rather than 230) at this DPR; its outward-rounded height is already 41.
  assert.deepEqual(f.nativeColour.reads.map(({w,h})=>[w,h]),[[40,40],[40,41]],
    'One bounded stroke read and the existing nearby-road read, not an added readback');
  assert.equal(f.container.dataset.renderSequence,render,'No fresh draw was used');
  assert.ok(!('strokePixels' in JSON.parse(f.container.dataset.frame)),'Invalidation also keeps pixels private');
  f.controller.abort();
});

test('wider cache never accepts a render whose current marker has only nearby or absent native ink',async()=>{
  for(const ink of [(x,y)=>x>=105&&x<=107&&Math.abs(y-100)<=.21,()=>false]) {
    const f=await terrainFixture({withFallback:true,nativePixels:{dpr:2.5,ink}});
    f.map.emit('render');
    const proof=JSON.parse(f.container.dataset.frame);
    assert.ok(proof.strokeDistance===null||proof.strokeDistance>1.5);
    assert.equal(proof.road,false);
    assert.equal(proof.ok,false);
    assert.equal(f.container.dataset.surface,'terrain');
    assert.equal(f.elements[0].style.visibility,'hidden','Nearby cached pixels cannot mint current marker proof');
    f.controller.abort();
  }
});

test('missing ink hides markers before proof throttle; imagery and seek never switch active canvas',async()=>{
  const f=await terrainFixture({withFallback:true,nativePixels:{}});
  assert.equal(f.container.style.visibility,'hidden');
  f.map.emit('render');
  assert.equal(f.container.dataset.surface,'terrain');
  f.map.imagery=false;f.map.emit('render');
  assert.equal(f.container.dataset.surface,'terrain','Imagery quality alone does not swap surfaces');
  f.map.road=false;f.map.emit('render');
  assert.equal(f.container.style.visibility,'visible');
  assert.equal(f.elements[0].style.visibility,'hidden','Ink gate is not proof-throttled');
  f.map.road=true;f.map.emit('render');
  assert.equal(f.container.style.visibility,'visible');
  const s={...f.snapshot,distanceM:80,position:positionAt(f.analysis,80)};
  f.handle.update(s,true);
  assert.equal(f.container.dataset.surface,'terrain');
  assert.equal(f.elements[0].style.visibility,'hidden','Seek cannot expose old pixels');
  f.map.emit('render');
  assert.equal(f.container.dataset.surface,'terrain');
  f.shiftMarker(6);
  f.handle.update(s);
  assert.equal(f.elements[0].style.visibility,'hidden','Late owner rejects movement outside still-displayed ink');
  f.controller.abort();
});

for(const order of ['owner-first','renderer-first'])test(`adapter healthy ${order} exposes truthful rider and ghost repeatedly`,async()=>{
  const f=await terrainFixture({withFallback:true,scheduled:true,dynamicMarkers:true,
    nativePixels:{dpr:2.5,ink:(x,y)=>Math.abs(y-100)<=.21}});
  f.handle.update({...f.snapshot,baseline:{distanceM:1,position:positionAt(f.analysis,1)}},true);
  f.map.emit('render');
  let shown=0;
  for(let i=1;i<=200;i++) {
    f.advance(16);
    const distanceM=i/4;
    const s={...f.snapshot,distanceM,position:positionAt(f.analysis,distanceM),
      baseline:{distanceM:distanceM+1,position:positionAt(f.analysis,distanceM+1)}};
    if(order==='renderer-first')f.map.emit('render');
    const reads=f.nativeColour.reads.length;
    f.handle.update(s);
    if(order==='owner-first')f.map.emit('render');
    else assert.equal(f.nativeColour.reads.length,reads,'No late-owner colour-buffer read');
    assert.equal(f.container.style.visibility,'visible');
    assert.equal(f.elements[0].style.visibility,'visible');
    assert.equal(f.elements[1].style.visibility,'visible');
    assert.equal(f.handle.presentation.marker,'verified');
    assert.equal(f.handle.presentation.candidate.request,f.handle.presentation.request);
    assert.equal(Number(f.container.dataset.distance),distanceM,'HUD/model is the exact owner target');
    assert.equal(f.presented.at(-1).distanceM,distanceM);
    assert.equal(f.handle.presentation.lifecycle,'active');
    shown++;
  }
  f.advance(16);
  assert.equal(shown,200);
  assert.equal(f.handle.presentation.everPresented,true);
  assert.equal(f.surfaces.length,1,'A single lifecycle entry, no frame-driven switches');
  f.handle.dispose();assert.equal(f.tasks.size,0);assert.equal(f.frames.size,0);assert.equal(f.timers.size,0);
});

test('delayed SDK DOM, intrinsic occlusion and ghost negatives cannot mint proof from application hiding',async()=>{
  const f=await terrainFixture({scheduled:true,dynamicMarkers:true,withFallback:true,
    nativePixels:{dpr:2.5,ink:(x,y)=>Math.abs(y-100)<=.21}});
  f.map.emit('render');f.advance(16);
  const s={...f.snapshot,distanceM:50,position:positionAt(f.analysis,50),
    baseline:{position:positionAt(f.analysis,70),distanceM:70}};
  f.delayDOM(true);f.handle.update(s);f.map.emit('render');
  assert.equal(f.elements[0].style.visibility,'hidden','Stale DOM position is not current marker evidence');
  assert.equal(f.elements[1].style.visibility,'hidden');
  assert.equal(f.container.dataset.surface,'terrain');
  f.delayDOM(false);f.map.emit('render');
  assert.equal(f.elements[0].style.visibility,'visible','SDK transform flush restores measurable current marker');
  assert.equal(f.elements[1].style.visibility,'visible');
  f.elements[0].style.opacity=.2;f.mutations();
  assert.equal(f.elements[0].style.visibility,'hidden','Late SDK opacity mutation is hidden before composition');
  f.map.emit('render');
  assert.equal(f.elements[0].style.visibility,'hidden','SDK intrinsic opacity is independent of application visibility');
  f.elements[0].style.opacity=1;f.map.emit('render');
  assert.equal(f.elements[0].style.visibility,'visible','Hidden layout can be freshly measured');
  f.elements[1].style.opacity=.2;f.map.emit('render');
  assert.equal(f.elements[0].style.visibility,'visible');
  assert.equal(f.elements[1].style.visibility,'hidden','Baseline has its own strict proof');
  f.shiftMarker(6);f.mutations();
  assert.equal(f.elements[0].style.visibility,'hidden','Delayed SDK DOM transform cannot expose stale proof');
  assert.equal(f.container.style.visibility,'visible');
  f.handle.dispose();assert.equal(f.observers.size,0);
});

test('SDK opacity target invalidates settled paused rider and ghost before CSS computed opacity changes',async()=>{
  for(const index of [0,1]) {
    const f=await terrainFixture({withFallback:true});
    f.handle.update({...f.snapshot,phase:'paused',cameraMode:'overview',
      baseline:{position:f.snapshot.position,distanceM:0}},true);
    f.map.emit('render');f.advance(16);f.advance(5000);
    const element=f.elements[index],draw=f.container.dataset.renderSequence;
    assert.equal(element.style.visibility,'visible');
    element.computedOpacity=1;element.style.opacity='.2';
    f.mutations(); // Target changed, but CSS has not advanced yet.
    assert.equal(element.style.visibility,'hidden');
    assert.equal(f.handle.presentation.marker,'pending');
    for(const opacity of [.943,.823,.260,.2]) {
      element.computedOpacity=opacity;f.advance(40);
      assert.equal(element.style.visibility,'hidden');
      assert.equal(f.container.dataset.renderSequence,draw,'No draw or further attribute mutation is needed');
    }
    element.computedOpacity=1; // Even an immediate draw cannot trust target .2.
    f.map.emit('render');assert.equal(element.style.visibility,'hidden');
    element.style.opacity='1';element.computedOpacity=.2;f.mutations();
    f.map.emit('render');assert.equal(element.style.visibility,'hidden','Recovery transition is not complete');
    element.computedOpacity=1;f.advance(200);
    assert.equal(element.style.visibility,'hidden','Target/computed recovery alone cannot restore old proof');
    f.map.emit('render');
    assert.equal(element.style.visibility,'visible','Fresh native evidence restores the recovered marker');
    assert.equal(f.container.dataset.surface,'terrain');
    f.handle.dispose();
  }
});

test('only a survived composition candidate clears recovery; stale good draws cannot extend finite watchdog',async()=>{
  const f=await terrainFixture({withFallback:true,scheduled:true});
  const s={...f.snapshot,cameraMode:'overview'};
  f.handle.update(s,true);
  f.map.emit('render');
  assert.equal(f.handle.presentation.everPresented,false);
  f.elapse(10);f.handle.checkpoint(); // Same timeline frame, later clock.
  assert.equal(f.handle.presentation.everPresented,false);
  f.handle.update(s,true); // Invalidate the good candidate off-stroke.
  f.shiftMarker(30);f.map.emit('render');
  f.advance(16);
  assert.equal(f.handle.presentation.everPresented,false);
  f.shiftMarker(0);f.map.emit('render');f.advance(16);
  assert.equal(f.handle.presentation.everPresented,true);
  f.map.road=false;f.map.emit('render');
  const started=f.handle.presentation.now;
  const outage=f.handle.presentation.outageMs;
  f.document.hidden=true;f.document.events.visibilitychange();
  f.advance(4*60*60*1000);
  assert.equal(f.handle.presentation.lifecycle,'active','Four hidden hours cannot consume active recovery');
  assert.equal(f.handle.presentation.outageMs,outage);
  assert.equal(f.timers.size,0,'Hidden outage has no live deadline timer');
  f.document.hidden=false;f.document.events.visibilitychange();
  const resumed=f.handle.presentation.now;
  for(let i=0;i<20 && !f.handle.disposed;i++) {
    // A good intermediate render then a bad current owner in the SAME batch.
    f.map.road=true;f.shiftMarker(0);f.map.emit('render');
    f.shiftMarker(30);f.handle.update(s,true);
    f.advance(200);
  }
  assert.equal(f.handle.presentation.lifecycle,'failed');
  assert.ok(resumed-started>=4*60*60*1000);
  assert.ok(f.handle.presentation.now-resumed<=flyoverLimits.coverageMs+200);
  assert.equal(f.surfaces.filter(s=>s.surface==='outline').length,1);
  const calls=f.surfaces.length;
  f.map.road=true;f.map.emit('render');f.handle.update(f.snapshot,true);
  assert.equal(f.handle.bindRoute({analysis:f.analysis,snapshot:f.snapshot}),false);
  assert.equal(f.surfaces.length,calls,'Failure is latched until explicit new attempt');
  assert.equal(f.timers.size,0);assert.equal(f.frames.size,0);assert.equal(f.tasks.size,0);
});

test('cancelled presentation receipts cannot acknowledge a new exposure, owner, draw or binding',async()=>{
  for(const change of ['owner','draw','hidden','manual','binding']) {
    const f=await terrainFixture({scheduled:true,withFallback:true});
    f.map.emit('render');
    const old=[...f.frames.values()];
    if(change==='owner')f.handle.update(f.snapshot,true);
    if(change==='draw')f.map.emit('render');
    if(change==='hidden') {
      f.document.hidden=true;f.document.events.visibilitychange();
      f.document.hidden=false;f.document.events.visibilitychange();
    }
    if(change==='manual') {
      f.map.emit('dragstart',{originalEvent:{}});
      f.handle.update(f.snapshot,true);
    }
    if(change==='binding') {
      assert.equal(f.handle.bindRoute({analysis:f.analysis,snapshot:f.snapshot,
        onSurface:()=>true,onStatus:()=>{},onManual:()=>{}}),true);
    }
    f.map.emit('render');
    f.elapse(10);
    for(const callback of old)callback(1000);
    assert.equal(f.handle.presentation.everPresented,false,change);
    assert.notEqual(f.handle.presentation.outageMs,null,change);
    f.advance(16);
    assert.equal(f.handle.presentation.everPresented,true,`${change}: fresh receipt still works`);
    f.handle.dispose();
  }
});

test('route-load gap shares hidden-suspended lifetime; actual marker identity mismatch remains fatal',async()=>{
  const f=await terrainFixture({withFallback:true});
  f.map.emit('render');f.advance(16);f.handle.clearRoute();
  f.advance(1000);
  f.document.hidden=true;f.document.events.visibilitychange();f.advance(60000);
  assert.equal(f.handle.disposed,false);
  f.document.hidden=false;f.document.events.visibilitychange();
  f.advance(flyoverLimits.loadMs-1001);assert.equal(f.handle.disposed,false);
  f.advance(1);assert.equal(f.handle.disposed,true);
  assert.equal(f.timers.size,0);
  const g=await terrainFixture({withFallback:true});
  g.map.emit('render');
  g.handle.update({...g.snapshot,position:{...g.snapshot.position,
    identity:{...g.snapshot.identity,revisionId:'foreign'}}});
  assert.equal(g.handle.presentation.lifecycle,'failed');
  assert.equal(g.elements[0].style.visibility,'hidden');
  assert.match(g.statuses.at(-1).message,/geometry identity/);
});

test('surface diagnostics describe lifecycle changes, never individual frame failures',async()=>{
  const f=await terrainFixture({withFallback:true,nativePixels:{}});
  const latest=()=>f.diagnostics.filter(e=>e.type==='surface').at(-1)?.data;
  assert.equal(latest(),undefined);
  f.map.emit('render');
  f.map.road=false;f.map.emit('render'); // Same timestamp; published quality proof still describes the first draw.
  assert.equal(JSON.parse(f.container.dataset.frame).road,true);
  assert.equal(latest().reason,'lifecycle');
  assert.equal(latest().renderSequence,1);
  assert.ok(!('proof' in latest()));
  f.map.road=true;f.map.emit('render');
  assert.equal(latest().state,'terrain');
  f.shiftMarker(6);f.handle.update(f.snapshot);
  assert.equal(latest().reason,'lifecycle');
  assert.equal(latest().renderSequence,1);
  assert.ok(!('gate' in latest()));
  f.shiftMarker(0);f.map.emit('render');f.handle.update(f.snapshot,true);
  assert.equal(f.diagnostics.filter(e=>e.type==='surface').length,1);
  f.controller.abort();
  const rejected=await terrainFixture({withFallback:true,acceptSurface:()=>false});
  assert.ok(!rejected.diagnostics.some(e=>e.type==='surface'),'A rejected handoff is not a switch');
});

test('ink handoff has a finite recovery lifetime and cancelled generations cannot dispose a new binding',async()=>{
  const f=await terrainFixture({withFallback:true});
  f.map.emit('render');f.advance(16);f.map.road=false;f.map.emit('render');
  const stale=[...f.timers.values()].map(t=>t.fn);
  assert.ok(stale.length);
  f.handle.clearRoute();
  assert.equal(f.handle.bindRoute({analysis:f.analysis,snapshot:f.snapshot,camera:f.camera,presets:true,
    onSurface:s=>{f.surfaces.push(s);return true;},onStatus:()=>{},onManual:()=>{}}),true);
  for(const fn of stale)fn();
  assert.equal(f.map.removed,0);
  assert.equal(f.container.dataset.surface,'terrain','Old deadline cannot dispose the fresh binding');
  assert.equal(f.elements[0].style.visibility,'hidden');
  f.controller.abort();
  const g=await terrainFixture({withFallback:true});
  g.handle.update({...g.snapshot,cameraMode:'overview'},true);
  g.map.emit('render');g.advance(16);g.map.road=false;g.map.emit('render');
  g.advance(flyoverLimits.coverageMs);
  assert.equal(g.map.removed,1);
  assert.match(g.statuses.at(-1).message,/Terrain did not recover/);
  const failure=g.diagnostics.find(e=>e.type==='failure');
  assert.equal(failure.data.reason,g.statuses.at(-1).message);
  assert.equal(failure.removed,0);
  assert.equal(g.frames.size,0);
});

test('ink recovery budgets only active settled opportunities; hidden time and stale callbacks cannot consume/reset it',async()=>{
  const f=await terrainFixture({withFallback:true});
  f.handle.update({...f.snapshot,cameraMode:'overview'},true);
  f.map.emit('render');f.advance(16);f.map.road=false;f.map.emit('render');
  const queued=[...f.timers.values()][0].fn;
  f.advance(700);
  f.document.hidden=true;f.document.events.visibilitychange();
  assert.equal(f.timers.size,0,'No ink/proof timer loops while hidden');
  f.advance(60000);queued();
  assert.equal(f.map.removed,0);
  f.document.hidden=false;f.document.events.visibilitychange();
  f.advance(1799);
  assert.equal(f.map.removed,0);
  f.advance(1);
  assert.equal(f.map.removed,1,'Resume keeps the unspent 1800ms, not a fresh lifetime');
  assert.match(f.statuses.at(-1).message,/Terrain did not recover/);
  assert.equal(f.timers.size,0);
  assert.equal(f.frames.size,0);
});

test('ink recovery permits real source work beyond 2500ms, but repeated loading has a hard active cap',async()=>{
  for(const recover of [true,false]) {
    const f=await terrainFixture({withFallback:true});
    f.map.emit('render');
    f.map.isSourceLoaded=()=>false;
    f.map.road=false;f.map.emit('render');
    for(let i=0;i<35;i++){f.advance(100);f.map.emit('render');}
    assert.equal(f.map.removed,0);
    assert.equal(f.container.dataset.surface,'terrain');
    assert.equal(f.elements[0].style.visibility,'hidden');
    if(recover) {
      f.map.isSourceLoaded=()=>true;f.map.road=true;f.map.emit('render');
      assert.equal(f.container.dataset.surface,'terrain');
      f.advance(16); // A real composition opportunity, not verify alone.
      f.advance(flyoverLimits.loadMs);
      assert.equal(f.map.removed,0,'Recovered ink cancels the entire outage');
      f.controller.abort();
    } else {
      f.advance(flyoverLimits.loadMs-3500);
      assert.equal(f.map.removed,1,'Loading never extends the hard active budget');
      assert.match(f.statuses.at(-1).message,/Terrain did not recover/);
      assert.equal(f.timers.size,0);
      assert.equal(f.frames.size,0);
    }
  }
});

test('hidden ink recovery still aborts and fails on provider/context loss, with finite cleanup',async()=>{
  for(const stop of [
    f=>f.controller.abort(),
    f=>f.map.emit('error',{error:{status:401}}),
    f=>f.map.emit('webglcontextlost'),
  ]) {
    const f=await terrainFixture({withFallback:true});
    f.map.emit('render');f.map.road=false;f.map.emit('render');
    const queued=[...f.timers.values()].map(t=>t.fn);
    f.document.hidden=true;f.document.events.visibilitychange();
    stop(f);
    f.advance(60000);for(const fn of queued)fn();
    assert.equal(f.map.removed,1);
    assert.equal(f.timers.size,0);
    assert.equal(f.frames.size,0);
    assert.equal(f.surface.events.size,0);
    assert.deepEqual(f.document.events,{});
  }
});

test('ink recovery lets the existing bounded pitch correction finish beyond the settled deadline',async()=>{
  const f=await terrainFixture({withFallback:true,initialView:'side'});
  f.map.emit('render');
  f.map.road=false;
  for(let i=0;i<220;i++){f.advance(16);f.map.emit('render');}
  assert.equal(f.map.removed,0);
  assert.ok(f.map.getPitch()<55);
  assert.equal(f.container.dataset.surface,'terrain');
  assert.equal(f.elements[0].style.visibility,'hidden','Camera activity does not manufacture marker proof');
  f.map.road=true;f.map.emit('render');
  assert.equal(f.container.dataset.surface,'terrain');
  f.controller.abort();
});

test('native zoom owns its animation; follow, pause, seek and Return preserve distance without manual feedback',async()=>{
  const f=await terrainFixture(),s=f.snapshot,original=structuredClone(f.snapshot);
  f.map.emit('render');
  f.map.emit('movestart',{originalEvent:{type:'wheel'}});
  f.map.zooming=true;f.map.zoom=14.5;
  f.map.emit('zoom',{originalEvent:{type:'wheel'}});
  const count=f.poses.length;
  f.advance(16);f.handle.update({...s,distanceM:1});
  assert.equal(f.poses.length,count,'Follow cannot call jumpTo/stop on an SDK zoom animation');
  assert.equal(f.manualCalls(),0);
  f.map.zooming=false;f.map.emit('zoomend');
  for (const [phase,force] of [['playing',false],['paused',false],['paused',true],['playing',true]]) {
    f.advance(16);f.handle.update({...s,phase},force);
    assert.equal(f.poses.at(-1).zoom,14.5);
    assert.equal(f.poses.at(-1).pitch,20);
  }
  f.map.emit('dragstart',{originalEvent:{touches:[{},{}]}});
  assert.equal(f.manualCalls(),0,'Pinch translation is not pan inspection');
  f.map.emit('touchstart',{originalEvent:{touches:[{},{}]}});
  const beforePinch=f.poses.length;
  f.advance(16);f.handle.update(s);
  assert.equal(f.poses.length,beforePinch,'Preserve native touch recognition before isZooming becomes true');
  f.map.emit('touchend',{originalEvent:{touches:[]}});
  f.map.emit('mousedown');
  f.advance(16);f.handle.update(s);
  assert.equal(f.poses.length,beforePinch,'Mouse drag recognition cannot be cancelled by follow either');
  f.document.events.mouseup();
  f.map.emit('dragstart',{originalEvent:{}});
  assert.equal(f.manualCalls(),1);
  f.handle.setZoom(15);
  assert.equal(f.map.getZoom(),15);
  assert.equal(JSON.parse(f.container.dataset.pose).manual,true,'Zoom does not exit manual inspection');
  f.handle.update(s,true);
  assert.equal(f.poses.at(-1).zoom,15);
  f.map.emit('zoom',{}); // Programmatic poses cannot change intent.
  f.handle.update(s);
  assert.equal(f.poses.at(-1).zoom,15);
  f.map.emit('movestart',{originalEvent:{type:'keydown',key:'ArrowRight'}});
  assert.equal(f.manualCalls(),2,'Keyboard pan remains explicit inspection');
  assert.deepEqual(s,original,'Camera never mutates the shared snapshot');
  f.handle.dispose();
});

test('overview/section native zoom and distance buttons acquire inspection, never a follow ink outage',async()=>{
  const inputs=[{type:'keydown',key:'+'},{type:'wheel'},{type:'touchmove',touches:[{},{}]},null];
  for(const cameraMode of ['overview','section'])for(const originalEvent of inputs) {
    const f=await terrainFixture({withFallback:true});
    const s={...f.snapshot,cameraMode,phase:'paused'};
    f.handle.update(s,true);f.map.emit('render');
    f.map.emit('zoomstart');f.map.emit('zoom');
    assert.equal(f.manualCalls(),0,'Programmatic fit/zoom is not user inspection');
    if(originalEvent) {
      f.map.emit('zoomstart',{originalEvent});
      f.map.zoom=14;
      f.map.emit('zoom',{originalEvent});
      f.map.emit('zoomend');
    } else f.handle.setZoom(14);
    assert.equal(f.manualCalls(),1);
    assert.equal(f.map.getZoom(),14,'Buttons and SDK input both change the inspected viewport');
    f.map.project=()=>({x:-900,y:100});f.map.road=false;f.map.clear=false;
    for(let i=0;i<66;i++){f.advance(200);f.map.emit('render');}
    assert.equal(f.container.dataset.surface,'terrain');
    assert.equal(JSON.parse(f.container.dataset.frame).mode,'manual');
    assert.equal(JSON.parse(f.container.dataset.frame).current,true);
    assert.equal(f.map.removed,0);
    assert.equal(f.presented.at(-1).distanceM,s.distanceM);
    f.map.project=()=>({x:100,y:100});f.map.road=true;f.map.clear=true;
    f.handle.update({...s,cameraMode:'follow'},true);f.advance(200);f.map.emit('render');
    assert.equal(JSON.parse(f.container.dataset.frame).mode,'follow');
    assert.equal(f.container.dataset.surface,'terrain');
    f.map.road=false;f.map.emit('render');
    assert.equal(f.container.dataset.surface,'terrain');
    assert.equal(f.elements[0].style.visibility,'hidden','Return restores strict marker verification');
    f.advance(flyoverLimits.loadMs);
    assert.equal(f.map.removed,1,'Inspection must not exempt later follow failures from finite disposal');
  }
});

test('follow native keyboard/wheel/pinch and distance buttons never acquire inspection ownership',async()=>{
  for(const originalEvent of [{type:'keydown',key:'+'},{type:'wheel'},{type:'touchmove',touches:[{},{}]},null]) {
    const f=await terrainFixture({withFallback:true});f.map.emit('render');
    if(originalEvent) {
      f.map.emit('zoomstart',{originalEvent});f.map.zoom=14;
      f.map.emit('zoom',{originalEvent});f.map.emit('zoomend');
    } else f.handle.setZoom(14);
    f.advance(200);f.map.emit('render');
    assert.equal(f.manualCalls(),0);
    assert.equal(JSON.parse(f.container.dataset.pose).manual,false);
    assert.equal(JSON.parse(f.container.dataset.frame).mode,'follow');
    f.controller.abort();
  }
});

test('manual off-rider pan and return use distinct proof; old route timers and events are isolated',async()=>{
  const f=await terrainFixture();
  f.map.emit('render');
  f.map.imagery=false;f.advance(200);f.map.emit('render');
  const oldDeadline=[...f.timers.values()][0].fn;
  const next=await f.replace();
  next.map.emit('render');
  assert.equal(f.map.removed,1);
  f.advance(16);
  assert.equal(f.timers.size,0,'New proved map clears only its own load deadline');
  next.map.emit('dragstart',{originalEvent:{}});
  next.map.project=()=>({x:-900,y:100});
  next.map.road=false;next.map.clear=false;
  f.advance(200);
  next.map.emit('render');
  assert.equal(JSON.parse(f.container.dataset.frame).mode,'manual');
  assert.equal(JSON.parse(f.container.dataset.frame).ok,true);
  f.advance(3500);
  assert.equal(next.map.removed,0);
  const count=f.statuses.length, calls=f.manualCalls();
  oldDeadline();f.map.emit('dragstart',{originalEvent:{}});
  f.map.emit('render');f.map.emit('error');f.map.emit('moveend');
  f.handle.update(f.snapshot,true);
  assert.equal(f.statuses.length,count);
  assert.equal(f.manualCalls(),calls,'Disposed map cannot pause the new route');
  assert.equal(f.container.style.visibility,'visible');
  next.map.project=()=>({x:100,y:100});next.map.road=true;
  next.handle.update(f.snapshot,true);next.map.emit('render');
  assert.equal(JSON.parse(f.container.dataset.frame).mode,'follow');
  assert.equal(JSON.parse(f.container.dataset.frame).clear,false,'Return restores strict occlusion immediately');
  next.map.clear=true;f.advance(200);next.map.emit('render');
  for(let i=0;i<1000&&!JSON.parse(f.container.dataset.frame).ok;i++) {
    f.advance(16);next.map.emit('render');
  }
  assert.equal(JSON.parse(f.container.dataset.frame).ok,true);
  for(let i=0;i<400;i++){f.advance(16);next.map.emit('render');}
  f.advance(16);
  assert.equal(next.handle.presentation.outageMs,null,JSON.stringify(next.handle.presentation));
  f.advance(3500);
  assert.equal(next.map.removed,0,'Recovered proof cancels the existing outage timer');
  next.handle.dispose();
});

test('manual missing viewport data is recoverable; provider GPU and budgets remain fatal',async()=>{
  for(const failure of ['imagery','dem','depth','error','webglcontextlost','budget']) {
    const f=await terrainFixture();f.map.emit('render');
    f.map.emit('dragstart',{originalEvent:{}});f.map.emit('render');
    if(failure==='imagery')f.map.imagery=false;
    if(failure==='dem')delete f.map.painter.terrain.terrainTileForTile.current.dem;
    if(failure==='depth')f.map.painter.terrain._depthFBO.width--;
    if(['imagery','dem','depth'].includes(failure)){
      f.advance(200);
      f.map.emit('render');
      assert.equal(JSON.parse(f.container.dataset.frame).ok,false);
      for(let i=0;i<28;i++){
        f.advance(500);
        f.map.emit('dragstart',{originalEvent:{}});f.map.emit('render');
      }
    } else if(failure==='budget'){
      for(let i=0;i<=terrainDetailLimits.totalTileRequests;i++)f.map.options.transformRequest('https://fixture/tile','Tile');
      await Promise.resolve();
    } else f.map.emit(failure);
    if(['imagery','dem','depth'].includes(failure)){
      assert.equal(f.map.removed,0);
      assert.equal(f.container.style.visibility,'visible');
      assert.equal(JSON.parse(f.container.dataset.frame).current,false);
      f.handle.dispose();
      continue;
    }
    assert.equal(f.statuses.at(-1).state,'unavailable',failure);
    assert.equal(f.map.removed,1);
    assert.equal(f.timers.size,0);
    const count=f.statuses.length;
    f.advance(12000);f.map.emit('render');
    assert.equal(f.statuses.length,count);
  }
});

test('route replacement resets tile budget and isolates already queued old-map failures',async()=>{
  const f=await terrainFixture();f.map.emit('render');
  for(let i=0;i<terrainDetailLimits.totalTileRequests;i++)f.map.options.transformRequest('https://fixture/old','Tile');
  // Queue the old failure, then replace before its microtask executes.
  f.map.options.transformRequest('https://fixture/old-over-budget','Tile');
  const next=await f.replace();next.map.emit('render');
  await Promise.resolve();
  assert.equal(next.map.removed,0);
  assert.equal(f.container.style.visibility,'visible');
  next.map.emit('dragstart',{originalEvent:{}});
  for(let i=0;i<terrainDetailLimits.totalTileRequests;i++)next.map.options.transformRequest('https://fixture/new','Tile');
  await Promise.resolve();f.advance(200);next.map.emit('render');
  assert.equal(next.map.removed,0,'New route gets its own full-detail request budget');
  assert.equal(Number(f.container.dataset.requests),terrainDetailLimits.totalTileRequests);
  next.map.options.transformRequest('https://fixture/new-over-budget','Tile');
  await Promise.resolve();
  assert.equal(next.map.removed,1);
  assert.match(f.statuses.at(-1).message,/tile budget/);
});

test('genuine initialization allocation auth context and budget failures dispose once without resurrection',async()=>{
  for(const failure of ['error','allocation','auth','webglcontextlost','budget','initial']) {
    const f=await terrainFixture({load:failure!=='initial'});
    assert.equal(f.map.options.maxTileCacheSize,32,'Selected finite policy reaches documented SDK option');
    if(failure==='initial') {
      f.advance(flyoverLimits.loadMs);
    } else if(failure==='allocation') {
      f.map.resize=()=>{throw new RangeError('allocation failed');};
      f.window.events.resize();
      assert.match(f.statuses.at(-1).message,/allocation failed/);
    } else if(failure==='auth'){
      f.map.emit('error',{sourceId:'satellite',error:{status:401}});
    } else if(failure==='budget') {
      for(let i=0;i<=terrainDetailLimits.totalTileRequests;i++)f.map.options.transformRequest('https://fixture/tile','Tile');
      await Promise.resolve();
    } else f.map.emit(failure);
    assert.equal(f.statuses.at(-1).state,'unavailable',failure);
    assert.equal(f.container.style.visibility,'hidden',failure);
    assert.equal(f.map.removed,1);
    const failureEvent=f.diagnostics.find(e=>e.type==='failure');
    assert.ok(failureEvent,failure);
    assert.equal(failureEvent.removed,0,'Failure evidence precedes SDK removal');
    assert.equal(failureEvent.data.reason,f.statuses.at(-1).message,'Exact adapter reason retained');
    const count=f.statuses.length;
    f.map.imagery=true;f.map.emit('render');f.handle.update(f.snapshot,true);f.controller.abort();
    assert.equal(f.statuses.length,count,'Late events cannot resurrect failed terrain');
    assert.equal(f.map.removed,1);
    assert.equal(f.timers.size,0);
    assert.equal(f.frames.size,0);
    assert.deepEqual(Object.keys(f.window.events),[]);
    assert.deepEqual(Object.keys(f.document.events),[]);
    assert.equal(f.gl.maxParallelImageRequests,16);
  }
});

test('diagnostics retain native proof before invalidation, sample source/tile streams and fallback rejection',async()=>{
  const f=await terrainFixture({withFallback:true});
  f.map.emit('render');f.advance(1000);f.map.emit('render');
  const proof=JSON.parse(f.container.dataset.frame);
  for(let i=0;i<10000;i++){
    f.map.emit('sourcedata',{sourceId:'satellite',isSourceLoaded:true});
    f.map.emit('error',{sourceId:'satellite',error:{name:'Error',status:503,message:'TOKEN-SENTINEL'}});
  }
  assert.ok(f.diagnostics.filter(e=>e.type==='source').length<20);
  assert.ok(f.diagnostics.filter(e=>e.type==='tile-error').length<20);
  assert.equal(f.diagnostics.filter(e=>e.type==='failure').length,1,'Burst errors persist only one nonfatal sample');
  assert.equal(f.diagnostics.find(e=>e.type==='failure').data.fatal,false);
  f.map.emit('render');f.advance(1000);f.map.emit('render');
  const before=JSON.parse(f.container.dataset.frame);
  f.map.emit('webglcontextlost');
  const failure=f.diagnostics.find(e=>e.type==='failure'&&e.data.reason==='WebGL context lost.');
  assert.equal(failure.removed,0);
  assert.equal(failure.data.proof.current,before.current);
  assert.equal(failure.data.proof.road,proof.road);
  assert.doesNotMatch(JSON.stringify(f.diagnostics),/TOKEN-SENTINEL/);
  assert.equal(f.map.removed,1);
  const rejected=await terrainFixture({withFallback:true,acceptSurface:()=>false});
  rejected.map.emit('render');
  assert.equal(rejected.diagnostics.find(e=>e.type==='failure').data.reason,
    'A current visible route fallback could not be established.');
  assert.equal(rejected.map.removed,1);
});

test('missing DEM is a finite marker outage, not repeated canvas switches or unbounded legacy bypass',async()=>{
  const f=await terrainFixture();f.map.emit('render');f.advance(1000);
  f.camera.setView('rider');f.handle.update({...f.snapshot,phase:'paused'},true);
  f.map.elevation=null;
  f.handle.setZoom(14);
  for(let i=0;i<4;i++){
    f.advance(500);f.map.emit('sourcedata',{sourceId:'rider-dem'});f.map.emit('render');
    assert.equal(f.map.removed,0);
    assert.equal(f.container.style.visibility,'visible');
    assert.equal(JSON.parse(f.container.dataset.frame).ok,false);
    assert.equal(JSON.parse(f.container.dataset.frame).current,false);
    assert.equal(JSON.parse(f.container.dataset.camera).view,'aerial');
    assert.ok(f.poses.at(-1).pitch>=20 && f.poses.at(-1).pitch<=45,'No nadir loading flash during the oblique transition');
    assert.equal(f.camera.view,'aerial');assert.equal(f.camera.zoom,14);
    assert.equal(f.manualCalls(),0);
  }
  assert.equal(f.elements[0].style.visibility,'hidden');
  assert.deepEqual(f.transitions,['visible']);
  f.advance(flyoverLimits.loadMs);
  assert.equal(f.handle.presentation.lifecycle,'failed');
  assert.equal(f.map.removed,1);
  assert.deepEqual(f.transitions,['visible','hidden']);
  f.handle.dispose();assert.equal(f.timers.size,0);
});

test('a pending higher DEM is still a safety ceiling for the remaining views',async()=>{
  const f=await terrainFixture({ceiling:()=>({height:999})});
  f.camera.setView('rider');
  for(const [distanceM,force] of [[0,true],[1,false],[90,true],[91,false]]) {
    f.advance(16);
    f.handle.update({...f.snapshot,distanceM,position:positionAt(f.analysis,distanceM)},force);
    f.map.emit('render');
    assert.equal(f.map.removed,1,'Cannot silently accept an unsafe actual SDK camera');
    assert.match(f.statuses.at(-1).message,/safe terrain camera/);
  }
  f.handle.dispose();
});

test('style readiness cannot clear the finite usable-base-renderer deadline',async()=>{
  const f=await terrainFixture({initialView:'rider',loadDelay:3000});
  f.map.imagery=false;
  const initial=[...f.timers.values()].find(t=>t.at===12000);
  assert.ok(initial);
  f.map.emit('render');assert.equal(JSON.parse(f.container.dataset.frame).ok,false);
  f.advance(1000);f.map.imagery=false;
  f.camera.setView('aerial');f.handle.update(f.snapshot,true);f.map.emit('render');
  f.advance(14000);assert.equal(f.map.removed,1);
  assert.equal(f.container.style.visibility,'hidden');
  f.map.imagery=true;f.map.emit('render');
  assert.equal(f.handle.presentation.lifecycle,'failed','Late source success cannot revive failed terrain');
  f.handle.dispose();
  assert.equal(f.timers.size,0);
});

test('rapid fallback seeks and view changes never hide the map; disposal isolates queued callbacks',async()=>{
  const f=await terrainFixture();f.map.emit('render');f.advance(1000);
  f.camera.setView('rider');f.handle.update({...f.snapshot,phase:'paused'},true);
  f.map.imagery=false;
  f.map.emit('render');
  const first=[...f.timers.values()][0];
  assert.ok(first);f.advance(16);f.advance(3000);
  const seek={...f.snapshot,phase:'paused',distanceM:50,position:positionAt(f.analysis,50)};
  f.handle.update(seek,true);
  first.fn();assert.equal(f.map.removed,0);
  for(const distanceM of [90,10,75,0,50]){
    f.advance(500);f.handle.update({...seek,distanceM,position:positionAt(f.analysis,distanceM)},true);f.map.emit('render');
    assert.equal(JSON.parse(f.container.dataset.pose).distanceM,distanceM);
    assert.equal(JSON.parse(f.container.dataset.camera).view,'aerial');
    assert.equal(JSON.parse(f.container.dataset.frame).current,false);
    assert.equal(f.container.style.visibility,'visible');
  }
  f.map.imagery=true;
  f.camera.setView('aerial');f.handle.update(seek,true);f.map.emit('render');f.advance(1500);f.map.emit('render');
  assert.equal(JSON.parse(f.container.dataset.frame).ok,true);
  assert.equal(f.container.style.visibility,'visible');
  assert.equal(f.map.removed,0);
  f.camera.setView('rider');f.handle.update(seek,true);
  assert.deepEqual(f.transitions,['visible']);
  f.handle.dispose();first.fn();f.advance(20000);
  assert.equal(f.map.removed,1);assert.equal(f.timers.size,0);assert.equal(f.frames.size,0);
});

test('approved visibility recovery lowers pitch smoothly, keeps proof false, then restores safely',async()=>{
  const f=await terrainFixture();
  f.map.emit('render');
  f.map.clear=false;
  f.advance(200);
  let prior=f.map.pitch;
  for(let i=0;i<100;i++){
    f.advance(16);f.map.emit('render');
    assert.ok(f.map.pitch<=prior+.001);
    assert.ok(prior-f.map.pitch<=16*.016+.001,'Bounded downward angular rate');
    prior=f.map.pitch;
    assert.equal(JSON.parse(f.container.dataset.frame).clear,false,'The failed painted frame stays failed');
  }
  assert.ok(f.map.pitch<20,'Occluded views may reduce pitch under the new explicit disposition');
  assert.equal(f.camera.view,'aerial');assert.equal(f.camera.zoom,12.6);
  assert.ok(f.presented.every(s=>s.distanceM===0),'Recovery must not advance the profile/ride');
  assert.equal(f.map.removed,0);
  f.map.clear=true;
  for(let i=0;i<800;i++) {f.advance(16);f.map.emit('render');}
  assert.ok(Math.abs(f.map.pitch-20)<.01,'Normal selected pitch restored after sustained safe evidence');
  assert.equal(JSON.parse(f.container.dataset.frame).ok,true);
  f.controller.abort();
});

test('visibility skyline is DEM-based, bounded and never treats unknown samples as clearance',()=>{
  const analysis={distanceM:100,points:[]},snapshot={distanceM:0,position:{lon:11,lat:45}};
  const map={getFreeCameraOptions:()=>({position:{toLngLat:()=>({lng:11,lat:44.99})}}),
    queryTerrainElevation:()=>100};
  const flat=routeVisibilityPitch(map,analysis,snapshot,0,55);
  assert.equal(flat.limit,55);assert.equal(flat.known,true);assert.ok(flat.samples<600);
  map.queryTerrainElevation=([lon,lat])=>100+(45-lat)*111195;
  const ridge=routeVisibilityPitch(map,analysis,snapshot,0,55);
  assert.ok(Math.abs(ridge.limit-40)<.01,'A 45-degree skyline needs a steeper-than-45-degree view');
  map.queryTerrainElevation=()=>null;
  assert.equal(routeVisibilityPitch(map,analysis,snapshot,0,55).known,false);
  assert.equal(routeVisibilityPitch(map,analysis,snapshot,0,55).limit,55,'Unknown is not occlusion or a nadir-loading camera');
});

test('visibility controller holds failures, limits angular speed, discards debt and resets old-route state',()=>{
  const c=createVisibilityPitch();let now=0;
  assert.equal(c.step(55,{limit:55,known:true},now,true).pitch,55);
  c.observe(false,now);
  let prior=55;
  for(let i=0;i<60;i++) {
    now+=16;const s=c.step(55,{limit:55,known:true},now);
    assert.ok(s.pitch<=prior+.001);assert.ok(prior-s.pitch<=16*.016+.001);prior=s.pitch;
  }
  assert.ok(prior<55);
  const resumed=c.step(55,{limit:55,known:true},now+60000);
  assert.ok(Math.abs(resumed.pitch-prior)<=16*.05+.001,'No hidden-time catch-up');
  c.reset();
  assert.deepEqual(c.step(20,{limit:20,known:true},now+60001,true),
    {pitch:20,target:20,desired:20,known:true,velocity:0,moving:false,pending:false,restricted:false});
  c.reset();c.step(55,{limit:53.4,known:true},0,true);
  for(let i=1;i<=400;i++)c.step(55,{limit:55,known:true},i*16);
  assert.equal(c.state(55).pitch,55,'Hysteresis must not strand the last less-than-two degrees of safe restoration');
});

test('visibility recovery callbacks cannot cross clear/bind generations; source geometry remains stable on seek',async()=>{
  const f=await terrainFixture({initialView:'side'});
  const source=f.map.getSource('route'),data=source.data;
  assert.deepEqual(data.geometry.coordinates,f.analysis.points.map(p=>[p.lon,p.lat]));
  source.setData=()=>{throw Error('A seek must not replace the route worker geometry');};
  f.handle.update({...f.snapshot,distanceM:80,position:{...positionAt(f.analysis,80),pointIndexes:[300,301]}},true);
  assert.equal(f.map.removed,0);
  assert.equal(source.data,data);
  f.map.clear=false;f.map.emit('render');f.advance(16);f.map.emit('render');
  const oldFrame=[...f.frames.values()][0];
  assert.equal(typeof oldFrame,'function');
  f.handle.clearRoute();
  const a={...f.analysis,identity:{...f.analysis.identity,revisionId:'second',geometrySha256:'second'}};
  assert.equal(f.handle.bindRoute({analysis:a,snapshot:{...f.snapshot,identity:a.identity,position:positionAt(a,0)}}),true);
  f.map.clear=true;f.map.emit('render');
  const before=JSON.stringify(f.container.dataset),poses=f.poses.length;
  oldFrame(1000);
  assert.equal(JSON.stringify(f.container.dataset),before);
  assert.equal(f.poses.length,poses);
  assert.equal(JSON.parse(f.container.dataset.visibility).moving,false);
  assert.equal(JSON.parse(f.container.dataset.frame).geometrySha256,'second');
  f.controller.abort();
});

test('dense actual poses are unthrottled; proof is sequenced at 200ms, with no status tick chatter',async()=>{
  const f=await terrainFixture();f.map.emit('render');
  for(let i=1;i<=1800;i++){
    f.advance(1000/60);
    const distanceM=i/20;
    f.handle.update({...f.snapshot,distanceM,position:positionAt(f.analysis,distanceM)});
    const stale=JSON.parse(f.container.dataset.frame);
    assert.equal(stale.current,false,'Previous pose proof cannot claim the new pose');
    f.map.emit('render');
    const pose=JSON.parse(f.container.dataset.pose),proof=JSON.parse(f.container.dataset.frame);
    assert.equal(pose.distanceM,distanceM,'Dense caller and marker/profile distance remain identical');
    if(proof.current)assert.equal(proof.sequence,pose.sequence);
  }
  assert.equal(f.poses.length,1801,'Real camera commands, not just RAF callbacks');
  assert.ok(JSON.parse(f.container.dataset.frame).proofSequence<=151);
  assert.deepEqual(f.statuses.map(s=>s.state),['available','ready'],'No ready/verifying flitter during valid motion');
  f.handle.dispose();assert.equal(f.frames.size,0);assert.equal(f.timers.size,0);
});

test('sparse known targets interpolate on route without another distance clock; commands and disposal flush',async()=>{
  const f=await terrainFixture();
  const target=distanceM=>({...f.snapshot,distanceM,position:positionAt(f.analysis,distanceM)});
  f.advance(200);f.handle.update(target(20));
  const start=f.poses.length;
  for(let i=0;i<10;i++)f.advance(20);
  assert.equal(f.poses.length-start,10);
  assert.deepEqual(f.presented.slice(-10).map(s=>s.distanceM),[2,4,6,8,10,12,14,16,18,20]);
  for(const s of f.presented)assert.deepEqual(s.position,positionAt(f.analysis,s.distanceM));
  f.advance(200);assert.equal(f.presented.at(-1).distanceM,20,'No extrapolation after target');
  f.handle.update({...target(70),phase:'paused'},true);
  assert.equal(f.presented.at(-1).distanceM,70,'Seek is exact and synchronous');
  f.handle.update(target(70));
  f.advance(200);f.handle.update(target(90));assert.ok(f.frames.size);
  f.handle.update({...target(90),phase:'paused'});
  assert.equal(f.presented.at(-1).distanceM,90);assert.equal(f.frames.size,0);
  f.handle.update(target(90));f.advance(200);f.handle.update(target(100));
  assert.equal(f.presented.at(-1).distanceM,100,'Exact endpoint');
  assert.equal(f.frames.size,0);
  f.handle.update(target(10),true);f.advance(200);f.handle.update(target(20));
  f.handle.dispose();const count=f.poses.length;f.advance(1000);
  assert.equal(f.poses.length,count);assert.equal(f.frames.size,0);
});

test('presentation interpolation and bounded yaw are frame-rate independent; gaps never catch up',async()=>{
  const f=await terrainFixture(),s=f.snapshot;
  for(const hz of [30,60,120]){
    const p=createRoutePresentation(f.analysis);
    p.push(s,0);p.push({...s,distanceM:80,position:positionAt(f.analysis,80)},200);
    let bearing=0;
    for(let i=1;i<=hz;i++)bearing=followBearing(90,bearing,1000/hz);
    assert.ok(Math.abs(bearing-12)<1e-8);
    for(let i=1;i<=hz/10;i++)p.sample(200+i*1000/hz);
    assert.equal(p.sample(300).distanceM,40);
    assert.equal(p.sample(400).distanceM,80);
    assert.equal(p.sample(40000).distanceM,80);
    assert.equal(p.push({...s,distanceM:90},40001).distanceM,90);
    assert.equal(p.pending(40001),false,'Suspension resets rather than paying a motion debt');
  }
  f.handle.dispose();
});

test('overview is framed once, manual owns viewport, hidden/reduced motion and disposal cancel interpolation',async()=>{
  const f=await terrainFixture(),s=f.snapshot;
  f.handle.update({...s,cameraMode:'overview'},true);
  for(let i=1;i<=30;i++){
    f.advance(16);f.handle.update({...s,cameraMode:'overview',distanceM:i,position:positionAt(f.analysis,i)});
  }
  assert.equal(f.map.fits,1,'Moving the overview rider does not repeatedly refit the map');
  f.map.emit('dragstart',{originalEvent:{}});
  const commands=f.poses.length;
  f.handle.update({...s,phase:'paused'});
  assert.equal(f.poses.length,commands,'Pause in manual mode never recenters');
  f.handle.update({...s,phase:'paused'},true);
  assert.equal(f.poses.length,commands+1,'Return is exact and immediate');
  f.handle.update(s);f.advance(200);
  f.handle.update({...s,distanceM:20,position:positionAt(f.analysis,20)});
  assert.ok(f.frames.size);
  f.document.hidden=true;f.document.events.visibilitychange();
  assert.equal(f.frames.size,0);
  const last=f.poses.length;f.advance(1000);
  assert.equal(f.poses.length,last,'Hidden time is not a second playback clock');
  f.document.hidden=false;
  f.handle.update({...s,distanceM:40,position:positionAt(f.analysis,40),phase:'paused'});
  assert.equal(f.presented.at(-1).distanceM,40);
  f.handle.update(s);f.advance(200);
  f.handle.update({...s,distanceM:20,position:positionAt(f.analysis,20),reducedMotion:true});
  assert.equal(f.frames.size,0,'Reduced motion never starts an interpolating RAF');
  f.handle.dispose();
  assert.deepEqual(f.document.events,{});
});
