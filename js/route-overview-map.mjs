import { publicGraphicRoutes, tripAtlasProjection } from './trip-route-graphics.mjs';
import { routeOverview } from './route-overview-model.mjs';
import { positionAt } from './route-analysis.mjs';

const NS = 'http://www.w3.org/2000/svg';
const colors = ['#e4c77c','#9cd4bb','#e4b0cb','#a9c9ef'];
const same = (a,b) => a?.routeId === b?.routeId && a?.revisionId === b?.revisionId;
const pin = r => ({routeId:r.id, revisionId:r.currentRevisionId});
const distance = (p,a,b) => {
  const dx=b.x-a.x, dy=b.y-a.y;
  const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy || 1)));
  return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
};
let owner;

// Local imports are harmless; the existing pinned SDK loader is called ONLY
// by the opt-in/retry path. Never load DEM or the player renderer here.
export async function loadOverviewSDK(signal) {
  await import('../assets/terrain.js');
  if (signal.aborted) return;
  await import('./config.js');
  if (signal.aborted) return;
  if (!await window.kotrTerrainTools.loadSDK()) throw Error('Map library unavailable');
  if (signal.aborted) return;
  return {gl:window.mapboxgl, token:window.KOTR_CONFIG?.MAPBOX_TOKEN};
}

const styles = `
.overview-map{color:#f5efdf;background:#173c32;border-radius:16px;padding:1rem;font:inherit;min-width:0}
.overview-map *{box-sizing:border-box}
.overview-map button,.overview-map select{font:inherit;color:inherit;background:#214b40;border:1px solid #719084;border-radius:6px;padding:.5rem .7rem;min-height:44px;max-width:100%;white-space:normal}
.overview-map button:disabled{opacity:.5}
.overview-map :focus-visible{outline:3px solid #e4c77c;outline-offset:3px}
.overview-map p{margin:.6rem 0;line-height:1.5;overflow-wrap:anywhere}
.overview-map .om-tools{display:flex;flex-wrap:wrap;gap:.5rem}
.overview-map .om-stage{height:clamp(280px,42vw,470px);position:relative;margin:.8rem 0;overflow:hidden;border-radius:8px;background:#102f27;touch-action:pan-y}
.overview-map .om-svg,.overview-map .om-provider,.overview-map .om-labels{position:absolute;inset:0;width:100%;height:100%}
.overview-map .om-svg{touch-action:pan-y}
.overview-map .om-svg path{fill:none;stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke}
.overview-map .om-labels{pointer-events:none}
.overview-map .om-label{position:absolute;transform:translate(-50%,-110%);border:1px solid #a4b7a8;border-radius:50%;padding:.15rem .35rem;background:#173c32;font-size:.875rem}
.overview-map .om-north{position:absolute;right:.7rem;top:.5rem;pointer-events:none;background:#173c32;padding:.25rem}
.overview-map .om-caption{font-weight:650}
.overview-map .om-note{font-size:.875rem;color:#d0dace}
.overview-map .om-candidates{border-left:3px solid #e4c77c;padding:.5rem}
.overview-map .om-candidates button{display:block;margin:.4rem 0}
.overview-map .om-choices{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem}
.overview-map .om-choices select{min-width:0;flex:1 1 14rem}
.overview-map [hidden]{display:none!important}
`;

/**
 * One owned canvas. Data is the .2 inventory, never another loader/cache.
 * Dispose synchronously BEFORE mounting a player; snapshot camera for Back.
 */
