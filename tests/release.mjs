import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from '../tools/build-release.mjs';
import { readRoutePack } from '../tools/route-pack.mjs';
import { browser, browserCommandTimeout, startupPageTarget, until } from './browser.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const retired=/^(?:assets\/(?:semonzo|flyover)|js\/(?:example-catalog|semonzo-profile|rider-controls|chapter-reveal|plan-comparison))\./;
async function source(t) {
  const tmp=await mkdtemp(join(tmpdir(),'kotr-release-'));
  t.after(()=>rm(tmp,{recursive:true,force:true}));
  const src=join(tmp,'source');await mkdir(src);
  for(const path of ['assets','js','index.html'])
    await cp(new URL('../'+path,import.meta.url),join(src,path),{recursive:true});
  await mkdir(join(src,'prototypes/rider-first'),{recursive:true});
  for (const file of ['app.mjs','style.css'])
    await cp(new URL('../prototypes/rider-first/'+file,import.meta.url),join(src,'prototypes/rider-first',file));
  await mkdir(join(src,'prototypes/routes-experience'),{recursive:true});
  for (const file of ['index.html','app.mjs','style.css'])
    await cp(new URL('../prototypes/routes-experience/'+file,import.meta.url),join(src,'prototypes/routes-experience',file));
  await writeFile(join(src,'js/config.js'),'window.KOTR_CONFIG = {};');
  return {tmp,src};
}

test('browser startup selects only the unique command-line blank page',async()=>{
  const page={targetId:'startup',type:'page',url:'about:blank'};
  const ignored=[{targetId:'worker',type:'service_worker',url:'about:blank'},
    {targetId:'other-page',type:'page',url:'https://example.invalid/'}];
  let calls=0;
  assert.equal(await startupPageTarget(async method=>{
    assert.equal(method,'Target.getTargets');return {targetInfos:++calls===1?ignored:[...ignored,page]};
  }),'startup');
  assert.equal(calls,2);
  await assert.rejects(startupPageTarget(async()=>({targetInfos:[page,{...page,targetId:'duplicate'}]})),/Ambiguous startup/);
  await assert.rejects(startupPageTarget(async()=>({targetInfos:[{...page,targetId:''}]})),/no target ID/);
  const error=Error('discovery failed');
  await assert.rejects(startupPageTarget(async()=>{throw error;}),e=>e===error);
  await assert.rejects(startupPageTarget(async()=>assert.fail('Expired deadline must not issue a command'),
    {deadline:performance.now()-1}),/60 s total budget/);
});

test('browser bootstrap shares one finite deadline; post-startup commands retain 15 seconds',()=>{
  const deadline=61000;
  assert.equal(browserCommandTimeout(deadline,1000),60000);
  assert.equal(browserCommandTimeout(deadline,21000),40000);
  assert.equal(browserCommandTimeout(deadline,60999),1);
  assert.equal(browserCommandTimeout(deadline,61000),0);
  assert.equal(browserCommandTimeout(deadline,71000),0);
  for(const now of [1000,61000,1000000])
    assert.equal(browserCommandTimeout(undefined,now),15000);
});

