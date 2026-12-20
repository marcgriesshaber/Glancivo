import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {setImmediate as tick} from 'node:timers/promises';
import {createSources} from '../src/sources.mjs';
import {displaySettings,settingsProof} from '../src/display-settings.mjs';

function state(t) {
  const stateDirectory=mkdtempSync(join(tmpdir(),'meter-test-'));
  t.after(()=>rmSync(stateDirectory,{recursive:true,force:true}));
  return stateDirectory;
}
test('account credentials stay local, one read per interval, failures go stale and removal wins races',async t=>{
  let now=0,calls=0,resolve;
  const stateDirectory=state(t);
  const config={url:'https://example.invalid/status',token:'fixture-secret'};
  const options={stateDirectory,clock:()=>now,readers:{agents:async c=>{
    calls++;assert.deepEqual(c,config);
    if (calls===3) throw Error('unavailable');
    if (calls===4) return new Promise(r=>{resolve=r;});
    return {E:{value:'4'}};
  }}};
  let s=createSources(options);
  assert.equal(await s.change({id:'agents',config}),true);
  assert.equal(s.status().agents,'connected');
  assert.doesNotMatch(JSON.stringify([s.status(),s.snapshot('E')]),/secret|example/);
  if(process.platform!=='win32') assert.equal(statSync(join(stateDirectory,'source-agents.json')).mode&0o777,0o600);
  s=createSources(options);s.snapshot('rb');assert.equal(calls,1);
  s.snapshot('E');s.snapshot('E');await tick();assert.equal(calls,2);
  now+=10001;s.snapshot('E');await tick();assert.equal(s.status().agents,'error');
  assert.equal(s.snapshot('E').E.stale,true);assert.equal(calls,3);
  now+=10001;s.snapshot('E');await s.change({id:'agents',disconnect:true});resolve({E:{value:'3'}});await tick();
  assert.equal(s.status().agents,'off');assert.deepEqual(readdirSync(stateDirectory),[]);
  assert.equal(s.snapshot('E').E.value,'--');
});
test('no files for invalid, unavailable or unrecognized sources; empty optional inputs omitted',async t=>{
  const s=createSources({stateDirectory:state(t),readers:{trello:async()=>({U:{value:'--'}}),azure:async c=>({N:{value:Object.keys(c).length?'--':'0'}})}});
  assert.equal(await s.change({id:'../test',config:{}}),false);
  await assert.rejects(s.change({id:'aws',config:{secret:'x'}}));
  assert.equal(await s.change({id:'trello',config:{feed:'bad'}}),false);
  assert.equal(await s.change({id:'azure',config:{subscription:'',budget:''}}),true);
  assert.equal(s.snapshot('N').N.value,'0');
});
test('Grafana validates a supplied query even when alerts work',async t=>{
  const s=createSources({stateDirectory:state(t),readers:{grafana:async()=>({G:{value:'0'}})}});
  assert.equal(await s.change({id:'grafana',config:{url:'https://example.invalid/',uid:'test',query:'invalid'}}),false);
  assert.equal(s.status().grafana,'off');
});
test('Grafana preview is transient; edits survive restart without exposing credentials',async t=>{
  const stateDirectory=state(t), id='grafana', key='X';
  const s=createSources({stateDirectory,readers:{grafana:async c=>({G:{value:'0'},...(c.query==='up'?{Q:{value:'1'}}:{})})}});
  assert.ok(await s.change({id,config:{url:'https://example.invalid/',token:'private'}}));
  const metric={uid:'prom',name:'Health',unit:'',query:'up'};
  assert.deepEqual(await s.metric({id,key,metric,action:'preview'}),{value:'1'});
  assert.deepEqual(s.metrics(),{});
  await s.metric({id,key,metric,action:'save'});
  await assert.rejects(s.metric({id,key,metric:{...metric,query:'invalid'},action:'save'}));
  assert.deepEqual(createSources({stateDirectory}).metrics(),{X:metric});
  await s.metric({id,key,action:'clear'});
  assert.deepEqual(createSources({stateDirectory}).metrics(),{});
});
test('only connected additions, encrypted unused slots and disconnect before command delivery',async t=>{
  const key='fixture',nonce='ab'.repeat(16),id='cd'.repeat(8);
  const s=createSources({stateDirectory:state(t),readers:{grafana:async c=>c.query ?
    {Q:{value:c.query==='up'?'1':'45',label:c.name}} : {G:{value:'0'}}}});
  const panels=displaySettings(key,Date.now,{snapshot:()=>({state:'off'})},(_,pages)=>s.snapshot(pages),s.availableKeys,s.metrics);
  function poll(pages='rb') {
    const text=`${id}:65:0:1:64:1:2:-:1:idle:${pages}:np0|0|-|r|0-0-1-5-0-0-0-0-0-10|9`;
    return panels.report(nonce,text,settingsProof(key,'report',nonce,text));
  }
  poll();
  for(const k of 'EIJLGQUVNOXYZ') assert.equal(panels.enqueue(id,'pages-r'+k),403);
  assert.ok(await s.change({id:'grafana',config:{url:'https://example.invalid/'}}));
  assert.equal(panels.enqueue(id,'pages-rX'),403);
  for(const [key,query,name] of [['Q','up','Health'],['X','cpu','Load']])
    await s.metric({id:'grafana',action:'save',key,metric:{uid:'prom',name,query}});
  assert.equal(s.availableKeys(),'GQX');
  assert.equal(s.snapshot('QX').Q.value,'1');
  assert.equal(s.snapshot('QX').X.value,'45');
  const sealed=poll()['X-Meter-Widgets'];
  assert.match(sealed,/^!/);
  if(process.env.METER_PRIVATE_DECODER) {
    const d=spawnSync(process.env.METER_PRIVATE_DECODER,[sealed,key,nonce,'widgets'],{encoding:'utf8'});
    assert.equal(d.status,0); assert.equal(d.stdout.trim(),'@GQX|QHealth|XLoad:0');
  }
  assert.equal(panels.enqueue(id,'pages-rQX'),202);
  await s.change({id:'grafana',disconnect:true});
  assert.equal(poll()['X-Meter-Command'],undefined);
  assert.equal(panels.list()[0].pending,null);
  poll('rbQX');
  assert.equal(panels.enqueue(id,'pages-Xr'),202);
  assert.match(poll('rbQX')['X-Meter-Command'],/:pages-Xr$/);
});
test('v9 transports a full lineup, including independent numeric metric IDs, without leaking unused values',()=>{
  const key='fixture',nonce='ab'.repeat(16),id='cd'.repeat(8);
  const metrics='QXYZefjkquwy0123456789',all='rbpviahmngctoldxFBHRPMCSATzDWKEIJLGUVNO'+metrics;
  const tiles=Object.fromEntries([...metrics].map((k,i)=>[k,{label:`Series ${i}`,value:String(i),detail:'ms',chart:'1234'}]));
  const panels=displaySettings(key,Date.now,{snapshot:()=>({state:'off'})},()=>tiles,()=>metrics+'EIJLGUVNO');
  function poll(pages,v,active='r') {
    const text=`${id}:65:0:1:64:1:2:-:1:idle:${pages}:np0|0|-|${active}|0-0-1-5-0-0-0-0-0-10|${v}`;
    return panels.report(nonce,text,settingsProof(key,'report',nonce,text));
  }
  poll('rb',8);
  assert.equal(panels.enqueue(id,'pages-re'),400);
  assert.equal(poll('r0',8),undefined);
  assert.equal(poll('rb',8,'0'),undefined);
  poll('rb',9);
  assert.equal(panels.list()[0].widgets,9);
  assert.equal(panels.enqueue(id,'pages-'+all),202);
  assert.ok(poll('rb',9)['X-Meter-Command'].endsWith('pages-'+all));
  for(const [i,k] of [...metrics].entries()) {
    const sealed=poll(all,9,k)['X-Meter-Widgets'];
    assert.match(sealed,/^!/);assert.ok(sealed.length<1024);
    if (!process.env.METER_PRIVATE_DECODER) continue;
    const d=spawnSync(process.env.METER_PRIVATE_DECODER,[sealed,key,nonce,'widgets'],{encoding:'utf8'});
    assert.equal(d.status,0);
    assert.ok(d.stdout.startsWith(`@${metrics}EIJLGUVNO:0~${k}|0|${i}|Series ${i}|ms||1234`));
    if (!process.env.METER_TEST_SIMULATOR) continue;
    const p=spawnSync(process.env.METER_TEST_SIMULATOR,['--settings-stdin'],{encoding:'utf8',env:{...process.env,SDL_VIDEODRIVER:'dummy'},input:`pages-${all}\nwidgets-in ${d.stdout.split(':')[1]}\n`});
    assert.equal(p.status,0);assert.ok(p.stdout.includes(all),p.stdout);assert.match(p.stdout,/^accepted$/m);
  }
});
test('signed version 7/8 gates private pages even without GitHub',()=>{
  const key='fixture',nonce='ab'.repeat(16),id='cd'.repeat(8),keys='EIJLGQUVNOXYZ';
  const all='rbpviahmngctoldxFBHRPMCSATzDWK'+keys;
  const panels=displaySettings(key,Date.now,{snapshot:()=>({state:'off'})},()=>Object.fromEntries([...keys].map(k=>[k,{value:'7',label:'Private'}])),()=>keys);
  function poll(pages,v,active='r') {
    const text=`${id}:65:0:1:64:1:2:-:1:idle:${pages}:np0|0|-|${active}|0-0-1-5-0-0-0-0-0-10|${v}`;
    return panels.report(nonce,text,settingsProof(key,'report',nonce,text));
  }
  poll('rb',6);assert.equal(panels.enqueue(id,'pages-rE'),400);assert.equal(poll('rE',6),undefined);
  assert.ok(poll('rQ',7));assert.equal(panels.enqueue(id,'pages-rX'),400);assert.equal(poll('rX',7),undefined);
  poll('rb',8);assert.equal(panels.enqueue(id,'pages-'+all),202);assert.equal(panels.list()[0].widgets,8);
  assert.ok(poll(all,8));
  for(const k of keys) {
    const sealed=poll('r'+k,8,k)['X-Meter-Widgets'];assert.match(sealed,/^!/);assert.doesNotMatch(sealed,/Private/);
    if (!process.env.METER_PRIVATE_DECODER) continue;
    const d=spawnSync(process.env.METER_PRIVATE_DECODER,[sealed,key,nonce,'widgets'],{encoding:'utf8'});
    assert.equal(d.status,0);assert.ok(d.stdout.includes(`${k}|0|7|Private`));
    if (!process.env.METER_TEST_SIMULATOR) continue;
    const p=spawnSync(process.env.METER_TEST_SIMULATOR,['--settings-stdin'],{encoding:'utf8',env:{...process.env,SDL_VIDEODRIVER:'dummy'},input:`pages-${all}\nwidgets-in ${d.stdout}\n`});
    assert.equal(p.status,0);assert.ok(p.stdout.includes(all),p.stdout);assert.match(p.stdout,/^accepted$/m);
  }
});
