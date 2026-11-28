import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export async function until(fn) {
  for (let i=0;i<100;i++) { const v = await fn(); if (v) return v; await sleep(50); }
  assert.fail(`Timed out: ${fn}`);
}

// A single bootstrap deadline, not 60 seconds per command or retry.
// Once attached/enabled, every ordinary command retains its 15-second limit.
export function browserCommandTimeout(deadline,now=performance.now()) {
  return deadline===undefined?15000:Math.max(0,deadline-now);
}

export async function startupPageTarget(cmd,{deadline=performance.now()+60000}={}) {
  // The isolated profile is launched with about:blank already. Do not create
  // a redundant tab, or attach to an arbitrary worker/extension/page.
  while(performance.now()<deadline) {
    const {targetInfos} = await cmd('Target.getTargets');
    const pages = targetInfos.filter(t => t.type === 'page' && t.url === 'about:blank');
    assert.ok(pages.length <= 1, 'Ambiguous startup about:blank page targets');
    if (pages.length) {
      assert.ok(typeof pages[0].targetId === 'string' && pages[0].targetId.length > 0,
        'Startup about:blank page has no target ID');
      return pages[0].targetId;
    }
    await sleep(Math.min(50,browserCommandTimeout(deadline)));
  }
  throw Error('Chrome bootstrap exhausted its 60 s total budget before finding about:blank');
}

export async function browser(t, onEvent = () => {}, {headless = true,diagnostic=()=>{}} = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'kotr27-test-'));
  let bootstrapDeadline=performance.now()+60000,stderr=Buffer.alloc(0);
  const chrome = spawn(process.env.CHROME || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome'),
  [...(headless ? ['--headless'] : []),'--disable-background-networking','--disable-extensions','--disable-sync',
    `--user-data-dir=${dir}`, '--remote-debugging-pipe', 'about:blank'], {stdio:['ignore','ignore','pipe','pipe','pipe']});
  chrome.stderr.on('data', data => {
    if(bootstrapDeadline!==undefined)
      stderr=Buffer.concat([stderr,data]).subarray(-8192);
    if (process.env.DEBUG_CHROME) process.stderr.write(data);
  });
  // 'close' also waits for every inherited pipe, which need not coincide
  // with the test browser's exit. Never let a stuck GPU/renderer keep a
  // fixture's after hook (and hence the next test) waiting indefinitely.
  const exited = once(chrome, 'exit');
  t.after(async () => {
    diagnostic('chrome.cleanup.begin',{pid:chrome.pid,exitCode:chrome.exitCode});
    chrome.kill();
    const force=setTimeout(()=>chrome.kill('SIGKILL'),3000);
    try { await exited;diagnostic('chrome.cleanup.exited',{pid:chrome.pid,exitCode:chrome.exitCode}); }
    finally {
      clearTimeout(force);
      for (const pipe of chrome.stdio) pipe?.destroy();
      diagnostic('chrome.cleanup.profile.begin');
      await rm(dir, {recursive:true, force:true});
      diagnostic('chrome.cleanup.done');
    }
  });
  let id = 0, sessionId, incoming = '';
  const pending = new Map(), exceptions = [];
  let disconnected;
  function disconnect() {
    disconnected=Error('Chrome DevTools pipe closed');
    for (const {reject,timer} of pending.values()) { clearTimeout(timer); reject(disconnected); }
    pending.clear();
  }
  chrome.once('exit',disconnect);
  chrome.stdio[4].once('end',disconnect);
  function dispatch(m) {
    onEvent(m, cmd);
    if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails.text);
    if (!pending.has(m.id)) return;
    const {resolve,reject,timer} = pending.get(m.id); pending.delete(m.id); clearTimeout(timer);
    if (m.error) reject(Error(m.error.message)); else resolve(m.result);
  }
  chrome.stdio[4].setEncoding('utf8').on('data', chunk => {
    incoming += chunk;
    let end;
    while ((end = incoming.indexOf('\0')) >= 0) {
      dispatch(JSON.parse(incoming.slice(0,end))); incoming = incoming.slice(end + 1);
    }
  });
  function cmd(method, params={}) {
    if (disconnected) return Promise.reject(disconnected);
    const timeout=browserCommandTimeout(bootstrapDeadline);
    if(timeout<=0)return Promise.reject(Error(`Chrome bootstrap exhausted its 60 s total budget before ${method}`));
    const limit=bootstrapDeadline===undefined?'15 s':'the remaining 60 s total bootstrap budget';
    return new Promise((resolve,reject) => {
      const key=++id;
      const timer=setTimeout(()=>{
        pending.delete(key); reject(Error(`Chrome did not answer ${method} in ${limit}`));
      },timeout);
      pending.set(key,{resolve,reject,timer}); chrome.stdio[3].write(JSON.stringify({id:key,method,params,sessionId})+'\0');
    });
  }
  async function js(expression) {
    const r = await cmd('Runtime.evaluate',{expression,returnByValue:true});
    assert.ok(!r.exceptionDetails,expression); return r.result.value;
  }
  try {
    const targetId = await startupPageTarget(cmd,{deadline:bootstrapDeadline});
    ({sessionId} = await cmd('Target.attachToTarget',{targetId,flatten:true}));
    await cmd('Runtime.enable');
    assert.ok(browserCommandTimeout(bootstrapDeadline)>0,'Chrome bootstrap exceeded its 60 s total budget');
    bootstrapDeadline=undefined;
    stderr=Buffer.alloc(0);
  } catch(error) {
    throw Error(`${error.message}\nChrome startup stderr (last 8192 bytes):\n${stderr.toString('utf8')||'(empty)'}`,{cause:error});
  }
  return {cmd, js, exceptions};
}
