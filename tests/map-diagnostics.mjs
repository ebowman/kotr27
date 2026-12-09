import test from 'node:test';
import assert from 'node:assert/strict';
import { createMapDiagnostics, diagnosticKey, diagnosticLimits, browserContext, publicProof } from '../js/map-diagnostics.mjs';
import { createTerrainPresentationState, transitionTerrainPresentation } from '../js/terrain-presentation-state.mjs';

const memory=()=>{
  const values=new Map([['private','untouched']]),writes=[];
  return {values,writes,getItem:key=>values.get(key)??null,setItem(key,value){writes.push(key);values.set(key,value);}};
};
const environment={build:'a'.repeat(24),graph:'b'.repeat(24),browser:'Safari',version:'26.1',width:375,height:812,dpr:3};
test('bounded monotonic allowlist excludes messages, URLs, credentials and rider/model fields',()=>{
  const storage=memory();let clock=100;
  const d=createMapDiagnostics({storage:()=>storage,now:()=>clock,environment});
  const hostile={reason:'https://user:password@private.invalid/file?access_token=SENTINEL#secret',
    route:'local-file-SENTINEL',errorType:'Bearer SENTINEL',source:'pk.SENTINEL',status:0,
    message:'SENTINEL',mass:83,ftp:260,power:195,speed:8,
    proof:{ok:true,current:false,road:true,view:'aerial',sequence:10,speed:8,power:195,mass:83,
      snapshot:{private:'SENTINEL'},url:'SENTINEL'}};
  for(let i=0;i<10000;i++){clock=i%2?i:0;d.record('source',hostile);}
  d.failure({...hostile,reason:'WebGL context lost.'});
  const report=d.report(),raw=storage.values.get(diagnosticKey);
  assert.equal(report.current.events.length,diagnosticLimits.events);
  assert.ok(Buffer.byteLength(raw)<=diagnosticLimits.bytes);
  assert.ok(report.current.events.every((e,i,a)=>!i || e.seq>a[i-1].seq && e.ms>=a[i-1].ms));
  assert.doesNotMatch(d.json(),/SENTINEL|password|access_token|mass|ftp|power|speed|snapshot|https:/);
  assert.equal(report.current.events.at(-1).status,null,'No observed HTTP status is unknown, not success');
  assert.deepEqual(publicProof(hostile.proof),{ok:true,current:false,road:true,sequence:10,view:'aerial'});
  assert.deepEqual(storage.writes,[diagnosticKey],'No per-event storage');
  assert.equal(storage.values.get('private'),'untouched');
});

test('export retains the latest accepted fallback through sampled reentries and timeline eviction',()=>{
  const storage=memory(),d=createMapDiagnostics({storage:()=>storage});
  for(let count=1;count<=128;count++)d.record('surface',{
    state:count%2?'outline':'terrain',count,route:'rwgps-57873019',view:'aerial',
    reason:'render-gate',renderSequence:count,sequence:count+3,bindingGeneration:2,
    gate:{framed:true,aligned:true,markerVisible:true,road:count%2===0,private:'SENTINEL'},
  });
  const fallback=session=>session.events.filter(e=>e.type==='surface' && e.state==='outline').at(-1);
  const current=JSON.parse(d.json()).current, event=fallback(current);
  assert.equal(current.events.at(-1).count,128);
  assert.ok(current.events.length<20,'Do not flood the timeline');
  assert.equal(event.count,127);
  assert.equal(event.reason,'render-gate');
  assert.deepEqual(event.gate,{framed:true,aligned:true,markerVisible:true,road:false});
  assert.deepEqual([event.route,event.view,event.sequence,event.renderSequence,event.bindingGeneration],
    ['rwgps-57873019','aerial',130,127,2]);
  for(let i=0;i<200;i++)d.record('layout');
  d.failure({reason:'WebGL context lost.'});
  const reload=createMapDiagnostics({storage:()=>storage});
  assert.deepEqual(fallback(reload.report().priorFailure),event);
  assert.doesNotMatch(reload.json(),/SENTINEL/);
});

test('last failure survives reload with distinct session/build and no write on read',()=>{
  const storage=memory();
  const first=createMapDiagnostics({storage:()=>storage,environment,session:'1'.repeat(32)});
  first.record('route',{route:'rwgps-57873019'});
  first.failure({owner:'adapter',reason:'WebGL context lost.',proof:{ok:true,road:true}});
  first.record('dispose');
  const second=createMapDiagnostics({storage:()=>storage,environment:{...environment,build:'c'.repeat(24)},session:'2'.repeat(32)});
  const report=second.report();
  assert.equal(report.priorFailure.context.build,environment.build);
  assert.equal(report.current.context.build,'c'.repeat(24));
  assert.notEqual(report.current.session,report.priorFailure.session);
  assert.equal(report.priorFailure.events.at(-1).type,'failure');
  assert.equal(report.priorFailure.events.at(-1).proof.road,true);
  assert.equal(report.lastFailure,null);assert.equal(storage.writes.length,1);
});

