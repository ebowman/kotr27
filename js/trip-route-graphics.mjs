// Local, verified public analysis only. No basemap, invented terrain or fetches.
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs, parent, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k,v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  parent.append(e); return e;
};
const path = points => 'M' + points.map(([x,y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' L');
const sampled = points => points.filter((_, i) => i % Math.max(1, Math.floor(points.length / 900)) === 0 || i === points.length - 1);
const labels = ['Warm-up', 'Vicentine Hills', 'Grappa / Asolo', 'Brentha Valley'];
const publicRights = r => r?.rights?.access === 'public' && r.rights.redistribution === 'approved';
const finiteTrack = a => {
  if (a?.status !== 'supported' || !Array.isArray(a.points) || a.points.length < 2) return false;
  // for..of also visits holes: a sparse track is missing data, not a valid line.
  for (const p of a.points) if (!Number.isFinite(p?.lat) || Math.abs(p.lat) >= 90 ||
    !Number.isFinite(p.lon) || Math.abs(p.lon) > 180) return false;
  return true;
};

// Defense in depth, not a replacement for the shared loader's byte verification.
// A local/old/withdrawn analysis can never enter this public-only presentation.
export function publicGraphicRoutes(catalog, analyses) {
  return catalog.data.routes.filter(r => {
    const revision = r.revisions.find(v => v.id === r.currentRevisionId);
    const analysis = analyses.get(r.currentRevisionId);
    return r.kind === 'organizer' && r.status !== 'withdrawn' && publicRights(r) &&
      revision?.status !== 'withdrawn' && publicRights(revision) &&
      analysis?.routeId === r.id && analysis.revisionId === revision.id &&
      analysis.geometrySha256 === revision.geometrySha256 && finiteTrack(analysis);
  });
}

export function tripAtlasProjection(routes, analyses) {
  if (!routes.length || routes.some(r => !finiteTrack(analyses.get(r.currentRevisionId)))) return null;
  const points = routes.flatMap(r => sampled(analyses.get(r.currentRevisionId).points));
  const west = Math.min(...points.map(p => p.lon)), east = Math.max(...points.map(p => p.lon));
  const south = Math.min(...points.map(p => p.lat)), north = Math.max(...points.map(p => p.lat));
  const cosine = Math.cos((north+south)/2 * Math.PI/180);
  const scale = Math.min(510/Math.max(1e-6,(east-west)*cosine),275/Math.max(1e-6,north-south));
  const x = lon => 340 + (lon-(west+east)/2)*cosine*scale;
  const y = lat => 178 - (lat-(north+south)/2)*scale;
  // Fit the tracks, not the old 680px canvas. Padding includes numbered markers.
  const bounds = [x(west)-30,y(north)-28,Math.max(60,x(east)-x(west)+60),Math.max(60,y(south)-y(north)+60)];
  return {west,east,south,north,x,y,bounds};
}

const validProfile = a => {
  if (a?.status !== 'supported' || !Number.isFinite(a.distanceM) || a.distanceM <= 0 ||
    !Array.isArray(a.windows) || !a.windows.length) return false;
  let end = 0;
  for (const w of a.windows) {
    if (!w || ![w.startM,w.endM,w.startElevationM,w.endElevationM].every(Number.isFinite) ||
      w.startM !== end || w.endM <= w.startM || w.endM > a.distanceM) return false;
    end = w.endM;
  }
  return end === a.distanceM;
};
export function tripProfileModel(analysis, peers = []) {
  if (!validProfile(analysis)) return null;
  const valid = [analysis,...peers.filter(validProfile)];
  const maxDistance = Math.ceil(Math.max(...valid.map(a => a.distanceM))/10000)*10000;
  let low = 0, high = 200;
  for (const a of valid) for (const w of a.windows) {
    low = Math.min(low,w.startElevationM,w.endElevationM);
    high = Math.max(high,w.startElevationM,w.endElevationM);
  }
  const minElevation = Math.floor(low/200)*200;
  const maxElevation = Math.ceil(high/200)*200;
  const x = d => 8 + 458*d/maxDistance;
  const y = h => 118-94*(h-minElevation)/(maxElevation-minElevation);
  const heights = [[0,analysis.windows[0].startElevationM],...analysis.windows.map(w => [w.endM,w.endElevationM])];
  const coordinates = heights.map(([d,h]) => [x(d),y(h)]);
  return {maxDistance,minElevation,maxElevation,x,y,coordinates,d:path(coordinates)};
}

export function installTripAtlas(parent) {
  const figure = document.createElement('figure'); figure.className = 'trip-atlas'; parent.append(figure);
  const canvas = svg('svg', {viewBox:'0 0 680 360', role:'img',
    'aria-label':'Routes around Bassano del Grappa, north up. Highlighted routes are your selected rides. Track diagram, not a navigation map or a report of road conditions.'}, figure);
  const caption = document.createElement('figcaption');
  caption.textContent = 'Hills. Valleys. Your next ride.';
  figure.append(caption);
  let signature = '', paths = [];
  return {
    update(catalog, analyses, rows) {
      const routes = publicGraphicRoutes(catalog, analyses);
      const next = routes.map(r => r.currentRevisionId).join('|');
      if (next !== signature) {
        signature = next; canvas.replaceChildren(); paths = [];
        if (!routes.length) { figure.dataset.hasSelection = 'false'; return; }
        const {west,east,south,north,x,y,bounds} = tripAtlasProjection(routes, analyses);
        canvas.setAttribute('viewBox',bounds.join(' '));
        for (let lat = Math.ceil(south*20)/20; lat <= north; lat += .05) {
          svg('line', {x1:30,x2:650,y1:y(lat),y2:y(lat),class:'atlas-grid'}, canvas);
          svg('text', {x:bounds[0]+4,y:y(lat)-5,class:'atlas-coordinate'}, canvas, `${lat.toFixed(2)}°`);
        }
        for (let lon = Math.ceil(west*10)/10; lon <= east; lon += .1)
          svg('line', {x1:x(lon),x2:x(lon),y1:20,y2:330,class:'atlas-grid'}, canvas);
        svg('text', {x:bounds[0]+bounds[2]-28,y:bounds[1]+16,class:'atlas-north'}, canvas, 'N ↑');
        const ribbons = svg('g', {}, canvas);
        for (const r of routes) {
          const index = catalog.data.days.findIndex(d => catalog.data.variants.some(v => v.id === r.variantId && v.dayId === d.id));
          const a = analyses.get(r.currentRevisionId);
          const d = path(sampled(a.points).map(p => [x(p.lon),y(p.lat)]));
          const group = svg('g', {'data-group':index+1,'data-route':r.id, class:'atlas-route'}, ribbons);
          svg('title', {}, group, r.name.replace(/^D[1-4][LS]?[_ ]/, '').replaceAll('_',' '));
          svg('path', {d,class:'atlas-route-shadow'}, group);
          svg('path', {d,class:'atlas-ribbon',pathLength:1}, group);
          paths.push({id:r.id,group});
        }
        // Route numbers anchored to the northernmost point of each group.
        for (const [index, day] of catalog.data.days.entries()) {
          const local = routes.filter(r => catalog.data.variants.some(v => v.id === r.variantId && v.dayId === day.id))
            .flatMap(r => sampled(analyses.get(r.currentRevisionId).points));
          if (!local.length) continue;
          const peak = local.reduce((a,b) => a.lat > b.lat ? a : b);
          const g = svg('g', {class:'atlas-marker','data-group':index+1}, canvas);
          svg('circle', {cx:x(peak.lon),cy:y(peak.lat),r:12}, g);
          svg('text', {x:x(peak.lon),y:y(peak.lat)+4,'text-anchor':'middle'}, g, String(index+1).padStart(2,'0'));
        }
      }
      const selected = new Set(rows.filter(row => row.status === 'ready' && routes.some(r =>
        r.id === row.choice.routeId && r.currentRevisionId === row.choice.revisionId)).map(r => r.choice.routeId));
      figure.dataset.hasSelection = String(selected.size > 0);
      for (const p of paths) p.group.dataset.selected = String(selected.has(p.id));
    },
  };
}

export function drawTripProfile(parent, analysis, peers) {
  parent.replaceChildren();
  const model = tripProfileModel(analysis, peers);
  if (!model) return;
  const {maxDistance,minElevation,maxElevation,y,coordinates,d} = model;
  const plot = document.createElement('div'); plot.className = 'profile-plot'; parent.append(plot);
  const canvas = svg('svg', {viewBox:'8 24 458 94',preserveAspectRatio:'none',role:'img',
    'aria-label':`Derived elevation profile, 0 to ${(analysis.distanceM/1000).toFixed(1)} kilometres. Comparison axes: ${maxDistance/1000} kilometres and ${minElevation} to ${maxElevation} metres. Same scale within this ride group.`,
    'data-distance-max':maxDistance,'data-elevation-min':minElevation,'data-elevation-max':maxElevation}, plot);
  for (const fraction of [0,.5,1]) {
    const elevation = minElevation+(maxElevation-minElevation)*fraction;
    svg('line', {x1:8,x2:466,y1:y(elevation),y2:y(elevation),class:'profile-grid'}, canvas);
  }
  const [endX,endY] = coordinates.at(-1);
  svg('path', {d:`${d} L${endX},118 L8,118 Z`,class:'profile-fill'}, canvas);
  svg('path', {d,class:'profile-line',pathLength:1}, canvas);
  svg('circle', {cx:endX,cy:endY,r:3,class:'profile-end'}, canvas);
  // Typography must not shrink with the SVG viewBox. HTML axes scale with
  // the reader's root text size; their centres align with the plot gridlines.
  // The SVG's accessible description already gives the same scales/units.
  for (const [className, values] of [
    ['profile-y-axis',[`${maxElevation} m`,`${(minElevation+maxElevation)/2} m`,`${minElevation} m`]],
    ['profile-x-axis',['0',`${maxDistance/1000} km`]],
  ]) {
    const axis = document.createElement('div'); axis.className = className;
    axis.setAttribute('aria-hidden','true'); parent.append(axis);
    for (const value of values) {
      const label = document.createElement('span'); label.className = 'profile-axis';
      label.textContent = value; axis.append(label);
    }
  }
}

export function installTripTrace(parent) {
  const trace = document.createElement('div'); trace.className = 'trip-trace'; trace.setAttribute('aria-hidden','true');
  parent.append(trace);
  const marks = labels.map((label,i) => {
    const e = document.createElement('span');
    e.textContent = `${String(i+1).padStart(2,'0')} / ${label}`; trace.append(e); return e;
  });
  return (days, rows) => marks.forEach((e,i) => {
    e.dataset.selected = String(rows.some(r => r.choice.dayId === days[i]?.id && r.status === 'ready'));
  });
}