test('release/offline graph omits placeholder, pins every import, preserves seven identities and every asset byte',async t=>{
  const {tmp,src}=await source(t), out=join(tmp,'public'), repeat=join(tmp,'repeat');
  const pack=await readRoutePack(await realpath(src));
  // Neither obsolete study fixtures nor unrelated source files are publication inputs.
  await writeFile(join(src,'assets/private.txt'),'not public');
  await writeFile(join(src,'assets/semonzo.gpx'),'retired and deliberately invalid');
  await writeFile(join(src,'js/example-catalog.mjs'),'throw Error("must not import retired catalog")');
  for (const path of ['prototypes/routes-experience/test.mjs','prototypes/routes-experience/serve.mjs',
    'prototypes/rider-first/private.txt'])
    await writeFile(join(src,path),'must not publish');
  await build(src,out);await build(src,repeat);
  const names=(await readdir(out,{recursive:true})).filter(n=>extname(n));
  assert.deepEqual(names,(await readdir(repeat,{recursive:true})).filter(n=>extname(n)));
  assert.ok(!names.some(n=>retired.test(n)||/private|fixture|prototype|relief|\.svg$|\.webp$/.test(n)));
  assert.ok(!names.some(n=>/explore\.html|site-shell|offline-(?:view|client|storage)|ride-relive|local-route|recorded-replay|plan-comparison|trip-planner|preferences-view/.test(n)));
  assert.deepEqual(names.filter(n=>n.startsWith('preview/')).map(n=>n.replace(/\.[a-f0-9]{24}\./,'.')).sort(),
    ['preview/routes/index.html']);
  assert.ok(!names.includes('assets/route-pack.json'));
  const previewOnly=/^preview\//;
  const manifest=JSON.parse(await readFile(join(out,'offline-release.json')));
  assert.equal(manifest.routes.length,7);
  assert.deepEqual(manifest.routes.map(r=>r.id).sort(),pack.pack.catalog.routes.map(r=>r.id).sort());
  assert.ok(!manifest.resources.some(r=>retired.test(r.path)));
  assert.ok(!manifest.common.some(p=>retired.test(p)));
  assert.ok(!manifest.resources.some(r=>previewOnly.test(r.path)));
  assert.ok(!manifest.common.some(p=>previewOnly.test(p)));
  const preview=await readFile(join(out,'preview/routes/index.html'),'utf8');
  assert.doesNotMatch(preview,/unpublished/i);
  assert.match(preview,/href="\.\.\/\.\.\/"/);
  for(const [,path] of preview.matchAll(/(?:src|href)="\.\/([^"]+\.(?:mjs|css))"/g))
    assert.ok(names.includes('preview/routes/'+path));
  assert.match(preview,/http-equiv="refresh" content="0;url=\.\.\/\.\.\/"/);
  assert.doesNotMatch(preview,/<script|stylesheet|dialog/);
  const entry=await readFile(join(out,'index.html'),'utf8');
  const pointer=entry.match(/href="\.\/(assets\/route-pack\.[a-f0-9]{24}\.json)"/)?.[1];
  assert.ok(pointer && names.includes(pointer),'root binds a published hashed pointer');
  for(const [path,bytes] of pack.files)assert.deepEqual(await readFile(join(out,path)),bytes,path);
  for(const path of names) {
    const bytes=await readFile(join(out,path));
    assert.deepEqual(bytes,await readFile(join(repeat,path)),path);
    if(path.includes('/')&&!path.endsWith('.html'))assert.ok(path.includes(hash(bytes))||path.includes(hash(bytes).slice(0,24)),path);
    if(!/\.(?:mjs|js)$/.test(path))continue;
    const text=bytes.toString();
    assert.doesNotMatch(text,/createSemonzoPlaybackRoute|estimateExampleTime|exampleProfile|window\.startTerrain|loadExampleTrack/);
    for(const [,spec] of text.matchAll(/(?:from\s*|import\s*\(|new URL\(\s*)\s*['"](\.[^'"]+\.(?:mjs|js))['"]/g)) {
      assert.match(spec,/\.[a-f0-9]{24}\.(?:mjs|js)$/);
      assert.ok(names.includes(normalize(join(dirname(path),spec))),`${path} → ${spec}`);
    }
  }
  // Current approved geometry is still a mandatory, hash-verified input.
  const geometry=pack.pack.catalog.routes[0].revisions[0].geometry.path;
  await writeFile(join(src,geometry),'tampered');
  await assert.rejects(build(src,join(tmp,'bad')),/hash|bytes|mismatch/i);
  assert.ok(!(await readdir(tmp)).includes('bad'));
  t.diagnostic(`${manifest.resources.length} offline resources; seven route identities and all ${pack.files.size} pack files unchanged`);
});

test('every shipped module edit invalidates exactly its transitive graph and the playback entry marker',async t=>{
  const {tmp,src}=await source(t), out=join(tmp,'baseline');await build(src,out);
  const names=(await readdir(out,{recursive:true})).filter(n=>extname(n));
  const logical=n=>n.replace(/\.[a-f0-9]{24}\./,'.');
  const sourceFile=n=>n==='js/rider-home.mjs'?'prototypes/rider-first/app.mjs':
    n==='preview/routes/app.mjs'?'prototypes/routes-experience/app.mjs':n;
  const previewOnly=n=>/^preview\//.test(n);
  const modules=names.filter(n=>/\.(?:mjs|js)$/.test(n)&&n.includes('/'));
  const edges=new Map();
  for(const path of modules) {
    const text=await readFile(join(out,path),'utf8');
    edges.set(logical(path),[...text.matchAll(/(?:from\s*|import\s*\(|new URL\(\s*)\s*['"](\.[^'"]+\.(?:mjs|js))['"]/g)]
      .map(([,spec])=>logical(normalize(join(dirname(path),spec)))));
  }
  // Include all modules, not just a hand-maintained subset of the dependency tree.
  for(const file of edges.keys()) {
    const original=await readFile(join(src,sourceFile(file)),'utf8'), next=join(tmp,'change-'+file.replaceAll('/','-'));
    await writeFile(join(src,sourceFile(file)),'// release dependency regression\n'+original);
    await build(src,next);
    await writeFile(join(src,sourceFile(file)),original);
    const changed=new Set([file]);
    let size;
    do {size=changed.size;for(const [path,deps] of edges)if(deps.some(d=>changed.has(d)))changed.add(path);}
    while(size!==changed.size);
    const after=await readdir(next,{recursive:true});
    assert.deepEqual(modules.filter(p=>!after.includes(p)).map(logical).sort(),[...changed].sort(),file);
    const same=async path=>assert.deepEqual(await readFile(join(out,path)),await readFile(join(next,path)),`${file} preserves ${path}`);
    if(previewOnly(file)) {
      await same('index.html'); await same('offline-release.json');
    } else assert.notDeepEqual(await readFile(join(out,'index.html')),await readFile(join(next,'index.html')),`${file} → playback entry`);
    if(changed.has('preview/routes/app.mjs'))
      assert.notDeepEqual(await readFile(join(out,'preview/routes/index.html')),await readFile(join(next,'preview/routes/index.html')),`${file} → preview entry`);
    else await same('preview/routes/index.html');
    for(const path of names.filter(p=>p.includes('/')&&!p.endsWith('.html')&&!changed.has(logical(p))))
      assert.deepEqual(await readFile(join(out,path)),await readFile(join(next,path)),`${file} preserves ${path}`);
  }
});

for(const width of [1280,375]) test(`production Routes loads pinned graph and real compare/climb/Preview/Back at ${width}px under Pages prefix`,async t=>{
  const src=await realpath(new URL('../',import.meta.url)),tmp=await mkdtemp(join(tmpdir(),'kotr-routes-release-'));
  t.after(()=>rm(tmp,{recursive:true,force:true}));
  const out=process.env.KOTR_INTEGRATION_BUILD||join(tmp,'public');
  if(!process.env.KOTR_INTEGRATION_BUILD)await build(src,out);
  const names=(await readdir(out,{recursive:true})).filter(n=>extname(n));
  const allowed=new Set(names), requests=[], failures=[], network=[];
  // Serve immutable built bytes even while teardown closes outstanding sockets.
  // source(t)'s temp cleanup must not race an asynchronous filesystem read.
  const contents=new Map(await Promise.all(names.map(async path=>[path,await readFile(join(out,path))])));
  const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript',
    '.css':'text/css','.json':'application/json','.gpx':'application/xml'};
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url,'http://localhost');
    const path=url.pathname.slice('/kotr27/'.length)+(url.pathname.endsWith('/')?'index.html':'');
    if(!url.pathname.startsWith('/kotr27/')||!allowed.has(path))return res.writeHead(404).end();
    requests.push(path);
    res.writeHead(200,{'Content-Type':types[extname(path)],'Cache-Control':'no-store'}).end(contents.get(path));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{
    await new Promise((resolve,reject)=>{server.close(e=>e?reject(e):resolve());server.closeAllConnections();});
    assert.equal(server.listening,false);t.diagnostic('Owned release loopback listener closed');
  });
  const base=`http://127.0.0.1:${server.address().port}/kotr27/`;
  const b=await browser(t,m=>{
    if(m.method==='Network.requestWillBeSent')network.push(m.params.request.url);
    if(m.method==='Network.responseReceived'&&m.params.response.status>=400&&
      !m.params.response.url.endsWith('/favicon.ico'))failures.push(m.params.response);
  },{diagnostic:(event,data)=>t.diagnostic(`${event} ${JSON.stringify(data)}`)});
  await b.cmd('Page.enable');await b.cmd('Network.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width,height:960,deviceScaleFactor:1,mobile:width<600});
  await b.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await b.cmd('Page.navigate',{url:base+'?terrain=off'});
  await until(()=>b.js(`document.querySelector('[data-part="status"]')?.textContent==='7 of 7 rides ready.'`));
  assert.equal(await b.js(`document.querySelectorAll('[data-choice]').length`),7);
  assert.equal(await b.js(`document.querySelectorAll('[data-trace]').length`),7);
  assert.match(await b.js(`document.querySelector('[data-part="status"]').textContent`),/7 of 7 rides ready/);
  assert.ok(await b.js(`document.documentElement.scrollWidth<=innerWidth`));
  const evidence=process.env.EVIDENCE_DIR;
  if(evidence) {
    await mkdir(evidence,{recursive:true});
    const {cssContentSize:r}=await b.cmd('Page.getLayoutMetrics');
    const shot=await b.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,
      clip:{x:0,y:0,width:r.width,height:r.height,scale:1}});
    await writeFile(join(evidence,`${width}-release-entry.png`),Buffer.from(shot.data,'base64'));
    await writeFile(join(evidence,`${width}-release-provenance.json`),JSON.stringify({
      entrySHA256:hash(contents.get('index.html')),release:await b.js(`document.querySelector('meta[name="kotr-release"]').content`),
      width,route:await b.js(`document.querySelector('[data-choice][aria-pressed="true"]').dataset.choice`),
      resources:[...contents].map(([path,bytes])=>({path,sha256:hash(bytes)})),
    },null,2));
  }
  const asyncJS=async expression=>{
    const r=await b.cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    assert.ok(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;
  };
  const click=async selector=>{
    const p=await asyncJS(`(async()=>{
      const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'center'});
      return new Promise((resolve,reject)=>{
        let previous,frames=0;
        function frame(){
          const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
          const state=JSON.stringify([r.x,r.y,r.width,r.height,scrollX,scrollY]);
          if(state===previous && e.checkVisibility() && e.contains(document.elementFromPoint(x,y)))return resolve({x,y});
          if(++frames===60)return reject(Error('Target did not become stable and hit-testable'));
          previous=state;requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      });
    })()`);
    for(const type of ['mousePressed','mouseReleased'])
      await b.cmd('Input.dispatchMouseEvent',{type,...p,button:'left',clickCount:1});
    if(selector==='#fly')await until(()=>b.js(`!!document.querySelector('#profile-dot') && !document.querySelector('#play').disabled`));
  };
  assert.equal(await b.js(`localStorage.getItem('kotr27:playback:v1')`),null,'Browsing does not save a ride');
  assert.equal(await b.js(`document.querySelectorAll('#landing-route,#variants,.hero,dialog').length`),0);
  assert.equal(await b.js(`document.querySelectorAll('[data-action="preview"]').length`),1);
  await click('[data-choice="rwgps-57873019"]');await click('[data-action="compare"]');
  assert.equal(await b.js(`document.querySelector('[data-part="partner"]').value`),'rwgps-57873112');
  assert.match(await b.js(`document.querySelector('[data-part="delta"]').textContent`),/5.7 km longer than Asolo · Standard, with 1,049 m more climbing/);
  assert.deepEqual(await b.js(`Array.from(document.querySelectorAll('[data-part="profiles"] [data-scale]'),e=>e.dataset.scale)`),['70000/0/1800','70000/0/1800']);
  if(evidence) {
    await mkdir(evidence,{recursive:true});
    const {cssContentSize:r}=await b.cmd('Page.getLayoutMetrics');
    const full=await b.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,
      clip:{x:0,y:0,width:r.width,height:r.height,scale:1}});
    await writeFile(join(evidence,`${width}-release-compare-full.png`),Buffer.from(full.data,'base64'));
    await b.js(`document.querySelector('.ov-comparison').scrollIntoView({block:'start'})`);
    const detail=await b.cmd('Page.captureScreenshot',{format:'png'});
    await writeFile(join(evidence,`${width}-release-compare.png`),Buffer.from(detail.data,'base64'));
  }
  await click('[data-action="detail"]');await click('[data-climb="0/0"]');
  assert.match(await b.js(`document.querySelector('[data-climb="0/0"]').textContent`),/10.8.*9.8.*853.*8.7%.*16.9%/);
  assert.equal(await b.js(`document.querySelectorAll('[data-section]').length`),1);
  assert.equal(await b.js(`document.querySelectorAll('[data-profile-section]').length`),1);
  assert.match(await b.js(`document.querySelector('[data-part="climbing-context"]').textContent`),/whole-ride difference.*not an extra shared-road segment/);
  assert.deepEqual(await b.js(`Array.from(document.querySelectorAll('[data-part="profiles"] [data-scale]'),e=>e.dataset.scale)`),['70000/0/1800','70000/0/1800']);
  await click('[data-action="see-profile"]');
  assert.equal(await b.js(`document.activeElement.dataset.focus`),'profile:rwgps-57873019');
  if(evidence) {
    const shot=await b.cmd('Page.captureScreenshot',{format:'png'});
    await writeFile(join(evidence,`${width}-release-climb-profile.png`),Buffer.from(shot.data,'base64'));
  }
  await click('.ov-profile-selection [data-action="return-climb"]');
  assert.match(await b.js(`document.activeElement.dataset.focus`),/^climb:/);
  if(evidence) {
    const shot=await b.cmd('Page.captureScreenshot',{format:'png'});
    await writeFile(join(evidence,`${width}-release-climb-items.png`),Buffer.from(shot.data,'base64'));
  }
  await click('[data-action="see-map"]');
  await b.js(`document.querySelector('[data-part="list"]').scrollTop=80`);
  // A fresh map may use a different internal SVG projection origin/scale as
  // inventory is now complete. Compare the actual section's normalized framing,
  // not those private coordinates (geographic camera is checked in owner tests).
  const context=()=>b.js(`({route:document.querySelector('[data-focus="ride"]').textContent,partner:document.querySelector('[data-part="partner"]').value,
    camera:(()=>{const [x,y,w,h]=document.querySelector('.om-svg').getAttribute('viewBox').split(' ').map(Number);
      const points=document.querySelector('[data-section]').getAttribute('d').slice(1).split('L').map(p=>p.split(',').map(Number));
      const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]),left=Math.min(...xs),top=Math.min(...ys);
      return [(left-x)/w,(top-y)/h,(Math.max(...xs)-left)/w,(Math.max(...ys)-top)/h].map(n=>+n.toFixed(6));})(),
    advanced:document.querySelector('[data-part="advanced"]').open,
    list:document.querySelector('[data-part="list"]').scrollTop,climb:document.querySelector('[data-section]').dataset.section})`);
  const before=await context();
  assert.equal(await b.js(`localStorage.getItem('kotr27:playback:v1')`),null);
  await click('#fly');
  assert.equal(await b.js(`document.querySelector('#player').hidden`),false);
  assert.equal(await b.js(`document.querySelectorAll('.route-overview,.overview-map').length`),0,'Browsing renderer disposed, not hidden');
  assert.equal(await b.js(`document.querySelector('#player-route').value`),'rwgps-57873019');
  assert.equal(await b.js(`+document.querySelector('#cockpit').dataset.distance`),0);
  assert.equal(await b.js(`document.querySelector('#play').getAttribute('aria-label')`),'Play route preview');
  await b.js(`document.querySelector('#seek').value=220;document.querySelector('#seek').dispatchEvent(new Event('input'));document.querySelector('#seek').dispatchEvent(new Event('change'))`);
  const distance=await b.js(`+document.querySelector('#cockpit').dataset.distance`);
  assert.ok(distance>1000);
  if(evidence) {
    const shot=await b.cmd('Page.captureScreenshot',{format:'png'});
    await writeFile(join(evidence,`${width}-release-player.png`),Buffer.from(shot.data,'base64'));
  }
  await click('#back');assert.deepEqual(await context(),before);
  assert.equal(await b.js(`document.activeElement.id`),'fly');
  await click('#fly');
  assert.equal(await b.js(`+document.querySelector('#cockpit').dataset.distance`),distance,'Same current ride retains paused progress');
  await click('#back');
  await click('[data-choice="rwgps-57874121"]');await click('#fly');
  assert.equal(await b.js(`+document.querySelector('#cockpit').dataset.distance`),0,'Different ride starts at zero');
  await click('#back');await click('[data-choice="rwgps-57873019"]');await click('#fly');
  assert.equal(await b.js(`+document.querySelector('#cockpit').dataset.distance`),0,'A → B → A is not a per-route progress dictionary');
  await click('#back');
  await b.js(`document.querySelector('[data-part="partner"]').value='rwgps-57874121';document.querySelector('[data-part="partner"]').dispatchEvent(new Event('change',{bubbles:true}))`);
  assert.match(await b.js(`document.querySelector('[data-part="delta"]').textContent`),/Warm-up/);
  assert.equal(await b.js(`document.querySelectorAll('[data-profile-section], [data-section]').length`),0);
  assert.equal(await b.js(`document.querySelector('[data-part="section-status"]').textContent`),'');
  assert.ok(requests.some(p=>/^assets\/route-pack\.[a-f0-9]{24}\.json$/.test(p)));
  assert.ok(!requests.includes('assets/route-pack.json'));
  const pack=await readRoutePack(await realpath(src));
  for(const path of pack.files.keys())assert.equal(requests.filter(p=>p===path).length,1,`one shared verified request: ${path}`);
  assert.ok(!requests.includes('offline-worker.js')&&!requests.includes('offline-release.json'));
  assert.ok(requests.filter(p=>p.endsWith('.mjs')).every(p=>/^js\/[\w-]+\.[a-f0-9]{24}\.mjs$/.test(p)));
  for(const path of ['assets/route-pack.json','prototypes/routes-experience/app.mjs',
    'preview/routes/test.mjs','preview/routes/serve.mjs','docs/route-overview.md','prototypes/rider-first/index.html'])
    assert.equal((await fetch(base+path)).status,404,path);
  if(evidence)await writeFile(join(evidence,`${width}-release-network.json`),JSON.stringify(network,null,2));
  assert.ok(network.every(u=>u.startsWith(base)||u.endsWith('/favicon.ico')),'no third-party preview traffic');
  assert.equal(await b.js(`document.querySelector('.masthead a').pathname`),'/kotr27/');
  await click('.masthead a');
  await until(()=>b.js(`document.getElementById('fly')?.disabled===false`));
  assert.equal(await b.js(`location.pathname`),'/kotr27/');
  assert.equal(await b.js(`document.querySelector('#player-route').options.length`),7);
  assert.deepEqual(failures,[]);assert.deepEqual(b.exceptions,[]);
});

