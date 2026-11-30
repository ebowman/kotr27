// Read-only interpretations of the selected revision's existing 250 m windows.
// No climb detector, elevation repair, ride model or clock.
import { chapterAt, positionAt } from './route-analysis.mjs';
import { routeTimeAtDistance } from './route-time.mjs';

/**
 * Whole-route pairs at the PRESENTED distance, independent of section selection.
 * Pass the existing simulation's routeTime result, never re-estimate on seek/RAF.
 * Finite distances clamp to the route ends; nonfinite input stays unavailable.
 * Time seeks use route-time's arrival-before-stop convention. The running clock
 * is separate: a stop can advance it without changing spatial arrival time.
 * `trial` is the owned simulation snapshot, not its spatial preview.
 * Relive supplies its existing recordedClock sample; no geometry/model fallback.
 */
export function routeProgress(analysis, distanceM, {mode = 'explore', estimate, trial, recorded} = {}) {
  const distance = {status:'unavailable',provenance:'processed-route',basis:analysis?.recipe ?? null,
    coveredKm:null,remainingKm:null,totalKm:null};
  const ascent = {status:'unavailable',provenance:'derived-positive-window-rise',basis:analysis?.recipe ?? null,
    completedM:null,remainingM:null,totalM:null};
  const time = {status:'unavailable',provenance:'steady-model',basis:'route-start-arrival',
    elapsedSeconds:null,remainingSeconds:null,totalSeconds:null,reason:'estimate-unavailable'};
  let clock = {status:'unavailable',kind:mode === 'experiment' ? 'trial' :
    mode === 'relive' ? 'recorded-source' : 'steady-route',elapsedSeconds:null,remainingSeconds:null};
  const result = () => ({schemaVersion:1,mode,identity:analysis?.identity ?? null,
    distanceM:distance.coveredKm === null ? null : atM, distance,ascent,time,clock});
  let atM = null;
  if (mode === 'relive') {
    distance.provenance = 'recorded-supported-edge-subtotal';distance.basis = null;
    ascent.provenance = 'not-derived-from-recording';ascent.basis = null;
    time.provenance = 'recorded-source';time.basis = 'recording-start';
    time.reason = 'recording-unavailable';
    if (recorded?.status === 'available' && Number.isFinite(recorded.elapsedSeconds) &&
        Number.isFinite(recorded.durationSeconds) && recorded.elapsedSeconds >= 0 &&
        recorded.elapsedSeconds <= recorded.durationSeconds) {
      Object.assign(time,{status:'available',elapsedSeconds:recorded.elapsedSeconds,
        remainingSeconds:recorded.durationSeconds-recorded.elapsedSeconds,
        totalSeconds:recorded.durationSeconds,reason:null});
      clock = {...clock,status:'available',elapsedSeconds:time.elapsedSeconds,
        remainingSeconds:time.remainingSeconds,interval:recorded.interval,
        distanceStatus:recorded.distanceStatus,
        // This is NOT whole-route covered/remaining distance, even outside gaps.
        distanceSubtotalM:recorded.distanceStatus === 'unavailable-in-gap' ? null : recorded.distanceM};
    }
    return {...result(),identity:null};
  }
  if (!['explore','experiment'].includes(mode)) {
    time.reason = 'invalid-mode';return result();
  }
  if (Number.isFinite(analysis?.distanceM) && analysis.distanceM > 0 && Number.isFinite(distanceM)) {
    atM = Math.max(0,Math.min(analysis.distanceM,distanceM));
    Object.assign(distance,{status:'available',coveredKm:atM/1000,
      remainingKm:(analysis.distanceM-atM)/1000,totalKm:analysis.distanceM/1000});
    if (analysis.status !== 'supported') {
      distance.provenance = 'measured-route-geometry';distance.basis = analysis.distanceSemantics;
    }
    const windows = analysis.windows;
    if (analysis.status === 'supported' && windows?.length &&
        windows.at(-1).endM === analysis.distanceM &&
        windows.every((w,i)=>w.startM === (i ? windows[i-1].endM : 0) &&
          Number.isFinite(w.endM) && w.endM > w.startM &&
          Number.isFinite(w.startElevationM) && Number.isFinite(w.endElevationM) &&
          Number.isFinite(w.gradePercent))) {
      let completedM = 0, totalM = 0;
      for (const w of windows) {
        const rise = Math.max(0,w.endElevationM-w.startElevationM);
        totalM += rise;
        completedM += rise*Math.max(0,Math.min(1,(atM-w.startM)/(w.endM-w.startM)));
      }
      completedM = Math.min(totalM,completedM);
      Object.assign(ascent,{status:windows.some(w=>Math.abs(w.gradePercent)>50) ? 'uncertain' : 'available',
        completedM,remainingM:totalM-completedM,totalM});
    }
  }
  if (mode === 'experiment') {
    time.provenance = 'live-choices';time.reason = 'whole-route-time-unknown';
  } else if (atM !== null && estimate?.identity && analysis?.identity &&
      Object.keys(analysis.identity).every(k=>estimate.identity[k] === analysis.identity[k]) &&
      estimate.distanceM === analysis.distanceM) {
    const arrival = routeTimeAtDistance(estimate,atM);
    if (arrival.status === 'available') {
      Object.assign(time,{status:'available',elapsedSeconds:arrival.elapsedSeconds,
        remainingSeconds:Math.max(0,estimate.total.elapsedSeconds-arrival.elapsedSeconds),
        totalSeconds:estimate.total.elapsedSeconds,reason:null,
        model:estimate.model,assumptions:estimate.assumptions});
    }
  }
  if (trial?.status === 'available' && trial.mode === mode &&
      analysis?.identity && Object.keys(analysis.identity).every(k=>trial.identity?.[k] === analysis.identity[k])) {
    clock = {...clock,status:'available',elapsedSeconds:trial.simulationSeconds,
      remainingSeconds:trial.remainingSeconds,originM:mode === 'explore' ? 0 : trial.trialOriginM,
      provenance:trial.provenance.telemetry};
  }
  return result();
}

