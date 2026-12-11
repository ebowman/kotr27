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
window.routeOverview=routeOverview;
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

const screenBootstrap=bootstrap.replace("mount();document.body.dataset.ready='true';",'')+`
import {mountRouteOverviewView} from '/js/route-overview-view.mjs';
import {createCatalog} from '/js/route-catalog.mjs';
window.createCatalog=createCatalog;
window.intents=[];
window.rides=routeOverview({catalog,entries,active:null}).rides;
window.named=(name,type)=>{
  const {routeId,revisionId}=rides.find(r=>r.name.includes(name)&&r.type===type).identity;
  return {routeId,revisionId};
};
window.screenMount=(options={})=>{
  window.overview?.dispose();
  window.overview=mountRouteOverviewView({container:document.querySelector('#screen'),catalog,entries,
    active:named('Vicentine','Long'),onIntent:intent=>{
      intents.push(intent);
      if(intent.type==='preview') {
        // Test owner boundary, NOT a simulated player. Production .5 owns this.
        window.returnState=intent.state;overview.dispose();
        document.querySelector('#handoff').showModal();
      }
      if(intent.type==='retry') {
        consumer.request(intent.pin,{retry:true}).then(()=>overview.update({entries:consumer.entries()}));
      }
    },...options});
};
document.querySelector('#owner-back').onclick=()=>{
  const dialog=document.querySelector('#handoff');
  dialog.addEventListener('close',()=>{
    // Native close restores pre-dialog focus first. Restore browsing afterwards.
    requestAnimationFrame(()=>{screenMount({state:returnState});window.returned=true;});
  },{once:true});
  dialog.close();
};
screenMount();document.body.dataset.ready='true';
`;

