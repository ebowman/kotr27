import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdtemp, mkdir, readFile, readdir, rm} from 'node:fs/promises';
import {appendFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,extname,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {canonical,validateOfflineManifest,selectedResources} from '../js/offline-contract.mjs';
import {browser,until} from './browser.mjs';
import {buildOfflineRehearsal} from '../tools/offline-review.mjs';
import {readRoutePack} from '../tools/route-pack.mjs';
import {createAnalysisStore} from '../js/trip-planner.mjs';
import {estimateRouteTime,routeTimeAtDistance} from '../js/route-time.mjs';

const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css',
  '.json':'application/json','.gpx':'application/gpx+xml'};
// Observation of real page/worker message channels. A regression may attach a
// progress hook to hold a real readonly transaction; replies/cache/UI stay real.
const saveProbe=`(()=>{
  const history=[],pending=new Map(),peers=new WeakMap();let id=0;
  const record=(event,detail={})=>{
    history.push({at:performance.now(),event,...detail});if(history.length>160)history.shift();
  };
  const NativeChannel=MessageChannel;
  window.MessageChannel=function(){const channel=new NativeChannel();peers.set(channel.port2,channel.port1);return channel;};
  window.MessageChannel.prototype=NativeChannel.prototype;
  Object.setPrototypeOf(window.MessageChannel,NativeChannel);
  const post=ServiceWorker.prototype.postMessage;
  ServiceWorker.prototype.postMessage=function(message,transfer){
    const port=peers.get(transfer?.[0]);
    if(port) {
      const request=++id,type=message.type;
      pending.set(request,{request,type,at:performance.now()});record('request',{request,type});
      const receive=({data})=>{
        if(data.progress) {
          window.__offlineProgress?.(data.progress);
          if(data.progress.loaded===data.progress.total)record('bytes.complete',{request,type,...data.progress});
          return;
        }
        pending.delete(request);port.removeEventListener('message',receive);
        record('reply',{request,type,error:data.error,active:data.result?.active,
          epoch:data.result?.epoch});
      };
      port.addEventListener('message',receive);
    }
    return post.call(this,message,transfer);
  };
  navigator.serviceWorker.addEventListener('message',e=>{
    if(e.data?.type==='kotr-offline-change')record('broadcast');
  });
  let prior;
  new MutationObserver(()=>{
    const text=document.querySelector('#offline-status')?.textContent;
    if(text!==prior){prior=text;record('ui.status',{text});}
  }).observe(document,{subtree:true,childList:true,characterData:true});
  window.__offlineSaveProbe=()=>({history,pending:[...pending.values()],
    commitGate:window.__offlineCommitGate?{reads:__offlineCommitGate.reads,
      released:__offlineCommitGate.released,active:__offlineCommitGate.active,staging:__offlineCommitGate.staging}:null,
    ui:{status:document.querySelector('#offline-status')?.textContent,
      progress:document.querySelector('#offline-progress')?.value,
      total:document.querySelector('#offline-progress')?.max}});
})();`;
// Real Chrome, real SW/CacheStorage/IDB, and a socket-level network outage.
async function fixture(t,scope='/kotr27/',{probeSave=false}={}) {
  const diagnosticPath=process.env.OFFLINE_DIAGNOSTICS;
  if(diagnosticPath)assert.ok(isAbsolute(diagnosticPath),'Offline diagnostics require an absolute path');
  let records=0;
  const record=(event,detail)=>{
    if(!diagnosticPath || records++>=100)return;
    const entry={test:t.name,at:new Date().toISOString(),event,...detail};
    const full=JSON.stringify(entry),line=full.length<=32768?full:JSON.stringify({
      test:t.name,event,truncated:true,detail:full.slice(0,12000),
    });
    appendFileSync(diagnosticPath,line+'\n');console.log('Offline diagnostic: '+line);
  };
  const tmp=await mkdtemp(join(tmpdir(),'kotr-offline-'));
  let cleanup;
  t.after(async()=>{if(cleanup)await cleanup();else await rm(tmp,{recursive:true,force:true});});
  const artifacts=join(tmp,'artifacts'),downloads=join(tmp,'downloads');
  await mkdir(downloads);
  await buildOfflineRehearsal(artifacts);
  const a=join(artifacts,'a'),b=join(artifacts,'b');
  const manifests=await Promise.all([a,b].map(p=>readFile(join(p,'offline-release.json'),'utf8').then(JSON.parse)));
  const files=await readdir(a,{recursive:true}), requests=[], inflight=new Set(),local=[];
  const fault={path:null,mode:null,release:a,offline:false,manifest:null};
  let held=null;
  const server=createServer((req,res)=>{
    const request={path:new URL(req.url,'http://localhost').pathname,start:performance.now()};
    local.push(request);if(local.length>200)local.shift();
    res.once('finish',()=>Object.assign(request,{status:res.statusCode,finished:performance.now()}));
    res.once('close',()=>Object.assign(request,{closed:performance.now(),complete:res.writableFinished}));
    const operation=(async()=>{
      if(fault.offline){req.socket.destroy();return;}
      const url=new URL(req.url,'http://localhost'),path=url.pathname.slice(scope.length)||'index.html';
      requests.push({path,headers:req.headers});
      if(!url.pathname.startsWith(scope) || path.includes('..'))return res.writeHead(404).end();
      if(path===fault.path) {
        if(fault.mode==='hold') {await new Promise(resolve=>{held=resolve;});}
        if(fault.mode==='corrupt')return res.writeHead(200,{'Content-Type':types[extname(path)]}).end('corrupt');
        if(fault.mode==='fail')return res.writeHead(503).end();
      }
      try {
        const bytes=path==='offline-release.json' && fault.manifest?canonical(fault.manifest):await readFile(join(fault.release,path));
        res.writeHead(200,{'Content-Type':types[extname(path)]??'text/plain','Cache-Control':'no-store'}).end(bytes);
      } catch(error){if(error.code!=='ENOENT')throw error;res.writeHead(404).end();}
    })();
    inflight.add(operation);operation.finally(()=>inflight.delete(operation));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  // Register one ordered teardown: browser first, sockets/handlers second, files last.
  const after=[];const child={after:fn=>after.push(fn)};
  let chrome;
  cleanup=async()=>{
    for(const fn of after.reverse())await fn();
    held?.();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    await Promise.all([...inflight]);await rm(tmp,{recursive:true,force:true});
  };
  const events=[];
  chrome=await browser(child,m=>{
    events.push(m);
    if(m.method==='Runtime.exceptionThrown')record('runtime.exception',m.params.exceptionDetails);
  });
  const {cmd,js}=chrome;
  const evaluate=async expression=>{
    const r=await cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    assert.ok(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;
  };
  await cmd('Page.enable');await cmd('Network.enable');
  await cmd('Page.setLifecycleEventsEnabled',{enabled:true});
  if(diagnosticPath || probeSave)await cmd('Page.addScriptToEvaluateOnNewDocument',{source:saveProbe});
  await cmd('Network.setBlockedURLs',{urls:['https://*']});
  await cmd('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads,eventsEnabled:true});
  const base=`http://127.0.0.1:${server.address().port}${scope}`;
  const shell=files.find(f=>f.startsWith('js/site-shell.'));
  const ready=()=>until(()=>js(`(document.querySelector('#landing') ||
    (document.querySelector('#site-shell')?.dataset.ready==='true' &&
    document.querySelector('#trip-planner')?.dataset.ready==='true')) &&
    !!document.querySelector('#offline-check')`));
  const go=async url=>{
    const start=performance.now(),offset=events.length;
    record('go.begin',{url});
    try {
      const navigation=await cmd('Page.navigate',{url});
      record('go.navigated',{navigation,elapsed:performance.now()-start});
      assert.ok(!navigation.errorText,navigation.errorText);
      assert.ok(navigation.loaderId,'Offline go requires a destination document loader');
      await until(()=>events.slice(offset).some(e=>e.method==='Page.lifecycleEvent' &&
        e.params.loaderId===navigation.loaderId && e.params.name==='DOMContentLoaded'));
      await until(()=>js(`location.href===${JSON.stringify(url)} && document.readyState==='complete'`));
      record('go.document.complete',{elapsed:performance.now()-start});
      // Document completion does not await the legacy shell's asynchronous
      // catalog/storage initialization. Observe its existing authoritative
      // promise within the unchanged ordinary CDP command deadline (15 s).
      // Never import the legacy shell into the separate rider-first homepage.
      if(await js(`!!document.querySelector('#site-shell')`)) {
        await evaluate(`import('./${shell}').then(m=>m.shellReady).then(()=>true)`);
        record('go.shell.ready',{elapsed:performance.now()-start});
      }
      await ready();
      record('go.ready',{elapsed:performance.now()-start});
    } catch(error) {
      const recent=events.slice(offset);
      record('go.failed',{url,elapsed:performance.now()-start,error:{message:error.message,stack:error.stack},
        local,inflight:inflight.size,
        exceptions:recent.filter(e=>e.method==='Runtime.exceptionThrown').map(e=>e.params.exceptionDetails),
        lifecycle:recent.filter(e=>e.method==='Page.lifecycleEvent').map(e=>e.params)});
      record('go.network',{network:recent.filter(e=>['Network.requestWillBeSent','Network.responseReceived','Network.loadingFailed','Network.loadingFinished'].includes(e.method))
          .slice(-120).map(e=>({method:e.method,requestId:e.params.requestId,loaderId:e.params.loaderId,
            url:e.params.request?.url??e.params.response?.url,status:e.params.response?.status,
            error:e.params.errorText,canceled:e.params.canceled,blockedReason:e.params.blockedReason}))});
      try {
        record('go.page',{page:await js(`({
          url:location.href,readyState:document.readyState,title:document.title,
          shell:document.querySelector('#site-shell')?.dataset.ready??null,
          planner:document.querySelector('#trip-planner')?.dataset.ready??null,
          landing:!!document.querySelector('#landing'),offline:!!document.querySelector('#offline-check'),
          errors:[...document.querySelectorAll('[role="alert"],#site-notice,#site-catalog-status,#trip-status,#offline-status')].slice(0,8).map(n=>({id:n.id,text:n.textContent.slice(0,1000)})),
          scripts:[...document.scripts].map(s=>s.src),resourceCount:performance.getEntriesByType('resource').length
        })`)});
      } catch(probeError) {record('go.probe.failed',{message:probeError.message});}
      throw error;
    }
  };
  const client=files.find(f=>f.startsWith('js/offline-client.'));
  const api=code=>evaluate(`import('./${client}').then(async m=>{${code}})`);
  const status=()=>api('return m.packStatus()');
  const check=()=>api('return m.preview()');
  const save=(manifest=manifests[0],days=['kotr-d1'])=>api(`const s=await m.packStatus();
    try {await m.install(${JSON.stringify(days)},'${manifest.release}',s.epoch);return {ok:true};}
    catch(e){return {error:e.message};}`);
  // DOM click() discards the async handler's return value. Await the actual
  // handler (including verification/commit/status refresh) within the existing
  // 15 s CDP deadline, then keep the separate UI/pack assertions. No API save
  // shortcut, synthesized reply, extra retry or enlarged polling limit.
  const saveThroughUI=()=>evaluate(`(async()=>{
    const button=document.querySelector('#offline-save'),handler=button.onclick;let completion;
    button.onclick=function(event){completion=handler.call(this,event);return completion;};
    try {
      button.click();
      if(!completion || typeof completion.then!=='function')throw Error('Save control did not start an async operation');
      await completion;
    } finally {button.onclick=handler;}
  })()`);
  const saveEvidence=async phase=>{
    if(!diagnosticPath)return;
    record('save.'+phase,{probe:await js('window.__offlineSaveProbe?.()'),inflight:inflight.size,local:local.slice(-80)});
    // Read existing public lifecycle metadata only. Never open a missing DB or
    // create a cache: the pre-opt-in assertions remain authoritative.
    const storage=await evaluate(`(async()=>{
      const name='kotr27-offline:'+location.pathname.slice(0,location.pathname.lastIndexOf('/')+1);
      let state=null;
      if((await indexedDB.databases()).some(d=>d.name===name)) {
        const db=await new Promise((resolve,reject)=>{const r=indexedDB.open(name);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
        try {state=await new Promise((resolve,reject)=>{
          const tx=db.transaction('state'),r=tx.objectStore('state').get('current');let value;
          r.onsuccess=()=>{value=r.result;};tx.oncomplete=()=>resolve(value);tx.onabort=()=>reject(tx.error);
        });} finally {db.close();}
      }
      const prefix='kotr27-pack:'+location.pathname.slice(0,location.pathname.lastIndexOf('/')+1)+':';
      const cachesInfo=await Promise.all((await caches.keys()).filter(k=>k.startsWith(prefix)).map(async key=>
        ({key,entries:(await (await caches.open(key)).keys()).length})));
      const registration=await navigator.serviceWorker.getRegistration();
      return {epoch:state?.epoch,active:state?.active,generations:Object.values(state?.generations??{}).map(g=>
        ({key:g.key,staging:g.staging,savedAt:g.savedAt,bytes:g.bytes,days:g.days})),caches:cachesInfo,
        worker:registration?{scope:registration.scope,active:registration.active?.state,installing:registration.installing?.state}:null};
    })()`);
    record('save.storage',{phase,storage,probe:await js('window.__offlineSaveProbe?.()')});
  };
  return {...chrome,evaluate,api,status,check,save,saveThroughUI,saveEvidence,ready,go,base,tmp,artifacts,downloads,events,requests,fault,manifests,
    releaseHold:()=>held?.(),held:()=>!!held,files};
}

test('manifest binds complete allowlisted release; selected days omit unchosen geometry',async t=>{
  const f=await fixture(t),m=f.manifests[0];
  await validateOfflineManifest(m);
  const refs=selectedResources(m,['kotr-d1']);
  assert.equal(m.routes.length,7);
  assert.ok(refs.some(r=>r.path.includes('local-route-parser')));
  assert.ok(refs.some(r=>/^js\/ride-insights\.[a-f0-9]{24}\.mjs$/.test(r.path)));
  assert.ok(refs.some(r=>/^js\/ride-comparison\.[a-f0-9]{24}\.mjs$/.test(r.path)));
  assert.ok(!refs.some(r=>r.path.includes('https:')));
  const d2=m.routes.find(r=>r.day==='kotr-d2');
  assert.ok(d2.paths.every(p=>!refs.some(r=>r.path===p)));
  assert.ok(refs.reduce((n,r)=>n+r.bytes,0)<50*1024**2);
  await assert.rejects(validateOfflineManifest({...m,common:[]}),/checksum/);
  assert.throws(()=>selectedResources(m,['invented-date']),/Choose/);
});

test('offline navigation waits for shell initialization after document completion and rejects catalog failure',async t=>{
  const f=await fixture(t);
  f.fault.path=f.files.find(path=>/^assets\/route-pack\.[a-f0-9]+\.json$/.test(path));
  assert.ok(f.fault.path);f.fault.mode='hold';
  const navigation=f.go(f.base+'index.html?area=plan');
  navigation.catch(()=>{}); // Observe the original promise below, never swallow its failure.
  let release;
  try {
    await until(()=>f.held());
    await until(()=>f.js(`document.readyState==='complete'`));
    const state=await f.js(`({
      readyState:document.readyState,shellReady:document.querySelector('#site-shell')?.dataset.ready??null,
      planner:!!document.querySelector('#trip-planner'),offline:!!document.querySelector('#offline-check')
    })`);
    t.diagnostic('Held catalog after document completion: '+JSON.stringify(state));
    assert.equal(state.readyState,'complete');
    assert.notEqual(state.shellReady,'true');
    assert.equal(state.planner,false);
    // Controlled valid delayed response, not an app timeout increase. The shell
    // promise remains pending until this request completes within the CDP bound.
    release=setTimeout(()=>{f.fault.path=null;f.releaseHold();},8000);
    await navigation;
    assert.equal(await f.js(`document.querySelector('#site-shell').dataset.ready`),'true');
    assert.equal(await f.js(`document.querySelector('#trip-planner').dataset.ready`),'true');
    assert.deepEqual(await f.evaluate('indexedDB.databases()'),[]);
    assert.deepEqual(await f.evaluate('caches.keys()'),[]);
    assert.equal(await f.evaluate('navigator.serviceWorker.getRegistration().then(r=>!!r)'),false);
  } finally {clearTimeout(release);f.fault.path=null;f.releaseHold();}
  // shellReady settling alone is not success: keep the original DOM assertions
  // and explicit unavailable UI when a catalog really fails.
  f.fault.path=f.files.find(path=>/^assets\/route-pack\.[a-f0-9]+\.json$/.test(path));
  f.fault.mode='fail';
  await assert.rejects(f.go(f.base+'index.html?area=plan&failed=1'),/Timed out/);
  assert.match(await f.js(`document.querySelector('#site-catalog-status').textContent`),/unavailable or failed verification/);
  assert.equal(await f.js(`!!document.querySelector('#trip-planner')`),false);
});

test('offline save waits for the real atomic commit, not just transferred bytes',async t=>{
  const f=await fixture(t,'/save-commit/',{probeSave:true});
  await f.go(f.base+'index.html?area=plan');
  assert.deepEqual(await f.evaluate('indexedDB.databases()'),[]);
  assert.deepEqual(await f.evaluate('caches.keys()'),[]);
  await f.js(`document.querySelector('#offline-check').click()`);
  await until(()=>f.js(`!!document.querySelector('#offline-days input[value="kotr-d1"]')`));
  await f.js(`document.querySelector('#offline-days input[value="kotr-d1"]').click()`);
  await f.js(`(()=>{
    const gate=window.__offlineCommitGate={reads:0,started:false,released:false};
    window.__offlineProgress=({loaded,total})=>{
      if(!gate.started) {
        gate.started=true;
        gate.done=(async()=>{
          const name='kotr27-offline:'+location.pathname.slice(0,location.pathname.lastIndexOf('/')+1);
          if(!(await indexedDB.databases()).some(d=>d.name===name))throw Error('Missing opted-in DB');
          const db=await new Promise((resolve,reject)=>{
            const r=indexedDB.open(name);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
          });
          try {await new Promise((resolve,reject)=>{
            const tx=db.transaction('state','readonly'),store=tx.objectStore('state');
            const read=()=>{const r=store.get('current');r.onsuccess=()=>{
              gate.reads++;gate.active=r.result.active;gate.staging=Object.values(r.result.generations).map(g=>g.staging);
              if(!gate.released)read();
            };};read();
            tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
          });} finally {db.close();}
        })().catch(error=>{gate.error=error.message;});
      }
      if(loaded===total) {
        gate.bytesComplete=true;
        gate.timer=setTimeout(()=>{gate.released=true;},8000);
      }
    };
  })()`);
  try {
    await f.saveThroughUI();
    await until(()=>f.js(`document.querySelector('#offline-status').textContent.includes('Saved complete')`));
    const gate=await f.js(`({reads:__offlineCommitGate.reads,released:__offlineCommitGate.released,
      bytesComplete:__offlineCommitGate.bytesComplete,active:__offlineCommitGate.active,error:__offlineCommitGate.error})`);
    assert.ok(gate.reads>0);assert.equal(gate.released,true);assert.equal(gate.bytesComplete,true);
    assert.equal(gate.active,null,'the real active pointer stays unset until the held transaction ends');
    assert.equal(gate.error,undefined);
    assert.equal((await f.status()).active.complete,true);
    await f.saveEvidence('held-commit-complete');
  } catch(error) {
    await f.saveEvidence('held-commit-failed');throw error;
  } finally {
    await f.evaluate(`(async()=>{const g=window.__offlineCommitGate;clearTimeout(g.timer);g.released=true;
      window.__offlineProgress=null;await g.done;})()`);
  }
  const prior=(await f.status()).active.release;
  f.fault.path='index.html';f.fault.mode='corrupt';
  await f.saveThroughUI();
  await until(()=>f.js(`document.querySelector('#offline-status').textContent.includes('Not saved / update incomplete')`));
  assert.match(await f.js(`document.querySelector('#offline-status').textContent`),/checksum/);
  const after=(await f.status()).active;
  assert.equal(after.release,prior);assert.equal(after.complete,true,'rejected update retains the valid old pack');
});

test('opt-in → truly disconnected reload/profile/export → deletion; no private/provider cache',async t=>{
  const f=await fixture(t,'/test-offline/');
  await f.cmd('Emulation.setDeviceMetricsOverride',{width:375,height:900,deviceScaleFactor:1,mobile:true});
  await f.go(f.base+'index.html?area=plan');
  assert.deepEqual(await f.evaluate('indexedDB.databases()'),[]);
  assert.deepEqual(await f.evaluate('caches.keys()'),[]);
  assert.equal(await f.evaluate('navigator.serviceWorker.getRegistration().then(r=>!!r)'),false);
  await f.js(`document.querySelector('#offline-check').click()`);
  await until(()=>f.js(`document.querySelector('#offline-days input[value="kotr-d1"]')!==null`));
  await f.js(`document.querySelector('#offline-days input[value="kotr-d1"]').click()`);
  try {
    await f.saveThroughUI();
    await until(()=>f.js(`document.querySelector('#offline-status').textContent.includes('Saved complete')`));
  } catch(error) {
    // Read-only failure evidence; do not extend or retry the save assertion.
    try {await f.saveEvidence('failed');} catch(probeError) {t.diagnostic('Save probe failed: '+probeError.message);}
    t.diagnostic(JSON.stringify({saveFailure:await f.js(`({
      status:document.querySelector('#offline-status').textContent,
      progress:document.querySelector('#offline-progress')?.value,
      total:document.querySelector('#offline-progress')?.max,
      currentness:document.querySelector('#offline-currentness').textContent
    })`),recentPaths:f.requests.slice(-8).map(r=>r.path),exceptions:f.exceptions}));
    throw error;
  }
  await f.saveEvidence('complete');
  assert.equal(await f.js('!!navigator.serviceWorker.controller'),false,'no force claim');
  assert.equal((await f.status()).active.complete,true);
  assert.equal(await f.js('document.documentElement.scrollWidth<=innerWidth'),true,'saved revision/bytes fit a phone');
  const route=f.manifests[0].routes.find(r=>r.day==='kotr-d1');
  const url=f.base+`index.html?area=explore&view=briefing&route=${route.id}&rev=${route.revision}`;
  await f.go(url);
  assert.equal(await f.js('!!navigator.serviceWorker.controller'),true);
  f.fault.offline=true;
  await f.cmd('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await f.go(url);
  assert.match(await f.js(`document.querySelector('#site-selection').textContent`),/D1/);
  assert.ok(await f.js(`document.querySelector('svg')!==null`));
  await until(()=>f.js(`document.querySelector('#offline-currentness').textContent.includes('cannot be checked')`));
  assert.equal((await f.status()).active.complete,true);
  // Saved common assets must actually render the new root while disconnected.
  // An unsaved default preview stays unavailable, not silently replaced by the
  // saved day. The rider can explicitly select that saved day's D0 route.
  await f.go(f.base);
  await until(()=>f.js(`document.querySelector('#route-title').textContent==='Route unavailable'`));
  assert.equal(await f.js(`document.querySelector('#fly').disabled`),true);
  assert.equal(await f.js(`document.querySelector('#landing-route').disabled`),false);
  await f.js(`document.querySelector('#landing-route').value='0';
    document.querySelector('#landing-route').dispatchEvent(new Event('change'))`);
  await until(()=>f.js(`!document.querySelector('#fly').disabled`));
  assert.equal(await f.js(`document.querySelector('#route-title').textContent`),'D0 Warm-up');
  await f.js(`document.querySelector('#offline').checked=true;document.querySelector('#fly').click();
    document.querySelectorAll('#section-list button')[1].click()`);
  assert.equal(await f.js(`document.querySelector('#profile-panel').hidden`),false);
  assert.equal(await f.js(`document.querySelector('#road-card').dataset.status`),'available');
  assert.equal(await f.js(`document.querySelector('#profile-range').dataset.chapterId`),'chapter-2');
  assert.equal(await f.js(`document.querySelector('#outline-section').dataset.chapterId`),'chapter-2');
  // The accepted default is steady Explore, not a new zero-time Experiment
  // trial on every seek. Check the disconnected app against the shared model.
  const {pack}=await readRoutePack('.');
  const load=createAnalysisStore(pack,p=>readFile(p));
  const saved=pack.catalog.routes.find(r=>r.id==='rwgps-57874121');
  const estimate=estimateRouteTime(await load(saved.id,saved.currentRevisionId));
  assert.equal(estimate.status,'available');
  const app=f.files.find(p=>/^js\/rider-home\./.test(p));
  await f.evaluate(`import(${JSON.stringify(f.base+app)}).then(m=>window.offlineProgress=m.currentRouteProgress)`);
  const checkSteady=async()=>{
    const state=await f.js(`({p:offlineProgress(),s:{...document.querySelector('#cockpit').dataset}})`);
    const expected=routeTimeAtDistance(estimate,state.p.distanceM);
    assert.equal(state.p.mode,'explore');
    assert.equal(state.p.identity.routeId,saved.id);
    assert.equal(state.p.clock.kind,'steady-route');
    assert.ok(Math.abs(Number(state.s.seconds)-expected.elapsedSeconds)<1e-8);
    assert.ok(Math.abs(Number(state.s.work)-expected.pedalWorkKJ)<1e-8);
    assert.equal(state.p.time.elapsedSeconds,Number(state.s.seconds));
    assert.ok(Math.abs(state.p.time.elapsedSeconds+state.p.time.remainingSeconds-estimate.total.elapsedSeconds)<1e-8);
    return state;
  };
  const initial=await checkSteady();
  assert.ok(initial.p.time.elapsedSeconds>0,'Selected chapter has a modeled arrival from route start');
  assert.equal(await f.js(`document.querySelector('#play').getAttribute('aria-label')`),'Play route preview');
  const origin=await f.js(`Number(document.querySelector('#cockpit').dataset.distance)`);
  await f.js(`document.querySelector('#player-profile').focus({preventScroll:true})`);
  await f.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight'});
  assert.equal(await f.js(`Number(document.querySelector('#cockpit').dataset.origin)`),origin,'Offline preview retains committed clock');
  assert.equal(await f.js(`Number(document.querySelector('#cockpit').dataset.seconds)`),Number(initial.s.seconds));
  await f.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight'});
  assert.equal(await f.js(`Number(document.querySelector('#cockpit').dataset.origin)`),origin+250);
  const committed=await checkSteady();
  assert.ok(committed.p.time.elapsedSeconds>initial.p.time.elapsedSeconds);
  await f.js(`document.querySelector('#profile-close').click();document.querySelector('#play').click()`);
  await until(()=>f.js(`parseFloat(document.querySelector('#progress').textContent)>0`));
  await f.js(`document.querySelector('#back').click()`);
  await f.go(url);
  const keys=await f.evaluate(`caches.keys().then(async keys=>Promise.all(keys.map(async k=>
    (await (await caches.open(k)).keys()).map(r=>r.url))))`);
  assert.ok(keys.flat().every(u=>u.startsWith(f.base) && !/mapbox|open-meteo|private|\\.fit/.test(u)));
  await f.go(f.base+`index.html?area=plan&route=${route.id}&rev=${route.revision}`);
  await f.js(`document.querySelector('#trip-gpx-${route.id}').click()`);
  const begin=await until(()=>f.events.find(e=>e.method==='Browser.downloadWillBegin'));
  await until(()=>f.events.some(e=>e.method==='Browser.downloadProgress' && e.params.guid===begin.params.guid && e.params.state==='completed'));
  const bytes=await readFile(join(f.downloads,begin.params.suggestedFilename));
  const ref=f.manifests[0].resources.find(r=>route.paths.includes(r.path) && r.path.endsWith('.gpx'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),ref.sha256);
  // Native local file selection after disconnection also exercises the cached
  // dedicated parser-worker import graph, not just main-thread profiles.
  await f.cmd('DOM.enable');
  const {root}=await f.cmd('DOM.getDocument');
  const {nodeId}=await f.cmd('DOM.querySelector',{nodeId:root.nodeId,selector:'#local-file'});
  await f.cmd('DOM.setFileInputFiles',{nodeId,files:[join(f.downloads,begin.params.suggestedFilename)]});
  await until(()=>f.js(`document.querySelector('#local-status').textContent.includes('Imported')`));
  await f.js(`[...document.querySelectorAll('#local-files button')].find(b=>b.textContent.startsWith('Remember')).click()`);
  await until(()=>f.js(`document.querySelector('#local-status').textContent.includes('Remembered on')`));
  await f.evaluate(`caches.open('another-app').then(c=>c.put('/unrelated',new Response('keep')))`);
  await f.js(`document.querySelector('#site-preferences').open=true;document.querySelector('#preference-forget').click()`);
  await until(()=>f.js(`document.querySelector('#preference-forget-status').textContent.includes('All app-owned local data removed')`));
  assert.equal(await f.js(`document.querySelectorAll('#local-files button').length`),0);
  assert.deepEqual(await f.evaluate('caches.keys()'),['another-app']);
  assert.equal((await f.status()).active,null);
  await f.cmd('Page.navigate',{url:f.base+'index.html?deleted=1'});
  await until(()=>f.js(`!document.querySelector('#site-shell')`));
});

test('atomic update: hash/fetch/quota failures retain old complete pack; explicit B reload and fresh probe',async t=>{
  const f=await fixture(t);
  await f.go(f.base+'index.html');
  assert.deepEqual(await f.save(),{ok:true});
  await f.go(f.base+'index.html?area=prepare');
  const old=(await f.status()).active.release;
  f.fault.release=join(f.artifacts,'b');
  await f.check();
  const b=f.manifests[1],ref=b.resources.find(r=>r.path==='index.html');
  f.fault.path=ref.path;f.fault.mode='corrupt';
  assert.match((await f.save(b)).error,/checksum/);
  assert.equal((await f.status()).active.release,old);
  assert.equal((await f.status()).active.complete,true);
  f.fault.mode='fail';
  assert.match((await f.save(b)).error,/unavailable/);
  assert.equal((await f.status()).active.release,old);
  f.fault.path=null;
  // Real Chrome quota enforcement, not a fake CacheStorage map.
  await f.cmd('Storage.overrideQuotaForOrigin',{origin:new URL(f.base).origin,quotaSize:1});
  assert.match((await f.save(b)).error,/quota/i);
  assert.equal((await f.status()).active.release,old);
  await f.cmd('Storage.overrideQuotaForOrigin',{origin:new URL(f.base).origin});
  const probe=await f.evaluate(`fetch(location.href,{headers:{'X-KOTR-Freshness':'1'},cache:'no-cache'}).then(r=>r.text())`);
  assert.match(probe,/Offline fixture B/,'worker cannot answer its own freshness probe');
  assert.doesNotMatch(await f.js('document.title'),/Offline fixture B/,'old document still pinned');
  assert.deepEqual(await f.save(b),{ok:true});
  assert.equal((await f.status()).pinned,old);
  assert.equal((await f.status()).active.release,b.release);
  await f.cmd('Runtime.evaluate',{expression:`window.peer=window.open('${f.base}index.html?area=plan');`,userGesture:true});
  await until(()=>f.js(`peer?.document.querySelector('#site-shell')?.dataset.ready==='true'`));
  const bMarker=(await readFile(join(f.artifacts,'b','index.html'),'utf8')).match(/name="kotr-release" content="([^"]+)"/)[1];
  assert.equal(await f.js(`peer.document.querySelector('meta[name="kotr-release"]').content`),bMarker);
  const oldHTML=await f.evaluate(`fetch('./index.html').then(r=>r.text())`);
  assert.doesNotMatch(oldHTML,/Offline fixture B/,'old client still serves its own complete HTML');
  assert.equal((await f.evaluate(`caches.keys()`)).length,2,'old client retains old cache alongside new active');
  await f.js('peer.close()');
  await f.go(f.base+'index.html?area=ride-week');
  assert.equal((await f.status()).pinned,b.release);
  assert.equal(await f.js(`document.querySelector('meta[name="kotr-release"]').content`),
    (await readFile(join(f.artifacts,'b','index.html'),'utf8')).match(/name="kotr-release" content="([^"]+)"/)[1]);
  // The actual root belongs to the new saved graph too, not the old planner.
  await f.go(f.base);
  assert.equal(await f.js(`!!document.querySelector('#landing') && !document.querySelector('#site-shell')`),true);
  assert.equal((await f.status()).pinned,b.release);
  assert.equal(await f.js(`document.querySelector('#player-route').options.length`),7);
  const oldRoute=f.manifests[0].routes.find(r=>r.day==='kotr-d1');
  await f.go(f.base+`index.html?area=explore&route=${oldRoute.id}&rev=${oldRoute.revision}`);
  assert.match(await f.js(`document.querySelector('#site-notice').textContent`),/revision unavailable/);
  assert.equal(new URL(await f.js('location.href')).searchParams.get('rev'),oldRoute.revision,'no silent replacement');
  const current=b.routes.find(r=>r.id===oldRoute.id);
  await f.js(`const select=document.querySelector('#site-revision');select.value='${current.revision}';select.dispatchEvent(new Event('change'));`);
  await until(()=>f.js(`document.querySelector('#site-selection').textContent.includes('${current.revision}')`));
});

test('worker termination ignores abandoned staging and retains a complete old release on disconnected reload',async t=>{
  const f=await fixture(t);
  await f.cmd('ServiceWorker.enable');
  await f.go(f.base+'index.html');
  assert.deepEqual(await f.save(),{ok:true});
  await f.go(f.base+'index.html?area=prepare');
  f.fault.release=join(f.artifacts,'b');
  f.fault.path='index.html';f.fault.mode='hold';
  await f.js(`import('./${f.files.find(x=>x.startsWith('js/offline-client.'))}').then(async m=>{
    const s=await m.packStatus();
    m.install(['kotr-d1'],'${f.manifests[1].release}',s.epoch).catch(()=>{});
  })`);
  await until(f.held);
  const versions=f.events.filter(e=>e.method==='ServiceWorker.workerVersionUpdated').flatMap(e=>e.params.versions);
  const version=[...versions].reverse().find(v=>v.scriptURL===f.base+'offline-worker.js' && v.runningStatus==='running');
  assert.ok(version,'actual running worker discovered');
  await f.cmd('ServiceWorker.stopWorker',{versionId:version.versionId});
  f.fault.path=null;f.fault.mode=null;f.releaseHold();
  const recovered=await f.status();
  assert.equal(recovered.active.release,f.manifests[0].release);
  assert.equal(recovered.active.complete,true);
  assert.equal((await f.evaluate('caches.keys()')).length,1,'abandoned staging is removed on worker restart');
  f.fault.offline=true;
  await f.go(f.base+'index.html?area=prepare&interrupted=1');
  assert.equal((await f.status()).pinned,f.manifests[0].release);
});

test('delete fences an in-flight install and stale epoch; eviction is incomplete, not ready',async t=>{
  const f=await fixture(t);
  await f.go(f.base+'index.html');
  assert.deepEqual(await f.save(),{ok:true});
  const oldEpoch=(await f.status()).epoch;
  f.fault.path='index.html';f.fault.mode='hold';
  // Do not await this operation; the server holds one resource mid-staging.
  await f.js(`window.pendingSave=null;import('./${f.files.find(x=>x.startsWith('js/offline-client.'))}').then(async m=>{
    try {await m.install(['kotr-d1'],'${f.manifests[0].release}',${oldEpoch});window.pendingSave='unexpected saved';}
    catch(e){window.pendingSave=e.message;}})`);
  await until(f.held);
  assert.deepEqual(await f.api('return m.forgetOffline()'),{confirmed:true});
  f.fault.path=null;f.fault.mode=null;f.releaseHold();
  await until(()=>f.js('window.pendingSave!==null'));
  assert.match(await f.js('window.pendingSave'),/canceled/);
  assert.equal((await f.status()).active,null);
  assert.deepEqual(await f.evaluate('caches.keys()'),[]);
  const stale=await f.api(`try {await m.install(['kotr-d1'],'${f.manifests[0].release}',${oldEpoch});return 'saved';}catch(e){return e.message;}`);
  assert.match(stale,/canceled/);
  assert.deepEqual(await f.save(),{ok:true});
  await f.evaluate(`caches.keys().then(async ks=>{const c=await caches.open(ks[0]);await c.delete(new URL('index.html',location.href));})`);
  assert.equal((await f.status()).active.complete,false);
  f.fault.offline=true;
  await f.cmd('Page.navigate',{url:f.base+'index.html?evicted=1'});
  await until(()=>f.js(`document.body.textContent.includes('missing or incomplete')`));
});

test('network withdrawal creates durable tombstone, blocks old exports and clears active views',async t=>{
  const f=await fixture(t);
  await f.go(f.base+'index.html');
  assert.deepEqual(await f.save(),{ok:true});
  const route=f.manifests[0].routes.find(r=>r.day==='kotr-d1');
  await f.go(f.base+`index.html?area=plan&route=${route.id}&rev=${route.revision}`);
  f.fault.release=join(f.artifacts,'withdrawn');
  await f.check();
  await until(()=>f.js(`document.querySelector('#trip-gpx-${route.id}')?.disabled &&
    document.querySelector('#trip-choice-${route.id}')?.disabled &&
    !document.querySelector('#trip-preview-${route.id}')?.hasAttribute('href')`));
  assert.match(await f.js(`document.querySelector('#trip-metrics-${route.id}').textContent`),/Withdrawn.*unavailable/);
  assert.ok((await f.status()).withdrawn.includes(route.id));
  assert.equal(await f.evaluate(`fetch('./${route.paths[0]}').then(r=>r.status)`),410);
  assert.equal(await f.evaluate(`fetch('./${f.manifests[0].catalog}').then(r=>r.status)`),410,'old catalog metrics are retired too');
  assert.equal(await f.evaluate(`caches.keys().then(async ks=>(await (await caches.open(ks[0])).match(new URL('${route.paths[0]}',location.href)))!==undefined)`),false);
  f.fault.offline=true;
  await f.cmd('Page.navigate',{url:f.base+`index.html?area=plan&route=${route.id}&rev=${route.revision}`});
  await until(()=>f.js(`document.querySelector('#site-shell')?.dataset.ready==='true'`));
  await until(()=>f.js(`document.querySelector('#site-notice').textContent.includes('withdrawn')`));
  assert.ok(await f.js(`!document.querySelector('#trip-gpx-${route.id}') ||
    document.querySelector('#trip-gpx-${route.id}').disabled`));
});

test('homepage withdrawal clears the already loaded preview and does not substitute another route',async t=>{
  const f=await fixture(t);
  await f.go(f.base);
  assert.deepEqual(await f.save(),{ok:true});
  await f.go(f.base);
  await f.js(`document.querySelector('#landing-route').value='0';
    document.querySelector('#landing-route').dispatchEvent(new Event('change'))`);
  await until(()=>f.js(`!document.querySelector('#fly').disabled &&
    document.querySelector('#route-title').textContent==='D0 Warm-up'`));
  f.fault.release=join(f.artifacts,'withdrawn');
  await f.check();
  await until(()=>f.js(`document.querySelector('#route-title').textContent==='Route unavailable'`));
  assert.equal(await f.js(`document.querySelector('#fly').disabled`),true);
  assert.equal(await f.js(`document.querySelectorAll('#landing-map path').length`),0);
  assert.equal(await f.js(`document.querySelector('#distance').textContent`),'—');
  assert.equal(await f.js(`document.querySelector('#landing-route').value`),'0');
});

test('first-ever offline cannot load shell; storage denial leaves online core usable',async t=>{
  const f=await fixture(t);
  f.fault.offline=true;
  await f.cmd('Page.navigate',{url:f.base+'index.html'});
  await until(()=>f.js(`document.readyState==='complete' && !document.querySelector('#site-shell')`));
  f.fault.offline=false;
  await f.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`Object.defineProperty(globalThis,'indexedDB',{get(){throw new DOMException('denied','SecurityError')}});`});
  await f.go(f.base+'index.html?area=plan');
  assert.equal(await f.js(`document.querySelectorAll('.trip-route').length`),7);
  await until(()=>f.js(`document.querySelector('#offline-status').textContent.includes('unavailable')`));
  assert.match(await f.api(`try {await m.packStatus();return 'unexpected';}catch(e){return e.name;}`),/SecurityError/);
});

test('worker-disabled or cache-unavailable browser keeps the online planner usable and denies save explicitly',async t=>{
  for(const unavailable of ['worker','cache']) {
    const f=await fixture(t);
    await f.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
      window.originalCaches=globalThis.caches;
      ${unavailable==='worker'?
        `Object.defineProperty(navigator,'serviceWorker',{value:undefined});`:
        `Object.defineProperty(globalThis,'caches',{value:undefined});`}
    `});
    await f.go(f.base+'index.html?area=plan');
    assert.equal(await f.js(`document.querySelectorAll('.trip-route').length`),7);
    assert.match((await f.save()).error,/Offline storage unavailable/);
    assert.deepEqual(await f.evaluate('originalCaches.keys()'),[]);
    if(unavailable==='cache')
      assert.equal(await f.evaluate('navigator.serviceWorker.getRegistration().then(r=>!!r)'),false);
  }
});
