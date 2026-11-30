import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { build } from '../tools/build-release.mjs';
import { readRoutePack } from '../tools/route-pack.mjs';
import { browser, until } from './browser.mjs';

async function fixture(t) {
  const tmp = await mkdtemp(join(tmpdir(),'kotr-trip-'));
  const browserCleanups = [], pendingRequests = new Set(), requestErrors = [];
  const browserContext = {after:fn=>browserCleanups.push(fn)};
  const faults = {path:null, corrupt:false, pack:false, hold:null};
  let server;
  // One owner and one hook: Node runs after hooks in registration order,
  // so registering rm before browser/server hooks races their remaining I/O.
  // Register immediately for setup failures, but remove files only LAST.
  t.after(async () => {
    const errors = [...requestErrors];
    faults.hold?.resolve();
    for (const cleanup of browserCleanups.reverse()) {
      try { await cleanup(); } catch (error) { errors.push(error); }
    }
    try {
      if (server?.listening) await new Promise((resolve,reject) => {
        server.close(error=>error?reject(error):resolve());
        server.closeAllConnections();
      });
      await Promise.allSettled([...pendingRequests]);
    } catch (error) { errors.push(error); }
    // A failed owner cleanup leaves evidence intact, never a success-shaped
    // retry of rm while an unknown writer might still be using the directory.
    errors.push(...requestErrors.filter(error=>!errors.includes(error)));
    if (errors.length) throw new AggregateError(errors,`Planner fixture cleanup failed; preserved ${tmp}`);
    await rm(tmp,{recursive:true,force:true});
  });
  const out = join(tmp,'public'), downloads = join(tmp,'downloads');
  await mkdir(downloads);
  const source = process.env.KOTR_PLAN_SOURCE || fileURLToPath(new URL('../',import.meta.url));
  await build(source,out);
  const {pack} = await readRoutePack(source);
  const files = await readdir(out,{recursive:true});
  const types = {'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript',
    '.css':'text/css','.gpx':'application/xml','.json':'application/json'};
  const served = [];
  const serve = async (req,res) => {
    const url = new URL(req.url,'http://localhost');
    const path = url.pathname.slice('/kotr27/'.length) || 'index.html';
    if (!url.pathname.startsWith('/kotr27/') || !files.includes(path) || !types[extname(path)])
      return res.writeHead(404).end();
    served.push({path, referrer:req.headers.referer});
    if (faults.hold && path.endsWith('.gpx')) await faults.hold.promise;
    if (path === faults.path || faults.pack && path.startsWith('assets/route-pack.')) {
      if (!faults.corrupt) return res.writeHead(503).end('unavailable');
      return res.writeHead(200,{'Content-Type':types[extname(path)]}).end('tampered');
    }
    const bytes = path.startsWith('js/config.') ? 'window.KOTR_CONFIG = {};' : await readFile(join(out,path));
    res.writeHead(200,{'Content-Type':types[extname(path)],'Cache-Control':'no-store'}).end(bytes);
  };
  server = createServer((req,res) => {
    const work = serve(req,res).catch(error=>{
      requestErrors.push(error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }).finally(()=>pendingRequests.delete(work));
    pendingRequests.add(work);
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  return {pack, files, downloads, faults, served, browserContext, base:`http://127.0.0.1:${server.address().port}/kotr27/`};
}

test('planner fixture teardown drains held reads and final owned writes before removal', async t => {
  let cleanup, attempted=false;
  t.after(async()=>{if(cleanup && !attempted) { attempted=true; await cleanup(); }});
  const f=await fixture({after:fn=>{assert.equal(cleanup,undefined,'single fixture cleanup owner');cleanup=fn;}});
  const gpx=f.files.find(path=>path.endsWith('.gpx'));
  f.faults.hold=Promise.withResolvers();
  const received=fetch(f.base+gpx).then(async response=>{
    assert.equal(response.status,200);
    return new Uint8Array(await response.arrayBuffer());
  });
  // Like an owned browser's final download write, this MUST finish while the
  // fixture still exists, including when a test body has already failed.
  f.browserContext.after(async()=>{
    assert.ok((await received).length>0);
    await writeFile(join(f.downloads,'last-owned-write.txt'),'drained');
  });
  await until(()=>f.served.some(r=>r.path===gpx));
  attempted=true; await cleanup();
  await assert.rejects(readdir(f.downloads),{code:'ENOENT'});
});

for (const width of [320,1280]) test(`packaged planner ${width}px: seven choices, keyboard, exact downloads, reload and changes`, async t => {
  const f = await fixture(t);
  const requests = [], downloads = [];
  const {cmd,js,exceptions} = await browser(f.browserContext,m => {
    if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
    if (m.method === 'Browser.downloadWillBegin' || m.method === 'Browser.downloadProgress')
      downloads.push({method:m.method,...m.params});
  });
  await cmd('Page.enable');
  await cmd('Network.enable');
  await cmd('Network.setBlockedURLs',{urls:['https://*']});
  await cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
  await cmd('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:f.downloads,eventsEnabled:true});
  const completed = async started => until(()=>{
    const terminal=downloads.find(d=>d.guid===started.guid && ['completed','canceled'].includes(d.state));
    if (terminal) assert.equal(terminal.state,'completed','browser must complete, not cancel, this download');
    return terminal;
  });
  const downloadedFile = async (route, since) => {
    const name=`${route.id}--${route.currentRevisionId}.gpx`;
    const started=await until(()=>downloads.slice(since).find(d=>d.suggestedFilename===name));
    await completed(started);
    return readFile(join(f.downloads,name));
  };
  const ready = () => until(() => js(`document.querySelector('#trip-planner')?.dataset.ready === 'true' &&
    document.querySelector('#site-shell')?.dataset.ready === 'true'`));
  const key = async (key,code,n) => {
    for (const type of ['keyDown','keyUp']) await cmd('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:n,
      ...(type === 'keyDown' && (key === 'Enter' || key === 'd') && {text:key === 'Enter' ? '\r' : 'd'})});
  };
  const evaluate = async expression => {
    const result = await cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    assert.ok(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const preferences = f.files.find(file => file.startsWith('js/preferences-view.'));
  const state = expression => evaluate(`import('./${preferences}').then(async ({riderState:s}) => {${expression}})`);
  const choose = (day,id) => js(`document.getElementById('${id ? `trip-choice-${id}` : `trip-remove-${day}`}').click()`);
  await cmd('Page.navigate',{url:f.base+'explore.html?area=plan'});
  await ready();
  assert.equal(await js(`document.querySelectorAll('.trip-route').length`),7);
  assert.match(await js(`document.getElementById('trip-summary').textContent`),/0 of 4/);
  assert.deepEqual(await evaluate('indexedDB.databases()'),[]);
  assert.ok(await js(`document.documentElement.scrollWidth <= innerWidth`));
  assert.ok(await js(`[...document.querySelectorAll('.trip-route a[href^="https:"]')].every(a =>
    /^https:\\/\\/ridewithgps.com\\/routes\\/\\d+$/.test(a.href) && a.rel === 'noreferrer')`));
  const d1 = f.pack.catalog.routes.find(r => r.variantId.startsWith('kotr-d1'));
  await js(`document.getElementById('trip-choice-${d1.id}').focus()`);
  await key(' ','Space',32);
  await until(() => js(`document.getElementById('trip-summary').textContent.includes('1 of 4')`));
  assert.notEqual(await js('document.activeElement.tagName'),'BODY','keyboard focus is retained in the planner');
  for (const route of f.pack.catalog.routes) {
    const day = f.pack.catalog.variants.find(v => v.id === route.variantId).dayId;
    await choose(day,route.id);
    assert.equal(await js(`document.getElementById('trip-choice-${route.id}').checked`),true);
  }
  assert.match(await js(`document.getElementById('trip-summary').textContent`),/4 of 4/);
  await choose('kotr-d2','');
  assert.match(await js(`document.getElementById('trip-summary').textContent`),/3 of 4/);
  assert.equal(await js(`document.getElementById('trip-choice-${d1.id}').checked`),true);
  assert.equal(await js('document.activeElement.id'),`trip-choice-${f.pack.catalog.routes.find(r=>r.variantId.startsWith('kotr-d2')).id}`);
  await js(`document.querySelector('.trip-route .site-actions a').focus()`);
  await key('Enter','Enter',13);
  assert.equal(await js('document.activeElement.id'),'site-heading');
  assert.match(await js('location.href'),/route=rwgps-\d+&rev=rwgps-/);
  assert.match(await js('location.href'),/explore.html\?area=explore/);
  assert.match(await js(`document.getElementById('trip-summary').textContent`),/3 of 4/,'preview did not change itinerary');
  await js(`document.querySelector('.site-nav a[href*="area=plan"]').click()`);
  await js(`document.getElementById('site-preferences').open=true; document.getElementById('remember-preferences').click()`);
  await state('await s.settled(); return true;');
  assert.equal(await state('return s.snapshot().rememberTrip;'),false);
  await js(`document.getElementById('remember-itinerary').click()`);
  await state('await s.settled(); return true;');
  assert.equal(await state('return s.snapshot().rememberTrip;'),true);
  const saved = await state('return s.snapshot().itinerary;');
  await cmd('Page.reload'); await ready();
  assert.deepEqual(await state('return s.snapshot().itinerary;'),saved);
  assert.match(await js('location.href'),/route=rwgps-/,'incoming active route is separate');
  // Single download bytes match the public revision (not the raw private FIT).
  let downloadBoundary=downloads.length;
  await js(`document.getElementById('trip-gpx-${d1.id}').click()`);
  // Chrome may create an empty destination before writing it. Await the
  // correlated browser completion event, not filename appearance or UI handoff.
  const downloaded = await downloadedFile(d1,downloadBoundary);
  assert.equal(createHash('sha256').update(downloaded).digest('hex'),d1.revisions[0].geometry.sha256);
  await until(() => js(`document.getElementById('trip-download-results').textContent.includes('handed-to-browser')`));
  assert.doesNotMatch(downloaded.toString(),/<time>|<name>|<metadata>|<extensions>/);
  // One corrupt batch member must not suppress healthy choices or pretend saved.
  const bad = f.pack.catalog.routes.find(r => r.id === saved.choices.find(c => c.routeId !== d1.id).routeId);
  f.faults.path = bad.revisions[0].geometry.path; f.faults.corrupt = true;
  downloadBoundary=downloads.length;
  await js(`document.getElementById('trip-download-gpx').click()`);
  await until(() => js(`document.getElementById('trip-download-gpx').getAttribute('aria-disabled') === 'false' &&
    document.getElementById('trip-download-results').textContent.includes('Not offered')`));
  const report = await js(`document.getElementById('trip-download-results').textContent`);
  assert.match(report,/checksum mismatch/); assert.match(report,/handed-to-browser/);
  const healthy=saved.choices.filter(c=>c.routeId!==bad.id).length;
  const started=await until(()=>{
    const begins=downloads.slice(downloadBoundary).filter(d=>d.method==='Browser.downloadWillBegin');
    return begins.length===healthy && begins;
  });
  await Promise.all(started.map(completed));
  assert.ok(!(await readdir(f.downloads)).some(n => n.startsWith(bad.id)));
  f.faults.path = null;
  downloadBoundary=downloads.length;
  await js(`document.getElementById('trip-gpx-${bad.id}').click()`);
  await downloadedFile(bad,downloadBoundary);
  for (const name of await readdir(f.downloads)) {
    const route = f.pack.catalog.routes.find(r => name === `${r.id}--${r.currentRevisionId}.gpx`);
    if (!route) continue; // Browser may suffix an already-saved duplicate.
    assert.equal(createHash('sha256').update(await readFile(join(f.downloads,name))).digest('hex'),route.revisions[0].geometry.sha256);
  }
  assert.equal(await js(`document.getElementById('trip-download-fit')`),null);
  assert.match(await js(`document.getElementById('trip-totals-details').textContent`),/FIT unavailable/);
  assert.ok(!(await readdir(f.downloads)).some(n => n.endsWith('.fit')));
  // A stale saved selection is loaded, not silently replaced by current.
  await state(`const trip=s.snapshot().itinerary;trip.choices.find(c=>c.dayId==='kotr-d1').revisionId='old-revision';await s.setItinerary(trip);`);
  await cmd('Page.reload'); await ready();
  assert.ok(await js(`document.getElementById('trip-choice-${d1.id}').disabled && document.getElementById('trip-gpx-${d1.id}').disabled`));
  assert.match(await js(`document.getElementById('trip-summary').textContent`),/Partial subtotal/);
  assert.match(await js(`document.querySelector('.trip-change').textContent`),/NOT been replaced/);
  await js(`document.getElementById('trip-ack-kotr-d1').focus()`);
  await key('Enter','Enter',13);
  await state('await s.settled();');
  assert.equal((await state('return s.snapshot().itinerary;')).choices.find(c => c.dayId === 'kotr-d1').revisionId,d1.currentRevisionId);
  await state(`const trip=s.snapshot().itinerary;trip.choices.find(c=>c.dayId==='kotr-d1').routeId='removed-route';await s.setItinerary(trip);`);
  assert.ok(await js(`document.getElementById('trip-ack-kotr-d1').hidden && !!document.getElementById('trip-remove-kotr-d1')`));
  await js(`document.getElementById('trip-remove-kotr-d1').click()`);
  assert.ok(!(await state('return s.snapshot().itinerary;')).choices.some(c => c.dayId === 'kotr-d1'));
  await js(`document.documentElement.style.fontSize='200%'`);
  assert.ok(await js(`document.documentElement.scrollWidth <= innerWidth`),'200% text has no overflow');
  await js(`document.documentElement.style.fontSize=''; document.getElementById('preference-forget').click()`);
  await state('await s.settled();');
  assert.match(await js(`document.getElementById('trip-summary').textContent`),/0 of 4/);
  await choose('kotr-d1',d1.id);
  await cmd('Page.reload'); await ready();
  assert.match(await js(`document.getElementById('trip-summary').textContent`),/0 of 4/,'unremembered itinerary does not survive reload');
  assert.ok(!requests.some(url => /mapbox|\.private|privacy_code|original.*fit/i.test(url)));
  assert.ok(f.served.filter(r => r.path.startsWith('assets/route-')).every(r => !r.referrer));
  assert.deepEqual(exceptions,[]);
});

for (const [width,height] of [[1440,900],[375,812]]) test(`Plan usability ${width}x${height}: first screen and native journey`, async t => {
    const f = await fixture(t), requests = [], begins = [];
    const {cmd,js,exceptions} = await browser(f.browserContext, m => {
      if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
      if (m.method === 'Browser.downloadWillBegin') begins.push(m.params);
    });
    await cmd('Page.enable'); await cmd('Network.enable');
    await cmd('Network.setBlockedURLs',{urls:['https://*']});
    await cmd('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:f.downloads,eventsEnabled:true});
    await cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<600});
    const ready = () => until(() => js(`document.querySelector('#trip-planner')?.dataset.ready === 'true' &&
      document.querySelector('#site-shell')?.dataset.ready === 'true'`));
    const key = async (key,code,n) => {
      for (const type of ['keyDown','keyUp']) await cmd('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:n,
        ...(type==='keyDown' && key==='Enter' ? {text:'\r'} : {})});
    };
    const pointer = async selector => {
      const point = await js(`(() => {const e=document.querySelector(${JSON.stringify(selector)});
        e.scrollIntoView({block:'center'}); const r=e.getBoundingClientRect();
        return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
      for (const type of ['mousePressed','mouseReleased'])
        await cmd('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
    };
    const evaluate = async expression => {
      const result = await cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
      assert.ok(!result.exceptionDetails,JSON.stringify(result.exceptionDetails)); return result.result.value;
    };
    const preferences = f.files.find(file => file.startsWith('js/preferences-view.'));
    const state = expression => evaluate(`import('./${preferences}').then(async ({riderState:s}) => {${expression}})`);
    const journey = [];
    const evidence = process.env.KOTR_PLAN_EVIDENCE;
    const capture = async name => {
      if (!evidence) return;
      await mkdir(evidence,{recursive:true});
      const {data} = await cmd('Page.captureScreenshot',{format:'png'});
      await writeFile(join(evidence,`${width}-${name}.png`),Buffer.from(data,'base64'));
      if (width===375 && name==='selected') {
        // Retain BOTH capture modes rather than selecting a good-looking
        // scaled preview. Compare the original pixels with the same text
        // actually scrolled into the native view, not merely DOM strings.
        const settled = () => evaluate(`document.fonts.ready.then(()=>new Promise(resolve=>
          requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))))`);
        const shot = async (label,options) => {
          await settled();
          const {data}=await cmd('Page.captureScreenshot',{format:'png',...options});
          await writeFile(join(evidence,`paint-${label}.png`),Buffer.from(data,'base64'));
        };
        const identity=()=>js(`JSON.stringify([...document.querySelectorAll('#trip-planner input:checked')].map(e=>e.id))`);
        const selected=await identity();
        await shot('top-viewport',{captureBeyondViewport:false,fromSurface:true});
        await shot('top-view',{captureBeyondViewport:false,fromSurface:false});
        const {cssContentSize}=await cmd('Page.getLayoutMetrics');
        await shot('full-page',{captureBeyondViewport:true,fromSurface:true,
          clip:{x:0,y:0,width:375,height:cssContentSize.height,scale:1}});
        await js(`document.querySelector('.trip-choices-heading').scrollIntoView({block:'start'})`);
        const scroll=await js('scrollY');
        await shot('scrolled-viewport',{captureBeyondViewport:false,fromSurface:true});
        await shot('scrolled-view',{captureBeyondViewport:false,fromSurface:false});
        await shot('scrolled-full-page',{captureBeyondViewport:true,fromSurface:true,
          clip:{x:0,y:0,width:375,height:cssContentSize.height,scale:1}});
        assert.equal(await identity(),selected,'all paint modes compare the same selected state');
        await js('scrollTo(0,0)'); await settled();
        const {bounds}=await cmd('Browser.getWindowForTarget');
        await writeFile(join(evidence,'paint-comparison.json'),JSON.stringify({selected,scroll,bounds,
          layout:await cmd('Page.getLayoutMetrics'),viewport:{width:375,height},
          contentHeight:cssContentSize.height},null,2));
      }
    };
    const profileTypography = async () => js(`(() => {
      const profiles=[...document.querySelectorAll('.trip-profile')].filter(e=>e.querySelector('svg'));
      return profiles.map(profile=>{
        const svg=profile.querySelector('svg'), plot=svg.getBoundingClientRect();
        const labels=[...profile.querySelectorAll('.profile-axis')].map(e=>{
          const range=document.createRange(); range.selectNodeContents(e);
          const glyph=range.getBoundingClientRect(), box=e.getBoundingClientRect();
          return {text:e.textContent,html:e.namespaceURI==='http://www.w3.org/1999/xhtml',
            font:parseFloat(getComputedStyle(e).fontSize),glyphHeight:glyph.height,
            x:glyph.x,right:glyph.right,centre:box.y+box.height/2};
        });
        return {labels,plotWidth:plot.width,aligned:labels.slice(0,3).every((label,i)=>
          Math.abs(label.centre-(plot.top+plot.height*i/2))<1)};
      });
    })()`);
    const assertProfileTypography = (profiles, scale=1) => {
      assert.ok(profiles.length>=6,'actual profiles remain available');
      for(const profile of profiles) {
        assert.ok(profile.plotWidth>64,'readable axes leave a nonzero useful plot');
        assert.ok(profile.aligned,'elevation tick centres align with real gridlines');
        assert.equal(profile.labels.length,5,'three elevation ticks plus distance endpoints');
        for(const label of profile.labels) {
          assert.ok(label.html && label.font>=14*scale && label.glyphHeight>=13*scale,
            `readable, text-resizing axis: ${JSON.stringify(label)}`);
          assert.ok(label.x>=0 && label.right<=(scale===2?320:width),'axis text is not clipped horizontally');
        }
      }
    };
    await cmd('Page.navigate',{url:f.base+'explore.html?area=plan'});
    await ready();
    await js('window.scrollTo(0,0)');
    await capture('entry');
    const geometry = await js(`(() => {
      const card=document.querySelector('.trip-route'), rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom};};
      return {builder:rect(document.getElementById('trip-planner')), pageHeight:document.documentElement.scrollHeight,
        name:rect(card.querySelector('h3')),metrics:rect(card.querySelector('.trip-metrics')||card.querySelector('p')),
        control:card.querySelector('.trip-select')?rect(card.querySelector('.trip-select')):null,
        radios:document.querySelectorAll('#trip-planner input[type=radio]').length};
    })()`);
    journey.push({entry:geometry});
    t.diagnostic(JSON.stringify(geometry));
    // Both checks intentionally reject the old packaged presentation.
    assert.ok(geometry.name.y >= 0 && geometry.name.bottom <= height, 'first route name visible without scrolling');
    assert.ok(geometry.metrics.bottom <= height, 'first distance/ascent visible');
    assert.ok(geometry.control && geometry.control.bottom <= height && geometry.control.height >= 44, 'complete native selection target visible');
    assert.equal(geometry.radios,7);
    assert.match(await js(`document.querySelector('.plan-kicker').textContent`),/Bassano del Grappa/);
    assert.equal(await js(`document.querySelector('#site-preferences > summary').textContent`),'Preferences');
    assert.equal(await js(`document.querySelector('#site-preferences > summary').getAttribute('aria-label')`),'Preferences & privacy (optional)');
    const graphics = await js(`(() => {
      const svg=document.querySelector('.trip-atlas svg');
      const routes=[...svg.querySelectorAll('.atlas-ribbon')], rects=routes.map(e=>e.getBoundingClientRect());
      return {count:routes.length,viewWidth:svg.viewBox.baseVal.width,
        trackWidth:Math.max(...rects.map(r=>r.right))-Math.min(...rects.map(r=>r.left)),
        finite:routes.every(e=>! /NaN|Infinity|undefined/.test(e.getAttribute('d'))),
        profiles:document.querySelectorAll('.trip-profile svg').length,
        axes:[...document.querySelectorAll('.trip-cards')].map(group=>[...group.querySelectorAll('.trip-profile svg')].map(e=>[
          e.dataset.distanceMax,e.dataset.elevationMin,e.dataset.elevationMax]))};
    })()`);
    assert.equal(graphics.count,7); assert.equal(graphics.profiles,7); assert.equal(graphics.finite,true);
    assert.ok(graphics.viewWidth<510,'atlas fits actual track bounds, not empty outer canvas');
    assert.ok(graphics.trackWidth>120,'actual route ribbons legible even on phone');
    for(const axes of graphics.axes) for(const axis of axes) assert.deepEqual(axis,axes[0],'paired profiles share both axes');
    journey.push({graphics});
    const ax = await cmd('Accessibility.getFullAXTree');
    const radioNames = ax.nodes.filter(n=>n.role?.value==='radio').map(n=>n.name.value);
    assert.equal(radioNames.length,7);
    // Chrome's accessibility tree reflects the visible uppercase variant
    // treatment. Keep the complete route/variant/action name assertions.
    assert.ok(radioNames.includes('Vicentine Hills SHORT ROUTE Choose this ride'), 'radio names distinguish the short alternative');
    assert.ok(radioNames.includes('Vicentine Hills LONG ROUTE Choose this ride'), 'radio names distinguish the long alternative');
    assert.equal(await js(`document.querySelectorAll('#trip-planner select').length`),0);
    assert.equal(await js(`document.querySelectorAll('.trip-day').length`),4);
    assert.ok(await js(`document.getElementById('site-route-picker').hidden &&
      document.getElementById('site-recovery').hidden && document.getElementById('route-comparison').hidden`));
    assert.match(await js(`document.getElementById('plan-context').textContent`),/20–24 May 2027/);
    assert.doesNotMatch(await js(`document.querySelector('.trip-day legend').textContent`),/source label|D1/);
    assert.equal(await js(`document.querySelectorAll('#trip-planner :checked').length`),0);
    assert.equal(await js(`document.getElementById('trip-summary').getAttribute('aria-live')`),'polite');
    const warm = f.pack.catalog.routes.find(r=>r.variantId==='kotr-d1-warm-up');
    const short = f.pack.catalog.routes.find(r=>r.variantId==='kotr-d2-short');
    const long = f.pack.catalog.routes.find(r=>r.variantId==='kotr-d2-long');
    await js(`window.planDocument=crypto.randomUUID();window.planSummary=document.getElementById('trip-summary')`);
    await js(`window.profileMotion=[]; for(const type of ['transitionrun','transitionend'])
      document.getElementById('trip-planner').addEventListener(type,e=>{
        if(e.target.matches('.profile-fill') && e.propertyName==='opacity')
          profileMotion.push({type:e.type,elapsed:e.elapsedTime});
      })`);
    const documentToken = await js('planDocument');
    await pointer(`#trip-choice-${warm.id}`);
    assert.equal(await js('document.activeElement.id'),`trip-choice-${warm.id}`);
    await pointer(`#trip-choice-${short.id}`);
    await key('ArrowUp','ArrowUp',38); // Native radio replacement, not a synthetic change.
    assert.ok(await js(`document.getElementById('trip-choice-${long.id}').checked`));
    assert.match(await js(`document.getElementById('trip-summary').textContent`),/2 of 4/);
    assert.equal(await js(`document.querySelectorAll('.atlas-route[data-selected="true"]').length`),2);
    await js('window.scrollTo(0,0)');
    // Observe completion of real motion; do not change the application's
    // animation speed or use screenshot-only replacement state.
    await until(()=>js(`[...document.querySelector('.trip-atlas').getAnimations({subtree:true})].every(a=>a.playState==='finished')`));
    await capture('selected');
    await js(`document.getElementById('trip-group-kotr-d2').scrollIntoView({block:'start'})`);
    await capture('paired-graphics');
    const normalProfiles=await profileTypography();
    assertProfileTypography(normalProfiles);
    journey.push({profileTypography:normalProfiles});
    assert.equal(await js(`getComputedStyle(document.querySelector('.profile-fill')).transitionDuration`),'0.35s');
    const profileMotion=await js('profileMotion');
    assert.ok(profileMotion.some(e=>e.type==='transitionrun'),'native selection starts real profile motion');
    assert.ok(profileMotion.some(e=>e.type==='transitionend' && e.elapsed===.35),'profile motion completes');
    journey.push({profileMotion});
    journey.push({selected:await state('return s.snapshot().itinerary;')});
    await pointer(`#trip-details-${long.id} > summary`);
    await js(`window.planDetails=document.getElementById('trip-details-${long.id}');window.planPreview=document.getElementById('trip-preview-${long.id}')`);
    // Hold actual GPX analysis after reload; ensure focused preview and open
    // disclosure are the exact same objects when asynchronous analysis finishes.
    await pointer(`#trip-preview-${long.id}`);
    assert.match(await js('location.href'),/explore.html\?area=explore/);
    assert.equal(await js(`document.querySelector('#site-preferences > summary').textContent`),'Preferences & privacy (optional)');
    assert.match(await js('location.href'),new RegExp(`rev=${long.currentRevisionId}`));
    assert.equal(await js('planDocument'),documentToken);
    await key('BrowserBack','BrowserBack',166);
    // CDP history navigation below supplies deterministic native browser history,
    // rather than relying on platform-specific BrowserBack key support.
    if (await js(`new URL(location.href).searchParams.get('area')!=='plan'`)) await js('history.back()');
    await until(()=>js(`new URL(location.href).searchParams.get('area')==='plan'`));
    assert.equal(await js('planDocument'),documentToken);
    await js('history.forward()');
    await until(()=>js(`new URL(location.href).searchParams.get('area')==='explore'`));
    await pointer('.site-nav a[href*="area=plan"]');
    assert.match(await js(`document.getElementById('trip-summary').textContent`),/2 of 4/);
    assert.ok(await js(`planDetails===document.getElementById('trip-details-${long.id}') && planDetails.open`));
    const href = await js(`document.getElementById('trip-preview-${long.id}').getAttribute('href')`);
    assert.match(href,/^\.\/explore.html\?area=explore/);
    journey.push({preview:href,returned:await js('location.href'),documentRetained:true});
    await pointer('#trip-remove-kotr-d2');
    assert.equal(await js('document.activeElement.id'),`trip-choice-${short.id}`);
    assert.match(await js(`document.getElementById('trip-summary').textContent`),/1 of 4/);
    assert.ok(await js(`document.getElementById('trip-choice-${warm.id}').checked`));
    // Only the two existing consents may enable remembering.
    await pointer('#trip-remember');
    assert.equal(await js('document.activeElement.parentElement.id'),'site-preferences');
    assert.deepEqual(await state('return s.snapshot().consent;'),{rider:false,preferences:false});
    await pointer('#remember-preferences'); await state('await s.settled();');
    assert.match(await js(`document.getElementById('trip-persistence').textContent`),/Tab only/);
    await pointer('#remember-itinerary'); await state('await s.settled();');
    assert.match(await js(`document.getElementById('trip-persistence').textContent`),/Remembering on this device/);
    await pointer('#remember-itinerary'); await state('await s.settled();');
    assert.match(await js(`document.getElementById('trip-persistence').textContent`),/Tab only/);
    await pointer('#site-preferences > summary');
    // Disclosures reveal existing roots without optional requests or storage.
    const before = requests.length, dbs = await evaluate('indexedDB.databases()');
    for (const id of ['plan-event','plan-weather','plan-offline']) await pointer(`#${id} > summary`);
    assert.equal(requests.length,before);
    assert.deepEqual(await evaluate('indexedDB.databases()'),dbs);
    for (const id of ['plan-event','plan-weather','plan-offline']) await pointer(`#${id} > summary`);
    await pointer('#trip-totals-details > summary');
    assert.match(await js(`document.getElementById('trip-totals-details').textContent`),/unrounded.*250 m windows/);
    await pointer('#trip-totals-details > summary');
    await pointer(`#trip-details-${warm.id} > summary`);
    f.faults.hold = Promise.withResolvers();
    await pointer('#trip-download-gpx');
    await until(()=>js(`document.getElementById('trip-download-results').textContent.includes('Checking')`));
    assert.equal(await js('document.activeElement.id'),'trip-download-gpx','busy button retains focus');
    await pointer(`#trip-preview-${warm.id}`); // Navigation is separate; download remains owned by same document.
    await pointer('.site-nav a[href*="area=plan"]');
    await js(`document.getElementById('trip-preview-${warm.id}').focus();window.focusedPreview=document.activeElement`);
    f.faults.hold.resolve(); f.faults.hold = null;
    await until(()=>js(`document.getElementById('trip-download-gpx').getAttribute('aria-disabled')==='false'`));
    await until(()=>begins.length===1);
    assert.ok(await js(`document.activeElement===focusedPreview && document.getElementById('trip-details-${warm.id}').open`));
    assert.ok(await js('planSummary===document.getElementById("trip-summary")'));
    journey.push({download:await js(`document.getElementById('trip-download-results').textContent`),focusRetained:true});
    await pointer('#trip-remember'); await pointer('#preference-forget');
    await until(()=>js(`!document.getElementById('preference-forget').disabled`));
    await state('await s.settled();');
    assert.match(await js(`document.getElementById('trip-summary').textContent`),/0 of 4/);
    assert.match(await js(`document.getElementById('trip-persistence').textContent`),/Tab only/);
    await pointer('#site-preferences > summary');
    // A removed saved group remains prominent and explicitly removable.
    await state(`await s.setItinerary({version:1,choices:[{dayId:'removed-group',routeId:'removed-route',revisionId:'old-revision'}]});`);
    assert.match(await js(`document.getElementById('trip-group-removed-group').textContent`),/withdrawn.*blocked/);
    await pointer('#trip-remove-removed-group');
    assert.equal(await js('document.activeElement.tagName'),'LEGEND');
    assert.equal(await state('return s.snapshot().itinerary.choices.length;'),0);
    await pointer(`#trip-choice-${warm.id}`);
    await js(`window.dispatchEvent(new CustomEvent('kotr-offline-withdrawn',{detail:['${warm.id}']}))`);
    assert.ok(await js(`document.getElementById('trip-choice-${warm.id}').disabled &&
      document.getElementById('trip-gpx-${warm.id}').disabled &&
      !document.getElementById('trip-preview-${warm.id}').hasAttribute('href')`));
    assert.equal(await js(`document.querySelector('.atlas-route[data-route="${warm.id}"]')`),null,'withdrawal removes cached atlas geometry');
    assert.equal(await js(`document.querySelector('#trip-name-${warm.id}').closest('article').querySelector('.trip-profile svg')`),null,'withdrawal removes the profile too');
    assert.match(await js(`document.getElementById('trip-group-kotr-d1').textContent`),/withdrawn.*blocked/);
    await pointer('#trip-remove-kotr-d1');
    assert.equal(await js('document.activeElement.tagName'),'LEGEND');
    await cmd('Emulation.setDeviceMetricsOverride',{width:320,height:812,deviceScaleFactor:1,mobile:true});
    await js(`document.documentElement.style.fontSize='200%'`);
    assert.ok(await js('document.documentElement.scrollWidth<=innerWidth'),'320px with 200% text has no horizontal overflow');
    assert.ok(await js(`[...document.querySelectorAll('#trip-planner button,#trip-planner .trip-select,#trip-planner .site-actions a')].every(e=>{
      const r=e.getBoundingClientRect();return !r.width || (r.x>=0 && r.right<=innerWidth && r.height>=44);})`),'primary controls wrap without clipping');
    await js('window.scrollTo(0,0)'); await capture('320-text200');
    const enlargedProfiles=await profileTypography();
    assertProfileTypography(enlargedProfiles,2);
    assert.equal(enlargedProfiles[0].labels[0].font,normalProfiles[0].labels[0].font*2,
      '200% root text doubles actual axis typography, not just surrounding controls');
    journey.push({enlargedProfileTypography:enlargedProfiles});
    await js(`document.querySelector('#trip-group-kotr-d2 .trip-profile').scrollIntoView({block:'center'})`);
    await capture('320-text200-profile');
    await cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<600});
    await js(`document.documentElement.style.fontSize=''`);
    // Reload a memory-only plan with GPX loading held, then release while the
    // preview is focused and its source disclosure open.
    f.faults.hold = Promise.withResolvers();
    await cmd('Page.reload');
    await until(()=>js(`document.querySelector('#trip-planner')?.dataset.ready==='false'`));
    await pointer(`#trip-details-${warm.id} > summary`);
    await js(`document.getElementById('trip-preview-${warm.id}').focus();
      window.loadingFocus=document.activeElement;window.loadingDetails=document.getElementById('trip-details-${warm.id}')`);
    f.faults.hold.resolve(); f.faults.hold = null; await ready();
    assert.ok(await js(`document.activeElement===loadingFocus && loadingDetails===document.getElementById('trip-details-${warm.id}') && loadingDetails.open`),
      'analysis completion retains exact preview focus and source disclosure');
    await pointer(`#trip-details-${warm.id} > summary`);
    // Other Plan controls also retain their exact nodes while the shell's
    // shared analysis completion refreshes the active revision.
    f.faults.hold = Promise.withResolvers();
    await cmd('Page.reload');
    await until(()=>js(`document.querySelector('#trip-planner')?.dataset.ready==='false' &&
      document.querySelector('#site-shell')?.dataset.ready==='true'`));
    await pointer('#plan-event > summary');
    await pointer('#plan-weather > summary');
    await js(`window.eventControl=document.querySelector('#event-briefing button');
      window.weatherSource=document.querySelector('#weather-status a');
      eventControl.focus()`);
    f.faults.hold.resolve(); f.faults.hold = null; await ready();
    assert.ok(await js(`document.activeElement===eventControl &&
      weatherSource===document.querySelector('#weather-status a') &&
      document.getElementById('plan-event').open && document.getElementById('plan-weather').open`),
      `support controls survive analysis: ${JSON.stringify(await js(`({
        focus:document.activeElement===eventControl,active:document.activeElement.tagName,
        event:eventControl===document.querySelector('#event-briefing button'),
        weather:weatherSource===document.querySelector('#weather-status a'),
        eventOpen:document.getElementById('plan-event').open,weatherOpen:document.getElementById('plan-weather').open})`))}`);
    await pointer('#plan-event > summary');
    await pointer('#plan-weather > summary');
    await js('window.scrollTo(0,0)'); await capture('returned');
    await cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await js(`document.getElementById('trip-choice-${short.id}').focus()`);
    await key(' ','Space',32);
    assert.ok(await js(`document.getElementById('trip-choice-${short.id}').checked`));
    assert.equal(await js(`getComputedStyle(document.querySelector('.atlas-ribbon')).animationName`),'none');
    assert.equal(await js(`getComputedStyle(document.querySelector('.atlas-route')).transitionDuration`),'0s');
    assert.equal(await js(`getComputedStyle(document.querySelector('.profile-fill')).transitionDuration`),'0s');
    assert.equal(await js(`document.querySelector('.trip-profile').getAnimations({subtree:true}).length`),0);
    await js('window.scrollTo(0,0)'); await capture('reduced-motion');
    await js(`document.querySelector('#trip-group-kotr-d2 .trip-profile').scrollIntoView({block:'center'})`);
    await capture('reduced-motion-profile');
    assert.deepEqual(exceptions,[]);
    assert.ok(!requests.some(u=>!u.startsWith(f.base)));
    if (evidence) await writeFile(join(evidence,`${width}-journey.json`),JSON.stringify(journey,null,2));
    t.diagnostic('Native journey assertions completed; fixture teardown and final test result still pending.');
  });
