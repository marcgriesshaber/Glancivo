import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createSources} from '../src/sources.mjs';
import {configuredMetrics,metricKeys} from '../src/grafana.mjs';

const settle = () => new Promise(resolve=>setImmediate(resolve));
function state(t) {
  const dir=mkdtempSync(join(tmpdir(),'grafana-instances-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('exact wire pool and strict collection validation',()=>{
  assert.equal(metricKeys,'QXYZefjkquwy0123456789');
  for(const metrics of [[],null,{A:{uid:'p',query:'up'}},{QX:{uid:'p',query:'up'}},{Q:{uid:'p'}},{Q:{uid:'p',query:'up',extra:'x'}}]) {
    assert.throws(()=>configuredMetrics({metrics}));
  }
  assert.deepEqual(configuredMetrics({uid:'p',query:'up',metrics:{}}),{});
});
test('all instances keep independent data/history through page reorder, deletion, edit and restart',async t=>{
  const stateDirectory=state(t), path=join(stateDirectory,'source-grafana.json');
  let now=0, sample=0;
  const metrics=Object.fromEntries([...metricKeys].map((k,i)=>[k,{uid:'p',query:String(i+1),name:`Panel ${i+1}`,unit:'n'}]));
  const read=async c=>Object.fromEntries([['G',{value:'0'}],...Object.entries(configuredMetrics(c)).map(([k,m])=>[k,{value:String(Number(m.query)*(sample+1)),chart:'',note:''}])]);
  const options={stateDirectory,clock:()=>now,readers:{grafana:read}};
  let sources=createSources(options);
  assert.ok(await sources.change({id:'grafana',config:{url:'https://fixture.invalid',metrics}}));
  assert.equal(sources.availableKeys(),'G'+metricKeys);
  sample=1; now=60001;
  sources.snapshot(metricKeys); await settle();
  const reversed=[...metricKeys].reverse().join('');
  const snapshot=sources.snapshot(reversed);
  for(const [i,k] of [...metricKeys].entries()) {
    assert.equal(snapshot[k].value,String((i+1)*2));
    assert.equal(snapshot[k].chart,'59');
    assert.equal(snapshot[k].note,`Low ${i+1}   High ${(i+1)*2}`);
  }
  await sources.metric({id:'grafana',action:'clear',key:'f'});
  assert.equal(sources.metrics().f,undefined);
  assert.ok(!sources.availableKeys().includes('f'));
  assert.equal(sources.snapshot('f').f.value,'--');
  await sources.metric({id:'grafana',action:'save',key:'Q',metric:{uid:'p',query:'101',name:'Changed'}});
  assert.equal(sources.snapshot('Q').Q.value,'202');
  assert.equal(sources.snapshot('Q').Q.chart,'');
  assert.equal(sources.snapshot('y').y.note,'Low 12   High 24');
  const stored=JSON.parse(readFileSync(path,'utf8'));
  assert.deepEqual(Object.keys(stored).sort(),['metrics','url']);
  stored.metrics=Object.fromEntries(Object.entries(stored.metrics).reverse());
  writeFileSync(path,JSON.stringify(stored));
  sources=createSources(options); sources.status(); await settle();
  assert.equal(sources.status().grafana,'connected');
  assert.equal(sources.metrics().f,undefined);
  for(const [k,m] of Object.entries(stored.metrics)) assert.equal(sources.snapshot(k)[k].value,String(Number(m.query)*2));
  assert.equal(sources.snapshot('y').y.chart,'');
});
test('legacy configuration stays readable and migrates only on successful edit',async t=>{
  const stateDirectory=state(t), path=join(stateDirectory,'source-grafana.json');
  const legacy={url:'https://fixture.invalid',uid:'p',query:'1',uid4:'p',query4:'4'};
  writeFileSync(path,JSON.stringify(legacy));
  const sources=createSources({stateDirectory,readers:{grafana:async c=>Object.fromEntries(Object.entries(configuredMetrics(c)).map(([k,m])=>[k,{value:m.query}]))}});
  sources.status(); await settle();
  assert.deepEqual(Object.keys(sources.metrics()),['Q','Z']);
  await sources.metric({id:'grafana',action:'preview',key:'e',metric:{uid:'p',query:'5'}});
  assert.deepEqual(JSON.parse(readFileSync(path,'utf8')),legacy);
  await sources.metric({id:'grafana',action:'clear',key:'Q'});
  const saved=JSON.parse(readFileSync(path,'utf8'));
  assert.deepEqual(Object.keys(saved).sort(),['metrics','url']);
  assert.deepEqual(Object.keys(saved.metrics),['Z']);
});

test('real Grafana reader requests 22 distinct queries with at most four requests in flight',async t=>{
  const {default:http}=await import('node:http');
  const {EventEmitter}=await import('node:events');
  const {readGrafana}=await import('../src/grafana.mjs');
  let active=0,peak=0;
  const seen=[];
  t.mock.method(http,'get',(url,options,callback)=>{
    const request=new EventEmitter();
    const query=url.searchParams.get('query');
    assert.equal(options.headers.Authorization,'Bearer fixture-only');
    seen.push(query); peak=Math.max(peak,++active);
    setImmediate(()=>{
      const response=new EventEmitter();
      response.statusCode=200; response.headers={};
      callback(response);
      response.emit('data',Buffer.from(JSON.stringify({status:'success',data:{resultType:'scalar',result:[123,String(Number(query)*13)]}})));
      active--; response.emit('end');
    });
    return request;
  });
  const metrics=Object.fromEntries([...metricKeys].map((k,i)=>[k,{uid:`p${i}`,query:String(i+1)}]));
  const result=await readGrafana({url:'http://127.0.0.1',token:'fixture-only',metrics},{includeAlerts:false});
  assert.equal(peak,4);
  assert.equal(new Set(seen).size,22);
  for(const [i,k] of [...metricKeys].entries()) assert.equal(result[k].value,String((i+1)*13));
});
