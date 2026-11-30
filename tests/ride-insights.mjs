import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {readRoutePack} from '../tools/route-pack.mjs';
import {loadRouteAnalysis} from '../js/route-analysis-loader.mjs';
import {analyzeRoute,positionAt} from '../js/route-analysis.mjs';
import {rideInsights,sectionName,routeProgress} from '../js/ride-insights.mjs';
import {estimateRouteTime,routeTimeAtDistance} from '../js/route-time.mjs';
import {createRecordedReplay} from '../js/recorded-replay.mjs';
import {routeSection,routeBounds,flyoverLimits} from '../js/route-flyover.mjs';
import {createRideSimulation} from '../js/ride-simulation.mjs';

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} vs ${b}`);
const slope=rise=>analyzeRoute({routeId:'fixture',revisionId:'v1',geometrySha256:'a'.repeat(64),
  points:Array.from({length:21},(_,i)=>({lat:0,lon:i*100/6371000*180/Math.PI,elevationM:1000+rise*i/20}))});
test('climb, descent, flat, partial windows, final endpoint and missing analysis are honest',()=>{
  for (const rise of [200,-200,0]) {
    const a=slope(rise), before=JSON.stringify(a),r=rideInsights(a,125);
    near(r.remaining.distanceM,a.distanceM-125);
    near(r.remaining.ascentM,Math.max(0,rise)*(a.distanceM-125)/a.distanceM);
    near(r.ahead.distanceM,1000);near(r.ahead.minGradePercent,rise/20);
    assert.match(sectionName(a,r.current),rise>0?/Climb/:rise<0?/Descent/:/Level/);
    assert.equal(r.next,null);
    const end=rideInsights(a,a.distanceM);
    assert.equal(end.current.id,a.chapters.at(-1).id);
    assert.equal(end.finished,true);assert.equal(end.remaining.ascentM,0);
    assert.equal(end.ahead.minGradePercent,null);assert.equal(end.ahead.distanceM,0);
    near(rideInsights(a,a.distanceM-100).ahead.distanceM,100);
    assert.equal(JSON.stringify(a),before);
    assert.throws(()=>rideInsights(a,-1),RangeError);
  }
  assert.equal(rideInsights(null,0).status,'unavailable');
  const missing=analyzeRoute({routeId:'missing',revisionId:'v1',geometrySha256:'b'.repeat(64),
    points:[{lat:0,lon:0},{lat:0,lon:.001}]});
  assert.equal(rideInsights(missing,0).status,'unavailable');
});
test('actual seven revisions: main Grappa climb, next section, completed selection, Asolo and unmodified anomaly',async()=>{
  const {pack}=await readRoutePack('.');
  const identities=new Set();
  for (const r of pack.routes) {
    const a=await loadRouteAnalysis({pack,...r,readAsset:path=>readFile(path)});
    identities.add(a.identity.geometrySha256);
    const beginning=rideInsights(a,0);
    assert.deepEqual(beginning.identity,a.identity);
    for (const chapter of a.chapters) {
      const state=rideInsights(a,chapter.startM,chapter.id);
      assert.equal(state.current,chapter);
      near(state.remaining.ascentM,chapter.ascentM);
      const coords=routeSection(a,chapter.id),start=positionAt(a,chapter.startM),end=positionAt(a,chapter.endM);
      assert.deepEqual(coords[0],[start.lon,start.lat]);
      assert.deepEqual(coords.at(-1),[end.lon,end.lat]);
      assert.ok(coords.length<=flyoverLimits.vertices);
      const bounds=routeBounds(a,chapter.id);
      assert.ok(coords.every(([x,y])=>x>=bounds[0][0] && x<=bounds[1][0] && y>=bounds[0][1] && y<=bounds[1][1]));
      assert.equal(rideInsights(a,chapter.endM,chapter.id).selectedRemaining.distanceM,0);
      assert.equal(rideInsights(a,chapter.endM,chapter.id).selectedRemaining.ascentM,0);
    }
    if (r.routeId==='rwgps-57873019') {
      const c=beginning.mainClimb;
      assert.equal(c.id,'chapter-22');assert.equal(c.startM,10750);assert.equal(c.endM,20500);
      near(c.ascentM,852.8323756912412);
      const entry=rideInsights(a,c.startM,c.id);
      near(entry.ahead.minGradePercent,6.963605463160297);
      near(entry.ahead.maxGradePercent,9.396862371157317);
      assert.equal(entry.next.id,'chapter-23');
      const end=rideInsights(a,c.endM,c.id);
      assert.equal(end.current.id,'chapter-23');assert.equal(end.selected.id,'chapter-22');
      assert.equal(end.selectedRemaining.distanceM,0);
    }
    if (r.routeId==='rwgps-57874050') {
      assert.equal(createRideSimulation({analysis:a}).status,'unavailable');
      assert.equal(rideInsights(a,25500).ahead.inputAnomaly,true);
      assert.ok(a.windows[102].gradePercent>68,'Never repair published geometry');
    }
    if (r.routeId==='rwgps-57873112') assert.notEqual(beginning.mainClimb?.startM,10750);
  }
  assert.equal(identities.size,7);
});

test('whole-route pairs clip positive windows, reconcile totals, clamp endpoints and ignore climb selection',()=>{
  const a=analyzeRoute({routeId:'mixed',revisionId:'v1',geometrySha256:'c'.repeat(64),
    points:Array.from({length:41},(_,i)=>({lat:0,lon:i*100/6371000*180/Math.PI,
      elevationM:i<10 ? 1000+i*10 : i<20 ? 1100-(i-10)*5 : i<30 ? 1050 : 1050+(i-30)*5}))});
  const estimate=estimateRouteTime(a,{stops:[{chapterId:a.chapters[1].id,seconds:120}]}),
    before=JSON.stringify({a,estimate});
  let prior=Infinity;
  for(const d of [a.distanceM+100,a.distanceM,3500,2000,1250,125,0,-100]) {
    const r=routeProgress(a,d,{estimate}),at=Math.max(0,Math.min(a.distanceM,d));
    near(r.distance.coveredKm+r.distance.remainingKm,a.processedTotals.distanceM/1000);
    near(r.ascent.completedM+r.ascent.remainingM,a.processedTotals.ascentM);
    near(r.time.elapsedSeconds+r.time.remainingSeconds,estimate.total.elapsedSeconds);
    near(r.time.elapsedSeconds,routeTimeAtDistance(estimate,at).elapsedSeconds);
    assert.ok(r.ascent.completedM<=prior);prior=r.ascent.completedM;
    assert.equal(r.ascent.status,'available');
    assert.equal(r.ascent.provenance,'derived-positive-window-rise');
    assert.equal(r.ascent.basis,a.processedTotals.basis);
    assert.equal(r.distance.basis,r.ascent.basis);
    assert.equal(r.time.provenance,'steady-model');
    assert.deepEqual(r.identity,a.identity);
    assert.ok(r.distance.remainingKm>=0 && r.ascent.remainingM>=0 && r.time.remainingSeconds>=0);
  }
  near(routeProgress(a,125,{estimate}).ascent.completedM,12.5);
  near(routeProgress(a,1250,{estimate}).ascent.completedM,100);
  near(routeProgress(a,2500,{estimate}).ascent.completedM,100);
  const end=routeProgress(a,a.distanceM,{estimate});
  assert.deepEqual([end.distance.remainingKm,end.ascent.remainingM,end.time.remainingSeconds],[0,0,0]);
  const chapter=a.chapters[1],boundary=routeProgress(a,chapter.startM,{estimate});
  near(boundary.time.elapsedSeconds,estimate.chapters[1].arrivalSeconds);
  const start=routeProgress(a,0,{estimate});
  assert.deepEqual([start.distance.coveredKm,start.ascent.completedM,start.time.elapsedSeconds],[0,0,0]);
  // Context selection may be ahead/behind; never changes the whole-route basis.
  const beforeSelection=routeProgress(a,125,{estimate});
  rideInsights(a,125,a.chapters.at(-1).id);
  assert.deepEqual(routeProgress(a,125,{estimate}),beforeSelection);
  assert.equal(JSON.stringify({a,estimate}),before);
});

test('missing elevation, invalid distances/riders, mismatched identity and domain anomalies never zero-fill',()=>{
  const a=slope(200);
  for(const d of [NaN,Infinity,undefined]) {
    const r=routeProgress(a,d,{estimate:estimateRouteTime(a)});
    assert.equal(r.distance.coveredKm,null);assert.equal(r.ascent.completedM,null);
    assert.equal(r.time.elapsedSeconds,null);
  }
  const missing=analyzeRoute({routeId:'missing',revisionId:'v1',geometrySha256:'b'.repeat(64),
    points:[{lat:0,lon:0},{lat:0,lon:.001}]});
  const r=routeProgress(missing,50,{estimate:estimateRouteTime(missing)});
  assert.equal(r.distance.status,'available');near(r.distance.coveredKm,.05);
  assert.equal(r.ascent.status,'unavailable');assert.equal(r.ascent.remainingM,null);
  assert.equal(r.time.status,'unavailable');assert.equal(r.time.remainingSeconds,null);
  assert.equal(routeProgress(null,0).distance.totalKm,null);
  for(const estimate of [estimateRouteTime(a,{riderKg:-5}),estimateRouteTime(a,{ftpW:NaN}),
    {...estimateRouteTime(a),identity:{...a.identity,revisionId:'other'}}]) {
    const p=routeProgress(a,125,{estimate});
    assert.equal(p.distance.status,'available');assert.equal(p.ascent.status,'available');
    assert.equal(p.time.status,'unavailable');assert.equal(p.time.elapsedSeconds,null);
  }
  for(const rise of [1200,-1200]) {
    const bad=slope(rise),p=routeProgress(bad,1000,{estimate:estimateRouteTime(bad)});
    assert.equal(p.ascent.status,'uncertain');
    assert.equal(p.time.status,'unavailable');
    near(p.ascent.completedM+p.ascent.remainingM,bad.processedTotals.ascentM);
  }
  for(const rise of [0,-100]) {
    const flat=routeProgress(slope(rise),125);
    assert.deepEqual([flat.ascent.completedM,flat.ascent.remainingM],[0,0]);
    assert.equal(flat.ascent.status,'available');
  }
});

test('trial time is never whole-route time; recorded source seconds/gaps never become modeled progress',()=>{
  const a=slope(200),sim=createRideSimulation({analysis:a,mode:'experiment',originM:1000});
  sim.play();sim.advance(10);
  const p=routeProgress(a,sim.snapshot().distanceM,{mode:'experiment',estimate:sim.routeTime,trial:sim.snapshot()});
  assert.equal(p.time.elapsedSeconds,null);assert.equal(p.time.remainingSeconds,null);
  assert.equal(p.time.reason,'whole-route-time-unknown');
  assert.equal(p.clock.kind,'trial');assert.equal(p.clock.elapsedSeconds,10);
  assert.equal(p.clock.remainingSeconds,null);assert.equal(p.clock.originM,1000);
  sim.seek(125);
  const seek=routeProgress(a,125,{mode:'experiment',trial:sim.snapshot()});
  assert.equal(seek.clock.elapsedSeconds,0);assert.ok(seek.ascent.completedM>0);
  const replay=createRecordedReplay({analysis:a,decoded:{kind:'recording',format:'gpx',
    points:[{lat:0,lon:0,elevationM:100},{lat:0,lon:.001,elevationM:110},
      {lat:0,lon:.002,elevationM:120}],
    samples:[0,10,400].map((seconds,i)=>({pointIndex:i,timeMs:1700000000000+seconds*1000}))}});
  assert.equal(replay.status,'available',replay.reason);
  for(const seconds of [0,5,10,100,400]) {
    const recorded=replay.atSecond(seconds);
    const r=routeProgress(a,1000,{mode:'relive',estimate:sim.routeTime,recorded});
    assert.equal(r.identity,null);assert.equal(r.time.provenance,'recorded-source');
    near(r.time.elapsedSeconds+r.time.remainingSeconds,400);
    assert.equal(r.clock.kind,'recorded-source');
    assert.equal(r.distance.coveredKm,null);assert.equal(r.ascent.completedM,null);
    if(seconds===100) {
      assert.equal(r.clock.interval,'gap');assert.equal(r.clock.distanceSubtotalM,null);
    }
  }
  assert.equal(routeProgress(a,0,{mode:'relive',estimate:sim.routeTime}).time.elapsedSeconds,null);
});

test('all seven public revisions retain source identities and coherent route pairs with honest time/quality states',async()=>{
  const {pack}=await readRoutePack('.');
  assert.equal(pack.routes.length,7);
  for(const route of pack.routes) {
    const a=await loadRouteAnalysis({pack,...route,readAsset:path=>readFile(path)});
    const estimate=estimateRouteTime(a),before=JSON.stringify({a,estimate});
    const anomaly=route.routeId==='rwgps-57874050';
    for(const fraction of [0,.0005,.2,.8,.3,1]) {
      const r=routeProgress(a,a.distanceM*fraction,{estimate});
      assert.deepEqual(r.identity,a.identity);
      near(r.distance.coveredKm+r.distance.remainingKm,a.processedTotals.distanceM/1000);
      near(r.ascent.completedM+r.ascent.remainingM,a.processedTotals.ascentM);
      assert.equal(r.ascent.status,anomaly?'uncertain':'available');
      assert.equal(r.time.status,anomaly?'unavailable':'available');
      if(!anomaly) near(r.time.elapsedSeconds+r.time.remainingSeconds,estimate.total.elapsedSeconds);
      else assert.equal(r.time.elapsedSeconds,null);
    }
    assert.equal(JSON.stringify({a,estimate}),before);
  }
});