async function fixture(t,width=1280,{real=false,screen=false}={}) {
  const {files,pointerBytes}=await readRoutePack('.');
  files.set('assets/route-pack.json',pointerBytes);
  async function module(path) {
    if(files.has(path))return;
    assert.match(path,/^(js\/[\w-]+\.(?:mjs|js)|assets\/terrain\.js)$/);
    const bytes=await readFile(new URL('../'+path,import.meta.url));files.set(path,bytes);
    for(const m of bytes.toString().matchAll(/(?:from\s*|import\()['"](\.[^'"]+)['"]/g))
      await module(posix.normalize(posix.join(posix.dirname(path),m[1])));
  }
  for(const path of ['js/route-overview-map.mjs','js/route-overview-loader.mjs',...(screen?['js/route-overview-view.mjs']:[])])await module(path);
  files.set('fixture.mjs',screen?screenBootstrap:bootstrap);
  files.set('screen.css',await readFile(new URL('../prototypes/rider-first/style.css',import.meta.url)));
  files.set('index.html',screen?`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Routes view qualification</title><link rel="stylesheet" href="/screen.css"><main id="screen"></main>
    <dialog id="handoff" aria-label="Owner handoff fixture"><p>Preview intent received by test owner.</p><button id="owner-back">Back to routes</button></dialog>
    <script type="module" src="/fixture.mjs"></script></html>`:`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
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
    res.writeHead(200,{'Content-Type':({'.html':'text/html','.css':'text/css','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.gpx':'application/xml'})[extname(path)],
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
  try { await until(()=>b.js(`document.body?.dataset.ready==='true'`)); }
  catch(error) { throw Error(`${error.message}; browser exceptions: ${b.exceptions.join('; ')}`); }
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
      const hit=document.elementFromPoint(p.x,p.y);
      if(!hit || (!${trace} && !e.contains(hit)))throw Error('Wrong hit target for '+${JSON.stringify(selector)}+': '+hit?.tagName+'; connected='+e.isConnected);
      return {x:p.x,y:p.y};
    })()`);
    if(touch) {
      await b.cmd('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p]});
      await b.cmd('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    } else for(const type of ['mousePressed','mouseReleased'])
      await b.cmd('Input.dispatchMouseEvent',{type,...p,button:'left',clickCount:1});
  };
  const key=async(key,{shift=false}={})=>{
    for(const type of ['keyDown','keyUp'])await b.cmd('Input.dispatchKeyEvent',{type,key,modifiers:shift?8:0,code:key.length===1?'Key'+key.toUpperCase():key,
      windowsVirtualKeyCode:key.length===1?key.toUpperCase().charCodeAt(0):({Enter:13,Escape:27,ArrowDown:40,ArrowUp:38,Tab:9,Home:36,End:35})[key],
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
  const routeCamera=await b.js('view.snapshot().camera');
  await b.js('view.focusSection()');
  assert.notDeepEqual(await b.js('view.snapshot().camera'),routeCamera);
  assert.deepEqual(await b.js('maps[0].fits.at(-1).bounds'),await b.js('view.snapshot().camera.bounds'));
  assert.deepEqual(await b.js('maps[0].fits.at(-1).options'),{padding:0,duration:0,bearing:0,pitch:0});
  const sectionCamera=await b.js('view.snapshot().camera');
  await b.js('view.update({section:null});view.focusSection()');
  assert.deepEqual(await b.js('view.snapshot().camera'),sectionCamera,'Missing section never invents a frame');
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

const screenPart=name=>`[data-part="${name}"]`;
const screenAction=name=>`[data-action="${name}"]`;
async function zoomScreen(b) {
  await b.evaluate(`new Promise((resolve,reject)=>{
    const stage=document.querySelector('.om-stage'),before=stage.getBoundingClientRect().width;
    let watchdog,settledFrame,frames=0;
    const cleanup=()=>{observer.disconnect();cancelAnimationFrame(watchdog);cancelAnimationFrame(settledFrame);};
    const observer=new ResizeObserver(([entry])=>{
      if(entry.contentRect.width===before)return;
      observer.disconnect();settledFrame=requestAnimationFrame(()=>{cleanup();resolve();});
    });
    const deadline=()=>{if(++frames===60){cleanup();reject(Error('Missing stage resize'));return;}watchdog=requestAnimationFrame(deadline);};
    observer.observe(stage);watchdog=requestAnimationFrame(deadline);
    document.documentElement.style.fontSize='32px';
  })`);
}

for(const width of [1280,375])test(`Routes view: novice shorter trade-off, expert linked climbs and owner return ${width}px`,async t=>{
  const b=await fixture(t,width,{screen:true});
  const touch=width===375;
  assert.equal(await b.js(`document.querySelectorAll('[data-choice]').length`),7);
  assert.equal(await b.js(`document.querySelectorAll('[data-action=preview]').length`),1);
  assert.equal(await b.js(`document.querySelectorAll('[data-action=compare]').length`),1);
  assert.equal(await b.js(`document.querySelectorAll('input').length`),0);
  assert.equal(await b.js(`document.querySelector('[data-part=advanced]').open`),false);
  assert.match(await b.js(`document.querySelector('[data-part=summary]').textContent`),/longer.*more climbing/);
  assert.equal(await b.js(`matchMedia('(prefers-reduced-motion: reduce)').matches`),true);
  const camera=await b.js('overview.snapshot().camera');
  await b.capture(`view-${width}-entry`);
  const standard=await b.js(`named('Vicentine','Standard').routeId`);
  await b.press(`[data-choice="${standard}"]`,{touch});
  assert.match(await b.js(`document.querySelector('[data-part=summary]').textContent`),/shorter.*less climbing/);
  assert.deepEqual(await b.js('overview.snapshot().camera'),camera,'Selection never flies the camera');
  assert.equal(await b.js('intents.filter(i=>i.type==="preview").length'),0);
  await b.press(screenAction('compare'),{touch});
  assert.equal(await b.js('document.activeElement.dataset.focus'),'partner');
  assert.match(await b.js(`document.querySelector('[data-part=partner]').selectedOptions[0].textContent`),/Vicentine.*Long/);
  const scales=await b.js(`[...document.querySelectorAll('[data-scale]')].map(e=>e.dataset.scale)`);
  assert.equal(scales.length,2);assert.equal(scales[0],scales[1]);
  assert.match(await b.js(`document.querySelector('[data-part=axes]').textContent`),/own start, not as shared locations/);
  await b.capture(`view-${width}-comparison`);
  await b.press(screenAction('detail'),{touch});
  assert.equal(await b.js('document.activeElement.dataset.focus'),'advanced');
  assert.equal(await b.js(`document.querySelector('[data-part=advanced]').open`),true);
  const detail=await b.js(`routeOverview({catalog,entries,active:overview.snapshot().active,partner:overview.snapshot().partner,includeDetails:true}).details[1].climbs[0]`);
  assert.ok(detail);
  await b.press('[data-climb="1/0"]',{touch});
  assert.equal(await b.js(`document.querySelector('[data-climb="1/0"]').getAttribute('aria-pressed')`),'true',
    JSON.stringify({state:await b.js('overview.snapshot()'),intents:await b.js('intents'),exceptions:b.exceptions}));
  assert.match(await b.js(`document.querySelector('[data-climb="1/0"]').textContent`),/Starts at.*km climbing.*m.*average.*Steepest measured stretch/s);
  assert.equal(await b.js('overview.snapshot().active.routeId'),standard,'Inspect partner without changing selected ride');
  assert.deepEqual(await b.js('overview.snapshot().camera'),camera,'Selecting a climb never flies the camera');
  assert.equal(await b.js(`document.querySelectorAll('[data-section]').length`),1);
  assert.equal(await b.js(`document.querySelectorAll('[data-profile-section]').length`),1);
  const mark=await b.js(`(()=>{const r=document.querySelector('[data-profile-section] rect');return {x:+r.getAttribute('x'),width:+r.getAttribute('width')};})()`);
  const distanceM=Number(scales[0].split('/')[0]);
  assert.ok(Math.abs(mark.x-detail.startM/distanceM*600)<1e-7);
  assert.ok(Math.abs(mark.width-detail.distanceM/distanceM*600)<1e-7);
  assert.deepEqual(await b.js(`[...document.querySelectorAll('[data-scale]')].map(e=>e.dataset.scale)`),scales);
  await b.capture(`view-${width}-climbs`);
  await b.press('[data-climb="1/0"] + .ov-climb-links [data-action=see-profile]',{touch});
  assert.match(await b.js('document.activeElement.dataset.focus'),/^profile:/);
  await b.capture(`view-${width}-marked-profile`);
  await b.press('.ov-profile-selection [data-action=return-climb]',{touch});
  assert.equal(await b.js('document.activeElement.dataset.climb'),'1/0');
  await b.press('[data-climb="1/0"] + .ov-climb-links [data-action=see-map]',{touch});
  assert.equal(await b.js('document.activeElement.dataset.focus'),'map-heading');
  assert.notDeepEqual(await b.js('overview.snapshot().camera'),camera,'Only See on map deliberately frames the section');
  await b.capture(`view-${width}-marked-map`);
  await b.press('.ov-map-return [data-action=return-climb]',{touch});
  assert.equal(await b.js('document.activeElement.dataset.climb'),'1/0');
  // Native keyboard partner choice. No DOM mutation masquerades as user input.
  await b.press(screenPart('partner'),{touch});
  await b.key('w');await b.key('Enter');
  await until(()=>b.js(`document.querySelector('[data-part=partner]').selectedOptions[0].textContent==='Warm-up'`));
  assert.equal(await b.js('overview.snapshot().section'),null);
  assert.equal(await b.js(`document.querySelectorAll('[data-scale]').length`),2);
  assert.equal(await b.js('overview.snapshot().active.routeId'),standard);
  await b.press(screenAction('close-compare'),{touch});
  assert.equal(await b.js('document.activeElement.dataset.focus'),'compare');
  assert.equal(await b.js('overview.snapshot().active.routeId'),standard);
  await b.press(screenAction('compare'),{touch});
  await b.press('[data-climb="0/0"]',{touch});
  await b.press(screenAction('preview'),{touch});
  assert.equal(await b.js('intents.filter(i=>i.type==="preview").length'),1);
  assert.equal(await b.js('intents.at(-1).pin.routeId'),standard);
  assert.equal(await b.js(`document.querySelectorAll('.route-overview,.overview-map').length`),0);
  await b.press('#owner-back',{touch});
  await until(()=>b.js('window.returned===true'));
  const returned=await b.js('overview.snapshot()'),saved=await b.js('returnState');
  for(const key of ['active','partner','comparing','section','camera','detail','order','listScroll','focus'])
    assert.deepEqual(returned[key],saved[key],key);
  assert.equal(await b.js('document.activeElement.dataset.focus'),'preview');
  assert.equal(await b.js(`document.querySelectorAll('.overview-map').length`),1);
  assert.equal(await b.js('sdkCalls'),0);
  assert.equal(b.network.filter(u=>!u.startsWith('http://127.0.0.1')).length,0);
  assert.equal(await b.js('localStorage.length'),0);
  assert.equal(await b.js('sessionStorage.length'),0);
  await zoomScreen(b);
  assert.equal(await b.js('document.documentElement.scrollWidth<=innerWidth'),true);
  await b.press(screenAction('detail'),{touch});
  assert.equal(await b.js(`getComputedStyle(document.querySelector('.ov-climb-buttons button')).fontSize`),'28.8px');
  assert.equal(await b.js(`(()=>{const s=document.querySelector('.om-stage').getBoundingClientRect();return [...document.querySelectorAll('.om-label')].every(e=>e.getBoundingClientRect().top>=s.top)})()`),true);
  assert.equal(await b.js(`document.querySelectorAll('[data-scale]').length`),2);
  await b.press('[data-climb="0/0"]',{touch});
  assert.equal(await b.js(`document.querySelectorAll('[data-profile-section]').length`),1);
  await b.capture(`view-${width}-200percent-climbs`);
  await b.press('[data-climb="0/0"] + .ov-climb-links [data-action=see-profile]',{touch});
  assert.match(await b.js('document.activeElement.dataset.focus'),/^profile:/);
  assert.equal(await b.js('document.documentElement.scrollWidth<=innerWidth'),true);
  await b.capture(`view-${width}-200percent-profile`);
  await b.press(screenAction('selected'),{touch});
  await b.capture(`view-${width}-200percent-selected`);
  await b.js('overview.requestBack()');
  assert.equal(await b.js('intents.at(-1).type'),'back');
  await b.js('overview.dispose();consumer.dispose();store.dispose()');
  assert.equal(await b.js(`document.querySelectorAll('.route-overview').length`),0);
  assert.deepEqual(b.exceptions,[]);
});

test('Routes view: late results, deliberate sort, retry, missing pins, single ride and empty list',async t=>{
  const b=await fixture(t,1280,{screen:true});
  await b.js(`screenMount({entries:[]});window.originalOrder=[...document.querySelectorAll('[data-choice]')].map(e=>e.dataset.choice)`);
  if(process.env.SORT_TRACE)await b.js(`window.sortControl=document.querySelector('[data-part=sort]');
    window.sortTrace=[];window.sortTime=performance.now();
    window.observeSort=(step,event)=>sortTrace.push({step,ms:Math.round(performance.now()-sortTime),
      value:sortControl.value,active:document.activeElement.dataset.focus??document.activeElement.tagName,
      connected:sortControl.isConnected,same:sortControl===document.querySelector('[data-part=sort]'),
      eventTarget:event?.target.dataset.focus??event?.target.tagName,key:event?.key,trusted:event?.isTrusted});
    window.sortObservers=[];
    for(const type of ['pointerdown','pointerup','click','keydown','keyup','input','change','focusin','focusout']){
      const fn=e=>observeSort(type,e);document.addEventListener(type,fn,true);sortObservers.push([type,fn]);
    }`);
  const observed=async(label,fn)=>{
    if(process.env.SORT_TRACE)await b.js(`observeSort(${JSON.stringify('before '+label)})`);
    await fn();
    if(process.env.SORT_TRACE)await b.js(`observeSort(${JSON.stringify('after '+label)})`);
  };
  const dumpSort=async()=>{
    if(!process.env.SORT_TRACE)return;
    console.log('Sort trace:',JSON.stringify(await b.js('sortTrace')));
    await b.js(`for(const [type,fn] of sortObservers)document.removeEventListener(type,fn,true)`);
  };
  const standard=await b.js(`named('Vicentine','Standard').routeId`);
  await b.press(`[data-choice="${standard}"]`);
  assert.equal(await b.js(`document.querySelector('[data-action=preview]').disabled`),true);
  await observed('first pointer',()=>b.press(screenPart('sort')));
  await observed('first s',()=>b.key('s'));
  await observed('first Enter',()=>b.key('Enter'));
  await until(()=>b.js(`document.querySelector('[data-part=sort]').value==='distance'`));
  await b.js(`window.originalOrder=[...document.querySelectorAll('[data-choice]')].map(e=>e.dataset.choice)`);
  await b.press(`[data-choice="${standard}"]`);
  await b.js(`window.focusedRow=document.activeElement;overview.update({entries:entries.slice(0,3)});overview.update({entries})`);
  assert.equal(await b.js('document.activeElement===focusedRow'),true);
  assert.deepEqual(await b.js(`[...document.querySelectorAll('[data-choice]')].map(e=>e.dataset.choice)`),await b.js('originalOrder'),'Late data does not silently re-sort');
  // Deliberate sort change is the only reorder.
  await observed('second pointer',()=>b.press(screenPart('sort')));
  await observed('second b',()=>b.key('b'));
  await observed('second Enter',()=>b.key('Enter'));
  await until(()=>b.js(`document.querySelector('[data-part=sort]').value==='group'`));
  // Native type-ahead concatenates rapid "b" + "s" on this platform, also on
  // a handler-free select. Refocus via real Tab/Shift-Tab for a separate choice;
  // do not mutate .value, synthesize change, wait for screenshots or add sleeps.
  await observed('third Escape',()=>b.key('Escape'));
  await observed('third Tab',()=>b.key('Tab'));
  await observed('third Shift-Tab',()=>b.key('Tab',{shift:true}));
  assert.equal(await b.js('document.activeElement.dataset.focus'),'sort');
  await observed('third s after refocus',()=>b.key('s'));
  await dumpSort();
  await until(()=>b.js(`document.querySelector('[data-part=sort]').value==='distance'`));
  const ordered=await b.js(`[...document.querySelectorAll('[data-choice]')].map(e=>e.dataset.choice)`);
  const expected=await b.js(`rides.toSorted((a,b)=>a.distanceM-b.distanceM).map(r=>r.identity.routeId)`);
  assert.deepEqual(ordered,expected);
  assert.equal(await b.js('overview.snapshot().active.routeId'),standard);
  await b.press(screenAction('compare'));
  await b.js(`window.pairState=overview.snapshot();overview.update({entries:entries.map(e=>e.routeId===pairState.partner.routeId?{...e,status:'error',analysis:null}:e)})`);
  assert.equal(await b.js('document.activeElement.dataset.focus'),'partner');
  assert.equal(await b.js(`document.querySelectorAll('[data-scale]').length`),1);
  assert.match(await b.js(`document.querySelector('[data-part=delta]').textContent`),/unavailable/);
  await b.press(screenAction('retry-partner'));
  await until(()=>b.js(`document.querySelectorAll('[data-scale]').length===2`));
  assert.equal(await b.js('intents.at(-1).type'),'retry');
  assert.equal(await b.js('document.activeElement.dataset.focus'),'ride','Completed retry focus has a meaningful fallback');
  await b.js(`overview.update({entries:entries.map(e=>e.routeId===pairState.active.routeId?{...e,status:'error',analysis:null}:e)})`);
  assert.equal(await b.js(`document.querySelector('[data-action=preview]').disabled`),true);
  await b.press(screenAction('retry-active'));
  await until(()=>b.js(`!document.querySelector('[data-action=preview]').disabled`));
  assert.equal(await b.js('overview.snapshot().active.routeId'),standard);
  await b.js(`overview.update({active:{...pairState.active,revisionId:'stale'}})`);
  assert.match(await b.js(`document.querySelector('[data-part=summary]').textContent`),/revision changed/);
  assert.equal(await b.js(`document.querySelector('[data-action=preview]').disabled`),true);
  assert.equal(await b.js(`document.querySelectorAll('[data-choice][aria-pressed=true]').length`),0);
  await b.js(`screenMount({active:null})`);
  assert.match(await b.js(`document.querySelector('[data-part=summary]').textContent`),/Choose a ride/);
  assert.equal(await b.js(`document.querySelector('.om-choices')`),null,'Integrated list is the only route selector');
  assert.equal(await b.js(`document.querySelectorAll('[data-choice][aria-pressed=true]').length`),0);
  // Warm-up has no suggested same-group variant: show a chooser, never invent one.
  await b.js(`screenMount({active:named('Warm-up','Warm-up')})`);
  await b.press(screenAction('compare'));
  assert.equal(await b.js(`document.querySelector('[data-part=partner]').value`),'');
  assert.equal(await b.js('overview.snapshot().partner'),null);
  assert.match(await b.js(`document.querySelector('[data-part=delta]').textContent`),/Choose a ride/);
  await b.js(`overview.restore({...overview.snapshot(),partner:overview.snapshot().active})`);
  assert.match(await b.js(`document.querySelector('[data-part=delta]').textContent`),/different comparison ride/);
  assert.equal(await b.js(`document.querySelectorAll('[data-scale]').length`),1);
  await b.js(`screenMount({catalog:{...catalog,data:{...catalog.data,routes:[]}},active:null})`);
  assert.equal(await b.js(`document.querySelectorAll('[data-choice]').length`),0);
  assert.match(await b.js(`document.querySelector('[data-part=empty]').textContent`),/No public rides/);
  assert.match(await b.js(`document.querySelector('[data-part=summary]').textContent`),/Retry route list/);
  assert.equal(await b.js(`document.querySelectorAll('[data-choice]').length`),0);
  await b.press(screenAction('retry-inventory'));
  assert.equal(await b.js('intents.at(-1).type'),'retry-inventory');
  await b.capture('view-empty');
  await b.js('overview.dispose();consumer.dispose();store.dispose()');
  assert.deepEqual(b.exceptions,[]);
});

test('Routes view: map/list overlap equivalence, long names and single-profile climb return',async t=>{
  const b=await fixture(t,375,{screen:true});
  const camera=await b.js('overview.snapshot().camera');
  await b.press('[data-trace]',{trace:true,touch:true});
  assert.ok(await b.js(`document.querySelectorAll('.om-candidates button').length>=2`));
  await b.key('Enter');
  assert.equal(await b.js(`document.querySelector('[data-choice][aria-pressed=true]').dataset.choice`),await b.js('overview.snapshot().active.routeId'));
  assert.match(await b.js(`document.querySelector('.om-caption').textContent`),/highlighted/);
  assert.deepEqual(await b.js('overview.snapshot().camera'),camera);
  const long=await b.js(`named('Monte Grappa','Long').routeId`);
  await b.press(`[data-choice="${long}"]`,{touch:true});
  await b.press(screenAction('detail'),{touch:true});
  await b.press('[data-climb="0/0"]',{touch:true});
  assert.ok(await b.js('overview.snapshot().section'),'Climb click reached the view');
  assert.equal(await b.js(`document.querySelector('[data-climb="0/0"]').getAttribute('aria-pressed')`),'true');
  assert.equal(await b.js(`document.querySelectorAll('[data-profile-section]').length`),1);
  assert.equal(await b.js(`document.querySelectorAll('[data-scale]').length`),1);
  await b.press('[data-climb="0/0"] + .ov-climb-links [data-action=see-profile]',{touch:true});
  await b.press('.ov-profile-selection [data-action=return-climb]',{touch:true});
  assert.equal(await b.js('document.activeElement.dataset.climb'),'0/0');
  const warnings=await b.js(`document.querySelector('[data-part=summary]').textContent`);
  assert.match(warnings,/25%|widely spaced/);
  await b.js(`const data=structuredClone(catalog.data);
    data.routes.find(r=>r.id===${JSON.stringify(long)}).name='A very long descriptive route name '+ 'Countryside'.repeat(12);
    screenMount({catalog:createCatalog(data),active:named('Monte Grappa','Long')});`);
  await zoomScreen(b);
  assert.equal(await b.js('document.documentElement.scrollWidth<=innerWidth'),true);
  await b.press(screenAction('selected'),{touch:true});
  await b.capture('view-375-200percent-long-name');
  await b.js('overview.dispose();consumer.dispose();store.dispose()');
  assert.deepEqual(b.exceptions,[]);
});

test('Routes view: keyboard-only flow, missing partner, all errors and nonzero list-scroll restore',async t=>{
  const b=await fixture(t,1280,{screen:true});
  const tabTo=async(focus,{shift=false}={})=>{
    for(let i=0;i<24;i++) {
      if(await b.js(`document.activeElement.dataset.focus===${JSON.stringify(focus)}`))return;
      await b.key('Tab',{shift});
    }
    assert.fail(`Keyboard did not reach ${focus}`);
  };
  await b.key('Tab');
  assert.equal(await b.js('document.activeElement.dataset.focus'),'preview');
  await b.key('Tab');await b.key('Enter');
  assert.equal(await b.js('document.activeElement.dataset.focus'),'partner');
  await b.key('w');await b.key('Tab');
  assert.equal(await b.js(`document.querySelector('[data-part=partner]').selectedOptions[0].textContent`),'Warm-up');
  await tabTo('advanced');
  await b.key('Enter');await b.key('Tab');
  assert.equal(await b.js('document.activeElement.dataset.climb'),'0/0');
  await b.key('Enter');
  assert.ok(await b.js('overview.snapshot().section'));
  await b.key('Tab');await b.key('Enter');
  assert.match(await b.js('document.activeElement.dataset.focus'),/^profile:/);
  await b.key('Tab');await b.key('Enter');
  assert.equal(await b.js('document.activeElement.dataset.climb'),'0/0');
  await tabTo('close-compare',{shift:true});
  await b.key('Enter');
  assert.equal(await b.js('document.activeElement.dataset.focus'),'compare');
  await tabTo('route:'+await b.js(`named('Warm-up','Warm-up').routeId`));
  await b.key('Enter');
  assert.equal(await b.js('overview.snapshot().active.routeId'),await b.js(`named('Warm-up','Warm-up').routeId`));
  assert.equal(await b.js(`document.querySelector('[data-choice][aria-pressed=true]').dataset.choice`),await b.js('overview.snapshot().active.routeId'));
  assert.equal(await b.js(`intents.filter(i=>i.type==='preview').length`),0);
  // Owner-driven missing-partner and all-error snapshots: do not substitute
  // another partner, active pin, metric or geometry.
  await b.js(`overview.restore({...overview.snapshot(),comparing:true,partner:{routeId:'missing',revisionId:'missing'}})`);
  assert.match(await b.js(`document.querySelector('[data-part=delta]').textContent`),/revision changed or is unavailable/);
  assert.equal(await b.js('overview.snapshot().partner.routeId'),'missing');
  await b.js(`overview.update({entries:entries.map(e=>({...e,status:'error',analysis:null}))})`);
  assert.equal(await b.js(`document.querySelectorAll('[data-scale],[data-trace]').length`),0);
  assert.equal(await b.js(`document.querySelector('[data-action=preview]').disabled`),true);
  assert.match(await b.js(`document.querySelector('[data-part=status]').textContent`),/0 of 7 rides ready/);
  await b.capture('view-all-unavailable');
  await b.js(`const longData=structuredClone(catalog.data);
    for(const r of longData.routes)r.name+=' descriptive countryside route through the hills'.repeat(7);
    screenMount({catalog:createCatalog(longData)});`);
  const last=await b.js(`document.querySelector('[data-choice]:last-child').dataset.choice`);
  await b.press(`[data-choice="${last}"]`);
  await b.js('window.scrolledState=overview.snapshot()');
  assert.ok(await b.js('scrolledState.listScroll>0'));
  await b.press('[data-choice]');
  assert.equal(await b.js(`document.querySelector('[data-part=list]').scrollTop`),0);
  await b.js('overview.restore(scrolledState)');
  assert.equal(await b.js('overview.snapshot().listScroll'),await b.js('scrolledState.listScroll'));
  assert.equal(await b.js('document.activeElement.dataset.focus'),await b.js('scrolledState.focus'));
  assert.equal(await b.js('overview.snapshot().active.routeId'),last);
  await b.js('overview.dispose();consumer.dispose();store.dispose()');
  assert.deepEqual(b.exceptions,[]);
});
