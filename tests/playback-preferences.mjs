import test from 'node:test';
import assert from 'node:assert/strict';
import { playbackPreferences, playbackKey, defaultPlayback, routeGroups, routeChoice, preferredRoute } from '../js/playback-preferences.mjs';

const storage = () => {
  const values = new Map([['private','untouched']]);
  return {values,getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
};
test('independent Long and Standard survive all groups, sole warmup, player choice and reload',()=>{
  const store=storage(),preferences=playbackPreferences(()=>store);
  let state=preferences.read().value;
  assert.equal(state.route,'rwgps-57873019');
  for (const variant of ['Long','Standard']) {
    state=routeChoice(state,routeGroups[2][variant==='Long'?1:0],true);
    for (const group of [...routeGroups,routeGroups[2]]) {
      state=routeChoice(state,preferredRoute(group,state.variant),true);
      assert.equal(state.variant,variant);
      assert.equal(state.route,group[variant==='Long'&&group.length>1?1:0]);
      assert.equal(preferences.save(state).ok,true);
      state=preferences.read().value;
    }
  }
  assert.equal(store.values.get('private'),'untouched');
});
test('rider save, reload, reset and invalid drafts never overwrite valid values',()=>{
  const store=storage(),preferences=playbackPreferences(()=>store);
  const state={...defaultPlayback(),mass:'83.5',ftp:'265'};
  assert.equal(preferences.save(state).ok,true);
  assert.deepEqual(preferences.read().value,state);
  for(const [mass,ftp] of [['bad','265'],['-2','265'],['83','0'],['','265'],['83','1e9']]) {
    assert.equal(preferences.save({...state,mass,ftp}).ok,false);
    assert.deepEqual(preferences.read().value,state);
  }
  assert.equal(preferences.save({...state,mass:'75',ftp:'220'}).ok,true);
  assert.equal(preferences.read().value.mass,'75');
  assert.equal(store.values.get('private'),'untouched');
});
test('corrupt, unknown routes, unsupported schema, denied storage and quota failures are explicit',()=>{
  const store=storage(),preferences=playbackPreferences(()=>store);
  for(const raw of ['{','null',JSON.stringify({...defaultPlayback(),schema:2}),
    JSON.stringify({...defaultPlayback(),route:'private-ride'}),JSON.stringify({...defaultPlayback(),variant:'Auto'})]) {
    store.setItem(playbackKey,raw);
    assert.deepEqual(preferences.read().value,defaultPlayback());
    assert.match(preferences.read().notice,/unavailable/);
    assert.equal(store.getItem(playbackKey),raw,'Reads do not repair storage');
  }
  const denied=playbackPreferences(()=>{throw new DOMException('Denied','SecurityError');});
  assert.match(denied.read().notice,/unavailable/);
  assert.equal(denied.save(defaultPlayback()).ok,false);
  const quota=playbackPreferences(()=>({setItem(){throw new DOMException('Full','QuotaExceededError');}}));
  assert.match(quota.save(defaultPlayback()).notice,/Could not save/);
});

test('unitless schema 1 profiles read as kg without rewriting storage',()=>{
  const store=storage(),preferences=playbackPreferences(()=>store);
  const legacy={schema:1,mass:'82.125',ftp:'243',route:routeGroups[1][0],variant:'Standard'};
  const raw=JSON.stringify(legacy);
  store.setItem(playbackKey,raw);
  assert.deepEqual(preferences.read(),{value:{...legacy,enteredUnit:'kg',unit:'kg'},notice:''});
  assert.equal(store.getItem(playbackKey),raw);
});

test('equivalent kg and lb entries validate; display unit changes preserve the exact entry',()=>{
  const store=storage(),preferences=playbackPreferences(()=>store);
  for (const [mass,enteredUnit] of [['136.0777110000','kg'],['300.0000000','lb']]) {
    let state={...defaultPlayback(),mass,enteredUnit,ftp:'255',variant:'Standard',route:routeGroups[2][0]};
    for (const unit of ['lb','kg','lb']) {
      state={...state,unit};
      assert.equal(preferences.save(state).ok,true);
      const read=preferences.read();
      assert.deepEqual(read,{value:state,notice:''});
      state=read.value;
    }
  }
  assert.equal(preferences.save({...defaultPlayback(),mass:'300'}).ok,false);
  assert.equal(preferences.save({...defaultPlayback(),mass:'30',enteredUnit:'lb'}).ok,false);
});

test('invalid or incomplete explicit units are not interpreted as legacy kg',()=>{
  const store=storage(),preferences=playbackPreferences(()=>store);
  const state=defaultPlayback();
  for (const key of ['enteredUnit','unit']) {
    for (const bad of [null,'','stone',undefined]) {
      const draft={...state,[key]:bad};
      assert.equal(preferences.save(state).ok,true);
      assert.equal(preferences.save(draft).ok,false);
      assert.deepEqual(preferences.read().value,state);
      const raw=JSON.stringify(draft);
      store.setItem(playbackKey,raw);
      assert.match(preferences.read().notice,/unavailable/);
      assert.equal(store.getItem(playbackKey),raw);
    }
  }
});