test('packaged planner: storage denial, missing metrics and manifest failure stay usable and explicit', async t => {
  const f = await fixture(t);
  const route = f.pack.catalog.routes[0], day = f.pack.catalog.variants.find(v => v.id === route.variantId).dayId;
  f.faults.path = route.revisions[0].profile.path;
  const {cmd,js,exceptions} = await browser(f.browserContext);
  await cmd('Page.enable');
  await cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('Denied','SecurityError')}});`});
  await cmd('Page.navigate',{url:f.base+'explore.html?area=plan'});
  await until(() => js(`document.querySelector('#trip-planner')?.dataset.ready === 'true'`));
  assert.match(await js(`document.getElementById('preference-status').textContent`),/Memory-only/);
  assert.match(await js(`document.getElementById('trip-planner').textContent`),/Metrics unavailable/);
  assert.equal(await js(`document.querySelectorAll('.atlas-ribbon').length`),6,'failed verification never supplies atlas geometry');
  assert.equal(await js(`document.querySelector('#trip-name-${route.id}').closest('article').querySelector('.trip-profile svg')`),null);
  await js(`document.getElementById('trip-choice-${route.id}').click()`);
  assert.match(await js(`document.getElementById('trip-persistence').textContent`),/Tab only.*storage unavailable/);
  assert.match(await js(`document.getElementById('trip-summary').textContent`),/Partial subtotal/);
  assert.ok(await js(`document.getElementById('remember-itinerary').disabled`));
  f.faults.pack = true;
  await cmd('Page.reload');
  await until(() => js(`document.querySelector('#site-shell')?.dataset.ready === 'true'`));
  assert.match(await js(`document.getElementById('site-catalog-status').textContent`),/failed verification/);
  assert.equal(await js(`document.querySelector('#trip-planner')`),null);
  assert.equal(await js(`document.querySelectorAll('.site-nav a').length`),4);
  assert.deepEqual(exceptions,[]);
});

test('packaged planner rejects sparse IndexedDB choices and recovers in memory without adopting consent', async t => {
  const f = await fixture(t);
  const {cmd,js,exceptions} = await browser(f.browserContext);
  await cmd('Page.enable');
  const evaluate = async expression => {
    const result = await cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    assert.ok(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const preferences = f.files.find(file => file.startsWith('js/preferences-view.'));
  const state = expression => evaluate(`import('./${preferences}').then(async ({riderState:s}) => {${expression}})`);
  const ready = () => until(() => js(`document.querySelector('#trip-planner')?.dataset.ready === 'true' &&
    document.querySelector('#site-shell')?.dataset.ready === 'true'`));
  await cmd('Page.navigate',{url:f.base+'explore.html?area=plan'});
  await ready();
  // Real IndexedDB put/get structured-clones the hole; JSON fixtures cannot.
  const sparse = await evaluate(`new Promise((resolve,reject) => {
    const request=indexedDB.open('kotr27-preferences',2);
    request.onupgradeneeded=()=>request.result.createObjectStore('settings');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result, tx=db.transaction('settings','readwrite'), store=tx.objectStore('settings');
      store.put({version:2,rider:null,preferences:{consent:'granted',consentVersion:'sparse-browser',
        savedAt:Date.now(),value:{unit:'kg',effort:'slower',route:'./index.html?area=plan&view=briefing',
          itinerary:{version:1,choices:Array(1)}}}},'current');
      const read=store.get('current');
      read.onsuccess=()=>{ const choices=read.result.preferences.value.itinerary.choices;
        tx.oncomplete=()=>{db.close();resolve({length:choices.length,hasZero:Object.hasOwn(choices,0)});}; };
      tx.onabort=()=>reject(tx.error);
    };
  })`);
  assert.deepEqual(sparse,{length:1,hasZero:false});
  await cmd('Page.reload');
  await ready();
  assert.match(await js(`document.getElementById('preference-status').textContent`),/Corrupt route\/UI preferences.*Memory-only/);
  assert.deepEqual(await state('return s.snapshot().consent;'),{rider:false,preferences:false});
  assert.equal(await state('return s.snapshot().itinerary;'),null);
  const route = f.pack.catalog.routes.find(r => r.variantId.startsWith('kotr-d1'));
  await js(`document.getElementById('trip-choice-${route.id}').click()`);
  assert.match(await js(`document.getElementById('trip-summary').textContent`),/1 of 4/);
  assert.ok(await js(`document.getElementById('remember-preferences').disabled`));
  const storedVersion = await evaluate(`new Promise((resolve,reject)=>{
    const r=indexedDB.open('kotr27-preferences',2);r.onerror=()=>reject(r.error);
    r.onsuccess=()=>{const db=r.result,tx=db.transaction('settings'),q=tx.objectStore('settings').get('current');
      q.onsuccess=()=>resolve(q.result.preferences.consentVersion);tx.oncomplete=()=>db.close();};
  })`);
  assert.equal(storedVersion,'sparse-browser','memory fallback does not overwrite corrupt storage');
  await state('await s.forget();');
  assert.equal(await state('return s.snapshot().usable;'),true);
  assert.equal(await state('return s.snapshot().itinerary;'),null);
  assert.deepEqual(await state('return s.snapshot().consent;'),{rider:false,preferences:false});
  await state(`await s.setItinerary({version:1,choices:[{dayId:'kotr-d1',routeId:'${route.id}',revisionId:'${route.currentRevisionId}'}]});
    await s.remember('preferences',true);await s.rememberItinerary(true);`);
  await cmd('Page.reload'); await ready();
  assert.match(await js(`document.getElementById('trip-summary').textContent`),/1 of 4/);
  assert.deepEqual(exceptions,[]);
});
