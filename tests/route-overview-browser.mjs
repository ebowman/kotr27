// Real verified seven-route inventory + native Chrome DOM/input/captures.
// Fake SDK isolates resource/failure behavior; opt-in real provider is separate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { extname, posix } from 'node:path';
import { readRoutePack } from '../tools/route-pack.mjs';
import { browser, until } from './browser.mjs';

const evidence=process.env.EVIDENCE_DIR;
const bootstrap=`
import {createRouteOverviewLoader} from '/js/route-overview-loader.mjs';
import {mountRouteOverviewMap,loadOverviewSDK} from '/js/route-overview-map.mjs';
import {routeOverview} from '/js/route-overview-model.mjs';
import {positionAt} from '/js/route-analysis.mjs';
window.positionAt=positionAt;
const pointer=await (await fetch('/assets/route-pack.json')).json();
const pack=await (await fetch('/'+pointer.path)).json();
window.store=await createRouteOverviewLoader({pack,readAsset:async path=>new Uint8Array(await (await fetch('/'+path)).arrayBuffer())});
window.consumer=store.browse();
window.entries=await Promise.all(store.inventory.map(p=>consumer.request(p)));
window.catalog=store.catalog;
window.pin=r=>({routeId:r.id,revisionId:r.currentRevisionId});
window.routes=catalog.data.routes;
window.selections=[];window.states=[];window.maps=[];window.sdkCalls=0;
window.behavior='ok';
class FakeMap {
  constructor(options) {
    if(behavior==='constructor')throw Error('constructor');
    this.options=options;this.events=new Map();this.sources={};this.layers=[];this.removed=0;
    this.fits=[];this.resizes=0;this.bounds=[[11.5,45.5],[12,46]];
    this.canvas=document.createElement('canvas');options.container.append(this.canvas);
    maps.push(this);
  }
  on(name,fn){if(!this.events.has(name))this.events.set(name,new Set());this.events.get(name).add(fn);}
  off(name,fn){this.events.get(name)?.delete(fn);}
  emit(name){for(const fn of [...(this.events.get(name)||[])])fn({});}
  addSource(id,value){this.sources[id]={...value,setData(data){this.data=data;}};}
  getSource(id){return this.sources[id];}
  addLayer(layer){this.layers.push(layer);}
  fitBounds(bounds,options){this.fits.push({bounds,options});this.bounds=structuredClone(bounds);this.emit('moveend');}
  getBounds(){return {toArray:()=>structuredClone(this.bounds)};}
  project([lon,lat]){
    const r=this.options.container.getBoundingClientRect(),[[w,s],[e,n]]=this.bounds;
    return {x:(lon-w)/(e-w)*r.width,y:(n-lat)/(n-s)*r.height};
  }
  resize(){this.resizes++;}
  remove(){this.removed++;this.canvas.remove();}
}
window.fakeSDK=async signal=>{
  sdkCalls++;window.lastSignal=signal;
  if(behavior==='delay')await new Promise(resolve=>window.releaseSDK=resolve);
  if(behavior==='sdk')throw Error('SDK blocked');
  return {token:behavior==='token'?'':'test-only',gl:{supported:()=>behavior!=='webgl',Map:FakeMap}};
};
window.realSDK=async signal=>{
  const sdk=await loadOverviewSDK(signal);
  if(!sdk)return;
  return {...sdk,gl:{supported:()=>sdk.gl.supported(),Map:class extends sdk.gl.Map {
    constructor(options){super(options);window.realMap=this;}
  }}};
};
window.mount=(options={})=>{
  window.view?.dispose();
  window.view=mountRouteOverviewMap({container:document.querySelector('#map'),catalog,entries,
    active:pin(routes[1]),onSelect:p=>selections.push(p),onState:s=>states.push(s),
    loadSDK:location.search.includes('real')?realSDK:fakeSDK,...options});
};
window.detail=()=>routeOverview({catalog,entries,active:pin(routes[1]),includeDetails:true}).details[0];
mount();document.body.dataset.ready='true';
`;

