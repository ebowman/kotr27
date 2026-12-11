// Node 22+, no dependencies. Only these explicitly public inputs may ship.
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRoutePack } from './route-pack.mjs';
import { canonical, validateOfflineManifest, offlineRouteInventory } from '../js/offline-contract.mjs';

const digest = data => createHash('sha256').update(data).digest('hex').slice(0, 24);
function replace(text, from, to) {
  if (!text.includes(from)) throw new Error(`Missing release reference: ${from}`);
  return text.replaceAll(from, () => to);
}

export async function build(source, destination) {
  // Refuse existing trees (no mixing releases) and keep artifacts out of source.
  const root = await realpath(source);
  // Validate source catalog and pinned bytes before writing any public output.
  // No discovery or recursive route intake: only the explicit verified pack.
  const routePack = await readRoutePack(root);
  const target = join(await realpath(dirname(resolve(destination))), basename(resolve(destination)));
  const rel = relative(root, target);
  if (!rel || !(rel === '..' || rel.startsWith('..' + sep))) throw Error('Output must be outside source');
  async function requireAbsent() {
    try { await lstat(target); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    throw Error('Output already exists; never mix releases');
  }
  await requireAbsent();
  // Build privately next to the destination and expose only a complete tree.
  const out = await mkdtemp(join(dirname(target), '.kotr-release-'));
  try {
    await writeRelease(root, out, routePack);
    await requireAbsent();
    await rename(out, target);
  } catch (error) {
    await rm(out, {recursive:true, force:true});
    throw error;
  }
}

async function writeRelease(root, out, routePack) {
  // Immutable content-addressed route assets already contain their full hashes.
  // The pointer is itself hashed; HTML binds the entire transitive graph.
  for (const [path, bytes] of routePack.files) {
    await mkdir(join(out, dirname(path)), {recursive:true});
    await writeFile(join(out, path), bytes);
  }
  const packEntry = `assets/route-pack.${digest(routePack.pointerBytes)}.json`;
  await writeFile(join(out, packEntry), routePack.pointerBytes);
  const names = new Map();
  // Keep the tested preview as the single rider/player source, but publish only
  // its runtime and style under public asset names, never the prototype tree.
  const publicNames = {
    'prototypes/rider-first/app.mjs':'js/rider-home.mjs',
    'prototypes/rider-first/style.css':'assets/rider-home.css',
    'prototypes/routes-experience/app.mjs':'preview/routes/app.mjs',
    'prototypes/routes-experience/style.css':'preview/routes/style.css',
  };
  // Dependency-first allowlist. Specifiers in modules resolve from that
  // module (including lazy official terrain imports).
  // Catalog asset paths alone are deployment-root-relative.
  const graph = {
    'js/config.js': [], 'assets/terrain.js': [],
    'js/route-catalog.mjs': [],
    'js/route-analysis.mjs': [],
    'js/profile-gradient.mjs': ['./route-analysis.mjs'],
    'js/route-pack-contract.mjs': ['./route-catalog.mjs'],
    'js/route-analysis-loader.mjs': ['./route-catalog.mjs','./route-analysis.mjs','./route-pack-contract.mjs'],
    'js/ascent-estimator.mjs': [], 'js/rider-scenario.mjs': ['./ascent-estimator.mjs'],
    'js/route-time.mjs': ['./route-analysis.mjs','./ascent-estimator.mjs'],
    'js/ride-insights.mjs': ['./route-analysis.mjs','./route-time.mjs'],
    'js/ride-clock.mjs': [],
    'js/ride-simulation.mjs': ['./ascent-estimator.mjs','./route-time.mjs','./ride-clock.mjs','./rider-scenario.mjs','./route-analysis.mjs'],
    'js/playback-preferences.mjs': ['./ride-simulation.mjs'],
    'js/map-diagnostics.mjs': [],
    'js/route-flyover.mjs': ['./route-analysis.mjs'],
    'js/terrain-presentation-state.mjs': ['./route-flyover.mjs'],
    'js/route-terrain-view.mjs': ['./route-flyover.mjs','./terrain-presentation-state.mjs','../assets/terrain.js','./config.js'],
    'prototypes/rider-first/style.css': [],
    'prototypes/rider-first/app.mjs': ['../../js/route-analysis-loader.mjs','../../js/route-analysis.mjs',
      '../../js/route-catalog.mjs','../../js/route-pack-contract.mjs','../../js/route-terrain-view.mjs','../../js/ride-simulation.mjs',
      '../../js/ride-insights.mjs','../../js/route-flyover.mjs','../../js/playback-preferences.mjs','../../js/map-diagnostics.mjs',
      '../../js/profile-gradient.mjs','../../js/rider-scenario.mjs'],
    'js/home-entry.mjs': ['../prototypes/rider-first/app.mjs'],
  };
  async function publishModules(graph) {
    for (const [file, deps] of Object.entries(graph)) {
      let data = await readFile(join(root, file));
      if (file === 'prototypes/routes-experience/app.mjs')
        data = replace(data.toString(), "'assets/route-pack.json'", `'${packEntry}'`);
      for (const spec of deps) {
        const dir = spec.startsWith('assets/') ? '.' : dirname(file);
        const name = names.get(join(dir, spec));
        if (!name) throw Error(`Unresolved release dependency: ${file} → ${spec}`);
        const rewritten = relative(dirname(publicNames[file] || file),name).split(sep).join('/');
        data = replace(data.toString(), spec, rewritten.startsWith('.') ? rewritten : './'+rewritten);
      }
      const ext = extname(file);
      const publicFile = publicNames[file] || file;
      const name = `${publicFile.slice(0, -ext.length)}.${digest(data)}${ext}`;
      names.set(file, name);
      await mkdir(join(out, dirname(name)), {recursive:true});
      await writeFile(join(out, name), data);
    }
  }
  await publishModules(graph);
  const check = await readFile(new URL('./entry-check.js', import.meta.url), 'utf8');
  for (const [entry, scripts] of Object.entries({
    'index.html':['js/home-entry.mjs','prototypes/rider-first/style.css'],
  })) {
    let html = await readFile(join(root, entry), 'utf8');
    if (html.includes('href="./assets/route-pack.json"'))
      html = replace(html,'href="./assets/route-pack.json"',`href="./${packEntry}"`);
    else html = replace(html, '</head>',
      `  <link rel="alternate" type="application/json" title="Approved route catalog" href="./${packEntry}">\n</head>`);
    // The entry freshness marker binds every retained playback dependency.
    html = replace(html,'</head>',`  <meta name="kotr-graph" content="${digest(JSON.stringify([...names.values(),packEntry]))}">\n</head>`);
    for (const file of scripts) html = replace(html, './' + file, './' + names.get(file));
    html = replace(html, '<!-- release entry check -->',
      `<meta name="kotr-release" content="RELEASE_ID">\n  <script>${check}</script>`);
    await writeFile(join(out, entry), replace(html, 'content="RELEASE_ID"', `content="${digest(html)}"`));
  }
  // This manifest binds final HTML, every rewritten module dependency and the
  // approved route graph. No recursive source discovery or personal stores.
  const routePaths = new Set([...routePack.files.keys()].filter(p=>!p.includes('route-manifest-')));
  const common = ['index.html',...names.values(),packEntry,
    ...[...routePack.files.keys()].filter(p=>!routePaths.has(p))];
  const resources=[];
  for(const path of [...common,...routePaths]) {
    const bytes=await readFile(join(out,path));
    resources.push({path,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
  }
  const body={schema:1,common,resources,catalog:JSON.parse(routePack.pointerBytes).path,
    days:routePack.pack.catalog.days.map(d=>({id:d.id,name:d.name})),
    routes:offlineRouteInventory(routePack.pack.catalog)};
  const offline={...body,release:createHash('sha256').update(canonical(body)).digest('hex')};
  await validateOfflineManifest(offline,path=>readFile(join(out,path)).then(bytes=>new Response(bytes)));
  await writeFile(join(out,'offline-release.json'),canonical(offline)+'\n');
  await writeFile(join(out,'offline-worker.js'),
    await readFile(new URL('./playback-retirement-worker.js',import.meta.url)));
  // Owner-evaluation preview only. Emit after the production entry/manifest so
  // its graph neither changes playback freshness nor joins offline installation.
  // Exact pure dependency closure; no prototype directory copying or discovery.
  await publishModules({
    'js/route-comparison.mjs': [],
    'js/trip-route-graphics.mjs': [],
    'prototypes/routes-experience/style.css': [],
    'prototypes/routes-experience/app.mjs': [
      '../../js/route-analysis-loader.mjs','../../js/route-pack-contract.mjs','../../js/route-analysis.mjs',
      '../../js/route-catalog.mjs','../../js/route-comparison.mjs','../../js/trip-route-graphics.mjs',
    ],
  });
  let preview = await readFile(join(root,'prototypes/routes-experience/index.html'),'utf8');
  for (const file of ['app.mjs','style.css'])
    preview = replace(preview, './'+file, './'+basename(names.get('prototypes/routes-experience/'+file)));
  await writeFile(join(out,'preview/routes/index.html'),preview);
  await writeFile(join(out, '.nojekyll'), '');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw Error('Usage: node tools/build-release.mjs NEW_OUTPUT_DIRECTORY');
  await build(fileURLToPath(new URL('../', import.meta.url)), process.argv[2]);
}
