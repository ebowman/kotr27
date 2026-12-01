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
  await build(src,out);await build(src,repeat);
  const names=(await readdir(out,{recursive:true})).filter(n=>extname(n));
  assert.deepEqual(names,(await readdir(repeat,{recursive:true})).filter(n=>extname(n)));
  assert.ok(!names.some(n=>retired.test(n)||/private|fixture|prototype|relief|\.svg$|\.webp$/.test(n)));
  assert.ok(!names.some(n=>/explore\.html|site-shell|offline-(?:view|client|storage)|ride-relive|local-route|recorded-replay|comparison|trip-planner|preferences-view/.test(n)));
  const manifest=JSON.parse(await readFile(join(out,'offline-release.json')));
  assert.equal(manifest.routes.length,7);
  assert.deepEqual(manifest.routes.map(r=>r.id).sort(),pack.pack.catalog.routes.map(r=>r.id).sort());
  assert.ok(!manifest.resources.some(r=>retired.test(r.path)));
  assert.ok(!manifest.common.some(p=>retired.test(p)));
  for(const [path,bytes] of pack.files)assert.deepEqual(await readFile(join(out,path)),bytes,path);
  for(const path of names) {
    const bytes=await readFile(join(out,path));
    assert.deepEqual(bytes,await readFile(join(repeat,path)),path);
    if(path.includes('/'))assert.ok(path.includes(hash(bytes))||path.includes(hash(bytes).slice(0,24)),path);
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
  const sourceFile=n=>n==='js/rider-home.mjs'?'prototypes/rider-first/app.mjs':n;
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
    for(const entry of ['index.html'])
      assert.notDeepEqual(await readFile(join(out,entry)),await readFile(join(next,entry)),`${file} → ${entry}`);
    for(const path of names.filter(p=>p.includes('/')&&!changed.has(logical(p))))
      assert.deepEqual(await readFile(join(out,path)),await readFile(join(next,path)),`${file} preserves ${path}`);
  }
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
    assert.equal(await js(`document.getElementById('route-title').textContent`),'D2 Monte Grappa');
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
