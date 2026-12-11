// Loopback-only, in-memory allowlist: this prototype, its imported pure modules,
// and the verified public route pack. No directory listing or repository server.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extname, posix } from 'node:path';
import { readRoutePack } from '../../tools/route-pack.mjs';

const root = fileURLToPath(new URL('../../',import.meta.url));
export async function serve({port=0, fault=()=>false}={}) {
  const {files,pointerBytes}=await readRoutePack(root);
  files.set('assets/route-pack.json',pointerBytes);
  const prefix='prototypes/routes-experience/';
  for (const file of ['index.html','style.css']) files.set(prefix+file,await readFile(root+prefix+file));
  async function module(path) {
    if (files.has(path)) return;
    if (!/^(js\/[\w-]+\.mjs|prototypes\/routes-experience\/app\.mjs)$/.test(path)) throw Error('Module outside prototype graph');
    const bytes=await readFile(root+path); files.set(path,bytes);
    for (const match of bytes.toString().matchAll(/from\s+['"](\.[^'"]+)['"]/g))
      await module(posix.normalize(posix.join(posix.dirname(path),match[1])));
  }
  await module(prefix+'app.mjs');
  const types={'.html':'text/html','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.gpx':'application/xml'};
  const requests=[];
  const server=createServer((req,res)=>{
    const pathname=new URL(req.url,'http://127.0.0.1').pathname;
    const path=pathname.slice(1)+(pathname.endsWith('/')?'index.html':'');
    requests.push(path);
    if (req.method!=='GET' || !files.has(path)) return res.writeHead(404).end();
    if (fault(path)) return res.writeHead(503).end('Route data unavailable');
    res.writeHead(200,{'Content-Type':types[extname(path)],'Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"}).end(files.get(path));
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  return {server,files,requests,url:`http://127.0.0.1:${server.address().port}/${prefix}`,
    close:()=>new Promise((resolve,reject)=>{server.close(e=>e?reject(e):resolve());server.closeAllConnections();})};
}
if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const f=await serve({port:Number(process.env.PORT||4177)});
  console.log(`Unpublished prototype: ${f.url}\nLoopback only; Ctrl-C to stop.`);
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,async()=>{await f.close();process.exit(0);});
}
