import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { build } from '../tools/build-release.mjs';
import { browser, until } from './browser.mjs';

for (const [width,height] of [[375,812],[1280,800]])
test(`built Settings ${width}: weight provenance, unit control and keyboard save`,async t=>{
  const tmp=await mkdtemp(join(tmpdir(),'kotr-weight-')),out=join(tmp,'release');
  t.after(()=>rm(tmp,{force:true,recursive:true}));
  await build('.',out);
  const files=new Set(await readdir(out,{recursive:true}));
  const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.gpx':'application/xml'};
  const server=createServer(async(req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
    if (!files.has(path)||!types[extname(path)]) return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':types[extname(path)]}).end(await readFile(join(out,path)));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const b=await browser(t),url=`http://127.0.0.1:${server.address().port}/?terrain=off`;
  const key=async(key,code,vk)=>{
    for (const type of ['keyDown','keyUp']) await b.cmd('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:vk});
  };
  const tap=async selector=>{
    const [x,y,hit]=await b.js(`(()=>{
      const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});
      const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
      return [x,y,e.contains(document.elementFromPoint(x,y))];
    })()`);
    assert.ok(hit,selector);
    if(width===375) {
      await b.cmd('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
      await b.cmd('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    } else for(const type of ['mousePressed','mouseReleased'])
      await b.cmd('Input.dispatchMouseEvent',{type,x,y,clickCount:1,button:'left'});
  };
  const value=id=>b.js(`document.getElementById('${id}').value`);
  const enter=async(id,text)=>{
    await b.js(`document.getElementById('${id}').focus();document.getElementById('${id}').select()`);
    await b.cmd('Input.insertText',{text});
  };
  const stored=()=>b.js(`JSON.parse(localStorage.getItem('kotr27:playback:v1'))`);
  const ready=()=>until(()=>b.js(`document.getElementById('fly')?.disabled===false`));
  const open=async()=>{await ready();await tap('#fly');await tap('#tools-toggle');};
  const original='090.718474000'; // 200 lb, with original formatting
  await b.cmd('Page.enable');
  await b.cmd('Emulation.setDeviceMetricsOverride',{width,height,mobile:width===375,deviceScaleFactor:1});
  if(width===375) await b.cmd('Emulation.setTouchEmulationEnabled',{enabled:true});
  await b.cmd('Page.navigate',{url});await ready();
  const legacy={schema:1,mass:original,ftp:'240',route:'rwgps-57873019',variant:'Long'};
  await b.js(`localStorage.setItem('kotr27:playback:v1',${JSON.stringify(JSON.stringify(legacy))})`);
  await b.cmd('Page.reload');await open();
  const module=[...files].find(p=>/^js\/rider-home\..*\.mjs$/.test(p));
  const estimate=async()=>{
    const r=await b.cmd('Runtime.evaluate',{awaitPromise:true,returnByValue:true,
      expression:`import('/${module}').then(m=>m.currentRouteProgress().time.remainingSeconds)`});
    assert.ok(!r.exceptionDetails && r.result.value>0);return r.result.value;
  };
  const baseline=await estimate();
  assert.equal(await value('rider-mass'),original);
  assert.ok(await b.js(`document.getElementById('tools-panel').scrollWidth===document.getElementById('tools-panel').clientWidth`));
  await key('Tab','Tab',9);assert.equal(await b.js('document.activeElement.id'),'rider-mass');
  await key('Tab','Tab',9);assert.equal(await b.js('document.activeElement.value'),'kg');
  await key('ArrowRight','ArrowRight',39);
  assert.equal(await value('rider-mass'),'200');
  await tap('[name=weight-unit][value=kg]');assert.equal(await value('rider-mass'),original);
  await tap('[name=weight-unit][value=lb]');
  await enter('rider-ftp','260');
  await key('Tab','Tab',9);assert.equal(await b.js('document.activeElement.id'),'rider-save');
  await key(' ','Space',32);
  assert.deepEqual(await stored(),{...legacy,enteredUnit:'kg',unit:'lb',ftp:'260'});
  await b.cmd('Page.reload');await open();assert.equal(await value('rider-mass'),'200');
  await enter('rider-mass','200.000');await enter('rider-ftp','240');
  await tap('#rider-save');assert.deepEqual(await stored(),{...legacy,mass:'200.000',enteredUnit:'lb',unit:'lb'});
  await b.cmd('Page.reload');await open();assert.equal(await value('rider-mass'),'200.000');
  assert.ok(Math.abs((await estimate())-baseline)<1e-8,'equivalent physical quantities drive the same route time');
  // The rounded projection of the upper bound is not exactly 250 kg.
  // Neither saving nor rebuilding may take that view as input.
  await tap('[name=weight-unit][value=kg]');await enter('rider-mass','250');
  const boundary=await estimate();
  await tap('[name=weight-unit][value=lb]');await tap('#rider-save');
  assert.equal((await stored()).mass,'250');assert.equal(await estimate(),boundary);
  const valid=await stored();
  // 30 lb is invalid, but the same text treated as kg would be valid.
  await enter('rider-mass','30');await tap('[name=weight-unit][value=kg]');await tap('#rider-save');
  assert.equal(await value('rider-mass'),'30');
  assert.equal(await b.js(`document.querySelector('[name=weight-unit]:checked').value`),'lb');
  assert.equal(await b.js(`document.getElementById('rider-mass').getAttribute('aria-invalid')`),'true');
  assert.deepEqual(await stored(),valid);
  await b.js(`document.getElementById('rider-mass').focus();document.getElementById('rider-mass').select()`);
  await key('Backspace','Backspace',8);
  await tap('[name=weight-unit][value=kg]');await tap('#rider-save');
  assert.equal(await value('rider-mass'),'');
  assert.equal(await b.js(`document.getElementById('play').disabled`),true);
  assert.deepEqual(await stored(),valid);
  await tap('#rider-reset');
  assert.deepEqual(await stored(),{...legacy,mass:'75',ftp:'220',enteredUnit:'kg',unit:'kg'});
  assert.deepEqual(b.exceptions,[]);
});