test('hostile persistence is bounded, validated and reprojected, never re-exported wholesale',()=>{
  const storage=memory(),first=createMapDiagnostics({storage:()=>storage,environment});
  first.failure({reason:'WebGL context lost.'});
  const good=JSON.parse(storage.values.get(diagnosticKey));
  const hostile=structuredClone(good);
  hostile.secret='SENTINEL';hostile.context.browser='SENTINEL';
  hostile.context.version='SENTINEL';hostile.context.build='SENTINEL';
  hostile.events.at(-1).message='SENTINEL';hostile.events.at(-1).reason='SENTINEL';
  hostile.events.at(-1).proof={speed:999,token:'SENTINEL'};
  storage.values.set(diagnosticKey,JSON.stringify(hostile));
  const sanitized=createMapDiagnostics({storage:()=>storage});
  assert.ok(sanitized.report().priorFailure);
  assert.doesNotMatch(sanitized.json(),/SENTINEL|speed|token/);
  for(const raw of ['', 'null','{',JSON.stringify({...good,schema:2}),
    JSON.stringify({...good,session:'private-file'}),JSON.stringify({...good,events:Array(97).fill(good.events[0])}),
    JSON.stringify({...good,events:[{...good.events.at(-1),seq:-1}]}),
    JSON.stringify({...good,events:[{...good.events.at(-1),ms:'secret'}]}),'x'.repeat(diagnosticLimits.bytes+1)]) {
    storage.values.set(diagnosticKey,raw);
    const d=createMapDiagnostics({storage:()=>storage});
    assert.equal(d.report().priorFailure,null);
    assert.equal(d.report().storage,'unavailable-or-invalid');
    assert.equal(storage.values.get(diagnosticKey),raw,'Never repair/delete foreign stored bytes');
  }
});

test('restore bounds sanitized bytes, rejecting expansion without rewriting or reporting success',()=>{
  const empty=Object.fromEntries(
    'owner reason route camera view state source errorType sdkVersion trigger evidence lifecycle previousLifecycle marker previousMarker detail previousDetail'
      .split(' ').map(k=>[k,'']));
  const numeric=Object.fromEntries(
    'sequence renderSequence bindingGeneration ownerAttempt attempt binding request draw verification exposureGeneration outageMs settledMs'
      .split(' ').map(k=>[k,1e12]));
  for(const count of [80,96])for(const contract of [{},{presentationContract:1,counters:{}}]) {
    const storage=memory();
    const raw=JSON.stringify({schema:1,session:'1'.repeat(32),started:0,context:{},...contract,
      events:Array.from({length:count},(_,i)=>({...empty,...numeric,proof:{view:'',mode:''},
        seq:i+1,ms:i,type:i===count-1?'failure':'marker'}))});
    assert.ok(Buffer.byteLength(raw)<diagnosticLimits.bytes,'Incoming bytes are within the bound');
    storage.values.set(diagnosticKey,raw);
    const restored=createMapDiagnostics({storage:()=>storage}),report=restored.report();
    if(count===96) {
      assert.equal(report.priorFailure,null,'Oversized projection must not become retained evidence');
      assert.equal(report.storage,'unavailable-or-invalid','Use the existing honest invalid-log outcome');
    } else {
      assert.ok(report.priorFailure,'Smaller projected logs remain readable');
      assert.equal(report.storage,'available');
      const projectedBytes=Buffer.byteLength(JSON.stringify(report.priorFailure));
      assert.ok(projectedBytes>Buffer.byteLength(raw),'Empty enums actually expand to unknown');
      assert.ok(projectedBytes<=diagnosticLimits.bytes);
      assert.equal(report.priorFailure.events.at(-1).type,'failure');
    }
    assert.equal(report.lastFailure,null);
    restored.record('camera',{view:'side'});
    assert.equal(restored.report().current.events.at(-1).type,'camera','Current memory logging remains usable');
    assert.equal(storage.values.get(diagnosticKey),raw,'Never trim or repair the stored input');
    assert.deepEqual(storage.writes,[]);
  }
});

