// Native installed Chrome, real pinned Mapbox 2.15 WebGL, synthetic provider
// rasters. Never an authenticated provider/geographic-DEM qualification.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp,mkdir,readdir,readFile,realpath,rm } from 'node:fs/promises';
import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,extname,isAbsolute } from 'node:path';
import { crc32,deflateSync } from 'node:zlib';
import { build } from '../tools/build-release.mjs';
import { readRoutePack } from '../tools/route-pack.mjs';
import { browser,until } from './browser.mjs';

function png(rgb) {
  const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
  const chunk=(type,data)=>{
    const b=Buffer.concat([Buffer.from(type),data]);return Buffer.concat([u32(data.length),b,u32(crc32(b))]);
  };
  const rows=Array.from({length:256},(_,y)=>{
    if(typeof rgb!=='function')return Buffer.concat([Buffer.alloc(1),Buffer.alloc(256*3,Buffer.from(rgb))]);
    const row=Buffer.alloc(1+256*3);
    for(let x=0;x<256;x++)row.set(rgb(x,y),1+x*3);
    return row;
  });
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.from('00000100000001000802000000','hex')),
    chunk('IDAT',deflateSync(Buffer.concat(rows))),chunk('IEND',Buffer.alloc(0))]);
}
const instrumentation=`
window.nativeFrames=[];
window.nativeErrors=[];
mapboxgl.Map=class extends mapboxgl.Map {
  constructor(options) {
    const height=window.fixtureHeight ?? 100;
    super({...options,testMode:true,style:{version:8,sources:{
      satellite:{type:'raster',tiles:[location.origin+'/kotr27/fixture/sat/{z}/{x}/{y}'],tileSize:256,maxzoom:12},
      'rider-dem':{type:'raster-dem',tiles:[location.origin+'/kotr27/fixture/dem/'+height+'/{z}/{x}/{y}'],tileSize:256,maxzoom:11}
    },layers:[{id:'satellite',type:'raster',source:'satellite',paint:{'raster-fade-duration':0}}]}});
    window.nativeMap=this;
    this.on('error',e=>nativeErrors.push({message:e.error?.message,sourceId:e.sourceId}));
    this.on('render',()=>{
      const canvas=this.getCanvas(),gl=this.painter.context.gl;
      const pixels=new Uint8Array(canvas.width*canvas.height*4);
      gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      let green=0,orange=0,opaque=0;
      for(let i=0;i<pixels.length;i+=16) {
        if(pixels[i+3]>245)opaque++;
        if(Math.abs(pixels[i]-40)<8 && Math.abs(pixels[i+1]-130)<8)green++;
        if(pixels[i]>230 && pixels[i+1]>110 && pixels[i+1]<170 && pixels[i+2]<80)orange++;
      }
      window.nativeFrames.push({green,orange,opaque,total:pixels.length/16});
      if(window.nativeFrames.length>16)window.nativeFrames.shift();
    });
  }
};`;

// Passive observers in the served test artifact only. The production files,
// sync ticket checks, storage results, camera commands and proof remain intact.
// Exact-match guards make instrumentation drift a test error, not absent data.
function traceFocusModule(path,bytes) {
  let source=bytes.toString();
  const replace=(from,to)=>{
    assert.equal(source.split(from).length,2,`Unique lifecycle observation site: ${path}: ${from}`);
    source=source.replace(from,to);
  };
  if(path.startsWith('js/local-routes-view.')) {
    replace('const ticket=epoch, serial=++syncSerial;',
      `const ticket=epoch, serial=++syncSerial;
      window.focusLifecycle.record('sync.begin',{ticket,serial,epoch,syncSerial,ready});`);
    replace('await storageBarrier();',`await storageBarrier();
      window.focusLifecycle.record('sync.barrier',{ticket,serial,epoch,syncSerial,ready});`);
    replace('const result=await storage.read();',`const result=await storage.read();
      window.focusLifecycle.record('sync.read',{ticket,serial,epoch,syncSerial,ready});`);
    replace('renderList();changed();',`renderList();
      window.focusLifecycle.enterReconcile({epoch,syncSerial});
      try { changed(); } finally { window.focusLifecycle.leaveReconcile(); }`);
    replace("root.dataset.ready='true';",`root.dataset.ready='true';
      window.focusLifecycle.record('library.ready',{epoch,syncSerial,ready});`);
  } else if(path.startsWith('js/route-terrain-view.')) {
    replace('if (stopped || !ready || !s.position || document.hidden) return;',
      `window.focusLifecycle.record('update.request',{stopped,ready,hidden:document.hidden,force,
      zooming:map?.isZooming(),manual,
      pointing:typeof pointing==='undefined' ? null : pointing,
      touching:typeof touching==='undefined' ? null : touching});
    if (stopped || !ready || !s.position || document.hidden) return;
    window.focusLifecycle.enterUpdate({force,phase:s.phase});`);
    replace('if (!stopped && presentation.pending(now)) frame=requestAnimationFrame(tick);',
      `if (!stopped && presentation.pending(now)) frame=requestAnimationFrame(tick);
    window.focusLifecycle.leaveUpdate();`);
    replace('proof={...proof,current:false};\n      container.dataset.frame=JSON.stringify(proof);',
      `proof={...proof,current:false};
      container.dataset.frame=JSON.stringify(proof);
      window.focusLifecycle.record('proof.invalidated',{current:proof.current,poseSequence:proof.sequence});`);
  } else if(path.startsWith('js/route-playback.')) {
    replace('const requestId = state.requestId + 1;',`const requestId = state.requestId + 1;
    window.focusLifecycle.record('playback.select',{requestId,distance,chapterId,stack:new Error().stack});`);
    replace("state.phase = chapterId !== null || distance > 0 ? 'paused' : 'ready';",
      `state.phase = chapterId !== null || distance > 0 ? 'paused' : 'ready';
      window.focusLifecycle.record('playback.selected',{requestId,phase:state.phase,distanceM:state.distanceM});`);
  } else if(path.startsWith('js/site-shell.')) {
    replace("shell.dataset.ready = 'true';",`shell.dataset.ready = 'true';
  window.focusLifecycle.record('shell.ready');`);
  }
  return source;
}

const focusLifecycleProbe=`
(()=>{
  const events=[],listeners=new Set(),reconciles=[],updates=[];
  let sequence=0,focusId=0,updateId=0;
  const record=(type,data={})=>{
    const entry={sequence:++sequence,at:performance.now(),type,focusId,
      reconcile:reconciles.at(-1),updateId:updates.at(-1),
      libraryReady:document.getElementById('local-library')?.dataset.ready,...data};
    events.push(entry);if(events.length>128)events.shift();
    for(const listener of listeners)listener(entry);
    return entry;
  };
  window.focusLifecycle={
    events,listeners,record,
    enterReconcile(data){reconciles.push(data);record('reconcile.enter');},
    leaveReconcile(){record('reconcile.exit');reconciles.pop();},
    enterUpdate(data){updates.push(++updateId);record('update.enter',data);},
    leaveUpdate(){record('update.exit',{sample:window.pointerProbe?.sample()});updates.pop();}
  };
  window.addEventListener('focus',e=>{focusId++;record('focus',{trusted:e.isTrusted});});
  window.addEventListener('blur',e=>record('blur',{trusted:e.isTrusted}));
})();`;

async function disposeFixture({cleanups,server,jobs,temp,errors,stage=()=>{}}) {
  const failures=[];
  const attempt=async(name,operation)=>{
    stage(name+'.begin');
    try {await operation();stage(name+'.done');}
    catch(error) {
      failures.push(error);
      stage(name+'.failed',{message:String(error.message??error),stack:error.stack?.slice(0,4000)});
    }
  };
  // A rejected browser/profile cleanup must not strand the HTTP listener.
  // Finish every owned teardown step, then fail with the original error(s).
  for(const close of cleanups)await attempt('teardown.browser',close);
  await attempt('teardown.server',async()=>{
    if(!server?.listening)return;
    const closed=new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    server.closeAllConnections();await closed;
  });
  await attempt('teardown.jobs',async()=>{
    const settled=await Promise.allSettled([...jobs]);
    failures.push(...settled.filter(r=>r.status==='rejected').map(r=>r.reason));
  });
  await attempt('teardown.files',()=>rm(temp,{recursive:true,force:true}));
  await attempt('teardown.errors',()=>assert.deepEqual(errors,[]));
  if(failures.length===1)throw failures[0];
  if(failures.length)throw new AggregateError(failures,'Fixture teardown failed');
}

