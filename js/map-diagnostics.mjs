// Local evidence only. No raw messages, URLs, model snapshots or network hooks.
export const diagnosticKey = 'kotr27:map-failure:v1';
export const diagnosticLimits = Object.freeze({events:96,bytes:65536});
const reasons = [
  'Map library unavailable.', 'WebGL or provider configuration unavailable.',
  'Route ink did not recover · current 2D route remains available.',
  'A current visible route fallback could not be established.',
  'Terrain resize allocation failed.', 'Online terrain did not become ready within 12 seconds.',
  'This view reached its bounded tile budget. Use 2D/profile, or explicitly enable again.',
  'Online terrain authentication failed.', 'Online terrain renderer failed.', 'WebGL context lost.',
  'Rendered terrain could not be verified.', 'Terrain setup unavailable.', 'WebGL or terrain setup unavailable.',
  'Terrain route detachment unavailable.', 'Verified route binding unavailable.', 'Terrain route binding unavailable.',
  'A safe terrain camera position could not be established.', 'Selected route position or camera unavailable.',
  'Renderer initialization timed out.', 'Renderer initialization failed.', 'Renderer lifetime ended.',
  'Selected route binding did not become ready.',
  'Fallback owner no longer current.', 'Fallback geometry mismatch.',
  'Fallback position mismatch.', 'Fallback marker mismatch.', 'Fallback viewport unavailable.',
  'Tile/source request error; renderer may recover.',
  'initial-paint','render-gate','manual-view','owner-relocation','owner-reset',
  'owner-no-draw','owner-size-changed','owner-marker-off-ink',
  'lifecycle','Terrain did not recover · current 2D route remains available.',
  'Selected marker geometry identity does not match the route binding.', 'Selected route camera unavailable.',
];
const events = ['start','route','camera','layout','visibility','initializing','sdk-loading','sdk-ready',
  'renderer-created','style-ready','source','tile-error','status','surface','fallback-rejected','route-detach','failure','dispose',
  'lifecycle','marker','quality','policy','intent'];
const triggers = ['enable','enter','retry','disable','exit','tick','visibility','bind','request',
  'renderer-ready','renderer-failed','work','inspection','quality','draw','verify','presented'];
const lifecycles = ['disabled','initializing','active','failed','disposed'];
const markers = ['pending','verified','unavailable'];
const counterKeys = ['lifecycleChanges','surfaceChanges','markerChanges','qualityChanges',
  'draws','verificationChecks','verifiedChecks','presentationReceipts','requestInvalidations','rejectedEvents'];
const counters = input => Object.fromEntries(counterKeys.map(k=>[k,number(input?.[k])]));
const presentationNotes = 'Counters are session policy/callback observations, not CSS changes or compositor frames. '+
  'surfaceChanges counts accepted lifecycle handoffs (legacy logs may include frame handoffs). '+
  'attempt is mount-local; ownerAttempt distinguishes owner mounts/retries. Binding changes identify route revisions without exporting identity. '+
  'request/requestInvalidations include owner updates and internal rechecks; sequence counts adapter paints, not a second owner clock. '+
  'outageMs/settledMs are active policy time; null outageMs means no active outage when a policy state is present. '+
  'Missing evidence/legacy counters are unknown. retained-proof is historical, never current. '+
  'lastFailure is current-session failure history, priorFailure is retained from another session; neither describes the live view.';
const routes = ['rwgps-57874121','rwgps-57873183','rwgps-57874024','rwgps-57873112',
  'rwgps-57873019','rwgps-57874050','rwgps-57874076'];
const pick = (v, values) => values.includes(v) ? v : 'unknown';
const number = (v,max=1e12) => typeof v==='number' && Number.isFinite(v) && v>=0 && v<=max ? v : null;
const hash = v => typeof v==='string' && /^[a-f0-9]{24}$/.test(v) ? v : 'development';
const version = v => typeof v==='string' && /^\d{1,3}(?:\.\d{1,6}){0,3}$/.test(v) ? v : 'unknown';
const boolKeys = ['ok','current','framed','aligned','elevation','clear','markerVisible','road','imagery','depth',
  'transition','visibilityRecovering'];