async function fixture(t,width=1280,{real=false}={}) {
  const {files,pointerBytes}=await readRoutePack('.');
  files.set('assets/route-pack.json',pointerBytes);
  async function module(path) {
    if(files.has(path))return;
    assert.match(path,/^(js\/[\w-]+\.(?:mjs|js)|assets\/terrain\.js)$/);
    const bytes=await readFile(new URL('../'+path,import.meta.url));files.set(path,bytes);
    for(const m of bytes.toString().matchAll(/(?:from\s*|import\()['"](\.[^'"]+)['"]/g))
      await module(posix.normalize(posix.join(posix.dirname(path),m[1])));
  }
  for(const path of ['js/route-overview-map.mjs','js/route-overview-loader.mjs'])await module(path);
  files.set('fixture.mjs',bootstrap);
  files.set('index.html',`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Routes map qualification</title><style>
    html{font:16px system-ui}body{margin:0;background:#f5f0e4;color:#193f34}
    main{max-width:960px;margin:auto;padding:24px}h1{font:2.5rem Georgia;margin:0 0 1rem}
    @media(max-width:600px){main{padding:12px}h1{font-size:2rem}}
    </style><main><h1>Find your next ride.</h1><div id="map"></div><p>Continue browsing rides below.</p><div style="height:900px"></div></main><script type="module" src="/fixture.mjs"></script>`);
  const requests=[];
  const server=createServer((req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
    requests.push(path);
    if(!files.has(path))return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':({'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.gpx':'application/xml'})[extname(path)],
      'Cache-Control':'no-store'}).end(files.get(path));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const network=[];
  const b=await browser(t,m=>{if(m.method==='Network.requestWillBeSent')network.push(m.params.request.url);});
  await b.cmd('Page.enable');await b.cmd('Network.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<600});
  await b.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await b.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/${real?'?real':''}`});
  await until(()=>b.js(`document.body?.dataset.ready==='true'`));
  const evaluate=async expression=>{
    const r=await b.cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    assert.ok(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;
  };
  const run=body=>evaluate(`(async()=>{${body}})()`);
  const press=async(selector,{touch=false,trace=false}={})=>{
    const p=await evaluate(`(async()=>{
      const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'center'});
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const r=e.getBoundingClientRect(),p=${trace?'e.getPointAtLength(0).matrixTransform(e.getScreenCTM())':'{x:r.x+r.width/2,y:r.y+r.height/2}'};
      if(!document.elementFromPoint(p.x,p.y))throw Error('No hit target');return {x:p.x,y:p.y};
    })()`);
    if(touch) {
      await b.cmd('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p]});
      await b.cmd('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    } else for(const type of ['mousePressed','mouseReleased'])
      await b.cmd('Input.dispatchMouseEvent',{type,...p,button:'left',clickCount:1});
  };
  const key=async key=>{
    for(const type of ['keyDown','keyUp'])await b.cmd('Input.dispatchKeyEvent',{type,key,code:key==='w'?'KeyW':key,
      windowsVirtualKeyCode:({Enter:13,ArrowDown:40,Tab:9,w:87})[key],
      ...(type==='keyDown' && (key==='Enter'||key.length===1)?{text:key==='Enter'?'\r':key}:{})});
  };
  const capture=async name=>{
    if(!evidence)return;
    await mkdir(evidence,{recursive:true});
    const {data}=await b.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    await writeFile(`${evidence}/${name}.png`,Buffer.from(data,'base64'));
  };
  return {...b,evaluate,run,press,key,capture,network,requests};
}

for(const width of [1280,375])test(`diagram: seven real traces, named overlap, keyboard/touch and readable ${width}px`,async t=>{
  const b=await fixture(t,width);
  assert.equal(await b.js(`document.querySelectorAll('[data-trace]').length`),7);
  assert.equal(await b.js(`document.querySelectorAll('.om-choices option').length`),7);
  assert.equal(await b.js('sdkCalls'),0);
  assert.equal(b.network.filter(u=>!u.startsWith('http://127.0.0.1')).length,0);
  assert.match(await b.js(`document.querySelector('.om-caption').textContent`),/Asolo.*Standard.*highlighted/);
  const camera=await b.js('view.snapshot().camera');
  await b.capture(`${width}-diagram`);
  await b.press('[data-trace]',{trace:true,touch:width===375});
  assert.ok(await b.js(`document.querySelectorAll('.om-candidates button').length>=2`));
  const names=await b.js(`Array.from(document.querySelectorAll('.om-candidates button'),b=>b.textContent)`);
  assert.ok(names.some(n=>/Standard/.test(n)) && names.some(n=>/Long/.test(n)));
  await b.capture(`${width}-overlap`);
  await b.key('Enter');
  assert.equal(await b.js('selections.length'),1);
  assert.equal(await b.js(`document.activeElement.tagName`),'SELECT');
  // Native select type-ahead is the same on desktop/mobile; ArrowDown alone
  // opens a desktop popup but directly selects on mobile Chrome.
  await b.key('w');
  await until(()=>b.js('selections.length>=2'));
  assert.equal(await b.js(`document.querySelector('select').selectedOptions[0].textContent`),'Warm-up');
  assert.deepEqual(await b.js('view.snapshot().camera'),camera);
  await b.js(`view.update({active:pin(routes[1]),section:detail().climbs[0].section})`);
  assert.equal(await b.js(`document.querySelectorAll('[data-section]').length`),1);
  assert.equal(await b.js(`document.querySelectorAll('[data-trace]').length`),7);
  assert.deepEqual(await b.js('view.snapshot().camera'),camera);
  await b.capture(`${width}-climb`);
  await b.js(`view.update({section:{...detail().climbs[0].section,geometrySha256:'stale'}})`);
  assert.equal(await b.js(`document.querySelectorAll('[data-section]').length`),0);
  assert.match(await b.js(`document.querySelector('.om-note:not([hidden])').textContent`),/Solid highlight/);
  assert.match(await b.js(`document.querySelector('.om-caption').nextElementSibling.nextElementSibling.textContent`),/unavailable/);
  // Font mutation forces layout, but a geometry read alone does not deliver
  // ResizeObserver. Await the actual stage resize and the following frame so
  // the renderer's label adjustment has finished, with or without screenshots.
  // Do not poll containment: a stable clipped label must still fail below.
  await b.evaluate(`new Promise((resolve,reject)=>{
    const stage=document.querySelector('.om-stage');
    const before=stage.getBoundingClientRect().width;
    let watchdog,settledFrame,frames=0;
    const cleanup=()=>{
      observer.disconnect();cancelAnimationFrame(watchdog);cancelAnimationFrame(settledFrame);
    };
    const observer=new ResizeObserver(([entry])=>{
      if(entry.contentRect.width===before)return;
      observer.disconnect();
      settledFrame=requestAnimationFrame(()=>{cleanup();resolve();});
    });
    const deadline=()=>{
      if(++frames===60){cleanup();reject(Error('Text zoom did not complete its stage resize'));return;}
      watchdog=requestAnimationFrame(deadline);
    };
    observer.observe(stage);
    watchdog=requestAnimationFrame(deadline);
    document.documentElement.style.fontSize='32px';
  })`);
  await b.capture(`${width}-200percent`);
  assert.equal(await b.js('document.documentElement.scrollWidth<=innerWidth'),true);
  assert.equal(await b.js(`getComputedStyle(document.querySelector('.om-label')).fontSize`),'28px');
  assert.equal(await b.js(`(()=>{const s=document.querySelector('.om-stage').getBoundingClientRect();return [...document.querySelectorAll('.om-label')].every(e=>e.getBoundingClientRect().top>=s.top)})()`),true);
  assert.equal(await b.js(`document.querySelector('[data-trace]').getAttribute('stroke-width')`),'1.6');
  // Native wheel is not canceled by either the diagram or provider adapter.
  await b.js('scrollTo(0,0)');
  await b.cmd('Input.dispatchMouseEvent',{type:'mouseWheel',x:width/2,y:250,deltaX:0,deltaY:250});
  await until(()=>b.js('scrollY>0'));
  if(width===375) {
    await b.js('scrollTo(0,0)');
    await b.cmd('Input.synthesizeScrollGesture',{x:180,y:350,yDistance:-220,speed:500,gestureSourceType:'touch'});
    await until(()=>b.js('scrollY>0'));
  }
  await b.js('view.dispose();consumer.dispose();store.dispose()');
  assert.equal(await b.js(`document.querySelectorAll('.overview-map').length`),0);
});

test('late inventory, partial/empty geometry and restored deliberate camera do not invent positions or auto-frame',async t=>{
  const b=await fixture(t);
  await b.js(`mount({entries:entries.slice(0,6)});view.focusRoute()`);
  const before=await b.js('view.snapshot().camera');
  const point=`(()=>{const p=document.querySelector('[data-trace="'+routes[1].id+'"]');const v=p.getPointAtLength(0).matrixTransform(p.getScreenCTM());return {x:v.x,y:v.y}})()`;
  const screenBefore=await b.js(point);
  await b.js(`document.querySelector('select').focus()`);
  await b.js('view.update({entries,active:pin(routes[4])})');
  assert.deepEqual(await b.js('view.snapshot().camera'),before);
  assert.deepEqual(await b.js(point),screenBefore,'Late geometry does not change even the diagram projection');
  assert.equal(await b.js('document.activeElement.tagName'),'SELECT');
  assert.equal(await b.js(`document.querySelectorAll('[data-trace]').length`),7);
  await b.js(`view.fitAll()`);
  assert.notDeepEqual(await b.js('view.snapshot().camera'),before);
  await b.js(`window.saved=view.snapshot().camera;mount({camera:saved})`);
  assert.deepEqual(await b.js('view.snapshot().camera'),await b.js('saved'));
  await b.js(`view.update({entries:entries.map(e=>({...e,status:'error'}))})`);
  assert.equal(await b.js(`document.querySelectorAll('[data-trace]').length`),0);
  assert.match(await b.js(`document.querySelector('.om-caption').textContent`),/0 routes.*unavailable/);
  assert.equal(await b.js('sdkCalls'),0);
  await b.js(`mount({entries:entries.map(e=>({...e,analysis:{...e.analysis,points:[]}}))})`);
  assert.equal(await b.js(`document.querySelectorAll('[data-trace]').length`),0);
  await b.js(`mount({catalog:{...catalog,data:{...catalog.data,routes:routes.map(r=>({...r,name:r.name+' — A deliberately long approved route name for narrow-screen readability'}))}}})`);
  assert.equal(await b.js('document.documentElement.scrollWidth<=innerWidth'),true);
  assert.match(await b.js(`document.querySelector('.om-caption').textContent`),/deliberately long approved route name/);
});

test('same-canvas explicit provider intent, one collection, stable camera, section and complete teardown',async t=>{
  const b=await fixture(t);
  await b.press('.overview-map > button');
  await until(()=>b.js('maps.length===1'));
  assert.equal(await b.js('view.snapshot().mode'),'loading');
  assert.equal(await b.js('sdkCalls'),1);
  assert.equal(await b.js(`document.querySelectorAll('dialog').length`),0);
  assert.equal(await b.js('maps[0].options.interactive'),false);
  await b.js(`maps[0].emit('load')`);
  assert.equal(await b.js('view.snapshot().mode'),'ready');
  assert.deepEqual(await b.js('Object.keys(maps[0].sources)'),['rides']);
  assert.equal(await b.js('maps[0].sources.rides.data.features.length'),7);
  assert.equal(await b.js('maps[0].layers.length'),5);
  assert.equal(await b.js('maps[0].options.maxPitch'),0);
  assert.equal(await b.js('maps[0].options.attributionControl'),true);
  assert.equal(await b.js(`document.querySelector('.om-svg').hasAttribute('hidden')`),true);
  const fits=await b.js('maps[0].fits.length');
  const camera=await b.js('view.snapshot().camera');
  await b.js(`view.update({active:pin(routes[2])});view.update({active:pin(routes[1]),section:detail().climbs[0].section})`);
  assert.equal(await b.js('maps[0].fits.length'),fits);
  assert.deepEqual(await b.js('view.snapshot().camera'),camera);
  assert.equal(await b.js('maps[0].sources.rides.data.features.filter(f=>f.properties.section).length'),1);
  assert.equal(await b.js(`(()=>{
    const line=maps[0].sources.rides.data.features.find(f=>f.properties.section);
    const a=entries.find(e=>e.routeId===line.properties.routeId).analysis,s=detail().climbs[0].section;
    const start=positionAt(a,s.startM),end=positionAt(a,s.endM);
    return JSON.stringify(line.geometry.coordinates[0])===JSON.stringify([start.lon,start.lat]) &&
      JSON.stringify(line.geometry.coordinates.at(-1))===JSON.stringify([end.lon,end.lat]);
  })()`),true,'Highlighted endpoints are real pinned distance interpolation');
  // All overlaps are resolved against source geometry in provider mode too.
  await b.evaluate(`(()=>{
    const p=entries[0].analysis.points[0],m=maps[0],v=m.project([p.lon,p.lat]),r=document.querySelector('.om-stage').getBoundingClientRect();
    document.querySelector('.om-provider').dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:r.left+v.x,clientY:r.top+v.y}));
  })()`);
  assert.ok(await b.js(`document.querySelectorAll('.om-candidates button').length>1`));
  await b.cmd('Input.dispatchMouseEvent',{type:'mouseWheel',x:600,y:300,deltaX:0,deltaY:220});
  await until(()=>b.js('scrollY>0'));
  await b.js(`view.focusRoute()`);
  assert.ok(await b.js('maps[0].fits.length')>fits);
  await b.js(`view.dispose();maps[0].emit('load');maps[0].emit('error')`);
  assert.equal(await b.js('maps[0].removed'),1);
  assert.equal(await b.js('[...maps[0].events.values()].reduce((n,s)=>n+s.size,0)'),0);
  assert.equal(await b.js('lastSignal.aborted'),true);
  const resizes=await b.js('maps[0].resizes');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:900,height:900,deviceScaleFactor:1,mobile:false});
  assert.equal(await b.js('maps[0].resizes'),resizes);
});

test('2D-only prevents SDK intent; failed SDK/token/WebGL/constructor/context/tiles latch until explicit retry',async t=>{
  const b=await fixture(t);
  await b.run(`mount({twoDOnly:true});await view.showBackground()`);
  assert.equal(await b.js('sdkCalls'),0);
  assert.equal(await b.js(`document.querySelector('.overview-map > button').disabled`),true);
  for(const failure of ['sdk','token','webgl','constructor','context','tiles']) {
    await b.run(`behavior=${JSON.stringify(failure)};mount();await view.showBackground();
      if(['context','tiles'].includes(behavior)){maps.at(-1).emit('load');maps.at(-1).emit(behavior==='context'?'webglcontextlost':'error');}`);
    assert.equal(await b.js('view.snapshot().mode'),'failed',failure);
    const calls=await b.js('sdkCalls');
    await b.js(`view.update({entries:entries.slice(0,6),active:pin(routes[2])});view.update({entries});view.fitAll()`);
    await b.cmd('Emulation.setDeviceMetricsOverride',{width:900,height:950,deviceScaleFactor:1,mobile:false});
    assert.equal(await b.js('sdkCalls'),calls,failure);
    assert.equal(await b.js('view.snapshot().mode'),'failed');
    assert.equal(await b.js(`document.querySelectorAll('[data-trace]').length`),7);
    assert.equal(await b.js(`document.querySelector('.om-svg').hasAttribute('hidden')`),false);
    await b.run(`behavior='ok';await view.showBackground();maps.at(-1).emit('load')`);
    assert.equal(await b.js('view.snapshot().mode'),'ready');
    assert.equal(await b.js('sdkCalls'),calls+1);
    assert.ok(await b.js('maps.filter(m=>!m.removed).length<=1'));
    await b.js(`view.update({twoDOnly:true})`);
    assert.equal(await b.js('maps.filter(m=>!m.removed).length'),0);
  }
  await b.capture('failed-retry-2d');
});

test('dispose, replacement, abort and timeout fence late SDK completion and stale mount listeners',async t=>{
  const b=await fixture(t);
  for(const action of ['view.dispose()','mount()','controller.abort()']) {
    await b.js(`behavior='delay';window.controller=new AbortController();mount({signal:controller.signal});view.showBackground()`);
    const count=await b.js('maps.length');
    await b.run(`${action};releaseSDK();await Promise.resolve();await Promise.resolve()`);
    assert.equal(await b.js('maps.length'),count);
    assert.equal(await b.js('lastSignal.aborted'),true);
  }
  await b.js(`behavior='delay';mount({loadTimeoutMs:20});view.showBackground()`);
  await until(()=>b.js(`view.snapshot().mode==='failed'`));
  await b.run(`releaseSDK();await Promise.resolve();await Promise.resolve()`);
  assert.equal(await b.js('view.snapshot().mode'),'failed');
  assert.equal(await b.js('maps.length'),0);
  await b.run(`behavior='ok';await view.showBackground();maps.at(-1).emit('load');window.old=maps.at(-1);mount()`);
  assert.equal(await b.js('old.removed'),1);
  assert.equal(await b.js('[...old.events.values()].reduce((n,s)=>n+s.size,0)'),0);
  assert.equal(await b.js(`document.querySelectorAll('.overview-map').length`),1);
});

test('optional actual pinned SDK/provider qualification (not fake adapter)',{skip:!process.env.REAL_PROVIDER},async t=>{
  const b=await fixture(t,1280,{real:true});
  assert.equal(b.network.filter(u=>/mapbox/.test(u)).length,0);
  await b.press('.overview-map > button');
  await until(()=>b.js(`['ready','failed'].includes(view.snapshot().mode)`));
  const outcome=await b.js('view.snapshot()');
  await b.js('scrollTo(0,0)');
  await b.capture('real-provider');
  console.log('Actual provider qualification:',JSON.stringify(outcome));
  assert.equal(outcome.mode,'ready','Actual token/network/WebGL must succeed, not be confused with adapter PASS');
  assert.equal(await b.js(`Object.values(realMap.getStyle().sources).some(s=>s.type==='raster-dem')`),false,'No DEM source');
  assert.equal(await b.js('realMap.getPitch()'),0);
  assert.equal(await b.js('realMap.getBearing()'),0);
  assert.equal(await b.js('realMap.getTerrain()'),null);
  await b.js('window.realCanvas=realMap.getCanvas();window.realContext=realMap.painter.context.gl;view.dispose()');
  assert.equal(await b.js('realCanvas.isConnected'),false);
  assert.equal(await b.js('realContext.isContextLost()'),true);
});