test('native fixture teardown releases later resources and preserves cleanup failures',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'kotr-flyover-cleanup-')),server=createServer();
  server.listen(0,'127.0.0.1');await once(server,'listening');
  // Emergency cleanup belongs only to this regression test, not the fixture.
  t.after(async()=>{
    if(server.listening) {const closed=once(server,'close');server.close();server.closeAllConnections();await closed;}
    await rm(temp,{recursive:true,force:true});
  });
  const failure=Error('injected browser cleanup failure'),calls=[];
  await assert.rejects(disposeFixture({
    cleanups:[async()=>{calls.push('first');throw failure;},async()=>calls.push('second')],
    server,jobs:new Set(),temp,errors:[],
  }),error=>error===failure);
  assert.equal(server.listening,false,'a browser cleanup error must not leave the HTTP listener alive');
  assert.deepEqual(calls,['first','second'],'later owned browser cleanups still execute');
  await assert.rejects(readdir(temp),{code:'ENOENT'});
});

test('native fixture teardown drains jobs and reports every failure without masking assertions',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'kotr-flyover-cleanup-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const failure=Error('injected Fetch job failure');let drained=false;
  const job=new Promise((_,reject)=>setTimeout(()=>{drained=true;reject(failure);},10));
  job.catch(()=>{}); // The teardown still inspects the original rejected promise.
  await assert.rejects(disposeFixture({
    cleanups:[],jobs:new Set([job]),temp,errors:['observed fixture error'],
  }),error=>{
    assert.ok(error instanceof AggregateError);
    assert.equal(error.errors.length,2);
    assert.equal(error.errors[0],failure);
    assert.ok(error.errors[1] instanceof assert.AssertionError);
    return true;
  });
  assert.equal(drained,true);
  await assert.rejects(readdir(temp),{code:'ENOENT'});
});

