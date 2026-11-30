import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readRoutePack } from '../tools/route-pack.mjs';
import { createCatalog } from '../js/route-catalog.mjs';
import { plannerAnalysis } from '../js/trip-planner.mjs';
import { publicGraphicRoutes, tripAtlasProjection, tripProfileModel,
  installTripAtlas, drawTripProfile } from '../js/trip-route-graphics.mjs';

const root = new URL('../',import.meta.url);
const {pack} = await readRoutePack(root.pathname);
const catalog = createCatalog(pack.catalog);
const analyses = new Map(await Promise.all(catalog.data.routes.map(async r =>
  [r.currentRevisionId,await plannerAnalysis(pack,p => readFile(new URL(p,root)),r)])));
const peers = day => catalog.data.routes.filter(r =>
  catalog.data.variants.some(v => v.id === r.variantId && v.dayId === day))
  .map(r => analyses.get(r.currentRevisionId));

test('graphics use all seven cleared, identity-pinned public analyses and no other cache entries', () => {
  assert.equal(publicGraphicRoutes(catalog,analyses).length,7);
  const foreign = new Map(analyses);
  foreign.set('local-secret',{...foreign.values().next().value,routeId:'user:secret'});
  assert.deepEqual(publicGraphicRoutes(catalog,foreign),catalog.data.routes);
  for (const mutate of [
    r => {r.kind='local';},
    r => {r.status='withdrawn';},
    r => {r.currentRevisionId=null;},
    r => {r.rights.access='private';},
    r => {r.rights.redistribution='unknown';},
    r => {r.revisions[0].rights.access='private';},
    r => {r.revisions[0].rights.redistribution='unknown';},
    r => {r.revisions[0].status='withdrawn';},
    r => {r.revisions[0].geometrySha256='different';},
  ]) {
    const data=structuredClone(catalog.data); mutate(data.routes[0]);
    assert.equal(publicGraphicRoutes({data},analyses).length,6);
  }
  for (const field of ['routeId','revisionId','geometrySha256']) {
    const next=structuredClone(analyses), first=next.values().next().value;
    first[field]='different';
    assert.equal(publicGraphicRoutes(catalog,next).length,6);
  }
});

test('atlas rejects missing/nonfinite geometry, keeps coincident tracks finite and fits actual tracks', () => {
  const routes=publicGraphicRoutes(catalog,analyses);
  const p=tripAtlasProjection(routes,analyses);
  assert.ok(p.bounds.every(Number.isFinite));
  assert.ok(p.bounds[2]<510,'tight bounds, not the old mostly blank 680px viewport');
  assert.ok(p.y(p.north)<p.y(p.south),'north remains up');
  assert.ok(p.x(p.west)<p.x(p.east));
  assert.equal(tripAtlasProjection([],analyses),null);
  for(const points of [[],null,Array(2),[null,null],[{lat:NaN,lon:1},{lat:1,lon:1}],
    [{lat:1,lon:Infinity},{lat:1,lon:1}], [{lat:91,lon:0},{lat:1,lon:1}]]) {
    const next=structuredClone(analyses); next.values().next().value.points=points;
    assert.equal(publicGraphicRoutes(catalog,next).length,6);
    assert.equal(tripAtlasProjection(routes,next),null);
  }
  const coincident=structuredClone(analyses), r=routes[0];
  coincident.get(r.currentRevisionId).points=[{lat:45,lon:11},{lat:45,lon:11}];
  assert.ok(tripAtlasProjection([r],coincident).bounds.every(Number.isFinite));
});

test('every elevation vertex is a real derived window; each pair shares both axes', () => {
  for(const day of catalog.data.days) {
    const group=peers(day.id), models=group.map(a => tripProfileModel(a,group));
    for(const [i,m] of models.entries()) {
      const a=group[i], heights=[[0,a.windows[0].startElevationM],...a.windows.map(w => [w.endM,w.endElevationM])];
      assert.deepEqual([m.maxDistance,m.minElevation,m.maxElevation],
        [models[0].maxDistance,models[0].minElevation,models[0].maxElevation]);
      assert.equal(m.coordinates.length,a.windows.length+1);
      assert.deepEqual(m.coordinates,heights.map(([d,h]) => [m.x(d),m.y(h)]));
      assert.equal(m.coordinates.at(-1)[0],8+458*a.distanceM/m.maxDistance);
      assert.doesNotMatch(m.d,/NaN|Infinity|undefined/);
      assert.ok(m.coordinates.every(([x,y]) => x>=8 && x<=466 && y>=24 && y<=118));
    }
  }
  const [short,long]=peers('kotr-d2');
  const s=tripProfileModel(short,[short,long]), l=tripProfileModel(long,[short,long]);
  assert.ok(s.coordinates.at(-1)[0]<l.coordinates.at(-1)[0],'short does not stretch to look as long as long');
  assert.equal(s.maxDistance,90000); assert.equal(s.maxElevation,1400);
});