function span(analysis, startM, endM) {
  const parts = analysis.windows.filter(w=>w.endM > startM && w.startM < endM);
  const grades = parts.map(w=>w.gradePercent);
  return {
    startM,endM,distanceM:endM-startM,
    ascentM:parts.reduce((sum,w)=>sum+Math.max(0,w.gradePercent/100)*
      (Math.min(endM,w.endM)-Math.max(startM,w.startM)),0),
    minGradePercent:parts.length ? Math.min(...grades) : null,
    maxGradePercent:parts.length ? Math.max(...grades) : null,
    // Same known domain boundary as the shared riding model. This flags input,
    // not a claim that the actual road has an extreme gradient.
    inputAnomaly:grades.some(g=>Math.abs(g)>50),
  };
}
export function sectionName(analysis, chapter) {
  if (!chapter) return 'Section unavailable';
  const kind = analysis.climbs.some(c=>c.chapterId === chapter.id) ? 'Climb' :
    ({ascent:'Rise',descent:'Descent',flat:'Level'})[chapter.kind];
  return `${kind} ${analysis.chapters.indexOf(chapter)+1}`;
}
export function rideInsights(analysis, distanceM, selectedChapterId) {
  if (analysis?.status !== 'supported' || !analysis.chapters?.length)
    return {status:'unavailable',identity:analysis?.identity};
  const current = chapterAt(analysis,distanceM).chapter;
  const index = analysis.chapters.indexOf(current);
  const selected = analysis.chapters.find(c=>c.id === selectedChapterId) || current;
  const mainClimb = analysis.climbs.reduce((best,c)=>!best || c.ascentM>best.ascentM ? c : best,null);
  return {
    status:'available',identity:analysis.identity,position:positionAt(analysis,distanceM),
    current,next:analysis.chapters[index+1] || null,selected,
    mainClimb:mainClimb ? analysis.chapters.find(c=>c.id === mainClimb.chapterId) : null,
    remaining:span(analysis,distanceM,current.endM),
    selectedRemaining:span(analysis,Math.max(selected.startM,Math.min(selected.endM,distanceM)),selected.endM),
    selectedSummary:span(analysis,selected.startM,selected.endM),
    ahead:span(analysis,distanceM,Math.min(analysis.distanceM,distanceM+1000)),
    finished:distanceM === analysis.distanceM,
  };
}