async function fixture(t,{real=false,headless=true,traceFocus=false}={}) {
  const temp=await mkdtemp(join(tmpdir(),'kotr-flyover-')),out=join(temp,'public');
  const cleanups=[],jobs=new Set(),errors=[],network=[],lifecycle=[];
  const jobDetails=new Map(),diagnosticPath=process.env.FLYOVER_DIAGNOSTICS;
  if(diagnosticPath)assert.ok(isAbsolute(diagnosticPath),'Fixture diagnostics require an absolute external path');
  let phase='initializing',records=0;
  let server,ridge;
  const resources=()=>({phase,serverListening:!!server?.listening,jobs:jobs.size,
    pending:[...jobDetails.values()].slice(-12).map(p=>({...p,ageMs:Math.round(performance.now()-p.at)})),
    errors:errors.slice(-8),resourceTypes:process.getActiveResourcesInfo()});
  const record=(event,detail={})=>{
    if(!diagnosticPath || records++>=128)return;
    const entry={test:t.name,at:new Date().toISOString(),event,...detail};
    // Immediate durable evidence, independent of buffered test reporters.
    // Only public fixture paths (never query strings), bounded stacks and counts.
    const full=JSON.stringify(entry);
    const line=full.length<=16384?full:JSON.stringify({
      test:t.name,at:entry.at,event,truncated:true,detail:full.slice(0,6000),
    });
    appendFileSync(diagnosticPath,line+'\n');
    console.log('Fixture diagnostic: '+line);
  };
  const stage=(next,detail={})=>{phase=next;record(next,{...resources(),...detail});};
  const errorDetail=e=>({name:e.name,code:e.code,message:String(e.message??e).slice(0,2000),stack:e.stack?.slice(0,4000),
    errors:e instanceof AggregateError?e.errors.slice(0,8).map(error=>({message:String(error.message??error).slice(0,2000),stack:error.stack?.slice(0,2000)})):undefined});
  const track=(operation,kind,path)=>{
    const job=operation.finally(()=>{jobs.delete(job);jobDetails.delete(job);});
    jobs.add(job);jobDetails.set(job,{kind,path,at:performance.now()});return job;
  };
  const monitor=(error,origin)=>record('node.uncaught',{origin,error:errorDetail(error),...resources()});
  if(diagnosticPath)process.on('uncaughtExceptionMonitor',monitor);
  const watchdog=diagnosticPath?setInterval(()=>record('fixture.resources',resources()),10000):null;
  watchdog?.unref(); // Diagnostic only; never keeps a passing process alive.
  stage('fixture.begin');
  t.after(async()=>{
    stage('teardown.begin');
    try {
      await disposeFixture({cleanups,server,jobs,temp,errors,stage});
      stage('teardown.done');
    } catch(error) {
      record('teardown.error',{error:errorDetail(error),...resources()});
      throw error;
    } finally {
      clearInterval(watchdog);process.off('uncaughtExceptionMonitor',monitor);
    }
  });
  let source='.';
  if(process.env.FLYOVER_BASELINE) {
    const revision=process.env.FLYOVER_BASELINE;
    assert.match(revision,/^[a-f0-9]{40}$/,'Baseline requires an exact commit');
    source=join(temp,'source');await mkdir(source);source=await realpath(source);
    // Only tracked public build inputs, never the dirty checkout, instructions
    // or local/private files. The temporary source and build are both removed.
    const archive=execFileSync('git',['archive',revision,'--','index.html','explore.html','assets','js',
      'prototypes/rider-first/app.mjs','prototypes/rider-first/style.css'],{maxBuffer:64*1024*1024});
    execFileSync('tar',['-x','-C',source],{input:archive});
    t.diagnostic(`Pristine public build inputs: ${revision}`);
  }
  await build(source,out);
  const {pack}=await readRoutePack(source),files=await readdir(out,{recursive:true});
  let sdk,css;
  if(real) {
    const js=process.env.MAPBOX_GL_215 ? await readFile(process.env.MAPBOX_GL_215,'utf8') :
      await fetch('https://api.mapbox.com/mapbox-gl-js/v2.15.0/mapbox-gl.js').then(r=>{assert.equal(r.status,200);return r.text();});
    sdk=js+instrumentation;
    css=await fetch('https://api.mapbox.com/mapbox-gl-js/v2.15.0/mapbox-gl.css').then(r=>{assert.equal(r.status,200);return r.text();});
  }
  const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.gpx':'application/xml'};
  async function serve(req,res) {
    const path=new URL(req.url,'http://localhost').pathname.slice('/kotr27/'.length)||'index.html';
    if(path.startsWith('fixture/')) {
      if(path.startsWith('fixture/missing-dem/') || path.startsWith('fixture/missing-imagery/'))
        return res.writeHead(404).end();
      const h=Number(path.split('/')[2]),v=Math.round((h+10000)*10);
      let tile;
      if(path.startsWith('fixture/dem/') && ridge){
        const [z,tx,ty]=path.split('/').slice(3).map(Number);
        const mx=(ridge.lon+180)/360,my=(1-Math.log(Math.tan(Math.PI/4+ridge.lat*Math.PI/360))/Math.PI)/2;
        tile=png((x,y)=>{
          const dx=(tx+(x+.5)/256)/2**z-mx,dy=(ty+(y+.5)/256)/2**z-my;
          const distance=Math.hypot(dx,dy)*40075016.68557849*Math.cos(ridge.lat*Math.PI/180);
          const wall=distance>800 && distance<1600 ? 3000 : 0;
          const value=Math.round((h+wall+10000)*10);
          return [value>>16,(value>>8)&255,value&255];
        });
      } else tile=path.startsWith('fixture/dem/') ? png([v>>16,(v>>8)&255,v&255]) : png([40,130,80]);
      return res.writeHead(200,{'Content-Type':'image/png'}).end(tile);
    }
    if(!files.includes(path) || !types[extname(path)])return res.writeHead(404).end();
    let data=path.startsWith('js/config.') ? "window.KOTR_CONFIG={MAPBOX_TOKEN:'pk.fixture'};" : await readFile(join(out,path));
    if(traceFocus && /js\/(?:local-routes-view|route-terrain-view|route-playback|site-shell)\./.test(path))
      data=traceFocusModule(path,data);
    res.writeHead(200,{'Content-Type':types[extname(path)],'Cache-Control':'no-store'}).end(data);
  }
  server=createServer((req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname;
    track(serve(req,res).catch(e=>{
      errors.push(String(e));record('serve.error',{path,error:errorDetail(e)});res.destroy();
    }),'serve',path);
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const b=await browser({after:fn=>cleanups.push(fn)},(m,cmd)=>{
    if(m.method==='Runtime.exceptionThrown') {
      const e=m.params.exceptionDetails;
      record('browser.exception',{text:e.text,description:e.exception?.description?.slice(0,4000),
        frames:e.stackTrace?.callFrames?.slice(0,8).map(f=>({...f,url:f.url.split('?')[0]}))});
    }
    if(m.method==='Network.requestWillBeSent')network.push(m.params.request.url);
    if(m.method==='Page.lifecycleEvent')lifecycle.push(m.params);
    if(m.method==='Fetch.requestPaused') {
      const p=m.params,url=p.request.url;
      const body=url.endsWith('mapbox-gl.js') ? sdk : url.endsWith('mapbox-gl.css') ? css : '';
      const path=new URL(url).pathname,method=real && body?'Fetch.fulfillRequest':'Fetch.failRequest';
      track((real && body ? cmd('Fetch.fulfillRequest',{requestId:p.requestId,responseCode:200,
        responseHeaders:[{name:'Content-Type',value:url.endsWith('.css') ? 'text/css' : 'text/javascript'}],
        body:Buffer.from(body).toString('base64')}) :
        cmd('Fetch.failRequest',{requestId:p.requestId,errorReason:'BlockedByClient'}))
        .catch(e=>{errors.push(String(e));record('fetch.error',{method,path,requestId:p.requestId,error:errorDetail(e),...resources()});}),
      method,path);
    }
  },{headless,diagnostic:(event,detail)=>record(event,{...detail,...resources()})});
  stage('fixture.browser.ready');
  await b.cmd('Page.enable');await b.cmd('Network.enable');
  if(traceFocus)await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:focusLifecycleProbe});
  await b.cmd('Page.setLifecycleEventsEnabled',{enabled:true});
  await b.cmd('Fetch.enable',{patterns:[{urlPattern:'https://*'}]});
  const base=`http://127.0.0.1:${server.address().port}/kotr27/`;
  const session=files.find(f=>f.startsWith('js/route-session.')),shell=files.find(f=>f.startsWith('js/site-shell.'));
  const evaluate=async expression=>{
    const r=await b.cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    assert.ok(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;
  };
  const command=(name,...args)=>evaluate(`import('./${session}').then(m=>m.routePlayback.${name}(...${JSON.stringify(args)}))`);
  async function navigate(r) {
    const url=base+`explore.html?area=explore&view=flyover&route=${r.id}&rev=${r.currentRevisionId}`;
    const nav=await b.cmd('Page.navigate',{url});
    // Wait the destination loader's DOMContentLoaded, not an evaluation racing
    // the expected replacement of the old CDP execution context.
    await until(()=>lifecycle.some(e=>e.loaderId===nav.loaderId && e.name==='DOMContentLoaded'));
    await until(()=>b.js(`!document.getElementById('route-flyover')?.hidden && !!document.getElementById('flyover-seek') &&
      document.getElementById('trip-planner')?.dataset.ready==='true'`));
    // Planner/route snapshots may precede the shell's final startup render,
    // which selects the URL distance again. Await the existing authoritative
    // lifecycle promise before issuing a test seek; do not race that selection.
    await evaluate(`import('./${shell}').then(m=>m.shellReady).then(()=>true)`);
    // The visible analysis panel can precede the shared controller's async
    // selection. Do not seek a null position before terrain is even enabled.
    await until(async()=>{
      const s=await command('getSnapshot');
      return s.identity?.routeId===r.id && s.identity?.revisionId===r.currentRevisionId && s.position;
    });
  }
  return {...b,base,pack,files,network,navigate,evaluate,command,traceStage:stage,traceError:(event,error)=>record(event,{error:errorDetail(error),...resources()}),setRidge:p=>{ridge=p;},
    snapshot:()=>command('getSnapshot'),
    select:r=>evaluate(`import('./${shell}').then(m=>m.navigateSelection({area:'explore',view:'flyover',routeId:'${r.id}',revisionId:'${r.currentRevisionId}',dayId:null,variantId:null}))`),
  };
}

test('native Chrome packaged controls: all seven, reduced motion, rapid cameras, denied SDK, exact times',async t=>{
  const f=await fixture(t);
  await f.cmd('Emulation.setDeviceMetricsOverride',{width:375,height:850,deviceScaleFactor:1,mobile:true});
  await f.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await f.navigate(f.pack.catalog.routes[0]);
  t.diagnostic(JSON.stringify(await f.cmd('Browser.getVersion')));
  for(const r of f.pack.catalog.routes) {
    await f.select(r);
    await until(async()=>(await f.snapshot()).identity?.routeId===r.id);
    await f.command('seekDistance',(await f.snapshot()).totalDistanceM/2);
    const before=await f.snapshot();
    for(const mode of ['follow','overview','side','cinematic','side','overview']) {
      await f.js(`document.getElementById('flyover-${mode}').click()`);
      const after=await f.snapshot();
      for(const key of ['distanceM','position','estimatedRide','recordedClock'])assert.deepEqual(after[key],before[key]);
      assert.equal(after.cameraMode,mode);
    }
    if(r.name.startsWith('D4S'))assert.equal(before.estimatedRide.status,'unavailable');
    assert.ok(await f.js(`document.documentElement.scrollWidth<=innerWidth`));
    assert.equal(await f.js(`document.querySelectorAll('#route-flyover canvas').length`),0);
  }
  assert.ok(!f.network.some(u=>u.startsWith('https:')),'zero provider requests before opt-in');
  await f.js(`document.getElementById('route-flyover').focus()`);
  await f.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'3',code:'Digit3',windowsVirtualKeyCode:51,text:'3'});
  assert.equal((await f.snapshot()).cameraMode,'side');
  const touch=await f.js(`(()=>{
    const b=document.getElementById('flyover-cinematic');b.scrollIntoView({block:'center'});
    const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  await f.cmd('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[touch]});
  await f.cmd('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await until(async()=>(await f.snapshot()).cameraMode==='cinematic');
  await f.js(`document.getElementById('flyover-seek').focus()`);
  await f.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  const before=await f.snapshot();
  await f.js(`document.getElementById('flyover-enable').click()`);
  await until(()=>f.js(`document.getElementById('route-flyover').dataset.status==='unavailable'`));
  assert.equal((await f.snapshot()).distanceM,before.distanceM);
  assert.equal((await f.snapshot()).renderer.enabled,false);
  assert.ok(await f.js(`!document.getElementById('route-briefing').hidden`));
  assert.equal(await f.js(`document.querySelectorAll('#route-flyover canvas').length`),0);
  assert.deepEqual(f.exceptions,[]);
});

// Read-only bounded diagnostics: no visibility override, synthetic map input,
// animation suppression or application readiness changes.
async function installPointerProbe(f) {
  await f.js(`(()=>{
    window.pointerProbe?.dispose();
    const canvas=nativeMap.getCanvas(),container=document.getElementById('official-terrain');
    const describe=e=>e?{tag:e.tagName,id:e.id,classes:typeof e.className==='string'?e.className:''}:null;
    const box=r=>({x:r.x,y:r.y,width:r.width,height:r.height});
    const rect=e=>box(e.getBoundingClientRect());
    const history=[],events=[],shifts=[],updates=[],focus=[];let frame,scrollAt=null,renderAt=null,previous;
    const push=(list,value)=>{list.push(value);if(list.length>16)list.shift();};
    const sample=(point=null)=>{
      const r=rect(canvas),p=point??{x:r.x+r.width*.4,y:r.y+r.height*.4},style=getComputedStyle(canvas);
      return {at:performance.now(),point:p,rect:r,hit:describe(document.elementFromPoint(p.x,p.y)),
        hitCanvas:document.elementFromPoint(p.x,p.y)===canvas,
        scroll:{x:scrollX,y:scrollY,lastAt:scrollAt},viewport:{width:innerWidth,height:innerHeight,
          visual:visualViewport?{x:visualViewport.offsetLeft,y:visualViewport.offsetTop,width:visualViewport.width,
            height:visualViewport.height,scale:visualViewport.scale}:null},
        focused:document.hasFocus(),canvas:{connected:canvas.isConnected,visibility:style.visibility,display:style.display,
          pointerEvents:style.pointerEvents,opacity:style.opacity},
        containerVisibility:getComputedStyle(container).visibility,
        render:{at:renderAt,status:document.getElementById('route-flyover').dataset.status,
          proof:container.dataset.frame?JSON.parse(container.dataset.frame):null,moving:nativeMap.isMoving()}};
    };
    const scroll=()=>{scrollAt=performance.now();},render=()=>{renderAt=performance.now();};
    const focused=e=>push(focus,{at:performance.now(),type:e.type,trusted:e.isTrusted,target:describe(e.target)});
    window.addEventListener('focus',focused);window.addEventListener('blur',focused);
    const input=e=>push(events,{at:performance.now(),type:e.type,trusted:e.isTrusted,
      buttons:e.buttons,x:e.clientX,y:e.clientY,target:describe(e.target),state:sample({x:e.clientX,y:e.clientY})});
    const jump=nativeMap.jumpTo;
    nativeMap.jumpTo=function(...args){
      const stack=new Error().stack,limit=Error.stackTraceLimit;let fullStack;
      try {Error.stackTraceLimit=32;fullStack=new Error().stack;}
      finally {Error.stackTraceLimit=limit;}
      push(updates,{at:performance.now(),stack,fullStack});return jump.apply(this,args);
    };
    const mutations=new MutationObserver(()=>push(history,sample()));
    mutations.observe(container,{attributes:true,attributeFilter:['style','data-frame']});
    document.addEventListener('scroll',scroll,true);nativeMap.on('render',render);
    for(const type of ['mousedown','mousemove','mouseup'])document.addEventListener(type,input,true);
    const observer=new PerformanceObserver(list=>{
      for(const entry of list.getEntries())push(shifts,{at:entry.startTime,value:entry.value,
        sources:(entry.sources??[]).slice(0,3).map(s=>({node:describe(s.node),previous:box(s.previousRect),current:box(s.currentRect)}))});
    });observer.observe({type:'layout-shift',buffered:false});
    function tick() {
      const s=sample(),key=JSON.stringify([s.rect,s.hit,s.scroll.x,s.scroll.y,s.containerVisibility,s.render.status,s.render.proof]);
      if(key!==previous){push(history,s);previous=key;}frame=requestAnimationFrame(tick);
    }
    window.pointerProbe={sample,history,events,shifts,updates,focus,dispose(){
      cancelAnimationFrame(frame);observer.disconnect();document.removeEventListener('scroll',scroll,true);
      mutations.disconnect();nativeMap.jumpTo=jump;
      window.removeEventListener('focus',focused);window.removeEventListener('blur',focused);
      nativeMap.off('render',render);
      for(const type of ['mousedown','mousemove','mouseup'])document.removeEventListener(type,input,true);
    }};tick();
  })()`);
}

async function stableCanvas(f) {
  const result=await f.evaluate(`new Promise(resolve=>{
    let previous=null,frame;
    const deadline=setTimeout(()=>{cancelAnimationFrame(frame);resolve({error:'Canvas did not become stably hittable',last:pointerProbe.sample()});},5000);
    function check() {
      const s=pointerProbe.sample();
      const ready=s.hitCanvas && s.canvas.connected && s.canvas.visibility==='visible' &&
        s.containerVisibility==='visible' && s.render.status==='ready' && s.render.proof?.ok &&
        s.render.proof.current && !s.render.moving;
      const key=ready?JSON.stringify([s.rect,s.scroll.x,s.scroll.y,s.viewport]):null;
      if(key!==null && key===previous) {clearTimeout(deadline);resolve(s);return;}
      if(s.render.status==='unavailable') {clearTimeout(deadline);resolve({error:'Terrain unavailable',last:s});return;}
      previous=key;frame=requestAnimationFrame(check);
    }
    frame=requestAnimationFrame(check);
  })`);
  assert.ok(!result.error,JSON.stringify(result));
  return result;
}

async function nativeDrag(f,t) {
  await installPointerProbe(f);
  try {
    await f.js(`nativeMap.getCanvas().scrollIntoView({block:'center',behavior:'instant'})`);
    const hover=await stableCanvas(f);
    // Native hover can focus the page, causing local-library reconciliation →
    // shell render → terrain revalidation. Two RAFs BEFORE that input
    // cannot establish readiness AFTER it. Never retry a failed press/gesture.
    await f.cmd('Input.dispatchMouseEvent',{type:'mouseMoved',...hover.point,button:'none',buttons:0});
    const hit=await stableCanvas(f),drag=hit.point;
    assert.equal(hit.hitCanvas,true,'Native press requires a visible, verified, stable canvas hit.');
    await f.cmd('Input.dispatchMouseEvent',{type:'mousePressed',...drag,button:'left',buttons:1,clickCount:1});
    try {
      const press=await f.js(`pointerProbe.events.find(e=>e.type==='mousedown')`);
      assert.ok(press?.trusted && press.buttons===1 && press.target.tag==='CANVAS' &&
        press.state.hitCanvas && press.state.containerVisibility==='visible',
      `The single native press must actually reach the visible canvas: ${JSON.stringify(press)}`);
      await f.cmd('Input.dispatchMouseEvent',{type:'mouseMoved',x:drag.x+20,y:drag.y+20,button:'left',buttons:1});
      await until(()=>f.js(`document.getElementById('flyover-orientation').textContent.includes('Manual')`));
    } finally {
      await f.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:drag.x+20,y:drag.y+20,button:'left',buttons:0,clickCount:1});
    }
    await until(()=>f.js('!nativeMap.isMoving()'));
    assert.match(await f.js(`document.getElementById('flyover-orientation').textContent`),/Manual/);
    const evidence=await f.js(`({events:pointerProbe.events,focus:pointerProbe.focus,updates:pointerProbe.updates})`);
    const focusRefresh=evidence.updates.find(e=>e.stack.includes('local-routes-view'));
    if(focusRefresh)t.diagnostic(`Native hover focus-refresh settled before single trusted canvas press: ${JSON.stringify({
      focus:evidence.focus,refreshAt:focusRefresh.at,readyAt:hit.at,
      events:evidence.events.map(e=>({at:e.at,type:e.type,trusted:e.trusted,buttons:e.buttons,target:e.target,
        visibility:e.state.containerVisibility})),
    })}`);
  } catch(error) {
    t.diagnostic(`Native drag failure: ${JSON.stringify(await f.js(`({
      current:pointerProbe.sample(),history:pointerProbe.history,events:pointerProbe.events,
      shifts:pointerProbe.shifts,updates:pointerProbe.updates,focus:pointerProbe.focus})`))}`);
    throw error;
  } finally {
    f.traceStage('drag.probe.dispose.begin');
    await f.js('pointerProbe.dispose()');
    f.traceStage('drag.probe.dispose.done');
  }
}

async function nativeClick(f,id) {
  await f.evaluate(`new Promise(resolve=>{
    document.getElementById(${JSON.stringify(id)}).scrollIntoView({block:'center'});
    requestAnimationFrame(()=>requestAnimationFrame(resolve));
  })`);
  const point=await f.js(`(()=>{
    const r=document.getElementById(${JSON.stringify(id)}).getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  assert.equal(await f.js(`document.elementFromPoint(${point.x},${point.y})?.id`),id);
  await f.cmd('Input.dispatchMouseEvent',{type:'mouseMoved',...point,button:'none',buttons:0});
  for(const type of ['mousePressed','mouseReleased'])
    await f.cmd('Input.dispatchMouseEvent',{type,...point,button:'left',buttons:type==='mousePressed' ? 1 : 0,clickCount:1});
}

test('native focus refresh retains terrain but invalidates stale proof before a verified drag', {timeout:120000},async t=>{
  const f=await fixture(t,{real:true,traceFocus:true});
  try {
  await f.cmd('Emulation.setDeviceMetricsOverride',{width:800,height:900,deviceScaleFactor:1,mobile:false});
  await f.navigate(f.pack.catalog.routes.find(r=>r.name.startsWith('D1')));
  await f.command('seekDistance',(await f.snapshot()).totalDistanceM*.5);
  await f.js(`window.fixtureHeight=${(await f.snapshot()).position.rawElevationM}`);
  await f.js(`document.getElementById('flyover-enable').click()`);
  await until(()=>f.js(`document.getElementById('official-terrain').style.visibility==='visible'`));
  const before=await f.snapshot();
  await installPointerProbe(f);
  await f.evaluate(`new Promise(resolve=>{
    nativeMap.getCanvas().scrollIntoView({block:'center'});
    requestAnimationFrame(()=>requestAnimationFrame(resolve));
  })`);
  const old=await stableCanvas(f);
  // Follow the accepted focus/storage sync into its synchronous renderer update.
  // Observe proof at that update's return, before another render can replace it.
  // A native focus may supersede the notification's ticket: observe the actual
  // accepted reconciliation, never assume the first synthetic ticket won.
  const result=await f.evaluate(`new Promise(resolve=>{
    const probe=focusLifecycle,start=probe.record('control.begin').sequence;
    const finish=value=>{
      clearTimeout(deadline);probe.listeners.delete(observe);
      resolve({...value,trace:probe.events.slice(),pointer:{
        current:pointerProbe.sample(${JSON.stringify(old.point)}),updates:pointerProbe.updates,
        focus:pointerProbe.focus,events:pointerProbe.events}});
    };
    const observe=e=>{
      if(e.type==='reconcile.exit' && e.sequence>start && e.reconcile &&
          probe.events.some(r=>r.type==='sync.read' && r.sequence>start &&
            r.serial===e.reconcile.syncSerial && r.ticket===e.reconcile.epoch &&
            r.serial===r.syncSerial && r.ticket===r.epoch)) {
        const update=probe.events.findLast(r=>r.type==='update.exit' && r.sequence>start &&
          r.reconcile?.syncSerial===e.reconcile.syncSerial && r.reconcile?.epoch===e.reconcile.epoch);
        if(update)finish({update,reconciled:e});
      }
    };
    const deadline=setTimeout(()=>finish({error:'No accepted focus sync completed a renderer update'}),5000);
    probe.listeners.add(observe);
    window.dispatchEvent(new Event('focus'));
  })`);
  // Print bounded causal evidence before any assertion, including on timeout.
  t.diagnostic(`Focus lifecycle: ${JSON.stringify({...result,
    trace:result.trace.map(({sample,...e})=>({...e,...(sample ? {proof:sample.render.proof} : {})})),
    pointer:{...result.pointer,updateCount:result.pointer.updates.length,
      legacyStackMatch:result.pointer.updates.some(e=>e.stack.includes('local-routes-view') && e.stack.includes('route-terrain-view')),
      extendedStackMatch:result.pointer.updates.some(e=>e.fullStack.includes('local-routes-view') && e.fullStack.includes('route-terrain-view')),
      updates:result.pointer.updates.slice(-2)}})}`);
  assert.ok(!result.error,result.error);
  const negative=result.update.sample;
  const begin=result.trace.find(e=>e.type==='update.enter' && e.updateId===result.update.updateId);
  assert.ok(begin && begin.reconcile.syncSerial===result.update.reconcile.syncSerial,
    'Proof observation belongs to the accepted reconciliation renderer update');
  assert.equal(old.hitCanvas,true);
  assert.equal(negative.hitCanvas,true,'A transient revalidation must not hide a presented canvas.');
  assert.equal(negative.containerVisibility,'visible');
  assert.deepEqual(negative.rect,old.rect,'Revalidation does not change hit geometry.');
  assert.equal(negative.scroll.y,old.scroll.y);
  assert.equal(negative.render.status,'ready','Pose invalidation alone must not chatter ready/verifying.');
  assert.equal(negative.render.proof.current,false,'A previous frame cannot qualify the new camera update.');
  assert.equal(result.pointer.events.length,0,'No mouse input before the actual canvas is hittable.');
  await nativeDrag(f,t);
  f.traceStage('focus.snapshot.begin');
  const after=await f.snapshot();
  f.traceStage('focus.snapshot.done');
  for(const key of ['distanceM','position','estimatedRide','recordedClock']) {
    f.traceStage('focus.assert.'+key);
    assert.deepEqual(after[key],before[key]);
  }
  f.traceStage('focus.assert.exceptions',{exceptions:f.exceptions.slice(-8)});
  assert.deepEqual(f.exceptions,[]);
  f.traceStage('focus.body.done');
  } catch(error) {f.traceError('focus.body.error',error);throw error;}
});

test('native same-preset reselection and refinements reconcile manual UI with the actual camera', {timeout:120000},async t=>{
  const f=await fixture(t,{real:true,traceFocus:true});
  await f.cmd('Emulation.setDeviceMetricsOverride',{width:800,height:900,deviceScaleFactor:1,mobile:false});
  const route=f.pack.catalog.routes.find(r=>r.name.startsWith('D1'));
  await f.navigate(route);
  await f.command('seekDistance',(await f.snapshot()).totalDistanceM*.5);
  await f.js(`window.fixtureHeight=${(await f.snapshot()).position.rawElevationM}`);
  await nativeClick(f,'flyover-enable');
  const painted=()=>until(()=>f.js(`document.getElementById('official-terrain').style.visibility==='visible' &&
    document.getElementById('route-flyover').dataset.status==='ready' &&
    JSON.parse(document.getElementById('official-terrain').dataset.frame||'{}').current && !nativeMap.isMoving()`));
  await painted();
  const camera=()=>f.js(`({lng:nativeMap.getCenter().lng,lat:nativeMap.getCenter().lat,
    pitch:nativeMap.getPitch(),zoom:nativeMap.getZoom(),bearing:nativeMap.getBearing()})`);
  const sameCamera=(actual,expected)=>{
    // Terrain-adjusted fitBounds can vary by a few millionths of a zoom level.
    // 1e-4 zoom is <0.06 px across this viewport; route/model equality below is exact.
    for(const key of Object.keys(expected))assert.ok(Math.abs(actual[key]-expected[key])<(key==='zoom' ? 1e-4 : 1e-6),
      `${key}: expected ${expected[key]}, actual ${actual[key]}`);
  };
  let trackingCaptured=false;
  async function assertTracking(mode,before) {
    await painted();
    const after=await f.snapshot();
    if(!trackingCaptured || after.phase!=='paused') {
      trackingCaptured=true;
      t.diagnostic(`Tracking lifecycle: ${JSON.stringify({mode,before:{phase:before.phase,distanceM:before.distanceM},
        after:{phase:after.phase,distanceM:after.distanceM},
        trace:await f.js(`focusLifecycle.events.filter(e=>e.type.startsWith('playback.') ||
          e.type.startsWith('sync.') || e.type==='focus' || e.type==='library.ready' || e.type==='shell.ready').slice(-24)`)})}`);
    }
    for(const key of ['distanceM','position','estimatedRide','recordedClock'])assert.deepEqual(after[key],before[key]);
    assert.equal(after.cameraMode,mode);
    assert.equal(after.phase,'paused');
    assert.equal(await f.js(`document.getElementById('flyover-${mode}').getAttribute('aria-pressed')`),'true');
    assert.doesNotMatch(await f.js(`document.getElementById('flyover-orientation').textContent`),/Manual/);
    assert.doesNotMatch(await f.js(`document.getElementById('flyover-status').textContent`),/Manual/);
    assert.equal(await f.js(`JSON.parse(document.getElementById('official-terrain').dataset.frame).ok`),true);
  }
  for(const mode of ['follow','overview','side','cinematic']) {
    await nativeClick(f,`flyover-${mode}`);await painted();
    const expected=await camera(),before=await f.snapshot();
    await nativeDrag(f,t);
    const dragged=await camera();
    assert.ok(Math.hypot(dragged.lng-expected.lng,dragged.lat-expected.lat)>1e-6,'native drag actually moved the camera');
    assert.equal(await f.js(`document.getElementById('flyover-${mode}').getAttribute('aria-pressed')`),'false');
    await nativeClick(f,`flyover-${mode}`);await painted();
    sameCamera(await camera(),expected);
    await assertTracking(mode,before);
    t.diagnostic(`${mode}: trusted drag → same preset restored actual camera and all shared projections.`);
  }
  await nativeClick(f,'flyover-follow');await painted();
  await f.js(`document.querySelector('#route-flyover details').open=true`);
  for(const [key,value] of [['pitch',40],['zoom',12]]) {
    const before=await f.snapshot();
    await nativeDrag(f,t);
    await f.js(`(()=>{
      const input=document.getElementById('flyover-${key}');input.value=${value};
      input.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    if (key==='zoom') {
      await painted();
      assert.match(await f.js(`document.getElementById('flyover-status').textContent`),/Manual/);
      assert.equal((await f.snapshot()).distanceM,before.distanceM);
      assert.ok(Math.abs((await camera()).zoom-value)<1e-6);
      await nativeClick(f,'flyover-return');
    }
    await assertTracking('follow',before);
    const actual=await camera();
    assert.ok(Math.abs(actual.lng-before.position.lon)<1e-6 && Math.abs(actual.lat-before.position.lat)<1e-6);
    assert.ok(Math.abs(actual[key]-value)<1e-6);
  }
  await nativeClick(f,'flyover-side');await painted();
  const beforeSide=await f.snapshot(),bearing=(await camera()).bearing;
  await nativeDrag(f,t);
  await nativeClick(f,'flyover-swap-side');
  await assertTracking('side',beforeSide);
  assert.ok(Math.abs(Math.abs((await camera()).bearing-bearing)-180)<1e-6);
  await nativeDrag(f,t);
  await nativeClick(f,'flyover-return');
  await assertTracking('follow',beforeSide);
  // Reset is also an explicit reframe when distance and mode are already zero/Follow.
  await nativeClick(f,'flyover-reset');await painted();
  const start=await f.snapshot();
  await nativeDrag(f,t);
  await nativeClick(f,'flyover-reset');
  await assertTracking('follow',start);
  const resetCamera=await camera();
  assert.ok(Math.abs(resetCamera.lng-start.position.lon)<1e-6 && Math.abs(resetCamera.lat-start.position.lat)<1e-6);
  assert.equal(await f.js(`document.getElementById('flyover-pitch').value`),'45');
  assert.equal(await f.js(`document.getElementById('flyover-zoom').value`),'12','Restart preserves distance preference');
  assert.deepEqual(f.exceptions,[]);
});

test('native rendered road proof rejects invisible ink and a visible route away from the rider',async t=>{
  const f=await fixture(t,{real:true});
  await f.cmd('Emulation.setDeviceMetricsOverride',{width:800,height:900,deviceScaleFactor:1,mobile:false});
  const route=f.pack.catalog.routes.find(r=>r.name.startsWith('D1'));
  await f.navigate(route);
  await f.command('seekDistance',(await f.snapshot()).totalDistanceM*.5);
  await f.js(`window.fixtureHeight=${(await f.snapshot()).position.rawElevationM}`);
  await f.js(`document.getElementById('flyover-enable').click()`);
  const proof=()=>f.js(`JSON.parse(document.getElementById('official-terrain').dataset.frame||'{}')`);
  await until(async()=>{const p=await proof();return p.current && p.ok;});
  await f.js(`nativeMap.setPaintProperty('route','line-opacity',0);void 0`);
  await until(async()=>{const p=await proof();return !p.current && p.road===false;});
  assert.equal((await proof()).ok,false,'No colour ink is not a painted road');
  await f.js(`nativeMap.setPaintProperty('route','line-opacity',1);void 0`);
  await until(async()=>{const p=await proof();return p.current && p.ok;});
  await f.js(`(()=>{
    const m=nativeMap,source=m.getSource('route');window.originalRoute=structuredClone(source._data);
    const center=m.project(m.getCenter());
    source.setData({type:'Feature',properties:{},geometry:{type:'LineString',coordinates:[
      m.unproject([center.x-50,center.y+100]).toArray(),m.unproject([center.x+50,center.y+100]).toArray()]}});
  })()`);
  await until(async()=>{const p=await proof();return !p.current && p.road===false;});
  assert.ok(await f.js(`nativeMap.queryRenderedFeatures({layers:['route']}).length>0`),
    'A rendered feature elsewhere in the viewport is insufficient');
  assert.equal((await proof()).ok,false);
  await f.js(`nativeMap.getSource('route').setData(originalRoute);void 0`);
  await until(async()=>{const p=await proof();return p.current && p.ok;});
  assert.deepEqual(f.exceptions,[]);
});

test('native Chrome real WebGL: cold steep/bendy/long route frames, manual, context-loss fallback', {timeout:120000},async t=>{
  const f=await fixture(t,{real:true});
  await f.cmd('Emulation.setDeviceMetricsOverride',{width:800,height:900,deviceScaleFactor:1,mobile:false});
  for(const prefix of ['D1','D3L','D4L']) {
    const r=f.pack.catalog.routes.find(r=>r.name.startsWith(prefix));
    await f.navigate(r);
    await f.command('seekDistance',(await f.snapshot()).totalDistanceM*.5);
    await f.js(`window.fixtureHeight=${(await f.snapshot()).position.rawElevationM}`);
    await f.js(`document.getElementById('flyover-enable').click()`);
    await until(()=>f.js(`document.getElementById('route-flyover').dataset.status==='ready' ||
      document.getElementById('route-flyover').dataset.status==='unavailable'`));
    assert.equal(await f.js(`document.getElementById('route-flyover').dataset.status`),'ready',
      await f.js(`document.getElementById('flyover-status').textContent`));
    const before=await f.snapshot();
    for(const mode of ['follow','overview','side','cinematic']) {
      await f.js(`document.getElementById('flyover-${mode}').click()`);
      await until(()=>f.js(`(document.getElementById('route-flyover').dataset.status==='ready' &&
        JSON.parse(document.getElementById('official-terrain').dataset.frame || '{}').ok === true &&
        JSON.parse(document.getElementById('official-terrain').dataset.frame || '{}').current) ||
        document.getElementById('route-flyover').dataset.status==='unavailable'`));
      assert.equal(await f.js(`document.getElementById('route-flyover').dataset.status`),'ready',
        await f.js(`JSON.stringify({text:document.getElementById('flyover-status').textContent,frame:document.getElementById('official-terrain').dataset.frame,requests:document.getElementById('official-terrain').dataset.requests})`));
      const proof=await f.js(`JSON.parse(document.getElementById('official-terrain').dataset.frame)`);
      assert.equal(proof.ok,true);
      const pixels=await f.js(`nativeFrames.at(-1)`);
      assert.ok(pixels.green>pixels.total*.7 && pixels.orange>0,JSON.stringify(pixels));
      assert.deepEqual((await f.snapshot()).position,before.position);
      assert.deepEqual((await f.snapshot()).estimatedRide,before.estimatedRide);
      t.diagnostic(`${prefix} ${mode}: ${JSON.stringify({proof,pixels})}`);
    }
    assert.equal(await f.js(`document.querySelectorAll('#route-flyover canvas').length`),1);
    await nativeDrag(f,t);
    await f.js(`document.getElementById('flyover-return').click()`);
    assert.equal((await f.snapshot()).cameraMode,'follow');
    if(prefix==='D4L') {
      await f.command('setCameraMode','cinematic');
      await f.command('play',{preserveCamera:true});
      await until(async()=>(await f.snapshot()).distanceM>before.distanceM+10);
      assert.equal((await f.snapshot()).cameraMode,'cinematic');
      t.diagnostic('Native cinematic playback advances the shared position and retains its camera job.');
      await f.command('pause');
      await f.command('seekDistance',before.distanceM);
      const {targetId}=await f.cmd('Target.createTarget',{url:'about:blank'});
      await f.cmd('Target.activateTarget',{targetId});
      await until(()=>f.js('document.hidden'));
      assert.equal(await f.js(`document.querySelectorAll('#route-flyover canvas').length`),0);
      assert.equal((await f.snapshot()).distanceM,before.distanceM);
      t.diagnostic('Native background tab disposes the canvas without changing route distance.');
      await f.cmd('Target.closeTarget',{targetId});
      await until(()=>f.js('!document.hidden'));
      assert.equal(await f.js(`document.querySelectorAll('#route-flyover canvas').length`),0,'no background auto-resume');
      await f.js(`document.getElementById('flyover-enable').click()`);
      await until(()=>f.js(`document.getElementById('route-flyover').dataset.status==='ready'`));
    }
    if(prefix==='D1') await f.js(`nativeMap.queryTerrainElevation=()=>null;nativeMap.triggerRepaint();void 0`);
    else if(prefix==='D3L') await f.js(`nativeMap.getSource('rider-dem').setTiles(
      [location.origin+'/kotr27/fixture/missing-dem/{z}/{x}/{y}']);void 0`);
    else await f.js(`nativeMap.fire('webglcontextlost');void 0`);
    const fatal=prefix==='D4L',state=fatal?'unavailable':'verifying';
    await until(()=>f.js(`document.getElementById('route-flyover').dataset.status==='${state}'`));
    assert.equal(await f.js(`document.querySelectorAll('#route-flyover canvas').length`),fatal?0:1);
    if(!fatal)assert.equal(await f.js(`JSON.parse(document.getElementById('official-terrain').dataset.frame).current`),false);
    assert.equal((await f.snapshot()).distanceM,before.distanceM);
    if(prefix==='D3L')assert.ok(f.network.some(url=>url.includes('/fixture/missing-dem/')),
      'Actual DEM HTTP 404 requests, not a synthetic error event');
    t.diagnostic(`${prefix}: ${state} preserved distance; only context loss disposes canvas.`);
  }
  assert.deepEqual(f.exceptions,[]);
});

test('native manual and follow missing DEM and imagery HTTP failures remain recoverable without retry storms',async t=>{
  for(const mode of ['follow','manual']) for(const resource of ['dem','imagery']) {
    if(process.env.FLYOVER_MISSING_CASE && process.env.FLYOVER_MISSING_CASE!==`${mode}:${resource}`)continue;
    await t.test(`${mode} ${resource}`,async t=>{
      const f=await fixture(t,{real:true});
      await f.cmd('Emulation.setDeviceMetricsOverride',{width:800,height:900,deviceScaleFactor:1,mobile:false});
      await f.navigate(f.pack.catalog.routes.find(r=>r.id==='rwgps-57873019'));
      await f.js(`window.fixtureHeight=${(await f.snapshot()).position.rawElevationM};
        document.getElementById('flyover-enable').click()`);
      try {await until(()=>f.js(`document.getElementById('route-flyover').dataset.status==='ready'`));}
      catch(error) {
        t.diagnostic(await f.js(`JSON.stringify({status:document.getElementById('flyover-status').textContent,errors:nativeErrors})`));
        if(await f.js(`!document.querySelector('#route-flyover canvas')`))throw error;
        t.diagnostic(await f.js(`JSON.stringify({status:document.getElementById('flyover-status').textContent,
          frame:JSON.parse(document.getElementById('official-terrain').dataset.frame||'{}'),
          zoom:nativeMap.getZoom(),pitch:nativeMap.getPitch(),terrain:nativeMap.getTerrain(),
          camera:nativeMap.getFreeCameraOptions().position.toAltitude(),
          ground:nativeMap.queryTerrainElevation(nativeMap.getCenter()),source:nativeMap.getSource('sat-cover').serialize(),
          exceptions:window.nativeFrames.at(-1)})`));
        throw error;
      }
      if(mode==='manual')await nativeDrag(f,t);
      await until(()=>f.js(`JSON.parse(document.getElementById('official-terrain').dataset.frame||'{}').mode==='${mode}'`));
      await f.js(resource==='dem' ?
        `nativeMap.getSource('rider-dem').setTiles([location.origin+'/kotr27/fixture/missing-dem/{z}/{x}/{y}']);void 0` :
        `for(const source of ['satellite','sat-cover']) nativeMap.getSource(source).setTiles(
          [location.origin+'/kotr27/fixture/missing-imagery/{z}/{x}/{y}']);void 0`);
      await until(()=>f.js(`document.getElementById('route-flyover').dataset.status==='verifying'`));
      assert.equal(await f.js(`document.querySelectorAll('#route-flyover canvas').length`),1);
      assert.equal(await f.js(`JSON.parse(document.getElementById('official-terrain').dataset.frame).current`),false);
      assert.ok(f.network.some(url=>url.includes(`/fixture/missing-${resource}/`)));
      const count=f.network.length;
      await new Promise(resolve=>setTimeout(resolve,13000));
      assert.equal(f.network.length,count,'Recoverable missing tiles do not cause application retry storms');
      assert.equal(await f.js(`document.querySelectorAll('#route-flyover canvas').length`),1);
      assert.equal(await f.js(`document.getElementById('official-terrain').style.visibility`),'visible');
      assert.equal(await f.js(`document.getElementById('flyover-zoom').disabled`),false);
      assert.deepEqual(f.exceptions,[]);
    });
  }
});

test('native rendered terrain depth rejects an actual foreground DEM ridge at oblique pitch',async t=>{
  const f=await fixture(t,{real:true});
  await f.cmd('Emulation.setDeviceMetricsOverride',{width:800,height:900,deviceScaleFactor:1,mobile:false});
  await f.navigate(f.pack.catalog.routes.find(r=>r.id==='rwgps-57873019'));
  await f.command('setCameraMode','follow');
  const before=await f.snapshot();
  f.setRidge(before.position);
  await f.js(`window.fixtureHeight=${before.position.rawElevationM};
    document.getElementById('flyover-enable').click()`);
  await until(()=>f.js(`Number.isFinite(JSON.parse(document.getElementById('official-terrain').dataset.frame||'{}').depthGap)`));
  const actual=await f.js(`({proof:JSON.parse(document.getElementById('official-terrain').dataset.frame),
    pitch:nativeMap.getPitch(),visibility:JSON.parse(document.getElementById('official-terrain').dataset.visibility),
    elevation:nativeMap.queryTerrainElevation(nativeMap.getCenter()),
    image: nativeFrames.at(-1),visible:document.getElementById('official-terrain').style.visibility,
    ringElevation:nativeMap.queryTerrainElevation([nativeMap.getCenter().lng,nativeMap.getCenter().lat-.01]),
    eye:nativeMap.getFreeCameraOptions().position.toLngLat().toArray(),
    eyeAltitude:nativeMap.getFreeCameraOptions().position.toAltitude()})`);
  t.diagnostic('Native ridge geometry: '+JSON.stringify(actual));
  assert.equal(actual.proof.clear,false,'Foreground GPU depth occludes the rider');
  assert.equal(actual.proof.elevation,true,'Rider DEM itself is present and plausible');
  // Accepted nvn.9 recovery may lower pitch, but cannot launder an occluded
  // frame into current proof or advance the owner clock.
  assert.ok(actual.pitch>=0 && actual.pitch<=45,'Recovery stays below the normal camera ceiling');
  assert.ok(Math.abs(actual.visibility.velocity)<=16.0001,'Accepted finite pitch-speed bound');
  assert.equal(actual.visible,'visible','Occlusion is diagnostic quality, not renderer availability');
  assert.equal(actual.proof.current,false);
  assert.ok(actual.image.green>0,'The native GPU really rendered the synthetic terrain');
  t.diagnostic('Actual 3km foreground DEM ridge, 800–1600m from rider: '+JSON.stringify(actual));
  await new Promise(resolve=>setTimeout(resolve,13000));
  const settled=await f.js(`({status:document.getElementById('route-flyover').dataset.status,
    proof:JSON.parse(document.getElementById('official-terrain').dataset.frame),
    visibility:JSON.parse(document.getElementById('official-terrain').dataset.visibility)})`);
  if(settled.proof.current) {
    assert.equal(settled.status,'ready');
    assert.ok(settled.proof.clear && settled.proof.road && settled.proof.elevation && settled.proof.imagery);
    assert.equal(settled.visibility.moving,false);
  } else assert.equal(settled.status,'verifying');
  assert.equal(await f.js(`document.querySelectorAll('#route-flyover canvas').length`),1);
  assert.deepEqual((await f.snapshot()).position,before.position);
  assert.deepEqual(f.exceptions,[]);
});

test('native ridge may occlude the rider in manual mode but return restores strict follow rejection',async t=>{
  const f=await fixture(t,{real:true});
  await f.cmd('Emulation.setDeviceMetricsOverride',{width:800,height:900,deviceScaleFactor:1,mobile:false});
  await f.navigate(f.pack.catalog.routes.find(r=>r.id==='rwgps-57873019'));
  await f.command('setCameraMode','follow');
  const before=await f.snapshot();
  f.setRidge(before.position);
  await f.js(`window.fixtureHeight=${before.position.rawElevationM};
    document.getElementById('flyover-enable').click()`);
  await until(()=>f.js(`Number.isFinite(JSON.parse(document.getElementById('official-terrain').dataset.frame||'{}').depthGap)`));
  assert.equal(await f.js(`JSON.parse(document.getElementById('official-terrain').dataset.frame).clear`),false);
  // Mode-boundary injection on the actual GPU map, not a visibility override
  // or simulated depth result. Trusted manual input is exercised above.
  await f.js(`nativeMap.fire('dragstart',{originalEvent:new MouseEvent('mousedown')});
    nativeMap.triggerRepaint();void 0`);
  await until(()=>f.js(`JSON.parse(document.getElementById('official-terrain').dataset.frame||'{}').mode==='manual' &&
    document.getElementById('route-flyover').dataset.status==='ready'`));
  await new Promise(resolve=>setTimeout(resolve,3500));
  const manual=await f.js(`JSON.parse(document.getElementById('official-terrain').dataset.frame)`);
  const {at,sequence,renderSequence,proofSequence,distanceM,geometrySha256,current,bindingGeneration,view,...facts}=manual;
  assert.deepEqual(facts,{mode:'manual',imagery:true,elevation:true,depth:true,ok:true});
  assert.equal(bindingGeneration,0,'Legacy single-route binding');
  assert.equal(view,'follow');
  assert.equal(current,true);
  assert.ok([at,sequence,renderSequence,proofSequence].every(n=>Number.isFinite(n) && n>0));
  assert.equal(distanceM,before.distanceM);
  assert.equal(geometrySha256,before.identity.geometrySha256);
  await f.js(`document.getElementById('flyover-return').click()`);
  await until(()=>f.js(`JSON.parse(document.getElementById('official-terrain').dataset.frame||'{}').mode==='follow'`));
  assert.equal(await f.js(`JSON.parse(document.getElementById('official-terrain').dataset.frame).clear`),false);
  await until(()=>f.js(`document.getElementById('route-flyover').dataset.status==='verifying'`));
  assert.equal(await f.js(`JSON.parse(document.getElementById('official-terrain').dataset.frame).current`),false);
  assert.equal(await f.js(`document.querySelectorAll('#route-flyover canvas').length`),1);
  assert.deepEqual((await f.snapshot()).position,before.position);
  assert.deepEqual(f.exceptions,[]);
});

// Operator-deferred on 2026-11-25: never silently count an unsupported/headless
// outcome as working fullscreen. This opt-in check keeps the real API assertion
// and uses a normal visible Chrome window with the same isolated owned profile.
test('native visible Chrome fullscreen qualification (operator deferred)', {
  skip:process.env.KOTR_FLYOVER_FULLSCREEN==='1' ? false : 'DEFERRED / UNVERIFIED by operator; not a product PASS',
  timeout:60000,
},async t=>{
  const f=await fixture(t,{real:true,headless:false});
  const route=f.pack.catalog.routes.find(r=>r.name.startsWith('D4L'));
  await f.navigate(route);
  await f.cmd('Page.bringToFront');
  const {targetInfo}=await f.cmd('Target.getTargetInfo');
  t.diagnostic(`Visible startup: ${JSON.stringify({version:await f.cmd('Browser.getVersion'),
    window:await f.cmd('Browser.getWindowForTarget',{targetId:targetInfo.targetId})})}`);
  await f.command('seekDistance',(await f.snapshot()).totalDistanceM*.5);
  await f.js(`window.fixtureHeight=${(await f.snapshot()).position.rawElevationM}`);
  await f.js(`document.getElementById('flyover-enable').click()`);
  await until(()=>f.js(`document.getElementById('route-flyover').dataset.status==='ready'`));
  await f.js(`(()=>{
    const root=document.getElementById('route-flyover'),button=document.getElementById('flyover-fullscreen');
    const activation=()=>({isActive:navigator.userActivation.isActive,hasBeenActive:navigator.userActivation.hasBeenActive});
    window.fullscreenProbe={};
    button.addEventListener('click',e=>{
      fullscreenProbe.click={isTrusted:e.isTrusted,target:e.target.id,currentTarget:e.currentTarget.id,
        connected:e.currentTarget.isConnected,activation:activation()};
    },{capture:true,once:true});
    const request=root.requestFullscreen;
    root.requestFullscreen=function(...args) {
      fullscreenProbe.invocation={id:this.id,tag:this.tagName,connected:this.isConnected,
        sameRoot:this===root,activeDocument:this.ownerDocument===document,hidden:document.hidden,
        enabled:document.fullscreenEnabled,activation:activation()};
      try {
        return request.apply(this,args).then(value=>{
          fullscreenProbe.resolved=true;return value;
        },error=>{
          fullscreenProbe.rejected={name:error.name,message:error.message};throw error;
        });
      } catch(error) {
        fullscreenProbe.rejected={name:error.name,message:error.message};throw error;
      }
    };
  })()`);
  const full=await f.js(`(()=>{
    const b=document.getElementById('flyover-fullscreen');b.scrollIntoView({block:'center'});
    const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  assert.equal(await f.js(`document.elementFromPoint(${full.x},${full.y})?.id`),'flyover-fullscreen');
  for(const type of ['mousePressed','mouseReleased'])
    await f.cmd('Input.dispatchMouseEvent',{type,...full,button:'left',clickCount:1});
  await until(()=>f.js(`document.fullscreenElement?.id==='route-flyover' ||
    document.getElementById('flyover-status').textContent.includes('Fullscreen unavailable')`));
  const fullscreen=await f.js(`({element:document.fullscreenElement?.id ?? null,probe:fullscreenProbe,
    status:document.getElementById('flyover-status').textContent})`);
  t.diagnostic(`Native fullscreen: ${JSON.stringify(fullscreen)}`);
  t.diagnostic(`Native window: ${JSON.stringify(await f.cmd('Browser.getWindowForTarget',{targetId:targetInfo.targetId}))}`);
  assert.equal(fullscreen.element,'route-flyover','Native fullscreen must actually enter fullscreen, not merely report support.');
  assert.equal(fullscreen.probe.click.isTrusted,true);
  assert.equal(fullscreen.probe.invocation.activation.isActive,true);
  assert.equal(fullscreen.probe.invocation.connected,true);
  await f.evaluate('document.exitFullscreen()');
  assert.deepEqual(f.exceptions,[]);
});
