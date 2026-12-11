import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { browser, until } from '../../tests/browser.mjs';
import { serve } from './serve.mjs';
import { loadRouteAnalysis } from '../../js/route-analysis-loader.mjs';

const evidence=process.env.EVIDENCE_DIR;
const inputEvidence=process.env.INPUT_TRACE_DIR;
async function fixture(t,width,onEvent=()=>{}) {
  let blocked='';
  const f=await serve({fault:path=>path===blocked});
  t.after(async()=>{await f.close();assert.equal(f.server.listening,false); console.log('Owned loopback server closed');});
  const network=[], diagnostics=[];
  t.after(async()=>{
    if(inputEvidence) {
      await mkdir(inputEvidence,{recursive:true});
      await writeFile(`${inputEvidence}/${t.name.replaceAll(/[^a-zA-Z0-9]+/g,'-')}.json`,
        JSON.stringify(await b.js('window.inputTrace'),null,2));
    }
  });
  const b=await browser(t,m=>{
    if(m.method==='Network.requestWillBeSent')network.push(m.params.request.url);
    onEvent(m);
  },{
    diagnostic:(event,data)=>{diagnostics.push({event,...data}); console.log(event,JSON.stringify(data));}
  });
  await b.cmd('Page.enable'); await b.cmd('Network.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width,height:960,deviceScaleFactor:1,mobile:width<600});
  await b.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  const go=async(query='')=>{
    await b.cmd('Page.navigate',{url:f.url+query});
    await until(()=>b.js(`document.querySelector('#route-list')!==null`));
    if(inputEvidence) await b.js(`(()=>{
      window.inputTrace=[];
      window.traceInput=(type,extra={})=>{
        inputTrace.push({type,time:performance.now(),focus:document.activeElement.id,
          scroll:scrollY,preview:document.querySelector('#ride-preview').open,
          title:document.querySelector('#preview-title').textContent,
          seek:document.querySelector('#seek').value,...extra});
        if(inputTrace.length>240)inputTrace.shift();
      };
      for(const type of ['pointerdown','pointerup','click','keydown','input','close','focusin','scroll'])
        document.addEventListener(type,e=>traceInput(type,{target:e.target.id||e.target.dataset?.choice||e.target.tagName,
          x:e.clientX,y:e.clientY,key:e.key}),true);
    })()`);
  };
  const ready=()=>until(()=>b.js(`document.body.dataset.ready==='true'`));
  const asyncJS=async expression=>{
    const r=await b.cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    assert.ok(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;
  };
  // close() removes [open] synchronously, but its close event (which restores
  // browsing scroll/focus) is queued. CDP input acknowledgement is not that event.
  // Arm before the input and await the real event before aiming the next action.
  const closeWith=async action=>{
    await b.js(`(()=>{
      const d=document.querySelector('dialog[open]');
      if(!d)throw Error('Expected an open dialog before dismissal');
      window.testDialogClosed=new Promise(resolve=>d.addEventListener('close',()=>{
        resolve({id:d.id,open:d.open,focus:document.activeElement.id});
      },{once:true}));
    })()`);
    await action();
    const closed=await asyncJS('window.testDialogClosed');
    assert.equal(closed.open,false);
    if(closed.id==='ride-preview')assert.equal(closed.focus,'preview','close handler restored browsing focus');
  };
  // Hit-test only after the target's rendered geometry is stable across frames.
  // No timeout sleep, synthetic click, or input retry. A moving/covered target
  // fails rather than quietly clicking whatever later occupies old coordinates.
  const point=async(selector,trace=null)=>asyncJS(`(async()=>{
    const e=document.querySelector(${JSON.stringify(selector)});
    e.scrollIntoView({block:'center'});
    return new Promise((resolve,reject)=>{
      let previous,frames=0;
      function frame(){
        const r=e.getBoundingClientRect();
        const path=${JSON.stringify(trace)} && e.querySelector(${JSON.stringify(trace)});
        const p=path ? path.getPointAtLength(0).matrixTransform(path.getScreenCTM()) :
          {x:r.x+r.width/2,y:r.y+r.height/2};
        const state=JSON.stringify([r.x,r.y,r.width,r.height,p.x,p.y,scrollX,scrollY]);
        const hit=document.elementFromPoint(p.x,p.y);
        if(state===previous && e.checkVisibility() && hit && e.contains(hit)){
          window.traceInput?.('aim',{selector:${JSON.stringify(selector)},trace:${JSON.stringify(trace)},x:p.x,y:p.y});
          resolve({x:p.x,y:p.y});return;
        }
        if(++frames===60){reject(Error('Target did not become stable and hit-testable: '+${JSON.stringify(selector)}));return;}
        previous=state;requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
  })()`);
  const press=async p=>{
    for(const type of ['mousePressed','mouseReleased'])
      await b.cmd('Input.dispatchMouseEvent',{type,...p,button:'left',clickCount:1});
  };
  const click=async selector=>{
    const action=async()=>press(await point(selector));
    if(selector==='#back'||selector==='#try-background')await closeWith(action);
    else await action();
  };
  const clickTrace=async trace=>press(await point('#map',trace));
  const key=async(key,code,n)=>{
    const action=async()=>{
      for(const type of ['keyDown','keyUp']) await b.cmd('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:n,...(type==='keyDown' && (key==='Enter'||key.length===1) ? {text:key==='Enter'?'\r':key} : {})});
    };
    if(key==='Escape'&&await b.js(`Boolean(document.querySelector('dialog[open]'))`))await closeWith(action);
    else await action();
  };
  const capture=async (name,viewport=false)=>{
    if (!evidence) return;
    await mkdir(evidence,{recursive:true});
    const {cssContentSize:r}=await b.cmd('Page.getLayoutMetrics');
    const modal=await b.js(`Boolean(document.querySelector('dialog[open]'))`);
    const {data}=await b.cmd('Page.captureScreenshot',modal || viewport ? {format:'png'} : {format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:r.width,height:r.height,scale:1}});
    await writeFile(`${evidence}/${width}-${name}.png`,Buffer.from(data,'base64'));
  };
  t.after(async()=>{
    assert.deepEqual(b.exceptions,[]);
    assert.equal(network.filter(u=>!u.startsWith(f.url.split('/prototypes/')[0]) && u!=='about:blank').length,0,'no third-party page traffic');
    if(evidence) await writeFile(`${evidence}/${width}-network.json`,JSON.stringify(network,null,2));
  });
  return {...b,...f,go,ready,click,clickTrace,key,capture,network,setFault:path=>{blocked=path;}};
}
test('Corrective: late inventory arrival preserves rendered geographic framing',async t=>{
    let held;
    const f=await fixture(t,1280,m=>{if(m.method==='Fetch.requestPaused')held=m.params.requestId;});
    const pointer=JSON.parse(f.files.get('assets/route-pack.json'));
    const pack=JSON.parse(f.files.get(pointer.path));
    const warmup=pack.catalog.routes.find(r=>r.name==='D1_Warm-up');
    const path=warmup.revisions.find(v=>v.id===warmup.currentRevisionId).geometry.path;
    await f.cmd('Fetch.enable',{patterns:[{urlPattern:'*/'+path,requestStage:'Request'}]});
    await f.go();
    await until(()=>f.js(`document.querySelectorAll('[data-trace]').length===6`));
    assert.ok(held,'Warm-up geometry is held at the actual network boundary');
    await f.click('#focus');
    await f.js(`document.querySelector('#map').scrollIntoView({block:'center'})`);
    const rendered=()=>f.js(`(()=>{
      const map=document.querySelector('#map'), path=document.querySelector('[data-trace="rwgps-57873183"]');
      const m=map.getBoundingClientRect(), b=path.getBoundingClientRect(), matrix=path.getScreenCTM();
      return {camera:map.getAttribute('viewBox'),path:path.getAttribute('d'),
        bbox:{x:b.x-m.x,y:b.y-m.y,width:b.width,height:b.height},
        points:[0,.25,.5,.75,1].map(f=>{
          const p=path.getPointAtLength(path.getTotalLength()*f).matrixTransform(matrix);
          return {x:p.x-m.x,y:p.y-m.y};
        })};
    })()`);
    const before=await rendered();
    await f.capture('progressive-focus-before',true);
    await f.cmd('Fetch.continueRequest',{requestId:held});
    await f.ready();
    assert.equal(await f.js(`document.querySelectorAll('[data-trace]').length`),7);
    const after=await rendered();
    await f.capture('progressive-focus-after',true);
    if(evidence) await writeFile(`${evidence}/progressive-focus.json`,JSON.stringify({before,after},null,2));
    for(const key of ['x','y','width','height'])
      assert.ok(Math.abs(before.bbox[key]-after.bbox[key])<.1,`rendered ${key} must not change on late arrival`);
    for(let i=0;i<before.points.length;i++) for(const axis of ['x','y'])
      assert.ok(Math.abs(before.points[i][axis]-after.points[i][axis])<.1,`rendered geographic sample ${i}/${axis} stable`);
    await f.click('#fit');
    assert.notEqual(await f.js(`document.querySelector('#map').getAttribute('viewBox')`),after.camera,'Fit all deliberately includes late geometry');
  });
  test('Corrective: section feedback follows the actual highlight through transitions',async t=>{
    const f=await fixture(t,1280);
    await f.go(); await f.ready();
    const mark='[data-climb="rwgps-57873019/0"]';
    const snapshot=()=>f.js(`({
      feedback:document.querySelector('#section-status').textContent,
      white:document.querySelectorAll('#map path[stroke="#fff"]').length,
      pressed:document.querySelectorAll('[data-climb][aria-pressed=true]').length,
      profile:document.querySelectorAll('[data-profile-climb]').length,
      mapLabel:document.querySelector('#map-section-label').textContent
    })`);
    const empty=async()=>assert.deepEqual(await snapshot(),{feedback:'',white:0,pressed:0,profile:0,mapLabel:''});
    await f.click('[data-choice="rwgps-57873112"]');
    await f.click('#compare'); await f.click('#advanced summary'); await f.click(mark);
    assert.equal((await snapshot()).white,1);
    assert.match((await snapshot()).feedback,/Monte Grappa · Long, 10.8–20.5 km/);
    await f.js(`document.querySelector('#partner').value='rwgps-57874121';document.querySelector('#partner').dispatchEvent(new Event('change',{bubbles:true}))`);
    await empty();
    await f.capture('section-cleared');
    await f.js(`document.querySelector('#partner').value='rwgps-57873019';document.querySelector('#partner').dispatchEvent(new Event('change',{bubbles:true}))`);
    await f.click(mark); await f.click('#close-compare'); await empty();
    await f.click('#compare'); await f.click(mark);
    await f.click('[data-choice="rwgps-57873183"]'); await empty();
    // Reopening Compare with can replace a custom partner too.
    await f.js(`document.querySelector('#partner').value='rwgps-57873019';document.querySelector('#partner').dispatchEvent(new Event('change',{bubbles:true}))`);
    await f.click(mark); await f.click('#compare'); await empty();
  });
  test('Corrective: only the same current preview ride resumes paused progress',async t=>{
    const f=await fixture(t,900);
    await f.go(); await f.ready();
    const a='[data-choice="rwgps-57873112"]', b='[data-choice="rwgps-57873183"]';
    await f.click(a); await f.click('#preview');
    await f.js(`document.querySelector('#seek').focus()`);
    for(let i=0;i<20;i++) await f.key('ArrowRight','ArrowRight',39);
    const paused=await f.js(`document.querySelector('#seek').value`);
    assert.equal(paused,'20');
    await f.click('#back'); await f.click('#preview');
    assert.equal(await f.js(`document.querySelector('#seek').value`),paused,'A → A resumes');
    await f.click('#back');
    await f.click(b); await f.click('#preview');
    assert.equal(await f.js(`document.querySelector('#seek').value`),'0','A → B starts at zero');
    await f.click('#back');
    await f.click(a); await f.click('#preview');
    assert.equal(await f.js(`document.querySelector('#seek').value`),'0','A → B → A starts at zero, not A’s old position');
    await f.capture('preview-A-B-A');
    await f.click('#back');
    // Browsing another route alone must not replace the current preview ride.
    await f.click('#preview'); await f.js(`document.querySelector('#seek').focus()`);
    await f.key('ArrowRight','ArrowRight',39);
    assert.equal(await f.js(`document.querySelector('#seek').value`),'1','keyboard scrub really occurred before browsing');
    await f.click('#back');
    await f.click(b);
    assert.equal(await f.js(`document.querySelector('[data-choice][aria-pressed=true]').dataset.choice`),'rwgps-57873183');
    await f.click(a);
    assert.equal(await f.js(`document.querySelector('[data-choice][aria-pressed=true]').dataset.choice`),'rwgps-57873112');
    await f.click('#preview');
    assert.equal(await f.js(`document.querySelector('#seek').value`),'1','inspection alone does not reset current preview');
    await f.capture('preview-inspection-resumes');
  });
  test('Corrective: 375px and 200% text keep preview axis labels distinct and legible',async t=>{
    const f=await fixture(t,375);
    await f.go(); await f.ready();
    await f.click('[data-choice="rwgps-57873112"]');
    await f.js(`document.documentElement.style.fontSize='200%'`);
    await f.click('#preview');
    await f.js(`document.querySelector('#ride-preview').scrollTop=document.querySelector('#ride-preview').scrollHeight`);
    const ticks=await f.js(`Array.from(document.querySelectorAll('#preview-profile .x-axis span')).filter(e=>e.checkVisibility()).map(e=>{
      const r=e.getBoundingClientRect();return {text:e.textContent,x:r.x,right:r.right,height:r.height,line:parseFloat(getComputedStyle(e).lineHeight)};
    })`);
    await f.capture('text-200-preview-bottom');
    assert.ok(ticks.length>=2,'at least full-axis start/end ticks are visible');
    assert.match(ticks[0].text,/^0(?: km)?$/); assert.equal(ticks.at(-1).text,'60 km');
    for(let i=0;i<ticks.length;i++) {
      assert.ok(ticks[i].height<=ticks[i].line+1,'value and unit stay together on one line');
      if(i) assert.ok(ticks[i].x-ticks[i-1].right>=8,'visible distance ticks have a readable gap');
    }
    assert.ok(await f.js(`document.querySelector('#preview-profile').textContent.includes('400')`),'elevation range retained');
    assert.ok(await f.js(`document.querySelector('#ride-preview').scrollWidth<=document.querySelector('#ride-preview').clientWidth`));
    if(evidence) await writeFile(`${evidence}/text-200-preview-ticks.json`,JSON.stringify(ticks,null,2));
  });
for (const width of [1280,375]) test(`Routes public journeys ${width}px`,async t=>{
  const f=await fixture(t,width), {js,click,key}=f;
  await f.go(); await f.ready();
  assert.equal(await js(`document.querySelectorAll('[data-choice]').length`),7);
  assert.equal(await js(`document.querySelectorAll('[data-trace]').length`),7);
  assert.ok(await js(`Array.from(document.querySelectorAll('#map text')).every(e=>parseFloat(getComputedStyle(e).fontSize)*e.getScreenCTM().a>=10.9)`),'fixed geographic coordinates must not shrink map marker text');
  assert.match(await js(`document.querySelector('#ride-title').textContent`),/Vicentine Hills · Standard/);
  assert.ok(await js('document.documentElement.scrollWidth<=innerWidth'));
  assert.equal(await js(`matchMedia('(prefers-reduced-motion: reduce)').matches`),true);
  await f.capture('browse');
  // Shorter-ride journey, actual keyboard ordering control and real click.
  await js(`document.querySelector('#sort').focus()`);
  await key('s','KeyS',83); await key('Tab','Tab',9);
  assert.equal(await js(`document.querySelector('#sort').value`),'distance');
  assert.equal(await js(`document.querySelector('[data-choice]').dataset.choice`),'rwgps-57874121');
  await click('[data-choice="rwgps-57873112"]');
  assert.match(await js(`document.querySelector('#ride-summary').textContent`),/5.7 km shorter with 1,049 m less climbing/);
  const camera=await js(`document.querySelector('#map').getAttribute('viewBox')`);
  await click('[data-choice="rwgps-57873019"]');
  assert.equal(await js(`document.querySelector('#map').getAttribute('viewBox')`),camera,'selection never moves camera');
  await click('#compare');
  assert.equal(await js(`document.querySelector('#partner').value`),'rwgps-57873112');
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('#profiles [data-scale]'),e=>e.dataset.scale)`),['70000/0/1800','70000/0/1800']);
  await f.capture('compare');
  await click('#advanced summary');
  await click('[data-climb="rwgps-57873019/0"]');
  assert.match(await js(`document.querySelector('#section-status').textContent`),/10.8–20.5 km/);
  assert.equal(await js(`document.querySelector('#map').getAttribute('viewBox')`),camera);
  await f.capture('advanced');
  await click('#focus');
  const focusCamera=await js(`document.querySelector('#map').getAttribute('viewBox')`);
  const context=await js(`({route:document.querySelector('#ride-title').textContent,partner:document.querySelector('#partner').value,detail:document.querySelector('#advanced').open,climb:document.querySelector('[data-climb][aria-pressed=true]').dataset.climb})`);
  await click('#preview');
  const previewScroll=await js('scrollY');
  assert.equal(await js(`document.querySelector('#ride-preview').open`),true);
  assert.match(await js(`document.querySelector('#position').textContent`),/Paused at 0.0/);
  await js(`document.querySelector('#seek').focus()`); await key('ArrowRight','ArrowRight',39);
  const paused=await js(`document.querySelector('#seek').value`);
  assert.notEqual(paused,'0');
  await f.capture('preview');
  await key('Escape','Escape',27);
  assert.equal(await js(`document.querySelector('#ride-preview').open`),false);
  assert.equal(await js(`document.activeElement.id`),'preview');
  assert.equal(await js('scrollY'),previewScroll,'exact browsing scroll restored');
  assert.equal(await js(`document.querySelector('#map').getAttribute('viewBox')`),focusCamera);
  assert.deepEqual(await js(`({route:document.querySelector('#ride-title').textContent,partner:document.querySelector('#partner').value,detail:document.querySelector('#advanced').open,climb:document.querySelector('[data-climb][aria-pressed=true]').dataset.climb})`),context);
  await click('#preview'); assert.equal(await js(`document.querySelector('#seek').value`),paused);
  await click('#back');
  // Direct partner chooser; scales change only with this explicit pair change.
  await js(`document.querySelector('#partner').value='rwgps-57874121';document.querySelector('#partner').dispatchEvent(new Event('change',{bubbles:true}))`);
  assert.match(await js(`document.querySelector('#delta').textContent`),/Warm-up/);
  await click('#fit');
  // Shared start: actual geographic hit through a public trace, not state setters.
  await f.clickTrace('[data-trace="rwgps-57873019"]');
  assert.equal(await js(`document.querySelector('#candidates').open`),true);
  assert.ok(await js(`document.querySelectorAll('#candidate-list button').length>1`));
  await f.capture('overlap');
  await key('Escape','Escape',27);
  await js(`document.querySelector('[data-choice="rwgps-57873183"]').focus()`);
  await key('Enter','Enter',13);
  assert.match(await js(`document.querySelector('#ride-title').textContent`),/Vicentine Hills · Standard/);
  assert.equal(await js(`document.querySelector('#ride-preview').open`),false,'keyboard inspection never starts preview');
  assert.equal(await js(`document.activeElement.dataset.choice`),'rwgps-57873183','route button keeps keyboard focus after selection');
  await click('#background'); await click('#try-background');
  assert.match(await js(`document.querySelector('#map-note').textContent`),/Demo: map background unavailable/);
  await click('[data-choice="rwgps-57874050"]');
  assert.match(await js(`document.querySelector('#ride-summary').textContent`),/gradient over 25%/);
  assert.match(await js(`document.querySelector('#map-note').textContent`),/unavailable/,'failure remains latched');
  await f.capture('map-unavailable');
  // Real text-only 200% sizing, not a screenshot scale or page transform.
  await js(`document.documentElement.style.fontSize='200%'`);
  assert.ok(await js('document.documentElement.scrollWidth<=innerWidth'),'200% text reflows without page overflow');
  await f.capture('text-200');
  await js(`document.documentElement.style.fontSize=''`);
  // Layout stress is disclosed test content, never a route source fixture.
  await js(`document.querySelector('#ride-title').textContent += ' — long-name layout stress example for review'`);
  assert.ok(await js('document.documentElement.scrollWidth<=innerWidth'));
  if (width===375) {
    await js(`document.querySelector('#map').scrollIntoView({block:'center'})`);
    const before=await js('scrollY');
    const rect=await js(`(()=>{const r=document.querySelector('#map').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await f.cmd('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[rect]});
    for(let i=1;i<=5;i++) await f.cmd('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:rect.x,y:rect.y-i*25}]});
    await f.cmd('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await until(async()=>await js('scrollY')>before);
  }
  assert.equal((await fetch(f.url.replace('/prototypes/routes-experience/','/AGENTS.md'))).status,404);
  assert.equal((await fetch(f.url+'test.mjs')).status,404);
  assert.equal(await js('localStorage.length'),0,'inspection does not store ride choices');
  console.log(`${width}px: real seven profiles; choose/compare/advanced/overlap/paused return/zoom/reduced motion passed`);
});
test('Disclosed loading, partial data, actual HTTP failure and retry',async t=>{
  const f=await fixture(t,900);
  await f.go('?demo=loading');
  await until(()=>f.js(`!document.querySelector('#continue').hidden`));
  await f.capture('loading');
  await f.click('#continue'); await f.ready();
  await f.go('?demo=partial'); await f.ready();
  await until(()=>f.js(`document.querySelector('#status').textContent.includes('deliberately unavailable')`));
  await f.click('[data-choice="rwgps-57874121"]');
  assert.equal(await f.js(`document.querySelector('#preview').disabled`),true);
  assert.match(await f.js(`document.querySelector('#ride-summary').textContent`),/could not be loaded/);
  await f.capture('partial');
  // Real server error, not only demo labels.
  f.setFault('assets/route-pack.json');
  await f.go('?failure=actual');
  await until(()=>f.js(`document.body.dataset.ready==='error'`));
  assert.equal(await f.js(`document.querySelectorAll('[data-choice]').length`),0);
  await f.capture('collection-unavailable');
  f.setFault(''); await f.go('?recovered=1'); await f.ready();
  assert.equal(await f.js(`document.querySelectorAll('[data-trace]').length`),7);
  const pointer=JSON.parse(f.files.get('assets/route-pack.json'));
  const pack=JSON.parse(f.files.get(pointer.path));
  const r=pack.catalog.routes.find(r=>r.name==='D1_Warm-up');
  f.setFault(r.revisions.find(v=>v.id===r.currentRevisionId).geometry.path);
  await f.go('?failure=actual-partial');
  await until(()=>f.js(`document.querySelector('#status').textContent.includes('6 of 7') && document.body.dataset.ready==='true'`));
  await f.click('[data-choice="rwgps-57874121"]');
  assert.equal(await f.js(`document.querySelector('#preview').disabled`),true);
  assert.match(await f.js(`document.querySelector('#map-caption').textContent`),/selected trace unavailable/);
  await f.capture('actual-partial');
  f.setFault('');
  await f.click('#retry-data');
  await until(()=>f.js(`document.querySelectorAll('[data-trace]').length===7`));
  assert.equal(await f.js(`document.querySelector('#preview').disabled`),false);
});

async function realAnalysis(f,id) {
  const pack=JSON.parse(f.files.get(JSON.parse(f.files.get('assets/route-pack.json')).path));
  const r=pack.catalog.routes.find(r=>r.id===id);
  return loadRouteAnalysis({pack,routeId:id,revisionId:r.currentRevisionId,readAsset:async path=>f.files.get(path)});
}
async function assertClimbFacts(f,id) {
  const a=await realAnalysis(f,id);
  const actual=await f.js(`Array.from(document.querySelectorAll('[data-climb^="${id}/"]'),e=>e.textContent)`);
  assert.equal(actual.length,a.climbs.length);
  for(const [i,c] of a.climbs.entries()) {
    const peak=a.windows.filter(w=>w.startM>=c.startM && w.endM<=c.endM)
      .reduce((best,w)=>!best || w.gradePercent>best.gradePercent ? w : best,null);
    for(const fact of [
      `Starts at ${(c.startM/1000).toFixed(1)} km`,
      `${(c.distanceM/1000).toFixed(1)} km climbing`,
      `↑ ${Math.round(c.ascentM).toLocaleString('en-GB')} m`,
      `${c.gradePercent.toFixed(1)}% average`,
      `${peak.gradePercent.toFixed(1)}% over ${Math.round(peak.endM-peak.startM)} m`,
      `at ${(peak.startM/1000).toFixed(1)}–${(peak.endM/1000).toFixed(1)} km`,
    ]) assert.ok(actual[i].includes(fact),`${id} climb ${i+1}: ${fact}`);
  }
  const summary=await f.js(`document.querySelector('[data-climb-route="${id}"] .climb-summary').textContent`);
  assert.ok(summary.includes(`${Math.round(a.processedTotals.ascentM).toLocaleString('en-GB')} m`));
  if(a.climbs.length)assert.ok(summary.includes(`${Math.round(a.climbs.reduce((s,c)=>s+c.ascentM,0)).toLocaleString('en-GB')} m`));
  return a;
}
for(const width of [1280,375]) test(`Climbing facts and linked keyboard inspection ${width}px`,async t=>{
  const f=await fixture(t,width);
  await f.go(); await f.ready();
  await f.click('#climbing-link');
  assert.equal(await f.js(`document.activeElement.parentElement.id`),'advanced');
  assert.equal(await f.js(`document.querySelector('#advanced').open`),true);
  assert.equal(await f.js(`document.querySelectorAll('#single-profile svg').length`),1);
  const a=await assertClimbFacts(f,'rwgps-57873183');
  await f.capture('climbing-single',true);
  const climb='[data-climb="rwgps-57873183/2"]';
  const camera=await f.js(`document.querySelector('#map').getAttribute('viewBox')`);
  await f.js(`document.querySelector('${climb}').focus()`);
  await f.key('Enter','Enter',13);
  assert.equal(await f.js(`document.activeElement.dataset.climb`),'rwgps-57873183/2');
  assert.equal(await f.js(`document.querySelector('#map').getAttribute('viewBox')`),camera);
  assert.deepEqual(await f.js(`(()=>{const g=document.querySelector('[data-profile-climb]');return {id:g.dataset.profileClimb,start:Number(g.dataset.start),end:Number(g.dataset.end)};})()`),
    {id:'rwgps-57873183',start:a.climbs[2].startM,end:a.climbs[2].endM});
  const [distance,low,high]=(await f.js(`document.querySelector('#single-profile [data-scale]').dataset.scale`)).split('/').map(Number);
  const samples=[{distanceM:0,elevationM:a.windows[0].startElevationM},...a.windows.map(w=>({distanceM:w.endM,elevationM:w.endElevationM}))];
  const expectedPath='M'+samples.filter(p=>p.distanceM>=a.climbs[2].startM && p.distanceM<=a.climbs[2].endM)
    .map(p=>`${(p.distanceM/distance*600).toFixed(2)},${(130-(p.elevationM-low)/(high-low)*130).toFixed(2)}`).join('L');
  assert.equal(await f.js(`document.querySelector('[data-profile-climb] path').getAttribute('d')`),expectedPath,'actual processed elevation segment, not just a marker');
  assert.match(await f.js(`document.querySelector('#section-status').textContent`),/Vicentine Hills · Standard.*Climb 3/);
  await f.key('Tab','Tab',9); await f.key('Enter','Enter',13);
  assert.equal(await f.js(`document.activeElement.id`),'profile-rwgps-57873183');
  assert.ok(await f.js(`(()=>{const r=document.activeElement.getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight})()`),'profile and return link are in view');
  await f.capture('climbing-single-profile',true);
  await f.click('[data-return-climb]');
  assert.equal(await f.js(`document.activeElement.dataset.climb`),'rwgps-57873183/2');
  await f.click(`${climb} + .climb-links button:last-child`);
  assert.equal(await f.js(`document.activeElement.id`),'map-title');
  assert.ok(await f.js(`(()=>{const p=document.querySelector('[data-map-climb]').getBoundingClientRect(),m=document.querySelector('#map').getBoundingClientRect();return p.width>0 && p.left>=m.left && p.right<=m.right && p.top>=m.top && p.bottom<=m.bottom})()`),'explicit map link frames the actual segment');
  await f.capture('climbing-map',true);
  await f.click('#map-return');
  assert.equal(await f.js(`document.activeElement.dataset.climb`),'rwgps-57873183/2');
  // Inspect the comparison ride without changing selected ride, scale or preview identity.
  await f.click('[data-choice="rwgps-57873112"]'); await f.click('#compare');
  await assertClimbFacts(f,'rwgps-57873112'); await assertClimbFacts(f,'rwgps-57873019');
  assert.match(await f.js(`document.querySelector('#climbing-context').textContent`),/1,049 m less climbing.*whole-ride difference.*not an extra shared-road segment/);
  const pairScale=await f.js(`Array.from(document.querySelectorAll('#profiles [data-scale]'),e=>e.dataset.scale)`);
  const peer='[data-climb="rwgps-57873019/0"]';
  await f.click(peer);
  assert.equal(await f.js(`document.querySelectorAll('#single-profile svg').length`),0);
  assert.equal(await f.js(`document.querySelectorAll('[data-profile-climb]').length`),1);
  assert.equal(await f.js(`document.querySelector('[data-profile-climb]').dataset.profileClimb`),'rwgps-57873019');
  assert.deepEqual(await f.js(`Array.from(document.querySelectorAll('#profiles [data-scale]'),e=>e.dataset.scale)`),pairScale);
  assert.equal(await f.js(`document.querySelector('[data-choice][aria-pressed=true]').dataset.choice`),'rwgps-57873112');
  await f.capture('climbing-compare-items',true);
  await f.click(`${peer} + .climb-links button:first-child`);
  await f.capture('climbing-compare-profile',true);
  await f.click('[data-return-climb]');
  await f.js(`document.documentElement.style.fontSize='200%'`);
  await f.js(`document.querySelector('${peer}').scrollIntoView({block:'start'})`);
  await f.capture('climbing-text-200-items',true);
  assert.ok(await f.js(`document.documentElement.scrollWidth<=innerWidth`));
  await f.click(`${peer} + .climb-links button:first-child`);
  assert.equal(await f.js(`document.activeElement.id`),'profile-rwgps-57873019');
  await f.capture('climbing-text-200-profile',true);
  await f.click('[data-return-climb]');
  assert.equal(await f.js(`document.activeElement.dataset.climb`),'rwgps-57873019/0');
  await f.js(`document.documentElement.style.fontSize=''`);
  await f.click('#preview');
  assert.match(await f.js(`document.querySelector('#preview-title').textContent`),/Asolo/);
  assert.match(await f.js(`document.querySelector('#position').textContent`),/Paused at 0.0/);
  await f.click('#back');
  assert.equal(await f.js(`document.querySelector('[data-profile-climb]').dataset.profileClimb`),'rwgps-57873019');
  await f.click('#close-compare');
  assert.equal(await f.js(`document.querySelectorAll('[data-profile-climb], [data-map-climb]').length`),0);
  assert.equal(await f.js(`document.querySelector('#section-status').textContent`),'');
});

test('Climbing facts for all routes, no-climb and unavailable partner/selected states',async t=>{
  const f=await fixture(t,375);
  await f.go(); await f.ready(); await f.click('#climbing-link');
  const ids=await f.js(`Array.from(document.querySelectorAll('[data-choice]'),e=>e.dataset.choice)`);
  for(const id of ids) {
    await f.click(`[data-choice="${id}"]`);
    await assertClimbFacts(f,id);
  }
  await f.click('[data-choice="rwgps-57874121"]');
  assert.match(await f.js(`document.querySelector('#climbs').textContent`),/No sustained climbs.*still has.*smaller rises/);
  assert.equal(await f.js(`document.querySelectorAll('[data-climb], [data-profile-climb], [data-map-climb]').length`),0);
  await f.click('#compare');
  assert.equal(await f.js(`document.querySelectorAll('#profiles svg').length`),2,'no-climb ride still has a comparison profile');
  await f.capture('climbing-no-climbs');
  // Omit the actual suggested partner asset; no manufactured replacement facts.
  const pack=JSON.parse(f.files.get(JSON.parse(f.files.get('assets/route-pack.json')).path));
  const peer=pack.catalog.routes.find(r=>r.id==='rwgps-57873019');
  f.setFault(peer.revisions.find(r=>r.id===peer.currentRevisionId).geometry.path);
  await f.go('?climb-partner-failure=1'); await f.ready();
  await f.click('[data-choice="rwgps-57873112"]');
  await f.click('#compare'); await f.click('#climbing-link');
  assert.match(await f.js(`document.querySelector('[data-climb-route="rwgps-57873019"]').textContent`),/detail unavailable/);
  assert.equal(await f.js(`document.querySelectorAll('#profiles svg').length`),0);
  assert.equal(await f.js(`document.querySelectorAll('#single-profile svg').length`),1);
  await f.click('[data-climb="rwgps-57873112/0"]');
  assert.equal(await f.js(`document.querySelector('[data-profile-climb]').dataset.profileClimb`),'rwgps-57873112');
  await f.capture('climbing-missing-partner');
  await f.click('[data-choice="rwgps-57873019"]');
  assert.match(await f.js(`document.querySelector('#delta').textContent`),/selected ride’s profile is unavailable/);
  assert.equal(await f.js(`document.querySelectorAll('[data-profile-climb], [data-map-climb]').length`),0);
  assert.equal(await f.js(`document.querySelector('#section-status').textContent`),'');
  await f.click('[data-climb="rwgps-57873112/0"]');
  await f.click('#climb-rwgps-57873112-0-profile');
  assert.equal(await f.js(`document.activeElement.id`),'profile-rwgps-57873112','available partner retains a usable profile when selected data is missing');
  await f.click('[data-return-climb]');
  await f.click('#close-compare');
  assert.match(await f.js(`document.querySelector('#climbs').textContent`),/detail unavailable/);
  assert.equal(await f.js(`document.querySelectorAll('#single-profile svg, [data-climb]').length`),0);
});
