import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {displaySettings,settingsProof} from '../src/display-settings.mjs';
import {createSystemMonitor} from '../src/system-monitor.mjs';

const id='ab'.repeat(8),nonce='cd'.repeat(16),secret='synthetic-key';
const keys='ahmngctoldxFBHRPMCSATz', pages='rbpvi'+keys;
function session() {
  const panels=displaySettings(secret,Date.now,{snapshot:()=>({state:'off'})},()=>Object.fromEntries([...keys].map(k=>[k,{
    value:'1|2~3\n4',label:'L'.repeat(27),detail:'D'.repeat(30),note:'N'.repeat(30),chart:'9'.repeat(84),
  }])));
  function poll(layout=pages,suffix='|z',bad=false){
    const text=`${id}:65:0:1:64:1:2:-:1:idle:${layout}:np0|0|-`+suffix;
    return panels.report(nonce,text,settingsProof(secret,'report',nonce,text+(bad?'x':'')));
  }
  return {panels,poll};
}
test('expanded orders require signed v5 capability and one usage tile',()=>{
  const {panels,poll}=session();
  assert.equal(poll(pages,'|z',true),undefined);
  assert.equal(poll(pages,''),undefined);
  assert.equal(poll('rb','')['X-Meter-Widgets'],undefined);
  assert.equal(panels.enqueue(id,'pages-'+pages),400);
  poll();assert.equal(panels.list()[0].widgets,5);
  for(const order of ['az','rr','rbX','rs','rzr']) assert.equal(panels.enqueue(id,'pages-'+order),400);
  assert.equal(panels.enqueue(id,'pages-'+pages),202);
  assert.ok(poll()['X-Meter-Command'].endsWith('pages-'+pages));
});
test('bounded authenticated batches refresh visible widget and eventually all enabled widgets',()=>{
  const {poll}=session(), seen=new Set(), lines=['pages-'+pages];
  for(let i=0;i<keys.length;i++) {
    const h=poll(), data=h['X-Meter-Widgets'];
    assert.equal(h['X-Meter-Widgets-Proof'],settingsProof(secret,'widgets',nonce,data));
    assert.ok(data.length<=730); assert.match(data,/^0~z\|0\|1-2-3-4\|/);
    for (const r of data.split('~').slice(1)) seen.add(r[0]);
    lines.push('widgets-in '+data);
  }
  assert.deepEqual(seen,new Set(keys));
  if(process.env.METER_TEST_SIMULATOR){
    lines.push('widgets-in 1~z|0|1|cpu|||','widgets-in 0~z|0|1|cpu|||1a','widgets-in 0~?|0|||||');
    const proc=spawnSync(process.env.METER_TEST_SIMULATOR,['--settings-stdin'],{encoding:'utf8',env:{...process.env,SDL_VIDEODRIVER:'dummy'},input:lines.join('\n')+'\n'});
    assert.equal(proc.status,0,proc.stderr);assert.ok(proc.stdout.includes(pages));
    assert.equal(proc.stdout.match(/^accepted$/gm)?.length,keys.length);
    assert.equal(proc.stdout.match(/^invalid$/gm)?.length,3);
  }
});
test('host monitor measures deltas, hides paths and does not infer a zero on failure',async()=>{
  let t=0;const host={cpus:()=>[{times:{idle:t*3,user:t}}],totalmem:()=>100,freemem:()=>40,homedir:()=>'/private'};
  const m=createSystemMonitor({host,now:()=>t,disk:async()=>({blocks:100,bfree:60})});
  assert.equal(m.snapshot().value,'--');await new Promise(r=>setImmediate(r));t=1000;
  const w=m.snapshot();assert.equal(w.value,'25%');assert.equal(w.chart,'254');assert.doesNotMatch(JSON.stringify(w),/private/);
  const failure=createSystemMonitor({host,disk:async()=>{throw Error('private')}});failure.snapshot();await new Promise(r=>setImmediate(r));assert.match(failure.snapshot().detail,/Disk --/);
});