export function mountRouteOverviewMap({container, catalog, entries=[], active, partner=null,
  section=null, camera=null, twoDOnly=false, onSelect=()=>{}, onState=()=>{},
  loadSDK=loadOverviewSDK, signal, loadTimeoutMs=20000, routeChooser=true}) {
  owner?.dispose();
  const doc=container.ownerDocument;
  const el=(tag,parent,text,cls) => {
    const e=doc.createElement(tag);
    if (tag==='button') e.type='button';
    if (text) e.textContent=text;
    if (cls) e.className=cls;
    parent.append(e); return e;
  };
  const root=el('section',container,null,'overview-map');
  root.setAttribute('aria-label','Ride map');
  el('style',root,styles);
  const tools=el('div',root,null,'om-tools');
  const fit=el('button',tools,'Fit all'), focus=el('button',tools,'Focus route');
  const stage=el('div',root,null,'om-stage');
  const provider=el('div',stage,null,'om-provider');
  const svg=doc.createElementNS(NS,'svg'); svg.classList.add('om-svg');
  svg.setAttribute('role','img');
  svg.setAttribute('aria-label','North-up route diagram. Choose a ride using the list below, or tap a trace.');
  stage.append(svg);
  const labels=el('div',stage,null,'om-labels'); labels.setAttribute('aria-hidden','true');
  el('span',stage,'N ↑','om-north');
  const caption=el('p',root,null,'om-caption');
  const legend=el('p',root,'Solid highlight: selected ride · dashed: other Long rides · numbers: ride groups. Route diagram, not road navigation.','om-note');
  const sectionNote=el('p',root,null,'om-note');
  const candidates=el('div',root,null,'om-candidates'); candidates.hidden=true;
  candidates.setAttribute('role','group'); candidates.setAttribute('aria-label','Routes at this point');
  // The standalone map needs a keyboard equivalent. The integrated view already
  // supplies the linked accessible list; do not add a second route dropdown.
  const choices=routeChooser ? el('label',root,'Choose ride','om-choices') : null;
  const chooser=choices ? el('select',choices) : null;
  const disclosure=el('p',root,'Optional background by Mapbox. Showing it contacts Mapbox for maps and shares your IP address and viewed area.','om-note');
  const background=el('button',root,'Show map background');
  const status=el('p',root,null,'om-note'); status.setAttribute('role','status');
  let disposed=false, mode='diagram', reason='', map, mapReady=false, generation=0, pending, timer;
  let routes=[], analyses=new Map(), model, projection, sectionPoints=[], sectionRoute;
  let desired=camera?.bounds ? structuredClone(camera) : null;
  const listeners=[], mapListeners=[];
  const listen=(target,type,fn) => {
    target.addEventListener(type,fn); listeners.push(()=>target.removeEventListener(type,fn));
  };
  const emit=()=>onState(snapshot());
  const snapshot=()=>({mode, reason, camera:desired ? structuredClone(desired) : null});
  const name=r=>model.rides.find(v=>same(v.identity,pin(r)))?.label ?? r.name;
  const group=r=>catalog.data.days.findIndex(d=>catalog.data.variants.some(v=>v.id===r.variantId && v.dayId===d.id));
  const color=r=>colors[group(r)] ?? colors[0];
  const long=r=>catalog.data.variants.find(v=>v.id===r.variantId)?.name==='long';
  const selected=r=>same(active,pin(r));
  const points=r=>analyses.get(r.currentRevisionId).points;
  const svgEl=(tag,attrs,text) => {
    const e=doc.createElementNS(NS,tag);
    for (const [k,v] of Object.entries(attrs)) e.setAttribute(k,v);
    if (text) e.textContent=text;
    svg.append(e); return e;
  };
  const path=pts=>'M'+pts.map(p=>`${projection.x(p.lon)},${projection.y(p.lat)}`).join('L');
  function extent(rs) {
    const p=tripAtlasProjection(rs,analyses);
    if (!p) return null;
    const dx=Math.max(.003,(p.east-p.west)*.09), dy=Math.max(.003,(p.north-p.south)*.13);
    return [[p.west-dx,p.south-dy],[p.east+dx,p.north+dy]];
  }
  function viewBox() {
    const [[w,s],[e,n]]=desired.bounds;
    return [projection.x(w),projection.y(n),projection.x(e)-projection.x(w),projection.y(s)-projection.y(n)];
  }
  function drawLabels() {
    labels.replaceChildren();
    if (!projection || !desired || mode==='ready') return;
    const [x,y,w,h]=viewBox(), rect=stage.getBoundingClientRect();
    const scale=Math.min(rect.width/w,rect.height/h);
    for (let i=0;i<catalog.data.days.length;i++) {
      const local=routes.filter(r=>group(r)===i).flatMap(points);
      if (!local.length) continue;
      const top=local.reduce((a,b)=>a.lat>b.lat?a:b);
      const left=(projection.x(top.lon)-x)*scale+(rect.width-w*scale)/2;
      const down=(projection.y(top.lat)-y)*scale+(rect.height-h*scale)/2;
      if (left<12 || left>rect.width-12 || down<24 || down>rect.height) continue;
      const label=el('span',labels,String(i+1).padStart(2,'0'),'om-label');
      label.style.left=left+'px'; label.style.top=down+'px'; label.style.borderColor=colors[i];
      // Root-text zoom must not clip the fixed-size group labels at the edge.
      const size=label.getBoundingClientRect();
      label.style.top=Math.max(size.height*1.1+3,down)+'px';
      label.style.left=Math.max(size.width/2+3,Math.min(rect.width-size.width/2-3,left))+'px';
    }
  }
  function drawDiagram() {
    svg.replaceChildren();
    if (!projection || !desired) return;
    const box=viewBox(); svg.setAttribute('viewBox',box.join(' '));
    const [[,s],[,n]]=desired.bounds;
    for (let lat=Math.ceil(s*20)/20;lat<n;lat+=.05)
      svgEl('line',{x1:box[0],x2:box[0]+box[2],y1:projection.y(lat),y2:projection.y(lat),stroke:'#769182','stroke-opacity':'.2','vector-effect':'non-scaling-stroke'});
    for (const r of [...routes.filter(r=>!selected(r)),...routes.filter(selected)]) {
      const d=path(points(r));
      if (selected(r)) svgEl('path',{d,stroke:'#102b24','stroke-width':8});
      svgEl('path',{d,stroke:color(r),'stroke-width':selected(r)?3.5:1.6,
        opacity:selected(r)?1:.5,'stroke-dasharray':long(r)&&!selected(r)?'6 3':'none','data-trace':r.id});
    }
    if (sectionPoints.length) svgEl('path',{d:path(sectionPoints),stroke:'#fff','stroke-width':6,'data-section':section.sectionId});
    drawLabels();
  }
  function collection() {
    const feature=(r,pts,isSection=false)=>({type:'Feature',properties:{
      routeId:r.id, selected:selected(r), long:long(r), color:color(r), section:isSection},
    geometry:{type:'LineString',coordinates:pts.map(p=>[p.lon,p.lat])}});
    return {type:'FeatureCollection',features:[...routes.filter(r=>!selected(r)),...routes.filter(selected)]
      .map(r=>feature(r,points(r))).concat(sectionPoints.length ? [feature(sectionRoute,sectionPoints,true)] : [])};
  }
  function render() {
    if (disposed) return;
    caption.textContent=`${mode==='ready'?'Map':'Route diagram'} · ${routes.length} routes · ${routes.some(selected)?name(routes.find(selected))+' highlighted':'selected trace unavailable'}`;
    sectionNote.hidden=!section;
    sectionNote.textContent=sectionPoints.length ? `White section: ${name(sectionRoute)} · ${(section.startM/1000).toFixed(1)}–${(section.endM/1000).toFixed(1)} km.` : 'Inspected section geometry unavailable for this revision.';
    fit.disabled=!routes.length; focus.disabled=!routes.some(selected);
    background.disabled=twoDOnly || mode==='loading';
    background.textContent=mode==='ready'?'Hide map background':mode==='failed'?'Retry map background':'Show map background';
    disclosure.hidden=twoDOnly;
    status.textContent=twoDOnly?'2D-only choice is on. No map provider is contacted.':
      mode==='failed'?'Map background unavailable. Your route diagram still works. Retry only when you choose.':
      mode==='loading'?'Loading Mapbox background… Your diagram and route choices remain available.':
      mode==='ready'?'Mapbox background · north up. Scroll normally; use Fit all or Focus route to frame rides.':'';
    provider.hidden=mode!=='ready' && mode!=='loading';
    svg.toggleAttribute('hidden',mode==='ready');
    legend.textContent=`Solid highlight: selected ride · dashed: other Long rides. ${mode==='ready'?'Not for road navigation.':'Numbers: ride groups. Route diagram, not road navigation.'}`;
    drawDiagram();
    if (mapReady) {
      try { map.getSource('rides').setData(collection()); }
      catch { fail('Map data unavailable'); }
    }
  }
  function refreshData() {
    model=routeOverview({catalog,entries,active,partner});
    analyses=new Map(entries.filter(e=>e.status==='ready' &&
      model.rides.some(r=>r.status==='ready' && same(r.identity,e))).map(e=>[e.revisionId,e.analysis]));
    routes=publicGraphicRoutes(catalog,analyses);
    // Freeze the coordinate system as in the approved prototype: later routes
    // expand explicit Fit all bounds, never the projection under the camera.
    projection ??= tripAtlasProjection(routes,analyses);
    if (!desired && routes.length) desired={bounds:extent(routes)};
    sectionPoints=[]; sectionRoute=routes.find(r=>same(pin(r),section));
    if (sectionRoute && (same(section,active)||same(section,partner))) {
      const a=analyses.get(sectionRoute.currentRevisionId);
      const exact=Object.keys(a.identity).every(k=>a.identity[k]===section[k]);
      const range=a.climbs.find(c=>c.id===section.sectionId) ??
        a.windows.find((w,i)=>`window-${i+1}`===section.sectionId);
      if (exact && range && range.startM===section.startM && range.endM===section.endM)
        sectionPoints=[positionAt(a,range.startM),...a.points.filter(p=>p.distanceM>range.startM && p.distanceM<range.endM),positionAt(a,range.endM)];
    }
    // Keep the select itself (and keyboard focus) alive on inventory delivery.
    if (chooser) {
      chooser.replaceChildren();
      // An absent/stale selection must not look like the browser selected the
      // first option on the owner's behalf. Empty inventory is explicit too.
      if (!model.rides.some(r=>same(r.identity,active))) {
        const placeholder=el('option',chooser,model.rides.length?'Choose a ride…':'No public rides available');
        placeholder.value=''; placeholder.selected=true; placeholder.disabled=true;
      }
      chooser.disabled=!model.rides.length;
      for (const r of model.rides) {
        const o=el('option',chooser,r.label+(r.status==='ready'?'':` — ${r.status}`));
        o.value=r.identity.routeId; o.selected=same(r.identity,active);
      }
    }
    render();
  }
  function choose(routeId) {
    const r=catalog.data.routes.find(r=>r.id===routeId);
    if (!r || disposed) return;
    active=pin(r); candidates.hidden=true;
    refreshData(); onSelect({...active}); // no camera or preference mutation
  }
  function hit(point,project) {
    const hits=routes.filter(r=>{
      const ps=points(r);
      for (let i=1;i<ps.length;i++)
        if (distance(point,project(ps[i-1]),project(ps[i]))<=10) return true;
      return false;
    });
    candidates.replaceChildren(); candidates.hidden=true;
    if (hits.length===1) return choose(hits[0].id);
    if (!hits.length) return;
    candidates.hidden=false;
    el('p',candidates,'These rides share this point. Choose a ride:');
    for (const r of hits) {
      const b=el('button',candidates,name(r)); b.dataset.route=r.id;
    }
    candidates.querySelector('button').focus({preventScroll:true});
  }
  function frame(rs) {
    if (disposed || !rs.length) return;
    desired={bounds:extent(rs)};
    if (map) {
      try { map.fitBounds(desired.bounds,{padding:0,duration:0,bearing:0,pitch:0}); }
      catch { fail('Map camera unavailable'); }
    }
    render(); emit();
  }
  function removeMap() {
    mapReady=false;
    for (const off of mapListeners.splice(0)) off();
    const old=map; map=null;
    old?.remove();
    provider.replaceChildren();
  }
  function cancel() {
    generation++; clearTimeout(timer); pending?.abort(); pending=null;
    removeMap();
  }
  function fail(message) {
    if (disposed || mode==='failed') return;
    cancel(); mode='failed'; reason=message; render(); emit();
  }
  async function showBackground() {
    if (disposed || twoDOnly || mode==='loading' || mode==='ready') return;
    mode='loading'; reason=''; const ticket=++generation;
    pending=new AbortController(); const abort=pending.signal;
    timer=setTimeout(()=>fail('Map loading timed out'),loadTimeoutMs);
    render(); emit();
    try {
      const sdk=await loadSDK(abort);
      if (disposed || abort.aborted || ticket!==generation) return;
      if (!sdk?.token || !sdk.gl?.supported()) throw Error('WebGL or map configuration unavailable');
      map=new sdk.gl.Map({container:provider,accessToken:sdk.token,
        style:'mapbox://styles/mapbox/light-v11',center:desired ?
          [(desired.bounds[0][0]+desired.bounds[1][0])/2,(desired.bounds[0][1]+desired.bounds[1][1])/2] : [11.73,45.77],
        zoom:10,pitch:0,bearing:0,maxPitch:0,attributionControl:true,
        interactive:false,trackResize:false,fadeDuration:0});
      // The canvas stays measurable while loading, underneath the diagram.
      provider.hidden=false;
      const bind=(event,fn)=>{map.on(event,fn);const m=map;mapListeners.push(()=>m.off(event,fn));};
      bind('error',()=>fail('Map provider unavailable'));
      bind('webglcontextlost',()=>fail('Map context lost'));
      bind('moveend',()=>{
        if (!map || disposed) return;
        desired={bounds:map.getBounds().toArray()}; drawDiagram(); emit();
      });
      bind('load',()=>{
        if (disposed || ticket!==generation || !map) return;
        try {
          map.addSource('rides',{type:'geojson',data:collection()});
          const line=(id,filter,paint)=>map.addLayer({id,type:'line',source:'rides',filter,
            layout:{'line-join':'round','line-cap':'round'},paint});
          line('rides-context',['all',['!', ['get','section']],['!', ['get','selected']]],
            {'line-color':'#47685b','line-width':2,'line-opacity':.7});
          line('rides-long',['all',['get','long'],['!', ['get','selected']],['!', ['get','section']]],
            {'line-color':'#e4e5d7','line-width':2,'line-dasharray':[3,2]});
          line('rides-halo',['all',['get','selected'],['!', ['get','section']]],
            {'line-color':'#102b24','line-width':8});
          line('rides-selected',['all',['get','selected'],['!', ['get','section']]],
            {'line-color':['get','color'],'line-width':3.5});
          line('rides-section',['get','section'],{'line-color':'#fff','line-width':6});
          mapReady=true;
          if (desired) map.fitBounds(desired.bounds,{padding:0,duration:0,bearing:0,pitch:0});
          clearTimeout(timer); mode='ready'; render(); emit();
        } catch { fail('Map drawing unavailable'); }
      });
      // interactive:false keeps wheel, touch and keyboard page scrolling native.
      // Selection still uses every full source segment, not top rendered feature.
      const click=e=>{
        if (mode!=='ready' || !map) return;
        const r=stage.getBoundingClientRect();
        hit({x:e.clientX-r.left,y:e.clientY-r.top},p=>map.project([p.lon,p.lat]));
      };
      provider.addEventListener('click',click);
      mapListeners.push(()=>provider.removeEventListener('click',click));
    } catch { if (!disposed && ticket===generation) fail('Map library or configuration unavailable'); }
  }
  listen(svg,'click',e=>{
    if (!projection || !routes.length) return;
    const matrix=svg.getScreenCTM();
    hit({x:e.clientX,y:e.clientY},p=>new DOMPoint(projection.x(p.lon),projection.y(p.lat)).matrixTransform(matrix));
  });
  if (chooser) listen(chooser,'change',()=>choose(chooser.value));
  listen(candidates,'click',e=>{
    const b=e.target.closest('button[data-route]');
    if (b && candidates.contains(b)) {choose(b.dataset.route);(chooser ?? caption).focus({preventScroll:true});}
  });
  listen(fit,'click',()=>frame(routes));
  listen(focus,'click',()=>frame(routes.filter(selected)));
  listen(background,'click',()=>{
    if (mode==='ready') {cancel();mode='diagram';render();emit();}
    else showBackground();
  });
  const resize=new ResizeObserver(()=>{
    if (disposed) return;
    drawLabels();
    if (map) {try {map.resize();} catch {fail('Map resize unavailable');}}
  });
  resize.observe(stage);
  const api={
    update(next) {
      if (disposed) return;
      if ('entries' in next) entries=next.entries;
      if ('active' in next) active=next.active;
      if ('partner' in next) partner=next.partner;
      if ('section' in next) section=next.section;
      if ('twoDOnly' in next) {
        twoDOnly=next.twoDOnly;
        if (twoDOnly && (map || pending)) {cancel();mode='diagram';reason='';}
      }
      candidates.hidden=true; refreshData();
    },
    snapshot, showBackground,
    fitAll:()=>frame(routes), focusRoute:()=>frame(routes.filter(selected)),
    // Explicit climb-inspection control only; update({section}) never reframes.
    focusSection:()=>{
      if (disposed || !sectionPoints.length) return;
      const xs=sectionPoints.map(p=>p.lon), ys=sectionPoints.map(p=>p.lat);
      const west=Math.min(...xs), east=Math.max(...xs), south=Math.min(...ys), north=Math.max(...ys);
      const dx=Math.max(.003,(east-west)*.12), dy=Math.max(.003,(north-south)*.12);
      desired={bounds:[[west-dx,south-dy],[east+dx,north+dy]]};
      if (map) {
        try { map.fitBounds(desired.bounds,{padding:0,duration:0,bearing:0,pitch:0}); }
        catch { fail('Map camera unavailable'); }
      }
      render(); emit();
    },
    dispose() {
      if (disposed) return;
      disposed=true; cancel(); resize.disconnect();
      for (const off of listeners.splice(0)) off();
      signal?.removeEventListener('abort',api.dispose);
      root.remove(); if (owner===api) owner=null;
    },
  };
  owner=api;
  signal?.addEventListener('abort',api.dispose,{once:true});
  if (signal?.aborted) api.dispose(); else refreshData();
  return api;
}
