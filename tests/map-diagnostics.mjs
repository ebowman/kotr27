import test from 'node:test';
import assert from 'node:assert/strict';
import { createMapDiagnostics, diagnosticKey, diagnosticLimits, browserContext, publicProof } from '../js/map-diagnostics.mjs';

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
