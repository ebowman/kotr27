// Actual built /kotr27/ acceptance, not the prototype URL. Uses only isolated
// native Chrome profiles; never captures/overwrites the prior design evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { build } from '../tools/build-release.mjs';
import { browser, until } from './browser.mjs';
import { createHash } from 'node:crypto';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { readRoutePack } from '../tools/route-pack.mjs';
import { createAnalysisStore } from '../js/trip-planner.mjs';
import { positionAt } from '../js/route-analysis.mjs';
import { syntheticGPX, syntheticFIT } from './local-route-fixtures.mjs';
import { gradientColour, gradientScale } from '../js/profile-gradient.mjs';

async function fixture(t,{cameraBaseline,layoutBaseline,appBaseline,architectureBaseline}={}) {
  const tmp=await mkdtemp(join(tmpdir(),'kotr-home-'));
  const out=process.env.KOTR_INTEGRATION_BUILD||join(tmp,'public'),cleanup=[];
  let server;
  t.after(async()=>{
    for (const close of cleanup.reverse()) await close();
    server?.closeAllConnections();
    if (server) await new Promise(resolve=>server.close(resolve));
    await rm(tmp,{recursive:true,force:true});
  });
  if(!process.env.KOTR_INTEGRATION_BUILD)await build('.',out);
  const names=(await readdir(out,{recursive:true})).filter(p=>extname(p));
  const files=new Map(await Promise.all(names.map(async p=>[p,await readFile(join(out,p))])));
  // Exercise retained non-follow framing internals without resurrecting its
  // retired UI. This export exists only in this isolated served test artifact.
  const appPath=names.find(p=>/^js\/rider-home\..*\.mjs$/.test(p));
  files.set(appPath,Buffer.from(files.get(appPath)+'\nexport { frameRoute as frameForTest, diagnostics };'));
  if(architectureBaseline) {
    // Exact pre-epic bodies (including its original ink cache), in memory only.
    // Rewrite imports to this isolated served graph, never the checkout/build.
    for(const [source,stem] of [
      ['prototypes/rider-first/app.mjs','js/rider-home'],
      ['js/route-terrain-view.mjs','js/route-terrain-view'],
      ['js/route-flyover.mjs','js/route-flyover'],
      ['prototypes/rider-first/style.css','assets/rider-home'],
    ]) {
      const path=names.find(p=>p.startsWith(stem+'.'));
      let old=execFileSync('git',['show',`${architectureBaseline}:${source}`],{encoding:'utf8'});
      old=old.replace(/(['"])(\.\.?\/[^'"]+\.(?:mjs|js))\1/g,(_,quote,spec)=>{
        const basename=spec.split('/').at(-1),extension=extname(basename);
        const target=names.find(p=>p.split('/').at(-1).startsWith(basename.slice(0,-extension.length)+'.')&&p.endsWith(extension));
        assert.ok(target,`Original dependency is in the release graph: ${spec}`);
        return quote+'../'+target+quote;
      });
      files.set(path,Buffer.from(old));
    }
  }
  if(appBaseline) {
    const path=names.find(p=>/^js\/rider-home\..*\.mjs$/.test(p));
    const current=files.get(path).toString();
    const old=execFileSync('git',['show',`${appBaseline}:prototypes/rider-first/app.mjs`],{encoding:'utf8'})
      .replace("import('../../js/route-terrain-view.mjs')",current.match(/import\('[^']*route-terrain-view[^']*'\)/)[0]);
    files.set(path,Buffer.from(current.slice(0,current.indexOf('const $'))+old.slice(old.indexOf('const $'))));
  }
  if(layoutBaseline) {
    const path=names.find(p=>/^assets\/rider-home\..*\.css$/.test(p));
    files.set(path,execFileSync('git',['show',`${layoutBaseline}:prototypes/rider-first/style.css`]));
    // Keep the fresh content-addressed import graph, but restore the exact old
    // player structure along with its CSS (no compatibility wrapper effects).
    files.set('index.html',Buffer.from(files.get('index.html').toString()
      .replace('    <div id="player-navigation">\n','')
      .replace('    </div>\n    <div class="player-bottom">','    <div class="player-bottom">')
      .replace('      <div id="journey-scroll" tabindex="0" role="region" aria-label="Journey values and elevation">\n','')
      .replace('      </div>\n      <div class="playbar glass">','      <div class="playbar glass">')));
  }
  if(cameraBaseline) {
    // Explicit negative control: serve the prior adapter body under this test
    // artifact's import graph. Never modify source, the checkout or a release.
    let old=execFileSync('git',['show',`${cameraBaseline}:js/route-terrain-view.mjs`],{encoding:'utf8'});
    const path=names.find(p=>/^js\/route-terrain-view\./.test(p)),current=files.get(path).toString();
    assert.ok(old.includes('export async function mountRouteTerrain'));
    const imports=new Map([...current.matchAll(/await import\('([^']+)'\)/g)].map(([,path])=>
      [path.replace(/\.[a-f0-9]{24}(?=\.)/,''),path]));
    old=old.replace(/await import\('([^']+)'\)/g,(_,path)=>{
      assert.ok(imports.has(path),`Baseline dependency not in built graph: ${path}`);
      return `await import('${imports.get(path)}')`;
    });
    files.set(path,Buffer.from(current.slice(0,current.indexOf('export async function mountRouteTerrain'))+
      old.slice(old.indexOf('export async function mountRouteTerrain'))));
  }
  const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript',
    '.css':'text/css','.json':'application/json','.gpx':'application/xml'};
  const requests=[],fault={path:null,bytes:null};
  server=createServer(async(req,res)=>{
    const url=new URL(req.url,'http://localhost'),path=url.pathname.slice('/kotr27/'.length)||'index.html';
    requests.push({path,referrer:req.headers.referer});
    if (!url.pathname.startsWith('/kotr27/') || !files.has(path)) return res.writeHead(404).end();
    if (fault.path===path) {
      const bytes=fault.bytes;
      if (fault.gate) await fault.gate.promise;
      if (fault.delayMs) await sleep(fault.delayMs);
      fault.completed=(fault.completed??0)+1;
      return res.writeHead(bytes?200:503,{'Content-Type':types[extname(path)]}).end(bytes);
    }
    res.writeHead(200,{'Content-Type':types[extname(path)],'Cache-Control':'no-store'}).end(files.get(path));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  return {base:`http://127.0.0.1:${server.address().port}/kotr27/`,files,requests,fault,tmp,
    chrome:(events,options)=>browser({after:fn=>cleanup.push(fn)},events,options)};
}
const ready=b=>until(()=>b.js(`!document.getElementById('player') ? false : document.getElementById('player').hidden ?
  document.getElementById('fly')?.disabled===false :
  !!document.querySelector('#profile-dot')`));
const click=async(b,id)=>{
  if(id==='fly')await b.js(`document.getElementById('fly').focus()`);
  await b.js(`document.getElementById('${id}').click()`);
  if(id==='fly')await ready(b);
};
const select=(b,id,value)=>b.js(`document.getElementById('${id}').value=${JSON.stringify(value)};
  document.getElementById('${id}').dispatchEvent(new Event('change'))`);
const routes=[
  ['rwgps-57874121','D0 Warm-up','19.7'],['rwgps-57873183','D1 Vicentine Hills','67.0'],
  ['rwgps-57874024','D1 Vicentine Hills','86.7'],['rwgps-57873112','D2 Asolo','57.6'],
  ['rwgps-57873019','D2 Monte Grappa','63.2'],['rwgps-57874050','D3 Brentha Valley','53.5'],
  ['rwgps-57874076','D3 Brentha Valley','85.3'],
];
const seek = (b,value)=>b.js(`document.getElementById('seek').value=${value};
  document.getElementById('seek').dispatchEvent(new Event('input'));
  document.getElementById('seek').dispatchEvent(new Event('change'))`);
const frameForTest=(b,f,value)=>b.cmd('Runtime.evaluate',{awaitPromise:true,expression:
  `import(${JSON.stringify(f.base+[...f.files.keys()].find(p=>/^js\/rider-home\./.test(p)))})
    .then(m=>m.frameForTest(${JSON.stringify(value)}))`});

async function diagnosticsForTest(b,f) {
  const result=await b.cmd('Runtime.evaluate',{awaitPromise:true,expression:
    `import(${JSON.stringify(f.base+[...f.files.keys()].find(p=>/^js\/rider-home\./.test(p)))})
      .then(m=>{window.diagnosticRecorder=m.diagnostics;})`});
  assert.ok(!result.exceptionDetails);
}
async function diagnosticClick(b,id) {
  await b.js(`document.getElementById('${id}').scrollIntoView({block:'center'})`);
  const p=await b.js(`(()=>{
    const e=document.getElementById('${id}'),r=e.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2,hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
  })()`);
  assert.ok(p.hit,`${id} is reachable in Settings`);
  for(const type of ['mousePressed','mouseReleased'])
    await b.cmd('Input.dispatchMouseEvent',{type,x:p.x,y:p.y,button:'left',clickCount:1});
}

for (const [width,height] of [[375,881],[1024,600]])
test(`built gradient profile ${width}: painted coverage, resize, hidden routes, stable bands and seek`,async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.bringToFront');
  const app=[...f.files.keys()].find(p=>/^js\/rider-home\./.test(p));
  f.files.set(app,Buffer.from(f.files.get(app)+'\nexport { analysis as gradientAnalysis };'));
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.navigate',{url:f.base+'?terrain=off&route=rwgps-57873019'});
  await ready(b);
  assert.equal(await b.js(`document.querySelectorAll('#profile-bands rect').length`),0,'Hidden entry waits for actual width');
  const hiddenMarker=async()=>{
    const radius=await b.js(`+document.getElementById('profile-dot').getAttribute('rx')`);
    assert.ok(Number.isFinite(radius) && radius>0 && radius<=4,'Hidden route keeps a small finite initial marker');
  };
  assert.equal(await b.js(`document.querySelector('#profile-dot')`),null,'Browsing never initializes a hidden player');
  await click(b,'fly');
  const settled=()=>until(()=>b.js(`(()=>{
    const s=document.getElementById('player-profile');
    return s.getBoundingClientRect().width>0 &&
      document.querySelectorAll('#profile-bands rect').length===Math.ceil(s.getBoundingClientRect().width);
  })()`));
  const state=()=>b.js(`(()=>{
    const s=document.getElementById('player-profile'),r=s.getBoundingClientRect();
    return {box:r.toJSON(),bands:[...document.querySelectorAll('#profile-bands rect')].map(e=>({
      x:+e.getAttribute('x'),width:+e.getAttribute('width'),fill:e.getAttribute('fill')})),
      cursor:+document.getElementById('profile-cursor').getAttribute('x1'),
      completed:+document.getElementById('profile-completed').getAttribute('width'),
      dot:+document.getElementById('profile-dot').getAttribute('cx'),
      dotWidth:document.getElementById('profile-dot').getBoundingClientRect().width,
      label:s.getAttribute('aria-valuetext'),hit:s.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
      scroll:document.getElementById('player').scrollWidth,inner:innerWidth};
  })()`);
  const coverage=async()=>{
    await settled();
    const s=await state();
    assert.equal(s.box.height,44);assert.ok(s.hit);assert.ok(s.scroll<=s.inner);
    assert.ok(Math.abs(s.dotWidth-6)<.1,`Visible marker stays six CSS pixels wide, got ${s.dotWidth}`);
    assert.equal(s.bands.length,Math.ceil(s.box.width));
    assert.equal(s.bands[0].x,0);
    assert.equal(s.bands.at(-1).x+s.bands.at(-1).width,640);
    for(let i=1;i<s.bands.length;i++)
      assert.ok(Math.abs(s.bands[i-1].x+s.bands[i-1].width-s.bands[i].x)<1e-10);
    const {result,exceptionDetails}=await b.cmd('Runtime.evaluate',{awaitPromise:true,returnByValue:true,
      expression:`import(${JSON.stringify(f.base+app)}).then(m=>({
        distance:m.gradientAnalysis.distanceM,windows:m.gradientAnalysis.windows
      }))`});
    assert.ok(!exceptionDetails);
    const a=result.value;
    for(let i=0;i<s.bands.length;i++) {
      const start=i/s.bands.length*a.distance,end=(i+1)/s.bands.length*a.distance;
      const expected=a.windows.reduce((sum,w)=>sum+w.gradePercent*
        Math.max(0,Math.min(end,w.endM)-Math.max(start,w.startM))/(end-start),0);
      assert.equal(s.bands[i].fill,gradientColour(expected));
    }
    assert.equal(await b.js(`document.querySelector('#profile-shape-clip path').getAttribute('d')===
      document.querySelector('#player-profile .profile-fill').getAttribute('d')`),true);
    assert.equal(await b.js(`getComputedStyle(document.getElementById('profile-bands')).pointerEvents`),'none');
    assert.equal(await b.js(`getComputedStyle(document.querySelector('.profile-completed')).fill`),'none',
      'Completed cue cannot wash out the gradient');
    return s;
  };
  await settled();
  await b.js(`document.getElementById('player-profile').scrollIntoView({block:'nearest'})`);
  const initial=await coverage();
  assert.ok(new Set(initial.bands.map(b=>b.fill)).size>=4);
  await sleep(200); // Let the compositor present the newly visible SVG.
  // Read actual browser-painted pixels, not just rect attributes. No connector
  // or screenshot files: decode this owned test browser's PNG in memory.
  const {data}=await b.cmd('Page.captureScreenshot',{format:'png'});
  const png=Buffer.from(data,'base64');
  t.diagnostic(JSON.stringify({screenshotWidth:png.readUInt32BE(16),screenshotHeight:png.readUInt32BE(20),
    viewport:await b.js(`({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,hidden:document.hidden})`)}));
  const painted=await b.cmd('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`
    new Promise(resolve=>{
      const image=new Image();image.onload=()=>{
        const c=document.createElement('canvas');c.width=image.width;c.height=image.height;
        const ctx=c.getContext('2d');ctx.drawImage(image,0,0);
        const r=document.getElementById('player-profile').getBoundingClientRect();
        const pixels=ctx.getImageData(Math.ceil(r.x),Math.floor(r.bottom)-1,Math.floor(r.width)-1,1).data;
        const colours=[];
        for(let i=0;i<pixels.length;i+=4)colours.push('#'+[...pixels.slice(i,i+3)].map(v=>v.toString(16).padStart(2,'0')).join(''));
        resolve(colours);
      };image.src='data:image/png;base64,${data}';
    })`});
  assert.ok(!painted.exceptionDetails);
  const palette=new Set(gradientScale.map(s=>s.color)),pixels=painted.result.value;
  t.diagnostic(JSON.stringify({profile:initial.box,paintedColours:Object.entries(pixels.reduce((counts,c)=>
    (counts[c]=(counts[c]||0)+1,counts),{})).sort((a,b)=>b[1]-a[1]).slice(0,12)}));
  assert.ok(pixels.filter(c=>palette.has(c)).length/pixels.length>.95,'Adjacent painted bands cover the silhouette bottom without gaps');
  assert.ok(new Set(pixels.filter(c=>palette.has(c))).size>=4,'Distinct actual gradient colours are visible');
  await b.js(`window.originalBands=document.getElementById('profile-bands');
    window.originalCursor=document.getElementById('profile-cursor');
    window.bandMutations=0;
    window.bandObserver=new MutationObserver(records=>bandMutations+=records.length);
    bandObserver.observe(originalBands,{subtree:true,childList:true,attributes:true});`);
  await click(b,'play');await sleep(600);await click(b,'play');
  assert.equal(await b.js('bandMutations'),0,'No band mutations on playback frames');
  assert.equal(await b.js(`originalBands===document.getElementById('profile-bands')`),true);
  assert.ok((await state()).cursor>0);
  const r=(await state()).box;
  for(const [type,fraction] of [['mousePressed',.3],['mouseMoved',.6]])
    await b.cmd('Input.dispatchMouseEvent',{type,x:r.x+r.width*fraction,y:r.y+22,button:'left',buttons:1,clickCount:1});
  assert.equal(await b.js(`document.getElementById('player').dataset.scrubbing`),'true');
  const newWidth=width===375?430:900;
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:newWidth,height,deviceScaleFactor:2,mobile:false});
  await settled();
  assert.equal(await b.js(`originalCursor===document.getElementById('profile-cursor')`),true);
  assert.equal(await b.js(`document.getElementById('player').dataset.scrubbing`),'true','Resize preserves captured SVG gesture');
  const resized=await coverage();
  assert.notEqual(resized.bands.length,initial.bands.length);
  await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:resized.box.x+resized.box.width*.7,y:resized.box.y+22,button:'left',clickCount:1});
  let s=await state();
  assert.ok(Math.abs(s.cursor-448)<1);assert.equal(s.completed,s.cursor);assert.equal(s.dot,s.cursor);
  assert.match(s.label,/% processed gradient/);
  const key=async key=>{
    for(const type of ['keyDown','keyUp'])await b.cmd('Input.dispatchKeyEvent',{type,key,code:key});
  };
  await key('End');s=await state();assert.equal(s.cursor,640);assert.equal(s.completed,640);
  await key('Home');s=await state();assert.equal(s.cursor,0);assert.equal(s.completed,0);
  await key('ArrowRight');assert.ok((await state()).cursor>0);
  const stable=await b.js('bandMutations');await sleep(200);
  assert.equal(await b.js('bandMutations'),stable,'No observer feedback loop or seek rebuild');
  await click(b,'profile-toggle');
  await select(b,'player-route','rwgps-57873112');await ready(b);
  assert.equal(await b.js(`document.querySelectorAll('#profile-bands rect').length`),0);
  await hiddenMarker();
  await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  await click(b,'profile-toggle');
  const changed=await coverage();
  assert.notDeepEqual(changed.bands,initial.bands,'Hidden route change gets current route colours');
  await select(b,'player-route','rwgps-57874121');await ready(b);await coverage();
  await click(b,'back');await click(b,'fly');await coverage();
  await click(b,'profile-details-toggle');
  assert.equal(await b.js(`document.querySelectorAll('#profile-gradient-key span').length`),6);
  assert.match(await b.js(`document.getElementById('profile-gradient-help').textContent`),/grey unknown/);
  assert.deepEqual(b.exceptions,[]);
  await b.cmd('Page.navigate',{url:'about:blank'});
});

test('built map diagnostics: real injected context failure persists before removal, trusted copy/download and reload',async t=>{
  const f=await fixture(t),requests=[];
  const b=await f.chrome(e=>{if(e.method==='Network.requestWillBeSent')requests.push(e.params.request.url);});
  await b.cmd('Page.enable');await b.cmd('Network.enable');
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){
        const m=window.diagnosticMap=new T(...args),remove=m.remove;
        m.remove=function(){
          window.beforeDiagnosticRemove={
            saved:JSON.parse(localStorage.getItem('kotr27:map-failure:v1')),
            proof:JSON.parse(document.getElementById('terrain').dataset.frame||'{}')
          };
          return remove.apply(this,arguments);
        };return m;
      }});
    }});`});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);await diagnosticsForTest(b,f);
  await b.js(`localStorage.setItem('diagnostic-private-sentinel','SENTINEL');
    document.getElementById('rider-mass').value='83';
    document.getElementById('rider-ftp').value='260'`);
  await click(b,'fly');await currentTerrain(b);
  const before=await b.js(`JSON.parse(document.getElementById('terrain').dataset.frame)`);
  assert.equal(before.current,true);
  await b.js(`diagnosticMap.fire('error',{sourceId:'satellite',
    error:{status:503,name:'Error',message:'https://user:password@private.invalid/file?token=SENTINEL#SENTINEL'}});
    diagnosticMap.fire('webglcontextlost');true`);
  const removed=await b.js(`beforeDiagnosticRemove`);
  const failure=removed.saved.events.at(-1);
  assert.equal(failure.reason,'WebGL context lost.');
  assert.equal(failure.owner,'adapter');assert.equal(failure.proof.road,before.road);
  assert.equal(failure.proof.proofSequence,before.proofSequence);
  assert.equal(failure.proof.current,false,'Retained proof never claims the failure is a current successful draw');
  assert.equal(failure.evidence,'retained-proof');assert.equal(failure.trigger,'renderer-failed');
  assert.equal(failure.lifecycle,'failed');assert.equal(failure.previousLifecycle,'active');
  for(const key of ['attempt','ownerAttempt','binding','request','draw','verification','exposureGeneration','settledMs'])
    assert.equal(typeof failure[key],'number',`${key} survived the real built export`);
  assert.equal(removed.saved.presentationContract,1);
  assert.ok(removed.saved.counters.verificationChecks>0);
  assert.ok(removed.saved.events.some(e=>e.type==='sdk-ready'));
  assert.ok(removed.saved.events.some(e=>e.type==='renderer-created'));
  assert.ok(removed.saved.events.some(e=>e.type==='tile-error'&&e.status===503));
  assert.equal(await b.js(`document.getElementById('player').classList.contains('online')`),false);
  const preferences=await b.js(`localStorage.getItem('kotr27:playback:v1')`);
  await click(b,'play');
  const distance=await b.js(`Number(document.getElementById('cockpit').dataset.distance)`);
  await until(async()=>await b.js(`Number(document.getElementById('cockpit').dataset.distance)`)>distance);
  await click(b,'play');await click(b,'tools-toggle');
  await b.js(`Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
    writeText(text){window.copiedDiagnostics=text;window.copyWasActive=navigator.userActivation.isActive;
      return new Promise(resolve=>{window.finishDiagnosticCopy=resolve;});}
  }})`);
  await diagnosticClick(b,'copy-diagnostics');
  assert.doesNotMatch(await b.js(`document.getElementById('diagnostics-status').textContent`),/Diagnostics copied/);
  await b.js(`finishDiagnosticCopy()`);
  await until(()=>b.js(`document.getElementById('diagnostics-status').textContent.includes('Diagnostics copied')`));
  assert.equal(await b.js(`copyWasActive`),true,'Clipboard invocation occurs in trusted activation, no permission grant');
  const copied=await b.js(`copiedDiagnostics`);
  assert.doesNotMatch(copied,/SENTINEL|password|token=|"mass"|"ftp"|"power"|"speed"|"snapshot"/);
  assert.equal(JSON.parse(copied).lastFailure.events.at(-1).reason,'WebGL context lost.');
  assert.equal(JSON.parse(copied).storage,'saved');
  await b.js(`navigator.clipboard.writeText=()=>Promise.reject(new DOMException('Denied','NotAllowedError'))`);
  await diagnosticClick(b,'copy-diagnostics');
  await until(()=>b.js(`document.getElementById('diagnostics-status').textContent==='Copy unavailable. Use Download log.'`));
  await b.js(`Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined})`);
  await diagnosticClick(b,'copy-diagnostics');
  assert.equal(await b.js(`document.getElementById('diagnostics-status').textContent`),'Copy unavailable. Use Download log.');
  // Exercise actual browser Blob/anchor download, not a clipboard permission workaround.
  const downloads=join(f.tmp,'diagnostic-downloads');await mkdir(downloads);
  await b.cmd('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  await sleep(200);const requestCount=requests.length;
  await diagnosticClick(b,'download-diagnostics');
  await until(async()=>(await readdir(downloads)).includes('kotr27-map-diagnostics.json'));
  const downloaded=JSON.parse(await readFile(join(downloads,'kotr27-map-diagnostics.json'),'utf8'));
  assert.equal(downloaded.lastFailure.events.at(-1).reason,'WebGL context lost.');
  assert.equal(downloaded.current.context.browser,'Chrome');
  assert.match(downloaded.current.context.build,/^[a-f0-9]{24}$/);
  assert.match(downloaded.current.context.graph,/^[a-f0-9]{24}$/);
  await sleep(200);assert.equal(requests.length,requestCount,'Export makes no HTTP requests');
  assert.equal(await b.js(`localStorage.getItem('diagnostic-private-sentinel')`),'SENTINEL');
  assert.equal(await b.js(`localStorage.getItem('kotr27:playback:v1')`),preferences);
  const previousBuild=downloaded.current.context.build;
  f.files.set('index.html',Buffer.from(f.files.get('index.html').toString()
    .replace(`name="kotr-release" content="${previousBuild}"`,'name="kotr-release" content="'+ 'f'.repeat(24)+'"')));
  await b.cmd('Page.reload');await ready(b);await diagnosticsForTest(b,f);
  const reloaded=await b.js(`diagnosticRecorder.report()`);
  assert.equal(reloaded.priorFailure.context.build,previousBuild);
  assert.equal(reloaded.current.context.build,'f'.repeat(24));
  assert.notEqual(reloaded.current.session,reloaded.priorFailure.session);
  assert.equal(reloaded.priorFailure.events.at(-1).reason,'WebGL context lost.');
  assert.deepEqual(b.exceptions,[]);
  t.diagnostic('Native headless Chrome with real SDK and injected context event; not native Safari.');
});

test('built map diagnostics: 375px 2D controls, corrupt/denied storage, no logging requests or cache changes',async t=>{
  const f=await fixture(t),requests=[],b=await f.chrome(e=>{
    if(e.method==='Network.requestWillBeSent')requests.push(e.params.request.url);
  });
  await b.cmd('Page.enable');await b.cmd('Network.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:3,mobile:false});
  await b.cmd('Page.navigate',{url:f.base+'?terrain=off'});await ready(b);await diagnosticsForTest(b,f);
  await b.js(`localStorage.setItem('kotr27:map-failure:v1','{"schema":999,"token":"SENTINEL"}');
    localStorage.setItem('diagnostic-private-sentinel','keep')`);
  await b.cmd('Page.reload');await ready(b);await diagnosticsForTest(b,f);
  assert.equal(await b.js(`diagnosticRecorder.report().storage`),'unavailable-or-invalid');
  assert.doesNotMatch(await b.js(`diagnosticRecorder.json()`),/SENTINEL/);
  await click(b,'fly');await click(b,'tools-toggle');
  await b.js(`Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined})`);
  await diagnosticClick(b,'copy-diagnostics');
  assert.match(await b.js(`document.getElementById('diagnostics-status').textContent`),/Use Download log/);
  const setup=await b.cmd('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:
    `caches.open('diagnostic-private-cache').then(async c=>{
      await c.put('/private-sentinel',new Response('keep'));return caches.keys();
    })`});
  assert.ok(!setup.exceptionDetails);const cacheNames=setup.result.value;
  const prefs=await b.js(`localStorage.getItem('kotr27:playback:v1')`);
  await b.js(`window.originalDiagnosticStorage=Object.getOwnPropertyDescriptor(window,'localStorage');
    Object.defineProperty(window,'localStorage',{configurable:true,get(){throw new DOMException('Denied','SecurityError')}});
    diagnosticRecorder.failure({owner:'owner',reason:'Renderer initialization timed out.'})`);
  assert.equal(await b.js(`diagnosticRecorder.report().storage`),'save-failed');
  assert.match(await b.js(`document.getElementById('diagnostics-status').textContent`),/storage unavailable/);
  const downloads=join(f.tmp,'downloads');await mkdir(downloads);
  await b.cmd('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  await sleep(200);const requestCount=requests.length;
  await diagnosticClick(b,'download-diagnostics');
  await until(async()=>(await readdir(downloads)).includes('kotr27-map-diagnostics.json'));
  const report=JSON.parse(await readFile(join(downloads,'kotr27-map-diagnostics.json'),'utf8'));
  assert.equal(report.storage,'save-failed');assert.equal(report.current.context.width,375);assert.equal(report.current.context.dpr,3);
  await sleep(200);assert.equal(requests.length,requestCount);
  assert.ok(requests.every(url=>url.startsWith(f.base)),'2D recording never loads provider/remote logging');
  await b.js(`Object.defineProperty(window,'localStorage',originalDiagnosticStorage);true`);
  assert.equal(await b.js(`localStorage.getItem('kotr27:playback:v1')`),prefs);
  assert.equal(await b.js(`localStorage.getItem('diagnostic-private-sentinel')`),'keep');
  const cache=await b.cmd('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:
    `(async()=>({names:await caches.keys(),value:await (await caches.match('/private-sentinel')).text()}))()`});
  assert.deepEqual(cache.result.value,{names:cacheNames,value:'keep'});
  await click(b,'tools-close');await click(b,'play');
  const distance=await b.js(`Number(document.getElementById('cockpit').dataset.distance)`);
  await until(async()=>await b.js(`Number(document.getElementById('cockpit').dataset.distance)`)>distance);
  assert.deepEqual(b.exceptions,[]);
});

test('built map diagnostics: import failure, constructor error and real owner initialization timeout remain exportable',async t=>{
  for(const kind of ['import','constructor','timeout'])await t.test(kind,async t=>{
    const f=await fixture(t),b=await f.chrome();
    await b.cmd('Page.enable');
    if(kind==='import')f.fault.path=[...f.files.keys()].find(p=>/^js\/route-terrain-view\./.test(p));
    if(kind==='constructor')await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
      window.diagnosticConstructors=0;
      Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
        Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
        gl.Map=new Proxy(gl.Map,{construct(){
          diagnosticConstructors++;throw new RangeError('https://user:password@private.invalid?token=SENTINEL');
        }});
      }});`});
    if(kind==='timeout')await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
      window.diagnosticLoads=0;
      Object.defineProperty(window,'kotrTerrainTools',{configurable:true,set(tools){
        Object.defineProperty(window,'kotrTerrainTools',{value:tools,configurable:true});
        tools.loadSDK=()=>{diagnosticLoads++;return new Promise(()=>{});};
      }});`});
    await b.cmd('Page.navigate',{url:f.base});await ready(b);await diagnosticsForTest(b,f);
    await click(b,'fly');
    if(kind==='timeout')await sleep(15200); // The unchanged production 15s owner deadline.
    await until(()=>b.js(`diagnosticRecorder.report().lastFailure!==null`));
    const report=await b.js(`diagnosticRecorder.report()`),failure=report.lastFailure.events.at(-1);
    const reason={import:'Renderer initialization failed.',constructor:'WebGL or terrain setup unavailable.',
      timeout:'Renderer initialization timed out.'}[kind];
    assert.equal(failure.reason,reason);assert.equal(report.storage,'saved');
    assert.equal(failure.owner,kind==='constructor'?'adapter':'owner');
    if(kind==='constructor')assert.equal(failure.errorType,'RangeError');
    assert.doesNotMatch(JSON.stringify(report),/SENTINEL|password|token=/);
    if(kind!=='constructor') {
      assert.equal(report.current.events.at(-1).type,'dispose');
      assert.equal(await b.js(`document.getElementById('terrain').dataset.frame`),undefined);
    }
    await click(b,'tools-toggle');
    await b.js(`Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      writeText(text){window.copiedDiagnostics=text;return Promise.resolve();}
    }})`);
    await diagnosticClick(b,'copy-diagnostics');
    assert.equal(JSON.parse(await b.js(`copiedDiagnostics`)).lastFailure.events.at(-1).reason,reason);
    await sleep(100);
    if(kind==='constructor')assert.equal(await b.js(`diagnosticConstructors`),1);
    if(kind==='timeout')assert.equal(await b.js(`diagnosticLoads`),1);
    if(kind==='import')assert.equal(f.requests.filter(r=>r.path===f.fault.path).length,1);
    assert.deepEqual(b.exceptions,[]);
  });
});

test('playback choices: browsing is transient; Preview, stored choices and explicit links retain preferences',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Page.navigate',{url:f.base+'?terrain=off&area=plan#seek-9000'});await ready(b);
  const state=()=>b.js(`JSON.parse(localStorage.getItem('kotr27:playback:v1'))`);
  assert.equal(await state(),null);
  const preview=async expected=>{
    await b.js(`document.querySelector('[data-choice="${expected}"]').click()`);await ready(b);
    const old=await state();
    await b.js(`document.querySelector('[data-action="compare"]').click()`);
    assert.deepEqual(await state(),old,'Inspect/compare cannot overwrite saved choices');
    await click(b,'fly');
    assert.equal(await b.js(`document.getElementById('player-route').value`),expected);
    assert.equal((await state()).route,expected);
    await click(b,'back');
  };
  await preview('rwgps-57874024');
  await preview('rwgps-57874121');
  assert.equal((await state()).variant,'Long');
  await b.cmd('Page.reload');await ready(b);
  assert.equal((await state()).route,'rwgps-57874121');
  assert.equal(await b.js(`document.querySelector('[data-choice][aria-pressed="true"]').dataset.choice`),'rwgps-57874121');
  await preview('rwgps-57874050');
  assert.equal((await state()).variant,'Standard');
  await preview('rwgps-57874121');await preview('rwgps-57873112');
  await click(b,'fly');
  await select(b,'player-route','rwgps-57874024');await ready(b);
  assert.equal((await state()).variant,'Long');
  await select(b,'player-route','rwgps-57874121');await ready(b);
  await b.cmd('Page.reload');await ready(b);
  await preview('rwgps-57873019');
  await b.cmd('Page.navigate',{url:f.base+'?terrain=off&route=rwgps-57873183&area=prepare'});
  await ready(b);
  assert.equal((await state()).route,'rwgps-57873019','Direct-link inspection is still transient');
  await click(b,'fly');
  assert.equal((await state()).route,'rwgps-57873183');
  assert.equal((await state()).variant,'Standard');
  assert.equal(await b.js(`document.querySelector('#site-shell,#home-tools,#local-file,#ride-mode,#experiment-panel')`),null);
  // Synchronous supersession fences even already-cached promise completions.
  await b.js(`for(const value of ['rwgps-57874076','rwgps-57873112']){
    document.getElementById('player-route').value=value;
    document.getElementById('player-route').dispatchEvent(new Event('change'));
  }`);await ready(b);
  assert.equal((await state()).route,'rwgps-57873112');
  assert.equal((await state()).variant,'Standard');
  assert.deepEqual(b.exceptions,[]);
});

test('playback rider settings: save/reload/reset, invalid drafts, corrupt and denied storage remain usable',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Page.navigate',{url:f.base+'?terrain=off'});await ready(b);await click(b,'fly');
  const input=async(id,value)=>b.js(`document.getElementById('${id}').value=${JSON.stringify(value)};
    document.getElementById('${id}').dispatchEvent(new Event('input'))`);
  const saved=()=>b.js(`localStorage.getItem('kotr27:playback:v1')`);
  await b.js(`localStorage.setItem('private-sentinel','keep')`);
  await seek(b,200);await click(b,'play');await sleep(100);
  await input('rider-mass','83');await input('rider-ftp','260');
  const distance=await b.js(`document.getElementById('cockpit').dataset.distance`);
  await click(b,'rider-save');
  assert.equal(await b.js(`document.getElementById('cockpit').dataset.distance`),distance);
  assert.equal(await b.js(`document.getElementById('play').getAttribute('aria-label')`),'Play route preview');
  assert.equal(await b.js(`document.getElementById('ride-power').textContent`),'195 W');
  const valid=await saved();
  for(const [id,value] of [['rider-mass','bad'],['rider-mass','-5'],['rider-ftp','9999']]) {
    await input(id,value);await click(b,'rider-save');
    assert.equal(await saved(),valid);
    assert.match(await b.js(`document.getElementById('storage-notice').textContent`),/Invalid.*Not saved/);
    assert.equal(await b.js(`document.getElementById('seek').disabled`),false);
    await input('rider-mass','83');await input('rider-ftp','260');
  }
  await b.cmd('Page.reload');await ready(b);
  assert.deepEqual(await b.js(`['rider-mass','rider-ftp'].map(id=>document.getElementById(id).value)`),['83','260']);
  await click(b,'rider-reset');
  assert.equal(JSON.parse(await saved()).mass,'75');
  assert.equal(await b.js(`localStorage.getItem('private-sentinel')`),'keep');
  await b.js(`localStorage.setItem('kotr27:playback:v1','{"schema":999}')`);
  await b.cmd('Page.reload');await ready(b);
  assert.match(await b.js(`document.getElementById('route-storage-notice').textContent`),/unavailable/);
  assert.equal(await b.js(`document.getElementById('player-route').value`),'rwgps-57873019');
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Denied','SecurityError')}});`});
  await b.cmd('Page.reload');await ready(b);await click(b,'fly');
  await input('rider-ftp','250');await click(b,'rider-save');
  assert.match(await b.js(`document.getElementById('storage-notice').textContent`),/Could not save/);
  assert.equal(await b.js(`document.getElementById('play').disabled`),false);
  await click(b,'rider-reset');
  assert.match(await b.js(`document.getElementById('storage-notice').textContent`),/Could not save/);
  assert.deepEqual(b.exceptions,[]);
});
// Legacy mechanics cases now navigate the optional sheet with real input.
// No hidden-control hit testing or synthetic disclosure state is substituted.
async function exposePlayerTarget(b,selector) {
  if(selector==='#profile-details-toggle'&&await b.js(`!document.getElementById('profile-details').hidden`))
    selector='#profile-details-close';
  const target=await b.js(`(()=>{
    const el=document.querySelector(${JSON.stringify(selector)});
    return {tools:!!el?.closest('#tools-panel'),details:!!el?.closest('#profile-details'),
      shown:!document.getElementById('tools-panel').hidden};
  })()`);
  const tap=async selector=>{
    await b.js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);
    const p=await b.js(`(()=>{
      const el=document.querySelector(${JSON.stringify(selector)}),r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
      return {x,y,hit:el.contains(document.elementFromPoint(x,y))};
    })()`);
    assert.ok(p.hit,JSON.stringify({selector,...p,landing:await b.js(`({
      hidden:document.getElementById('landing').hidden,player:document.getElementById('player').hidden,
      at:document.elementFromPoint(${p.x},${p.y})?.outerHTML.slice(0,180)})`)}));
    for(const type of ['mousePressed','mouseReleased'])
      await b.cmd('Input.dispatchMouseEvent',{type,x:p.x,y:p.y,button:'left',clickCount:1});
  };
  if(['#profile-close','#profile-toggle','#back'].includes(selector)&&
    await b.js(`!document.getElementById('profile-panel').hidden&&!document.getElementById('profile-details').hidden`))
    await tap('#profile-details-close');
  if(target.tools&&!target.shown)await tap('#tools-toggle');
  if(!target.tools&&target.shown&&selector!=='#tools-toggle')await tap('#tools-close');
  if(target.details) {
    if(await b.js(`document.getElementById('profile-panel').hidden`))await tap('#profile-toggle');
    if(await b.js(`document.getElementById('profile-details').hidden`))await tap('#profile-details-toggle');
  }
  if(target.tools||selector==='#fly')await b.js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);
  return selector;
}
// A valid proof exists on the render event, then the next follow frame marks it
// stale. Observe that event instead of aliasing the 200ms proof cadence with a
// 500ms poll. No visibility/readiness/camera override.
async function currentTerrain(b) {
  const r=await b.cmd('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`new Promise((resolve,reject)=>{
    const el=document.getElementById('terrain');
    let timer;const observer=new MutationObserver(check);
    function done(error,p){observer.disconnect();clearTimeout(timer);error?reject(Error(error)):resolve(p);}
    function check(){
      const p=JSON.parse(el.dataset.frame||'{}');
      if(p.ok && p.current && p.distanceM===Number(el.dataset.distance) &&
          document.getElementById('player').classList.contains('online'))done(null,p);
      else if(document.getElementById('terrain-status').textContent.includes('unavailable'))
        done(document.getElementById('terrain-status').textContent+' '+JSON.stringify(p));
    }
    observer.observe(el,{attributes:true,attributeFilter:['data-frame']});
    timer=setTimeout(()=>done('No current rendered terrain proof: '+
      document.getElementById('terrain-status').textContent+' '+el.dataset.frame),14000);check();
  })`});
  if(r.exceptionDetails)await screenshot(b,`terrain-proof-failed-${Date.now()}`);
  assert.ok(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;
}

// Observe the actual built owner and actual SDK; no replacement renderer,
// synthetic availability or alternate playback clock.
async function ownerTerrainFixture(t,{supported=true,setup=()=>{}}={}) {
  const f=await fixture(t),b=await f.chrome();
  setup(f);
  const app=[...f.files.keys()].find(p=>/^js\/rider-home\./.test(p));
  f.files.set(app,Buffer.from(f.files.get(app)+'\nexport { terrainHandle, distance, simulation, scheduler, frame, overview, browsing, previewConsumer };'));
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.ownerMaps=[];window.ownerRemovals=0;
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      ${supported?'':'gl.supported=()=>false;'}
      gl.Map=new Proxy(gl.Map,{construct(T,args){
        const map=window.observedTerrain=new T(...args),remove=map.remove,on=map.on;
        ownerMaps.push(map);
        map.ownerLateCallbacks=[];
        map.on=function(type,fn){
          if(['render','sourcedata'].includes(type)&&new Error().stack.split('\\n')[2].includes('route-terrain-view'))
            this.ownerLateCallbacks.push(fn);
          return on.apply(this,arguments);
        };
        map.remove=function(...args){ownerRemovals++;return remove.apply(this,args);};
        return map;
      }});
    }});`});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  const loaded=await b.cmd('Runtime.evaluate',{awaitPromise:true,expression:
    `import(${JSON.stringify(f.base+app)}).then(m=>{window.owner=m;})`});
  assert.ok(!loaded.exceptionDetails);
  return {f,b};
}

test('built Routes ownership: real basemap → player → restored camera, one context/clock and no hidden loop',async t=>{
  const {f,b}=await ownerTerrainFixture(t);
  await until(()=>b.js(`document.querySelector('[data-part="status"]').textContent==='7 of 7 rides ready.'`));
  const beforeRequests=f.requests.filter(r=>/\.(?:gpx|json)$/.test(r.path)).map(r=>r.path);
  assert.equal(await b.js('ownerMaps.length'),0);
  assert.equal(await b.js('owner.scheduler===undefined'),true);
  assert.equal(await b.js(`document.querySelectorAll('.om-choices').length`),0,'Linked list replaces map dropdown');
  await b.js(`document.querySelector('[data-action="compare"]').click();document.querySelector('[data-action="detail"]').click();document.querySelector('[data-climb="0/0"]').click();document.querySelector('[data-action="see-map"]').click()`);
  await b.js(`document.querySelector('.overview-map > button').click()`);
  await until(()=>b.js(`document.querySelector('.overview-map > button').textContent==='Hide map background'`));
  // The provider fits geographic bounds to its viewport. Preserve the actual
  // enhanced camera at exit, not the diagram's pre-enhancement aspect ratio.
  const camera=await b.js('owner.overview.snapshot().camera');
  assert.equal(await b.js('ownerMaps.length'),1);
  await b.js('window.browseCanvas=ownerMaps[0].getCanvas();window.browseGL=ownerMaps[0].painter.context.gl');
  await click(b,'fly');await currentTerrain(b);
  assert.equal(await b.js('browseCanvas.isConnected'),false);
  assert.equal(await b.js('browseGL.isContextLost()'),true);
  assert.equal(await b.js('ownerRemovals'),1);
  assert.equal(await b.js('ownerMaps.length'),2);
  assert.equal(await b.js('owner.overview===undefined && owner.browsing===undefined'),true);
  await seek(b,240);
  const distance=await b.js('owner.distance');
  await b.js('window.oneClock=owner.scheduler;window.playerCanvas=ownerMaps[1].getCanvas();window.playerGL=ownerMaps[1].painter.context.gl');
  await click(b,'back');
  assert.equal(await b.js('playerCanvas.isConnected'),false);
  assert.equal(await b.js('playerGL.isContextLost()'),true);
  assert.equal(await b.js('ownerRemovals'),2);
  assert.equal(await b.js('owner.previewConsumer===undefined'),true);
  assert.deepEqual(await b.js('owner.overview.snapshot().camera'),camera);
  assert.equal(await b.js(`document.querySelector('.overview-map > button').textContent`),'Show map background');
  const frame=await b.js('owner.frame??null');
  await b.cmd('Runtime.evaluate',{awaitPromise:true,expression:'new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))'});
  assert.equal(await b.js('owner.frame??null'),frame);
  assert.equal(await b.js('owner.distance'),distance);
  // Same current ride reuses the actual scheduler, without starting it.
  await click(b,'fly');await currentTerrain(b);
  assert.equal(await b.js('owner.scheduler===oneClock'),true);
  assert.equal(await b.js('owner.distance'),distance);
  assert.equal(await b.js('ownerMaps.length-ownerRemovals'),1);
  await click(b,'back');
  assert.equal(await b.js('ownerMaps.length-ownerRemovals'),0);
  assert.deepEqual(f.requests.filter(r=>/\.(?:gpx|json)$/.test(r.path)).map(r=>r.path),beforeRequests,
    'No inventory reload on either return');
  assert.deepEqual(b.exceptions,[]);
});

test('built Routes rapid Preview/Back fences pending shared SDK and player data without stale mounts or saves',async t=>{
  const {f,b}=await ownerTerrainFixture(t);
  await until(()=>b.js(`document.querySelector('[data-part="status"]').textContent==='7 of 7 rides ready.'`));
  const gate=Promise.withResolvers();t.after(()=>gate.resolve());
  f.fault.path=[...f.files.keys()].find(p=>/^assets\/terrain\..*\.js$/.test(p));
  f.fault.bytes=f.files.get(f.fault.path);f.fault.gate=gate;
  await b.js(`document.querySelector('.overview-map > button').click()`);
  await until(()=>f.requests.some(r=>r.path===f.fault.path));
  await click(b,'fly');
  await click(b,'back');
  gate.resolve();
  // Wait for the exact pending SDK module, not a delay or a passing assertion.
  await b.cmd('Runtime.evaluate',{awaitPromise:true,expression:`import(${JSON.stringify(f.base+f.fault.path)})`});
  await b.cmd('Runtime.evaluate',{awaitPromise:true,expression:'new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))'});
  assert.equal(await b.js('ownerMaps.length'),0);
  assert.equal(await b.js(`document.querySelectorAll('.overview-map').length`),1);
  const saved=await b.js(`localStorage.getItem('kotr27:playback:v1')`);
  // Interrupt even a cached request in the same task. The stale continuation
  // cannot save or mount after Back, and a different subsequent ride is zero.
  await b.js(`document.querySelector('[data-choice="rwgps-57873112"]').click();document.getElementById('fly').click();document.getElementById('back').click()`);
  assert.equal(await b.js(`localStorage.getItem('kotr27:playback:v1')`),saved);
  assert.equal(await b.js('ownerMaps.length'),0);
  await click(b,'fly');await currentTerrain(b);
  assert.equal(await b.js(`document.querySelector('#player-route').value`),'rwgps-57873112');
  assert.equal(await b.js('owner.distance'),0);
  assert.equal(await b.js('ownerMaps.length-ownerRemovals'),1);
  await click(b,'back');
  assert.equal(await b.js('ownerMaps.length-ownerRemovals'),0);
  assert.deepEqual(b.exceptions,[]);
});

test('built owner lifecycle: pending marker keeps terrain, current clock, restrained status; failure latches until Retry',async t=>{
  const {f,b}=await ownerTerrainFixture(t);
  await click(b,'fly');await currentTerrain(b);await seek(b,210);await currentTerrain(b);
  await until(()=>b.js('owner.terrainHandle.presentation.everPresented'));
  const initialDiagnostics=await b.js('owner.diagnostics.report().current');
  await b.js(`(${observeBobPixels.toString()})({compositionFrames:false});
    window.ownerStatusChanges=[];
    new MutationObserver(()=>ownerStatusChanges.push({
      at:performance.now(),text:document.getElementById('terrain-status').textContent
    })).observe(document.getElementById('terrain-status'),{childList:true,subtree:true,characterData:true});
    window.ownerCanvas=observedTerrain.getCanvas();`);
  await click(b,'play');
  await sleep(350);
  const before=await b.js('owner.distance');
  // Real measurement negative. Layout drift cannot turn into verified proof.
  await b.js(`window.ownerDot=document.querySelector('.route-rider');
    window.ownerRect=ownerDot.getBoundingClientRect.bind(ownerDot);
    ownerDot.getBoundingClientRect=()=>{
      const r=ownerRect();return {...r.toJSON(),left:r.left+30,right:r.right+30};
    };
    window.ownerPendingAt=performance.now();
    window.ownerPendingElapsed=owner.terrainHandle.presentation.outageMs??0;ownerStatusChanges=[];
    observedTerrain.triggerRepaint();`);
  await sleep(180);
  assert.equal(await b.js(`document.getElementById('terrain-status').textContent`),'Approximate terrain',
    'A brief marker mismatch is neither a quality warning nor a renderer failure');
  await until(()=>b.js(`document.getElementById('terrain-status').textContent==='Updating position'`));
  const pending=await b.js(`({
    lifecycle:owner.terrainHandle.presentation.lifecycle,marker:owner.terrainHandle.presentation.marker,
    visible:getComputedStyle(ownerDot).visibility,online:document.getElementById('player').classList.contains('online'),
    canvas:ownerCanvas===observedTerrain.getCanvas(),surface:getComputedStyle(document.getElementById('terrain')).visibility,
    svg:document.getElementById('player-map').getAttribute('aria-hidden'),distance:owner.distance,
    hud:+document.getElementById('cockpit').dataset.distance,
    profile:document.getElementById('player-profile').getAttribute('aria-valuetext'),
    controls:['play','view-chase','zoom-farther'].every(id=>!document.getElementById(id).disabled),
    changes:ownerStatusChanges,pendingAt:ownerPendingAt,pendingElapsed:ownerPendingElapsed
  })`);
  assert.equal(pending.lifecycle,'active');assert.equal(pending.marker,'pending');
  assert.equal(pending.visible,'hidden');assert.equal(pending.surface,'visible');assert.equal(pending.svg,'true');
  assert.ok(pending.online&&pending.canvas&&pending.controls);
  assert.ok(pending.distance>before);assert.equal(pending.hud,pending.distance);
  assert.match(pending.profile,/km/);
  const ax=await b.cmd('Accessibility.getFullAXTree');
  assert.equal(ax.nodes.some(n=>!n.ignored&&n.name?.value==='Selected rider position'),false,
    'A pending marker makes no accessible verified-position claim');
  const notices=pending.changes.filter(s=>s.text==='Updating position');
  assert.equal(notices.length,1);
  assert.ok(pending.changes.length<=3,'No per-frame status/quality announcement storm');
  assert.ok(notices[0].at-pending.pendingAt+pending.pendingElapsed>=390,
    'Warning uses cumulative active outage, not time since the test injected drift');
  const pendingEvidence=await b.js(`owner.diagnostics.report().current.events.filter(e=>e.trigger==='verify').at(-1)`);
  assert.equal(pendingEvidence.marker,'pending');
  assert.ok(pendingEvidence.proof.aligned===false || pendingEvidence.proof.road===false,
    'Export retains the actual rejecting measurement, not an earlier throttled good proof');
  assert.ok(['current-draw','retained-draw'].includes(pendingEvidence.evidence));
  await b.js(`ownerDot.getBoundingClientRect=ownerRect;observedTerrain.triggerRepaint();`);
  await currentTerrain(b);await sleep(500);await click(b,'play');
  const exposed=await b.js('bobPixels.filter(p=>p.visible)');
  assert.ok(exposed.length>10,'Healthy playback actually exposes markers again');
  assert.ok(exposed.every(p=>p.inkDistance!==null&&p.inkDistance<=1.5&&p.distanceM===p.profileDistance));
  const recoveredDiagnostics=await b.js('owner.diagnostics.report().current');
  assert.equal(recoveredDiagnostics.counters.surfaceChanges,initialDiagnostics.counters.surfaceChanges);
  assert.equal(recoveredDiagnostics.counters.lifecycleChanges,initialDiagnostics.counters.lifecycleChanges);
  assert.ok(recoveredDiagnostics.counters.markerChanges>initialDiagnostics.counters.markerChanges+5);
  assert.ok(recoveredDiagnostics.counters.verificationChecks>initialDiagnostics.counters.verificationChecks+5);
  assert.ok(recoveredDiagnostics.counters.presentationReceipts>initialDiagnostics.counters.presentationReceipts);
  assert.ok(recoveredDiagnostics.events.some(e=>e.trigger==='verify' &&
    ['current-draw','retained-draw'].includes(e.evidence) && typeof e.proof.road==='boolean'));
  // A quality/source warning alone cannot fabricate a renderer failure.
  await b.js(`observedTerrain.fire('error',{sourceId:'satellite',error:{status:503,message:'Temporary tile error'}});void 0;`);
  assert.equal(await b.js('owner.terrainHandle.presentation.lifecycle'),'active');
  await b.js(`window.failedMap=observedTerrain;window.nativeContextLost=false;
    const gl=observedTerrain.painter.context.gl;
    observedTerrain.getCanvas().addEventListener('webglcontextlost',()=>window.nativeContextLost=gl.isContextLost());
    const extension=gl.getExtension('WEBGL_lose_context');
    if(!extension)throw Error('Actual native context-loss extension unavailable');
    extension.loseContext();`);
  await until(()=>b.js('owner.terrainHandle.presentation.lifecycle==="failed"'));
  assert.equal(await b.js('nativeContextLost'),true,'Actual GPU context loss, not only a dispatched DOM event');
  const terminal=await b.js('owner.diagnostics.report().lastFailure.events.at(-1)');
  assert.equal(terminal.trigger,'renderer-failed');assert.equal(terminal.lifecycle,'failed');
  assert.equal(terminal.reason,'WebGL context lost.');
  assert.equal(await b.js('ownerRemovals'),1);
  assert.equal(await b.js(`document.getElementById('retry-terrain').hidden`),false);
  assert.equal(await b.js(`getComputedStyle(document.getElementById('player-map')).visibility`),'visible');
  await seek(b,400);
  assert.equal(await b.js(`+document.getElementById('outline-rider').dataset.distance===owner.distance`),true);
  await frameForTest(b,f,'follow');
  await select(b,'player-route','rwgps-57873112');await ready(b);
  assert.ok(await b.js('failedMap.ownerLateCallbacks.length>0'));
  await b.js(`for(const callback of failedMap.ownerLateCallbacks)callback({sourceId:'route'});void 0;`);
  assert.equal(await b.js('ownerMaps.length'),1,'Route/seek/late callbacks do not retry');
  assert.equal(await b.js(`document.getElementById('player').classList.contains('online')`),false);
  await b.js(`for(let i=0;i<1000;i++)owner.diagnostics.record('layout',{width:1280,height:800});`);
  const saturated=await b.js('owner.diagnostics.report().current');
  assert.equal(saturated.counters.surfaceChanges,initialDiagnostics.counters.surfaceChanges+1);
  assert.deepEqual(saturated.events.find(e=>e.type==='failure' && e.fatal),terminal);
  assert.ok(saturated.events.length<=96);
  await directPointer(b,'retry-terrain');await currentTerrain(b);
  assert.equal(await b.js('ownerMaps.length'),2);
  const retried=await b.js('owner.diagnostics.report()');
  const newAttempt=retried.current.events.filter(e=>e.type==='lifecycle').at(-1);
  assert.ok(newAttempt.ownerAttempt>terminal.ownerAttempt);
  assert.equal(newAttempt.lifecycle,'active');
  assert.equal(retried.lastFailure.events.at(-1).ownerAttempt,terminal.ownerAttempt);
  assert.ok(retried.current.events.some(e=>e.type==='intent' && e.trigger==='retry'));
  t.diagnostic(JSON.stringify({exportBefore:initialDiagnostics.counters,
    exportRecovered:recoveredDiagnostics.counters,exportFailed:saturated.counters,
    terminal:{trigger:terminal.trigger,ownerAttempt:terminal.ownerAttempt,draw:terminal.draw},
    retryOwnerAttempt:newAttempt.ownerAttempt}));
  // A failed explicit retry latches too; no recursive retry loop.
  await b.js(`observedTerrain.getCanvas().dispatchEvent(new Event('webglcontextlost',{cancelable:true}));`);
  await sleep(500);
  assert.equal(await b.js('ownerMaps.length'),2);assert.equal(await b.js('ownerRemovals'),2);
  await click(b,'offline');await click(b,'offline');await currentTerrain(b);
  assert.equal(await b.js('ownerMaps.length'),3);
  await click(b,'back');await click(b,'fly');await currentTerrain(b);
  assert.equal(await b.js('ownerMaps.length'),4);
  assert.deepEqual(b.exceptions,[]);
});

test('built owner lifecycle: hidden return, manual Return, route loading and unsupported selection preserve one attempt',async t=>{
  const gate=Promise.withResolvers();t.after(()=>gate.resolve());
  const {f,b}=await ownerTerrainFixture(t,{setup:f=>{
    const pointer=JSON.parse(f.files.get([...f.files.keys()].find(p=>/^assets\/route-pack\./.test(p))));
    const pack=JSON.parse(f.files.get(pointer.path));
    f.fault.path=pack.catalog.routes.find(r=>r.id==='rwgps-57873112').revisions[0].profile.path;
    f.fault.bytes=f.files.get(f.fault.path);f.fault.gate=gate;
  }});
  await click(b,'fly');await currentTerrain(b);await seek(b,210);await currentTerrain(b);
  const original=await b.js(`window.ownerOriginalMap=observedTerrain;owner.distance`);
  const initialDiagnostics=await b.js('owner.diagnostics.report().current');
  const target=(await b.cmd('Target.getTargets')).targetInfos.find(t=>t.url===f.base);
  const other=await b.cmd('Target.createTarget',{url:'about:blank'});
  await until(()=>b.js('document.hidden'));await sleep(600);
  assert.equal(await b.js(`getComputedStyle(document.querySelector('.route-rider')).visibility`),'hidden');
  await b.cmd('Target.activateTarget',{targetId:target.targetId});
  await until(()=>b.js('!document.hidden'));
  await b.cmd('Target.closeTarget',{targetId:other.targetId});await currentTerrain(b);
  assert.equal(await b.js('owner.distance'),original);
  await b.js(`observedTerrain.getCanvas().focus()`);
  for(const type of ['keyDown','keyUp'])await b.cmd('Input.dispatchKeyEvent',{
    type,key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  await until(()=>b.js(`!document.getElementById('return-rider').hidden`));
  assert.equal(await b.js('owner.terrainHandle.presentation.marker'),'unavailable');
  await directPointer(b,'return-rider');await currentTerrain(b);
  assert.equal(await b.js('owner.distance'),original);
  // Delay actual verified public bytes; old-route overlays must vanish now.
  await select(b,'player-route','rwgps-57873112');
  assert.equal(await b.js(`document.getElementById('terrain-status').textContent`),'Loading selected route…');
  assert.equal(await b.js(`document.querySelectorAll('.route-rider,.route-endpoint,#outline-rider').length`),0);
  assert.equal(await b.js(`getComputedStyle(document.getElementById('terrain')).visibility`),'hidden');
  assert.equal(await b.js(`document.getElementById('terrain').dataset.frame??null`),null);
  gate.resolve();
  await ready(b);await currentTerrain(b);
  assert.equal(await b.js('observedTerrain===ownerOriginalMap&&ownerMaps.length===1'),true);
  const rebound=await b.js('owner.diagnostics.report().current');
  const binding=rebound.events.filter(e=>e.trigger==='bind').at(-1);
  assert.ok(binding);assert.equal(binding.route,'rwgps-57873112');
  assert.equal(binding.ownerAttempt,initialDiagnostics.events.find(e=>e.type==='lifecycle').ownerAttempt);
  assert.ok(binding.binding>1);assert.equal(binding.lifecycle,'active');assert.equal(binding.marker,'pending');
  assert.equal(rebound.counters.surfaceChanges,initialDiagnostics.counters.surfaceChanges,
    'Route loading CSS changes are not adapter lifecycle surface handoffs');
  const seekState=await b.js(`document.getElementById('seek').value=600;
    document.getElementById('seek').dispatchEvent(new Event('input'));
    ({surface:getComputedStyle(document.getElementById('terrain')).visibility,
      marker:getComputedStyle(document.querySelector('.route-rider')).visibility,
      pending:owner.terrainHandle.presentation.marker});`);
  assert.equal(seekState.surface,'visible');
  assert.equal(seekState.marker,'hidden');assert.equal(seekState.pending,'pending');
  await b.js(`document.getElementById('seek').dispatchEvent(new Event('change'));`);
  await currentTerrain(b);
  // Unapproved/private identifiers cannot become provider geometry.
  await b.js(`const option=new Option('Unsupported','private:not-approved');
    document.getElementById('player-route').add(option);`);
  await select(b,'player-route','private:not-approved');
  await until(()=>b.js(`document.getElementById('terrain-status').textContent.includes('Selected route unavailable')`));
  assert.equal(await b.js(`document.querySelectorAll('#outline-rider,.route-rider').length`),0);
  assert.equal(await b.js(`getComputedStyle(document.getElementById('terrain')).visibility`),'hidden');
  assert.equal(await b.js('ownerMaps.length'),1);
  assert.equal(f.requests.some(r=>r.path.includes('private:')),false);
  await select(b,'player-route','rwgps-57873112');await ready(b);await currentTerrain(b);
  assert.equal(await b.js('observedTerrain===ownerOriginalMap&&ownerMaps.length===1'),true,
    'Unsupported selection cannot reset the map/request budget');
  assert.deepEqual(b.exceptions,[]);
});

test('built owner lifecycle: finite marker outage falls back once without pausing the ride',async t=>{
  const {b}=await ownerTerrainFixture(t);
  await click(b,'fly');await currentTerrain(b);await seek(b,210);await currentTerrain(b);
  await until(()=>b.js('owner.terrainHandle.presentation.everPresented'));
  await click(b,'play');
  await b.js(`window.ownerOutageDistance=owner.distance;window.ownerOutageAt=performance.now();
    const dot=document.querySelector('.route-rider'),rect=dot.getBoundingClientRect.bind(dot);
    dot.getBoundingClientRect=()=>{const r=rect();return {...r.toJSON(),left:r.left+30,right:r.right+30};};`);
  for(let i=0;i<135;i++) {
    if(await b.js('owner.terrainHandle.presentation.lifecycle==="failed"'))break;
    await sleep(100);
  }
  const failed=await b.js(`({
    lifecycle:owner.terrainHandle.presentation.lifecycle,elapsed:performance.now()-ownerOutageAt,
    distance:owner.distance,before:ownerOutageDistance,removals:ownerRemovals,maps:ownerMaps.length,
    playing:document.getElementById('play').getAttribute('aria-label'),
    surface:getComputedStyle(document.getElementById('terrain')).visibility,
    fallback:+document.getElementById('outline-rider').dataset.distance,
    retry:!document.getElementById('retry-terrain').hidden
  })`);
  assert.equal(failed.lifecycle,'failed');assert.ok(failed.elapsed<=13000);
  assert.equal(failed.surface,'hidden');assert.equal(failed.removals,1);assert.equal(failed.maps,1);
  assert.ok(failed.distance>failed.before&&failed.retry);assert.equal(failed.fallback,failed.distance);
  assert.equal(failed.playing,'Pause route preview');
  const terminal=await b.js('owner.diagnostics.report().lastFailure.events.at(-1)');
  assert.equal(terminal.trigger,'tick');assert.equal(terminal.lifecycle,'failed');
  assert.equal(terminal.reason,'Terrain did not recover · current 2D route remains available.');
  assert.ok(terminal.outageMs>=12000 || terminal.settledMs>=2500);
  assert.equal(terminal.proof.current,false);
  t.diagnostic(JSON.stringify({exportTerminal:{trigger:terminal.trigger,
    outageMs:terminal.outageMs,settledMs:terminal.settledMs,request:terminal.request,draw:terminal.draw}}));
  await sleep(500);assert.equal(await b.js('ownerRemovals'),1);
  await directPointer(b,'retry-terrain');await currentTerrain(b);
  assert.equal(await b.js('ownerMaps.length'),2);
  assert.equal(await b.js(`document.getElementById('play').getAttribute('aria-label')`),'Pause route preview');
  assert.deepEqual(b.exceptions,[]);
});

test('built owner lifecycle: offline during module load fences late success; unsupported WebGL stays usable in 2D',async t=>{
  await t.test('offline mid-load',async t=>{
    const {f,b}=await ownerTerrainFixture(t);
    f.fault.path=[...f.files.keys()].find(p=>/^js\/route-terrain-view\./.test(p));
    f.fault.bytes=f.files.get(f.fault.path);f.fault.delayMs=700;
    await click(b,'fly');
    assert.match(await b.js(`document.getElementById('terrain-status').textContent`),/Loading terrain/);
    await click(b,'offline');await sleep(900);
    assert.equal(await b.js('ownerMaps.length'),0);
    assert.match(await b.js(`document.getElementById('terrain-status').textContent`),/terrain off/);
    await click(b,'play');await sleep(250);assert.ok(await b.js('owner.distance>0'));
    await click(b,'offline');await currentTerrain(b);
    assert.equal(await b.js('ownerMaps.length'),1);assert.deepEqual(b.exceptions,[]);
  });
  await t.test('unsupported WebGL',async t=>{
    const {b}=await ownerTerrainFixture(t,{supported:false});
    await click(b,'fly');await until(()=>b.js(`!document.getElementById('retry-terrain').hidden`));
    assert.equal(await b.js('ownerMaps.length'),0);
    assert.match(await b.js(`document.getElementById('terrain-status').textContent`),/Terrain unavailable/);
    await seek(b,200);await click(b,'play');await sleep(250);
    assert.equal(await b.js(`+document.getElementById('outline-rider').dataset.distance===owner.distance`),true);
    await directPointer(b,'retry-terrain');await until(()=>b.js(`!document.getElementById('retry-terrain').hidden`));
    assert.equal(await b.js('ownerMaps.length'),0);assert.deepEqual(b.exceptions,[]);
  });
});

test('built owner lifecycle: route changes cannot extend cold-entry deadline or resurrect timed-out SDK work',async t=>{
  const {f,b}=await ownerTerrainFixture(t);
  f.fault.path=[...f.files.keys()].find(p=>/^js\/route-terrain-view\./.test(p));
  f.fault.bytes=f.files.get(f.fault.path);f.fault.delayMs=14000;
  await b.js(`window.ownerColdStart=performance.now();document.getElementById('fly').click();`);
  await sleep(3500);
  await select(b,'player-route','rwgps-57873112');await ready(b);
  await sleep(8500);
  await until(()=>b.js(`!document.getElementById('retry-terrain').hidden`));
  assert.ok(await b.js('performance.now()-ownerColdStart<13000'),
    'Route replacement must not give cold entry another 12 seconds');
  assert.match(await b.js(`document.getElementById('terrain-status').textContent`),/initialization timed out/);
  await sleep(2200);
  assert.equal(await b.js('ownerMaps.length'),0,'Late module success does not mount an expired attempt');
  await directPointer(b,'retry-terrain');await currentTerrain(b);
  assert.equal(await b.js('ownerMaps.length'),1);
  assert.equal(await b.js('owner.terrainHandle.presentation.identity.routeId'),'rwgps-57873112');
  assert.deepEqual(b.exceptions,[]);
});

// Public-map-only, bounded diagnostics. Never record credentials/query strings,
// private geometry, or rewrite an SDK result. Keep the final pre-disposal state.
function observeTerrainDeadlines() {
  const start=window.setTimeout,clear=window.clearTimeout,pending=new Map();
  window.terrainDeadlines=[];
  const record=event=>{terrainDeadlines.push({at:performance.now(),...event});
    if(terrainDeadlines.length>128)terrainDeadlines.shift();};
  window.setTimeout=function(fn,ms,...args) {
    if(typeof fn!=='function'||![2500,12000].includes(ms)||
      !new Error().stack.includes('route-terrain-view'))return start.call(this,fn,ms,...args);
    const id=start.call(this,function(...a){pending.delete(id);record({type:'fire',id,ms});return fn.apply(this,a);},ms,...args);
    pending.set(id,ms);record({type:'start',id,ms});return id;
  };
  window.clearTimeout=function(id){
    if(pending.has(id)){record({type:'clear',id,ms:pending.get(id)});pending.delete(id);}
    return clear.call(this,id);
  };
}

function observeTerrainEntry(m,version) {
  window.terrainEntries??=[];
  const record={created:performance.now(),events:[],states:[],queries:[]};
  terrainEntries.push(record);
  const push=(list,value,limit)=>{list.push(value);if(list.length>limit)list.shift();};
  const event=(type,detail={})=>push(record.events,{at:performance.now(),type,...detail},512);
  const snapshot=reason=>{
    try {
      const el=document.getElementById('terrain'),p=m.getFreeCameraOptions().position,ll=p.toLngLat();
      const sources=['rider-dem','satellite'].map(id=>{
        const c=m.style?._otherSourceCaches?.[id],source=m.getSource(id);
        const tiles=Object.values(c?._tiles??{}).map(t=>({
          id:t.tileID.canonical,state:t.state,uses:t.uses,aborted:!!t.aborted,
          dem:!!t.dem,demUid:t.dem?.uid,uid:t.uid,texture:!!t.demTexture,
          needsUpload:t.needsDEMTextureUpload,requested:t.timeAdded,
        }));
        return {id,exists:!!source,loaded:c?._sourceLoaded,paused:c?._paused,tiles};
      });
      push(record.states,{at:performance.now(),reason,
        center:m.getCenter().toArray(),zoom:m.getZoom(),pitch:m.getPitch(),
        moving:m.isMoving(),zooming:m.isZooming(),terrain:m.getTerrain(),
        activeDEM:m.painter?.terrain?.sourceCache?.getSource()?.id,
        // Do not add a diagnostic elevation query: the SDK memoizes lookups.
        // Observe the application's returned queries below, without priming it.
        position:ll,altitude:p.toAltitude(),lastQuery:record.queries.at(-1),
        camera:JSON.parse(el.dataset.camera||'{}'),pose:JSON.parse(el.dataset.pose||'{}'),
        proof:JSON.parse(el.dataset.frame||'{}'),sources,
        status:document.getElementById('terrain-status').textContent},80);
    } catch {event('snapshot-unavailable',{reason});}
  };
  for(const name of ['jumpTo','setTerrain','setMaxZoom']) {
    const fn=m[name];
    m[name]=function(...args) {
      event(name,{argument:args[0]});
      return fn.apply(this,args);
    };
  }
  const query=m.queryTerrainElevation;
  m.queryTerrainElevation=function(point,...args) {
    const height=query.call(this,point,...args);
    if(!window.entryQueryTrace)return height;
    const stack=new Error().stack;
    const stage=stack.includes('riderGeometry')?'geometry':stack.includes('riderOrbit')?'orbit':null;
    if(stage) {
      const xy=m.project(point);
      push(record.queries,{at:performance.now(),stage,point,height,pixel:xy,
        viewport:{width:m.getCanvas().clientWidth,height:m.getCanvas().clientHeight},
        activeDEM:m.painter?.terrain?.sourceCache?.getSource()?.id},256);
    }
    return height;
  };
  for(const name of ['sourcedataloading','sourcedata','idle','error'])m.on(name,e=>{
    event(name,{sourceId:e.sourceId,dataType:e.sourceDataType,loaded:e.isSourceLoaded,
      tile:e.coord?.canonical,error:e.error?{name:e.error.name,status:e.error.status}:undefined});
    if(name==='error'||e.sourceId==='rider-dem')snapshot(name);
  });
  let last=-Infinity;
  m.on('render',()=>{
    if(performance.now()-last<200)return;
    last=performance.now();snapshot('render');
  });
  const remove=m.remove;
  m.remove=function(...args){snapshot('before-remove');event('remove');return remove.apply(this,args);};
}

function publicNetworkTrace() {
  const requests=new Map();
  return {requests,onEvent(e) {
    const p=e.params;
    if(e.method==='Network.requestWillBeSent' && /^https?:/.test(p.request.url)) {
      const u=new URL(p.request.url);
      requests.set(p.requestId,{path:u.origin+u.pathname,start:p.timestamp,wall:p.wallTime,type:p.type});
      if(requests.size>8000)requests.delete(requests.keys().next().value);
    }
    const r=requests.get(p?.requestId);if(!r)return;
    if(e.method==='Network.responseReceived')Object.assign(r,{response:p.timestamp,status:p.response.status,
      cached:p.response.fromDiskCache||p.response.fromServiceWorker});
    if(e.method==='Network.loadingFinished')Object.assign(r,{finished:p.timestamp,bytes:p.encodedDataLength});
    if(e.method==='Network.loadingFailed')Object.assign(r,{failed:p.timestamp,error:p.errorText,canceled:p.canceled});
  }};
}

async function installRiderSampler(b,f) {
  const path=[...f.files.keys()].find(p=>/^js\/route-flyover\.[a-f0-9]+\.mjs$/.test(p));
  assert.ok(path);
  await b.js(`(async()=>{const helpers=await import(${JSON.stringify(f.base+path)});
    window.riderSampler=helpers.riderTerrainElevation;window.riderRaster=helpers.riderRasterEvidence;})()`);
}
async function observeRasterCoverage(b) {
  await b.js(`(()=>{
    const m=observedTerrain;
    let strict;
    window.rasterMismatches??=[];
    m.on('render',()=>{
      const tr=m.painter?.terrain;
      if(!tr?.proxyCoords || performance.now()-(window.lastRaster?.at||0)<200)return;
      if(!strict && m.getSource('satellite'))strict=kotrTerrainTools.rasterCoverage(m);
      const proof=JSON.parse(document.getElementById('terrain').dataset.frame||'{}');
      window.lastRaster={at:performance.now(),strict:strict?.(),visible:proof.raster,proxies:tr.proxyCoords.map(p=>({
        id:p.canonical,wrap:p.wrap,layers:m.getStyle().layers.filter(l=>l.type==='raster'&&l.layout?.visibility!=='none').map(l=>{
          const c=m.style._getSourceCache(l.source);
          return {source:l.source,tiles:(tr.proxyToSource[p.key]?.[c.id]||[]).map(id=>({
            id:id.canonical,wrap:id.wrap,texture:!!c.getTile(id)?.texture}))};
        })}))};
      if(proof.current && performance.now()-proof.at<10 && proof.raster?.ok && lastRaster.strict===false && rasterMismatches.length<20)
        rasterMismatches.push({distance:proof.distanceM,geometrySha256:proof.geometrySha256,...lastRaster});
    });return true;
  })()`);
}
// Historical near-ground qualification only (superseded by kotr27-nvn.8).
// Not registered in the active suite: the removed view's clearance/yaw/sky
// criteria are not criteria for aerial cameras. Current four-view, native-detail,
// controls, delayed-quality and lifecycle coverage follows below.
function historicalNearGroundQualification() {
test('Rider resource qualification: explicit paused full-route seeks, not a playback-duration claim',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){return window.observedTerrain=new T(...args);}});
    }});`});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  await installRiderSampler(b,f);
  await click(b,'fly');await currentTerrain(b);
  const evidence=[];
  try {
    for(const id of ['rwgps-57873019','rwgps-57873112'].filter(id=>!process.env.RIDER_RESOURCE_ROUTE || id===process.env.RIDER_RESOURCE_ROUTE)) {
      if(id==='rwgps-57873112'){await select(b,'player-route',id);await ready(b);await currentTerrain(b);}
      await observeRasterCoverage(b);
      await click(b,'view-rider');await currentTerrain(b);
      for(let i=0;i<=512;i++) {
        await seek(b,Math.round(i*1000/512));
        const proof=await currentTerrain(b);
        const resources=await b.js(`({requests:Number(document.getElementById('terrain').dataset.requests),
          unique:Number(document.getElementById('terrain').dataset.uniqueRequests),
          playing:document.getElementById('play').getAttribute('aria-label')==='Pause route preview'})`);
        evidence.push({id,i,distance:proof.distanceM,clearance:proof.clearance,...resources});
        assert.equal(resources.playing,false);
        assert.equal(proof.mode,'rider');assert.ok(proof.elevation&&proof.road);
      }
      t.diagnostic(JSON.stringify(evidence.at(-1)));
    }
  } finally {
    const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
    if(dir){await mkdir(dir,{recursive:true});await writeFile(join(dir,'resource-traversal.json'),JSON.stringify(evidence,null,2));
      await writeFile(join(dir,'resource-traversal-last.json'),JSON.stringify(await b.js(`({
        frame:JSON.parse(document.getElementById('terrain').dataset.frame||'{}'),
        camera:JSON.parse(document.getElementById('terrain').dataset.camera||'{}'),raster:window.lastRaster,
        mismatches:window.rasterMismatches})`),null,2));}
    await screenshot(b,'resource-traversal-last');
  }
});
test('pinned DEM boundary lifecycle diagnostic',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){return window.observedTerrain=new T(...args);}});
    }});`});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  await installRiderSampler(b,f);
  await click(b,'fly');await currentTerrain(b);await seek(b,214);await currentTerrain(b);
  await click(b,'view-rider');await currentTerrain(b);
  await b.js(`window.boundary=[];
    observedTerrain.on('render',()=>{
      const m=observedTerrain,p=m.getFreeCameraOptions().position,ll=p.toLngLat(),ground=m.queryTerrainElevation(ll);
      if(boundary.length>=1200)return;
      const terrain=m.painter.terrain,cache=terrain.sourceCache,source=cache.getSource();
      const candidates=[...Object.values(cache._tiles).map(tile=>({tile,where:'active'})),
        ...Object.values(cache._cache.data).flat().map(x=>({tile:x.value,where:'cache'}))];
      const tiles=candidates.filter(({tile})=>{
        const c=tile.tileID.canonical,n=2**c.z;
        return Math.floor(p.x*n)===c.x && Math.floor(p.y*n)===c.y;
      }).map(({tile,where})=>{
        const c=tile.tileID.canonical,n=2**c.z,dem=tile.dem;
        const x=(p.x*n-c.x)*dem.dim,y=(p.y*n-c.y)*dem.dim,i=Math.floor(x),j=Math.floor(y);
        const q=[dem.get(i,j),dem.get(i+1,j),dem.get(i,j+1),dem.get(i+1,j+1)];
        const sampled=(q[0]*(1-x+i)+q[1]*(x-i))*(1-y+j)+(q[2]*(1-x+i)+q[3]*(x-i))*(y-j);
        return {where,id:c,uid:tile.uid,demUid:dem.uid,state:tile.state,uses:tile.uses,
          aborted:tile.aborted,expirationTime:tile.expirationTime,dim:dem.dim,x,y,q,sampled,
          texture:!!tile.demTexture,needsUpload:tile.needsDEMTextureUpload,
          bound:Object.values(terrain.terrainTileForTile).includes(tile)};
      });
      boundary.push({at:performance.now(),adapter:riderSampler(m,ll,mapboxgl.version),
        distance:Number(document.getElementById('cockpit').dataset.distance),
        ground,altitude:p.toAltitude(),tiles,source:{id:source.id,url:source.url,maxzoom:source.maxzoom},
        activeSource:m.getTerrain().source,sourceSame:m.getSource(m.getTerrain().source)===source});
    });void 0;`);
  await click(b,'play');await sleep(6000);await click(b,'play');
  const result=await b.js('boundary');
  const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
  if(dir){await mkdir(dir,{recursive:true});await writeFile(join(dir,'dem-boundary.json'),JSON.stringify(result,null,2));}
  t.diagnostic(JSON.stringify(result.filter(p=>p.ground===null)));
  assert.ok(result.some(p=>p.ground===null),'Reproduce the exact public-query miss');
  for(const p of result) {
    assert.ok(p.adapter && Number.isFinite(p.adapter.height));
    const tile=p.tiles.find(t=>t.id.z===14);
    if(tile) assert.ok(Math.abs(tile.sampled-p.adapter.height)<1e-6,'Independent raw-texel sampler parity');
    assert.ok(p.altitude-p.adapter.height>=1.5);
  }
});

test('built Rider entry ordering: delayed real tiles retain interaction and recover strict proof',async t=>{
  for(const [kind,delay,cold] of [['metadata',0],['metadata',600],['tile',600],['satellite',600],
    ['metadata',0,true],['tile',600,true],['history',0],['history',0,true],
    ['metadata',3500],['tile',3500],['metadata',14000],['tile',14000],['satellite',14000]].filter(([kind,delay])=>
      !process.env.RIDER_ENTRY_CASE||process.env.RIDER_ENTRY_CASE===`${kind}:${delay}`)) {
    await t.test(`${kind} +${delay}ms${cold?' uncached':''}`,async t=>{
      const f=await fixture(t);
      let entering=false,outcome,failure,releaseAt;
      const trace=publicNetworkTrace(),holds=[],jobs=new Set(),protocolErrors=[],cancelled=new Set();
      const b=await f.chrome((e,cmd)=>{
        trace.onEvent(e);
        if(e.method==='Network.loadingFailed' && e.params.canceled)cancelled.add(e.params.requestId);
        if(e.method!=='Fetch.requestPaused')return;
        const p=e.params,u=new URL(p.request.url),path=u.origin+u.pathname;
        const selected=entering && (kind==='metadata'?/terrain-dem-v1\.json$/.test(path):
          kind==='tile'?/terrain-dem-v1\/14\//.test(path):/mapbox\.satellite/.test(path));
        const row={path,at:Date.now(),status:p.responseStatusCode,delay:selected?delay:0};
        holds.push(row);
        const job=(async()=>{
          if(selected) {
            releaseAt??=Date.now()+delay;
            await sleep(Math.max(0,releaseAt-Date.now()));
          }
          try {await cmd('Fetch.continueRequest',{requestId:p.requestId});}
          catch(error) {
            // Moving away aborts real SDK requests while their responses are
            // held. Require independent Network cancellation evidence.
            if(error.message==='Invalid InterceptionId.' && cancelled.has(p.networkId))row.cancelled=true;
            else throw error;
          }
          row.released=Date.now();
        })().catch(e=>protocolErrors.push(e.message)).finally(()=>jobs.delete(job));
        jobs.add(job);
      });
      const nativeClick=async id=>{
        const p=await b.js(`(()=>{const e=document.getElementById('${id}'),r=e.getBoundingClientRect();
          return {x:r.x+r.width/2,y:r.y+r.height/2,enabled:!e.disabled,
            hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===e};})()`);
        assert.ok(p.enabled&&p.hit,`${id} is an enabled actual hit target`);
        await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',clickCount:1});
        await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y,button:'left',clickCount:1});
      };
      await b.cmd('Page.enable');
      await b.cmd('Network.enable');
      if(cold)await b.cmd('Network.setCacheDisabled',{cacheDisabled:true});
      await b.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
      await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
        (${observeTerrainDeadlines.toString()})();
        window.observeTerrainEntry=${observeTerrainEntry.toString()};
        Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
          Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
          gl.Map=new Proxy(gl.Map,{construct(T,args){
            const m=window.observedTerrain=new T(...args);observeTerrainEntry(m,gl.version);return m;
          }});
        }});`});
      try {
        await b.cmd('Page.navigate',{url:f.base});await ready(b);
        await nativeClick('fly');await currentTerrain(b);
        if(kind==='history') {
          await seek(b,190);await currentTerrain(b);
          await click(b,'view-rider');await currentTerrain(b);
          for(const target of [222,800,190,310,350]) {
            await seek(b,target);await currentTerrain(b);
          }
          await click(b,'view-aerial');await currentTerrain(b);
        }
        await select(b,'player-route','rwgps-57873112');await ready(b);await currentTerrain(b);
        await seek(b,210);await currentTerrain(b);
        // Intercept only the explicit entry's selected real resources, never
        // disposed-map requests during the preceding Grappa scene history.
        if(delay)await b.cmd('Fetch.enable',{patterns:[{urlPattern:kind==='metadata'?
          '*mapbox.mapbox-terrain-dem-v1.json*':kind==='tile'?
          '*mapbox.mapbox-terrain-dem-v1/14/*':'*mapbox.satellite/*',
          requestStage:'Response'}]});
        const deadlineStart=await b.js('terrainDeadlines.length');
        entering=true;await b.js(`entryQueryTrace=true;
          window.entryPresentation=[];
          window.entrySummary={start:performance.now(),samples:0,hidden:0,disabled:0,falseCurrent:0};
          window.entryPresentationObserver=new MutationObserver(()=>{
            const el=document.getElementById('terrain'),p=JSON.parse(el.dataset.frame||'{}');
            const sample={at:performance.now(),
              online:document.getElementById('player').classList.contains('online'),
              visibility:getComputedStyle(el).visibility,ok:p.ok,current:p.current,
              controls:['view-rider','view-aerial','zoom-nearer','zoom-farther'].every(id=>!document.getElementById(id).disabled)};
            entryPresentation.push(sample);
            entrySummary.samples++;entrySummary.end=sample.at;
            if(!sample.online||sample.visibility!=='visible')entrySummary.hidden++;
            if(!sample.controls)entrySummary.disabled++;
            if(!p.ok&&p.current)entrySummary.falseCurrent++;
            if(entryPresentation.length>256)entryPresentation.shift();
          });
          entryPresentationObserver.observe(document.getElementById('player'),
            {attributes:true,attributeFilter:['class']});
          entryPresentationObserver.observe(document.getElementById('terrain'),
            {attributes:true,attributeFilter:['style','data-frame']});`);
        await nativeClick('view-rider');
        if(delay>12000) {
          await nativeClick('play');
          await nativeClick('zoom-nearer');
          await sleep(13200);
          const state=await b.js(`({
            online:document.getElementById('player').classList.contains('online'),
            playing:document.getElementById('play').getAttribute('aria-label'),
            view:document.getElementById('view-rider').getAttribute('aria-pressed'),
            camera:JSON.parse(document.getElementById('terrain').dataset.camera),
            proof:JSON.parse(document.getElementById('terrain').dataset.frame),
            status:document.getElementById('terrain-status').textContent})`);
          assert.equal(state.online,true);
          assert.match(state.playing,/Pause/);
          assert.equal(state.view,'true');
          assert.equal(state.camera.desiredZoom,13.1);
          if(kind!=='satellite') {
            assert.equal(state.proof.current,false);
            assert.equal(state.camera.quality,'elevated');
            assert.match(state.status,/unverified/);
          }
          await nativeClick('zoom-farther');
          await nativeClick('play');
          await Promise.all([...jobs]);
        }
        const proof=await currentTerrain(b);
        outcome=proof;
        assert.equal(proof.mode,'rider');assert.equal(proof.located,true);
        assert.ok(proof.elevation&&proof.road&&proof.imagery);
        await b.js('entryPresentationObserver.disconnect()');
        const presentation=await b.js('entryPresentation');
        const summary=await b.js('entrySummary');
        assert.ok(summary.samples>0);
        assert.equal(summary.hidden+summary.disabled+summary.falseCurrent,0,JSON.stringify(summary));
        if(delay>12000)assert.ok(summary.end-summary.start>=13000,JSON.stringify(summary));
        assert.ok(presentation.length);
        assert.ok(presentation.every(p=>p.online&&p.visibility==='visible'&&p.controls),
          'Initialized map and controls stay present, independent of proof');
        assert.ok(presentation.every(p=>p.ok || !p.current),'Unverified proof is never current');
        const deadlines=(await b.js('terrainDeadlines')).slice(deadlineStart);
        assert.equal(deadlines.length,0,'Tile quality has no terminal deadline');
        if(delay)assert.ok(holds.some(r=>r.delay===delay),'The intended real response was actually held');
        t.diagnostic(JSON.stringify({kind,delay,summary,recovered:proof.ok&&proof.current}));
        assert.deepEqual(b.exceptions,[]);
      } catch(error) {
        failure=error.message;throw error;
      } finally {
        await Promise.all([...jobs]);
        const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
        if(dir) {
          await mkdir(dir,{recursive:true});
          await writeFile(join(dir,`entry-order-${kind}-${delay}${cold?'-uncached':''}.json`),JSON.stringify({
            network:[...trace.requests.values()],holds,outcome,failure,protocolErrors,
            deadlines:await b.js('terrainDeadlines'),
            presentation:await b.js('window.entryPresentation'),
            entries:await b.js('terrainEntries'),timeOrigin:await b.js('performance.timeOrigin')},null,2));
        }
        if(!failure)assert.deepEqual(protocolErrors,[]);
      }
    });
  }
});

test('built Asolo Rider DEM handoff: current sampled geometry never freezes behind the moving rider',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.demMisses=[];window.cameraFrames=[];
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){
        const m=window.observedTerrain=new T(...args),query=m.queryTerrainElevation;
        let probing=false;
        m.queryTerrainElevation=function(p,...rest){
          const value=query.call(this,p,...rest);
          if(value===null && !probing && window.riderSampler && demMisses.length<1000) {
            probing=true;
            try {demMisses.push({at:performance.now(),point:p,fallback:riderSampler(m,p,gl.version)});}
            finally {probing=false;}
          }
          return value;
        };
        m.on('render',()=>{
          if(!window.sampling)return;
          const el=document.getElementById('terrain'),pos=m.getFreeCameraOptions().position;
          cameraFrames.push({at:performance.now(),bearing:m.getBearing(),
            position:pos.toLngLat(),camera:JSON.parse(el.dataset.camera||'{}'),
            distance:Number(document.getElementById('cockpit').dataset.distance),
            hidden:getComputedStyle(el).visibility!=='visible'});
        });return m;
      }});
    }});`});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  await installRiderSampler(b,f);
  await click(b,'fly');await currentTerrain(b);
  await select(b,'player-route','rwgps-57873112');await ready(b);await currentTerrain(b);
  assert.equal(await b.js(`document.getElementById('player-route').value`),'rwgps-57873112');
  // Approach through the preceding DEM tiles: a direct seek past them does
  // not exercise the active→cached tile handoff observed during playback.
  await seek(b,210);await currentTerrain(b);
  await click(b,'view-rider');await currentTerrain(b);
  await b.js('sampling=true;demMisses=[]');
  await click(b,'play');await sleep(35000);await currentTerrain(b);
  await b.js('sampling=false');
  const evidence=await b.js('({frames:cameraFrames,misses:demMisses})');
  const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
  if(dir){await mkdir(dir,{recursive:true});await writeFile(join(dir,'asolo-dem-handoff.json'),JSON.stringify(evidence,null,2));}
  t.diagnostic(JSON.stringify({frames:evidence.frames.length,misses:evidence.misses.length,
    fallbacks:evidence.misses.filter(x=>x.fallback).length,distance:evidence.frames.at(-1)?.distance}));
  assert.ok(evidence.frames.length>200);
  assert.ok(evidence.frames[0].distance<14600 && evidence.frames.at(-1).distance>14700);
  for(const frame of evidence.frames) {
    assert.equal(frame.hidden,false);
    assert.equal(frame.camera.view,'rider',JSON.stringify(frame));
    assert.equal(frame.camera.riderDistanceM,frame.distance);
    assert.ok(Math.abs((frame.camera.bearing-frame.bearing+540)%360-180)<.001,JSON.stringify(frame));
  }
  assert.deepEqual(b.exceptions,[]);
});

for(const playbackRate of [1,16]) for(const [width,height] of [[1440,900],[375,812]])
test(`built forward rider ${playbackRate}x ${width}: current DEM, actual camera and nearby rendered road on Grappa and Asolo`,async t=>{
  const f=await fixture(t,{cameraBaseline:process.env.RIDE_CAMERA_BASELINE});
  {
    const {requests,onEvent}=publicNetworkTrace(),b=await f.chrome(onEvent);
    await b.cmd('Page.enable');await b.cmd('Network.enable');
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    if(width===375)await b.cmd('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
    await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
      (${observeTerrainDeadlines.toString()})();
      window.observeTerrainEntry=${observeTerrainEntry.toString()};
      Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
        Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
        gl.Map=new Proxy(gl.Map,{construct(T,args){
          const m=window.observedTerrain=new T(...args);
          observeTerrainEntry(m,gl.version);
          const actual=()=>{
            const p=m.getFreeCameraOptions().position,ll=p.toLngLat(),ground=m.queryTerrainElevation(ll);
            return {scale:m.transform.worldSize,zoom:m.getZoom(),altitude:p.toAltitude(),ground,
              clearance:Number.isFinite(ground)?p.toAltitude()-ground:null,
              distance:Number(document.getElementById('terrain').dataset.distance)};
          };
          // Read before the captured listener and at its input mutation's
          // microtask checkpoint, after synchronous camera handling. A queued
          // microtask in this earlier listener would run BEFORE that handler.
          // Same rider position: later zoom includes terrain-orbit movement.
          let pendingWheel=false;
          const inputObserver=new MutationObserver(()=>{
            if(pendingWheel) {
              window.riderWheelEvidence.after=actual();pendingWheel=false;
            }
          });
          inputObserver.observe(document.getElementById('terrain'),{attributes:true,attributeFilter:['data-input']});
          m.on('remove',()=>inputObserver.disconnect());
          m.getCanvasContainer().addEventListener('wheel',e=>{
            window.riderWheelEvidence={trusted:e.isTrusted,before:actual()};pendingWheel=true;
          },{capture:true});
          return m;
        }});
      }});`});
    await b.cmd('Page.navigate',{url:f.base});await ready(b);
    await installRiderSampler(b,f);
    await select(b,'playback-rate',String(playbackRate));
    const pointer=async id=>{
      const p=await b.js(`(()=>{
        const el=document.getElementById('${id}'),r=el.getBoundingClientRect();
        return {x:r.x+r.width/2,y:r.y+r.height/2,hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
          width:r.width,height:r.height,disabled:el.disabled};
      })()`);
      assert.ok(p.hit && !p.disabled && p.width>=44 && p.height>=44,JSON.stringify({id,...p}));
      await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',clickCount:1});
      await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y,button:'left',clickCount:1});
    };
    const state=()=>b.js(`({playing:document.getElementById('play').getAttribute('aria-label')==='Pause route preview',
      ...document.getElementById('cockpit').dataset,rate:document.getElementById('playback-rate').value,
      zoom:observedTerrain.getZoom(),scale:observedTerrain.transform.worldSize,pitch:observedTerrain.getPitch(),
      proof:JSON.parse(document.getElementById('terrain').dataset.frame||'{}'),
      camera:JSON.parse(document.getElementById('terrain').dataset.camera||'{}')})`);
    try {
    await pointer('fly');await currentTerrain(b);
    for (const [route,target,label] of [
      ['rwgps-57873019',190,'grappa-lower'],['rwgps-57873019',310,'grappa-upper'],
      ['rwgps-57873112',210,'asolo'],
    ].filter(row=>!process.env.RIDER_REGION || row[2]===process.env.RIDER_REGION)) {
      if(label==='asolo') {await select(b,'player-route',route);await ready(b);await currentTerrain(b);}
      await seek(b,process.env.RIDER_SEEK?Number(process.env.RIDER_SEEK):target);await currentTerrain(b);
      const paused=await state();
      await b.js('entryQueryTrace=true');
      await pointer('view-rider');
      try {await currentTerrain(b);} catch(e) {
        await screenshot(b,`rider-${playbackRate}x-${width}-${label}-failed`);
        t.diagnostic(JSON.stringify(await state()));throw e;
      }
      await b.js('entryQueryTrace=false');
      if(process.env.RIDE_EXPLORER_EVIDENCE_DIR) {
        await mkdir(process.env.RIDE_EXPLORER_EVIDENCE_DIR,{recursive:true});
        await writeFile(join(process.env.RIDE_EXPLORER_EVIDENCE_DIR,
          `entry-${playbackRate}x-${width}-${label}.json`),JSON.stringify({
            network:[...requests.values()],entry:await b.js('terrainEntries.at(-1)'),
            deadlines:await b.js('terrainDeadlines'),
            timeOrigin:await b.js('performance.timeOrigin')},null,2));
      }
      assert.equal((await state()).distance,paused.distance);
      assert.equal((await state()).playing,false);
      assert.equal((await state()).proof.mode,'rider','Old aerial implementation must fail');
      t.diagnostic(JSON.stringify({width,label,detail:await b.js(`(()=>{
        const m=observedTerrain,s=m.style._otherSourceCaches['satellite'];
        const p=m.getFreeCameraOptions().position;
        const loaded=Object.values(s._tiles).filter(t=>t.state==='loaded').map(t=>t.tileID.canonical);
        const near=loaded.filter(c=>Math.floor(p.x*2**c.z)===c.x&&Math.floor(p.y*2**c.z)===c.y);
        return {sourceMax:m.getSource('satellite').maxzoom,loaded:loaded.length,near,
          proxyMax:Math.max(...m.painter.terrain.proxyCoords.map(c=>c.canonical.z))};
      })()`)}));
      await screenshot(b,`rider-${playbackRate}x-${width}-${label}-paused`);
      await b.js(`(()=>{
        const el=document.getElementById('terrain'),map=observedTerrain;
        window.riderEvidence={frames:[],proofs:[],hidden:0};
        const render=()=>{
          const pos=map.getFreeCameraOptions().position,ll=pos.toLngLat(),publicGround=map.queryTerrainElevation(ll);
          const terrain=riderSampler(map,ll,mapboxgl.version),ground=terrain?.height ?? null;
          const c=JSON.parse(el.dataset.camera||'{}');
          riderEvidence.frames.push({at:performance.now(),pose:JSON.parse(el.dataset.pose||'{}'),
            camera:{bearing:c.bearing,target:c.target,yawRate:c.yawRate,pitch:c.pitch,position:c.position,
              altitude:c.altitude,ground:c.ground,orbit:c.orbit},altitude:pos.toAltitude(),ground,publicGround,terrain,
            clearance:Number.isFinite(ground)?pos.toAltitude()-ground:null,pitch:map.getPitch(),bearing:map.getBearing(),
            distance:Number(document.getElementById('cockpit').dataset.distance)});
          if(getComputedStyle(el).visibility!=='visible')riderEvidence.hidden++;
        };map.on('render',render);
        const observer=new MutationObserver(()=>{
          const p=JSON.parse(el.dataset.frame||'{}');if(p.current)riderEvidence.proofs.push(p);
        });observer.observe(el,{attributes:true,attributeFilter:['data-frame']});
        riderEvidence.dispose=()=>{map.off('render',render);observer.disconnect();};
      })()`);
      await pointer('play');
      await sleep(1500);
      const approach=await state();
      await screenshot(b,`rider-${playbackRate}x-${width}-${label}-approach`);
      assert.equal(approach.proof.road,true,JSON.stringify({message:'Forward approach must not be a blank hillside',
        distance:approach.distance,bearing:approach.camera.bearing,target:approach.camera.target}));
      t.diagnostic(JSON.stringify({width,label,refinedImagery:await b.js(`(()=>{
        const m=observedTerrain,p=m.getFreeCameraOptions().position,s=m.style._otherSourceCaches['satellite'];
        return Object.values(s._tiles).filter(t=>t.state==='loaded').map(t=>t.tileID.canonical)
          .filter(c=>Math.floor(p.x*2**c.z)===c.x&&Math.floor(p.y*2**c.z)===c.y);
      })()`)}));
      await sleep(process.env.RIDER_SEEK?4500:playbackRate===1?24500:58500);await currentTerrain(b);
      const moving=await state();
      assert.equal(moving.playing,true);
      assert.ok(Number(moving.distance)>Number(paused.distance));
      await pointer('zoom-nearer');await currentTerrain(b);
      const close=await state();assert.equal(close.playing,true);
      assert.ok(close.camera.clearance<moving.camera.clearance);
      await sleep(3000);await currentTerrain(b);
      await screenshot(b,`rider-${playbackRate}x-${width}-${label}-moving`);
      await pointer('zoom-farther');await currentTerrain(b);
      assert.equal((await state()).playing,true);
      // Bounded observation transfer: serializing tens of thousands of nested
      // samples in one CDP request itself blocks RAF and trips the honest
      // no-catch-up clock. Never change the clock to accommodate the observer.
      const counts=await b.js(`riderEvidence.dispose();({frames:riderEvidence.frames.length,
        proofs:riderEvidence.proofs.length,hidden:riderEvidence.hidden})`);
      const evidence={frames:[],proofs:[],hidden:counts.hidden};
      for(const key of ['frames','proofs'])for(let i=0;i<counts[key];i+=key==='frames'?400:20)
        evidence[key].push(...await b.js(`riderEvidence.${key}.slice(${i},${i+(key==='frames'?400:20)})`));
      const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
      if(dir)await writeFile(join(dir,`rider-${playbackRate}x-${width}-${label}.json`),JSON.stringify(evidence,null,2));
      assert.equal(evidence.hidden,0);
      assert.ok(evidence.frames.length>60);
      assert.ok(evidence.proofs.filter(p=>p.ok && p.mode==='rider').length>10);
      assert.deepEqual(evidence.frames.filter(p=>!(p.clearance>=1.5 && p.clearance<=10 && p.pitch>=45 && p.pitch<=85.001)),[]);
      const angle=(a,b)=>((b-a+540)%360+360)%360-180,rates=[];
      for(let i=1;i<evidence.frames.length;i++) {
        const p=evidence.frames[i-1],q=evidence.frames[i],dt=(q.pose.at-p.pose.at)/1000;
        assert.ok(Math.abs(angle(q.camera.bearing,q.bearing))<.001,'Actual heading matches bounded camera, not only SDK arguments');
        if(dt>0 && dt<=.25 && q.distance>=p.distance && q.distance-p.distance<30) {
          const rate=Math.abs(angle(p.bearing,q.bearing))/dt;rates.push(rate);
          const scale=playbackRate===1?1:4;
          assert.ok(rate<=360*scale+.01,JSON.stringify({p,q,rate}));
          assert.ok(Math.abs(q.camera.yawRate-p.camera.yawRate)<=3600*scale**2*dt+.01,'Actual consecutive pose acceleration is bounded');
        }
      }
      rates.sort((a,b)=>a-b);
      t.diagnostic(JSON.stringify({width,label,actualYaw:{maximum:rates.at(-1),p99:rates[Math.floor(rates.length*.99)]}}));
      if(label==='grappa-lower') {
        const x=width*.8,y=height*.45,before=await state();
        assert.equal(await b.js(`document.elementFromPoint(${x},${y}).tagName`),'CANVAS');
        const inputBefore=await b.js(`document.getElementById('terrain').dataset.input`);
        await b.cmd('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX:0,deltaY:-70});
        try {await until(()=>b.js(`document.getElementById('terrain').dataset.input!==${JSON.stringify(inputBefore)}`));}
        catch(e) {
          if(dir)await writeFile(join(dir,`rider-${playbackRate}x-${width}-${label}-wheel-failed.json`),JSON.stringify({before,state:await state()},null,2));
          await screenshot(b,`rider-${playbackRate}x-${width}-${label}-wheel-failed`);throw e;
        }
        await until(()=>b.js(`!observedTerrain.isZooming()`));await currentTerrain(b);
        const wheel=await state();
        assert.equal(wheel.playing,true);assert.equal(wheel.rate,before.rate);
        assert.equal(wheel.proof.geometrySha256,before.proof.geometrySha256);
        assert.ok(wheel.camera.desiredZoom>before.camera.desiredZoom,JSON.stringify({before:before.camera.desiredZoom,after:wheel.camera.desiredZoom}));
        assert.ok(wheel.proof.clearance<before.proof.clearance*.97,'Actual measured camera gets closer');
        const nativeWheel=await b.js('window.riderWheelEvidence');
        assert.equal(nativeWheel.trusted,true);
        assert.equal(nativeWheel.after.distance,nativeWheel.before.distance);
        assert.ok(nativeWheel.after.scale>nativeWheel.before.scale*1.02,JSON.stringify(nativeWheel));
        t.diagnostic(JSON.stringify({width,nativeWheel:{before:{scale:before.scale,clearance:before.proof.clearance,desired:before.camera.desiredZoom},
          after:{scale:wheel.scale,clearance:wheel.proof.clearance,desired:wheel.camera.desiredZoom}}}));
        await sleep(1000);await currentTerrain(b);
        assert.ok(Math.abs((await state()).camera.desiredZoom-wheel.camera.desiredZoom)<.001);
        await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
        await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
        const keyBefore=await state();
        await b.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'-',code:'Minus',windowsVirtualKeyCode:189});
        await b.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'-',code:'Minus',windowsVirtualKeyCode:189});
        await sleep(500);await currentTerrain(b);
        const keyboard=await state();
        assert.equal(keyboard.playing,true);
        assert.equal(keyboard.proof.geometrySha256,wheel.proof.geometrySha256);
        assert.ok(keyboard.camera.desiredZoom<wheel.camera.desiredZoom);
        assert.ok(keyboard.proof.clearance>keyBefore.proof.clearance*1.03,'Keyboard changes actual measured camera distance');
        await b.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'+',code:'Equal',modifiers:2});
        await b.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'+',code:'Equal',modifiers:2});
        await b.js(`document.getElementById('playback-rate').focus()`);
        await b.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'-',code:'Minus'});
        await b.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'-',code:'Minus'});
        await currentTerrain(b);
        assert.equal((await state()).camera.desiredZoom,keyboard.camera.desiredZoom,'Modified shortcuts and form focus do not zoom the camera');
        assert.equal((await state()).rate,keyboard.rate);
        let pinch;
        if(width===375) {
          const before=await state(),points=gap=>[{x:width/2-gap,y,id:1},{x:width/2+gap,y,id:2}];
          await b.cmd('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points(25)});
          for(let gap=27;gap<=35;gap+=2) {
            await b.cmd('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:points(gap)});await sleep(35);
          }
          await b.cmd('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
          await until(()=>b.js(`!observedTerrain.isZooming()`));await currentTerrain(b);
          const after=await state();pinch={before,after};
          assert.equal(after.playing,true);
          assert.equal(after.proof.geometrySha256,before.proof.geometrySha256);
          assert.ok(after.camera.desiredZoom>before.camera.desiredZoom);
          assert.ok(after.proof.clearance<before.proof.clearance*.97,'Pinch changes actual measured camera distance');
          await sleep(700);await currentTerrain(b);
          assert.equal((await state()).camera.desiredZoom,after.camera.desiredZoom);
          // Cancellation must restore ordinary single-pointer pan, not leave
          // the public drag handler disabled or two competing zoom owners.
          await b.cmd('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points(25)});
          await b.cmd('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
          assert.equal(await b.js('observedTerrain.dragPan.isEnabled()'),true);
        }
        if(dir)await writeFile(join(dir,`rider-${playbackRate}x-${width}-native-controls.json`),
          JSON.stringify({wheel:{before,after:wheel,native:nativeWheel},keyboard:{before:keyBefore,after:keyboard},pinch},null,2));
        await pointer('play');const stopped=await state();
        // A 16x switchback pause can leave bounded yaw/support damping in
        // flight. Compare distance controls at the SAME settled scene, not a
        // stale pre-pause proof while the safety lift is still coming down.
        await until(()=>b.js(`(()=>{
          const c=JSON.parse(document.getElementById('terrain').dataset.camera||'{}');
          return c.view==='rider' && Math.abs(c.yawRate)<=.1 &&
            Math.abs(((c.target-c.bearing+540)%360+360)%360-180)<=.1 &&
            Math.abs(c.pitch-c.targetPitch)<=.1 && Math.abs(c.support-c.neededSupport)<=.01;
        })()`));
        await currentTerrain(b);const paused=await state();
        assert.equal(paused.distance,stopped.distance);assert.equal(paused.seconds,stopped.seconds);
        await pointer('zoom-farther');await currentTerrain(b);
        const pausedFar=await state();
        assert.equal(pausedFar.playing,false);assert.equal(pausedFar.distance,paused.distance);
        assert.equal(pausedFar.seconds,paused.seconds);
        assert.ok(pausedFar.proof.clearance>paused.proof.clearance,
          JSON.stringify({before:paused.proof.clearance,after:pausedFar.proof.clearance}));
        await pointer('zoom-nearer');await currentTerrain(b);
        assert.ok(Math.abs((await state()).camera.desiredZoom-paused.camera.desiredZoom)<.001);
        await pointer('play');await currentTerrain(b);
        // Native pan transfers to aerial inspection, pauses, and keeps the
        // requested Rider preference for Return. Manual depth is not weakened.
        await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
        for(let i=1;i<=8;i++) {
          await b.cmd('Input.dispatchMouseEvent',{type:'mouseMoved',x:x-i*6,y,button:'left',buttons:1});await sleep(30);
        }
        await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:x-48,y,button:'left',clickCount:1});
        await until(async()=>!(await state()).playing);
        assert.equal((await currentTerrain(b)).mode,'manual');
        assert.equal(await b.js(`document.getElementById('view-rider').getAttribute('aria-pressed')`),'false');
        assert.match(await b.js(`document.getElementById('zoom-help').textContent`),/Manual exploration/);
        await pointer('return-rider');assert.equal((await currentTerrain(b)).mode,'rider');
        assert.equal(await b.js(`document.getElementById('view-rider').getAttribute('aria-pressed')`),'true');
        assert.equal((await state()).playing,false);
        assert.ok(Math.abs((await state()).camera.desiredZoom-paused.camera.desiredZoom)<.001);
        await pointer('play');await currentTerrain(b);
        await screenshot(b,`rider-${playbackRate}x-${width}-${label}-native-return`);
        await pointer('play');
        const preference=(await state()).camera.desiredZoom;
        const seeks=[];
        for(const target of [800,190]) {
          await seek(b,target);const proof=await currentTerrain(b),s=await state();
          assert.equal(s.playing,false);
          assert.equal(s.camera.desiredZoom,preference);
          assert.equal(s.camera.riderDistanceM,Number(s.distance));
          assert.equal(proof.distanceM,Number(s.distance));
          seeks.push({target,distance:proof.distanceM,cameraDistance:s.camera.riderDistanceM,
            desiredZoom:s.camera.desiredZoom,clearance:proof.clearance,position:proof.position});
          await screenshot(b,`rider-${playbackRate}x-${width}-seek-${target}`);
        }
        if(dir)await writeFile(join(dir,`rider-${playbackRate}x-${width}-seeks.json`),JSON.stringify(seeks,null,2));
        await pointer('play');await currentTerrain(b);
        const running=await state();
        await pointer('view-aerial');await currentTerrain(b);
        assert.equal((await state()).playing,true);
        await pointer('view-rider');await currentTerrain(b);
        const reentered=await state();
        assert.equal(reentered.playing,true);assert.equal(reentered.rate,running.rate);
        assert.equal(reentered.origin,running.origin);assert.equal(reentered.history,running.history);
        assert.equal(reentered.proof.geometrySha256,running.proof.geometrySha256);
        assert.equal(reentered.camera.desiredZoom,preference);
        assert.ok(Number(reentered.distance)>=Number(running.distance));
      }
      await pointer('view-aerial');await currentTerrain(b);
      const aerial=await state();
      assert.equal(aerial.playing,true);assert.equal(aerial.pitch,45);
      assert.equal(aerial.rate,moving.rate);assert.equal(aerial.proof.mode,'follow');
      await pointer('play');
      t.diagnostic(JSON.stringify({width,label,frames:evidence.frames.length,
        valid:evidence.proofs.filter(p=>p.ok).length,clearance:[Math.min(...evidence.frames.map(p=>p.clearance)),
          Math.max(...evidence.frames.map(p=>p.clearance))],distance:[evidence.frames[0].distance,evidence.frames.at(-1).distance],
        requests:await b.js(`Number(document.getElementById('terrain').dataset.requests)`),
        uniqueRequests:await b.js(`Number(document.getElementById('terrain').dataset.uniqueRequests)`)}));
    }
    assert.deepEqual(b.exceptions,[]);
    } catch(error) {
      await screenshot(b,`rider-${playbackRate}x-${width}-failure`);
      const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
      if(dir)await writeFile(join(dir,`rider-${playbackRate}x-${width}-failure.json`),
        JSON.stringify({state:await state(),recent:await b.js(`window.riderEvidence && ({
          frames:riderEvidence.frames.slice(-200),proofs:riderEvidence.proofs.slice(-20),hidden:riderEvidence.hidden})`)},null,2));
      if(dir)await writeFile(join(dir,`entry-${playbackRate}x-${width}-failure.json`),
        JSON.stringify({network:[...requests.values()],entries:await b.js('terrainEntries'),
          deadlines:await b.js('terrainDeadlines'),
          timeOrigin:await b.js('performance.timeOrigin')},null,2));
      t.diagnostic(JSON.stringify({failure:await state(),
        status:await b.js(`document.getElementById('terrain-status').textContent`)}));
      throw error;
    }
  }
});

}

test('built four-view delayed imagery remains interactive beyond the old quality deadline and recovers',async t=>{
  const f=await fixture(t),jobs=new Set(),errors=[],cancelled=new Set(),holds=[];
  let releaseAt;
  const b=await f.chrome((event,cmd)=>{
    if(event.method==='Network.loadingFailed'&&event.params.canceled)cancelled.add(event.params.requestId);
    if(event.method!=='Fetch.requestPaused')return;
    const p=event.params;
    releaseAt??=Date.now()+14000;
    const row={path:new URL(p.request.url).pathname,at:Date.now()};
    holds.push(row);
    const job=(async()=>{
      await sleep(Math.max(0,releaseAt-Date.now()));
      try {await cmd('Fetch.continueRequest',{requestId:p.requestId});row.released=Date.now();}
      catch(e) {
        if(e.message==='Invalid InterceptionId.'&&cancelled.has(p.networkId))row.cancelled=true;
        else errors.push(e.message);
      }
    })().finally(()=>jobs.delete(job));
    jobs.add(job);
  });
  await b.cmd('Page.enable');await b.cmd('Network.enable');
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`(${observeTerrainDeadlines.toString()})();`});
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  await b.cmd('Fetch.enable',{patterns:[{urlPattern:'*mapbox.satellite/*',requestStage:'Response'}]});
  const pointer=async id=>{
    const p=await b.js(`(()=>{const e=document.getElementById('${id}'),r=e.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2,enabled:!e.disabled,
        hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};})()`);
    assert.ok(p.enabled&&p.hit,id);
    await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',clickCount:1});
    await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y,button:'left',clickCount:1});
  };
  try {
    await pointer('fly');
    await until(()=>b.js(`document.getElementById('player').classList.contains('online')`));
    await until(()=>holds.length);
    await pointer('play');
    const start=await b.js(`Number(document.getElementById('cockpit').dataset.distance)`);
    for(const view of ['chase','side','cinematic','aerial'])await pointer('view-'+view);
    await pointer('zoom-nearer');
    await sleep(Math.max(0,releaseAt-Date.now()-700));
    const state=await b.js(`({
      online:document.getElementById('player').classList.contains('online'),
      distance:Number(document.getElementById('cockpit').dataset.distance),
      playing:document.getElementById('play').getAttribute('aria-label'),
      status:document.getElementById('terrain-status').textContent,
      proof:JSON.parse(document.getElementById('terrain').dataset.frame||'{}'),
      camera:JSON.parse(document.getElementById('terrain').dataset.camera||'{}')
    })`);
    assert.equal(state.online,true);assert.match(state.playing,/Pause/);
    assert.ok(state.distance>start);assert.equal(state.camera.view,'aerial');
    assert.equal(state.camera.desiredZoom,13.1);
    assert.equal(state.proof.current,false);assert.match(state.status,/unverified/i);
    await screenshot(b,'four-view-delayed-imagery-unverified');
    await pointer('play');
    await Promise.all([...jobs]);
    const proof=await currentTerrain(b);
    assert.ok(proof.current&&proof.ok&&proof.imagery&&proof.road&&proof.framed);
    await screenshot(b,'four-view-delayed-imagery-recovered');
    assert.deepEqual(await b.js(`terrainDeadlines.filter(d=>d.type==='fire')`),[]);
    const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
    if(dir)await writeFile(join(dir,'four-view-delayed-imagery.json'),JSON.stringify({holds,state,proof},null,2));
    assert.deepEqual(errors,[]);assert.deepEqual(b.exceptions,[]);
  } finally {
    await Promise.all([...jobs]);
    await b.cmd('Fetch.disable');
  }
});

test('built D1 Long high-DPI uses native pixels through resize, retaining CSS input and markers',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:2,mobile:false});
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.nativeRatioDescriptor=Object.getOwnPropertyDescriptor(window,'devicePixelRatio');
    window.pixelFrames=[];window.pixelInputs=[];
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){
        const m=window.observedTerrain=new T(...args);
        m.getCanvas().addEventListener('wheel',e=>pixelInputs.push({trusted:e.isTrusted,x:e.clientX,y:e.clientY,dy:e.deltaY}));
        m.on('zoom',e=>pixelInputs.push({zoom:m.getZoom(),event:e.originalEvent?.type}));
        m.on('zoomstart',e=>pixelInputs.push({start:true,event:e.originalEvent?.type}));
        m.on('render',()=>{
          const c=m.getCanvas(),g=m.painter.context.gl,d=m.painter.terrain?._depthFBO;
          pixelFrames.push({canvas:c.width*c.height,buffer:g.drawingBufferWidth*g.drawingBufferHeight,
            depth:d?d.width*d.height:0,ratio:devicePixelRatio});
        });
        return m;
      }});
    }});`});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  const pointer=async id=>{
    const p=await b.js(`(()=>{const e=document.getElementById('${id}'),r=e.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2,hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};})()`);
    assert.ok(p.hit,id);
    for(const type of ['mousePressed','mouseReleased'])
      await b.cmd('Input.dispatchMouseEvent',{type,x:p.x,y:p.y,button:'left',clickCount:1});
  };
  await pointer('fly');await currentTerrain(b);
  await select(b,'player-route','rwgps-57874024');await ready(b);await currentTerrain(b);
  assert.equal(await b.js(`document.getElementById('player-route').value`),'rwgps-57874024');
  const observations=[];
  for(const [width,height,dpr] of [[1920,1080,2],[2560,1440,2],[1440,900,2],[1440,900,1]]) {
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:dpr,mobile:false});
    // CDP DPI-only emulation need not emit a native window resize; invoke the
    // browser's normal resize notification, not any SDK/private buffer method.
    await b.js(`window.dispatchEvent(new Event('resize'))`);
    await currentTerrain(b);
    const before=await b.js('observedTerrain.getZoom()');
    const x=width*.6,y=height*.4;
    assert.equal(await b.js(`document.elementFromPoint(${x},${y})?.tagName`),'CANVAS');
    const direction=before>=14?-1:1;
    for(let i=0;i<5;i++){
      await b.cmd('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaY:-90*dpr*direction,deltaX:0});
      await sleep(60);
    }
    try {await until(async()=>((await b.js('observedTerrain.getZoom()'))-before)*direction>.05);}
    catch(error) {
      t.diagnostic(JSON.stringify({width,height,dpr,before,direction,actual:await b.js(`({
        zoom:observedTerrain.getZoom(),inputs:pixelInputs,online:document.getElementById('player').classList.contains('online'),
        status:document.getElementById('terrain-status').textContent,frame:pixelFrames.at(-1),
        enabled:observedTerrain.scrollZoom.isEnabled(),canvas:observedTerrain.getCanvas().getBoundingClientRect().toJSON()})`)}));
      throw error;
    }
    const proof=await currentTerrain(b);
    await until(()=>b.js('!observedTerrain.isZooming()'));
    assert.ok(((await b.js('observedTerrain.getZoom()'))-before)*direction>.05,'Native wheel preference survives follow');
    assert.ok(proof.aligned&&proof.road&&proof.elevation,'Actual marker/road rendering stays CSS-aligned');
    observations.push(await b.js(`({width:innerWidth,height:innerHeight,
      native:nativeRatioDescriptor.get.call(window),renderRatio:devicePixelRatio,
      frame:pixelFrames.at(-1),status:document.getElementById('terrain-status').textContent})`));
    await screenshot(b,`native-pixels-${width}-${height}-${dpr}`);
  }
  const frames=await b.js('pixelFrames');
  assert.ok(frames.length>10);
  assert.ok(observations.every(p=>p.renderRatio===p.native&&!p.status.includes('unavailable')),JSON.stringify(observations));
  for(const p of observations)assert.equal(p.frame.canvas,p.width*p.height*p.native**2);
  assert.ok(frames.some(p=>p.canvas>4000000),'Ordinary Retina must not be downscaled');
  while(await b.js('observedTerrain.getZoom()')>14)await pointer('zoom-farther');
  await b.cmd('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
  const beforePinch=await b.js('observedTerrain.getZoom()');
  const points=gap=>[{x:720-gap,y:360,id:1},{x:720+gap,y:360,id:2}];
  await b.cmd('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points(25)});
  for(let gap=30;gap<=65;gap+=5) {
    await b.cmd('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:points(gap)});await sleep(35);
  }
  await b.cmd('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await until(()=>b.js('!observedTerrain.isZooming()'));
  assert.ok(await b.js('observedTerrain.getZoom()')>beforePinch+.5,'Native CSS-coordinate pinch works at native DPR');
  const pinchProof=await currentTerrain(b);
  assert.ok(pinchProof.aligned&&pinchProof.road&&pinchProof.elevation);
  await pointer('back');
  assert.equal(await b.js(`Object.getOwnPropertyDescriptor(window,'devicePixelRatio').get===nativeRatioDescriptor.get`),true,
    'The native DPR getter is never replaced');
  const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
  if(dir)await writeFile(join(dir,'native-pixels.json'),JSON.stringify({observations,frames:frames.length},null,2));
  t.diagnostic(JSON.stringify({observations,frames:frames.length,maxPixels:Math.max(...frames.map(p=>Math.max(p.canvas,p.buffer,p.depth)))}));
  assert.deepEqual(b.exceptions,[]);
});

// Test-only settlement observer. SDK idle can occur DURING our custom camera
// transition; coverage proof can precede native tile refinement. Require both,
// for the same final pose, without replacing the SDK's all-tiles-loaded check.
function observeSettledDetail(read,subscribe,emit) {
  let stopped=false,idleSequence;
  const check=event=>{
    if(stopped)return;
    const s=read(),error=s.status.includes('unavailable');
    const settled=s.online&&!s.transition&&!s.moving&&s.loaded;
    if(!settled||s.sequence!==idleSequence)idleSequence=undefined;
    if(event==='idle'&&settled)idleSequence=s.sequence;
    if(!error&&!(idleSequence!==undefined&&s.sequence===idleSequence&&s.proof.ok&&
        s.proof.current&&s.proof.sequence===s.sequence&&s.proof.view===s.view&&s.proof.distanceM===s.distanceM))return;
    stopped=true;disconnect();emit({state:s,error});
  };
  const disconnect=subscribe(check);
  return ()=>{stopped=true;disconnect();};
}

test('detail settlement observer requires final-pose idle, all tiles and fresh matching proof',()=>{
  let state={online:true,status:'Approximate terrain',transition:true,moving:false,loaded:true,
    sequence:1,view:'side',distanceM:0,proof:{ok:true,current:true,sequence:1,view:'side',distanceM:0}};
  const listeners=new Set(),results=[];
  const subscribe=fn=>{listeners.add(fn);return ()=>listeners.delete(fn);};
  const send=(event,patch={})=>{state={...state,...patch};for(const fn of [...listeners])fn(event);};
  const stop=observeSettledDetail(()=>state,subscribe,r=>results.push(r));
  send('idle');assert.equal(results.length,0,'Early SDK idle during custom transition is not settled');
  send('render',{transition:false,loaded:false,sequence:2});
  send('idle');assert.equal(results.length,0,'Current coverage with pending native tiles is insufficient');
  // Completion may occur after the old arbitrary five-second poll expired.
  send('sourcedata',{loaded:true});assert.equal(results.length,0,'Source completion alone is not a draw');
  send('idle',{proof:{...state.proof,current:false}});
  send('render',{sequence:3,proof:{...state.proof,current:true}});
  assert.equal(results.length,0,'An idle event from the previous pose cannot qualify the new camera');
  send('idle',{proof:{...state.proof,current:false}});
  send('render',{proof:{...state.proof,current:true,view:'aerial'}});
  assert.equal(results.length,0,'Wrong preset is never accepted');
  send('render',{proof:{...state.proof,view:'side'}});
  assert.equal(results.length,0,'A stale pose sequence is never accepted even if labelled current');
  send('render',{proof:{...state.proof,sequence:3}});
  assert.equal(results.length,1);assert.equal(results[0].error,false);
  assert.equal(listeners.size,0);stop();
  const cancel=observeSettledDetail(()=>state,subscribe,r=>results.push(r));
  cancel();send('idle');assert.equal(results.length,1);
  observeSettledDetail(()=>state,subscribe,r=>results.push(r));
  send('render',{status:'Terrain unavailable'});
  assert.equal(results.at(-1).error,true);assert.equal(listeners.size,0);
});

test('built everyday native detail is available in all four presets',async t=>{
  const cacheDelay=Number(process.env.KOTR_DETAIL_CACHE_DELAY_MS||0);
  assert.ok([0,6000].includes(cacheDelay),'Only the bounded six-second cache-completion regression is supported');
  const requests=[],responses=[],network=new Map();
  const f=await fixture(t),b=await f.chrome(e=>{
    if(e.method==='Network.requestWillBeSent') {
      const path=new URL(e.params.request.url).pathname;
      const tile=path.match(/(mapbox\.satellite|mapbox\.mapbox-terrain-dem-v1)\/(\d+)\/(\d+)\/(\d+)/);
      if(tile) {
        const r={source:tile[1],z:Number(tile[2]),path,start:e.params.timestamp,wall:e.params.wallTime};
        requests.push(r);network.set(e.params.requestId,r);
      }
    }
    if(e.method==='Network.responseReceived') {
      const r=e.params.response,u=new URL(r.url);
      if(u.hostname.endsWith('mapbox.com'))responses.push({path:u.pathname,status:r.status});
      const request=network.get(e.params.requestId);
      if(request)Object.assign(request,{response:e.params.timestamp,status:r.status,timing:r.timing});
    }
    const request=network.get(e.params?.requestId);
    if(request&&e.method==='Network.loadingFinished')Object.assign(request,{finish:e.params.timestamp,bytes:e.params.encodedDataLength});
    if(request&&e.method==='Network.loadingFailed')Object.assign(request,{failed:e.params.timestamp,error:e.params.errorText,canceled:e.params.canceled});
  });
  await b.cmd('Page.enable');await b.cmd('Network.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.detailErrors=[];window.detailTrace=[];window.detailCache=[];window.detailDispatch=[];
    let heldDetailCache=false;
    for(const name of ['match','put','delete']) {
      const original=Cache.prototype[name];
      Cache.prototype[name]=function(...args) {
        const path=typeof args[0]==='string'?args[0]:args[0]?.url;
        const row=path?.includes('mapbox.com')?{name,path:new URL(path).pathname,start:performance.now()}:null;
        if(row&&detailCache.length<2048)detailCache.push(row);
        let result=original.apply(this,args);
        // Optional negative timing control: hold ONE actual Cache.match result,
        // never substitute a tile/body/proof or alter the application deadline.
        if(${cacheDelay}&&!heldDetailCache&&name==='match'&&row?.path.includes('mapbox.satellite/')&&
            document.getElementById('terrain')?.dataset.transition==='false') {
          heldDetailCache=true;row.holdMs=${cacheDelay};
          result=result.then(async value=>{row.nativeEnd=performance.now();
            await new Promise(resolve=>setTimeout(resolve,${cacheDelay}));return value;});
        }
        if(row)result.then(value=>{row.end=performance.now();row.hit=!!value;},error=>{row.end=performance.now();row.error=error.name;});
        return result;
      };
    }
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){
        window.detailOptions=args[0].style.sources;
        const transform=args[0].transformRequest;
        args[0].transformRequest=function(url,type) {
          if(type==='Tile'&&detailDispatch.length<2048)detailDispatch.push({path:new URL(url).pathname,at:performance.now()});
          return transform.apply(this,arguments);
        };
        const m=window.observedTerrain=new T(...args);
        window.detailSnapshot=reason=>{
          const el=document.getElementById('terrain'),proof=JSON.parse(el.dataset.frame||'{}');
          return {reason,at:performance.now(),wall:Date.now(),view:proof.view,
            phase:document.getElementById('play').getAttribute('aria-label'),
            transition:el.dataset.transition,zoom:m.getZoom(),pitch:m.getPitch(),bearing:m.getBearing(),
            center:m.getCenter().toArray(),moving:m.isMoving(),tilesLoaded:m.areTilesLoaded(),
            proof:{ok:proof.ok,current:proof.current,sequence:proof.sequence,render:proof.renderSequence},
            sources:Object.entries(m.style?._otherSourceCaches||{}).map(([id,c])=>({id,paused:c._paused,
              tiles:Object.values(c._tiles).map(t=>({id:t.tileID.canonical,state:t.state,uses:t.uses,aborted:!!t.aborted}))}))};
        };
        let last=-Infinity;
        const record=reason=>{detailTrace.push(detailSnapshot(reason));if(detailTrace.length>512)detailTrace.shift();};
        m.on('render',()=>{if(performance.now()-last>=250){last=performance.now();record('render');}});
        m.on('idle',()=>record('idle'));
        m.on('sourcedata',e=>{if(e.sourceDataType==='content')record('content:'+e.sourceId);});
        m.on('error',e=>detailErrors.push({source:e.sourceId,status:e.error?.status,message:String(e.error?.message).replace(/https?:\\S+/g,'[url]')}));
        return m;
      }});
    }});`});
  const evidence={requests,responses,views:[]};
  t.after(async()=>{
    const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
    if(dir){await mkdir(dir,{recursive:true});await writeFile(join(dir,'everyday-detail.json'),JSON.stringify(evidence,null,2));}
  });
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  await click(b,'fly');
  try {
    await currentTerrain(b);
    for(const view of ['aerial','chase','side','cinematic']) {
      await click(b,`view-${view}`);
      if(view==='aerial')for(let i=0;i<7;i++)await click(b,'zoom-nearer');
      // One normal bounded CDP promise replaces coverage→5s polling→coverage.
      // It waits for the SDK lifecycle, not extra sleeps or a larger fixture
      // timeout. Every maximum-detail and current-render requirement remains.
      const settled=await b.cmd('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`
        new Promise((resolve,reject)=>{
          const m=observedTerrain,el=document.getElementById('terrain'),start=performance.now();
          const read=()=>({online:document.getElementById('player').classList.contains('online'),
            status:document.getElementById('terrain-status').textContent,
            transition:el.dataset.transition==='true',moving:m.isMoving(),loaded:m.areTilesLoaded(),
            sequence:JSON.parse(el.dataset.pose||'{}').sequence,view:${JSON.stringify(view)},
            distanceM:Number(el.dataset.distance),proof:JSON.parse(el.dataset.frame||'{}')});
          let cancel;
          const timer=setTimeout(()=>{cancel();reject(Error('Native detail did not settle: '+JSON.stringify(read())));},14000);
          cancel=(${observeSettledDetail.toString()})(read,check=>{
            const idle=()=>check('idle'),render=()=>check('render');
            const observer=new MutationObserver(render);
            observer.observe(el,{attributes:true,attributeFilter:['data-frame']});
            m.on('idle',idle);m.on('render',render);
            return ()=>{observer.disconnect();m.off('idle',idle);m.off('render',render);};
          },result=>{
            clearTimeout(timer);
            result.error?reject(Error(result.state.status)):resolve({...result.state,waitMs:performance.now()-start});
          });
          m.triggerRepaint();
        })`});
      assert.ok(!settled.exceptionDetails,JSON.stringify(settled.exceptionDetails));
      const {proof}=settled.result.value;
      const detail=await b.js(`({sources:Object.keys(observedTerrain.getStyle().sources),
        satellite:observedTerrain.getSource('satellite').maxzoom,
        dem:observedTerrain.getSource('rider-dem')?.maxzoom,
        initialSatellite:detailOptions.satellite,initialDEM:detailOptions['rider-dem'],
        loadedSatellite:Object.values(observedTerrain.style._otherSourceCaches.satellite._tiles)
          .filter(t=>t.state==='loaded'&&t.texture).map(t=>t.tileID.canonical.z),
        errors:detailErrors,proof:JSON.parse(document.getElementById('terrain').dataset.frame)})`);
      evidence.views.push({view,settled:settled.result.value,...detail});
      assert.equal(detail.initialSatellite.maxzoom,undefined,'Satellite max comes from TileJSON, not an app cap');
      assert.ok(detail.satellite>=18);assert.equal(detail.dem,14);
      assert.ok(!detail.sources.includes('dem')&&!detail.sources.includes('rider-satellite'),'No coarse/detail source pair');
      assert.ok(proof.ok);
      await screenshot(b,`everyday-detail-${view}`);
    }
    assert.ok(requests.some(r=>r.source==='mapbox.satellite'&&r.z>12),JSON.stringify(requests));
    assert.ok(requests.some(r=>r.source==='mapbox.mapbox-terrain-dem-v1'&&r.z===14),JSON.stringify(requests));
    if(cacheDelay) {
      const held=await b.js('detailCache.filter(c=>c.holdMs)');
      assert.equal(held.length,1);assert.ok(held[0].end-held[0].nativeEnd>=cacheDelay-1);
      assert.ok(evidence.views.every(v=>v.settled.loaded&&v.loadedSatellite.some(z=>z>12)));
    }
    assert.deepEqual(b.exceptions,[]);
  } catch(error) {
    evidence.atFailure=await b.js('detailSnapshot("settlement-failure")');
    evidence.failure=await b.js(`({errors:detailErrors,status:document.getElementById('terrain-status').textContent,
      proof:document.getElementById('terrain').dataset.frame,
      zoom:observedTerrain.getZoom(),moving:observedTerrain.isMoving(),zooming:observedTerrain.isZooming(),
      sources:Object.entries(observedTerrain.style._otherSourceCaches).map(([id,c])=>({id,paused:c._paused,
        loaded:c._sourceLoaded,tiles:Object.values(c._tiles).map(t=>({z:t.tileID.canonical.z,state:t.state}))}))})`);
    await screenshot(b,'everyday-detail-failed');throw error;
  } finally {
    evidence.trace=await b.js('window.detailTrace||[]');
    evidence.cache=await b.js('window.detailCache||[]');
    evidence.dispatched=await b.js('window.detailDispatch||[]');
    const {targetInfos}=await b.cmd('Target.getTargets');
    evidence.targets=targetInfos.map(t=>({type:t.type,attached:t.attached}));
  }
});

// Unlike legacy helpers this deliberately does NOT scroll a primary action
// into view before hit testing it. That hid the short-screen regression.
async function directPointer(b,id) {
  const p=await b.js(`(()=>{
    const el=document.getElementById(${JSON.stringify(id)}),r=el.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2,width:r.width,height:r.height,
      top:r.top,bottom:r.bottom,viewport:innerHeight,
      hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
  })()`);
  if(!p.hit||p.bottom>p.viewport) {
    await screenshot(b,`hjz-hit-failed-${id}`);
    p.layout=await b.js(`['player','journey-hud','journey-scroll'].map(id=>{
      const e=document.getElementById(id);return e?{id,rect:e.getBoundingClientRect().toJSON(),
        height:e.clientHeight,scroll:e.scrollHeight}:{id,absent:true};
    }).concat([{bottom:document.querySelector('.player-bottom').getBoundingClientRect().toJSON(),
      css:['position','top','bottom','height','margin','flex-shrink'].map(p=>[p,getComputedStyle(document.querySelector('.player-bottom')).getPropertyValue(p)])}])`);
  }
  assert.ok(p.hit&&p.top>=0&&p.bottom<=p.viewport&&p.width>=44&&p.height>=44,
    JSON.stringify({id,...p}));
  for(const type of ['mousePressed','mouseReleased'])
    await b.cmd('Input.dispatchMouseEvent',{type,x:p.x,y:p.y,button:'left',clickCount:1});
}
async function trustedKey(b,key,code,virtual,modifiers=0) {
  for(const type of ['keyDown','keyUp'])
    await b.cmd('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:virtual,modifiers});
}

test('built automatic cadence: closest flat window, truthful gear, rider/route/seek/restart and movie rates',async t=>{
  const f=await fixture(t),b=await f.chrome();
  const app=[...f.files.keys()].find(p=>/^js\/rider-home\./.test(p));
  // Read-only observation of the real built player; no replacement clock/model.
  f.files.set(app,Buffer.from(f.files.get(app)+
    '\nexport { simulation as cadenceSimulation, analysis as cadenceAnalysis, snapshot as cadenceSnapshot };'));
  await b.cmd('Page.enable');
  const state=()=>b.js(`({
    s:cadenceTest.cadenceSnapshot(),
    gear:document.getElementById('ride-gear').textContent,
    cadence:document.getElementById('ride-cadence').textContent,
    speed:document.getElementById('ride-speed').textContent,
    power:document.getElementById('ride-power').textContent,
    grade:document.getElementById('ride-grade').textContent
  })`);
  const shared=async()=>{
    const r=await state(),s=r.s;
    assert.deepEqual(s.assumptions.gearing,{strategy:'automatic-example',targetCadenceRpm:90});
    assert.equal(r.gear,`${s.gear.frontTeeth}×${s.gear.rearTeeth}`);
    assert.equal(r.cadence,`${Math.round(s.cadenceRpm)} rpm`);
    assert.equal(r.speed,(s.speedMps*3.6).toFixed(1));
    assert.equal(r.power,`${Math.round(s.pedalPowerW)} W`);
    assert.equal(r.grade,`${(s.grade*100).toFixed(1)}%`);
    assert.ok([34,50].includes(s.gear.frontTeeth));
    assert.ok([11,13,15,17,19,21,24,28,32,34].includes(s.gear.rearTeeth));
    if(s.pedalPowerW>0) {
      assert.ok(Math.abs(s.cadenceRpm-s.speedMps*60/(2.105*s.gear.frontTeeth/s.gear.rearTeeth))<1e-8);
      assert.ok(Math.abs(s.crankTorqueNm*2*Math.PI*s.cadenceRpm/60-s.pedalPowerW)<1e-8);
      for(const front of [34,50])for(const rear of [11,13,15,17,19,21,24,28,32,34])
        assert.ok(Math.abs(s.cadenceRpm-90)<=Math.abs(s.speedMps*60/(2.105*front/rear)-90)+1e-8);
    } else assert.equal(s.cadenceRpm,0);
    return r;
  };
  for(const [width,height] of [[1440,900],[375,812]]) {
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await b.cmd('Page.navigate',{url:f.base+'?terrain=off&route=rwgps-57873019'});
    await ready(b);await click(b,'fly');
    await b.cmd('Runtime.evaluate',{awaitPromise:true,expression:
      `import(${JSON.stringify(f.base+app)}).then(m=>window.cadenceTest=m)`});
    assert.match(await b.js(`document.querySelector('.drivetrain-reading').title`),/Automatic example gearing.*90 rpm/);
    for(const id of ['rwgps-57873019','rwgps-57873112']) {
      await select(b,'player-route',id);await ready(b);
      await b.js(`for(const [id,value] of [['rider-mass','75'],['rider-ftp','260']]) {
        const el=document.getElementById(id);el.value=value;el.dispatchEvent(new Event('input'));
      }`);
      // Seek's actual 1/1000 positions: choose the flattest processed sample,
      // not a convenient climb that could hide the fixed-34x28 regression.
      const flat=await b.js(`(()=>{
        const sim=cadenceTest.cadenceSimulation,total=cadenceTest.cadenceAnalysis.distanceM;
        let best;
        for(let value=0;value<1000;value++) {
          const s=sim.preview(value/1000*total);
          if(!best||Math.abs(s.grade)<Math.abs(best.grade))best={value,grade:s.grade};
        }
        return best;
      })()`);
      await seek(b,flat.value);
      const baseline=await shared();
      assert.equal(baseline.s.identity.routeId,id);
      assert.ok(Math.abs(baseline.s.grade)<.001,`Closest flat grade: ${flat.grade}`);
      assert.ok(baseline.s.speedMps*60/(2.105*34/28)>200,'Legacy gear reproduces reported error');
      assert.ok(Math.abs(baseline.s.cadenceRpm-90)<5);
      assert.notEqual(baseline.gear,'34×28');
      for(const rate of ['1','4','16','60']) {
        const paused=await state();
        await select(b,'playback-rate',rate);
        assert.deepEqual(await shared(),paused,'Paused rate does not change mechanical cadence');
        await click(b,'play');await sleep(120);await click(b,'play');
        const moving=await shared();assert.ok(moving.s.simulationSeconds>baseline.s.simulationSeconds);
        await seek(b,flat.value);
      }
      for(const value of [800,200,flat.value]) {await seek(b,value);await shared();}
      const before=await b.js(`cadenceTest.cadenceSimulation.snapshot()`);
      await b.js(`document.getElementById('seek').value=500;
        document.getElementById('seek').dispatchEvent(new Event('input'))`);
      await shared();
      // Entering the UI scrub explicitly pauses/rebases once; preview itself
      // must not change any physical state, controls, history or accounting.
      assert.deepEqual(await b.js(`cadenceTest.cadenceSimulation.snapshot()`),
        {...before,sequence:before.sequence+1});
      await trustedKey(b,'Escape','Escape',27);await shared();
      await b.js(`document.getElementById('rider-ftp').value='300';
        document.getElementById('rider-ftp').dispatchEvent(new Event('input'))`);
      const changed=await shared();assert.equal(changed.s.assumptions.ftpW,300);
      assert.ok(changed.s.speedMps>baseline.s.speedMps);
      await click(b,'restart');const restarted=await shared();
      assert.equal(restarted.s.distanceM,0);assert.equal(restarted.s.simulationSeconds,0);
      await seek(b,1000);assert.equal((await shared()).s.cadenceRpm,0);
      t.diagnostic(JSON.stringify({width,route:id,flat,gear:baseline.gear,
        cadence:baseline.s.cadenceRpm,speedKmh:baseline.s.speedMps*3.6}));
    }
  }
  assert.deepEqual(b.exceptions,[]);
});

test('built visible telemetry: one shared model and unavailable values above Play',async t=>{
  const f=await fixture(t),b=await f.chrome();
  const app=[...f.files.keys()].find(p=>/^js\/rider-home\./.test(p));
  // Observe the existing authoritative snapshot, not another model/calculation.
  f.files.set(app,Buffer.from(f.files.get(app)+'\nexport { snapshot as telemetrySnapshot };'));
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:1280,height:600,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.navigate',{url:f.base+'?terrain=off'});await ready(b);await click(b,'fly');
  await b.js(`import(${JSON.stringify(f.base+app)}).then(m=>window.telemetrySnapshot=m.telemetrySnapshot)`);
  await until(()=>b.js('!!window.telemetrySnapshot'));
  const readings=()=>b.js(`['ride-speed','ride-grade','ride-power','ride-cadence'].map(id=>document.getElementById(id).textContent)`);
  const visible=async()=>{
    const result=await b.js(`['ride-speed','ride-grade','ride-power','ride-cadence'].map(id=>{
      const el=document.getElementById(id),r=el.getBoundingClientRect();
      return {id,count:document.querySelectorAll('#'+id).length,inHUD:!!el.closest('#journey-scroll'),
        visible:r.width>0&&r.top>=0&&r.bottom<=document.getElementById('play').getBoundingClientRect().top&&
          el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
    })`);
    assert.ok(result.every(r=>r.count===1&&r.inHUD&&r.visible),JSON.stringify(result));
  };
  const shared=async()=>{
    await visible();
    const s=await b.js('telemetrySnapshot()');
    assert.deepEqual(await readings(),[(s.speedMps*3.6).toFixed(1),`${(s.grade*100).toFixed(1)}%`,
      `${Math.round(s.pedalPowerW)} W`,`${Math.round(s.cadenceRpm)} rpm`]);
    return s;
  };
  await shared(); // Negative control: old initialization hides every readout in Options.
  assert.equal(await b.js(`document.getElementById('tools-panel').hidden`),true);
  assert.ok(await b.js(`['gear-easier','gear-harder','coast','local-file'].every(id=>!document.getElementById(id))`));
  await seek(b,200);await shared();
  await click(b,'play');await sleep(350);await click(b,'play');
  const moving=await shared();assert.ok(moving.simulationSeconds>0);
  await b.js(`document.getElementById('rider-mass').value='bad';document.getElementById('rider-mass').dispatchEvent(new Event('input'))`);
  await visible();assert.deepEqual(await readings(),['—','—','—','— rpm']);
  assert.match(await b.js(`document.getElementById('speed-provenance').textContent`),/unavailable/);
  await click(b,'rider-reset');await shared();
  await select(b,'player-route','rwgps-57873112');
  await until(()=>b.js(`document.getElementById('cockpit').dataset.status==='available' && telemetrySnapshot().identity.routeId==='rwgps-57873112'`));await shared();

  assert.match(await b.js(`document.getElementById('speed-provenance').textContent`),/estimate/);
  await screenshot(b,'dwy-visible-telemetry');
  assert.deepEqual(b.exceptions,[]);
});

test('built short-screen primary actions and control-owned overflow',async t=>{
  const f=await fixture(t,{layoutBaseline:process.env.RIDE_LAYOUT_BASELINE,
    appBaseline:process.env.RIDE_LAYOUT_BASELINE,cameraBaseline:process.env.RIDE_LAYOUT_BASELINE}),b=await f.chrome();
  await b.cmd('Page.enable');
  for(const [width,height,text] of [[1280,600,100],[1024,600,100],[844,390,100],
    [375,812,100],[375,881,100],[320,568,100],[375,812,200],[320,568,200]]) {
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await b.cmd('Page.navigate',{url:f.base+'?terrain=off'});await ready(b);
    await click(b,'fly');
    await b.js(`document.documentElement.style.fontSize='${text}%'`);
    await directPointer(b,'play');
    assert.equal(await b.js(`document.getElementById('play').getAttribute('aria-label')`),'Pause route preview');
    await trustedKey(b,' ','Space',32);
    assert.equal(await b.js(`document.getElementById('play').getAttribute('aria-label')`),'Play route preview');
    await directPointer(b,'tools-toggle');
    await directPointer(b,'play');await directPointer(b,'play');
    await directPointer(b,'tools-toggle'); // Play focus dismisses the non-modal sheet.
    await directPointer(b,'tools-close');
    for(const id of ['journey-distance','journey-distance-left','journey-time','journey-time-left','journey-ascent','journey-ascent-left','player-profile','ride-speed','ride-grade','ride-power','ride-cadence']) {
      await b.js(`document.getElementById('${id}').scrollIntoView({block:'nearest'})`);
      assert.ok(await b.js(`(()=>{
        const el=document.getElementById('${id}'),r=el.getBoundingClientRect();
        return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&
          el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      })()`),`${width}x${height}/${text}: ${id}`);
    }
    await b.js(`document.getElementById('profile-details-toggle').scrollIntoView({block:'nearest'})`);
    await directPointer(b,'profile-details-toggle');await directPointer(b,'profile-details-close');
    await directPointer(b,'tools-toggle');
    const scroll=await b.js(`(()=>{
      const el=document.getElementById('tools-panel'),r=el.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.bottom-20,before:el.scrollTop,max:el.scrollHeight-el.clientHeight};
    })()`);
    await b.cmd('Input.dispatchMouseEvent',{type:'mouseWheel',x:scroll.x,y:scroll.y,deltaX:0,deltaY:500});
    if(scroll.max>scroll.before)
      await until(()=>b.js(`document.getElementById('tools-panel').scrollTop>${scroll.before}`));
    else assert.equal(scroll.max,0,'Compact settings need no forced overflow when they fit');
    await directPointer(b,'tools-close');
    await directPointer(b,'play');await directPointer(b,'play');
    await directPointer(b,'tools-toggle');
    // Real Tab traversal scrolls the long sheet to a field; Close stays pinned.
    for(let n=0;n<30 && !await b.js(`document.activeElement.id==='rider-mass'`);n++)
      await trustedKey(b,'Tab','Tab',9);
    assert.equal(await b.js('document.activeElement.id'),'rider-mass');
    await directPointer(b,'tools-close');
    assert.equal(await b.js('document.activeElement.id'),'tools-toggle');
    await trustedKey(b,' ','Space',32);
    assert.equal(await b.js('document.activeElement.id'),'tools-close');
    await trustedKey(b,' ','Space',32);
    assert.equal(await b.js(`document.getElementById('player').scrollTop`),0);
    await screenshot(b,`hjz-controls-${width}-${height}-${text}`);
    await directPointer(b,'back');assert.equal(await b.js(`document.getElementById('player').hidden`),true);
    await click(b,'fly');
    assert.equal(await b.js('document.activeElement.id'),'back');
    await trustedKey(b,' ','Space',32);
    assert.equal(await b.js(`document.getElementById('player').hidden`),true);
    t.diagnostic(`${width}x${height}/${text}%: direct Play/Options/Back, six values, profile, sheet wheel/Tab/Close`);
  }
  assert.deepEqual(b.exceptions,[]);
});

test('built short-screen phone terrain and HUD scroll retain visible marker and camera',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){return window.observedTerrain=new T(...args);}});
    }});`});
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);await click(b,'fly');await currentTerrain(b);
  const state=()=>b.js(`({center:observedTerrain.getCenter().toArray(),zoom:observedTerrain.getZoom(),
    distance:document.getElementById('cockpit').dataset.distance,
    seconds:document.getElementById('cockpit').dataset.seconds})`);
  for(const [width,height,text] of [[1280,600,100],[1024,600,100],[844,390,100],
    [1280,705,100],[1280,760,100],[1280,800,100],[1280,833,100],[1280,881,100],[1280,900,100],
    [375,881,100],[320,881,100],[375,1100,100],[600,900,100],[601,900,100],
    [375,812,100],[320,568,100],[375,812,200],[320,568,200]]) {
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await b.js(`document.documentElement.style.fontSize='${text}%'`);
    await currentTerrain(b);
    if(width>=1024)assert.ok(await b.js(`['ride-speed','ride-grade','ride-power','ride-cadence'].every(id=>{
      const el=document.getElementById(id),r=el.getBoundingClientRect();
      return r.top>=0&&r.bottom<document.getElementById('play').getBoundingClientRect().top&&
        el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    })`),'Desktop readouts visible without scrolling or Options');
    for(const id of ['journey-scroll','profile-details','tools-panel']) {
      if(id==='profile-details') {
        await b.js(`document.getElementById('profile-details-toggle').scrollIntoView({block:'nearest'})`);
        await directPointer(b,'profile-details-toggle');
      }
      if(id==='tools-panel')await directPointer(b,'tools-toggle');
      await b.js(`document.getElementById('${id}').scrollTop=0`);
      const before=await state();
      const box=await b.js(`(()=>{
        const el=document.getElementById('${id}'),r=el.getBoundingClientRect();
        return {x:r.x+r.width*.5,y:r.y+r.height*.5,overflow:el.scrollHeight>el.clientHeight};
      })()`);
      await b.cmd('Input.dispatchMouseEvent',{type:'mouseWheel',x:box.x,y:box.y,deltaX:0,deltaY:450});
      if(box.overflow)await until(()=>b.js(`document.getElementById('${id}').scrollTop>0`));
      await sleep(250);
      assert.deepEqual(await state(),before,`${id} wheel must not mutate camera or paused clock`);
      if(id==='profile-details')await directPointer(b,'profile-details-close');
      if(id==='tools-panel')await directPointer(b,'tools-close');
    }
    await currentTerrain(b);
    assert.equal(await b.js(`document.getElementById('player').scrollTop`),0);
    const visible=await b.js(`(()=>{
      const e=document.querySelector('.route-rider'),r=e.getBoundingClientRect(),
        map=document.getElementById('terrain').getBoundingClientRect();
      return {hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
        marker:r.toJSON(),hud:document.getElementById('journey-hud').getBoundingClientRect().toJSON(),
        occluder:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.id,
        map:map.toJSON(),attribution:!!document.querySelector('.mapboxgl-ctrl-attrib')};
    })()`);
    await screenshot(b,`hjz-phone-terrain-${width}-${height}-${text}`);
    assert.ok(visible.hit&&visible.attribution&&visible.map.height>=100,JSON.stringify(visible));
    t.diagnostic(`${width}x${height}/${text}%: current native proof, exposed marker, HUD/Details/Options wheel isolation`);
  }
  assert.deepEqual(b.exceptions,[]);
});

test('built short-screen Chrome window resize and Escape retain terrain and ride clock',async t=>{
  const f=await fixture(t),b=await f.chrome(undefined,{
    headless:process.env.RIDE_RESIZE_HEADED!=='1',transport:'port'});
  const evidence=[];
  t.after(async()=>{
    const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
    if(dir){await mkdir(dir,{recursive:true});await writeFile(join(dir,'hjz-resize.json'),JSON.stringify(evidence,null,2));}
  });
  await b.cmd('Page.enable');
  // Real browser window resizing: no device metrics, synthetic resize event,
  // fullscreenElement substitution or claim of OS fullscreen.
  const {windowId}=await b.cmd('Browser.getWindowForTarget');
  const resize=async(width,height)=>{
    const border=await b.js('({width:outerWidth-innerWidth,height:outerHeight-innerHeight})');
    await b.cmd('Browser.setWindowBounds',{windowId,bounds:{width:width+border.width,height:height+border.height}});
    await until(()=>b.js(`innerWidth===${width}&&innerHeight===${height}`));
  };
  await resize(1280,720);
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      window.mapCreations=0;window.mapRemovals=0;
      gl.Map=new Proxy(gl.Map,{construct(T,args){
        const m=window.observedTerrain=new T(...args);mapCreations++;
        const remove=m.remove;m.remove=function(...a){mapRemovals++;return remove.apply(this,a);};
        return m;
      }});
    }});`});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);await click(b,'fly');await currentTerrain(b);
  const app=[...f.files.keys()].find(p=>/^js\/rider-home\./.test(p));
  await b.cmd('Runtime.evaluate',{awaitPromise:true,expression:`
    import(${JSON.stringify(f.base+app)}).then(m=>window.resizeProgress=m.currentRouteProgress)`});
  const state=()=>b.js(`({
    width:innerWidth,height:innerHeight,creations:mapCreations,removals:mapRemovals,
    progress:resizeProgress(),seconds:Number(document.getElementById('cockpit').dataset.seconds),
    playing:document.getElementById('play').getAttribute('aria-label')==='Pause route preview',
    camera:JSON.parse(document.getElementById('terrain').dataset.camera||'{}'),
    center:observedTerrain.getCenter().toArray(),zoom:observedTerrain.getZoom(),
    surface:document.getElementById('terrain').dataset.surface,
    status:document.getElementById('terrain-status').textContent
  })`);
  const initial=await state();
  for(const playing of [false,true]) {
    if(playing)await directPointer(b,'play');
    for(const [width,height] of [[1280,600],[1280,720],[1024,600],[844,390],[1280,683]]) {
      await resize(width,height);await currentTerrain(b);
      // Escape is a trusted page key, not an OS fullscreen exit. Close the
      // Options sheet rather than accidentally asking Escape to leave player.
      await directPointer(b,'tools-toggle');
      const before=await state();
      const wheel=await b.js(`(()=>{
        const e=document.getElementById('tools-panel'),r=e.getBoundingClientRect();
        return {x:r.x+r.width/2,y:r.bottom-20,top:e.scrollTop,max:e.scrollHeight-e.clientHeight};
      })()`);
      await b.cmd('Input.dispatchMouseEvent',{type:'mouseWheel',x:wheel.x,y:wheel.y,deltaX:0,deltaY:450});
      if(wheel.max>wheel.top)
        await until(()=>b.js(`document.getElementById('tools-panel').scrollTop>${wheel.top}`));
      else assert.equal(wheel.max,0,'Compact settings fit without forced scrolling');
      const wheeled=await state();
      assert.equal(wheeled.zoom,before.zoom,'Options wheel must not zoom the map');
      if(!playing)assert.deepEqual(wheeled.center,before.center,'Paused sheet scroll cannot pan the map');
      await trustedKey(b,'Escape','Escape',27);
      assert.equal(await b.js(`document.getElementById('tools-panel').hidden`),true);
      if(!await b.js(`document.getElementById('profile-panel').hidden`)) {
        await trustedKey(b,'Escape','Escape',27);
        assert.equal(await b.js(`document.getElementById('profile-panel').hidden`),true);
        assert.equal(await b.js('document.activeElement.id'),'profile-toggle');
      }
      assert.equal(await b.js(`document.getElementById('player').scrollTop`),0,
        'Escape focus must not scroll the healthy renderer out of view');
      await directPointer(b,'profile-toggle');
      await sleep(13000);const proof=await currentTerrain(b),after=await state();
      assert.equal(after.creations,1);assert.equal(after.removals,0);
      assert.equal(after.playing,playing);assert.equal(after.surface,'terrain');
      assert.equal(proof.mode,'follow');
      for(const field of ['framed','aligned','clear','road','elevation','imagery'])
        assert.equal(proof[field],true,field);
      assert.ok(proof.strokeDistance<=1.5);
      if(!playing) {
        assert.deepEqual(after.progress,initial.progress);
        assert.equal(after.seconds,initial.seconds);
      } else assert.ok(after.progress.distanceM>before.progress.distanceM);
      const marker=await b.js(`(()=>{
        const e=document.querySelector('.route-rider'),r=e.getBoundingClientRect();
        return {rect:r.toJSON(),hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
          map:document.getElementById('terrain').getBoundingClientRect().toJSON(),
          attribution:!!document.querySelector('.mapboxgl-ctrl-attrib')};
      })()`);
      assert.ok(marker.hit&&marker.attribution,JSON.stringify(marker));
      evidence.push({playing,before,after,proof,marker});
      await screenshot(b,`hjz-native-${width}-${height}-${playing?'playing':'paused'}`);
    }
    if(playing)await directPointer(b,'play');
  }
  // Trusted manual pan and Return after the resize sequence keep the same map.
  const p=await b.js(`(()=>{
    const r=document.getElementById('terrain').getBoundingClientRect();return {x:r.x+r.width*.8,y:r.y+r.height*.4};
  })()`);
  await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',buttons:1,clickCount:1});
  for(let n=1;n<=8;n++)await b.cmd('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x-n*8,y:p.y,button:'left',buttons:1});
  await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x-64,y:p.y,button:'left',clickCount:1});
  await until(()=>b.js(`!document.getElementById('return-rider').hidden`));
  await directPointer(b,'return-rider');await currentTerrain(b);
  assert.equal((await state()).removals,0);
  assert.deepEqual(b.exceptions,[]);
  t.diagnostic(`10 native window transitions with 13s dwell; same renderer, strict current ink, paused/playing clock, sheet wheel/Escape, manual Return`);
});

test('built everyday short windows: default controls and rider settings remain reachable after focus/scroll',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  await click(b,'fly');await currentTerrain(b);
  const observations=[];
  for(const [width,height] of [[1280,560],[1280,720],[1440,800],[1440,900],[375,812]]) {
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await b.js(`document.getElementById('player').scrollTop=0`);
    const layout=await b.js(`(()=>{
      const player=document.getElementById('player');
      const ids=['back','view-chase','view-aerial','view-side','view-cinematic','play','player-profile','tools-toggle'];
      return {width:innerWidth,height:innerHeight,scrollHeight:player.scrollHeight,
        controls:ids.map(id=>{const e=document.getElementById(id),r=e.getBoundingClientRect();
          return {id,top:r.top,bottom:r.bottom,hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};})};
    })()`);
    observations.push(layout);
    await screenshot(b,`everyday-${width}-${height}`);
    // The accepted HUD intentionally flows vertically for short/enlarged
    // viewports. Require genuine reachability, not the former always-open
    // mechanics/one-screen layout. Normal-height primary controls still fit.
    if(height>=720)
      assert.ok(layout.controls.every(r=>r.top>=0&&r.bottom<=height&&r.hit),JSON.stringify(layout));
    assert.equal(await b.js(`document.getElementById('tools-panel').hidden`),true);
    for(const id of layout.controls.map(r=>r.id)) {
      await b.js(`document.getElementById('${id}').scrollIntoView({block:'center'})`);
      const hit=await b.js(`(()=>{
        const el=document.getElementById('${id}'),r=el.getBoundingClientRect();
        return r.top>=0&&r.bottom<=innerHeight&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      })()`);
      assert.ok(hit,`${width}×${height}: reachable ${id}`);
    }
    await exposePlayerTarget(b,'#rider-save');
    for(const id of ['rider-save','rider-reset']) {
      await b.js(`document.getElementById('${id}').scrollIntoView({block:'center'})`);
      const p=await b.js(`(()=>{
        const el=document.getElementById('${id}'),r=el.getBoundingClientRect();
        return {x:r.x+r.width/2,y:r.y+r.height/2,hit:!el.disabled&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
      })()`);
      assert.ok(p.hit,`${width}×${height}: optional ${id}`);
      for(const type of ['mousePressed','mouseReleased'])
        await b.cmd('Input.dispatchMouseEvent',{type,x:p.x,y:p.y,button:'left',clickCount:1});
    }
    await click(b,'tools-close');
    await screenshot(b,`everyday-${width}-${height}-controls-reached`);
    // Focus can scroll the fixed player. Returning to the top must expose every
    // viewpoint rather than leaving controls at a negative/unreachable origin.
    await b.js(`document.getElementById('play').focus();document.getElementById('player').scrollTop=0`);
    assert.ok(await b.js(`document.getElementById('view-chase').getBoundingClientRect().top>=0`));
    await b.js(`document.documentElement.style.fontSize='200%';
      document.getElementById('play').focus();document.getElementById('play').scrollIntoView({block:'center'});
      document.getElementById('view-chase').scrollIntoView({block:'center'})`);
    const accessible=await b.js(`(()=>{
      const e=document.getElementById('view-chase'),r=e.getBoundingClientRect();
      return r.top>=0&&r.bottom<=innerHeight&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    })()`);
    assert.ok(accessible,'200% text: returning from scrolled mechanics never traps the camera');
    await screenshot(b,`everyday-${width}-${height}-text200-camera`);
    await b.js(`document.documentElement.style.fontSize='100%';document.getElementById('player').scrollTop=0`);
  }
  t.diagnostic(JSON.stringify(observations));
});

test('built everyday camera ownership never pauses visible riding',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  await click(b,'fly');await currentTerrain(b);
  await click(b,'play');
  const state=()=>b.js(`({playing:document.getElementById('play').getAttribute('aria-label')==='Pause route preview',
    seconds:Number(document.getElementById('cockpit').dataset.seconds),hidden:document.hidden})`);
  await until(async()=>(await state()).seconds>1);
  const before=await state();
  await b.js(`window.dispatchEvent(new Event('blur'));document.getElementById('view-aerial').focus()`);
  await sleep(250);
  assert.equal((await state()).playing,true,'Visible window focus loss is not Pause');
  const x=850,y=350;
  await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
  for(let i=1;i<=8;i++)await b.cmd('Input.dispatchMouseEvent',{type:'mouseMoved',x:x-i*8,y,button:'left',buttons:1});
  await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:x-64,y,button:'left',clickCount:1});
  await until(()=>b.js(`!document.getElementById('return-rider').hidden`));
  assert.equal((await state()).playing,true,'Manual pan detaches only the camera');
  await click(b,'return-rider');await sleep(250);
  assert.equal((await state()).playing,true,'Return follows without pausing');
  assert.ok((await state()).seconds>before.seconds);
  await click(b,'play');assert.equal((await state()).playing,false);
  const paused=await state();await sleep(250);assert.equal((await state()).seconds,paused.seconds);
  await click(b,'play');
  await b.cmd('Page.setWebLifecycleState',{state:'frozen'});
  await b.cmd('Page.setWebLifecycleState',{state:'active'});
  assert.equal((await state()).playing,false,'Hidden/frozen page lifecycle still pauses');
  assert.deepEqual(b.exceptions,[]);
});

test('built everyday visible browser fullscreen and return use native resize',{
  skip:process.env.KOTR_RIDE_FULLSCREEN==='1'?false:'Requires a usable GUI session; fullscreen remains unverified, not PASS',
},async t=>{
  const f=await fixture(t),startup=[];
  t.after(async()=>{
    const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
    if(dir){await mkdir(dir,{recursive:true});await writeFile(join(dir,'gui-startup.json'),JSON.stringify(startup,null,2));}
  });
  const b=await f.chrome(undefined,{headless:false,transport:'port',
    diagnostic:(event,data)=>startup.push({at:Date.now(),event,data})});
  await b.cmd('Page.enable');
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  await click(b,'fly');await currentTerrain(b);
  // Real browser fullscreen, no fake fullscreenElement or resized-only claim.
  await b.cmd('Runtime.evaluate',{expression:`document.getElementById('player').requestFullscreen()`,
    userGesture:true,awaitPromise:true});
  await until(()=>b.js(`document.fullscreenElement===document.getElementById('player')`));
  await currentTerrain(b);await screenshot(b,'everyday-fullscreen');
  const full=await b.js(`({width:innerWidth,height:innerHeight,dpr:devicePixelRatio})`);
  await b.js(`document.exitFullscreen()`);await until(()=>b.js(`!document.fullscreenElement`));
  await currentTerrain(b);await screenshot(b,'everyday-fullscreen-return');
  const returned=await b.js(`({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,
    top:document.getElementById('view-chase').getBoundingClientRect().top,
    status:document.getElementById('terrain-status').textContent})`);
  assert.ok(returned.top>=0);assert.doesNotMatch(returned.status,/unavailable/);
  assert.deepEqual(b.exceptions,[]);t.diagnostic(JSON.stringify({full,returned}));
});

test('built everyday Asolo first entry retains rendered proof at full detail',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  await select(b,'player-route','rwgps-57873112');await ready(b);
  assert.equal(await b.js(`document.getElementById('player-route').value`),'rwgps-57873112');
  await click(b,'fly');await currentTerrain(b);
  await screenshot(b,'everyday-asolo');
});

test('built moving camera: trusted wheel/buttons/keyboard/pinch retain zoom and the one ride clock at desktop/375',async t=>{
  const f=await fixture(t,{cameraBaseline:process.env.RIDE_CAMERA_BASELINE});
  for(const [width,height] of [[1440,900],[375,812]]) {
    const b=await f.chrome();
    await b.cmd('Page.enable');
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    if(width===375)await b.cmd('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
    await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
      Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
        Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
        gl.Map=new Proxy(gl.Map,{construct(T,args){return window.observedTerrain=new T(...args);}});
      }});`});
    await b.cmd('Page.navigate',{url:f.base});await ready(b);
    const pointer=async id=>{
      if(['main-climb','profile-close'].includes(id))
        await b.js(`document.getElementById('${id}').scrollIntoView({block:'center'})`);
      const p=await b.js(`(()=>{
        const el=document.getElementById('${id}'),r=el.getBoundingClientRect();
        return {x:r.x+r.width/2,y:r.y+r.height/2,hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
          width:r.width,height:r.height,bottom:r.bottom};
      })()`);
      assert.ok(p.hit && p.width>=44 && p.height>=44,JSON.stringify({id,...p}));
      if(id.startsWith('zoom-')) assert.ok(p.bottom<await b.js(`document.querySelector('.player-bottom').getBoundingClientRect().top`));
      await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',clickCount:1});
      await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y,button:'left',clickCount:1});
    };
    const state=()=>b.js(`({
      zoom:observedTerrain.getZoom(),scale:observedTerrain.transform.worldSize,pitch:observedTerrain.getPitch(),
      ...document.getElementById('cockpit').dataset,at:performance.now(),
      playing:document.getElementById('play').getAttribute('aria-label')==='Pause route preview',
      rate:document.getElementById('playback-rate').value,route:document.getElementById('player-route').value
    })`);
    await pointer('fly');await currentTerrain(b);
    await seek(b,200);await pointer('profile-details-toggle');
    await pointer('profile-details-close');await pointer('profile-close');
    await currentTerrain(b);
    const start=await state();
    assert.equal(start.zoom,12.6);
    assert.equal(start.pitch,20);
    await b.js(`(()=>{
      window.zoomEvidence={frames:[],proofs:[],inputs:[],gestures:[],hidden:0};
      const el=document.getElementById('terrain'),map=observedTerrain;
      const input=e=>{if(zoomEvidence.inputs.length<100)zoomEvidence.inputs.push({type:e.type,trusted:e.isTrusted,target:e.target.tagName});};
      for(const type of ['wheel','keydown','touchstart','click'])document.addEventListener(type,input,true);
      const render=()=>{
        const c=document.getElementById('cockpit');
        zoomEvidence.frames.push({at:performance.now(),zoom:map.getZoom(),scale:map.transform.worldSize,
          pitch:map.getPitch(),distance:Number(c.dataset.distance),seconds:Number(c.dataset.seconds),
          playing:document.getElementById('play').getAttribute('aria-label')==='Pause route preview'});
        if(getComputedStyle(el).visibility!=='visible')zoomEvidence.hidden++;
      };
      map.on('render',render);
      for(const type of ['touchstart','touchmove','touchend','zoomstart','zoomend'])
        map.on(type,e=>zoomEvidence.gestures.push({type,zoom:map.getZoom(),input:e.originalEvent?.type,
          touches:e.originalEvent?.touches?.length}));
      const observer=new MutationObserver(()=>{
        const p=JSON.parse(el.dataset.frame||'{}');
        if(p.current)zoomEvidence.proofs.push(p);
      });observer.observe(el,{attributes:true,attributeFilter:['data-frame']});
      zoomEvidence.dispose=()=>{map.off('render',render);observer.disconnect();
        for(const type of ['wheel','keydown','touchstart','click'])document.removeEventListener(type,input,true);};
    })()`);
    await pointer('play');
    const before=await state();
    assert.equal(before.playing,true);
    const x=width*.65,y=height*.45;
    assert.equal(await b.js(`document.elementFromPoint(${x},${y}).tagName`),'CANVAS');
    for(let i=0;i<5;i++) {
      await b.cmd('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX:0,deltaY:-100});
      await sleep(180);
    }
    await until(()=>b.js(`!observedTerrain.isZooming()`));
    const wheel=await state();
    assert.equal(wheel.playing,true,JSON.stringify(wheel));
    assert.ok(wheel.zoom>13.3 && wheel.zoom<=16,JSON.stringify(wheel));
    assert.ok(wheel.scale>start.scale*1.6);
    assert.equal(wheel.pitch,start.pitch);assert.equal(wheel.rate,before.rate);
    await currentTerrain(b);
    await screenshot(b,`moving-zoom-${width}-wheel`);
    await sleep(3500);
    const held=await state();
    assert.ok(Math.abs(held.zoom-wheel.zoom)<.001,'No snapback over many follow frames (SDK terrain adjustment <.001)');
    assert.equal(held.playing,true);
    assert.ok(Number(held.distance)>Number(wheel.distance));
    const rate=(Number(held.seconds)-Number(wheel.seconds))/((held.at-wheel.at)/1000);
    assert.ok(Math.abs(rate-Number(held.rate))<1,JSON.stringify({rate,selected:held.rate}));
    await pointer('zoom-farther');
    const intentAt=await state();
    // A renderer-first input stages its camera command for the next SDK draw.
    // Observe the applied native zoom, not synchronous command intent. Keep
    // the magnitude, actual scale, clock and responsiveness requirements.
    await until(async()=> (await state()).zoom<held.zoom-.4);
    const far=await state();assert.ok(far.zoom<held.zoom-.4);assert.equal(far.playing,true);
    assert.ok(far.at-intentAt.at<1500,'Button intent reaches native draw promptly');
    assert.ok(Number(far.distance)>=Number(held.distance));assert.equal(far.pitch,held.pitch);
    await pointer('zoom-nearer');
    await until(async()=>Math.abs((await state()).zoom-held.zoom)<.001);
    assert.ok(Math.abs((await state()).zoom-held.zoom)<.001);
    // Focus the actual canvas by a trusted click; never Escape a native select
    // (Escape bubbles into Back on this app).
    await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
    await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
    await b.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'-',code:'Minus',windowsVirtualKeyCode:189});
    await b.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'-',code:'Minus',windowsVirtualKeyCode:189});
    await sleep(500);
    const key=await state();assert.ok(key.zoom<far.zoom);assert.equal(key.playing,true);
    if(width===375) {
      const points=gap=>[{x:width/2-gap,y,id:1},{x:width/2+gap,y,id:2}];
      await b.cmd('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points(25)});
      for(let gap=30;gap<=60;gap+=5) {
        await b.cmd('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:points(gap)});await sleep(35);
      }
      await b.cmd('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await until(()=>b.js(`!observedTerrain.isZooming()`));
      const pinch=await state();assert.ok(pinch.zoom>key.zoom+.5,JSON.stringify({key,pinch,
        gestures:await b.js('zoomEvidence.gestures'),inputs:await b.js('zoomEvidence.inputs')}));
      assert.equal(pinch.playing,true);
      assert.ok(await b.js(`zoomEvidence.inputs.some(e=>e.type==='touchstart' && e.trusted && e.target==='CANVAS')`));
    }
    // Buttons reach a substantially closer scale while still moving, not just
    // a paused endpoint or a DOM value claiming that the camera changed.
    for(let i=0;i<6 && (await state()).zoom<14.4;i++) {
      const prior=(await state()).zoom;
      await pointer('zoom-nearer');
      await until(async()=>(await state()).zoom>prior+.4);
    }
    const closeMoving=await state();
    assert.ok(closeMoving.zoom>=14.4 && closeMoving.scale>start.scale*3.4);
    await sleep(2500);await currentTerrain(b);
    assert.equal((await state()).playing,true);
    assert.ok(Math.abs((await state()).zoom-closeMoving.zoom)<.001);
    await currentTerrain(b);
    const near=await state();
    await screenshot(b,`moving-zoom-${width}-controls`);
    const evidence=await b.js(`zoomEvidence.dispose();({...zoomEvidence,dispose:undefined})`);
    assert.equal(evidence.hidden,0);
    assert.ok(evidence.frames.length>100);
    assert.ok(evidence.frames.filter(p=>p.playing && p.zoom>13).length>60);
    assert.ok(evidence.proofs.filter(p=>p.ok && p.mode==='follow' && p.road && p.clear).length>10);
    assert.ok(evidence.inputs.filter(e=>e.type==='wheel' && e.trusted && e.target==='CANVAS').length===5);
    assert.ok(evidence.inputs.some(e=>e.type==='keydown' && e.trusted && e.target==='CANVAS'));
    const invalid=evidence.frames.filter(p=>!Number.isFinite(p.zoom) || p.zoom<10 || p.zoom>16 || Math.abs(p.pitch-start.pitch)>1e-8);
    assert.deepEqual(invalid,[],'Finite bounded zoom and unchanged pitch on every rendered frame');
    await pointer('play');const paused=await state();
    await sleep(300);assert.equal((await state()).distance,paused.distance);
    await pointer('play');await sleep(350);
    assert.ok(Math.abs((await state()).zoom-near.zoom)<.001);
    // Deliberate pan detaches the camera, not the ride clock.
    await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
    for(let i=1;i<=8;i++) {
      await b.cmd('Input.dispatchMouseEvent',{type:'mouseMoved',x:x-i*8,y,button:'left',buttons:1});await sleep(30);
    }
    await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:x-64,y,button:'left',clickCount:1});
    await until(()=>b.js(`!document.getElementById('return-rider').hidden`));
    assert.equal((await state()).playing,true);
    await currentTerrain(b);
    assert.match(await b.js(`document.getElementById('terrain-status').textContent`),/Manual/);
    await pointer('return-rider');
    await until(async()=>Math.abs((await state()).zoom-near.zoom)<.001);
    assert.ok(Math.abs((await state()).zoom-near.zoom)<.001);
    assert.equal((await state()).playing,true);
    await pointer('play');
    await currentTerrain(b);
    // Source resolution stays fixed even at the finite closer bound.
    // Cover the entire 10..16 range plus fractional native zoom, not an
    // assumed integer starting point after the SDK's terrain adjustment.
    for(let i=0;i<16;i++) {
      if(await b.js(`document.getElementById('zoom-nearer').disabled`))break;
      const prior=(await state()).zoom;
      await pointer('zoom-nearer');
      await until(async()=>(await state()).zoom>prior+.001);
    }
    assert.ok(Math.abs((await state()).zoom-16)<.001,'Actual terrain-adjusted maximum zoom');
    assert.equal(await b.js(`document.getElementById('zoom-nearer').disabled`),true);
    await currentTerrain(b);
    const budget=await b.js(`({requests:Number(document.getElementById('terrain').dataset.requests),
      satellite:observedTerrain.getSource('satellite').maxzoom,dem:observedTerrain.getSource('rider-dem').maxzoom})`);
    assert.ok(budget.requests<=60000);assert.ok(budget.satellite>=18);assert.equal(budget.dem,14);
    await screenshot(b,`moving-zoom-${width}-bound`);
    await pointer('profile-toggle');
    await b.js(`document.getElementById('player-profile').focus()`);
    await b.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
    await b.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
    await pointer('profile-close');
    await sleep(250);
    await screenshot(b,`moving-zoom-${width}-seek`);
    t.diagnostic(JSON.stringify({seekProof:await b.js(`(()=>{
      const m=observedTerrain,rider=m._markers.find(m=>m.getElement().classList.contains('route-rider')).getLngLat();
      const p=m.project(rider),line=m.getSource('route')._data.geometry.coordinates;
      return {proof:JSON.parse(document.getElementById('terrain').dataset.frame||'{}'),
        zoom:m.getZoom(),vertices:line.length,
        approximatePointFeatures:m.queryRenderedFeatures([[p.x-8,p.y-8],[p.x+8,p.y+8]],{layers:['route']}).length,
        renderedRoadFeatures:m.queryRenderedFeatures({layers:['route']}).length};
    })()`)}));
    await currentTerrain(b);
    assert.ok(Math.abs((await state()).zoom-16)<.001,'Seek retains camera distance');
    await select(b,'player-route','rwgps-57873112');await ready(b);await currentTerrain(b);
    assert.equal((await state()).zoom,12.6,'New route resets distance');
    await pointer('tools-toggle');await click(b,'offline');
    assert.equal(await b.js(`document.getElementById('zoom-nearer').disabled && document.getElementById('zoom-farther').disabled`),true);
    assert.match(await b.js(`document.getElementById('zoom-help').textContent`),/requires online terrain/);
    assert.equal(await b.js(`document.querySelectorAll('#terrain canvas').length`),0);
    await pointer('tools-close');
    await pointer('back');
    assert.deepEqual(b.exceptions,[]);
    t.diagnostic(JSON.stringify({width,wheelZoom:wheel.zoom,heldZoom:held.zoom,actualRate:rate,
      immediateZoom:intentAt.zoom,appliedFarZoom:far.zoom,appliedWaitMs:far.at-intentAt.at,
      selectedRate:held.rate,closeMovingZoom:closeMoving.zoom,renderFrames:evidence.frames.length,
      validProofs:evidence.proofs.filter(p=>p.ok).length,budget}));
  }
});
async function screenshot(b,name) {
  const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
  if (!dir) return;
  await mkdir(dir,{recursive:true});
  const {data}=await b.cmd('Page.captureScreenshot',{format:'png'});
  await writeFile(join(dir,name+'.png'),Buffer.from(data,'base64'));
}

test('built Details keyboard entry: Space, Tab, seek, Escape and Close preserve focus ownership',async t=>{
  const f=await fixture(t);
  for(const [width,height,textSize] of [[1440,900,'100%'],[375,812,'100%'],[375,812,'200%']])
    await t.test(`${width}px / ${textSize}`,async()=>{
      const b=await f.chrome();
      await b.cmd('Page.enable');
      await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      await b.cmd('Page.navigate',{url:f.base+'?terrain=off'});await ready(b);await click(b,'fly');
      await b.js(`document.documentElement.style.fontSize=${JSON.stringify(textSize)};
        document.getElementById('profile-details-toggle').focus()`);
      const key=async(key,code,virtual,modifiers=0)=>{
        for(const type of ['keyDown','keyUp'])
          await b.cmd('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:virtual,modifiers});
      };
      const focus=()=>b.js(`({
        id:document.activeElement.id,inside:document.getElementById('profile-details').contains(document.activeElement),
        open:!document.getElementById('profile-details').hidden,
        expanded:document.getElementById('profile-details-toggle').getAttribute('aria-expanded'),
        profile:!document.getElementById('profile-panel').hidden,
        distance:Number(document.getElementById('cockpit').dataset.distance)
      })`);
      const initial=await focus();
      assert.equal(initial.id,'profile-details-toggle');
      // No focus() call on an interior element: exercise the actual opener.
      await key(' ','Space',32);
      let s=await focus();
      assert.equal(s.open,true);assert.equal(s.expanded,'true');
      assert.equal(s.id,'profile-details-close','Opening transfers keyboard entry to the sheet');
      await key('Tab','Tab',9);s=await focus();
      assert.equal(s.open,true);assert.equal(s.inside,true);assert.equal(s.id,'seek');
      await key('ArrowRight','ArrowRight',39);
      s=await focus();assert.equal(s.distance,initial.distance+250);assert.equal(s.open,true);
      await key('Tab','Tab',9,8);s=await focus();
      assert.equal(s.open,true);assert.equal(s.inside,true);assert.equal(s.id,'profile-details-close');
      await screenshot(b,`details-keyboard-${width}-${textSize.replace('%','')}-inside`);
      await key('Escape','Escape',27);s=await focus();
      assert.equal(s.open,false);assert.equal(s.profile,true);assert.equal(s.expanded,'false');
      assert.equal(s.id,'profile-details-toggle','Escape returns to the opener without collapsing the profile');
      await key(' ','Space',32);
      assert.equal((await focus()).id,'profile-details-close');
      await key(' ','Space',32);s=await focus();
      assert.equal(s.open,false);assert.equal(s.id,'profile-details-toggle','Keyboard Close returns to the opener');
      await key(' ','Space',32);
      await key('Tab','Tab',9,8);s=await focus(); // Shift+Tab leaves the non-modal sheet.
      assert.equal(s.id,'player-profile');assert.equal(s.open,false);
      assert.equal(s.expanded,'false','Leaving dismisses without stealing the newly chosen focus');
      assert.deepEqual(b.exceptions,[]);
    });
});

test('built journey HUD: paired API values and actual desktop/phone motion',async t=>{
  const f=await fixture(t,{layoutBaseline:process.env.RIDE_LAYOUT_BASELINE,
    appBaseline:process.env.RIDE_LAYOUT_BASELINE,cameraBaseline:process.env.RIDE_LAYOUT_BASELINE});
  for (const [width,height,terrain] of [[1440,900,true],[375,812,true],[320,740,false]]) {
    const b=await f.chrome();
    await b.cmd('Page.enable');
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await b.cmd('Page.navigate',{url:f.base+(terrain?'':'?terrain=off')});await ready(b);
    const tap=async(selector,fraction=.5)=>{
      await b.js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);
      const r=await b.js(`(()=>{
        const el=document.querySelector(${JSON.stringify(selector)}),r=el.getBoundingClientRect();
        const x=r.x+r.width*${fraction},y=r.y+r.height/2;
        return {x,y,width:r.width,height:r.height,hit:el.contains(document.elementFromPoint(x,y))};
      })()`);
      if(!r.hit) {
        await screenshot(b,`hjz-hud-failed-${width}`);
        r.at=await b.js(`document.elementFromPoint(${r.x},${r.y})?.outerHTML.slice(0,200)`);
        r.layout=await b.js(`({
          status:document.getElementById('terrain-status').textContent,
          proof:document.getElementById('terrain').dataset.frame,
          boxes:['journey-scroll','player-profile','player-map','terrain'].map(id=>{
            const e=document.getElementById(id);return {id,rect:e.getBoundingClientRect().toJSON(),
              client:e.clientHeight,scroll:e.scrollHeight,top:e.scrollTop,padding:getComputedStyle(e).padding};
          })
        })`);
      }
      assert.ok(r.hit&&r.width>=44&&r.height>=44,JSON.stringify({selector,...r}));
      for(const type of ['mousePressed','mouseReleased'])
        await b.cmd('Input.dispatchMouseEvent',{type,x:r.x,y:r.y,button:'left',clickCount:1});
    };
    await tap('#fly');
    if(terrain)await currentTerrain(b);
    const app=[...f.files.keys()].find(p=>/^js\/rider-home\./.test(p));
    await b.js(`import(${JSON.stringify(f.base+app)}).then(m=>window.hudProgress=m.currentRouteProgress)`);
    await until(()=>b.js(`!!window.hudProgress`));
    const state=()=>b.js(`({
      p:hudProgress(),values:['journey-distance','journey-distance-left','journey-time','journey-time-left','journey-ascent','journey-ascent-left'].map(id=>document.getElementById(id).textContent),
      basis:document.getElementById('journey-basis').textContent,
      bar:document.querySelector('.playbar').getBoundingClientRect().toJSON(),
      work:document.getElementById('cockpit').dataset.work
    })`);
    const check=async()=>{
      const s=await state(),p=s.p;
      const number=(n,d=0)=>Number.isFinite(n)?n.toLocaleString('en-GB',{minimumFractionDigits:d,maximumFractionDigits:d,useGrouping:false}):'—';
      const time=n=>Number.isFinite(n)?`${Math.floor(n/3600)}:${String(Math.floor(n/60)%60).padStart(2,'0')}`:'—';
      assert.deepEqual(s.values,[number(p.distance.coveredKm,1),number(p.distance.remainingKm,1),
        time(p.time.elapsedSeconds),time(p.time.remainingSeconds),number(p.ascent.completedM),number(p.ascent.remainingM)]);
      assert.equal(await b.js(`document.querySelector('.journey-metrics').getAttribute('aria-live')`),'off');
      return s;
    };
    assert.equal(await b.js(`document.getElementById('tools-panel').hidden && !document.getElementById('experiment-panel')`),true);
    await tap('#player-profile',.2);
    let s=await check();
    const before=await check();
    await tap('#play');await sleep(1400);
    await screenshot(b,`nvn11-${width}-playing`);
    // The six text values are deliberately 10 Hz, not animated counters.
    // Exact API equality is checked at each paused/seek boundary.
    const moving=await state();
    assert.ok(moving.p.distanceM>before.p.distanceM);
    assert.equal(moving.bar.y,before.bar.y,'Playback and notices must not shift controls');
    await sleep(1000);await screenshot(b,`nvn11-${width}-moving-later`);
    await tap('#play');
    s=await check();
    const position=await b.js(`({
      map:Number(document.getElementById('cockpit').dataset.distance),
      dot:Number(document.getElementById('profile-dot').getAttribute('cx')),
      clip:Number(document.getElementById('profile-completed').getAttribute('width')),
      total:hudProgress().distance.totalKm*1000,
      marker:[...document.querySelectorAll('.route-rider')].map(el=>el.getBoundingClientRect().toJSON()),
      hud:document.getElementById('journey-hud').getBoundingClientRect().toJSON()
    })`);
    assert.equal(position.dot,position.clip);
    assert.ok(Math.abs(position.dot-position.map/position.total*640)<1e-8);
    if(terrain) {
      await currentTerrain(b);
      assert.ok(position.marker.length);
      assert.ok(position.marker.every(r=>r.bottom<position.hud.top || r.right<position.hud.left || r.left>position.hud.right),
        'HUD must not cover the presented marker: '+JSON.stringify(position));
    }
    await tap('#player-profile',.99);await check();
    for(const key of ['End','Home']) {
      for(const type of ['keyDown','keyUp'])await b.cmd('Input.dispatchKeyEvent',{type,key});
      const end=await check();
      if(key==='End')assert.deepEqual([end.p.distance.remainingKm,end.p.ascent.remainingM,end.p.time.remainingSeconds],[0,0,0]);
    }
    await tap('#player-profile',.2);
    await b.js(`document.documentElement.style.fontSize='200%'`);
    if(terrain)await currentTerrain(b);
    await tap('#player-profile',.2);await check();
    await screenshot(b,`nvn11-${width}-text200`);
    const layout=await b.js(`({
      width:document.getElementById('player').scrollWidth,
      metrics:[...document.querySelectorAll('.journey-metrics>div,.journey-metrics strong,.journey-metrics p')].map(el=>({
        rect:el.getBoundingClientRect().toJSON(),scroll:el.scrollWidth,client:el.clientWidth})),
      hud:document.getElementById('journey-hud').getBoundingClientRect().toJSON()
    })`);
    assert.equal(layout.width,width);
    assert.ok(layout.metrics.every(e=>e.rect.left>=0&&e.rect.right<=width&&e.scroll<=e.client+1),JSON.stringify(layout));
    await tap('#tools-toggle');
    await tap('#rider-mass');
    await screenshot(b,`nvn11-${width}-text200-options`);
    await tap('#tools-close');
    assert.equal(await b.js(`document.activeElement.id`),'tools-toggle');
    assert.deepEqual(b.exceptions,[]);
    t.diagnostic(JSON.stringify({width,terrain,before:before.p.distanceM,moving:moving.p.distanceM,position,layout}));
  }
});

// Read the real WebGL route underneath the DOM bob, not a projected polyline
// or queryRenderedFeatures hitbox. Distances are CSS pixels to opaque route ink.
function observeBobPixels({compositionFrames=true,onComposition=()=>{}}={}) {
  const m=window.observedTerrain,el=document.getElementById('terrain');
  window.bobPixels??=[];
  window.bobCompositions??=[];
  // Rasterize the actual bound SVG path with its screen CTM and computed
  // non-scaling stroke, separately from its opaque marker. The live DOM is
  // never hidden/changed for measurement; composed screenshots verify it too.
  function outlinePixels() {
    const svg=document.getElementById('player-map'),dot=document.getElementById('outline-rider');
    if(!dot)return null;
    const r=dot.getBoundingClientRect(),center={x:r.x+r.width/2,y:r.y+r.height/2};
    const canvas=document.createElement('canvas');canvas.width=canvas.height=48;
    const ctx=canvas.getContext('2d'),left=Math.floor(center.x)-24,top=Math.floor(center.y)-24;
    for(const path of svg.querySelectorAll('.track,.section-track')) {
      if(!path.getAttribute('d'))continue;
      const matrix=path.getScreenCTM(),style=getComputedStyle(path),p=new Path2D();
      p.addPath(new Path2D(path.getAttribute('d')),new DOMMatrix([
        matrix.a,matrix.b,matrix.c,matrix.d,matrix.e-left,matrix.f-top]));
      ctx.strokeStyle=style.stroke;ctx.lineWidth=parseFloat(style.strokeWidth);
      ctx.lineCap=style.strokeLinecap;ctx.lineJoin=style.strokeLinejoin;ctx.stroke(p);
    }
    const pixels=ctx.getImageData(0,0,48,48).data;let inkDistance=Infinity;
    for(let y=0;y<48;y++)for(let x=0;x<48;x++)
      if(pixels[(y*48+x)*4+3]>=253)inkDistance=Math.min(inkDistance,
        Math.hypot(left+x+.5-center.x,top+y+.5-center.y));
    const hit=document.elementFromPoint(center.x,center.y);
    return {center,inkDistance:Number.isFinite(inkDistance)?inkDistance:null,
      visible:hit===dot||dot.contains(hit),distanceM:Number(dot.dataset.distance),geometry:svg.dataset.geometry};
  }
  function composition(phase) {
    const profileDistance=Number(document.getElementById('cockpit').dataset.distance);
    const terrain=getComputedStyle(el).visibility==='visible';
    const fallback=outlinePixels();
    let sample;
    if(!fallback) {
      sample={surface:'loading',visible:false,loading:/Loading selected route/.test(
        document.getElementById('terrain-status').textContent),staleTerrain:terrain};
    } else if(!terrain)sample={surface:'outline',...fallback,profileDistance};
    else {
      const dot=m._markers.find(m=>m.getElement().classList.contains('route-rider'))?.getElement();
      const r=dot?.getBoundingClientRect(),center=r?{x:r.x+r.width/2,y:r.y+r.height/2}:null;
      const hit=center?document.elementFromPoint(center.x,center.y):null;
      const draw=window.bobLastDraw;
      sample={surface:'terrain',center,profileDistance,distanceM:Number(el.dataset.distance),
        markerHidden:!!dot&&getComputedStyle(dot).visibility==='hidden',
        visible:!!dot&&getComputedStyle(dot).opacity==='1'&&(hit===dot||dot.contains(hit)),
        hit:hit?.id||hit?.getAttribute('class'),opacity:dot&&getComputedStyle(dot).opacity,
        inkDistance:center&&draw?.pixels.length?Math.min(...draw.pixels.map(p=>Math.hypot(p.x-center.x,p.y-center.y))):null,
        drawnRoute:draw?.route,drawnSequence:draw?.sequence,sequence:JSON.parse(el.dataset.pose||'{}').sequence};
    }
    const canvas=m.getCanvas(),canvasStyle=canvas&&getComputedStyle(canvas);
    const value={at:performance.now(),phase,label:window.bobLabel,
      canvasVisible:!!canvas?.isConnected&&canvasStyle.visibility==='visible'&&canvasStyle.opacity==='1',
      svgVisible:getComputedStyle(document.getElementById('player-map')).visibility==='visible',
      requests:Number(el.dataset.requests),
      route:document.getElementById('player-route').value,...sample};
    bobCompositions.push(value);
    onComposition(value);
    if(bobCompositions.length>20000)throw Error('Composition evidence budget exceeded');
    return value;
  }
  window.sampleBobComposition=composition;
  if(compositionFrames&&!window.bobCompositionInstalled) {
    window.bobCompositionInstalled=true;
    const raf=window.requestAnimationFrame;
    window.requestAnimationFrame=function(fn){return raf.call(window,t=>{
      try{return fn(t);}finally{composition('after-raf-callback');}
    });};
  }
  window.bobMaps??=new WeakSet();
  if(bobMaps.has(m))return;
  bobMaps.add(m);
  m.on('render',()=>{
    const marker=m._markers.find(m=>m.getElement().classList.contains('route-rider'));
    if(!marker){composition('native-render-no-marker');return;}
    const box=el.getBoundingClientRect(),dot=marker.getElement().getBoundingClientRect();
    const center={x:dot.x+dot.width/2-box.x,y:dot.y+dot.height/2-box.y};
    const canvas=m.getCanvas(),gl=m.painter.context.gl,sx=canvas.width/box.width,sy=canvas.height/box.height;
    const left=Math.max(0,Math.floor((center.x-48)*sx)),bottom=Math.max(0,Math.floor((box.height-center.y-48)*sy));
    const w=Math.min(canvas.width-left,Math.ceil(96*sx)),h=Math.min(canvas.height-bottom,Math.ceil(96*sy));
    if(w<=0||h<=0)return;
    const pixels=new Uint8Array(w*h*4),previous=gl.getParameter(gl.FRAMEBUFFER_BINDING);
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.readPixels(left,bottom,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    } finally {gl.bindFramebuffer(gl.FRAMEBUFFER,previous);}
    let inkDistance=Infinity,nearest,inkPixels=[];
    for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
      const i=(y*w+x)*4;
      if(pixels[i]<253||pixels[i+3]<253||
        !(Math.abs(pixels[i+1]-147)<=2&&Math.abs(pixels[i+2]-46)<=2||
          Math.abs(pixels[i+1]-216)<=2&&Math.abs(pixels[i+2]-140)<=2))continue;
      const point={x:(left+x+.5)/sx,y:box.height-(bottom+y+.5)/sy};
      inkPixels.push({x:point.x+box.x,y:point.y+box.y});
      const d=Math.hypot(point.x-center.x,point.y-center.y);
      if(d<inkDistance){inkDistance=d;nearest=point;}
    }
    const gps=marker.getLngLat(),projected=m.project(gps);
    const distanceM=Number(el.dataset.distance);
    window.bobLastDraw={pixels:inkPixels,route:document.getElementById('player-route').value,
      sequence:JSON.parse(el.dataset.pose||'{}').sequence};
    const displayed=composition('native-render');
    bobPixels.push({at:performance.now(),label:window.bobLabel,center,nearest,inkDistance,
      displayed,
      projectionGap:Math.hypot(projected.x-center.x,projected.y-center.y),
      distanceM,profileDistance:Number(document.getElementById('cockpit').dataset.distance),
      gps,zoom:m.getZoom(),pitch:m.getPitch(),terrain:m.queryTerrainElevation(gps),
      route:document.getElementById('player-route').value,
      visible:getComputedStyle(marker.getElement()).visibility==='visible'&&getComputedStyle(marker.getElement()).opacity==='1',
      visibility:JSON.parse(el.dataset.visibility||'{}'),
      routeSourceLoaded:m.isSourceLoaded(m.getLayer('route').source),
      proof:JSON.parse(el.dataset.frame||'{}'),transition:el.dataset.transition,
      centerRGB:Array.from(pixels.slice((Math.floor(h/2)*w+Math.floor(w/2))*4,(Math.floor(h/2)*w+Math.floor(w/2))*4+4))});
    if(bobPixels.length>10000)bobPixels.shift();
  });
}

// Controlled scheduling, real timestamps, SDK tasks, DOM, worker and GPU.
// Sample after the complete batch/microtasks separately from raw render events.
function orderedTerrainRAF(ownerLast) {
  const native=requestAnimationFrame.bind(window),cancel=cancelAnimationFrame.bind(window);
  let id=0,pump;const callbacks=new Map();
  window.qualificationOrders=[];
  window.requestAnimationFrame=fn=>{
    const key=++id,owner=/rider-home\.|route-terrain-view\./.test(new Error().stack.split('\n')[2]);
    callbacks.set(key,{fn,owner});
    if(!pump)pump=native(now=>{
      pump=undefined;
      const batch=[...callbacks].sort((a,b)=>(ownerLast?1:-1)*(a[1].owner-b[1].owner));
      if(batch.some(([,c])=>c.owner)&&batch.some(([,c])=>!c.owner))
        qualificationOrders.push(batch.map(([,c])=>c.owner?'owner':'sdk'));
      for(const [key,c]of batch)if(callbacks.delete(key))c.fn(now);
      queueMicrotask(()=>window.sampleBobComposition?.('batch-composition'));
    });
    return key;
  };
  window.cancelAnimationFrame=key=>{
    callbacks.delete(key);
    if(!callbacks.size&&pump){cancel(pump);pump=undefined;}
  };
}

async function composedTerrainPaint(b,name) {
  const {data}=await b.cmd('Page.captureScreenshot',{format:'png'});
  const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
  if(dir) {
    await mkdir(dir,{recursive:true});
    await writeFile(join(dir,name+'.png'),Buffer.from(data,'base64'));
  }
  // Decode browser compositor output, not canvas.toDataURL (which could read
  // a hidden canvas). A broad road-free patch distinguishes imagery from the
  // flat SVG background even when the marker is deliberately absent.
  const result=await b.cmd('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`
    new Promise((resolve,reject)=>{
      const image=new Image();image.onerror=reject;image.onload=()=>{
        const c=document.createElement('canvas');c.width=image.width;c.height=image.height;
        const ctx=c.getContext('2d');ctx.drawImage(image,0,0);
        const r=document.getElementById('terrain').getBoundingClientRect();
        const sx=image.width/innerWidth,sy=image.height/innerHeight;
        const p=ctx.getImageData(Math.floor((r.x+r.width*.6)*sx),
          Math.floor((r.y+r.height*.4)*sy),Math.floor(100*sx),Math.floor(60*sy)).data;
        const colours=new Set();for(let i=0;i<p.length;i+=4)
          colours.add(p[i]+','+p[i+1]+','+p[i+2]);
        resolve({colours:colours.size,width:image.width,height:image.height});
      };image.src='data:image/png;base64,${data}';
    })`});
  assert.ok(!result.exceptionDetails);
  return result.result.value;
}

for(const baseline of [true,false])for(const ownerLast of [false,true])
test(`built architecture ${baseline?'original-cb4af63':'current'} ${ownerLast?'sdk-first':'owner-first'}: composed surface, native ink and liveness`,async t=>{
  const f=await fixture(t,{architectureBaseline:baseline?'cb4af63':undefined}),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:1081,height:588,deviceScaleFactor:2.5,mobile:false});
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    (${orderedTerrainRAF.toString()})(${ownerLast});
    window.qualificationMaps=[];
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){
        const m=window.observedTerrain=new T(...args);qualificationMaps.push(m);return m;
      }});
    }});`});
  await b.cmd('Page.navigate',{url:f.base+'?route=rwgps-57874024'});
  await ready(b);await click(b,'fly');await currentTerrain(b);
  await seek(b,210);await currentTerrain(b);
  await b.js(`(${observeBobPixels.toString()})({compositionFrames:false});
    window.qualificationCanvas=observedTerrain.getCanvas();
    window.qualificationSources=['satellite','rider-dem','sat-cover'].map(id=>observedTerrain.getSource(id));
    window.qualificationMutations=[];
    const el=document.getElementById('terrain');
    new MutationObserver(records=>qualificationMutations.push(...records.map(r=>({
      name:r.attributeName,old:r.oldValue,value:r.target.getAttribute(r.attributeName),
      canvas:getComputedStyle(qualificationCanvas).visibility,
      svg:getComputedStyle(document.getElementById('player-map')).visibility
    })))).observe(el,{attributes:true,attributeOldValue:true,attributeFilter:['style','data-surface']});
    observedTerrain.triggerRepaint();`);
  await until(()=>b.js('!!window.bobLastDraw'));
  const painted=[];
  for(let i=0;i<3;i++) {
    // Actual DOM displacement, not a forged verdict or altered colour buffer.
    await b.js(`window.bobLabel='negative-${i}';
      document.querySelector('.route-rider').style.translate='30px 0';
      observedTerrain.triggerRepaint();`);
    await sleep(650);
    const negative=await b.js(`({canvas:getComputedStyle(qualificationCanvas).visibility,
      marker:getComputedStyle(document.querySelector('.route-rider')).visibility,
      status:document.getElementById('terrain-status').textContent})`);
    if(!baseline) {
      assert.equal(negative.canvas,'visible');assert.equal(negative.marker,'hidden');
      assert.equal(negative.status,'Updating position');
    }
    painted.push(await composedTerrainPaint(b,
      `architecture-${baseline?'original':'current'}-${ownerLast?'sdk':'owner'}-pending-${i}`));
    if(!baseline)assert.ok(painted.at(-1).colours>200,
      'Actual composed image retains terrain detail while the marker is pending');
    await b.js(`window.bobLabel='positive-${i}';
      document.querySelector('.route-rider').style.translate='none';observedTerrain.triggerRepaint();`);
    await currentTerrain(b);await sleep(250);
  }
  await b.js(`window.bobLabel='playback';window.qualificationOrders=[];`);
  await click(b,'play');await sleep(2400);await click(b,'play');await currentTerrain(b);
  await screenshot(b,`architecture-${baseline?'original':'current'}-${ownerLast?'sdk':'owner'}-recovered`);
  const evidence=await b.js(`({samples:bobCompositions,raw:bobPixels,orders:qualificationOrders,
    mutations:qualificationMutations,maps:qualificationMaps.length,
    sameCanvas:qualificationCanvas===observedTerrain.getCanvas(),
    sameSources:['satellite','rider-dem','sat-cover'].every((id,i)=>observedTerrain.getSource(id)===qualificationSources[i]),
    requests:Number(document.getElementById('terrain').dataset.requests),
    browser:navigator.userAgent,
    renderer:(()=>{
      const gl=observedTerrain.painter.context.gl,extension=gl.getExtension('WEBGL_debug_renderer_info');
      return gl.getParameter(extension?extension.UNMASKED_RENDERER_WEBGL:gl.RENDERER);
    })()})`);
  const samples=evidence.samples.filter(s=>s.phase==='batch-composition');
  const outlines=samples.filter(s=>s.surface==='outline'),live=samples.filter(s=>s.surface==='terrain'&&s.visible);
  const summary={baseline,ownerLast,compositions:samples.length,outlines:outlines.length,live:live.length,
    rawMissingInk:evidence.raw.filter(s=>s.inkDistance===null||s.inkDistance>1.5).length,
    maxExposedInk:Math.max(...live.map(s=>s.inkDistance??Infinity)),orders:evidence.orders.length};
  t.diagnostic(JSON.stringify(summary));
  const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
  if(dir)await writeFile(join(dir,`architecture-${baseline?'original':'current'}-${ownerLast?'sdk':'owner'}.json`),
    JSON.stringify({summary,painted,...evidence},null,2));
  assert.ok(evidence.orders.length>10,'Both callback kinds really ran in controlled batches');
  assert.ok(evidence.orders.every(batch=>ownerLast?
    batch.lastIndexOf('sdk')<batch.indexOf('owner'):batch.lastIndexOf('owner')<batch.indexOf('sdk')));
  assert.ok(live.length>20,'Positive native liveness; permanent hiding/2D cannot pass');
  assert.equal(evidence.maps,1);assert.ok(evidence.sameCanvas&&evidence.sameSources);
  assert.ok(evidence.requests>0&&evidence.requests<=60000);
  assert.ok(samples.every((s,i)=>!i||s.requests>=samples[i-1].requests),'Lifetime request budget never resets');
  if(baseline) {
    assert.ok(outlines.length>5,'Original per-frame surface switching is actually composed');
    assert.ok(evidence.mutations.filter(s=>s.name==='data-surface'&&s.old!==s.value).length>5);
    assert.ok(samples.some((s,i)=>i&&s.surface!==samples[i-1].surface),'Actual terrain/outline oscillation');
  } else {
    assert.equal(outlines.length,0,'Healthy canvas never hands off to SVG');
    assert.ok(samples.every(s=>s.canvasVisible&&!s.svgVisible&&s.surface==='terrain'));
    assert.equal(evidence.mutations.filter(s=>s.name==='data-surface'&&s.old!==s.value).length,0,
      'Ignore same-value attribute writes, not genuine handoffs');
    for(let i=0;i<3;i++)assert.ok(live.some(s=>s.label===`positive-${i}`),'Every pending interval recovers');
    assert.ok(samples.every(s=>s.markerHidden ||
      s.visible&&s.inkDistance!==null&&s.inkDistance<=1.5&&
      s.distanceM===s.profileDistance&&s.drawnRoute===s.route),
      'Every exposed composition has exact current distance/identity and native colour ink <=1.5 CSSpx');
    const moving=live.filter(s=>s.label==='playback');
    assert.ok(moving.length>20&&moving.at(-1).distanceM>moving[0].distanceM);
  }
  assert.deepEqual(b.exceptions,[]);
});

test('built settled opacity: delayed SDK CSS hides pending marker without a draw; fresh-only recovery',async t=>{
  const {b}=await ownerTerrainFixture(t);
  await click(b,'fly');await currentTerrain(b);await seek(b,210);await currentTerrain(b);
  await sleep(5000);
  await b.js(`(${observeBobPixels.toString()})({compositionFrames:false});
    window.opacityRenders=0;observedTerrain.on('render',()=>opacityRenders++);
    window.opacityMarker=observedTerrain._markers.find(m=>m.getElement().classList.contains('route-rider'));
    window.opacityBehind=opacityMarker._behindTerrain;
    window.opacityRepaint=observedTerrain.triggerRepaint;
    observedTerrain.triggerRepaint=()=>observedTerrain;
    window.opacityDistance=owner.distance;window.opacitySamples=[];
    opacityMarker._behindTerrain=()=>true;opacityMarker._evaluateOpacity();`);
  for(const delay of [30,50,70,100]) {
    await sleep(delay);
    await b.js(`opacitySamples.push({target:opacityMarker.getElement().style.opacity,
      computed:getComputedStyle(opacityMarker.getElement()).opacity,
      visibility:getComputedStyle(opacityMarker.getElement()).visibility,renders:opacityRenders,
      canvas:getComputedStyle(observedTerrain.getCanvas()).visibility});`);
  }
  const fading=await b.js('opacitySamples');
  assert.ok(fading.every(s=>Number(s.target)===.2&&s.visibility==='hidden'&&s.renders===0&&s.canvas==='visible'));
  assert.ok(fading.some(s=>Number(s.computed)>.2&&Number(s.computed)<1),'Actual CSS transition sampled');
  await b.js(`opacityMarker._behindTerrain=opacityBehind;opacityMarker._evaluateOpacity();`);
  await sleep(250);
  assert.equal(await b.js('getComputedStyle(opacityMarker.getElement()).opacity'),'1');
  assert.equal(await b.js('opacityMarker.getElement().style.visibility'),'hidden');
  assert.equal(await b.js('opacityRenders'),0);
  await b.js(`observedTerrain.triggerRepaint=opacityRepaint;observedTerrain.triggerRepaint();`);
  await currentTerrain(b);
  assert.equal(await b.js('owner.distance===opacityDistance'),true);
  const live=await b.js('bobCompositions.filter(s=>s.visible)');
  assert.ok(live.length&&live.every(s=>s.inkDistance!==null&&s.inkDistance<=1.5&&s.distanceM===s.profileDistance));
  t.diagnostic(JSON.stringify({fading,freshRecovery:live.length}));
  assert.deepEqual(b.exceptions,[]);
});

test('built qualification transitions: rapid views, fractional DPR resize, manual Return and one position',async t=>{
  const {b}=await ownerTerrainFixture(t);
  await click(b,'fly');await currentTerrain(b);await seek(b,210);await currentTerrain(b);
  await b.js(`(${observeBobPixels.toString()})({compositionFrames:false});
    observedTerrain.triggerRepaint();window.transitionMap=observedTerrain;void 0;`);
  await until(()=>b.js('!!window.bobLastDraw'));
  await b.js(`(${observeBobPixels.toString()})();window.bobLabel='rapid';`);
  await click(b,'play');
  for(const view of ['side','chase','cinematic','aerial']) {
    await click(b,'view-'+view);await sleep(90);
    await click(b,'zoom-farther');await sleep(90);
  }
  await currentTerrain(b);await click(b,'play');
  const distance=await b.js('owner.distance');
  for(const [width,height,dpr] of [[1081,588,2.5],[375,812,1.25],[1280,800,1]]) {
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:dpr,mobile:false});
    await currentTerrain(b);await sleep(150);
    assert.equal(await b.js('owner.distance'),distance);
    assert.equal(await b.js('devicePixelRatio'),dpr);
    await screenshot(b,`qualification-resize-${width}-${dpr}`);
  }
  const samples=await b.js('bobCompositions'),live=samples.filter(s=>s.visible);
  assert.ok(live.length>10);
  assert.ok(samples.every(s=>s.surface==='terrain'&&s.canvasVisible&&!s.svgVisible));
  assert.ok(samples.every(s=>s.markerHidden||s.visible&&s.inkDistance!==null&&s.inkDistance<=1.5&&
    s.distanceM===s.profileDistance&&s.drawnRoute===s.route),'Rapid views and resizes retain exposed-marker truth');
  await b.js(`observedTerrain.getCanvas().focus()`);
  for(const type of ['keyDown','keyUp'])await b.cmd('Input.dispatchKeyEvent',{
    type,key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  await until(()=>b.js(`!document.getElementById('return-rider').hidden`));
  assert.equal(await b.js('owner.terrainHandle.presentation.marker'),'unavailable');
  await directPointer(b,'return-rider');await currentTerrain(b);
  assert.equal(await b.js('owner.distance'),distance);
  assert.equal(await b.js('ownerMaps.length===1&&observedTerrain===transitionMap'),true);
  assert.equal(await b.js('ownerRemovals'),0);
  const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
  if(dir)await writeFile(join(dir,'qualification-transitions.json'),JSON.stringify({samples},null,2));
  t.diagnostic(JSON.stringify({compositions:samples.length,live:live.length,
    maxExposedInk:Math.max(...live.map(s=>s.inkDistance)),distance}));
  assert.deepEqual(b.exceptions,[]);
});

test('built chase handoff 1081 DPR2.5: current native playback without recurring surface rejection',async t=>{
  const f=await fixture(t,{cameraBaseline:process.env.RIDE_CAMERA_BASELINE}),
    b=await f.chrome(undefined,{headless:!process.env.PUI_HEADFUL});
  // Capture the rejecting call site/current evidence, NOT the previous
  // throttled diagnostic proof. Instrument only this owned in-memory build.
  const path=[...f.files.keys()].find(p=>/^js\/route-terrain-view\./.test(p));
  let adapter=f.files.get(path).toString();
  const signature='function surface(terrain,reason,decision) {';
  assert.ok(adapter.includes(signature),'Handoff instrumentation must match the actual adapter');
  adapter=adapter.replace(signature,signature+'\n'+`
    if(window.handoffTrace && container.dataset.surface!==(terrain?'terrain':'outline')) {
      const box=container.getBoundingClientRect(),dot=beacon.getBoundingClientRect();
      const x=dot.left+dot.width/2-box.left,y=dot.top+dot.height/2-box.top;
      const wide=window.bobLastDraw?.pixels??[];
      const distance=pixels=>pixels.length?Math.min(...pixels.map(p=>Math.hypot(p.x-x,p.y-y))):null;
      handoffTrace.push({at:performance.now(),terrain,reason,gate:decision,sequence,renderSequence,
        distanceM:current.distanceM,x,y,smallDistance:distance(drawnInk?.rider??[]),
        wideDistance:distance(wide.map(p=>({x:p.x-box.x,y:p.y-box.y}))),
        zoom:map.getZoom(),pitch:map.getPitch(),loaded:map.isSourceLoaded(routeSource)});
    }
  `);
  f.files.set(path,Buffer.from(adapter));
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:1081,height:588,deviceScaleFactor:2.5,mobile:false});
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.handoffTrace=[];
    ${process.env.PUI_OWNER_LAST?`
    // Controlled alternate RAF ordering only. Keep real RAF timestamps and
    // real SDK draws; callbacks created in a batch run in the next batch.
    const nativeRAF=requestAnimationFrame.bind(window),nativeCancel=cancelAnimationFrame.bind(window);
    let rafID=0,pump;const callbacks=new Map();
    window.puiRAFOrder=[];
    window.requestAnimationFrame=fn=>{
      const id=++rafID,owner=/rider-home\\.|route-terrain-view\\./.test(new Error().stack.split('\\n')[2]);
      callbacks.set(id,{fn,owner});
      if(!pump)pump=nativeRAF(now=>{
        pump=undefined;
        const batch=[...callbacks].sort((a,b)=>a[1].owner-b[1].owner);
        puiRAFOrder.push(batch.map(([,c])=>c.owner?'owner':'sdk'));
        if(puiRAFOrder.length>10000)puiRAFOrder.shift();
        for(const [key,c]of batch)if(callbacks.delete(key))c.fn(now);
      });
      return id;
    };
    window.cancelAnimationFrame=id=>{
      callbacks.delete(id);
      if(!callbacks.size&&pump){nativeCancel(pump);pump=undefined;}
    };
    `:''}
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){return window.observedTerrain=new T(...args);}});
    }});`});
  await b.cmd('Page.navigate',{url:f.base+'?route=rwgps-57874024'});
  await ready(b);await click(b,'fly');await currentTerrain(b);
  // Start beyond the separately baselined start-endpoint overlap (kotr27-9xk).
  await seek(b,Number(process.env.PUI_SEEK||20));await currentTerrain(b);
  await click(b,'view-chase');await currentTerrain(b);
  for(let n=0;n<Number(process.env.PUI_ZOOM_OUT||0);n++)await click(b,'zoom-farther');
  await currentTerrain(b);
  await b.js(`(${observeBobPixels.toString()})({compositionFrames:false});observedTerrain.triggerRepaint()`);
  await until(()=>b.js('!!window.bobLastDraw'));
  await b.js(`(${observeBobPixels.toString()})()`);
  if(process.env.PUI_CPU)await b.cmd('Emulation.setCPUThrottlingRate',{rate:Number(process.env.PUI_CPU)});
  await click(b,'play');
  if(process.env.PUI_TRANSITIONS) {
    for(let n=0;n<5;n++){await sleep(550);await click(b,'zoom-farther');}
    for(let n=0;n<5;n++){await sleep(550);await click(b,'zoom-nearer');}
    const own=(await b.cmd('Target.getTargets')).targetInfos.find(t=>t.url===f.base+'?route=rwgps-57874024');
    const other=await b.cmd('Target.createTarget',{url:'about:blank'});
    await until(()=>b.js('document.hidden'));await sleep(800);
    await b.cmd('Target.activateTarget',{targetId:own.targetId});
    await until(()=>b.js('!document.hidden'));
    await b.cmd('Target.closeTarget',{targetId:other.targetId});
    await currentTerrain(b);await click(b,'play');
  }
  await sleep(Number(process.env.PUI_PLAY_MS||35000));
  await click(b,'play');await currentTerrain(b);
  const evidence=await b.js(`({trace:handoffTrace,frames:bobPixels,samples:bobCompositions,ordering:window.puiRAFOrder,
    status:document.getElementById('terrain-status').textContent,
    camera:document.getElementById('terrain').dataset.camera})`);
  assert.ok(evidence.trace.some(s=>s.reason==='lifecycle'&&s.terrain),
    'A missing instrumentation hook must never count as zero rejection switches');
  const rejects=evidence.trace.filter(s=>!s.terrain&&!['initial-paint','owner-reset','owner-relocation'].includes(s.reason));
  t.diagnostic(JSON.stringify({rejects:rejects.length,reasons:rejects.reduce((a,s)=>(a[s.reason]=(a[s.reason]||0)+1,a),{}),
    example:rejects.slice(0,6),camera:evidence.camera,status:evidence.status}));
  const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
  if(dir) {
    await mkdir(dir,{recursive:true});
    await writeFile(join(dir,'chase-handoff.json'),JSON.stringify(evidence,null,2));
  }
  assert.equal(rejects.length,0,'Steady chase playback must not repeatedly reject a valid current native surface');
  assert.ok(evidence.samples.filter(s=>s.surface==='terrain').length>100);
  assert.ok(evidence.samples.filter(s=>s.visible).length>100,'Healthy frames repeatedly expose markers');
  assert.ok(evidence.samples.every(s=>s.surface==='terrain'&&s.markerHidden ||
    s.visible&&s.inkDistance!==null&&s.inkDistance<=1.5&&
    s.distanceM===s.profileDistance&&(s.surface!=='terrain'||s.drawnRoute===s.route)),
    'Every exposed surface keeps current identity and strict native/SVG pixels');
  assert.deepEqual(b.exceptions,[]);
});

test('built rendered bob: stroke pixels at bends, slopes, views, seeks and live playback',async t=>{
  const f=await fixture(t,{cameraBaseline:process.env.RIDE_CAMERA_BASELINE}),motion=[];
  const b=await f.chrome((event,cmd)=>{
    if(event.method==='Page.screencastFrame') {
      if(motion.length<24)motion.push(event.params);
      void cmd('Page.screencastFrameAck',{sessionId:event.params.sessionId});
    }
  });
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){return window.observedTerrain=new T(...args);}});
    }});`});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  const pointer=async id=>{
    await b.js(`document.getElementById('${id}').scrollIntoView({block:'center'})`);
    const p=await b.js(`(()=>{
      const el=document.getElementById('${id}'),r=el.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2,hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
    })()`);
    assert.ok(p.hit,id);
    await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',clickCount:1});
    await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y,button:'left',clickCount:1});
  };
  await pointer('fly');await screenshot(b,'bob-first-party-loading');await currentTerrain(b);
  await b.js(`(${observeBobPixels.toString()})()`);
  const app=[...f.files.keys()].find(p=>/^js\/rider-home\./.test(p));
  await b.js(`import(${JSON.stringify(f.base+app)}).then(m=>window.bobProgress=m.currentRouteProgress);
    window.bobOriginalMap=observedTerrain;
    window.bobOriginalSources=['satellite','rider-dem','sat-cover'].map(id=>observedTerrain.getSource(id));void 0;`);
  await until(()=>b.js('!!window.bobProgress'));
  await seek(b,200);await currentTerrain(b);
  assert.equal(await b.js(`document.getElementById('player-route').value`),'rwgps-57873019');
  const checkpoints=[];
  const capture=async label=>{
    const count=await b.js('bobPixels.length');
    await b.js('observedTerrain.triggerRepaint();true');
    await until(()=>b.js(`bobPixels.length>${count}&&bobPixels.at(-1).route===document.getElementById('player-route').value`));
    await screenshot(b,'bob-'+label);
    checkpoints.push({...await b.js('bobPixels.at(-1)'),label});
  };
  let frames,compositions;
  try {
    await pointer('view-side');await sleep(1600);
    for(let i=0;i<4;i++)await pointer('zoom-nearer');
    await b.js(`window.bobLabel='side-paused-740'`);
    await b.cmd('Page.startScreencast',{format:'png',maxWidth:1440,maxHeight:900,everyNthFrame:1});
    // The slider is 0..1000, NOT metres: 740 is 46,736.766m on Grappa.
    await seek(b,740);await sleep(2000);await b.cmd('Page.stopScreencast');await capture('side-paused-740');
    for(const rate of ['1','60']) {
      await b.js(`window.bobLabel='side-playing-${rate}x'`);
      await select(b,'playback-rate',rate);
      await pointer('play');await sleep(rate==='60'?12000:1000);
      await capture('side-playing-'+rate+'x');await pointer('play');
    }
    await b.js(`window.bobLabel='safe-restoration'`);
    const restoreStart=await b.js(`({pitch:observedTerrain.getPitch(),distance:Number(document.getElementById('terrain').dataset.distance)})`);
    for(let i=0;i<180;i++) {
      if(await b.js(`Math.abs(observedTerrain.getPitch()-55)<.01&&!JSON.parse(document.getElementById('terrain').dataset.visibility).moving`))break;
      await sleep(100);
    }
    await capture('safe-restoration');
    assert.ok(restoreStart.pitch<55,'Journey exercised a restricted camera before restoration');
    assert.ok(Math.abs(checkpoints.at(-1).pitch-55)<.01,'Safe original Side pitch restored, not permanently flattened');
    assert.equal(checkpoints.at(-1).distanceM,restoreStart.distance,'Restoration does not advance paused position');
    await b.js(`window.bobLabel='side-reverse-738'`);
    await seek(b,738);await sleep(800);await capture('side-reverse-738');
    for(const view of ['aerial','chase','side','cinematic']) {
      await b.js(`window.bobLabel=${JSON.stringify(view)}`);
      await pointer('view-'+view);await sleep(1600);
      for(const target of [210,214,230]) {
        await seek(b,target);await sleep(600);
        await capture(`${view}-${target}`);
      }
      await select(b,'playback-rate','16');
      await pointer('play');await sleep(2000);await pointer('play');await sleep(200);
      await capture(`${view}-paused-after-16x`);
    }
    await select(b,'player-route','rwgps-57873112');await currentTerrain(b);
    await b.js(`(${observeBobPixels.toString()})();window.bobLabel='asolo-replacement'`);
    await sleep(400);await capture('asolo-replacement');
    // Missing integrated regression: real provider A-B-A while playing, with
    // actual surface ink observations left running across every rebind.
    for(const [id,label,target] of [
      ['rwgps-57873112','live-B',200],['rwgps-57873019','live-return-A',214],
    ]) {
      if(label==='live-return-A') {
        await select(b,'player-route',id);await ready(b);await currentTerrain(b);
      }
      await b.js(`window.bobLabel=${JSON.stringify(label)}`);
      await seek(b,target);await currentTerrain(b);
      const start=await b.js('bobProgress().distanceM');
      await pointer('play');await sleep(1000);await capture(label+'-playing');await pointer('play');
      const integrated=await b.js(`({
        progress:bobProgress(),sameMap:observedTerrain===bobOriginalMap,
        sameSources:['satellite','rider-dem','sat-cover'].every((id,i)=>observedTerrain.getSource(id)===bobOriginalSources[i]),
        maps:document.querySelectorAll('#terrain canvas').length,
        hud:['journey-distance','journey-distance-left','journey-time','journey-time-left','journey-ascent','journey-ascent-left']
          .map(id=>document.getElementById(id).textContent),
        distance:Number(document.getElementById('cockpit').dataset.distance),
        profile:Number(document.getElementById('profile-dot').getAttribute('cx'))
      })`);
      assert.ok(integrated.sameMap&&integrated.sameSources);assert.equal(integrated.maps,1);
      const p=integrated.progress;
      assert.equal(p.identity.routeId,id);assert.ok(p.distanceM>start);
      assert.equal(p.distanceM,integrated.distance);assert.equal(p.clock.kind,'steady-route');
      assert.ok(Math.abs(integrated.profile-p.distanceM/(p.distance.totalKm*1000)*640)<1e-8);
      const number=(n,d=0)=>n.toLocaleString('en-GB',{minimumFractionDigits:d,maximumFractionDigits:d,useGrouping:false});
      const time=n=>`${Math.floor(n/3600)}:${String(Math.floor(n/60)%60).padStart(2,'0')}`;
      assert.deepEqual(integrated.hud,[number(p.distance.coveredKm,1),number(p.distance.remainingKm,1),
        time(p.time.elapsedSeconds),time(p.time.remainingSeconds),number(p.ascent.completedM),number(p.ascent.remainingM)]);
      checkpoints.push({label:label+'-hud',...integrated});
    }
  } finally {
    frames=await b.js('bobPixels');
    compositions=await b.js('bobCompositions');
    const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
    if(dir) {
      await mkdir(dir,{recursive:true});
      for(let i=0;i<motion.length;i++)
        await writeFile(join(dir,`bob-motion-${String(i).padStart(3,'0')}.png`),Buffer.from(motion[i].data,'base64'));
      await writeFile(join(dir,'bob-motion.json'),JSON.stringify({
        timeOrigin:await b.js('performance.timeOrigin'),
        frames:motion.map(({metadata},i)=>({file:`bob-motion-${String(i).padStart(3,'0')}.png`,...metadata})),
      },null,2));
      await writeFile(join(dir,'bob-pixels.json'),JSON.stringify({
        browser:await b.js('navigator.userAgent'),viewport:{width:1440,height:900,dpr:1},
        toleranceCssPx:1.5,checkpoints,frames,compositions,
      },null,2));
    }
  }
  const measured=frames.filter(p=>p.label);
  t.diagnostic(JSON.stringify({samples:measured.length,checkpoints:checkpoints.map(p=>({
    label:p.label,distanceM:p.distanceM,inkDistance:p.inkDistance,visible:p.visible,
  })),rawMissingInk:measured.filter(p=>p.inkDistance===null||p.inkDistance>1.5).length}));
  assert.ok(measured.length>100);
  assert.ok(measured.every(p=>p.distanceM===p.profileDistance),'Same presented profile/map distance');
  assert.ok(measured.every(p=>!p.visibility.moving||!p.proof.current),'Never present recovering pitch as current terrain proof');
  assert.ok(measured.every(p=>Math.abs(p.visibility.velocity??0)<=16.0001),'Bounded pitch velocity');
  const surfaces=compositions.filter(p=>p.label);
  t.diagnostic(JSON.stringify({surfaces:surfaces.reduce((a,p)=>(a[p.surface]=(a[p.surface]||0)+1,a),{}),
    failures:surfaces.filter(p=>p.surface!=='loading'&&!p.markerHidden&&(!p.visible||p.inkDistance===null||p.inkDistance>1.5||
      p.distanceM!==p.profileDistance||p.surface==='terrain'&&p.drawnRoute!==p.route)).slice(0,12)}));
  assert.ok(surfaces.every(p=>p.surface==='loading'?p.loading&&!p.staleTerrain:
    p.surface==='terrain'&&p.markerHidden ||
    p.visible&&p.inkDistance!==null&&p.inkDistance<=1.5&&p.distanceM===p.profileDistance&&
      (p.surface!=='terrain'||p.drawnRoute===p.route)),
    'Every exposed marker stays within 1.5 CSS px; pending markers hide without replacing active terrain');
  assert.ok(measured.filter(p=>p.visible).length>100,'Healthy native draws repeatedly expose markers');
  assert.ok(measured.every(p=>p.displayed.markerHidden ||
    p.displayed.visible&&p.displayed.inkDistance!==null&&p.displayed.inkDistance<=1.5),
    'Missing-ink draws remain in the sampler, with only their unverified marker hidden');
  assert.deepEqual(b.exceptions,[]);
});

for(const [width,height,dpr,framing] of [[1280,683,1,'overview'],[375,812,2,'overview'],[375,812,2,'section']])
test(`built non-follow zoom ${framing} ${width}: native inspection survives offscreen rider and Return restores strict ink`,async t=>{
  const f=await fixture(t,{cameraBaseline:process.env.RIDE_CAMERA_BASELINE}),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:dpr,mobile:width===375});
  if(width===375)await b.cmd('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){return window.observedTerrain=new T(...args);}});
    }});`});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);await click(b,'fly');await currentTerrain(b);
  const app=[...f.files.keys()].find(p=>/^js\/rider-home\./.test(p));
  await b.cmd('Runtime.evaluate',{awaitPromise:true,expression:`
    import(${JSON.stringify(f.base+app)}).then(m=>window.inspectionProgress=m.currentRouteProgress)`});
  await b.js(`window.inspectionMap=observedTerrain;window.inspectionRemovals=0;
    window.inspectionSources=['satellite','rider-dem','sat-cover'].map(id=>observedTerrain.getSource(id));
    const remove=observedTerrain.remove;
    observedTerrain.remove=function(...a){inspectionRemovals++;return remove.apply(this,a);};`);
  const state=()=>b.js(`(()=>{
    const el=document.getElementById('terrain'),m=observedTerrain;
    const {strokePixels,...proof}=JSON.parse(el.dataset.frame||'{}');
    const dot=m._markers?.find(x=>x.getElement().classList.contains('route-rider'));
    const p=dot?m.project(dot.getLngLat()):null;
    return {at:performance.now(),proof,p,offscreen:!!p&&(p.x<0||p.y<0||p.x>el.clientWidth||p.y>el.clientHeight),
      zoom:m.getZoom(),surface:el.dataset.surface,visible:getComputedStyle(el).visibility,
      canvases:el.querySelectorAll('canvas').length,removals:inspectionRemovals,
      sameMap:m===inspectionMap,sameSources:!inspectionRemovals&&inspectionSources.every((s,i)=>s===m.getSource(['satellite','rider-dem','sat-cover'][i])),
      status:document.getElementById('terrain-status').textContent,
      help:document.getElementById('zoom-help').textContent,returnHidden:document.getElementById('return-rider').hidden,
      progress:inspectionProgress(),seconds:Number(document.getElementById('cockpit').dataset.seconds),
      hud:['journey-distance','journey-distance-left','journey-time','journey-time-left','journey-ascent','journey-ascent-left']
        .map(id=>document.getElementById(id).textContent)};
  })()`);
  const plus=async()=>{
    await b.js(`observedTerrain.getCanvas().focus()`);
    for(const type of ['keyDown','keyUp'])await b.cmd('Input.dispatchKeyEvent',{
      type,key:'+',code:'Equal',windowsVirtualKeyCode:187,modifiers:8});
    await sleep(500);
  };
  if(framing==='section') {
    // The tiny initial section already fits at max zoom. The existing Main
    // climb selection supplies a real larger section with its rider at start.
    await seek(b,200);
    await currentTerrain(b);
  }
  const before=await state(),evidence={before,framing,width,height,dpr,keys:[]};
  const label=`inspection-${framing}-${width}`;
  try {
    await frameForTest(b,f,framing);
    await currentTerrain(b);
    for(let i=0;i<8;i++) {
      await plus();const s=await state();evidence.keys.push(s);
      if(s.offscreen||s.removals)break;
    }
    assert.ok(evidence.keys.at(-1).offscreen,'Native zoom must actually move the paused rider outside the frustum');
    await sleep(13000);evidence.inspected=await state();
    await screenshot(b,label);
    assert.equal(evidence.inspected.removals,0,evidence.inspected.status);
    assert.equal(evidence.inspected.canvases,1);
    assert.equal(evidence.inspected.surface,'terrain');
    assert.equal(evidence.inspected.visible,'visible');
    assert.ok(evidence.inspected.sameMap&&evidence.inspected.sameSources);
    assert.equal(evidence.inspected.proof.mode,'manual');
    assert.equal(evidence.inspected.returnHidden,false);
    assert.match(evidence.inspected.help,/Manual/);
    assert.deepEqual(evidence.inspected.progress,before.progress);
    assert.deepEqual(evidence.inspected.hud,before.hud);
    assert.equal(evidence.inspected.seconds,before.seconds);
    await currentTerrain(b);
    await click(b,'return-rider');await currentTerrain(b);
    evidence.returned=await state();
    for(const key of ['framed','aligned','clear','road','elevation','imagery'])
      assert.equal(evidence.returned.proof[key],true,key);
    assert.equal(evidence.returned.proof.mode,'follow');
    assert.ok(evidence.returned.proof.strokeDistance<=1.5);
    assert.deepEqual(evidence.returned.progress,before.progress);
    assert.deepEqual(evidence.returned.hud,before.hud);
    assert.equal(evidence.returned.seconds,before.seconds);
    await plus();await currentTerrain(b);evidence.followZoom=await state();
    assert.equal(evidence.followZoom.proof.mode,'follow','Follow zoom must not acquire inspection ownership');
    assert.ok(evidence.followZoom.zoom>evidence.returned.zoom,'Native Follow key actually changes zoom');
    assert.ok(evidence.followZoom.proof.strokeDistance<=1.5);
    assert.equal(evidence.followZoom.removals,0);
    assert.ok(evidence.followZoom.sameMap&&evidence.followZoom.sameSources);
    assert.deepEqual(evidence.followZoom.progress,before.progress);
    await screenshot(b,label+'-returned');
    assert.deepEqual(b.exceptions,[]);
  } finally {
    const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
    if(dir){await mkdir(dir,{recursive:true});await writeFile(join(dir,label+'.json'),JSON.stringify(evidence,null,2));}
    t.diagnostic(JSON.stringify({label,keys:evidence.keys.length,mode:evidence.inspected?.proof.mode,
      offscreen:evidence.inspected?.offscreen,removals:evidence.inspected?.removals,status:evidence.inspected?.status,
      returnedInk:evidence.returned?.proof.strokeDistance,followZoom:evidence.followZoom?.proof.mode}));
  }
});

test('built playing controlled visibility retains exact hidden pause handoff and Play resumes',async t=>{
  const f=await fixture(t,{cameraBaseline:process.env.RIDE_CAMERA_BASELINE}),b=await f.chrome();
  const evidence={visibility:'controlled document.hidden + visibilitychange, not native tab hiding or Safari'};
  const state=()=>b.js(`(()=>{
    const el=document.getElementById('terrain'),{strokePixels,...proof}=JSON.parse(el.dataset.frame||'{}');
    return {at:performance.now(),hidden:document.hidden,progress:handoffProgress(),
      seconds:Number(document.getElementById('cockpit').dataset.seconds),
      outline:Number(document.getElementById('outline-rider').dataset.distance),
      pose:JSON.parse(el.dataset.pose||'{}'),proof,renderSequence:el.dataset.renderSequence,
      playing:document.getElementById('play').getAttribute('aria-label')==='Pause route preview',
      status:document.getElementById('terrain-status').textContent,surface:el.dataset.surface,
      sameCanvas:el.querySelector('canvas')===handoffCanvas,canvases:el.querySelectorAll('canvas').length,
      creations:handoffCreations,removals:handoffRemovals,hiddenWork:handoffHiddenWork,
      center:observedTerrain.getCenter().toArray(),zoom:observedTerrain.getZoom()};
  })()`);
  const hide=()=>b.js(`Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
    document.dispatchEvent(new Event('visibilitychange'));`);
  const show=()=>b.js(`delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));`);
  t.after(async()=>{
    const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
    if(dir){await mkdir(dir,{recursive:true});await writeFile(join(dir,'5uv-handoff.json'),JSON.stringify(evidence,null,2));}
  });
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:1280,height:683,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.handoffCreations=0;window.handoffRemovals=0;window.handoffHiddenWork=[];
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){
        const m=window.observedTerrain=new T(...args);handoffCreations++;
        const remove=m.remove;m.remove=function(...a){handoffRemovals++;return remove.apply(this,a);};
        for(const name of ['jumpTo','fitBounds','triggerRepaint','addSource']) {
          const original=m[name];m[name]=function(...a){
            if(document.hidden&&new Error().stack.includes('route-terrain-view'))
              handoffHiddenWork.push(name);
            return original.apply(this,a);
          };
        }
        return m;
      }});
    }});`});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);await click(b,'fly');await currentTerrain(b);
  const app=[...f.files.keys()].find(p=>/^js\/rider-home\./.test(p));
  await b.cmd('Runtime.evaluate',{awaitPromise:true,expression:`
    import(${JSON.stringify(f.base+app)}).then(m=>window.handoffProgress=m.currentRouteProgress)`});
  await b.js(`window.handoffCanvas=observedTerrain.getCanvas();`);
  await select(b,'playback-rate','60');await seek(b,280);await currentTerrain(b);
  await directPointer(b,'play');await sleep(700);
  // Dispatch hide synchronously through the real app/scheduler pause; no clock,
  // snapshot, GPU, source or surface-proof substitution.
  evidence.before=await state();
  assert.equal(evidence.before.playing,true);
  await hide();evidence.hidden=await state();
  assert.equal(evidence.hidden.playing,false);
  assert.notEqual(evidence.hidden.progress.distanceM,evidence.hidden.pose.distanceM,
    'Exercise an actual hidden model flush beyond the last adapter paint');
  assert.equal(evidence.hidden.outline,evidence.hidden.progress.distanceM);
  assert.equal(evidence.hidden.seconds,evidence.hidden.progress.clock.elapsedSeconds);
  await sleep(800);evidence.hiddenLater=await state();
  assert.deepEqual(evidence.hiddenLater.progress,evidence.hidden.progress);
  assert.deepEqual(evidence.hiddenLater.pose,evidence.hidden.pose);
  assert.equal(evidence.hiddenLater.renderSequence,evidence.hidden.renderSequence);
  assert.deepEqual(evidence.hiddenLater.hiddenWork,[]);
  assert.equal(evidence.hiddenLater.proof.current,false);
  await show();
  try {evidence.returnProof=await currentTerrain(b);}
  finally {
    evidence.returned=await state();
    await screenshot(b,'5uv-returned');
    t.diagnostic(JSON.stringify({hiddenDistance:evidence.hidden.progress.distanceM,
      oldPose:evidence.hidden.pose.distanceM,status:evidence.returned.status,removals:evidence.returned.removals}));
    if(evidence.returned.removals)
      assert.equal(evidence.returned.status,'Terrain unavailable · A current visible route fallback could not be established. · 2D route preview');
  }
  const returned=evidence.returned,proof=evidence.returnProof;
  assert.equal(returned.removals,0,returned.status);assert.equal(returned.creations,1);
  assert.equal(returned.sameCanvas,true);assert.equal(returned.canvases,1);assert.equal(returned.surface,'terrain');
  assert.deepEqual(returned.progress,evidence.hidden.progress);
  assert.equal(returned.seconds,evidence.hidden.seconds);
  assert.equal(proof.distanceM,returned.progress.distanceM);
  assert.equal(proof.geometrySha256,returned.progress.identity.geometrySha256);
  assert.ok(proof.current&&proof.at>evidence.hiddenLater.at);
  assert.ok(proof.renderSequence>evidence.hidden.proof.renderSequence);
  for(const key of ['framed','aligned','clear','road','elevation','imagery'])assert.equal(proof[key],true,key);
  assert.ok(proof.strokeDistance<=1.5);
  await directPointer(b,'play');await sleep(700);await directPointer(b,'play');await currentTerrain(b);
  evidence.resumed=await state();
  assert.ok(evidence.resumed.progress.distanceM>returned.progress.distanceM);
  assert.ok(evidence.resumed.seconds>returned.seconds);
  assert.equal(evidence.resumed.sameCanvas,true);assert.equal(evidence.resumed.removals,0);
  // Paused manual inspection must not become an implicit Return on show.
  const p=await b.js(`(()=>{const r=handoffCanvas.getBoundingClientRect();return {x:r.x+r.width*.6,y:r.y+r.height*.4};})()`);
  await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',clickCount:1});
  for(let n=1;n<=8;n++)await b.cmd('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x-n*8,y:p.y,button:'left',buttons:1});
  await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x-64,y:p.y,button:'left',clickCount:1});
  await sleep(500);await currentTerrain(b);evidence.manual=await state();
  assert.equal(evidence.manual.proof.mode,'manual');
  await hide();await sleep(300);await show();await currentTerrain(b);evidence.manualReturn=await state();
  assert.equal(evidence.manualReturn.proof.mode,'manual');
  assert.deepEqual(evidence.manualReturn.center,evidence.manual.center);
  assert.equal(evidence.manualReturn.zoom,evidence.manual.zoom);
  assert.deepEqual(evidence.manualReturn.progress,evidence.manual.progress);
  assert.deepEqual(evidence.manualReturn.hiddenWork,[]);
  await directPointer(b,'return-rider');await currentTerrain(b);
  evidence.follow=await state();
  assert.equal(evidence.follow.proof.mode,'follow');assert.equal(evidence.follow.removals,0);
  assert.equal(evidence.follow.sameCanvas,true);assert.deepEqual(b.exceptions,[]);
});

for(const [width,height,dpr] of [[1440,900,2],[375,812,2]])
for(const mode of ['worker','hidden',...(width===375?['permanent']:[])])
test(`built ink recovery ${mode} ${width}: ${mode==='permanent'?'finite disposal with current 2D':'current native ink returns'}`,async t=>{
  const background=mode==='hidden',permanent=mode==='permanent';
  const f=await fixture(t,{cameraBaseline:process.env.RIDE_CAMERA_BASELINE}),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:dpr,mobile:false});
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    (${observeTerrainDeadlines.toString()})();
    window.inkLifecycle=[];
    document.addEventListener('visibilitychange',()=>{
      const el=document.getElementById('terrain');
      inkLifecycle.push({at:performance.now(),hidden:document.hidden,surface:el?.dataset.surface});
    });
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){return window.observedTerrain=new T(...args);}});
    }});`});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);await click(b,'fly');await currentTerrain(b);
  const app=[...f.files.keys()].find(p=>/^js\/rider-home\./.test(p));
  await b.cmd('Runtime.evaluate',{awaitPromise:true,expression:`
    import(${JSON.stringify(f.base+app)}).then(m=>window.inkProgress=m.currentRouteProgress)`});
  const own=(await b.cmd('Target.getTargets')).targetInfos.find(t=>t.url===f.base);
  const other=background?await b.cmd('Target.createTarget',{url:'about:blank',background:true}):null;
  if(background) {
    // Chrome may activate even a background:true target. Establish foreground
    // before installing the worker hold or issuing the measured seek.
    await b.cmd('Target.activateTarget',{targetId:own.targetId});
    await until(()=>b.js('!document.hidden'));
    await currentTerrain(b);
  }
  await b.js(`(${observeBobPixels.toString()})({compositionFrames:false});
    window.inkOriginal=observedTerrain;
    window.inkSources=['satellite','rider-dem','sat-cover'].map(id=>observedTerrain.getSource(id));
    window.inkRemovals=0;
    const remove=observedTerrain.remove;
    observedTerrain.remove=function(...a){inkRemovals++;window.inkRemovedAt=performance.now();return remove.apply(this,a);};
    // Controlled slow-worker scheduling, NOT a forged proof or missing-ink
    // result. Delay dispatch, retaining real worker data and GPU rendering. The
    // hold makes seek-before-hide deterministic, and tests active recovery
    // beyond the old terminal deadline independently.
    const source=observedTerrain.getSource(observedTerrain.getLayer('route').source),load=source.loadTile;
    window.inkHeld=[];
    source.loadTile=function(tile,callback) {
      const event={start:performance.now()};inkHeld.push(event);
      if(${permanent})return;
      setTimeout(()=>{
        if(!inkRemovals){event.end=performance.now();load.call(this,tile,callback);}
      },3500);
    };
    // Grappa's later position can still draw a cached coarse parent tile.
    // Exercise a cold route cache explicitly; leave DEM/imagery untouched.
    // This is test-only fault injection, not a production cache-policy change.
    observedTerrain.style._otherSourceCaches[source.id].clearTiles();
    window.inkSeekAt=performance.now();`);
  const label=`${mode}-${width}`;
  try {
    await seek(b,740);
    await until(()=>b.js('inkHeld.length>0'));
    if(background) {
      await b.cmd('Target.activateTarget',{targetId:other.targetId});
      await until(()=>b.js('document.hidden'));
    }
    const before=await b.js(`({p:inkProgress(),lifecycle:inkLifecycle,removals:inkRemovals,
      surface:document.getElementById('terrain').dataset.surface,at:inkSeekAt,
      canvas:getComputedStyle(observedTerrain.getCanvas()).visibility,
      marker:getComputedStyle(document.querySelector('.route-rider')).visibility})`);
    assert.equal(before.surface,'terrain','Cold worker gap cannot replace the healthy canvas');
    assert.equal(before.canvas,'visible');assert.equal(before.marker,'hidden','Cold native ink is genuinely unavailable');
    if(background)assert.equal(before.lifecycle.at(-1).surface,'terrain');
    await sleep(permanent?12500:4200);
    const hidden=await b.js(`({p:inkProgress(),removals:inkRemovals,removedAt:window.inkRemovedAt,
      status:document.getElementById('terrain-status').textContent,deadlines:terrainDeadlines,held:inkHeld})`);
    t.diagnostic(JSON.stringify({label,removals:hidden.removals,status:hidden.status,held:hidden.held}));
    const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
    if(dir) {
      await mkdir(dir,{recursive:true});
      await writeFile(join(dir,`ink-${label}.json`),JSON.stringify({before,hidden},null,2));
    }
    if(permanent) {
      assert.equal(hidden.removals,1);
      assert.match(hidden.status,/Terrain unavailable · Terrain did not recover/);
      assert.equal(await b.js(`document.querySelectorAll('#terrain canvas').length`),0);
      assert.ok(hidden.removedAt-before.at>=12000&&hidden.removedAt-before.at<13000,
        'Hard active cap, not an endless loading exemption');
      await click(b,'play');await sleep(1100);await click(b,'play');
      const fallback=await b.js(`({p:inkProgress(),removals:inkRemovals,
        surface:document.getElementById('terrain').dataset.surface,
        distance:Number(document.getElementById('outline-rider').dataset.distance),
        profile:Number(document.getElementById('cockpit').dataset.distance),
        seconds:Number(document.getElementById('cockpit').dataset.seconds)})`);
      assert.equal(fallback.removals,1);
      assert.equal(fallback.surface,'outline');
      assert.ok(fallback.p.distanceM>before.p.distanceM,'Permanent failure leaves usable playback, not frozen 2D');
      assert.equal(fallback.distance,fallback.p.distanceM);
      assert.equal(fallback.profile,fallback.p.distanceM);
      assert.equal(fallback.seconds,fallback.p.clock.elapsedSeconds);
      assert.deepEqual(fallback.p.identity,before.p.identity);
      await screenshot(b,`ink-${label}`);
      if(dir)await writeFile(join(dir,`ink-disposed-${label}.json`),JSON.stringify(fallback,null,2));
      assert.deepEqual(b.exceptions,[]);
      return;
    }
    assert.equal(hidden.removals,0,'Loading/hidden time is not a settled opportunity to render current route ink');
    assert.equal(hidden.p.distanceM,before.p.distanceM);
    if(background) {
      await b.cmd('Target.activateTarget',{targetId:own.targetId});
      await until(()=>b.js('!document.hidden'));
    }
    await currentTerrain(b);await sleep(300);
    await screenshot(b,`ink-returned-${label}`);
    const after=await b.js(`({p:inkProgress(),samples:bobCompositions,lifecycle:inkLifecycle,
      sameMap:observedTerrain===inkOriginal,
      sameSources:['satellite','rider-dem','sat-cover'].every((id,i)=>observedTerrain.getSource(id)===inkSources[i]),
      removals:inkRemovals,surface:document.getElementById('terrain').dataset.surface,
      hudDistance:document.getElementById('journey-distance').textContent,
      distance:Number(document.getElementById('cockpit').dataset.distance),
      seconds:Number(document.getElementById('cockpit').dataset.seconds)})`);
    if(dir)await writeFile(join(dir,`ink-returned-${label}.json`),JSON.stringify(after,null,2));
    assert.equal(after.surface,'terrain');
    assert.ok(after.sameMap&&after.sameSources);
    assert.equal(after.removals,0);
    assert.equal(after.p.distanceM,before.p.distanceM);
    assert.deepEqual(after.p.identity,before.p.identity);
    assert.equal(after.distance,after.p.distanceM);
    assert.equal(after.seconds,after.p.clock.elapsedSeconds);
    assert.equal(after.hudDistance,after.p.distance.coveredKm.toLocaleString('en-GB',{
      minimumFractionDigits:1,maximumFractionDigits:1,useGrouping:false}));
    const native=after.samples.filter(s=>s.surface==='terrain'&&s.visible&&s.distanceM===before.p.distanceM&&
      (!background||s.at>after.lifecycle.at(-1).at));
    assert.ok(native.length,'Current NATIVE surface must return, not just a functional 2D clock');
    assert.ok(native[0].at-before.at>2500,'Native recovery must genuinely exceed the old terminal deadline');
    assert.equal(after.samples.filter(s=>s.surface==='outline').length,0,'No per-frame SVG handoff');
    assert.ok(after.samples.some(s=>s.markerHidden),'Bounded pending marker actually sampled');
    assert.ok(after.samples.every(s=>s.markerHidden||s.visible&&s.inkDistance!==null&&s.inkDistance<=1.5&&
      s.distanceM===s.profileDistance&&(s.surface!=='terrain'||s.drawnRoute===s.route)),
      'Every exposed marker retains strict native ink and identity');
    assert.ok(native.every(s=>s.visible&&s.inkDistance!==null&&s.inkDistance<=1.5&&
      s.distanceM===s.profileDistance&&s.drawnRoute===s.route),JSON.stringify(native));
    assert.deepEqual(b.exceptions,[]);
  } finally {if(other)await b.cmd('Target.closeTarget',{targetId:other.targetId});}
});

test('built bob pending 375: real seek retains terrain, hides unverified rider then restores strict native ink',async t=>{
  const f=await fixture(t),motion=[];
  const b=await f.chrome((event,cmd)=>{
    if(event.method==='Page.screencastFrame') {
      if(motion.length<24)motion.push(event.params);
      void cmd('Page.screencastFrameAck',{sessionId:event.params.sessionId});
    }
  });
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){return window.observedTerrain=new T(...args);}});
    }});`});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  await click(b,'fly');await screenshot(b,'bob-phone-initial');await currentTerrain(b);
  await b.js(`(${observeBobPixels.toString()})();window.bobLabel='phone-seek'`);
  await click(b,'view-side');await currentTerrain(b);
  for(let i=0;i<4;i++)await click(b,'zoom-nearer');
  await b.cmd('Page.startScreencast',{format:'png',maxWidth:375,maxHeight:812,everyNthFrame:1});
  await seek(b,740);await sleep(1500);await b.cmd('Page.stopScreencast');
  await currentTerrain(b);await screenshot(b,'bob-phone-restored');
  const frames=await b.js('bobPixels'),samples=await b.js('bobCompositions');
  const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
  if(dir) {
    await mkdir(dir,{recursive:true});
    await writeFile(join(dir,'bob-phone.json'),JSON.stringify({frames,samples,toleranceCssPx:1.5},null,2));
    for(let i=0;i<motion.length;i++)
      await writeFile(join(dir,`bob-phone-motion-${i}.png`),Buffer.from(motion[i].data,'base64'));
  }
  const outlines=samples.filter(p=>p.surface==='outline');
  t.diagnostic(JSON.stringify({samples:samples.length,outline:outlines.length,
    maxOutlineInk:Math.max(...outlines.map(p=>p.inkDistance??Infinity)),
    rawMissingInk:frames.filter(p=>p.inkDistance===null||p.inkDistance>1.5).length,
    failures:samples.filter(p=>!p.markerHidden&&(!p.visible||p.inkDistance===null||p.inkDistance>1.5||p.distanceM!==p.profileDistance))}));
  assert.equal(outlines.length,0,'A same-route seek never switches the surface');
  assert.ok(samples.some(p=>p.markerHidden),'Actual pending marker exercised, not just settled native proof');
  assert.ok(samples.filter(p=>p.visible).length>5,'Marker positively recovers');
  assert.ok(samples.every(p=>p.markerHidden ||
    p.visible&&p.inkDistance!==null&&p.inkDistance<=1.5&&p.distanceM===p.profileDistance));
  assert.deepEqual(b.exceptions,[]);
});

test('built camera layout: changing terrain notices never moves viewpoint or zoom targets',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  // Layout-only negative control: no provider entry or fabricated terrain proof.
  // Natural native journeys separately exercise enabled controls and recovery.
  await b.js(`document.getElementById('player').hidden=false`);
  for(const [width,height] of [[1440,1000],[375,812]]) {
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    for(const text of ['100%','200%']) {
      const layout=await b.js(`(()=>{
        document.documentElement.style.fontSize=${JSON.stringify(text)};
        const status=document.getElementById('terrain-status'),notice=document.getElementById('ride-notice');
        const targets=()=>[...document.querySelectorAll('.camera-distance button')]
          .filter(el=>el.id!=='return-rider')
          .map(el=>({id:el.id,rect:el.getBoundingClientRect().toJSON()}));
        document.getElementById('return-rider').hidden=true;
        status.textContent='Approximate terrain';notice.textContent='Paused';
        const before=targets();
        status.textContent='Terrain detail unverified · exploration remains available.';
        notice.textContent='Preview · release for new segment; Esc cancels';
        document.getElementById('return-rider').hidden=false;
        return {before,after:targets(),overflow:document.getElementById('player').scrollWidth>innerWidth};
      })()`);
      assert.deepEqual(layout.after,layout.before,`${width}px / ${text}: status wrapping must not move camera targets`);
      assert.equal(layout.overflow,false);
    }
  }
  assert.deepEqual(b.exceptions,[]);
});

for(const [width,height] of [[1440,900],[375,812]])
test(`built four viewpoints ${width}: native presets, moving zoom, transition replacement and state isolation`,async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  if(width===375)await b.cmd('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.trustedClickCount=0;
    document.addEventListener('click',e=>{if(e.isTrusted)trustedClickCount++;},true);
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){return window.observedTerrain=new T(...args);}});
    }});`});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  const pointer=async id=>{
    const clicks=await b.js('trustedClickCount');
    if(id.startsWith('#'))await b.js(`document.querySelector(${JSON.stringify(id)}).scrollIntoView({block:'center'})`);
    else if(['main-climb','pin-baseline','profile-close'].includes(id))
      await b.js(`document.getElementById('${id}').scrollIntoView({block:'center'})`);
    const p=await b.js(`(()=>{
      const el=${id.startsWith('#')?`document.querySelector(${JSON.stringify(id)})`:`document.getElementById('${id}')`},r=el.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height,
        hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
    })()`);
    assert.ok(p.hit && p.w>=44 && p.h>=(id==='player-route'?28:44),JSON.stringify({id,...p}));
    if(width===375) {
      await b.cmd('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:p.x,y:p.y}]});
      await b.cmd('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    } else {
      await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',clickCount:1});
      await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y,button:'left',clickCount:1});
    }
    await until(()=>b.js(`trustedClickCount>${clicks}`));
  };
  const state=()=>b.js(`({
    ...document.getElementById('cockpit').dataset,
    gear:document.getElementById('ride-gear').textContent,
    effort:document.querySelector('.efforts [aria-pressed=true]')?.textContent,
    rate:document.getElementById('playback-rate').value,
    playing:document.getElementById('play').getAttribute('aria-label')==='Pause route preview'
  })`);
  const camera=()=>b.js(`({
    ...JSON.parse(document.getElementById('terrain').dataset.camera),
    actualZoom:observedTerrain.getZoom(),actualPitch:observedTerrain.getPitch(),
    actualBearing:observedTerrain.getBearing(),
    transition:document.getElementById('terrain').dataset.transition,
    visible:getComputedStyle(document.getElementById('terrain')).visibility,
    available:document.getElementById('player').classList.contains('online')
  })`);
  const helper=[...f.files.keys()].find(p=>/^js\/route-flyover\.[a-f0-9]+\.mjs$/.test(p));
  const fallback=await b.cmd('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`
    import(${JSON.stringify(f.base+helper)}).then(({createRideCamera,rideViews})=>{
      const c=createRideCamera();c.setView('side');c.setView('rider');
      return {view:c.view,views:rideViews.map(([id])=>id)};
    })`});
  assert.ok(!fallback.exceptionDetails);
  assert.deepEqual(fallback.result.value,{view:'aerial',views:['chase','aerial','side','cinematic']});
  assert.equal(await b.js(`document.getElementById('view-rider')`),null);
  assert.doesNotMatch(await b.js(`document.querySelector('.camera-distance').textContent`),/\bRider\b/);
  const help=await b.js(`document.getElementById('tools-panel').textContent`);
  assert.doesNotMatch(help,/2–9|lifts on steep|Rider follows/);
  assert.match(help,/Approximate satellite terrain/);
  await pointer('fly');await currentTerrain(b);
  assert.equal((await camera()).view,'aerial');
  await seek(b,200);await currentTerrain(b);
  await b.js(`(${observeBobPixels.toString()})({compositionFrames:false})`);
  await b.js(`(()=>{
    window.presetSwitches=[];
    window.presetFrames=[];
    observedTerrain.on('render',()=>{
      const m=observedTerrain,p=m.getFreeCameraOptions().position,ground=m.queryTerrainElevation(p.toLngLat());
      const el=document.getElementById('terrain'),proof=JSON.parse(el.dataset.frame||'{}');
      presetFrames.push({zoom:m.getZoom(),pitch:m.getPitch(),
        clearance:Number.isFinite(ground)?p.toAltitude()-ground:null,
        transition:el.dataset.transition==='true',current:proof.current,
        visible:getComputedStyle(el).visibility,online:document.getElementById('player').classList.contains('online'),
        displayed:bobPixels.at(-1)?.displayed,rawInk:bobPixels.at(-1)?.inkDistance});
      if(presetFrames.length>3000)presetFrames.shift();
    });
    document.addEventListener('click',e=>{
      if(!e.target.id.startsWith('view-'))return;
      const m=observedTerrain,entry={id:e.target.id,trusted:e.isTrusted,
        before:{zoom:m.getZoom(),pitch:m.getPitch(),bearing:m.getBearing()}};
      queueMicrotask(()=>{entry.after={zoom:m.getZoom(),pitch:m.getPitch(),bearing:m.getBearing()};
        presetSwitches.push(entry);});
    },true);
  })()`);
  const poses=[];
  for(const view of ['chase','aerial','side','cinematic']) {
    const before=await state(),old=await camera();
    await pointer('view-'+view);
    await until(async()=>!(await camera()).transition || (await camera()).transition==='false');
    await sleep(350);
    assert.deepEqual(await state(),before,'Paused viewpoint changes cannot change the trial or controls');
    const proof=await currentTerrain(b);
    for(const key of ['framed','aligned','clear','road','elevation','imagery'])assert.equal(proof[key],true,key);
    const c=await camera();
    assert.equal(c.view,view);assert.equal(c.desiredZoom,old.desiredZoom);
    assert.ok(c.available && c.visible==='visible',JSON.stringify(c));
    poses.push({view,...c});
    await screenshot(b,`presets-${width}-${view}`);
    await pointer('play');
    const moving=await state();
    await pointer('view-'+(view==='chase'?'aerial':'chase'));
    await pointer('view-'+view);
    await pointer('zoom-nearer');await sleep(600);
    const zoomed=await camera(),after=await state();
    assert.equal(zoomed.desiredZoom,c.desiredZoom+.5);
    assert.ok(after.playing && Number(after.seconds)>Number(moving.seconds));
    assert.ok(Number(after.distance)>Number(moving.distance));
    assert.equal(after.rate,moving.rate);assert.equal(after.gear,moving.gear);
    assert.equal(after.effort,moving.effort);assert.equal(after.comparison,moving.comparison);
    await currentTerrain(b);
    await screenshot(b,`presets-${width}-${view}-playing`);
    await pointer('zoom-farther');await pointer('play');
  }
  t.diagnostic(JSON.stringify({width,poses:poses.map(({view,actualZoom,actualPitch,actualBearing,clearance})=>
    ({view,actualZoom,actualPitch,actualBearing,clearance}))}));
  assert.equal(new Set(poses.map(p=>`${Math.round(p.actualPitch)}:${Math.round(p.actualBearing)}:${p.actualZoom.toFixed(1)}`)).size,4);
  assert.ok(await b.js(`document.getElementById('player').scrollWidth<=innerWidth`));
  // Rapid replacement must start from the last applied pose and finish only
  // the latest selection. Observe, but never modify, the actual SDK camera.
  await pointer('view-side');await sleep(120);
  await pointer('view-chase');
  const replacement=await b.js(`presetSwitches.at(-1)`);
  assert.ok(replacement.trusted);
  assert.ok(Math.abs(replacement.after.zoom-replacement.before.zoom)<.01,JSON.stringify(replacement));
  await until(async()=>(await camera()).transition==='false');
  assert.equal((await camera()).view,'chase');
  await b.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await pointer('view-cinematic');
  assert.equal((await camera()).transition,'false');
  // Trusted keyboard inspection and Return keep the selected perspective.
  // Ink recovery presents the visible SVG, not an interactable hidden canvas.
  await currentTerrain(b);
  await b.js(`observedTerrain.getCanvas().focus()`);
  await b.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight'});
  await b.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight'});
  await pointer('return-rider');
  assert.equal((await camera()).view,'cinematic');
  await b.cmd('Emulation.setEmulatedMedia',{features:[]});
  await pointer('view-side');
  const oldRoute=await b.js(`document.getElementById('player-route').value`);
  const frames=await b.js(`presetFrames`);
  const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
  if(dir)await writeFile(join(dir,`presets-${width}-frames.json`),JSON.stringify({width,poses,frames},null,2));
  assert.ok(frames.some(p=>p.transition));
  assert.ok(frames.every(p=>p.online && (p.visible==='visible' ||
    p.displayed?.surface==='outline'&&p.displayed.visible&&p.displayed.inkDistance!==null&&
      p.displayed.inkDistance<=1.5&&p.displayed.distanceM===p.displayed.profileDistance&&
      (p.rawInk===null||p.rawInk>1.5))),
    'Only actual ink loss may expose the aligned, visible current-route fallback; quality alone never swaps');
  assert.ok(frames.every(p=>!p.transition || !p.current),'Transition never masquerades as current target proof');
  assert.ok(frames.every(p=>p.clearance===null || p.clearance>=1.9),
    JSON.stringify(frames.filter(p=>p.clearance!==null && p.clearance<1.9)));
  await pointer('back');
  await pointer('[data-choice="rwgps-57873112"]');await ready(b);
  await pointer('fly');
  await ready(b);
  assert.notEqual(await b.js(`document.getElementById('player-route').value`),oldRoute);
  await until(()=>b.js(`document.getElementById('view-aerial').getAttribute('aria-pressed')==='true'`));
  await currentTerrain(b);await sleep(1500);
  assert.equal((await camera()).view,'aerial');
  assert.equal((await camera()).desiredZoom,12.6);
  await screenshot(b,`presets-${width}-route-reset`);
  assert.deepEqual(b.exceptions,[]);
});

for (const [width,height] of [[1440,900],[375,812]])
test(`built compact cockpit ${width}: native profile, settings and 200% text`,async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  const pointer=async(selector,{scroll=false,fraction=.5}={})=>{
    selector=await exposePlayerTarget(b,selector);
    if(scroll)await b.js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
    const p=await b.js(`(()=>{
      const el=document.querySelector(${JSON.stringify(selector)}),r=el.getBoundingClientRect();
      const x=r.left+r.width*${fraction},y=r.top+r.height/2;
      return {x,y,width:r.width,height:r.height,hit:el.contains(document.elementFromPoint(x,y))};
    })()`);
    assert.ok(p.hit && p.width>=44 && p.height>=44,JSON.stringify({selector,...p}));
    await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',clickCount:1});
    await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y,button:'left',clickCount:1});
  };
  const state=()=>b.js(`({
    ...document.getElementById('cockpit').dataset,
    power:parseFloat(document.getElementById('ride-power').textContent),
    speed:parseFloat(document.getElementById('ride-speed').textContent),
    cadence:parseFloat(document.getElementById('ride-cadence').textContent),
    gear:document.getElementById('ride-gear').textContent,
    effort:document.querySelector('.efforts [aria-pressed=true]')?.textContent,
    notice:document.getElementById('ride-notice').textContent,
    play:document.getElementById('play').getAttribute('aria-label')
  })`);
  const space=()=>b.js(`(()=>{
    const rect=s=>document.querySelector(s).getBoundingClientRect().toJSON();
    return {camera:rect('.camera-distance'),status:rect('.player-status'),bottom:rect('.player-bottom'),cockpit:rect('#cockpit'),
      profile:rect('#profile-panel'),player:rect('#player'),scroll:document.getElementById('player').scrollWidth,
      top:document.getElementById('player').scrollTop};
  })()`);
  const frozen=(a,b)=>assert.deepEqual([a.seconds,a.distance,a.work],[b.seconds,b.distance,b.work]);
  await pointer('#fly');await currentTerrain(b);
  await pointer('#view-aerial');await currentTerrain(b);
  let layout=await space();
  await screenshot(b,`compact-${width}-closed`);
  t.diagnostic(JSON.stringify(await b.js(`[...document.querySelectorAll('.telemetry,#road-card,.ride-actions,.gears,.efforts,.playbar,.player-status')]
    .map(e=>({el:e.className||e.id,text:e.textContent,rect:e.getBoundingClientRect().toJSON()}))`)));
  assert.ok(layout.bottom.top>=0,JSON.stringify(layout));
  assert.equal(layout.top,0);assert.equal(layout.scroll,width);
  await screenshot(b,`compact-${width}-closed`);
  assert.equal(await b.js(`document.getElementById('profile-panel').hidden`),false);
  assert.equal(await b.js(`document.getElementById('profile-details').hidden`),true);
  await pointer('#player-profile',{fraction:.2});
  const proof=await currentTerrain(b);
  for(const key of ['current','ok','framed','aligned','clear','road','elevation','imagery'])
    assert.equal(proof[key],true,`Actual rendered aerial terrain: ${key}`);
  layout=await space();
  assert.equal(await b.js(`document.getElementById('cockpit').closest('#journey-scroll')!==null`),true);
  assert.ok(layout.profile.height<=100,JSON.stringify(layout));
  assert.equal(layout.top,0);
  const initial=await state();
  assert.equal(initial.power,165);
  await pointer('#profile-close');
  assert.equal(await b.js(`document.getElementById('profile-panel').hidden`),true);
  await pointer('#profile-toggle');
  await screenshot(b,`compact-${width}-profile-immediate`);
  // Keyboard seek remains on the same visible profile.
  await pointer('#player-profile',{fraction:.2});
  const beforeKey=await state();
  for(const type of ['keyDown','keyUp'])await b.cmd('Input.dispatchKeyEvent',{type,key:'ArrowRight'});
  assert.equal(Number((await state()).distance),Number(beforeKey.distance)+250);
  await pointer('#profile-details-toggle');
  await pointer('#seek',{scroll:true,fraction:.2});
  await pointer('#profile-details-close',{scroll:true});
  const beforePlay=await state();
  await pointer('#play');
  await until(async()=>Number((await state()).seconds)>Number(beforePlay.seconds)+2);
  await pointer('#play');
  const afterPlay=await state();
  assert.ok(Number(afterPlay.distance)>Number(beforePlay.distance));
  assert.ok(Number(afterPlay.work)>Number(beforePlay.work));
  await currentTerrain(b);
  await screenshot(b,`compact-${width}-resumed`);
  await pointer('#profile-close');
  // Enlarge actual CSS text, not viewport scaling. Scroll each real target
  // into view and hit it natively; no simultaneous-visibility promise at 200%.
  await b.js(`document.documentElement.style.fontSize='200%'`);
  await pointer('#profile-toggle',{scroll:true});
  const large=await space();
  assert.equal(large.scroll,width);
  assert.ok(large.profile.height>0,'Enlarged profile remains accessible outside the optional mechanics sheet');
  await pointer('#profile-details-toggle',{scroll:true});
  await pointer('#seek',{scroll:true});
  await pointer('#profile-details-close',{scroll:true});
  await pointer('#profile-close',{scroll:true});
  await pointer('#play',{scroll:true});
  await until(async()=>Number((await state()).seconds)>1);
  await pointer('#play',{scroll:true});
  await screenshot(b,`compact-${width}-text200-controls`);
  await pointer('#tools-toggle',{scroll:true});
  await pointer('#rider-save',{scroll:true});
  assert.match(await b.js(`document.getElementById('tools-panel').textContent`),/not live readings/);
  assert.equal((await space()).scroll,width);
  await screenshot(b,`compact-${width}-text200-setup`);
  await pointer('#tools-close',{scroll:true});
  await pointer('#profile-toggle',{scroll:true});
  await pointer('#back',{scroll:true});
  assert.equal(await b.js(`document.getElementById('player').hidden`),true);
  assert.deepEqual(b.exceptions,[]);
  t.diagnostic(JSON.stringify({width,layout,initial,afterPlay,large}));
});

test('built 375px enlarged Profile keeps navigation, seek and playback actual hit targets accessible',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.navigate',{url:f.base+'?terrain=off&layout=long-name'});await ready(b);
  await b.js(`document.documentElement.style.fontSize='200%'`);
  const hit = async id=>{
    await exposePlayerTarget(b,'#'+id);
    return b.js(`(()=>{
    const el=document.getElementById(${JSON.stringify(id)});
    el.focus();
    el.scrollIntoView({block:'center'});
    const r=el.getBoundingClientRect();
    const x=r.left+r.width/2,y=r.top+r.height/2,top=document.elementFromPoint(x,y);
    return {id:el.id,x,y,hit:top?.id||top?.tagName,accessible:!!top && el.contains(top),rect:r.toJSON()};
  })()`);
  };
  const pointer = async id=>{
    const target=await hit(id);
    assert.ok(target.accessible,JSON.stringify(target));
    await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x:target.x,y:target.y,button:'left',clickCount:1});
    await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:target.x,y:target.y,button:'left',clickCount:1});
  };
  // Fly itself may be below the enlarged landing viewport.
  await b.js(`document.getElementById('fly').scrollIntoView({block:'center'})`);
  await pointer('fly');
  await until(()=>b.js(`!document.getElementById('profile-panel').hidden`));
  const targets=[];
  for(const id of ['back','player-route','play','profile-toggle','player-profile','profile-close'])
    targets.push(await hit(id));
  assert.ok(targets.every(x=>x.accessible),JSON.stringify(targets));
  assert.ok(await b.js(`document.getElementById('profile-panel').getBoundingClientRect().top>=
    document.querySelector('.player-header').getBoundingClientRect().bottom`));
  assert.equal(await b.js(`document.documentElement.scrollWidth`),375);
  await screenshot(b,'correction-375-text-200-profile');
  await pointer('player-profile');
  assert.ok(await b.js(`Number(document.getElementById('cockpit').dataset.distance)>0`));
  await pointer('play');
  await until(()=>b.js(`document.getElementById('play').getAttribute('aria-label')==='Pause route preview' &&
    Number(document.getElementById('cockpit').dataset.seconds)>0`));
  await b.js(`window.pressedMutations=0;
    window.pressedObserver=new MutationObserver(records=>pressedMutations+=records.length);
    pressedObserver.observe(document.getElementById('cockpit'),{subtree:true,attributes:true,attributeFilter:['aria-pressed']});`);
  await sleep(350);
  assert.equal(await b.js(`pressedObserver.disconnect();pressedMutations`),0,
    'Unchanged effort state is not rewritten on animation frames');
  await pointer('play');
  assert.equal(await b.js(`document.getElementById('play').getAttribute('aria-label')`),'Play route preview');
  await pointer('profile-toggle');
  assert.equal(await b.js(`document.getElementById('profile-panel').hidden`),true,'Visible Profile toggle closes the sheet');
  // Resize while open as well: header/playbar measurements must be live, not
  // a fixed 110px header assumption or a one-time opening measurement.
  await pointer('tools-toggle');
  await b.js(`document.documentElement.style.fontSize='150%'`);
  await sleep(50);
  await b.js(`document.documentElement.style.fontSize='200%'`);
  assert.ok((await hit('tools-close')).accessible);
  assert.ok((await hit('back')).accessible);
  assert.ok((await hit('player-route')).accessible);
  assert.ok((await hit('play')).accessible);
  await screenshot(b,'correction-375-text-200-setup');
  await pointer('tools-close');
  await b.js(`document.documentElement.style.fontSize='200%'`);
  await pointer('profile-toggle');
  await pointer('back');
  assert.equal(await b.js(`document.getElementById('player').hidden`),true,'Back receives a real pointer click through the open Profile state');
  assert.deepEqual(b.exceptions,[]);
  t.diagnostic(JSON.stringify({profileAt200Percent:targets}));
});

test('built playback continuity: trusted rate changes and foreground stalls retain model ownership',async t=>{
  const f=await fixture(t),b=await f.chrome(),evidence={stalls:[],rates:[]};
  const app=[...f.files.keys()].find(p=>/^js\/rider-home\./.test(p));
  let source=f.files.get(app).toString();
  for(const [from,to] of [
    ["let simulation, scheduler, notice = '';",
      "let simulation, scheduler, notice = ''; window.readPlayback=()=>({playing,model:simulation?.snapshot(),trial:simulation?.exportTrial()});"],
    ['function tick(time) {','function tick(time) { (window.playbackTicks??=[]).push(time);'],
    ['const {previous,current,alpha,notice:late} = scheduler.frame(time);',
      'const playbackBefore=window.playbackFrame?readPlayback():null; const {previous,current,alpha,notice:late} = scheduler.frame(time); window.playbackFrame?.({time,before:playbackBefore,after:readPlayback(),alpha,previous});'],
  ]) {
    assert.equal(source.split(from).length,2);source=source.replace(from,to);
  }
  f.files.set(app,Buffer.from(source)); // Read-only observation of the served candidate.
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.navigate',{url:f.base+'?terrain=off'});await ready(b);
  const pointer=async id=>{
    const r=await b.js(`document.getElementById('${id}').getBoundingClientRect().toJSON()`);
    for(const type of ['mousePressed','mouseReleased'])
      await b.cmd('Input.dispatchMouseEvent',{type,x:r.x+r.width/2,y:r.y+r.height/2,button:'left',clickCount:1});
  };
  await pointer('fly');await seek(b,200);
  await b.js(`window.rateChanges=[];document.addEventListener('change',e=>{
    if(e.target.id!=='playback-rate')return;
    const before=readPlayback();
    queueMicrotask(()=>rateChanges.push({trusted:e.isTrusted,value:e.target.value,before,after:readPlayback()}));
  },true)`);
  const nativeRate=async value=>{
    const label=await b.js(`(()=>{
      const el=document.getElementById('playback-rate');el.focus();
      return [...el.options].find(o=>o.value===${JSON.stringify(value)}).textContent;
    })()`);
    await sleep(1100); // Native select typeahead expiry, not a fixture/readiness deadline.
    for(const text of label)await b.cmd('Input.dispatchKeyEvent',{type:'char',text});
    assert.equal(await b.js(`document.getElementById('playback-rate').value`),value);
  };
  await pointer('play');
  for(const value of ['4','60','1','16']) {
    await nativeRate(value);
    const before=await b.js('readPlayback()');
    assert.equal(before.playing,true);assert.equal(before.model.phase,'playing');
    await until(async()=>(await b.js('readPlayback().model.simulationSeconds'))>before.model.simulationSeconds);
  }
  for(const gap of [320,1200,320]) {
    const result=(await b.cmd('Runtime.evaluate',{returnByValue:true,awaitPromise:true,expression:`new Promise(resolve=>{
      let last=playbackTicks.at(-1);const frames=[],start=performance.now();
      window.playbackFrame=state=>{
        const gap=state.time-last;last=state.time;
        frames.push({gap,advance:state.after.model.simulationSeconds-state.before.model.simulationSeconds});
        if(gap>250) {
          window.playbackFrame=null;
          resolve({...state,gap,frames,blockedMs:${gap},notice:document.getElementById('ride-notice').textContent});
        }
      };
      while(performance.now()-start<${gap}){}
    })`})).result.value;
    assert.equal(result.after.playing,true);assert.equal(result.after.model.phase,'playing');
    assert.deepEqual(result.after.model,result.before.model,'Blocked wall time is not accumulated model time');
    assert.deepEqual(result.after.trial,result.before.trial);
    assert.equal(result.alpha,0);assert.deepEqual(result.previous,result.after.model);
    for(const frame of result.frames)
      assert.ok(frame.advance<=(frame.gap>250?0:frame.gap/1000*16+.02),'No old-debt catch-up before the late frame');
    assert.doesNotMatch(result.notice,/late frame|Press Play/);
    await until(async()=>(await b.js('readPlayback().model.simulationSeconds'))>result.after.model.simulationSeconds);
    evidence.stalls.push(result);
  }
  await pointer('play');
  const paused=await b.js('readPlayback()');
  for(const value of ['1','4','60','16']) {
    await nativeRate(value);assert.deepEqual(await b.js('readPlayback()'),paused);
  }
  evidence.rates=await b.js('rateChanges');
  assert.ok(evidence.rates.length>=8);
  for(const event of evidence.rates) {
    assert.equal(event.trusted,true);assert.deepEqual(event.after,event.before,'Rate change never advances or resets model');
  }
  const ticks=await b.js('playbackTicks');
  assert.equal(new Set(ticks).size,ticks.length,'One callback per RAF timestamp, no second animation loop');
  await pointer('play');
  const {targetInfo}=await b.cmd('Target.getTargetInfo');
  const hidden=await b.cmd('Target.createTarget',{url:'about:blank'});
  try {
    await until(()=>b.js('document.hidden && !readPlayback().playing'));
    assert.equal(await b.js('readPlayback().model.phase'),'paused');
    await b.cmd('Target.activateTarget',{targetId:targetInfo.targetId});
    await until(()=>b.js('!document.hidden'));
    assert.equal(await b.js('readPlayback().playing'),false,'Visibility restoration does not auto-play');
  } finally {await b.cmd('Target.closeTarget',{targetId:hidden.targetId});}
  const dir=process.env.RIDE_EXPLORER_EVIDENCE_DIR;
  if(dir) {
    await mkdir(dir,{recursive:true});
    await writeFile(join(dir,'playback-model.json'),JSON.stringify({...evidence,uniqueRafTicks:ticks.length,hiddenPause:true},null,2));
    const shot=await b.cmd('Page.captureScreenshot',{format:'png'});
    await writeFile(join(dir,'playback-model.png'),Buffer.from(shot.data,'base64'));
  }
});

const unavailableState=b=>b.js(`({
  kind:document.getElementById('ride-notice').dataset.state,
  notice:document.getElementById('ride-notice').textContent,
  details:document.getElementById('ride-notice').title,
  advice:document.getElementById('ride-notice').textContent,
  terrain:document.getElementById('terrain-status').textContent,
  disabled:document.getElementById('play').disabled,
  cursor:getComputedStyle(document.getElementById('play')).cursor,
  distance:Number(document.getElementById('cockpit').dataset.distance),
  seconds:document.getElementById('cockpit').dataset.seconds
})`);
const riderInput=(b,id,value)=>b.js(`document.getElementById('${id}').value=${JSON.stringify(value)};
  document.getElementById('${id}').dispatchEvent(new Event('input'))`);

test('built unavailable UX: Brentha data limitation, native disabled Play, profile and supported-route recovery',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  for (const [width,height] of [[1440,900],[375,812]]) {
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await b.cmd('Page.navigate',{url:f.base+'?terrain=off'});await ready(b);await click(b,'fly');
    const targets=()=>b.js(`[...document.querySelectorAll('.camera-distance button')]
      .filter(e=>e.id!=='return-rider').map(e=>e.getBoundingClientRect().toJSON())`);
    const before=await targets();
    await select(b,'player-route','rwgps-57874050');await ready(b);
    const state=await unavailableState(b);
    assert.equal(state.kind,'route-data');
    assert.match(state.notice,/route elevation-data limitation/);
    assert.match(state.notice,/\+68\.4% at 25\.5–25\.75 km/);
    assert.match(state.notice,/-50\.0% to \+50\.0%/);
    assert.match(state.notice,/input discrepancy, not a verified road gradient/);
    assert.doesNotMatch(state.notice,/RangeError|Correct.*input|Approximate terrain/);
    assert.doesNotMatch(state.advice,/Correct inputs/);
    assert.match(state.details,/"code":"model-domain".*"field":"window grade"/);
    assert.match(state.details,/"value":0\.683929/);
    assert.equal(state.disabled,true);assert.equal(state.cursor,'default');
    assert.equal(state.seconds,'');
    assert.equal(await b.js(`document.getElementById('play').getAttribute('aria-describedby')`),'ride-notice');
    assert.equal(await b.js(`document.getElementById('ride-notice').getAttribute('role')`),'status');
    assert.deepEqual(await targets(),before,'Real unavailable notice must not move camera controls');
    await click(b,'play');await sleep(200);
    assert.equal((await unavailableState(b)).distance,state.distance,'Disabled playback cannot fabricate movement');
    assert.equal(await b.js(`document.getElementById('player-profile').getAttribute('aria-disabled')`),'false');
    await b.js(`document.getElementById('player-profile').focus()`);
    await b.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight'});
    await b.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight'});
    assert.equal((await unavailableState(b)).distance,250);
    await seek(b,500);
    const sought=await unavailableState(b);
    assert.ok(sought.distance>26000);assert.equal(sought.seconds,'');
    assert.equal(sought.notice,state.notice,'Seeking retains the accessible unavailable explanation');
    for(const size of ['100%','200%']) {
      await b.js(`document.documentElement.style.fontSize=${JSON.stringify(size)}`);
      await click(b,'tools-toggle');
      assert.equal(await b.js(`document.getElementById('player').scrollWidth<=innerWidth`),true);
      assert.equal(await b.js(`document.documentElement.scrollWidth`),width);
      const layout=await b.js(`({
        notice:document.querySelector('.player-status').getBoundingClientRect().toJSON(),
        bottom:document.querySelector('.player-bottom').getBoundingClientRect().toJSON()
      })`);
      const nav=await b.js(`document.getElementById('player-navigation').getBoundingClientRect().toJSON()`);
      assert.ok(layout.bottom.top>=Math.min(layout.notice.bottom,nav.bottom) ||
        layout.bottom.left>=layout.notice.right,'Visible notice and player controls do not overlap');
      await click(b,'tools-close');
      await b.js(`document.getElementById('play').scrollIntoView({block:'center'})`);
      assert.ok(await b.js(`(()=>{const r=document.getElementById('play').getBoundingClientRect();
        return r.top>=0 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth;})()`));
    }
    await b.js(`document.documentElement.style.fontSize='100%'`);
    await riderInput(b,'rider-mass','85');
    assert.equal((await unavailableState(b)).kind,'route-data','Valid rider edits cannot repair route elevation data');
    if(width===1440) {
      await click(b,'offline');await currentTerrain(b);
      const mapped=await unavailableState(b);
      assert.match(mapped.terrain,/Approximate terrain/);
      assert.equal(mapped.notice,state.notice,'Real approximate terrain status is separate from the model limitation');
      assert.equal(mapped.disabled,true);
      await click(b,'offline');
    }
    await select(b,'player-route','rwgps-57873112');await ready(b);
    const recovered=await unavailableState(b);
    assert.equal(recovered.kind,'ready');assert.equal(recovered.disabled,false);
    assert.equal(recovered.cursor,'pointer');assert.equal(recovered.details,'');
    await click(b,'play');
    await until(async()=>(await unavailableState(b)).distance>recovered.distance);
    await click(b,'play');
  }
  assert.deepEqual(b.exceptions,[]);
});

test('built unavailable UX: invalid rider input, loading-to-ready and correction recovery',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  await b.cmd('Page.navigate',{url:f.base+'?terrain=off'});await ready(b);await click(b,'fly');
  const pointer=[...f.files.keys()].find(p=>/^assets\/route-pack\./.test(p));
  const pack=JSON.parse(f.files.get(JSON.parse(f.files.get(pointer)).path));
  f.fault.path=pack.catalog.routes.find(r=>r.id==='rwgps-57874121').revisions[0].profile.path;
  f.fault.bytes=f.files.get(f.fault.path);f.fault.delayMs=1000;
  await select(b,'player-route','rwgps-57874121');
  await until(async()=>(await unavailableState(b)).kind==='loading');
  const loading=await unavailableState(b);
  assert.match(loading.notice,/Loading selected route/);assert.equal(loading.disabled,true);
  assert.doesNotMatch(loading.advice,/Correct inputs/);
  assert.equal(await b.js(`document.getElementById('seek').disabled`),true);
  assert.equal(await b.js(`getComputedStyle(document.getElementById('view-aerial')).cursor`),'default');
  await ready(b);
  assert.equal((await unavailableState(b)).kind,'ready');
  assert.equal((await unavailableState(b)).disabled,false);
  await click(b,'tools-toggle');
  for(const [id,bad,good] of [['rider-mass','bad','85'],['rider-ftp','900','250']]) {
    await riderInput(b,id,bad);
    const invalid=await unavailableState(b);
    assert.equal(invalid.kind,'rider-input');assert.equal(invalid.disabled,true);
    assert.equal(invalid.cursor,'default');assert.match(invalid.notice,/invalid rider input.*Settings/);
    assert.match(invalid.advice,/Correct the highlighted/);
    assert.equal(await b.js(`document.getElementById('${id}').getAttribute('aria-invalid')`),'true');
    await seek(b,200);assert.ok((await unavailableState(b)).distance>0);
    await riderInput(b,id,good);
    assert.equal((await unavailableState(b)).kind,'ready');
    assert.equal((await unavailableState(b)).disabled,false);
    assert.equal(await b.js(`document.getElementById('${id}').getAttribute('aria-invalid')`),'false');
  }
  await click(b,'tools-close');
  const corrected=await unavailableState(b);
  await click(b,'play');await until(async()=>(await unavailableState(b)).distance>corrected.distance);
  await click(b,'play');
  assert.deepEqual(b.exceptions,[]);
});

test('built unavailable UX: structured negative/missing grade details, unknown model and renderer failure stay distinct',async t=>{
  const f=await fixture(t),b=await f.chrome();
  // Explicit failure seams in this isolated served artifact only. The real
  // Brentha/positive-grade and recovery journeys above use unmodified modules.
  const app=[...f.files.keys()].find(p=>/^js\/rider-home\./.test(p));
  f.files.set(app,Buffer.from(f.files.get(app).toString()+`
    window.testUnavailable=model=>{pause();scheduler=undefined;simulation=model;renderCockpit();};`));
  const terrain=[...f.files.keys()].find(p=>/^js\/route-terrain-view\./.test(p));
  f.files.set(terrain,Buffer.from(`export function mountRouteTerrain(){throw Error('Renderer fixture failure');}`));
  const simulation=[...f.files.keys()].find(p=>/^js\/ride-simulation\./.test(p));
  const start='export function createRideSimulation(options) {',body=f.files.get(simulation).toString();
  assert.ok(body.includes(start));
  f.files.set(simulation,Buffer.from(body.replace(start,start+
    `if(globalThis.testModelThrow) throw Error('Unexpected solver fixture');`)));
  await b.cmd('Page.enable');
  await b.cmd('Page.navigate',{url:f.base});await ready(b);await click(b,'fly');
  await until(async()=>(await unavailableState(b)).terrain.includes('Renderer fixture failure'));
  const renderer=await unavailableState(b);
  assert.match(renderer.terrain,/Terrain unavailable · 2D route preview/);
  assert.equal(renderer.kind,'ready');assert.equal(renderer.disabled,false);
  await click(b,'play');await until(async()=>(await unavailableState(b)).distance>0);await click(b,'play');
  await b.js(`globalThis.testModelThrow=true`);
  await riderInput(b,'rider-mass','80');
  const thrown=await unavailableState(b);
  assert.equal(thrown.kind,'unknown');assert.equal(thrown.disabled,true);
  assert.match(thrown.details,/Error: Unexpected solver fixture/);
  await b.js(`globalThis.testModelThrow=false`);
  await riderInput(b,'rider-mass','85');
  assert.equal((await unavailableState(b)).kind,'ready');
  const issue={code:'model-domain',field:'window grade',unit:'rise/run',value:-.57795718,
    startM:26000,endM:26250,minimum:-.5,maximum:.5,message:'window grade must be a finite number in [-0.5, 0.5]'};
  await b.js(`testUnavailable({status:'unavailable',issues:[${JSON.stringify(issue)}]})`);
  const negative=await unavailableState(b);
  assert.match(negative.notice,/-57\.8% at 26–26\.25 km/);
  assert.match(negative.notice,/not a verified road gradient/);
  assert.match(negative.details,/"value":-0\.57795718/);
  await b.js(`testUnavailable({status:'unavailable',issues:[{code:'model-domain',field:'window grade'}]})`);
  const missing=await unavailableState(b);
  assert.match(missing.notice,/route elevation-data limitation/);
  assert.doesNotMatch(missing.notice,/NaN|undefined| km|%/);
  for (const model of [{status:'unavailable',issues:[{code:'future-issue',message:'Unknown diagnostic sentinel'}]},
    {status:'unavailable'}]) {
    await b.js(`testUnavailable(${JSON.stringify(model)})`);
    const unknown=await unavailableState(b);
    assert.equal(unknown.kind,'unknown');assert.equal(unknown.disabled,true);assert.equal(unknown.cursor,'default');
    assert.match(unknown.notice,/unexpected model problem.*reload/);
    assert.match(unknown.details,/Unknown diagnostic sentinel|No diagnostic details were supplied/);
    assert.doesNotMatch(unknown.advice,/Correct inputs/);
  }
  assert.deepEqual(b.exceptions,[]);
});

test('built route progress: steady default, six pairs, reverse seek, preview and movie rate',async t=>{
  const f=await fixture(t),b=await f.chrome();
  const app=[...f.files.keys()].find(p=>/^js\/rider-home\./.test(p));
  await b.cmd('Page.enable');
  for(const [width,height] of [[1440,900],[375,812]]) {
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await b.cmd('Page.navigate',{url:f.base+'?terrain=off'});await ready(b);
    const loaded=await b.cmd('Runtime.evaluate',{awaitPromise:true,expression:
      `import(${JSON.stringify(f.base+app)}).then(m=>window.readRouteProgress=m.currentRouteProgress)`});
    assert.ok(!loaded.exceptionDetails);
    const state=()=>b.js('readRouteProgress()');
    assert.equal(await b.js(`document.getElementById('ride-mode')`),null);
    await click(b,'fly');
    const start=await state();
    assert.equal(start.mode,'explore');
    assert.deepEqual([start.distance.coveredKm,start.ascent.completedM,start.time.elapsedSeconds],[0,0,0]);
    assert.equal(start.clock.kind,'steady-route');
    const assumptions=start.time.assumptions;
    for(const fraction of [200,800,300,1000,0,200]) {
      await seek(b,fraction);
      const p=await state();
      assert.ok(Math.abs(p.distance.coveredKm/p.distance.totalKm-fraction/1000)<1e-10);
      assert.ok(Math.abs(p.distance.coveredKm+p.distance.remainingKm-p.distance.totalKm)<1e-8);
      assert.ok(Math.abs(p.ascent.completedM+p.ascent.remainingM-p.ascent.totalM)<1e-8);
      assert.ok(Math.abs(p.time.elapsedSeconds+p.time.remainingSeconds-p.time.totalSeconds)<1e-8);
      assert.equal(p.time.elapsedSeconds,p.clock.elapsedSeconds);
      assert.deepEqual(p.time.assumptions,assumptions);
      assert.match(await b.js(`document.getElementById('journey-time-label').textContent`),/est/);
      if(fraction===1000)
        assert.deepEqual([p.distance.remainingKm,p.ascent.remainingM,p.time.remainingSeconds],[0,0,0]);
    }
    const paused=await state();
    for(const rate of ['1','4','16','60']) {
      await select(b,'playback-rate',rate);
      assert.deepEqual(await state(),paused,'Movie rate never rescales the route estimate');
    }
    // Preview changes route-arrival projection, not the owned running clock.
    await b.js(`document.getElementById('seek').value=500;
      document.getElementById('seek').dispatchEvent(new Event('input'))`);
    const preview=await state();
    assert.ok(preview.time.elapsedSeconds>paused.time.elapsedSeconds);
    assert.equal(preview.clock.elapsedSeconds,paused.clock.elapsedSeconds);
    await b.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
    await b.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape'});
    assert.deepEqual(await state(),paused);
    await select(b,'playback-rate','16');
    await click(b,'play');
    await until(async()=>(await state()).distance.coveredKm>paused.distance.coveredKm);
    await click(b,'play');
    assert.deepEqual((await state()).time.assumptions,assumptions);
    for(const [id] of routes) {
      await select(b,'player-route',id);await ready(b);await seek(b,500);
      const p=await state(),bad=id==='rwgps-57874050';
      assert.equal(p.identity.routeId,id);
      assert.equal(p.distance.status,'available');
      assert.equal(p.ascent.status,bad?'uncertain':'available');
      assert.equal(p.time.status,bad?'unavailable':'available');
      assert.equal(await b.js(`document.getElementById('seek').disabled`),false);
      if(bad) assert.equal(p.time.elapsedSeconds,null);
    }
    await b.js(`document.getElementById('rider-mass').value='bad';
      document.getElementById('rider-mass').dispatchEvent(new Event('input'))`);
    await seek(b,200);
    const invalid=await state();
    assert.equal(invalid.time.elapsedSeconds,null);assert.equal(invalid.distance.status,'available');
    assert.equal(invalid.ascent.status,'available');assert.equal(invalid.clock.status,'unavailable');
    await click(b,'rider-reset');
    assert.equal((await state()).time.status,'available');
  }
  assert.deepEqual(b.exceptions,[]);
});

test('built cockpit: steady Grappa, restart, unavailable inputs and seven geometries',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  const manifest=JSON.parse(f.files.get('offline-release.json'));
  assert.ok(manifest.common.some(p=>/^js\/ride-simulation\.[a-f0-9]{24}\.mjs$/.test(p)));
  const state=()=>b.js(`({
    ...document.getElementById('cockpit').dataset,
    speed:Number(document.getElementById('ride-speed').textContent),
    power:parseFloat(document.getElementById('ride-power').textContent),
    cadence:parseFloat(document.getElementById('ride-cadence').textContent),
    gear:document.getElementById('ride-gear').textContent,
    notice:document.getElementById('ride-notice').textContent,
    play:document.getElementById('play').getAttribute('aria-label')
  })`);
  const input=(id,value)=>b.js(`document.getElementById('${id}').value=${JSON.stringify(value)};
    document.getElementById('${id}').dispatchEvent(new Event('input'))`);
  for (const [width,height] of [[1440,900],[375,812]]) {
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await b.cmd('Page.navigate',{url:f.base+'?terrain=off&layout=long-name&route=rwgps-57873019'});await ready(b);
    await click(b,'fly');
    assert.equal((await state()).play,'Play route preview');
    assert.equal(await b.js(`document.getElementById('playback-rate').value`),'16');
    await seek(b,200); // Actual first Grappa climb, not synthetic terrain/clock.
    const baseline=await state();
    assert.ok(await b.js(`parseFloat(document.getElementById('ride-grade').textContent)>5`));
    assert.equal(baseline.power,165);
    assert.ok(Number(baseline.seconds)>0);
    assert.match(await b.js(`document.getElementById('tools-panel').textContent`),/Bike \+ kit: 12 kg/);
    await select(b,'playback-rate','1');
    assert.equal((await state()).speed,baseline.speed,'Movie rate never changes km/h');
    await screenshot(b,`cockpit-${width}-grappa-climb-2d`);
    const layout=await b.js(`(()=>{
      const top=document.querySelector('.player-status').getBoundingClientRect();
      const bottom=document.querySelector('.player-bottom').getBoundingClientRect();
      return {spatial:bottom.top-top.bottom,scroll:document.documentElement.scrollWidth,
        mapHeight:document.getElementById('player-surface').getBoundingClientRect().height,
        controls:[...document.querySelectorAll('.playbar button,.playbar select,#back,#player-route')]
          .map(e=>({id:e.id||e.textContent,r:e.getBoundingClientRect().toJSON()}))};
    })()`);
    assert.equal(layout.scroll,width);
    const profileHeight=await b.js(`document.getElementById('profile-panel').getBoundingClientRect().height`);
    assert.ok(profileHeight>0 && profileHeight<=100);
    assert.ok(layout.mapHeight>=100,JSON.stringify(layout));
    assert.ok(layout.controls.every(({r})=>r.width>=44 && r.height>=44 && r.left>=0 && r.right<=width),JSON.stringify(layout));
    t.diagnostic(JSON.stringify({width,height,spatialPixels:layout.spatial,baseline}));
    await click(b,'profile-toggle');
    await seek(b,250);
    const origin=Number((await state()).distance);
    assert.ok(Number((await state()).seconds)>0);assert.equal((await state()).history,'0');
    await click(b,'play');await sleep(300);await click(b,'play');
    await click(b,'restart');
    assert.equal(Number((await state()).distance),0);
    assert.equal((await state()).seconds,'0');
    await click(b,'tools-toggle');
    await input('rider-mass','bad');
    assert.equal((await state()).status,'unavailable');
    assert.equal(await b.js(`document.getElementById('play').disabled`),true);
    assert.equal(await b.js(`document.getElementById('rider-mass').getAttribute('aria-invalid')`),'true');
    assert.match(await b.js(`document.getElementById('rider-errors').textContent`),/20–250 kg/);
    await seek(b,300);
    assert.ok(Number((await state()).distance)>origin,'Invalid model retains geometry navigation');
    await input('rider-mass','85');await input('rider-ftp','250');
    assert.equal((await state()).status,'available');
    assert.equal((await state()).power,188);
    await click(b,'rider-reset');
    assert.equal((await state()).status,'available');
    await screenshot(b,`cockpit-${width}-setup`);
    await click(b,'tools-close');
    assert.equal(await b.js(`document.activeElement.id`),'tools-toggle');
    await select(b,'playback-rate','60');await seek(b,999);
    await click(b,'play');
    await until(async()=>(await state()).motion==='finished');
    assert.equal(await b.js(`document.getElementById('seek').value`),'1000');
    assert.equal((await state()).play,'Play route preview');
    // An actual blocked main thread, not fake RAF or a virtual clock.
    await seek(b,200);await click(b,'play');await sleep(100);
    const beforeStall=await state();
    await b.js(`{const start=performance.now();while(performance.now()-start<320){}}`);
    assert.equal((await state()).play,'Pause route preview');
    assert.doesNotMatch((await state()).notice,/late frame|Press Play/);
    await until(async()=>Number((await state()).seconds)>Number(beforeStall.seconds));
    const {targetInfo}=await b.cmd('Target.getTargetInfo');
    const other=await b.cmd('Target.createTarget',{url:'about:blank'});
    try {
      await until(()=>b.js(`document.hidden`));
      const hidden=await state();
      assert.equal(hidden.play,'Play route preview');
      await sleep(200);assert.equal((await state()).distance,hidden.distance);
      await b.cmd('Target.activateTarget',{targetId:targetInfo.targetId});
      await until(()=>b.js(`!document.hidden`));
      assert.equal((await state()).play,'Play route preview','Return does not auto-resume');
      assert.equal((await state()).seconds,hidden.seconds,'No catch-up while hidden');
    } finally {await b.cmd('Target.closeTarget',{targetId:other.targetId});}
    const geometries=[];
    for (const [id] of routes) {
      await select(b,'player-route',id);await ready(b);
      geometries.push(await b.js(`document.querySelector('#player-map .track').getAttribute('d')`));
      const unavailable=id==='rwgps-57874050';
      assert.equal((await state()).status,unavailable?'unavailable':'available');
      if (unavailable) {
        assert.match((await state()).notice,/grade/i);
        assert.equal(await b.js(`document.getElementById('ride-speed').textContent`),'—');
        await seek(b,500);
        assert.equal(await b.js(`document.getElementById('seek').value`),'500');
      }
    }
    assert.equal(new Set(geometries).size,7);
    assert.deepEqual(await b.js(`[localStorage.length,sessionStorage.length,document.cookie]`),[1,0,'']);
  }
  // Real CSS text enlargement at the narrow viewport. It must remain scrollable,
  // not shrink text back down or hide controls to satisfy a screenshot.
  await select(b,'player-route','rwgps-57873019');await ready(b);
  await b.js(`document.documentElement.style.fontSize='200%'`);
  await click(b,'tools-toggle');
  await screenshot(b,'cockpit-375-text-200-setup');
  assert.equal(await b.js(`document.documentElement.scrollWidth`),375);
  assert.ok(await b.js(`document.getElementById('tools-panel').scrollHeight>document.getElementById('tools-panel').clientHeight`),
    'Enlarged optional setup scrolls inside its bounded sheet');
  await click(b,'tools-close');
  await screenshot(b,'cockpit-375-text-200-closed');
  assert.ok(await b.js(`[...document.querySelectorAll('.playbar button,.playbar select')].every(e=>{
    const r=e.getBoundingClientRect();return r.left>=0 && r.right<=innerWidth;
  })`),'Text zoom must not overflow controls horizontally');
  // Tab within the player, not from its final tab stop into Chrome's toolbar.
  await b.js(`document.getElementById('play').focus()`);
  await b.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  await b.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  assert.ok(await b.js(`document.activeElement.matches(':focus-visible') && getComputedStyle(document.activeElement).outlineStyle!=='none'`));
  assert.equal(await b.js('document.activeElement.id'),'playback-rate');
  await b.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await b.cmd('Page.navigate',{url:f.base+'?terrain=off'});await ready(b);await click(b,'fly');
  await sleep(200);assert.equal((await state()).distance,'0');assert.equal((await state()).play,'Play route preview');
  assert.deepEqual(b.exceptions,[]);
});

test('built root: desktop/375 Routes, Preview/play/back and retired links retain player privacy',async t=>{
  const f=await fixture(t),outside=[],errors=[];
  const b=await f.chrome((m,send)=>{
    if (m.method==='Fetch.requestPaused') {
      outside.push(m.params.request.url);
      send('Fetch.failRequest',{requestId:m.params.requestId,errorReason:'BlockedByClient'}).catch(e=>errors.push(e.message));
    }
  });
  await b.cmd('Page.enable');
  await b.cmd('Fetch.enable',{patterns:[{urlPattern:'https://*'}]});
  for (const [width,height] of [[1440,900],[375,812]]) {
    const before=outside.length;
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await b.cmd('Page.navigate',{url:f.base+'?route=rwgps-57873019'});await ready(b);
    assert.equal(await b.js(`document.querySelector('#site-shell')`),null);
    assert.match(await b.js(`document.querySelector('[data-focus="ride"]').textContent`),/Monte Grappa/);
    assert.equal(await b.js(`document.documentElement.scrollWidth`),width);
    assert.equal(await b.js(`document.querySelectorAll('.hero,#landing-route,#variants').length`),0);
    assert.equal(outside.length,before,'Landing has no provider requests');
    assert.deepEqual(await b.js(`[Object.keys(localStorage).sort(),sessionStorage.length,document.cookie]`),
      [width===1440?[]:['kotr27:map-failure:v1','kotr27:playback:v1'],0,'']);
    if(width===375)assert.equal(await b.js(`JSON.parse(localStorage.getItem('kotr27:map-failure:v1')).events.at(-1).reason`),
      'Map library unavailable.','Only the preceding observed loader failure was persisted');
    const storage=await b.cmd('Runtime.evaluate',{expression:`Promise.all([indexedDB.databases(),caches.keys(),
      navigator.serviceWorker.getRegistrations()]).then(a=>a.map(x=>x.length))`,awaitPromise:true,returnByValue:true});
    assert.deepEqual(storage.result.value,[0,0,0],'No new storage or service-worker consent');
    assert.match(await b.js(`document.querySelector('link[title="Approved route catalog"]').href`),
      /\/kotr27\/assets\/route-pack\.[a-f0-9]{24}\.json$/);
    await b.js(`document.querySelector('[data-choice="rwgps-57873112"]').click()`);await ready(b);
    assert.match(await b.js(`document.querySelector('[data-focus="ride"]').textContent`),/Asolo/);
    await b.js(`document.querySelector('[data-choice="rwgps-57873019"]').click()`);await ready(b);
    await click(b,'fly');
    await until(()=>b.js(`document.getElementById('terrain-status').textContent.includes('unavailable')`));
    assert.ok(outside.length>before,'Only Fly requests terrain');
    assert.equal(await b.js(`document.activeElement.id`),'back');
    assert.equal(await b.js(`document.getElementById('player').getBoundingClientRect().height`),height);
    await click(b,'play');
    await until(()=>b.js(`Number(document.getElementById('cockpit').dataset.distance)>0 &&
      Number(document.getElementById('seek').value)>0`));
    await click(b,'play');
    const paused=await b.js(`document.getElementById('seek').value`);
    await sleep(150);assert.equal(await b.js(`document.getElementById('seek').value`),paused);
    await click(b,'profile-toggle');
    await b.js(`document.getElementById('seek').value=500;document.getElementById('seek').dispatchEvent(new Event('input'))`);
    assert.equal(await b.js(`document.getElementById('position').value`),'31.6 km');
    await b.js(`document.getElementById('offline').checked=true`);
    const denied=outside.length;
    for (const [id,name] of routes) {
      await select(b,'player-route',id);await ready(b);
      assert.equal(await b.js(`document.getElementById('player-route').value`),id);
      assert.match(await b.js(`document.getElementById('player-route').selectedOptions[0].textContent`),new RegExp(name));
    }
    assert.equal(outside.length,denied);
    await click(b,'back');
    assert.equal(await b.js(`document.activeElement.id`),'fly');
    assert.equal(await b.js(`document.querySelectorAll('#terrain canvas').length`),0);
    assert.equal(await b.js(`document.querySelector('a[href*="explore.html"],#home-tools,#site-shell,#local-file')`),null);
    assert.equal(outside.length,denied,'Returning to routes does not preload providers');
  }
  for (const suffix of ['index.html#seek-9000','index.html?route=semonzo-example',
    'index.html?route=rwgps-57873019&rev=invalid%2Fprivate&ftp=300&token=secret']) {
    await b.cmd('Page.navigate',{url:f.base+suffix});
    await ready(b);
    assert.equal(await b.js(`document.querySelector('#site-shell,#local-file,#home-tools')`),null);
    assert.equal(await b.js(`document.getElementById('rider-ftp').value`),'220');
  }
  assert.ok(f.requests.every(r=>!r.referrer || !/secret|ftp|private/.test(r.referrer)));
  assert.ok(f.requests.every(r=>!r.path.startsWith('prototypes/') && r.path!=='assets/route-pack.json'));
  assert.deepEqual(b.exceptions,[]);assert.deepEqual(errors,[]);
  t.diagnostic('Real built /kotr27/: 1440×900 and 375×812, seven identities, no provider before Fly, retired links never boot companions.');
});

test('built root refuses malformed pointer and never substitutes a failed selected route',async t=>{
  const f=await fixture(t),b=await f.chrome();
  await b.cmd('Page.enable');
  const pointer=[...f.files.keys()].find(p=>/^assets\/route-pack\./.test(p));
  f.fault.path=pointer;f.fault.bytes=JSON.stringify({schemaVersion:1,path:'https://example.invalid/private',sha256:'0'.repeat(64)});
  await b.cmd('Page.navigate',{url:f.base});
  await until(()=>b.js(`document.getElementById('load-status')?.textContent.includes('unavailable')`));
  assert.equal(await b.js(`document.getElementById('fly')`),null);
  const pack=JSON.parse(f.files.get(JSON.parse(f.files.get(pointer)).path));
  f.fault.path=pack.catalog.routes.find(r=>r.id==='rwgps-57874121').revisions[0].profile.path;
  f.fault.bytes=null;
  await b.cmd('Page.navigate',{url:f.base+'?terrain=off&route=rwgps-57874121'});
  await until(()=>b.js(`document.querySelector('[data-action="retry-active"]')?.hidden===false`));
  assert.equal(await b.js(`document.getElementById('fly').disabled`),true);
  assert.equal(await b.js(`document.querySelectorAll('[data-trace="rwgps-57874121"]').length`),0);
  await b.js(`document.querySelector('[data-choice="rwgps-57873183"]').click()`);await ready(b);
  assert.match(await b.js(`document.querySelector('[data-focus="ride"]').textContent`),/Vicentine Hills/);
  // An old failed asset response cannot clear a newer successful selection.
  // Use real delayed HTTP and abort, not a replacement loader or fake clock.
  const gate=Promise.withResolvers();f.fault.gate=gate;t.after(()=>gate.resolve());
  const before=f.requests.length;
  await b.js(`document.querySelector('[data-choice="rwgps-57874121"]').click();document.querySelector('[data-action="retry-active"]').click()`);
  await until(()=>f.requests.slice(before).some(r=>r.path===f.fault.path));
  await b.js(`document.querySelector('[data-choice="rwgps-57873019"]').click()`);await ready(b);
  gate.resolve();
  await until(()=>b.js(`document.querySelector('[data-part="status"]').textContent.includes('Some route data is unavailable')`));
  assert.match(await b.js(`document.querySelector('[data-focus="ride"]').textContent`),/Monte Grappa/);
  // Explicit retry, not selection or Back, is permission to refetch a failure.
  f.fault.path=null;
  await b.js(`document.querySelector('[data-choice="rwgps-57874121"]').click();document.querySelector('[data-action="retry-active"]').click()`);await ready(b);
  await click(b,'fly');
  assert.equal(await b.js(`document.getElementById('cockpit').dataset.status`),'available');
  assert.deepEqual(b.exceptions,[]);
});

for(const [width,height] of [[1440,900],[375,812]])
test(`built transactional scrub ${width}: trusted continuous capture, cancel, accounting, keyboard and route fencing`,async t=>{
  const f=await fixture(t),libraryIds=new Set(),libraryEvents=[];
  const b=await f.chrome(m=>{
    const p=m.params;
    if(m.method==='Network.requestWillBeSent' && new URL(p.request.url).pathname.endsWith('/mapbox-gl.js')) {
      libraryIds.add(p.requestId);libraryEvents.push({type:'request'});
    } else if(libraryIds.has(p?.requestId)) {
      if(m.method==='Network.responseReceived')libraryEvents.push({type:'response',status:p.response.status});
      if(m.method==='Network.loadingFailed')libraryEvents.push({type:'failure',error:p.errorText});
      if(m.method==='Network.loadingFinished')libraryEvents.push({type:'complete',bytes:p.encodedDataLength});
    }
  });
  t.after(()=>t.diagnostic(JSON.stringify({libraryEvents})));
  // Passive counters/read-only snapshots in the served artifact; not production
  // test hooks, alternate physics or synthetic input events.
  for(const [pattern,from,to] of [
    [/^js\/ride-simulation\./,'seek(distance) {',
      'seek(distance) { if(window.scrubRead?.().model===api)window.scrubSeeks=(window.scrubSeeks||0)+1;'],
    [/^js\/rider-home\./,"let simulation, scheduler, notice = '';",
      "let simulation, scheduler, notice = ''; window.scrubRead=()=>({model:simulation,identity:analysis?.identity,status:analysis?.status,distance,generation,routeLoading});"],
  ]) {
    const path=[...f.files.keys()].find(p=>pattern.test(p));
    assert.ok(path,String(pattern));
    const source=f.files.get(path).toString();assert.equal(source.split(from).length,2);
    f.files.set(path,Buffer.from(source.replace(from,to)));
  }
  await b.cmd('Page.enable');
  await b.cmd('Network.enable');
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.scrubInput=[];
    for(const type of ['pointerdown','pointermove','pointerup','pointercancel'])
      document.addEventListener(type,e=>scrubInput.push({type,x:e.clientX,y:e.clientY,trusted:e.isTrusted}),true);
    window.scrubFrames=[];
    Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
      Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
      gl.Map=new Proxy(gl.Map,{construct(T,args){return window.observedTerrain=new T(...args);}});
    }});
  `});
  await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  const touch=width===375;
  if(touch)await b.cmd('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  const rect=async(selector,scroll=false)=>{
    if(scroll)await b.js(`document.querySelector('${selector}').scrollIntoView({block:'center'})`);
    return b.js(`document.querySelector('${selector}').getBoundingClientRect().toJSON()`);
  };
  const input=async(type,x,y)=>{
    const count=await b.js('scrubInput.length');
    if(touch)await b.cmd('Input.dispatchTouchEvent',{type:{down:'touchStart',move:'touchMove',up:'touchEnd',cancel:'touchCancel'}[type],
      touchPoints:['up','cancel'].includes(type)?[]:[{x,y,id:0}]});
    else await b.cmd('Input.dispatchMouseEvent',{type:{down:'mousePressed',move:'mouseMoved',up:'mouseReleased'}[type],
      x,y,button:'left',buttons:type==='up'?0:1,clickCount:type==='move'?0:1});
    await until(()=>b.js(`scrubInput.slice(${count}).some(e=>e.type==='pointer${type}'&&e.trusted)`));
  };
  const tap=async(selector,scroll=false)=>{
    selector=await exposePlayerTarget(b,selector);
    const r=await rect(selector,scroll),x=r.x+r.width/2,y=r.y+r.height/2;
    const hit=await b.js(`({hit:document.querySelector('${selector}').contains(document.elementFromPoint(${x},${y})),
      landing:document.getElementById('landing').hidden,player:document.getElementById('player').hidden,
      at:document.elementFromPoint(${x},${y})?.outerHTML.slice(0,180)})`);
    assert.ok(hit.hit,JSON.stringify({selector,r,...hit}));
    await input('down',x,y);await input('up',x,y);
  };
  const key=async(key,type='keyDown')=>b.cmd('Input.dispatchKeyEvent',{type,key,code:key});
  const state=()=>b.js(`({
    ...document.getElementById('cockpit').dataset,
    model:window.scrubRead().model.snapshot(),trial:window.scrubRead().model.exportTrial(),
    seeks:window.scrubSeeks||0,
    playing:document.getElementById('play').getAttribute('aria-label')==='Pause route preview',
    camera:JSON.parse(document.getElementById('terrain').dataset.camera||'{}'),
    slider:Number(document.getElementById('player-profile').getAttribute('aria-valuenow')),
    rate:document.getElementById('playback-rate').value,
    notice:document.getElementById('ride-notice').textContent
  })`);
  const point=async fraction=>{
    const r=await rect('#player-profile');return {x:Math.max(2,Math.min(width-2,r.x+r.width*fraction)),y:r.y+r.height/2};
  };
  const move=async(type,fraction)=>{
    const p=await point(fraction);await input(type,p.x,p.y);
  };
  const frozen=(a,b)=>{
    assert.equal(a.model.simulationSeconds,b.model.simulationSeconds);
    assert.equal(a.model.pedalWorkKJ,b.model.pedalWorkKJ);
    assert.deepEqual(a.trial,b.trial);
    assert.equal(a.seeks,b.seeks);
  };
  await tap('#fly');await currentTerrain(b);
  assert.equal(await b.js(`document.getElementById('profile-panel').hidden`),false);
  assert.equal(await b.js(`document.getElementById('profile-details').hidden`),true);
  await tap('#view-side');await tap('#zoom-nearer');await currentTerrain(b);
  await screenshot(b,`scrub-${width}-initial`);
  const layout=await b.js(`({
    road:document.querySelector('.player-bottom').getBoundingClientRect().top-
      Math.max(...['.player-header','.camera-distance','.player-status'].map(s=>document.querySelector(s).getBoundingClientRect().bottom)),
    profile:document.getElementById('profile-panel').getBoundingClientRect().height,
    scroll:document.getElementById('player').scrollTop,width:document.getElementById('player').scrollWidth
  })`);
  assert.ok(layout.road>=height*.18,JSON.stringify(layout));
  assert.ok(layout.profile<=100);assert.equal(layout.scroll,0);assert.equal(layout.width,width);
  for(const selector of ['#play','#ride-cadence','#view-side','#zoom-nearer']) {
    const r=await rect(selector);assert.ok(r.top>=0&&r.bottom<=height,JSON.stringify({selector,r}));
  }
  // The compact profile directly owns the steady model's seek transaction.
  await b.js(`document.getElementById('player').scrollTop=0`);
  const original=await state();
  await b.js(`(${observeBobPixels.toString()})({onComposition:sample=>{
    if(!window.observeScrubFrames)return;
    const el=document.getElementById('terrain'),current=scrubRead();
    const controls=['view-chase','view-aerial','view-side','view-cinematic','zoom-nearer','zoom-farther'].map(id=>{
      const button=document.getElementById(id),r=button.getBoundingClientRect();
      return {id,enabled:!button.disabled,hit:button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
    });
    scrubFrames.push({...sample,...JSON.parse(el.dataset.camera||'{}'),
      supported:current.status==='supported',loading:current.routeLoading,
      expectedIdentity:current.identity,expectedDistance:current.distance,generation:current.generation,
      geometry:sample.surface==='outline'?sample.geometry:JSON.parse(el.dataset.frame||'{}').geometrySha256,
      nativeVisibility:getComputedStyle(el).visibility,
      online:document.getElementById('player').classList.contains('online'),controls});
  }});observedTerrain.triggerRepaint();true`);
  // Prime the real native readback before asserting compositions against it;
  // do not treat an uninitialized observer as a missing rendered route.
  await until(()=>b.js('bobPixels.length>0'));
  await b.js('window.observeScrubFrames=true');
  await move('down',.2);let preview=await state();
  const boundary=preview;
  await move('move',.55);preview=await state();frozen(preview,boundary);
  assert.ok(Number(preview.distance)>Number(boundary.distance));
  assert.notEqual(preview.model.distanceM,Number(preview.distance));
  assert.equal(preview.origin,original.origin);assert.equal(preview.history,original.history);
  assert.equal(preview.slider,550);
  await move('move',.1);const backward=await state();frozen(backward,boundary);
  assert.ok(Number(backward.distance)<Number(preview.distance));
  assert.equal(backward.camera.view,original.camera.view);
  assert.equal(backward.camera.desiredZoom,original.camera.desiredZoom);
  await sleep(100);frozen(await state(),boundary);
  await screenshot(b,`scrub-${width}-preview`);
  // Native Escape restores the original trial and pinned comparison. Release
  // after cancellation cannot commit the now-stale pointer.
  await key('Escape');await key('Escape','keyUp');await move('up',.1);
  const cancelled=await state();frozen(cancelled,boundary);
  assert.equal(cancelled.distance,original.distance);
  assert.equal(cancelled.playing,false);
  await move('down',.2);await move('move',.35);await move('move',.15);await move('up',.15);
  const committed=await state();
  assert.equal(committed.seeks,original.seeks+1);
  assert.ok(Number(committed.seconds)>0);assert.ok(Number(committed.work)>0);assert.equal(committed.history,'0');
  assert.equal(committed.origin,committed.distance);assert.equal(committed.playing,false);
  assert.match(committed.notice,/selected position/);
  const nearest = [34,50].flatMap(frontTeeth => [11,13,15,17,19,21,24,28,32,34]
    .map(rearTeeth => ({frontTeeth,rearTeeth})))
    .sort((a,b) => Math.abs(committed.model.speedMps*60/(2.105*a.frontTeeth/a.rearTeeth)-90) -
      Math.abs(committed.model.speedMps*60/(2.105*b.frontTeeth/b.rearTeeth)-90))[0];
  assert.deepEqual(committed.model.gear,nearest,'Committed position selects its own feasible automatic gear');
  assert.deepEqual(committed.trial.initialControl,original.trial.initialControl,'No manual control mutation');
  assert.deepEqual(committed.model.assumptions,original.model.assumptions);
  assert.equal(committed.model.effortFraction,original.model.effortFraction);
  assert.equal(committed.rate,original.rate);
  // Playing pauses at a model boundary for the whole gesture; release outside
  // the profile vertically still commits once and resumes without catch-up.
  await tap('#play');await until(async()=>Number((await state()).seconds)>1);
  await move('down',.3);const playingBoundary=await state();
  assert.equal(playingBoundary.playing,false);
  await move('move',.6);await sleep(100);frozen(await state(),playingBoundary);
  const outside=await point(.4);
  await input('move',outside.x,outside.y-100);await input('up',outside.x,outside.y-100);
  assert.equal((await state()).playing,true);
  await until(async()=>Number((await state()).seconds)>1);
  await tap('#play');const resumed=await state();
  assert.equal(resumed.seeks,playingBoundary.seeks+1);
  assert.ok(Number(resumed.work)>0);
  assert.ok(Number(resumed.seconds)>Number(committed.seconds),'Steady accounting follows committed route position');
  // TouchCancel is a real trusted browser cancellation, not a dispatched DOM
  // event. Playing cancellation restores its original position/accounting.
  await tap('#play');await move('down',.7);const cancelPlaying=await state();
  if(touch)await input('cancel');
  else {await key('Escape');await key('Escape','keyUp');await move('up',.7);}
  assert.equal((await state()).playing,true);
  await tap('#play');assert.equal((await state()).seeks,cancelPlaying.seeks);
  // Keyboard repeat is one transaction until keyup, including reverse travel.
  await b.js(`document.getElementById('player-profile').focus({preventScroll:true})`);
  const beforeKey=await state();
  await key('ArrowRight');await key('ArrowRight');await key('ArrowLeft');
  frozen(await state(),beforeKey);
  assert.equal(Number((await state()).distance),Number(beforeKey.distance)+250);
  await key('ArrowLeft','keyUp');assert.equal((await state()).seeks,beforeKey.seeks+1);
  const beforeKeyCancel=await state();
  await key('ArrowRight');await key('Escape');await key('Escape','keyUp');await key('ArrowRight','keyUp');
  frozen(await state(),beforeKeyCancel);assert.equal((await state()).distance,beforeKeyCancel.distance);
  // Both clamped endpoints and repeated gestures.
  await move('down',.5);await move('move',-.1);await move('up',-.1);
  assert.equal((await state()).distance,'0');
  await tap('#play');await move('down',.5);await move('move',1.1);await move('up',1.1);
  assert.equal((await state()).motion,'finished');assert.equal((await state()).playing,false);
  await key('Home');await key('Home','keyUp');
  await move('down',.2);await move('up',.2);
  assert.equal((await state()).playing,false);
  const frames=await b.js('window.observeScrubFrames=false;scrubFrames');
  const raw=await b.js('({native:bobPixels,compositions:bobCompositions})');
  if(process.env.RIDE_EXPLORER_EVIDENCE_DIR) {
    await mkdir(process.env.RIDE_EXPLORER_EVIDENCE_DIR,{recursive:true});
    await writeFile(join(process.env.RIDE_EXPLORER_EVIDENCE_DIR,`scrub-${width}-surfaces.json`),
      JSON.stringify({toleranceCssPx:1.5,frames,...raw},null,2));
  }
  const currentSurface=p=>p.supported&&!p.loading&&['terrain','outline'].includes(p.surface)&&
    (p.surface==='terrain'&&p.markerHidden&&!p.visible ||
      p.visible&&p.inkDistance!==null&&p.inkDistance<=1.5)&&
    p.route===p.expectedIdentity?.routeId&&p.geometry===p.expectedIdentity?.geometrySha256&&
    p.distanceM===p.profileDistance&&p.distanceM===p.expectedDistance&&
    (p.surface!=='terrain'||p.drawnRoute===p.route)&&
    p.online&&p.controls.every(c=>c.enabled&&c.hit);
  t.diagnostic(JSON.stringify({surfaces:frames.reduce((a,p)=>(a[p.surface]=(a[p.surface]||0)+1,a),{}),
    rawMissingNativeInk:raw.native.filter(p=>p.inkDistance===null||p.inkDistance>1.5).length,
    surfaceFailures:frames.filter(p=>!currentSurface(p)).slice(0,8)}));
  assert.ok(frames.length>2);
  assert.ok(frames.some(p=>p.visible)&&frames.some(p=>p.markerHidden),
    'Exercise native presentation AND actual pending marker frames');
  assert.ok(frames.every(p=>p.surface==='terrain'),'Same-route scrub never hides the base map');
  assert.ok(frames.every(currentSurface),
    'Every exposed scrub marker is current within 1.5 CSS px; pending markers hide with usable camera controls');
  // Loading is not a substitute for an established supported scrub surface.
  // These negative controls protect the assertion against weak any-surface,
  // DOM-existence, stale-identity or relaxed-tolerance replacements.
  for(const sample of [frames.find(p=>p.visible)])
    for(const bad of [{visible:false},{inkDistance:null},{inkDistance:1.5001},{surface:'loading',loading:true},
      {supported:false},{route:'stale-route'},{geometry:'stale-geometry'},{distanceM:sample.distanceM+1},
      {controls:[{enabled:false,hit:true}]},{controls:[{enabled:true,hit:false}]}])
      assert.equal(currentSurface({...sample,...bad}),false,JSON.stringify(bad));
  assert.ok(frames.every(p=>p.view===original.camera.view&&p.desiredZoom===original.camera.desiredZoom),
    'Spatial previews never replace selected viewpoint/zoom');
  // Route/back cancels and old pointerup cannot modify the replacement.
  await tap('#play');
  await move('down',.4);
  await select(b,'player-route','rwgps-57873112');await ready(b);
  const changed=await state();await move('up',.8);
  assert.equal((await state()).distance,changed.distance);assert.equal(changed.distance,'0');
  await currentTerrain(b);
  await move('down',.4);
  // Native keyboard navigation out of the gesture, then Back.
  await key('Escape');await key('Escape','keyUp');await move('up',.4);
  await tap('#back');await tap('#fly');await currentTerrain(b);
  await move('down',.5);
  await b.js(`document.getElementById('back').click()`); // lifecycle while pointer is held
  await move('up',.8);await tap('#fly');await currentTerrain(b);
  assert.equal((await state()).distance,'0');
  t.diagnostic('Route replacement and Back/re-entry pointer-release fences completed.');
  // A second tab hides the document through Chrome's own lifecycle.
  await tap('#play');
  await move('down',.6);const beforeHidden=await state();
  const {targetId}=await b.cmd('Target.createTarget',{url:'about:blank'});
  const targets=await b.cmd('Target.getTargets');
  const own=targets.targetInfos.find(t=>t.url===f.base);
  await b.cmd('Target.activateTarget',{targetId});
  await until(()=>b.js('document.hidden'));
  await b.cmd('Target.closeTarget',{targetId});
  await b.cmd('Target.activateTarget',{targetId:own.targetId});
  await until(()=>b.js('!document.hidden'));
  await move('up',.6);
  assert.equal((await state()).distance,String(beforeHidden.model.distanceM));
  assert.equal((await state()).seeks,beforeHidden.seeks);
  assert.equal((await state()).playing,false);
  t.diagnostic('Native hidden-tab cancellation completed without a stale seek or resumed clock.');
  // The secondary native range must read its new value BEFORE pausing flushes
  // the old position. This also covers keyboard-only range users.
  await tap('#profile-details-toggle');
  await rect('#seek',true);
  await b.js(`document.getElementById('seek').focus({preventScroll:true})`);
  const beforeRange=await state();
  await key('ArrowRight');await key('ArrowRight','keyUp');
  assert.ok(Number((await state()).distance)>Number(beforeRange.distance));
  assert.equal((await state()).seeks,beforeRange.seeks+1);
  await tap('#profile-details-toggle',true);
  await b.js(`document.documentElement.style.fontSize='200%';document.getElementById('player').scrollTop=0`);
  await screenshot(b,`scrub-${width}-text200-road`);
  for(const selector of ['#view-chase','#zoom-nearer','#player-profile','#play']) {
    await tap(selector,true);
    if(selector==='#play')await tap(selector);
  }
  const cadence=await rect('#ride-cadence',true);assert.ok(cadence.top>=0&&cadence.bottom<=height);
  assert.equal(await b.js(`document.getElementById('player').scrollWidth`),width);
  await screenshot(b,`scrub-${width}-text200-controls`);
  assert.deepEqual(b.exceptions,[]);
  t.diagnostic('Native secondary range and enlarged-text interaction tail completed.');
  t.diagnostic(JSON.stringify({layout,renderFrames:frames.length,counts:{seeks:(await state()).seeks,clears:(await state()).clears}}));
});

test('built root live Chrome: Grappa play, off-rider manual pan/zoom/return, route switch and back at desktop/375',async t=>{
  const f=await fixture(t);
  for (const [width,height] of [[1440,900],[375,812]]) {
    const b=await f.chrome();
    await b.cmd('Page.enable');
    await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
      window.maps=[];
      Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
        Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
        gl.Map=new Proxy(gl.Map,{construct(T,args){const m=new T(...args);maps.push(m);return window.observedTerrain=m;}});
      }});`});
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await b.cmd('Page.navigate',{url:f.base});await ready(b);
    const state=()=>b.js(`({
      proof:JSON.parse(document.getElementById('terrain').dataset.frame||'{}'),
      online:document.getElementById('player').classList.contains('online'),
      status:document.getElementById('terrain-status').textContent,
      distance:Number(document.getElementById('terrain').dataset.distance),
      playing:document.getElementById('play').getAttribute('aria-label')==='Pause route preview'
    })`);
    const terrainReady=async()=>{
      const proof=await currentTerrain(b);
      return {...await state(),proof};
    };
    await click(b,'fly');await terrainReady();
    await seek(b,200);
    await terrainReady();
    assert.ok(Math.abs((await state()).distance-12631.55847518496)<.01);
    await screenshot(b,`sections-${width}-main-climb-terrain`);
    await click(b,'profile-close');
    await screenshot(b,`sections-${width}-main-climb-terrain-closed`);
    const sectionLayout=await b.js(`(()=>{
      const marker=document.querySelector('#terrain .route-rider').getBoundingClientRect();
      const top=Math.max(...['.player-header','.camera-distance','.player-status']
        .map(s=>document.querySelector(s).getBoundingClientRect().bottom));
      const bottom=document.querySelector('.player-bottom').getBoundingClientRect().top;
      return {top,bottom,marker:marker.toJSON(),spatial:bottom-top};
    })()`);
    assert.ok(sectionLayout.marker.top>=sectionLayout.top && sectionLayout.marker.bottom<=sectionLayout.bottom,JSON.stringify(sectionLayout));
    assert.ok(await b.js(`document.getElementById('player-surface').getBoundingClientRect().height>=100`),
      'Bounded terrain remains large enough to inspect with the current responsive HUD');
    t.diagnostic(JSON.stringify({width,height,sectionLayout}));
    await terrainReady();
    assert.ok(Math.abs((await state()).distance-12631.55847518496)<.01);
    await seek(b,200);await terrainReady();
    assert.ok(await b.js(`parseFloat(document.getElementById('ride-grade').textContent)>5`));
    await b.js(`(()=>{
      window.cockpitMotion={renders:[],hidden:0,mismatch:0};
      let previous;
      const sample=()=>{
        const terrain=document.getElementById('terrain'),pose=terrain.dataset.pose;
        if(pose && pose!==previous) {
          const center=observedTerrain.getCenter();
          cockpitMotion.renders.push({at:performance.now(),center:[center.lng,center.lat]});
          previous=pose;
        }
        if(getComputedStyle(terrain).visibility!=='visible')cockpitMotion.hidden++;
        if(Number(terrain.dataset.distance)!==Number(document.getElementById('cockpit').dataset.distance))cockpitMotion.mismatch++;
      };
      observedTerrain.on('render',sample);
      cockpitMotion.dispose=()=>observedTerrain.off('render',sample);
    })()`);
    await click(b,'play');
    await sleep(12000);
    assert.equal((await state()).playing,true,'Actual simulation remains playing during measured interval');
    await click(b,'play');await terrainReady();
    const motion=await b.js(`cockpitMotion.dispose();({...cockpitMotion,dispose:undefined})`);
    const intervals=motion.renders.slice(1).map((s,i)=>s.at-motion.renders[i].at).sort((a,b)=>a-b);
    assert.ok(motion.renders.length>300,'Continuous actual model-driven rendered poses, not 200ms steps');
    assert.ok(intervals[Math.floor(intervals.length*.95)]<50);
    assert.equal(motion.hidden,0);assert.equal(motion.mismatch,0);
    assert.ok(motion.renders.at(-1).center.some((n,i)=>n!==motion.renders[0].center[i]));
    const spatial=await b.js(`document.querySelector('.player-bottom').getBoundingClientRect().top-
      Math.max(...['.player-header','.camera-distance','.player-status'].map(s=>document.querySelector(s).getBoundingClientRect().bottom))`);
    assert.ok(await b.js(`document.getElementById('player-surface').getBoundingClientRect().height>=100`),
      'Live bounded terrain retains useful height');
    await screenshot(b,`cockpit-${width}-grappa-climb-terrain`);
    t.diagnostic(JSON.stringify({width,height,spatial,modelRate:16,climbMotion:{
      frames:motion.renders.length,median:intervals[Math.floor(intervals.length*.5)],
      p95:intervals[Math.floor(intervals.length*.95)],max:intervals.at(-1)}}));
    const beforeDrag=(await state()).distance;
    await click(b,'play');
    await until(async()=>(await state()).distance>beforeDrag);
    // Browser input, not untrusted synthetic DOM events. Two in-viewport drags
    // move the rider off screen without relying on pointer delivery beyond the
    // browser window. No camera/proof/timing overrides.
    const surface=await b.js(`document.getElementById('terrain').getBoundingClientRect().toJSON()`);
    const startX=surface.x+surface.width/2,startY=surface.y+surface.height/2;
    for (let drag=0;drag<2;drag++) {
      await b.cmd('Input.dispatchMouseEvent',{type:'mouseMoved',x:startX,y:startY});
      await b.cmd('Input.dispatchMouseEvent',{type:'mousePressed',x:startX,y:startY,button:'left',buttons:1,clickCount:1});
      for (let i=1;i<=8;i++) {
        await b.cmd('Input.dispatchMouseEvent',{type:'mouseMoved',
          x:startX+i*surface.width*.35/8,y:startY,button:'left',buttons:1});
        await sleep(40);
      }
      await b.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',x:surface.x+surface.width*.85,y:startY,button:'left',clickCount:1});
    }
    await sleep(3500);
    t.diagnostic(JSON.stringify({manualProbe:await state(),viewport:await b.js(`({
      hit:document.elementFromPoint(innerWidth/2,innerHeight/2)?.outerHTML?.slice(0,200),
      canvas:observedTerrain.getCanvas().getBoundingClientRect().toJSON(),
      dragEnabled:observedTerrain.dragPan.isEnabled(),dragging:observedTerrain.isMoving(),
      profileHidden:document.getElementById('profile-panel').hidden
    })`)}));
    const manual=await terrainReady();
    assert.equal(manual.proof.mode,'manual',JSON.stringify(manual));assert.equal(manual.playing,true);
    assert.equal(await b.js(`(()=>{
      const rider=observedTerrain._markers.find(m=>m.getElement().classList.contains('route-rider'));
      const p=observedTerrain.project(rider.getLngLat()),el=document.getElementById('terrain');
      return p.x<0||p.y<0||p.x>el.clientWidth||p.y>el.clientHeight;
    })()`),true,'Trusted pan puts rider outside the actual bounded map viewport');
    const zoom=await b.js('observedTerrain.getZoom()');
    await b.cmd('Input.dispatchMouseEvent',{type:'mouseWheel',x:startX,y:startY,deltaX:0,deltaY:-100});
    await sleep(3500);await terrainReady();
    assert.notEqual(await b.js('observedTerrain.getZoom()'),zoom);
    assert.ok((await state()).distance>manual.distance);
    await click(b,'return-rider');const returned=await terrainReady();
    assert.equal(returned.proof.mode,'follow');assert.equal(returned.playing,true);
    assert.ok(returned.distance>manual.distance);
    for (const key of ['framed','aligned','clear','road','elevation','imagery']) assert.equal(returned.proof[key],true,key);
    await click(b,'play');await terrainReady();
    assert.equal((await state()).playing,false);
    const overviewDistance=(await state()).distance;
    assert.equal((await state()).distance,overviewDistance,'Paused framing changes retain the current distance, not an earlier moving sample');
    assert.equal(await b.js(`observedTerrain.getPitch()`),20,
      'Return preserves the shared Birds-eye preset, not the retired 45-degree follow');
    await select(b,'player-route','rwgps-57873112');await ready(b);await terrainReady();
    assert.equal(await b.js(`maps.length===1 && !maps[0]._removed`),true,
      'Compatible public route selection retains the sole renderer');
    await seek(b,200);await terrainReady();
    assert.notEqual((await state()).distance,10750);
    assert.equal(await b.js(`document.getElementById('terrain').dataset.section`),
      await b.js(`document.getElementById('profile-range').dataset.chapterId`));
    await screenshot(b,`sections-${width}-asolo-terrain`);
    await click(b,'back');
    assert.equal(await b.js(`document.querySelectorAll('#terrain canvas').length`),0);
    assert.equal(await b.js(`document.activeElement.id`),'fly');
    assert.deepEqual(b.exceptions,[]);
    t.diagnostic(JSON.stringify({width,height,manual:manual.proof,returned:returned.proof}));
  }
});

// nvn.3: independent, opt-in measurement. No comparison/pin flow, retired
// viewpoint, production cache policy, cache disabling, or timeout retries.
// Keep this workload/version fixed for .4/.5, including failed checkpoints.
const cacheJourneyVersion='nvn3-v1';
const cacheSyntheticVersion='public-route-surface-v2';
function cacheTile(url) {
  let path;
  try {path=new URL(url).pathname;} catch {return null;}
  const m=path.match(/\/(mapbox\.satellite|mapbox\.mapbox-terrain-dem-v1|nvn3-satellite|nvn3-dem)\/(\d+)\/(\d+)\/(\d+)([^/]*)$/);
  if(!m)return null;
  const source=m[1].includes('satellite')?'satellite':'dem';
  return {source,z:Number(m[2]),key:`${source}/${m[2]}/${m[3]}/${m[4]}${m[5]}`};
}
const cacheDigest=value=>createHash('sha256').update(value).digest('hex');
function cacheNetwork() {
  const rows=[],pending=new Map();
  let phase='setup';
  return {rows,setPhase(value){phase=value;},
    async settle() {
      // One bounded passive drain, not a workload/request retry. Canceled
      // requests are terminal but their missing loadingFinished bytes unknown.
      const start=performance.now();
      while(rows.some(r=>r.finish===undefined&&!r.failed)&&performance.now()-start<1000)await sleep(25);
      return {waitMs:performance.now()-start,pending:rows.filter(r=>r.finish===undefined&&!r.failed).length};
    },onEvent(e) {
    const p=e.params;
    if(e.method==='Network.requestWillBeSent') {
      const tile=cacheTile(p.request.url);
      if(tile){const row={...tile,phase,start:p.timestamp};
        rows.push(row);pending.set(p.requestId,row);}
    }
    const row=pending.get(p?.requestId);if(!row)return;
    if(e.method==='Network.requestServedFromCache')row.servedFromCache=true;
    if(e.method==='Network.responseReceived')Object.assign(row,{
      status:p.response.status,disk:!!p.response.fromDiskCache,worker:!!p.response.fromServiceWorker,
      response:p.timestamp,
    });
    if(e.method==='Network.responseReceivedExtraInfo')row.wireStatus=p.statusCode;
    if(e.method==='Network.loadingFinished')Object.assign(row,{bytes:p.encodedDataLength,finish:p.timestamp});
    if(e.method==='Network.dataReceived') {
      row.encodedChunkBytes=(row.encodedChunkBytes??0)+p.encodedDataLength;
      row.decodedChunkBytes=(row.decodedChunkBytes??0)+p.dataLength;
    }
    if(e.method==='Network.loadingFailed')Object.assign(row,{failed:true,canceled:!!p.canceled,failedAt:p.timestamp});
  }};
}
function cacheSourceSummary(network,attempts,cache) {
  return Object.fromEntries(['satellite','dem'].map(source=>{
    const n=network.filter(r=>r.source===source),a=attempts.filter(r=>r.source===source);
    const c=cache.filter(r=>r.source===source),matches=c.filter(r=>r.name==='match');
    return [source,{
      transformAttempts:a.length,uniqueAttemptedTiles:new Set(a.map(r=>r.key)).size,
      uniqueAttemptedIdentities:[...new Set(a.map(r=>cacheDigest(r.key)))].sort(),
      cdpRequests:n.length,uniqueCDPTiles:new Set(n.map(r=>r.key)).size,
      loadingFinished:n.filter(r=>r.finish!==undefined).length,
      transferredBytesObserved:n.reduce((sum,r)=>sum+(r.bytes??0),0),
      transferredBytesTotal:n.every(r=>r.bytes!==undefined)?n.reduce((sum,r)=>sum+r.bytes,0):null,
      transferredBytesComplete:n.every(r=>r.bytes!==undefined),
      requestsWithPositiveTransferredBytes:n.filter(r=>r.bytes>0).length,
      incompleteOrFailed:n.filter(r=>r.finish===undefined).length,
      canceled:n.filter(r=>r.canceled).length,
      failedNotCanceled:n.filter(r=>r.failed&&!r.canceled).length,
      pending:n.filter(r=>r.finish===undefined&&!r.failed).length,
      unfinishedEncodedChunkBytesObserved:n.filter(r=>r.finish===undefined)
        .reduce((sum,r)=>sum+(r.encodedChunkBytes??0),0),
      unfinishedChunkObservations:n.filter(r=>r.finish===undefined&&r.encodedChunkBytes!==undefined).length,
      chunkObservation:'CDP dataReceived payload only, not loadingFinished total/header/TLS bytes',
      diskHits:n.filter(r=>r.disk).length,serviceWorkerHits:n.filter(r=>r.worker).length,
      memoryOrOtherCacheSignals:n.filter(r=>r.servedFromCache&&!r.disk&&!r.worker).length,
      memoryHits:null, // CDP servedFromCache does not uniquely identify memory.
      revalidated304:n.filter(r=>r.wireStatus===304||r.status===304).length,
      wireStatusUnknown:n.filter(r=>r.wireStatus===undefined).length,
      revalidationObservation:'304 only; extra-info may be absent',
      sdkCacheMatchCalls:matches.length,sdkCacheResponseMatches:matches.filter(r=>r.hit).length,
      sdkFreshResponseMatches:matches.filter(r=>r.fresh).length,
      sdkCacheHits:matches.length?matches.filter(r=>r.fresh).length:null,
      sdkCachePuts:c.filter(r=>r.name==='put'&&r.end!==undefined&&!r.error).length,
      sdkCacheObservation:'page realm only; fresh matches follow pinned SDK predicate, worker consumption unknown',
      zooms:[...new Set(a.map(r=>r.z))].sort((a,b)=>a-b),
    }];
  }));
}

// Installed before SDK initialization; transparent calls/results, no tile
// requests of our own. Raw public tile keys exist only in process memory;
// retained evidence uses aggregate counts and SHA256 normalized identities.
function installCacheJourney(tileOrigin,settlementObserver,retentionCap=null) {
  const state=window.cacheJourney={attempts:[],cache:[],maps:[],decode:[],longTasks:[],phase:'setup'};
  // .5 comparison only: public constructor option, never private cache writes.
  // Count actual page WebGL texture calls, not guessed GPU bytes. Weak tracking
  // avoids extending the lifetime of the resources being measured.
  if(retentionCap!==null) {
    state.textures={created:0,deleted:0,live:0,peak:0,allocationNulls:0};
    const live=new WeakSet();
    for(const T of [window.WebGLRenderingContext,window.WebGL2RenderingContext].filter(Boolean)) {
      const create=T.prototype.createTexture,remove=T.prototype.deleteTexture;
      T.prototype.createTexture=function(...args) {
        const texture=create.apply(this,args),s=state.textures;
        if(texture){live.add(texture);s.created++;s.live++;s.peak=Math.max(s.peak,s.live);}
        else s.allocationNulls++;
        return texture;
      };
      T.prototype.deleteTexture=function(texture) {
        const result=remove.call(this,texture);
        if(texture&&live.delete(texture)){state.textures.deleted++;state.textures.live--;}
        return result;
      };
    }
  }
  const tile=window.cacheJourneyTile;
  for(const name of ['match','put','delete']) {
    const original=Cache.prototype[name];
    Cache.prototype[name]=function(...args) {
      const identity=tile(typeof args[0]==='string'?args[0]:args[0]?.url);
      const row=identity?{...identity,name,phase:state.phase,start:performance.now()}:null;
      if(row)state.cache.push(row);
      const result=original.apply(this,args);
      if(row)result.then(value=>{
        row.end=performance.now();
        if(name==='match') {
          row.hit=!!value;
          row.fresh=!!value&&new Date(value.headers.get('Expires')||0)>Date.now()&&
            !/(?:^|,)\s*no-cache\b/i.test(value.headers.get('Cache-Control')||'');
        }
      },()=>{row.error=true;});
      return result;
    };
  }
  if(window.createImageBitmap) {
    const original=window.createImageBitmap;
    window.createImageBitmap=function(...args) {
      const row={phase:state.phase,start:performance.now()};state.decode.push(row);
      const result=original.apply(this,args);
      result.then(()=>{row.end=performance.now();},()=>{row.error=true;});
      return result;
    };
  }
  state.longTasksSupported=PerformanceObserver.supportedEntryTypes.includes('longtask');
  if(state.longTasksSupported)new PerformanceObserver(list=>{
    for(const entry of list.getEntries())state.longTasks.push({phase:state.phase,duration:entry.duration});
  }).observe({type:'longtask',buffered:true});
  Object.defineProperty(window,'mapboxgl',{configurable:true,set(gl){
    Object.defineProperty(window,'mapboxgl',{value:gl,configurable:true});
    state.sdkVersion=gl.version;
    gl.Map=new Proxy(gl.Map,{construct(T,args){
      const options=args[0],transform=options.transformRequest;
      if(retentionCap!==null)options.maxTileCacheSize=retentionCap;
      state.retentionCap=options.maxTileCacheSize;
      if(tileOrigin) {
        // Only synthetic sources change. Native detail ceilings, tile sizes,
        // camera and production imagery/DEM proof are NOT relaxed.
        options.testMode=true;
        options.style.sources.satellite={type:'raster',
          tiles:[tileOrigin+'/nvn3-satellite/{z}/{x}/{y}.png'],tileSize:256,maxzoom:22};
        options.style.sources['rider-dem']={type:'raster-dem',
          tiles:[tileOrigin+'/nvn3-dem/{z}/{x}/{y}.png'],tileSize:512,maxzoom:14};
      }
      options.transformRequest=function(url,type) {
        const identity=type==='Tile'?tile(url):null;
        if(identity)state.attempts.push({...identity,phase:state.phase,at:performance.now()});
        return transform.apply(this,arguments);
      };
      const m=window.cacheJourneyMap=new T(...args);
      const row={created:performance.now(),renders:0,renderCPUms:0,renderMaxMs:0,sourceEvents:{},
        nativeRenderObservable:typeof m._render==='function'};
      state.maps.push(row);
      if(row.nativeRenderObservable) {
        const render=m._render;
        m._render=function(...args) {
          const start=performance.now();
          try{return render.apply(this,args);}finally{
            const ms=performance.now()-start;row.renderCPUms+=ms;row.renderMaxMs=Math.max(row.renderMaxMs,ms);
          }
        };
      }
      const sequence=()=>JSON.parse(document.getElementById('terrain').dataset.pose||'{}').sequence;
      m.on('idle',()=>{row.idleSequence=sequence();});
      m.on('render',()=>{row.renders++;});
      m.on('sourcedata',e=>{if(['satellite','rider-dem'].includes(e.sourceId))
        row.sourceEvents[e.sourceId]=(row.sourceEvents[e.sourceId]||0)+1;});
      m.on('remove',()=>{row.removed=true;});
      state.wait=view=>new Promise(resolve=>{
        const el=document.getElementById('terrain'),start=performance.now();
        const read=()=>({online:document.getElementById('player').classList.contains('online'),
          status:document.getElementById('terrain-status').textContent,
          transition:el.dataset.transition==='true',moving:m.isMoving(),loaded:m.areTilesLoaded(),
          sequence:sequence(),view,distanceM:Number(el.dataset.distance),
          proof:JSON.parse(el.dataset.frame||'{}')});
        const finish=(ok,s)=>resolve({ok,waitMs:performance.now()-start,view,
          online:s.online,transition:s.transition,moving:s.moving,loaded:s.loaded,
          proof:Object.fromEntries(['ok','current','imagery','elevation','road','depth','aligned','clear']
            .map(key=>[key,s.proof[key]??null])),
          sourceLimits:{satellite:m.getSource('satellite')?.maxzoom??null,dem:m.getSource('rider-dem')?.maxzoom??null},
          retention:retentionCap===null?null:window.cacheRetentionSnapshot(m),
          sourceTiles:Object.fromEntries(['satellite','rider-dem'].map(id=>{
            const c=m.style?._otherSourceCaches?.[id],tiles=Object.values(c?._tiles??{});
            return [id,{active:c?tiles.length:null,loaded:tiles.filter(t=>t.state==='loaded').length,
              zooms:[...new Set(tiles.map(t=>t.tileID.canonical.z))].sort((a,b)=>a-b),
              retained:c?._cache?.order?.length??null}];
          }))});
        let cancel;
        const timer=setTimeout(()=>{cancel();finish(false,read());},14000);
        cancel=settlementObserver(read,check=>{
          const idle=()=>check('idle'),render=()=>check('render'),observer=new MutationObserver(render);
          observer.observe(el,{attributes:true,attributeFilter:['data-frame']});
          m.on('idle',idle);m.on('render',render);
          if(row.idleSequence!==undefined&&row.idleSequence===sequence())queueMicrotask(idle);
          return ()=>{observer.disconnect();m.off('idle',idle);m.off('render',render);};
        },result=>{clearTimeout(timer);finish(!result.error,result.state);});
        m.triggerRepaint();
      });
      return m;
    }});
  }});
}

// Read-only pinned-2.15 observations; unknown shapes stay unknown. Includes
// active + retained tiles (the constructor cap is only the latter), duplicate
// cover sources and terrain proxies. No claim of total process/GPU memory.
function cacheRetentionSnapshot(m) {
  const terrain=m.painter?.terrain;
  const sources={...m.style?._otherSourceCaches,...m.style?._symbolSourceCaches,
    ...(terrain?.proxySourceCache?{terrainProxy:terrain.proxySourceCache}:{})};
  const tiles=c=>{
    const active=Object.values(c?._tiles??{});
    const retained=c?._cache?.data?Object.values(c._cache.data).flat().map(x=>x.value):null;
    const all=[...new Set([...active,...retained??[]])];
    return {active:c?active.length:null,retained:retained?.length??null,
      max:c?._cache?.max??null,rasterTextures:all.filter(t=>t.texture).length,
      demTextures:all.filter(t=>t.demTexture).length,demBuffers:all.filter(t=>t.dem).length};
  };
  return {sources:Object.fromEntries(Object.entries(sources).map(([id,c])=>[id,tiles(c)])),
    proxyCoords:terrain?.proxyCoords?.length??null,
    textures:window.cacheJourney.textures?{...window.cacheJourney.textures}:null,
    gpuBytes:null};
}

// Deterministic cacheable HTTP tiles, not Fetch.fulfill/no-store cache claims.
// A static public-route-derived field, NOT provider/geographic qualification.
// The old flat 100m fixture contradicted A's 465.8m forward-seek elevation:
// frameEvidence correctly rejects that >300m mismatch. No proof override.
function cacheFixturePNG(size,heightAtPixel) {
  const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
  const chunk=(type,data)=>{const b=Buffer.concat([Buffer.from(type),data]);
    return Buffer.concat([u32(data.length),b,u32(crc32(b))]);};
  const rows=Buffer.alloc(size*(1+size*3));
  for(let y=0;y<size;y++)for(let x=0;x<size;x++) {
    const v=heightAtPixel?Math.round((heightAtPixel(x,y)+10000)*10):0;
    const i=y*(1+size*3)+1+x*3;
    rows[i]=heightAtPixel?v>>16:40+(x%16)*3;
    rows[i+1]=heightAtPixel?(v>>8)&255:90+(y%16)*3;
    rows[i+2]=heightAtPixel?v&255:70;
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([u32(size),u32(size),Buffer.from([8,2,0,0,0])])),
    chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}
const cacheMercator=point=>[(point.lon+180)/360,
  (1-Math.asinh(Math.tan(point.lat*Math.PI/180))/Math.PI)/2];
async function cachePublicTerrain() {
  const {pack}=await readRoutePack('.'),load=createAnalysisStore(pack,p=>readFile(p));
  const analyses=await Promise.all(['rwgps-57873183','rwgps-57874024'].map(id=>{
    const route=pack.catalog.routes.find(r=>r.id===id);assert.ok(route);
    return load(id,route.currentRevisionId);
  }));
  const points=[];
  // Fixed 100m spatial samples of both entire public routes, independent of
  // view, seek or request ordering. No private routes or provider DEM fetched.
  for(const a of analyses)for(let distance=0;distance<=a.distanceM;distance+=100) {
    const p=positionAt(a,distance);
    points.push({xy:cacheMercator(p),height:p.rawElevationM});
  }
  const tree=(points,depth=0)=>{
    if(!points.length)return null;
    const axis=depth%2;
    points.sort((a,b)=>a.xy[axis]-b.xy[axis]);
    const mid=Math.floor(points.length/2);
    const point=points[mid],left=tree(points.slice(0,mid),depth+1),right=tree(points.slice(mid+1),depth+1);
    return {point,axis,left,right,
      minX:Math.min(point.xy[0],left?.minX??Infinity,right?.minX??Infinity),
      maxX:Math.max(point.xy[0],left?.maxX??-Infinity,right?.maxX??-Infinity),
      minY:Math.min(point.xy[1],left?.minY??Infinity,right?.minY??Infinity),
      maxY:Math.max(point.xy[1],left?.maxY??-Infinity,right?.maxY??-Infinity)};
  };
  const root=tree(points),softening=(25/40075016.68557849)**2;
  const height=(x,y)=>{
    const nearest=[];
    const visit=node=>{
      if(!node)return;
      // Exact nearest-neighbour pruning, not a coarser DEM. Axis-only search
      // visits most route anchors for pixels far from a thin winding route;
      // subtree bounds eliminate that CPU cost without changing any weights.
      const boxX=Math.max(node.minX-x,0,x-node.maxX),boxY=Math.max(node.minY-y,0,y-node.maxY);
      if(nearest.length===8&&boxX*boxX+boxY*boxY>nearest[7].d2)return;
      const dx=x-node.point.xy[0],dy=y-node.point.xy[1],d2=dx*dx+dy*dy;
      if(nearest.length<8||d2<nearest[7].d2) {
        let i=nearest.length;
        while(i>0&&d2<nearest[i-1].d2)i--;
        nearest.splice(i,0,{d2,height:node.point.height});
        if(nearest.length>8)nearest.pop();
      }
      const delta=node.axis===0?dx:dy,first=delta<0?'left':'right',second=delta<0?'right':'left';
      visit(node[first]);
      if(nearest.length<8||delta*delta<nearest[7].d2)visit(node[second]);
    };
    visit(root);
    let total=0,weights=0;
    for(const p of nearest){const w=1/(p.d2+softening);total+=w*p.height;weights+=w;}
    return total/weights;
  };
  const tile=(z,x,y)=>cacheFixturePNG(512,(px,py)=>
    height((x+(px+.5)/512)/2**z,(y+(py+.5)/512)/2**z));
  return {height,tile,analyses,provenance:{
    version:cacheSyntheticVersion,anchors:points.length,sampleDistanceM:100,neighbors:8,
    softeningMercatorM:25,formula:'inverse-squared-distance weighted nearest eight public-route samples',
    identities:analyses.map(a=>a.identity),
    heightRangeM:[Math.min(...points.map(p=>p.height)),Math.max(...points.map(p=>p.height))],
  }};
}
async function cacheTileServer(t) {
  const surface=await cachePublicTerrain(),satellite=cacheFixturePNG(256),dem=new Map(),requests=[],tileHashes={},generation=[];
  const server=createServer((req,res)=>{
    const identity=cacheTile('http://localhost'+req.url);
    if(!identity)return res.writeHead(404).end();
    requests.push(identity.source);
    if(identity.source==='dem'&&!dem.has(identity.key)) {
      const [,z,x,y]=identity.key.match(/^dem\/(\d+)\/(\d+)\/(\d+)/);
      const start=performance.now();
      const body=surface.tile(Number(z),Number(x),Number(y));
      generation.push({identity:cacheDigest(identity.key),ms:performance.now()-start});
      dem.set(identity.key,body);tileHashes[cacheDigest(identity.key)]=cacheDigest(body);
    }
    res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'public, max-age=3600',
      'Access-Control-Allow-Origin':'*','Timing-Allow-Origin':'*'}).end(identity.source==='dem'?dem.get(identity.key):satellite);
  });
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  return {origin:`http://127.0.0.1:${server.address().port}`,requests,generation,
    hashes:{satellite:cacheDigest(satellite),dem:tileHashes},surface:surface.provenance};
}

test('cache journey synthetic DEM agrees with public route elevations without weakening the native proof',async t=>{
  const surface=await cachePublicTerrain(),a=surface.analyses[0];
  assert.equal(positionAt(a,a.distanceM*.2).rawElevationM,465.8);
  assert.ok(Math.abs(465.8-100)>300,'Old constant fixture necessarily fails the production elevation check');
  const tiles=new Map(),generation=[];
  const baselineHashes=new Map([[10,'bf183cab13401a18c8807a166c1758ac810c46bc9e9e7a87d07f7574e63a5ef3'],
    [12,'fae0a9abd57edd455d3cf4d13b289853679873a03d3077c5ce2170248f229bf8']]);
  const forward=cacheMercator(positionAt(a,a.distanceM*.2));
  const pixel=(z,tx,ty,px,py)=>{
    const key=[z,tx,ty].join('/');
    if(!tiles.has(key)) {
      const start=performance.now();
      const png=surface.tile(z,tx,ty),idat=[];
      generation.push(performance.now()-start);
      if(baselineHashes.has(z)&&tx===Math.floor(forward[0]*2**z)&&ty===Math.floor(forward[1]*2**z))
        assert.equal(cacheDigest(png),baselineHashes.get(z),'Optimization preserves already measured DEM bytes exactly');
      for(let offset=8;offset<png.length;) {
        const length=png.readUInt32BE(offset),type=png.toString('ascii',offset+4,offset+8);
        if(type==='IDAT')idat.push(png.subarray(offset+8,offset+8+length));
        offset+=length+12;
      }
      tiles.set(key,inflateSync(Buffer.concat(idat)));
    }
    const bytes=tiles.get(key),i=py*(1+512*3)+1+px*3;
    return -10000+(bytes[i]*65536+bytes[i+1]*256+bytes[i+2])*.1;
  };
  for(const a of surface.analyses)for(const fraction of [0,.1,.2]) {
    const p=positionAt(a,a.distanceM*fraction),[x,y]=cacheMercator(p);
    assert.ok(Math.abs(surface.height(x,y)-p.rawElevationM)<100,'Static public-route surface agrees with the fixture route');
    for(const z of [10,12,14]) {
      const tx=Math.floor(x*2**z),ty=Math.floor(y*2**z),px=(x*2**z-tx)*512-.5,py=(y*2**z-ty)*512-.5;
      const x0=Math.floor(px),y0=Math.floor(py),fx=px-x0,fy=py-y0;
      const at=(sx,sy)=>pixel(z,tx+Math.floor(sx/512),ty+Math.floor(sy/512),(sx+512)%512,(sy+512)%512);
      const low=at(x0,y0)*(1-fx)+at(x0+1,y0)*fx,high=at(x0,y0+1)*(1-fx)+at(x0+1,y0+1)*fx;
      const decoded=low*(1-fy)+high*fy;
      assert.ok(Math.abs(decoded-p.rawElevationM)<100,'Native 512px PNG sampling stays within the unchanged 300m proof tolerance');
    }
  }
  assert.ok(surface.provenance.heightRangeM[1]-surface.provenance.heightRangeM[0]>500,'Not flat terrain');
  t.diagnostic(JSON.stringify({nativeDEMTiles:tiles.size,generationMs:generation.reduce((a,b)=>a+b,0),
    maxTileGenerationMs:Math.max(...generation)}));
});

test('cache journey accounting distinguishes attempts, freshness, incomplete transfers and cache signals',()=>{
  assert.equal(cacheTile('https://api.mapbox.com/v4/mapbox.satellite/14/1/2.jpg?access_token=secret').key,
    cacheTile('https://api.mapbox.com/v4/mapbox.satellite/14/1/2.jpg?sku=other').key);
  assert.equal(cacheTile('https://api.mapbox.com/v4/mapbox.satellite.json'),null);
  const a={source:'satellite',key:'satellite/14/1/2.jpg',z:14};
  const result=cacheSourceSummary([{...a,finish:1,bytes:0,disk:true},
    {...a,failed:true},{...a,finish:2,bytes:30,wireStatus:304,servedFromCache:true}],
  [a,a],[{...a,name:'match',hit:true,fresh:false},{...a,name:'match',hit:true,fresh:true}]);
  assert.equal(result.satellite.transformAttempts,2);assert.equal(result.satellite.uniqueAttemptedTiles,1);
  assert.equal(result.satellite.transferredBytesObserved,30);assert.equal(result.satellite.transferredBytesComplete,false);
  assert.equal(result.satellite.transferredBytesTotal,null);
  assert.equal(result.satellite.pending,0);assert.equal(result.satellite.failedNotCanceled,1);
  assert.equal(result.satellite.sdkFreshResponseMatches,1);assert.equal(result.satellite.revalidated304,1);
  assert.equal(result.satellite.memoryHits,null);assert.equal(result.dem.sdkCacheHits,null);
  assert.ok(!JSON.stringify(result).includes('secret'));
  const trace=cacheNetwork(),requestId='synthetic';
  trace.onEvent({method:'Network.requestWillBeSent',params:{requestId,timestamp:1,
    request:{url:'https://example.test/nvn3-satellite/14/1/2.png'}}});
  trace.onEvent({method:'Network.dataReceived',params:{requestId,encodedDataLength:100,dataLength:120}});
  trace.onEvent({method:'Network.loadingFailed',params:{requestId,timestamp:2,canceled:true}});
  const canceled=cacheSourceSummary(trace.rows,[],[]).satellite;
  assert.equal(canceled.canceled,1);assert.equal(canceled.pending,0);
  assert.equal(canceled.unfinishedEncodedChunkBytesObserved,100);
  assert.equal(canceled.transferredBytesObserved,0,'Chunk bytes never impersonate a completed transfer');
  assert.equal(canceled.transferredBytesTotal,null);
});

test('built public renderer reuse: rapid A-B-A, stale loads, failure, off and lifetime ownership',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'kotr27-nvn4-lifecycle-'));
  t.diagnostic(`Lifecycle evidence: ${dir}`);
  const evidence={complete:false,checkpoints:[],limits:'Synthetic public-route DEM, real pinned SDK; not marker/HUD acceptance.'};
  t.after(()=>writeFile(join(dir,'lifecycle.json'),JSON.stringify(evidence,null,2)));
  const f=await fixture(t),tiles=await cacheTileServer(t),jobs=[],network=cacheNetwork();
  const b=await f.chrome((e,cmd)=>{
    network.onEvent(e);
    if(e.method==='Fetch.requestPaused')jobs.push(cmd(
      /\/mapbox-gl\.(js|css)$/.test(new URL(e.params.request.url).pathname)?'Fetch.continueRequest':'Fetch.failRequest',
      {requestId:e.params.requestId,...(/\/mapbox-gl\.(js|css)$/.test(new URL(e.params.request.url).pathname)?{}:{errorReason:'BlockedByClient'})}));
  });
  await b.cmd('Page.enable');await b.cmd('Network.enable');
  await b.cmd('Fetch.enable',{patterns:[{urlPattern:'*mapbox.com/*',requestStage:'Request'}]});
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  const lifecycleProbe=installCacheJourney.toString().replace('state.maps.push(row);',`state.maps.push(row);
    // Delay only the adapter's initial style-ready notification. The SDK and
    // actual HTTP sources continue normally; no proof/result is substituted.
    if(state.maps.length===1) {
      const once=m.once;
      m.once=function(name,fn) {
        return once.call(this,name,name==='style.load'?e=>setTimeout(()=>fn(e),1200):fn);
      };
    }`);
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.cacheJourneyTile=${cacheTile.toString()};
    (${lifecycleProbe})(${JSON.stringify(tiles.origin)},${observeSettledDetail.toString()});
    window.lifecycle={frames:new Map(),max:{},listeners:new Map()};
    const request=window.requestAnimationFrame,cancel=window.cancelAnimationFrame;
    window.requestAnimationFrame=function(fn) {
      // Only the immediate scheduler owns this frame. SDK calls lower in an
      // adapter's stack are SDK work, not extra application playback clocks.
      const caller=new Error().stack.split('\\n')[2];
      const owner=/\\/rider-home\\./.test(caller)?'player':
        /\\/route-terrain-view\\./.test(caller)?(/at verifyMarkers /.test(caller)?'receipt':'adapter'):null;
      const id=request.call(this,time=>{lifecycle.frames.delete(id);fn(time);});
      if(owner) {
        lifecycle.frames.set(id,owner);
        lifecycle.max[owner]=Math.max(lifecycle.max[owner]||0,[...lifecycle.frames.values()].filter(v=>v===owner).length);
      }
      return id;
    };
    window.cancelAnimationFrame=function(id){lifecycle.frames.delete(id);return cancel.call(this,id);};
    for(const name of ['addEventListener','removeEventListener']) {
      const original=EventTarget.prototype[name];
      EventTarget.prototype[name]=function(type,fn,...args) {
        if((this===document && ['visibilitychange','mouseup'].includes(type)) || (this===window && type==='resize')) {
          const key=(this===document?'document:':'window:')+type;
          if(!lifecycle.listeners.has(key))lifecycle.listeners.set(key,new Set());
          lifecycle.listeners.get(key)[name==='addEventListener'?'add':'delete'](fn);
        }
        return original.call(this,type,fn,...args);
      };
    }`});
  const pointer=[...f.files.keys()].find(p=>/^assets\/route-pack\./.test(p));
  const pack=JSON.parse(f.files.get(JSON.parse(f.files.get(pointer)).path));
  const profile=id=>pack.catalog.routes.find(r=>r.id===id).revisions[0].profile.path;
  const A='rwgps-57873183',B='rwgps-57874024';
  let dataGate=Promise.withResolvers();t.after(()=>dataGate.resolve());
  f.fault.path=profile('rwgps-57874121');f.fault.bytes=f.files.get(f.fault.path);f.fault.gate=dataGate;
  await b.cmd('Page.navigate',{url:f.base+'?route='+A});await ready(b);
  const tap=async id=>{
    const selector=await exposePlayerTarget(b,`#${id}`);
    const p=await b.js(`(()=>{
      const el=document.querySelector(${JSON.stringify(selector)}),r=el.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    for(const type of ['mousePressed','mouseReleased'])
      await b.cmd('Input.dispatchMouseEvent',{type,...p,button:'left',clickCount:1});
  };
  await tap('fly');await ready(b);
  await until(()=>b.js('cacheJourney.maps.length===1'));
  assert.equal(await b.js(`!!cacheJourneyMap.getLayer('route')`),false);
  // Rebind twice before adapter style readiness, then prove only current A.
  await select(b,'player-route',B);await ready(b);
  await select(b,'player-route',A);await ready(b);await currentTerrain(b);
  await b.js(`window.lifecycleMap=cacheJourneyMap;
    window.lifecycleSources=['satellite','rider-dem','sat-cover'].map(id=>cacheJourneyMap.getSource(id));
    window.lifecycleMapListeners=Object.fromEntries(Object.entries(cacheJourneyMap._listeners).map(([k,v])=>[k,v.length]));
    window.lifecycleDOM=Object.fromEntries([...lifecycle.listeners].map(([k,v])=>[k,v.size]));`);
  const checkpoint=async label=>{
    const proof=await currentTerrain(b);
    const row=await b.js(`({
      sameMap:cacheJourneyMap===lifecycleMap,
      sameSources:['satellite','rider-dem','sat-cover'].every((id,i)=>cacheJourneyMap.getSource(id)===lifecycleSources[i]),
      maps:cacheJourney.maps.length,removals:cacheJourney.maps.filter(m=>m.removed).length,
      listeners:JSON.stringify(Object.fromEntries(Object.entries(cacheJourneyMap._listeners).map(([k,v])=>[k,v.length])))===JSON.stringify(lifecycleMapListeners),
      dom:JSON.stringify(Object.fromEntries([...lifecycle.listeners].map(([k,v])=>[k,v.size])))===JSON.stringify(lifecycleDOM),
      route:document.getElementById('player-route').value,
      terrain:Number(document.getElementById('terrain').dataset.distance),
      profileRatio:Number(document.getElementById('profile-dot').getAttribute('cx'))/640,
      seekRatio:Number(document.getElementById('seek').value)/1000,
      cockpit:Number(document.getElementById('cockpit').dataset.distance),
      endpoints:document.querySelectorAll('#terrain .route-endpoint').length,
      riders:document.querySelectorAll('#terrain .route-rider').length,
      maxFrames:lifecycle.max
    })`);
    evidence.checkpoints.push({label,...row,proof});
    assert.ok(row.sameMap && row.sameSources && row.listeners && row.dom,JSON.stringify(row));
    assert.equal(row.maps,1);assert.equal(row.removals,0);assert.equal(row.endpoints,2);assert.equal(row.riders,1);
    assert.ok(Math.abs(row.terrain-row.cockpit)<.01);
    assert.ok(Math.abs(row.profileRatio-row.seekRatio)<=.00051,'Profile dot and seek share the presented route position');
    // The existing marker policy's one-shot paint receipt is not a camera or
    // playback scheduler. Check each actual owner, including that receipt.
    assert.ok((row.maxFrames.player??0)<=1 && (row.maxFrames.adapter??0)<=1 && (row.maxFrames.receipt??0)<=1);
    return proof;
  };
  const first=await checkpoint('entry-A');
  assert.ok(first.bindingGeneration>0);
  // Delayed genuine HTTP success, then failure, fenced by selection generation.
  for(const fails of [false,true]) {
    const delayed='rwgps-57874121';
    if(fails)dataGate=Promise.withResolvers();
    f.fault.path=profile(delayed);f.fault.gate=dataGate;f.fault.bytes=fails?null:f.files.get(f.fault.path);
    const start=f.requests.length;
    await select(b,'player-route',delayed);
    assert.equal(await b.js(`document.getElementById('terrain').dataset.frame??null`),null);
    assert.equal(await b.js(`document.getElementById('terrain').style.visibility`),'hidden');
    await until(()=>f.requests.slice(start).some(r=>r.path===f.fault.path));
    await select(b,'player-route',A);await ready(b);
    const completed=f.fault.completed??0;dataGate.resolve();
    await until(()=>f.fault.completed>completed);
    assert.equal((await checkpoint(fails?'stale-failure-A':'stale-success-A')).geometrySha256,first.geometrySha256);
  }
  f.fault.path=null;
  await select(b,'player-route',B);await ready(b);
  const second=await checkpoint('bound-B');assert.notEqual(second.geometrySha256,first.geometrySha256);
  await select(b,'player-route',A);await ready(b);await checkpoint('bound-A');
  for(const view of ['aerial','chase','side','cinematic']) {
    await tap(`view-${view}`);await checkpoint(view);
  }
  await tap('view-aerial');await tap('play');await sleep(600);await tap('play');
  await checkpoint('one-clock-after-play');
  const shot=await b.cmd('Page.captureScreenshot',{format:'png'});
  await writeFile(join(dir,'reused-A.png'),Buffer.from(shot.data,'base64'));
  await tap('offline');await until(()=>b.js('cacheJourney.maps[0].removed===true'));
  const count=network.rows.length;
  await sleep(600);
  assert.equal(network.rows.length,count,'Off starts no new provider tile requests');
  assert.equal(await b.js(`document.querySelectorAll('#terrain canvas').length`),0);
  assert.equal(await b.js('lifecycle.frames.size'),0);
  await tap('offline');await currentTerrain(b);
  assert.equal(await b.js('cacheJourney.maps.length'),2,'Explicit re-enable owns a fresh lifetime');
  // A failed route clears old overlays, not the renderer's lifetime/budget.
  f.fault.path=profile('rwgps-57874121');f.fault.bytes=null;f.fault.gate=null;
  await select(b,'player-route','rwgps-57874121');
  await until(()=>b.js(`document.getElementById('terrain-status').textContent.includes('Selected route unavailable')`));
  assert.equal(await b.js('cacheJourney.maps.filter(m=>m.removed).length'),1);
  assert.equal(await b.js(`document.querySelectorAll('.route-rider,.route-endpoint,#outline-rider').length`),0);
  assert.equal(await b.js(`getComputedStyle(document.getElementById('terrain')).visibility`),'hidden');
  await select(b,'player-route',A);await ready(b);await currentTerrain(b);
  assert.equal(await b.js('cacheJourney.maps.length'),2);
  await b.js(`{
    const canvas=cacheJourneyMap.getCanvas(),gl=canvas.getContext('webgl2')||canvas.getContext('webgl');
    gl.getExtension('WEBGL_lose_context').loseContext();
  }`);
  await until(()=>b.js('cacheJourney.maps[1].removed===true'));
  await select(b,'player-route',B);await ready(b);
  assert.equal(await b.js('cacheJourney.maps.length'),2,'Fatal lifetime is not reset by a compatible switch');
  await select(b,'player-route','rwgps-57874121');
  await until(()=>b.js(`document.getElementById('terrain-status').textContent.includes('Selected route unavailable')`));
  await select(b,'player-route',A);await ready(b);
  assert.equal(await b.js('cacheJourney.maps.length'),2,'A failed selection cannot launder a fatal lifetime');
  assert.equal(await b.js(`document.querySelectorAll('#terrain canvas').length`),0);
  await tap('offline');await tap('offline');await currentTerrain(b);
  assert.equal(await b.js('cacheJourney.maps.length'),3);
  await tap('back');await sleep(250);
  assert.equal(await b.js('lifecycle.frames.size'),0);
  await Promise.all(jobs);assert.deepEqual(b.exceptions,[]);
  evidence.complete=true;
});

test('bounded tile retention reuses a fitting working set and normally refetches evicted tiles',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'kotr27-nvn5-retention-'));
  t.diagnostic(`Retention evidence: ${dir}`);
  const evidence={complete:false,cap:32,checkpoints:[],limitations:
    'Phone viewport, not hardware qualification; cacheable public-route-derived fixture, not provider savings.'};
  t.after(()=>writeFile(join(dir,'retention.json'),JSON.stringify(evidence,null,2)));
  const f=await fixture(t),tiles=await cacheTileServer(t),network=cacheNetwork(),jobs=[];
  const b=await f.chrome((e,cmd)=>{
    network.onEvent(e);
    if(e.method==='Fetch.requestPaused') {
      const sdk=/\/mapbox-gl\.(js|css)$/.test(new URL(e.params.request.url).pathname);
      jobs.push(cmd(sdk?'Fetch.continueRequest':'Fetch.failRequest',
        {requestId:e.params.requestId,...(sdk?{}:{errorReason:'BlockedByClient'})}));
    }
  });
  await b.cmd('Page.enable');await b.cmd('Network.enable');
  await b.cmd('Fetch.enable',{patterns:[{urlPattern:'*mapbox.com/*',requestStage:'Request'}]});
  await b.cmd('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:false});
  await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.cacheJourneyTile=${cacheTile.toString()};
    (${installCacheJourney.toString()})(${JSON.stringify(tiles.origin)},${observeSettledDetail.toString()});`});
  await b.cmd('Page.navigate',{url:f.base});await ready(b);
  const step=async(label,action,view='aerial')=>{
    network.setPhase(label);await b.js(`cacheJourney.phase=${JSON.stringify(label)}`);
    await action();
    await until(()=>b.js('!!cacheJourney?.wait'));
    const r=await b.cmd('Runtime.evaluate',{awaitPromise:true,returnByValue:true,
      expression:`cacheJourney.wait(${JSON.stringify(view)})`});
    assert.ok(!r.exceptionDetails);
    const rendered=r.result.value;evidence.checkpoints.push({label,rendered});
    assert.ok(rendered.ok,`Strict native proof required at ${label}; no retry`);
    assert.equal(rendered.sourceLimits.dem,14);assert.ok(rendered.sourceLimits.satellite>=18);
  };
  await step('entry',async()=>{
    await select(b,'player-route','rwgps-57873183');await ready(b);await click(b,'fly');
  });
  assert.equal(await b.js('cacheJourney.retentionCap'),32,'Exercise production default without overriding it');
  await step('forward',()=>seek(b,200));await step('reverse',()=>seek(b,100));
  const before=await b.js('({attempts:cacheJourney.attempts.length,decode:cacheJourney.decode.length})');
  const requests=tiles.requests.length;
  await step('warm-start',()=>seek(b,0));await step('warm-forward',()=>seek(b,200));
  assert.deepEqual(await b.js('({attempts:cacheJourney.attempts.length,decode:cacheJourney.decode.length})'),before,
    'Fitting visited working set has no extra tile attempts or page bitmap decode');
  assert.equal(tiles.requests.length,requests,'No extra HTTP transfers for the retained working set');
  assert.equal(network.rows.filter(r=>r.phase.startsWith('warm-')).length,0);
  // Normal camera changes, not direct cache manipulation, force finite eviction.
  for(const view of ['chase','side','cinematic'])await step(view,()=>click(b,`view-${view}`),view);
  await step('return-aerial',()=>click(b,'view-aerial'));
  await step('evicted-start',()=>seek(b,0));
  await network.settle();
  const attempts=await b.js('cacheJourney.attempts');
  const visited=new Set(attempts.filter(r=>['entry','forward','reverse'].includes(r.phase)).map(r=>r.key));
  const refetched=network.rows.filter(r=>['return-aerial','evicted-start'].includes(r.phase)&&visited.has(r.key));
  assert.ok(refetched.length>0,'Previously visited tiles really leave the finite SDK cache and are requested again');
  assert.ok(refetched.every(r=>r.finish!==undefined&&!r.failed),'Evicted resources complete normally');
  assert.ok(refetched.every(r=>r.disk||r.servedFromCache),'Normal refetch has an observed HTTP cache signal');
  assert.ok(refetched.every(r=>r.bytes===0),'Cacheable HTTP fixtures satisfy the normal refetch without new transfer');
  evidence.refetched=refetched.map(({key,...r})=>({...r,identity:cacheDigest(key)}));
  await click(b,'offline');
  await until(()=>b.js('cacheJourney.maps[0].removed===true'));
  assert.equal(await b.js(`document.querySelectorAll('#terrain canvas').length`),0);
  const stopped=network.rows.length;await sleep(250);
  assert.equal(network.rows.length,stopped,'Disposal starts no new tile work');
  await Promise.all(jobs);assert.deepEqual(b.exceptions,[]);
  evidence.complete=true;
});

for(const mode of ['synthetic','provider'])for(const [width,height] of [[1440,900],[375,812]]) {
  test(`cache journey baseline ${mode} ${width}`,{
    skip:process.env.KOTR_CACHE_MEASURE===mode?false:'Opt-in bounded cache measurement',
  },async t=>{
    assert.ok(!process.env.KOTR_INTEGRATION_BUILD,'Always build this exact worktree for comparison');
    const retentionCap=process.env.KOTR_CACHE_CAP===undefined?null:Number(process.env.KOTR_CACHE_CAP);
    assert.ok(retentionCap===null||[16,32,64].includes(retentionCap),'Explicit finite .5 comparison set only');
    const evidenceDir=await mkdtemp(join(tmpdir(),`kotr27-nvn3-${mode}-${width}-`));
    const evidence={version:cacheJourneyVersion,mode,width,height,dpr:1,complete:false,retentionCap,
      artifactState:'Exact current worktree build; HEAD, source and artifact hashes below are authoritative',
      head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
      phases:[],documents:[],limitations:[
        'One run per viewport; not statistical timing evidence. No retry after workload stall.',
        'Cold means fresh isolated browser profile; provider/CDN/OS caches are not cold.',
        'Warm repeats the identical workload in the same profile/origin; cache is never disabled.',
        'SDK Cache API hooks cover page realm only; worker cache/decode consumption is unknown.',
        'CDP bytes are encoded loadingFinished bytes, not IP/TLS billing bytes; unfinished bytes unknown.',
        'Page createImageBitmap time is async wall time, not pure decode CPU. Unobserved decode is unknown.',
        'Render method wall time excludes asynchronous GPU/compositor/worker cost and includes instrumentation.',
        'TaskDuration includes all page work (including HUD); heap is JS only, not GPU/process memory.',
        'Source counters and normalized identities are attempts, never download counts.',
        'Zero Resource Timing sizes are ambiguous (cache, cancellation or TAO); retained as unknown, not zero.',
      ]};
    t.diagnostic(`Cache evidence: ${evidenceDir}`);
    t.after(()=>writeFile(join(evidenceDir,'baseline.json'),JSON.stringify(evidence,null,2)));
    const f=await fixture(t),tiles=mode==='synthetic'?await cacheTileServer(t):null;
    evidence.fixtureHashes=tiles?.hashes??null;
    evidence.syntheticSurface=tiles?.surface??null;
    evidence.sources={};
    for(const path of ['tests/rider-home.mjs','prototypes/rider-first/app.mjs','prototypes/rider-first/style.css',
      'prototypes/rider-first/index.html','index.html','js/route-terrain-view.mjs','js/route-flyover.mjs'])
      evidence.sources[path]=cacheDigest(await readFile(path));
    evidence.artifacts=Object.fromEntries([...f.files].filter(([p])=>
      /^(index\.html|js\/(rider-home|route-terrain-view|route-flyover)\.|.*\.css$)/.test(p))
      .map(([p,v])=>[p,cacheDigest(v)]));
    // Hash entire built graph, including packs/config, without retaining its bytes.
    evidence.artifactGraph=cacheDigest(JSON.stringify([...f.files].map(([p,v])=>[p,cacheDigest(v)]).sort()));
    const network=cacheNetwork(),blocked=[],sdkRequests=new Map(),sdkJobs=[],interceptionJobs=[],interceptionErrors=[];
    evidence.sdkArtifacts={};
    const b=await f.chrome((e,cmd)=>{
      network.onEvent(e);
      if(e.method==='Network.requestWillBeSent'&&/\/mapbox-gl\.(js|css)(?:\?|$)/.test(e.params.request.url))
        sdkRequests.set(e.params.requestId,new URL(e.params.request.url).pathname.split('/').at(-1));
      if(e.method==='Network.loadingFinished'&&sdkRequests.has(e.params.requestId)) {
        const name=sdkRequests.get(e.params.requestId);
        sdkJobs.push(cmd('Network.getResponseBody',{requestId:e.params.requestId}).then(r=>{
          evidence.sdkArtifacts[name]=cacheDigest(Buffer.from(r.body,r.base64Encoded?'base64':'utf8'));
        },()=>{evidence.sdkArtifacts[name]='unknown-response-body-unavailable';}));
      }
      if(e.method==='Fetch.requestPaused') {
        const p=e.params,u=new URL(p.request.url);
        if(/\/mapbox-gl\.(js|css)$/.test(u.pathname)) {
          interceptionJobs.push(cmd('Fetch.continueRequest',{requestId:p.requestId}).catch(()=>{
            interceptionErrors.push('SDK-interception-command-failed');
          }));
        } else {
          // A blocked SDK telemetry attempt is not provider traffic. Prove the
          // Request-stage block completed; never silently permit/fulfill it.
          const row={category:u.hostname.startsWith('events.')?'telemetry':
            u.pathname.includes('map-sessions')?'map-session':cacheTile(p.request.url)?'tile':'other',
            blocked:false};
          blocked.push(row);
          interceptionJobs.push(cmd('Fetch.failRequest',{requestId:p.requestId,errorReason:'BlockedByClient'})
            .then(()=>{row.blocked=true;},()=>{interceptionErrors.push('provider-block-command-failed');}));
        }
      }
    });
    evidence.browser=await b.cmd('Browser.getVersion');
    await b.cmd('Page.enable');await b.cmd('Network.enable');await b.cmd('Performance.enable');
    if(tiles)await b.cmd('Fetch.enable',{patterns:[{urlPattern:'*mapbox.com/*',requestStage:'Request'}]});
    await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await b.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
      window.cacheJourneyTile=${cacheTile.toString()};
      window.cacheRetentionSnapshot=${cacheRetentionSnapshot.toString()};
      (${installCacheJourney.toString()})(${JSON.stringify(tiles?.origin??null)},${observeSettledDetail.toString()},${retentionCap});`});
    const rawDocuments=[];
    const archive=async()=>{
      const data=await b.js(`(()=>{
        const s=cacheJourney;
        return {timeOrigin:performance.timeOrigin,sdkVersion:s.sdkVersion,retentionCap:s.retentionCap,
          textures:s.textures??null,attempts:s.attempts,cache:s.cache,maps:s.maps,decode:s.decode,
          longTasks:s.longTasks,longTasksSupported:s.longTasksSupported,
          resources:performance.getEntriesByType('resource').filter(r=>cacheJourneyTile(r.name))
            .map(r=>({source:cacheJourneyTile(r.name).source,duration:r.duration,
              transferSize:r.transferSize||null,encodedBodySize:r.encodedBodySize||null,decodedBodySize:r.decodedBodySize||null})),
          appCounters:{attempts:Number(document.getElementById('terrain').dataset.requests)||null,
            unique:Number(document.getElementById('terrain').dataset.uniqueRequests)||null}};
      })()`);
      const previous=rawDocuments.findIndex(d=>d.timeOrigin===data.timeOrigin);
      if(previous<0)rawDocuments.push(data);else rawDocuments[previous]=data;
      // Hash identities before the document leaves process memory or is persisted.
      const sanitized={...data,
        attempts:data.attempts.map(({key,...r})=>({...r,identity:cacheDigest(key)})),
        cache:data.cache.map(({key,...r})=>({...r,identity:cacheDigest(key)}))};
      if(previous<0)evidence.documents.push(sanitized);else evidence.documents[previous]=sanitized;
    };
    const metrics=async()=>Object.fromEntries((await b.cmd('Performance.getMetrics')).metrics
      .filter(r=>['TaskDuration','ScriptDuration','LayoutDuration','RecalcStyleDuration','JSHeapUsedSize','JSHeapTotalSize','Nodes','Documents'].includes(r.name))
      .map(r=>[r.name,r.value]));
    const cost=()=>b.js(`(()=>{
      const s=cacheJourney,finished=s.decode.filter(r=>r.end!==undefined);
      return {mapCreations:s.maps.length,mapRemovals:s.maps.filter(r=>r.removed).length,
        renderEvents:s.maps.reduce((n,r)=>n+r.renders,0),
        renderMethodWallMs:s.maps.every(r=>r.nativeRenderObservable)?s.maps.reduce((n,r)=>n+r.renderCPUms,0):null,
        bitmapCalls:s.decode.length,bitmapCompleted:finished.length,
        bitmapWallMs:finished.length?finished.reduce((n,r)=>n+r.end-r.start,0):null,
        bitmapSourceAttribution:null,workerDecodeCPUms:null,gpuTimeMs:null,
        longTasks:s.longTasksSupported?s.longTasks.length:null,
        longTaskMs:s.longTasksSupported?s.longTasks.reduce((n,r)=>n+r.duration,0):null};
    })()`);
    let activePhase;
    const step=async(label,action,view='aerial',proof=true)=>{
      activePhase=label;network.setPhase(label);
      await b.js(`cacheJourney.phase=${JSON.stringify(label)}`);
      const before=await metrics(),costBefore=await cost(),start=performance.now();
      await action();
      let rendered=null;
      if(proof) {
        await until(()=>b.js('!!window.cacheJourney?.wait && !window.cacheJourneyMap?._removed'));
        const r=await b.cmd('Runtime.evaluate',{awaitPromise:true,returnByValue:true,
          expression:`cacheJourney.wait(${JSON.stringify(view)})`});
        assert.ok(!r.exceptionDetails,'Measurement readiness observer failed');
        rendered=r.result.value;
      }
      const readinessWaitWallMs=proof?performance.now()-start:null;
      const usableImageryWallMs=rendered?.ok?readinessWaitWallMs:null;
      const after=await metrics(),costAfter=await cost(),data=await b.js('({attempts:cacheJourney.attempts,cache:cacheJourney.cache})');
      const phase={label,elapsedMs:performance.now()-start,readinessWaitWallMs,usableImageryWallMs,rendered,before,after,costBefore,costAfter,
        source:cacheSourceSummary(network.rows.filter(r=>r.phase===label),
          data.attempts.filter(r=>r.phase===label),data.cache.filter(r=>r.phase===label))};
      evidence.phases.push(phase);
      assert.ok(!proof||rendered.ok,`Cache workload stalled at ${label}; no retry`);
      if(proof){
        assert.ok(rendered.sourceLimits.satellite>=18);assert.equal(rendered.sourceLimits.dem,14);
        if(retentionCap!==null) {
          assert.ok(rendered.retention.textures.created>0);
          for(const c of Object.values(rendered.retention.sources)) {
            assert.ok(c.retained!==null && c.retained<=retentionCap,'Observed retained tiles respect the finite cap');
          }
        }
      }
    };
    try {
      for(const temperature of ['cold','warm']) {
        await b.cmd('Page.navigate',{url:f.base});await ready(b);
        await step(`${temperature}/entry-A`,async()=>{
          await select(b,'player-route','rwgps-57873183');await ready(b);await click(b,'fly');
        });
        // Paused normalized-distance journeys make repeated positions identical,
        // unlike a time-based autoplay loop whose distance varies by CPU/network.
        for(const [label,value] of [['forward',200],['reverse',100],['replay-start',0],['replay-forward',200]])
          await step(`${temperature}/${label}`,()=>seek(b,value));
        for(const view of ['aerial','chase','side','cinematic'])
          await step(`${temperature}/view-${view}`,()=>click(b,`view-${view}`),view);
        await step(`${temperature}/switch-B`,async()=>{await select(b,'player-route','rwgps-57874024');await ready(b);});
        await step(`${temperature}/switch-A`,async()=>{await select(b,'player-route','rwgps-57873183');await ready(b);});
        await step(`${temperature}/exit`,()=>click(b,'back'),'aerial',false);
        assert.equal(await b.js(`document.querySelectorAll('#terrain canvas').length`),0);
        await step(`${temperature}/reentry`,()=>click(b,'fly'));
        await archive();
        network.setPhase(`${temperature}/reload-document`);
        await b.cmd('Page.reload');await ready(b);
        await step(`${temperature}/reload-entry-A`,async()=>{
          await select(b,'player-route','rwgps-57873183');await ready(b);await click(b,'fly');
        });
        await step(`${temperature}/final-exit`,()=>click(b,'back'),'aerial',false);
        await archive();
      }
      await Promise.all(interceptionJobs);
      assert.deepEqual(interceptionErrors,[]);
      assert.ok(blocked.every(r=>r.blocked),'Every non-SDK provider attempt must be blocked before network');
      assert.deepEqual(b.exceptions,[]);
      evidence.complete=true;
    } catch(error) {
      // Never retain Runtime exception text/URLs/coordinates. The checkpoint and
      // sanitized proof above identify a reproducible blocker.
      evidence.complete=false;evidence.blocker={phase:activePhase??'setup',name:error.name,
        kind:/Cache workload stalled/.test(error.message)?'native-detail-readiness-stall':'command-or-assertion-failure',
        command:error.message.match(/Chrome did not answer ([A-Za-z.]+) in/)?.[1]??null};
      try {await archive();}catch {evidence.archiveUnavailable=true;}
      throw Error(`Cache measurement incomplete at ${evidence.blocker.phase}; see ${evidenceDir}`);
    } finally {
      evidence.networkDrain=await network.settle();
      await Promise.all(sdkJobs);
      await Promise.all(interceptionJobs);
      // Reconcile late completion with the request's start phase, rather than
      // presenting a mid-flight checkpoint sum as a final network total.
      const attempts=rawDocuments.flatMap(d=>d.attempts),cache=rawDocuments.flatMap(d=>d.cache);
      evidence.totals=cacheSourceSummary(network.rows,attempts,cache);
      for(const phase of evidence.phases)phase.finalSource=cacheSourceSummary(
        network.rows.filter(r=>r.phase===phase.label),attempts.filter(r=>r.phase===phase.label),
        cache.filter(r=>r.phase===phase.label));
      evidence.network=network.rows.map(({key,...r})=>({...r,identity:cacheDigest(key)}));
      evidence.syntheticHTTPRequests=tiles?Object.fromEntries(['satellite','dem'].map(s=>[s,tiles.requests.filter(x=>x===s).length])):null;
      evidence.syntheticGeneration=tiles?.generation??null;
      evidence.blocked=blocked;
      evidence.interceptionErrors=interceptionErrors;
    }
  });
}