test('absent/denied/quota storage does not stop memory logging or falsely report saved',()=>{
  for(const storage of [()=>undefined,()=>{throw Error('denied');},
    ()=>({getItem(){throw Error('denied');},setItem(){throw Error('denied');}}),
    ()=>({getItem:()=>null,setItem(){throw Error('quota');}})]) {
    const d=createMapDiagnostics({storage});
    d.failure({reason:'Renderer initialization timed out.'});
    d.record('camera',{view:'side'});
    assert.equal(d.report().storage,'save-failed');
    assert.equal(d.report().lastFailure.events.at(-1).reason,'Renderer initialization timed out.');
    assert.equal(d.report().current.events.at(-1).type,'camera');
    assert.doesNotThrow(()=>JSON.parse(d.json()));
  }
});

test('browser/version is parsed without storing the raw user agent',()=>{
  for(const [ua,browser,version] of [
    ['Mozilla/5.0 Version/26.1 Safari/605.1.15','Safari','26.1'],
    ['Chrome/142.0.0.0 Safari/537.36','Chrome','142.0.0.0'],
    ['FxiOS/145.0 Mobile/secret','Firefox','145.0'],['Chrome/142.0 Edg/142.0','Edge','142.0'],
    ['custom-private-SENTINEL','unknown','unknown'],
  ])assert.deepEqual(browserContext(ua),{browser,version});
});

// Real policy decisions, projected through the same public event contract.
// Built-browser cases below the unit layer exercise the actual adapter emitter.
function trace(d) {
  let state=createTerrainPresentationState();
  const identity={routeId:'private-SENTINEL',revisionId:'SENTINEL',geometrySha256:'SENTINEL'};
  const send=(type,extra={})=>{
    const previous=state,event={type,attempt:state.attempt,binding:state.binding,
      identity:state.identity??identity,request:state.request,draw:state.draw,
      verification:state.verification,exposureGeneration:state.exposureGeneration,...extra};
    const result=transitionTerrainPresentation(state,event);state=result.state;
    const data={...state,previousLifecycle:previous.lifecycle,previousMarker:previous.marker,
      previousDetail:previous.detail,trigger:type,accepted:result.accepted,evidence:'unknown',
      eventAttempt:event.attempt,eventBinding:event.binding,eventRequest:event.request,
      eventDraw:event.draw,eventVerification:event.verification,eventExposureGeneration:event.exposureGeneration};
    const kind=previous.lifecycle!==state.lifecycle?'lifecycle':
      previous.marker!==state.marker?'marker':previous.detail!==state.detail?'quality':'policy';
    d.record(kind,data);
    if(previous.lifecycle!=='failed' && state.lifecycle==='failed')
      d.failure({...data,reason:'Terrain did not recover · current 2D route remains available.',fatal:true});
    for(const a of result.actions)if(a.type==='select-surface')
      d.record('surface',{...data,state:a.surface==='terrain'?'terrain':'outline',reason:'lifecycle'});
    return result;
  };
  return {send,get state(){return state;}};
}

test('alternating pending/verified checks and quality warnings export zero additional surface changes',()=>{
  const storage=memory(),d=createMapDiagnostics({storage:()=>storage,now:()=>0}),t=trace(d);
  t.send('enable');t.send('renderer-ready');
  const start=d.report().current.counters;
  for(let i=1;i<=10000;i++) {
    t.send('draw',{draw:i});
    t.send('verify',{verification:i,verified:true});
    t.send('quality',{detail:i%2?'warning':'verified'});
  }
  const report=d.report();
  assert.equal(report.current.counters.surfaceChanges-start.surfaceChanges,0);
  assert.equal(report.current.counters.lifecycleChanges-start.lifecycleChanges,0);
  assert.equal(report.current.counters.markerChanges-start.markerChanges,19999);
  assert.equal(report.current.counters.verificationChecks,10000);
  assert.equal(report.current.counters.verifiedChecks,10000);
  assert.equal(report.current.counters.presentationReceipts,0,'Checks are not composed frames');
  assert.equal(report.current.counters.qualityChanges,10000);
  assert.ok(report.current.events.length<=diagnosticLimits.events);
  assert.ok(Buffer.byteLength(JSON.stringify(report.current))<=diagnosticLimits.bytes);
  assert.equal(storage.writes.length,0,'No per-frame persistence');
  assert.doesNotMatch(d.json(),/SENTINEL|geometrySha256|candidate/);
});