export function publicProof(input) {
  const p=input && typeof input==='object' ? input : {}, out={};
  for(const key of boolKeys) if(typeof p[key]==='boolean')out[key]=p[key];
  for(const key of ['sequence','renderSequence','proofSequence','bindingGeneration'])
    if(number(p[key])!==null)out[key]=p[key];
  out.view=pick(p.view,['chase','aerial','side','cinematic','overview','section','follow']);
  if(Object.hasOwn(p,'mode'))out.mode=pick(p.mode,['follow','manual']);
  return out;
}
function fields(input={}) {
  const out = {
    owner:pick(input.owner,['owner','adapter']),
    reason:pick(input.reason,reasons),
    route:pick(input.route,routes),
    camera:pick(input.camera,['follow','overview','section','manual']),
    view:pick(input.view,['chase','aerial','side','cinematic']),
    zoom:number(input.zoom,30),
    state:pick(input.state,['ready','available','verifying','unavailable','visible','hidden','terrain','outline']),
    source:pick(input.source,['satellite','sat-cover','rider-dem','route','selected-section']),
    loaded:typeof input.loaded==='boolean'?input.loaded:null,
    fatal:typeof input.fatal==='boolean'?input.fatal:null,
    status:Number.isInteger(input.status) && input.status>=100 && input.status<=599?input.status:null,
    errorType:pick(input.errorType,['Error','TypeError','RangeError','SecurityError','QuotaExceededError','AbortError']),
    errorCode:number(input.errorCode,65535),
    sdkVersion:version(input.sdkVersion),
    count:number(input.count),requests:number(input.requests),uniqueRequests:number(input.uniqueRequests),
    width:number(input.width,100000),height:number(input.height,100000),dpr:number(input.dpr,100),
    proof:publicProof(input.proof),
    sequence:number(input.sequence),renderSequence:number(input.renderSequence),bindingGeneration:number(input.bindingGeneration),
    trigger:pick(input.trigger,triggers),
    evidence:pick(input.evidence,['current-draw','retained-draw','retained-proof','unknown']),
    lifecycle:pick(input.lifecycle,lifecycles),previousLifecycle:pick(input.previousLifecycle,lifecycles),
    marker:pick(input.marker,markers),previousMarker:pick(input.previousMarker,markers),
    detail:pick(input.detail,['unknown','verified','warning']),
    previousDetail:pick(input.previousDetail,['unknown','verified','warning']),
    accepted:typeof input.accepted==='boolean'?input.accepted:null,
    hidden:typeof input.hidden==='boolean'?input.hidden:null,
    inspecting:typeof input.inspecting==='boolean'?input.inspecting:null,
    working:typeof input.working==='boolean'?input.working:null,
    ownerAttempt:number(input.ownerAttempt),attempt:number(input.attempt),binding:number(input.binding),
    request:number(input.request),draw:number(input.draw),verification:number(input.verification),
    exposureGeneration:number(input.exposureGeneration),outageMs:number(input.outageMs),
    settledMs:number(input.settledMs),
    eventAttempt:number(input.eventAttempt),eventBinding:number(input.eventBinding),
    eventRequest:number(input.eventRequest),eventDraw:number(input.eventDraw),
    eventVerification:number(input.eventVerification),eventExposureGeneration:number(input.eventExposureGeneration),
    gate:Object.fromEntries(['framed','aligned','markerVisible','road']
      .filter(k=>typeof input.gate?.[k]==='boolean').map(k=>[k,input.gate[k]])),
  };
  // Old proof is useful history, never proof of this event's current position.
  if(input.evidence==='retained-proof' && input.proof)out.proof.current=false;
  // Absent evidence stays absent; no wholesale object copying, including on restore.
  return Object.fromEntries(Object.entries(out).filter(([key])=>Object.hasOwn(input,key)));
}
function context(input={}) {
  return {build:hash(input.build),graph:hash(input.graph),
    browser:pick(input.browser,['Safari','Chrome','Firefox','Edge']),version:version(input.version),
    width:number(input.width,100000),height:number(input.height,100000),dpr:number(input.dpr,100)};
}
export function browserContext(ua='') {
  for(const [browser,pattern] of [['Edge',/(?:Edg|EdgiOS)\/([\d.]+)/],['Firefox',/(?:Firefox|FxiOS)\/([\d.]+)/],
    ['Chrome',/(?:Chrome|CriOS)\/([\d.]+)/],['Safari',/Version\/([\d.]+).*Safari\//]]) {
    const match=ua.match(pattern);
    if(match)return {browser,version:version(match[1])};
  }
  return {browser:'unknown',version:'unknown'};
}
function restore(raw) {
  if(typeof raw!=='string' || raw.length>diagnosticLimits.bytes ||
    new TextEncoder().encode(raw).byteLength>diagnosticLimits.bytes)throw Error('invalid');
  const value=JSON.parse(raw);
  if(value?.schema!==1 || !Array.isArray(value.events) || !value.events.length ||
    value.events.length>diagnosticLimits.events || !value.context ||
    !/^[a-f0-9]{32}$/.test(value.session) || number(value.started,1e15)===null ||
    value.events.at(-1)?.type!=='failure')throw Error('invalid');
  let seq=0,ms=0;
  const timeline=value.events.map(e=>{
    if(!e || !events.includes(e.type) || !Number.isInteger(e.seq) || e.seq<=seq ||
      number(e.ms)===null || e.ms<ms)throw Error('invalid');
    seq=e.seq;ms=e.ms;
    return {seq,ms,type:e.type,...fields(e)};
  });
  // Re-project even well-formed persisted data: local storage is untrusted.
  const projected={schema:1,session:value.session,started:value.started,context:context(value.context),events:timeline,
    ...(value.presentationContract===1 && {presentationContract:1,counters:counters(value.counters)})};
  // Sanitization can expand short invalid values into explicit unknowns. The
  // retained representation must obey the byte bound too; never silently load
  // an oversized projection or rewrite untrusted storage to make it fit.
  if(new TextEncoder().encode(JSON.stringify(projected)).byteLength>diagnosticLimits.bytes)throw Error('invalid');
  return projected;
}
export function createMapDiagnostics({storage=()=>globalThis.localStorage,now=()=>performance.now(),
  started=Date.now(),session=Array.from({length:32},()=>Math.floor(Math.random()*16).toString(16)).join(''),environment={},
  onStorage=()=>{}}={}) {
  const start=now(), timeline=[];
  let seq=0,lastMs=0,prior=null,lastFailure=null,latestFallback,terminal,storageState='available';
  const totals=Object.fromEntries(counterKeys.map(k=>[k,0])),samples=new Map(),latest=new Map();
  try {
    const target=storage();
    if(!target)throw Error('unavailable');
    const raw=target.getItem(diagnosticKey);
    if(raw!==null && raw!==undefined)prior=restore(raw);
  }
  catch {storageState='unavailable-or-invalid';}
  const env=context(environment);
  const current=()=>{
    const events=timeline.slice();
    // Pin the actual terminal cause, not just a sampled prior successful proof.
    const pins=[latestFallback,terminal,...latest.values()].filter(Boolean);
    for(const e of pins)if(!events.includes(e))events.push(e);
    events.sort((a,b)=>a.seq-b.seq);
    const value={schema:1,session,started,context:env,presentationContract:1,counters:{...totals},events};
    const evict=()=>{
      let i=events.findIndex((e,i)=>i>=12 && !pins.includes(e) && i<events.length-1);
      if(i<0)i=events.findIndex((e,i)=>!pins.includes(e) && i<events.length-1);
      if(i<0)return false;
      events.splice(i,1);return true;
    };
    while(events.length>diagnosticLimits.events)if(!evict())break;
    while(new TextEncoder().encode(JSON.stringify(value)).byteLength>diagnosticLimits.bytes)
      if(!evict())break;
    return value;
  };
  function record(type,data={}) {
    if(!events.includes(type))return;
    const event={seq:++seq,ms:lastMs=Math.max(lastMs,Math.round(now()-start)),type,...fields(data)};
    const increment=k=>{totals[k]=Math.min(1e12,totals[k]+1);};
    if(type==='surface')increment('surfaceChanges');
    if(['lifecycle','marker','quality','policy'].includes(type)) {
      if(event.accepted===false)increment('rejectedEvents');
      if(event.accepted===true) {
        if(event.lifecycle!==event.previousLifecycle)increment('lifecycleChanges');
        if(event.marker!==event.previousMarker)increment('markerChanges');
        if(event.detail!==event.previousDetail)increment('qualityChanges');
        const key={draw:'draws',verify:'verificationChecks',presented:'presentationReceipts',request:'requestInvalidations'}[event.trigger];
        if(key)increment(key);
        if(event.trigger==='verify' && event.marker==='verified')increment('verifiedChecks');
      }
      latest.set(type,event);
      if(event.trigger==='verify')latest.set('verification',event);
      // Counts are exact callback/policy observations, NOT compositor frames or
      // CSS visibility changes. Only finite sampled events enter the ring.
      const sample=samples.get(type)??{count:0,ms:-Infinity};
      sample.count++;
      const keep=type==='lifecycle' || sample.count<=4 ||
        Number.isInteger(Math.log2(sample.count)) || event.ms-sample.ms>=500;
      samples.set(type,sample);
      if(!keep)return;
      sample.ms=event.ms;
    }
    if(type==='failure' && event.fatal===true)terminal=event;
    if(type==='surface') {
      if(event.state==='outline')latestFallback=event;
      if(event.count>4 && !Number.isInteger(Math.log2(event.count)))return;
    }
    timeline.push(event);
    // Keep the initialization prefix as well as the most recent transitions.
    if(timeline.length>diagnosticLimits.events)timeline.splice(12,1);
  }
  function failure(data) {
    record('failure',data);
    lastFailure=current();
    try {
      const target=storage();
      if(!target)throw Error('unavailable');
      let raw=JSON.stringify(lastFailure);
      while(new TextEncoder().encode(raw).byteLength>diagnosticLimits.bytes && lastFailure.events.length>1) {
        lastFailure.events.splice(lastFailure.events[0]===latestFallback?1:0,1);
        raw=JSON.stringify(lastFailure);
      }
      if(new TextEncoder().encode(raw).byteLength>diagnosticLimits.bytes)throw Error('bounded');
      target.setItem(diagnosticKey,raw);
      storageState='saved';
    } catch {storageState='save-failed';}
    onStorage(storageState);
  }
  record('start');
  return {record,failure,
    report:()=>({schema:1,localOnly:true,networkStatus:'Only observed SDK HTTP statuses; absent/CORS timing is unknown.',
      presentationNotes,storage:storageState,current:current(),priorFailure:prior,lastFailure}),
    json:()=>JSON.stringify({schema:1,localOnly:true,
      networkStatus:'Only observed SDK HTTP statuses; absent/CORS timing is unknown.',
      presentationNotes,storage:storageState,current:current(),priorFailure:prior,lastFailure},null,2),
  };
}

export function installMapDiagnostics({document=globalThis.document,window=globalThis.window,
  navigator=globalThis.navigator}={}) {
  const status=document.getElementById('diagnostics-status');
  const say=message=>{if(status)status.textContent=message;};
  const storageNotice=state=>state==='saved'?'Latest failure saved locally.':
    state==='available'?'':'Failure storage unavailable; keep this page open and download now.';
  const layout=()=>({width:window.innerWidth,height:window.innerHeight,dpr:window.devicePixelRatio});
  const recorder=createMapDiagnostics({environment:{
    ...browserContext(navigator.userAgent),...layout(),
    build:document.querySelector('meta[name="kotr-release"]')?.content,
    graph:document.querySelector('meta[name="kotr-graph"]')?.content,
  },onStorage:state=>say(storageNotice(state))});
  say(storageNotice(recorder.report().storage) || (recorder.report().priorFailure?'Prior failure included in export.':''));
  document.addEventListener('visibilitychange',()=>recorder.record('visibility',{state:document.hidden?'hidden':'visible'}));
  let resize;
  window.addEventListener('resize',()=>{
    clearTimeout(resize);resize=setTimeout(()=>recorder.record('layout',layout()),500);
  });
  document.getElementById('copy-diagnostics')?.addEventListener('click',()=>{
    // Invoke writeText synchronously in the trusted click, not after an await.
    try {
      if(typeof navigator.clipboard?.writeText!=='function')throw Error('unavailable');
      const result=navigator.clipboard.writeText(recorder.json());
      Promise.resolve(result).then(()=>say(`Diagnostics copied. ${storageNotice(recorder.report().storage)}`),
        ()=>say('Copy unavailable. Use Download log.'));
    } catch {say('Copy unavailable. Use Download log.');}
  });
  document.getElementById('download-diagnostics')?.addEventListener('click',()=>{
    let url,anchor;
    try {
      url=window.URL.createObjectURL(new Blob([recorder.json()],{type:'application/json'}));
      anchor=document.createElement('a');anchor.href=url;anchor.download='kotr27-map-diagnostics.json';
      document.body.append(anchor);anchor.click();
      say(`Download requested. ${storageNotice(recorder.report().storage)}`);
    } catch {say('Download unavailable. Try Copy diagnostics.');}
    finally {
      anchor?.remove();
      // Do not revoke before Safari has consumed the click's Blob URL.
      if(url)window.setTimeout(()=>window.URL.revokeObjectURL(url),60000);
    }
  });
  return recorder;
}