test('ordinary warm Pages URL switches releases; unchanged, failed and offline probes retain usable explicit choices',async t=>{
  const {tmp,src}=await source(t), a=join(tmp,'a'), b=join(tmp,'b');
  await build(src,a);
  await writeFile(join(src,'index.html'),(await readFile(join(src,'index.html'),'utf8')).replace('<title>','<title>B: '));
  await writeFile(join(src,'js/home-entry.mjs'),'// release B\n'+await readFile(join(src,'js/home-entry.mjs'),'utf8'));
  await build(src,b);
  const names=await readdir(a,{recursive:true}), bNames=await readdir(b,{recursive:true});
  const allowed=new Set([...names,...bNames]), types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript',
    '.css':'text/css','.json':'application/json','.gpx':'application/xml'};
  const marker=async dir=>(await readFile(join(dir,'index.html'),'utf8')).match(/name="kotr-release" content="([^"]+)"/)[1];
  const markers=new Map([[a,await marker(a)],[b,await marker(b)]]);
  let live=a, fail=false, probes=0, replacements=0, gate=null, gated=0, closing=false;
  t.after(()=>{closing=true;gate?.resolve();});
  const server=createServer(async(req,res)=>{
    if(req.url==='/away')return res.writeHead(200,{'Content-Type':'text/html'}).end('<a href="/kotr27/">Return</a>');
    const url=new URL(req.url,'http://localhost'), file=url.pathname.slice('/kotr27/'.length)||'index.html';
    if(!url.pathname.startsWith('/kotr27/')||!allowed.has(file)||!types[extname(file)])return res.writeHead(404).end();
    if(file==='index.html') {
      if(req.headers['sec-fetch-mode']!=='navigate') {
        probes++;if(fail)return res.destroy();
        if(gate){gated++;await gate.promise;}
      } else if(url.search)replacements++;
    }
    try {res.writeHead(200,{'Content-Type':types[extname(file)],'Cache-Control':'public,max-age=600'}).end(await readFile(join(live,file)));}
    catch(error){if(!closing&&error.code!=='ENOENT')throw error;res.writeHead(404).end();}
  });

  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const base=`http://127.0.0.1:${server.address().port}`, {cmd,js,exceptions}=await browser(t);
  await cmd('Network.enable');
  const ready=()=>until(()=>js(`document.getElementById('fly')?.disabled===false`));
  const visit=async(offline=false)=>{
    await cmd('Page.navigate',{url:base+'/away'});
    await until(()=>js(`!!document.querySelector('a')`));
    if(offline)await cmd('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await js(`document.querySelector('a').click()`);
    if(gate) {
      await ready();await until(()=>gated===1);
      assert.equal(await js(`document.querySelector('meta[name="kotr-release"]').content`),markers.get(a));
      gate.resolve();gate=null;
    }
    await until(()=>js(`document.querySelector('meta[name="kotr-release"]')?.content==='${markers.get(live)}'`));
    await ready();
    assert.match(await js(`document.querySelector('[data-focus="ride"]').textContent`),/Monte Grappa/);
    assert.equal(await js(`document.getElementById('player-route').options.length`),7);
    assert.equal(await js(`document.querySelector('#site-shell')`),null);
  };
  await visit();await until(()=>probes===1);
  live=b;gate=Promise.withResolvers();await visit();
  assert.equal(replacements,1);assert.equal(gated,1);
  let before=probes;await visit();await until(()=>probes>before);
  fail=true;before=probes;await visit();await until(()=>probes>before);
  await visit(true);
  assert.equal(replacements,1);assert.deepEqual(exceptions,[]);
});