test('profiles disclose unavailable data instead of flat zero substitutes; negative/flat finite profiles remain honest', () => {
  const a=analyses.values().next().value;
  for(const bad of [null,{...a,status:'unsupported'},{...a,windows:[]},{...a,distanceM:NaN},
    {...a,distanceM:0},{...a,windows:[null]},{...a,windows:Array(2)},
    {...a,windows:[{startM:0,endM:a.distanceM,startElevationM:0,endElevationM:Infinity}]},
    {...a,windows:[{startM:1,endM:a.distanceM,startElevationM:0,endElevationM:1}]}])
    assert.equal(tripProfileModel(bad,[a]),null);
  for(const elevation of [-100,0,100]) {
    const flat={status:'supported',distanceM:1000,windows:[
      {startM:0,endM:1000,startElevationM:elevation,endElevationM:elevation}]};
    const m=tripProfileModel(flat,[]);
    assert.equal(m.coordinates[0][1],m.coordinates[1][1]);
    assert.doesNotMatch(m.d,/NaN|Infinity/);
    if(elevation<0) assert.equal(m.minElevation,-200);
  }
  assert.equal(tripProfileModel(a,[null]).d,tripProfileModel(a,[]).d);
});

// A minimal DOM fixture exercises actual SVG mounting without a browser/mock
// route model or third-party dependency. Native interaction lives in the
// packaged planner suite.
class Element {
  constructor(tag) {this.tag=tag;this.children=[];this.attrs={};this.dataset={};}
  append(e) {this.children.push(e);}
  setAttribute(k,v) {this.attrs[k]=String(v);}
  replaceChildren(...children) {this.children=children;}
}
const all = e => [e,...e.children.flatMap(all)];
test('actual SVG selection is stable and excludes stale, private and withdrawn tracks; missing profiles clear', () => {
  const prior=globalThis.document;
  globalThis.document={createElement:tag=>new Element(tag),createElementNS:(_,tag)=>new Element(tag)};
  try {
    const parent=new Element('div'), atlas=installTripAtlas(parent);
    atlas.update(catalog,analyses,[]);
    const figure=parent.children[0], canvas=figure.children[0], initial=all(canvas).filter(e=>e.attrs.class==='atlas-route');
    assert.equal(initial.length,7);
    assert.equal(figure.dataset.hasSelection,'false');
    const r=catalog.data.routes[0], row={status:'ready',choice:{routeId:r.id,revisionId:r.currentRevisionId}};
    atlas.update(catalog,analyses,[row]);
    assert.deepEqual(all(canvas).filter(e=>e.attrs.class==='atlas-route'),initial);
    assert.equal(initial.filter(e=>e.dataset.selected==='true').length,1);
    atlas.update(catalog,analyses,[{...row,choice:{...row.choice,revisionId:'old'}}]);
    assert.equal(figure.dataset.hasSelection,'false');
    const data=structuredClone(catalog.data);
    data.routes[0].rights.access='private';
    atlas.update({data},analyses,[row]);
    assert.equal(all(canvas).filter(e=>e.attrs.class==='atlas-route').length,6);
    assert.ok(!all(canvas).some(e=>e.attrs['data-route']===r.id));
    assert.equal(figure.dataset.hasSelection,'false');
    for(const route of data.routes) route.status='withdrawn';
    atlas.update({data},analyses,[row]);
    assert.equal(all(canvas).filter(e=>e.tag==='path').length,0);
    const profile=new Element('div'), a=analyses.get(r.currentRevisionId);
    drawTripProfile(profile,a,[a]);
    assert.equal(profile.children.length,3);
    assert.equal(all(profile).filter(e=>e.tag==='text').length,0,'axis typography is not scaled SVG text');
    const axes=tripProfileModel(a,[a]);
    assert.deepEqual(all(profile).filter(e=>e.className==='profile-axis').map(e=>e.textContent),
      [`${axes.maxElevation} m`,`${(axes.minElevation+axes.maxElevation)/2} m`,`${axes.minElevation} m`,
        '0',`${axes.maxDistance/1000} km`]);
    assert.doesNotMatch(JSON.stringify(profile),/NaN|Infinity/);
    drawTripProfile(profile,null,[]);
    assert.equal(profile.children.length,0);
  } finally {globalThis.document=prior;}
});