test('actual terminal tick survives saturation, late success stays failed, retry and binding are distinct',()=>{
  let clock=0;
  const storage=memory(),d=createMapDiagnostics({storage:()=>storage,now:()=>clock,session:'1'.repeat(32)}),t=trace(d);
  t.send('enable');t.send('renderer-ready');t.send('draw',{draw:1});
  t.send('verify',{verification:1,verified:true});
  clock=12000;t.send('tick',{clockGeneration:t.state.clockGeneration,now:clock});
  const terminal=d.report().current.events.find(e=>e.type==='failure');
  assert.equal(terminal.trigger,'tick');assert.equal(terminal.outageMs,12000);
  assert.equal(terminal.lifecycle,'failed');assert.equal(terminal.draw,1);
  assert.equal(terminal.evidence,'unknown');assert.ok(!terminal.proof);
  for(let i=0;i<1000;i++)t.send('verify',{verification:i+2,verified:true});
  assert.equal(t.state.lifecycle,'failed');
  assert.equal(d.report().current.counters.surfaceChanges,2);
  assert.equal(d.report().current.counters.rejectedEvents,1000);
  t.send('retry');t.send('renderer-ready');
  const attempt=t.state.attempt;
  t.send('bind',{binding:t.state.binding+1,request:12,
    identity:{routeId:'private-route-B-SENTINEL',revisionId:'new-SENTINEL',geometrySha256:'new-SENTINEL'}});
  assert.equal(t.state.attempt,attempt);
  assert.equal(attempt,2);
  for(let i=0;i<10000;i++){clock++;d.record('layout',{width:1000+i});}
  const current=d.report().current;
  assert.deepEqual(current.events.find(e=>e.type==='failure'),terminal);
  assert.ok(current.events.some(e=>e.trigger==='bind' && e.binding===3 && e.request===12));
  assert.ok(current.events.length<=96);
  assert.equal(d.report().lastFailure.events.at(-1).attempt,1);
  assert.equal(d.report().lastFailure.events.at(-1).lifecycle,'failed');
  assert.equal(current.counters.surfaceChanges,3);
  const reload=createMapDiagnostics({storage:()=>storage,session:'2'.repeat(32)}).report();
  assert.deepEqual(reload.priorFailure.events.at(-1),terminal);
  assert.equal(reload.lastFailure,null);assert.equal(reload.current.counters.surfaceChanges,0);
  assert.notEqual(reload.current.session,reload.priorFailure.session);
  assert.doesNotMatch(d.json(),/SENTINEL/);
});

test('new contract hostile fields remain finite, historical proof is never exported current, legacy stays readable',()=>{
  const storage=memory(),d=createMapDiagnostics({storage:()=>storage});
  const hostile={trigger:'https://SENTINEL',attempt:Infinity,binding:-1,ownerAttempt:'SENTINEL',
    request:1,draw:7,verification:9,exposureGeneration:2,eventDraw:6,outageMs:'SENTINEL',settledMs:42,
    lifecycle:'active',marker:'pending',detail:'warning',accepted:true,
    proof:{current:true,road:true,pixels:Array(1000).fill('SENTINEL'),coordinates:'SENTINEL'},
    evidence:'retained-proof'};
  for(let i=0;i<1000;i++)d.record('status',hostile);
  d.failure({...hostile,fatal:true,reason:'WebGL context lost.'});
  const current=d.report().current,last=current.events.at(-1);
  assert.equal(last.proof.current,false);assert.equal(last.proof.road,true);
  for(const key of ['attempt','binding','ownerAttempt','outageMs'])assert.equal(last[key],null);
  assert.equal(last.trigger,'unknown');assert.equal(last.eventDraw,6);
  assert.ok(Buffer.byteLength(JSON.stringify(current))<=diagnosticLimits.bytes);
  assert.doesNotMatch(d.json(),/SENTINEL|coordinates|pixels/);
  const raw=JSON.parse(storage.values.get(diagnosticKey));
  raw.counters={markerChanges:'SENTINEL',surfaceChanges:1e15,secret:'SENTINEL'};
  storage.values.set(diagnosticKey,JSON.stringify(raw));
  const reloaded=createMapDiagnostics({storage:()=>storage}).report().priorFailure;
  assert.equal(reloaded.counters.markerChanges,null);assert.equal(reloaded.counters.surfaceChanges,null);
  delete raw.presentationContract;delete raw.counters;
  raw.events=[{seq:1,ms:0,type:'failure',reason:'WebGL context lost.',proof:{current:true,road:true}}];
  storage.values.set(diagnosticKey,JSON.stringify(raw));
  const legacy=createMapDiagnostics({storage:()=>storage}).report().priorFailure;
  assert.ok(legacy);assert.ok(!('counters' in legacy),'Never invent legacy counters');
});