test('actual installed legacy worker retires cached Explore without deleting private or tile storage',async t=>{
    const tmp=await mkdtemp(join(tmpdir(),'kotr-worker-retirement-'));
    t.after(()=>rm(tmp,{recursive:true,force:true}));
    const legacySource=join(tmp,'source');await mkdir(legacySource);
    // Frozen published predecessor: a real installed/cache-pinned worker, not a
    // mock fetch handler. All historical inputs stay in this temporary fixture.
    const archive=execFileSync('git',['archive','124bf430fb902b78579e9535e0602bc11b0800aa',
      'assets','js','tools','index.html','explore.html','prototypes/rider-first'],{maxBuffer:32*1024*1024});
    execFileSync('tar',['-xf','-','-C',legacySource],{input:archive});
    const legacyBuild=await import(pathToFileURL(join(legacySource,'tools/build-release.mjs')));
    const old=join(tmp,'old'),next=join(tmp,'next');
    await legacyBuild.build(legacySource,old);await build('.',next);
    assert.match(await readFile(join(next,'offline-worker.js'),'utf8'),/self\.skipWaiting/);
    const workerRequests=[];
    let live=old;
    const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css',
      '.json':'application/json','.gpx':'application/xml'};
    const server=createServer(async(req,res)=>{
      const url=new URL(req.url,'http://localhost'),path=url.pathname.slice('/kotr27/'.length)||'index.html';
      if(path==='offline-worker.js')workerRequests.push({live,at:Date.now()});
      if(!url.pathname.startsWith('/kotr27/')||path.includes('..'))return res.writeHead(404).end();
      try {
        const bytes=await readFile(join(live,path));
        res.writeHead(200,{'Content-Type':types[extname(path)]||'text/plain','Cache-Control':'no-store'}).end(bytes);
      } catch {res.writeHead(404).end();}
    });
    server.listen(0,'127.0.0.1');await once(server,'listening');
    t.after(()=>{server.closeAllConnections();server.close();});
    const base=`http://127.0.0.1:${server.address().port}/kotr27/`,b=await browser(t);
    const asyncJS=async expression=>{
      const result=await b.cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
      assert.ok(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));return result.result.value;
    };
    await b.cmd('Page.enable');
    await b.cmd('Page.navigate',{url:base});
    await until(()=>b.js(`document.getElementById('fly')?.disabled===false`));
    const client=(await readdir(join(old,'js'))).find(p=>/^offline-client\./.test(p));
    await asyncJS(`(async()=>{
      const client=await import(${JSON.stringify(base+'js/'+client)});
      const manifest=await client.preview(),status=await client.packStatus();
      await client.install([manifest.days[0].id],manifest.release,status.epoch);
      localStorage.setItem('legacy-private-consent-sentinel','keep');
      const cache=await caches.open('mapbox-tile-sentinel');
      await cache.put('./tile-sentinel',new Response('tile bytes'));
      await new Promise((resolve,reject)=>{
        const request=indexedDB.open('private-retirement-sentinel',1);
        request.onupgradeneeded=()=>request.result.createObjectStore('files').put('private bytes','ride');
        request.onsuccess=()=>{request.result.close();resolve();};request.onerror=()=>reject(request.error);
      });
    })()`);
    const before=await asyncJS(`caches.keys()`);
    assert.ok(before.some(name=>name.startsWith('kotr27-pack:/kotr27/:')));
    await b.cmd('Page.navigate',{url:base+'explore.html'});
    await until(()=>b.js(`document.getElementById('site-shell')?.dataset.ready==='true'`));
    // Negative control: the historical cached app really serves retired UI.
    assert.equal(await b.js(`!!document.getElementById('local-file')`),true);
    live=next;
    await b.js(`window.previousWorker=navigator.serviceWorker.controller`);
    await asyncJS(`navigator.serviceWorker.getRegistration().then(r=>r.update())`);
    try {
      // Do not continuously dispatch cached fetch events into the old worker
      // while waiting for its in-flight event queue to drain for activation.
      await until(()=>b.js(`navigator.serviceWorker.controller!==window.previousWorker`));
      assert.equal(await asyncJS(`fetch('./explore.html').then(r=>r.text()).then(t=>t.includes('id="landing"'))`),true);
    } catch(error) {
      t.diagnostic(JSON.stringify({workerRequests,state:await asyncJS(`(async()=>{
        const r=await navigator.serviceWorker.getRegistration(),response=await fetch('./explore.html');
        return {url:location.href,scope:r?.scope,active:r?.active?.state,waiting:r?.waiting?.state,
          installing:r?.installing?.state,controller:navigator.serviceWorker.controller?.scriptURL,
          response:{url:response.url,status:response.status,body:(await response.text()).slice(0,200)}};
      })()`)}));
      throw error;
    }
    await b.cmd('Page.navigate',{url:base+'explore.html'});
    await until(()=>b.js(`document.getElementById('fly')?.disabled===false`));
    assert.equal(await b.js(`document.querySelector('#site-shell,#home-tools,#local-file')`),null);
    assert.equal(await b.js(`location.pathname`),'/kotr27/');
    assert.deepEqual((await asyncJS(`caches.keys()`)).sort(),before.sort());
    assert.equal(await asyncJS(`caches.open('mapbox-tile-sentinel').then(c=>c.match('./tile-sentinel')).then(r=>r.text())`),'tile bytes');
    assert.equal(await b.js(`localStorage.getItem('legacy-private-consent-sentinel')`),'keep');
    assert.equal(await asyncJS(`new Promise((resolve,reject)=>{
      const r=indexedDB.open('private-retirement-sentinel');
      r.onsuccess=()=>{const q=r.result.transaction('files').objectStore('files').get('ride');
        q.onsuccess=()=>{resolve(q.result);r.result.close();};q.onerror=()=>reject(q.error);};
      r.onerror=()=>reject(r.error);
    })`),'private bytes');
    assert.deepEqual(b.exceptions,[]);
});
