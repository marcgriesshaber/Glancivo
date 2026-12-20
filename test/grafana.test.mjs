import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {readGrafana, listGrafana, listGrafanaMetrics} from '../src/grafana.mjs';
import {createSources} from '../src/sources.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

async function fixture(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  return `http://127.0.0.1:${server.address().port}/grafana/subpath/`;
}
const json = (res, data) => res.end(JSON.stringify(data));
const metric = (value = '12.5') => ({status: 'success', data: {resultType: 'vector', result: [{value: [123, value]}]}});
function limits(result) {
  for (const w of Object.values(result)) {
    assert.deepEqual(Object.keys(w), ['value', 'label', 'detail', 'note', 'chart']);
    for (const [k, max] of Object.entries({value:12,label:26,detail:28,note:28,chart:84})) {
      assert.equal(typeof w[k], 'string'); assert.ok(w[k].length <= max);
      assert.match(w[k], k === 'chart' ? /^[0-9]*$/ : /^[ -~]*$/);
    }
  }
}
test('GET only, bearer on loopback, subpaths, encoded independent query and bounded widgets', async t => {
  const seen = [];
  const url = await fixture(t, (req, res) => {
    seen.push(new URL(req.url, 'http://fixture'));
    assert.equal(req.method, 'GET'); assert.equal(req.headers.authorization, 'Bearer fixture-only');
    if (req.url.includes('alertmanager')) json(res, [
      {status:{state:'active'},labels:{alertname:'Never expose me'}},
      {status:{state:'suppressed'}}, {status:{state:'unprocessed'}},
    ]);
    else json(res, metric());
  });
  const query = 'sum(rate(requests_total{path="/a&b"}[5m]))';
  const result = await readGrafana({url, token:'fixture-only', uid:'prom-1', query, unit:'réq/s\n|~'+'x'.repeat(60)});
  assert.deepEqual(Object.keys(result).sort(), ['G','Q']);
  assert.equal(result.G.value, '1'); assert.equal(result.Q.value, '12.5'); limits(result);
  assert.equal(seen[0].pathname, '/grafana/subpath/api/alertmanager/grafana/api/v2/alerts');
  assert.equal(seen[1].pathname, '/grafana/subpath/api/datasources/proxy/uid/prom-1/api/v1/query');
  assert.equal(seen[1].searchParams.get('query'), query);
  assert.doesNotMatch(JSON.stringify(result), /Never expose/);
});
test('alerts only, anonymous access, zero is real data', async t => {
  let calls = 0;
  const url = await fixture(t, (req,res) => {
    calls++; assert.equal(req.headers.authorization, undefined); json(res, []);
  });
  const result = await readGrafana({url: url.slice(0,-1)});
  assert.equal(result.G.value, '0'); assert.equal(calls, 1); limits(result);
});
test('permission errors stay independent in both directions', async t => {
  let denyAlerts = true;
  const url = await fixture(t, (req,res) => {
    const alert = req.url.includes('alertmanager');
    if (alert === denyAlerts) { res.writeHead(403); res.end('secret error'); }
    else json(res, alert ? [] : metric('0'));
  });
  const opts = {url, uid:'prom', query:'up'};
  assert.deepEqual(Object.keys(await readGrafana(opts)), ['Q']);
  denyAlerts = false;
  assert.deepEqual(Object.keys(await readGrafana(opts)), ['G']);
});
test('redirects are not followed or given credentials', async t => {
  let leaked = 0;
  const target = await fixture(t, (_req,res) => { leaked++; res.end('[]'); });
  const url = await fixture(t, (_req,res) => {res.writeHead(302,{Location:target}); res.end();});
  assert.deepEqual(await readGrafana({url,token:'fixture-only',uid:'p',query:'up'}), {});
  assert.equal(leaked, 0);
});
test('invalid schemas, nonfinite, empty and multiple series are unavailable', async t => {
  let payload;
  const url = await fixture(t, (_req,res) => json(res,payload));
  for (payload of [null, {}, {status:'error'}, metric('NaN'), metric('Infinity'), metric('1e999'),
    {status:'success',data:{resultType:'vector',result:[]}},
    {status:'success',data:{resultType:'vector',result:[{value:[1,'1']},{value:[1,'2']}]}}]) {
    assert.deepEqual(await readGrafana({url,uid:'p',query:'up'}), {});
  }
  payload = {status:'success',data:{resultType:'scalar',result:[123,'-1.234567890123e200']}};
  const result = await readGrafana({url,uid:'p',query:'up'});
  assert.equal(result.Q.value,'-1.2346e+200'); limits(result);
});
test('body limits, invalid JSON and stalled body are bounded', async t => {
  let mode = 'size';
  const url = await fixture(t, (_req,res) => {
    if (mode === 'size') res.end(' '.repeat(1024*1024+1));
    else if (mode === 'header') {res.writeHead(200, {'Content-Length':1024*1024+1}); res.end();}
    else if (mode === 'json') res.end('{');
    else {res.writeHead(200); res.write('[');}
  });
  for (mode of ['size','header','json','stall']) {
    const start = Date.now();
    assert.deepEqual(await readGrafana({url}), {});
    assert.ok(Date.now()-start < 6500);
  }
});
test('reject unsafe configuration without sending requests', async () => {
  for (const opts of [{}, {url:'ftp://localhost'}, {url:'http://u:p@localhost'},
    {url:'http://localhost/?token=x'}, {url:'https://example.com/#fragment'},
    {url:'http://8.8.8.8'}, {url:'http://192.168.1.1',token:'fixture-only'},
    {url:'http://localhost',token:'bad\nheader'}, {url:'http://localhost',uid:'..',query:'up'},
    {url:'http://localhost',query:'up'}, {url:'http://localhost',unit:1}]) {
    await assert.rejects(readGrafana(opts), /Invalid Grafana|HTTP requires/);
  }
});

test('four independent slots use one connection configuration and user-facing fields', async t => {
  const seen = [];
  const url = await fixture(t, (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer fixture-only');
    const path = new URL(req.url, 'http://fixture');
    seen.push(path);
    if (path.pathname.includes('alertmanager')) return json(res, [
      {status:{state:'active'},labels:{severity:'critical',alertname:'sensitive'}},
      {status:{state:'active'},labels:{severity:'warning'}},
      {status:{state:'suppressed'},labels:{severity:'critical'}},
    ]);
    if (path.searchParams.get('query') === 'bad') { res.writeHead(403); return res.end('fixture-only'); }
    json(res, metric('42'));
  });
  const config = {url, token:'fixture-only', uid:'p1',query:'up',name:'CPU usage',unit:'percent',
    uid2:'p2',query2:'bad', uid3:'p3',query3:'sum(up)',name3:'é'.repeat(30),unit3:'x'.repeat(30),
    uid4:'p4',query4:'up',name4:'fixture-only'};
  const result = await readGrafana(config);
  assert.deepEqual(Object.keys(result).sort(), ['G','Q','Y','Z']);
  assert.deepEqual(result.G, {value:'2',label:'',detail:'1 critical',note:'1 warning',chart:''});
  assert.deepEqual(result.Q, {value:'42',label:'CPU usage',detail:'percent',note:'',chart:''});
  assert.equal(result.Y.label, 'e'.repeat(20)); assert.equal(result.Y.detail, 'x'.repeat(10));
  assert.equal(result.Z.label, 'Metric 4');
  assert.equal(seen.length, 5); limits(result);
  assert.doesNotMatch(JSON.stringify(result), /sensitive|fixture-only/);
  const all = await readGrafana({...config, query2:'up'});
  assert.deepEqual(Object.keys(all).sort(), ['G','Q','X','Y','Z']);
  assert.equal(all.X.label, 'Metric 2');
});
test('sparse slots and missing severity do not invent extra fields', async t => {
  const url = await fixture(t, (req,res) => json(res, req.url.includes('alertmanager') ? [] : metric('0')));
  const result = await readGrafana({url,uid2:'p',query2:'up'});
  assert.deepEqual(Object.keys(result).sort(), ['G','X']);
  assert.equal(result.X.label, 'Metric 2'); assert.equal(result.X.note, '');
  assert.equal(result.G.label, ''); assert.equal(result.G.detail, ''); assert.equal(result.G.note, '');
  for (const extra of [{uid4:'p'}, {query3:'up'}, {name2:123}, {unit4:null}, {uid2:'..',query2:'up'}]) {
    await assert.rejects(readGrafana({url,...extra}), /Invalid Grafana/);
  }
});
test('datasource discovery uses authenticated subpath transport and returns only uid and name', async t => {
  let mode = 'ok';
  const url = await fixture(t, (req,res) => {
    assert.equal(req.method, 'GET'); assert.equal(req.headers.authorization, 'Bearer fixture-only');
    assert.equal(req.url, '/grafana/subpath/api/datasources');
    if (mode === 'deny') {res.writeHead(401); return res.end('fixture-only');}
    if (mode === 'invalid') return json(res, {});
    json(res, [
      {type:'prometheus',uid:'p1',name:'Primary',url:'sensitive',secureJsonData:{token:'hidden'}},
      {type:'loki',uid:'logs',name:'Logs'}, {type:'prometheus',uid:'p2',name:'Second'},
      {type:'prometheus',uid:'bad/uid',name:'Bad'}, {type:'prometheus',uid:'p3'},
      {type:'prometheus',uid:'p4',name:'fixture-only'}, null,
    ]);
  });
  const config = {url,token:'fixture-only'};
  assert.deepEqual(await listGrafana(config), [{uid:'p1',name:'Primary'},{uid:'p2',name:'Second'}]);
  for (mode of ['deny','invalid']) assert.deepEqual(await listGrafana(config), []);
  await assert.rejects(listGrafana({url:'http://u:secret@localhost'}), /Invalid Grafana URL/);
});
test('discovery rejects redirects, oversized bodies and invalid JSON', async t => {
  let mode;
  const url = await fixture(t, (_req,res) => {
    if (mode === 'redirect') {res.writeHead(302,{Location:'/other'}); res.end();}
    else if (mode === 'size') res.end(' '.repeat(1024*1024+1));
    else res.end('{');
  });
  for (mode of ['redirect','size','json']) assert.deepEqual(await listGrafana({url}), []);
});
test('Grafana transports euro units as EUR without changing the amount',async t=>{
  const url=await fixture(t,(_,res)=>json(res,metric()));
  const {Q}=await readGrafana({url,uid:'p',query:'amount',unit:'€'},{includeAlerts:false});
  assert.equal(Q.value,'12.5'); assert.equal(Q.detail,'EUR');
});
test('guided setup: metrics-only access, catalog, preview and save without alert access',async t=>{
  const stateDirectory=mkdtempSync(join(tmpdir(),'meter-catalog-'));
  t.after(()=>rmSync(stateDirectory,{recursive:true,force:true}));
  const requests=[];
  const url=await fixture(t,(req,res)=>{
    assert.equal(req.method,'GET');assert.equal(req.headers.authorization,'Bearer private');
    requests.push(req.url);
    if(req.url.includes('alertmanager')) {res.writeHead(403);return res.end();}
    if(req.url.endsWith('/api/datasources'))return json(res,[{type:'prometheus',uid:'p',name:'Lab'}]);
    if(req.url.endsWith('/label/__name__/values'))return json(res,{status:'success',data:['up','invalid name','up','<html>','private','cpu_total',null]});
    return json(res,metric('2'));
  });
  const s=createSources({stateDirectory}), id='grafana', key='Q';
  assert.ok(await s.change({id,config:{url,token:'private'}}));
  const m={uid:'p',query:'sum(up)',name:'Available targets',unit:'nodes'};
  assert.deepEqual(await s.metric({id,action:'catalog',metric:{uid:'p'}}),{metrics:['cpu_total','up']});
  assert.equal(requests.at(-1),'/grafana/subpath/api/datasources/proxy/uid/p/api/v1/label/__name__/values');
  for(const uid of ['../foo','a/b','a?x','',null])await assert.rejects(listGrafanaMetrics({url},uid));
  for(const action of ['preview','save'])assert.deepEqual(await s.metric({id,action,metric:m,key}),{value:'2'});
  assert.deepEqual(s.metrics(),{Q:m});assert.equal(requests.filter(p=>p.includes('alertmanager')).length,1);
  await s.change({id,disconnect:true});await assert.rejects(s.metric({id,action:'catalog',metric:m}));
});

test('dynamic collection queries every instance with bounded concurrency and independent failures',async t=>{
  const {metricKeys}=await import('../src/grafana.mjs');
  let active=0, peak=0;
  const seen=[];
  const url=await fixture(t,(req,res)=>{
    const path=new URL(req.url,'http://fixture');
    const query=path.searchParams.get('query');
    seen.push(query); active++; peak=Math.max(peak,active);
    setTimeout(()=>{
      active--;
      if(query==='7') {res.writeHead(403);res.end();}
      else json(res,metric(String(Number(query)*11)));
    },10);
  });
  const metrics=Object.fromEntries([...metricKeys].map((k,i)=>[k,{uid:`p${i}`,query:String(i+1)}]));
  const result=await readGrafana({url,metrics},{includeAlerts:false});
  assert.equal(seen.length,metricKeys.length);
  assert.equal(new Set(seen).size,metricKeys.length);
  assert.ok(peak>1 && peak<=4);
  for(const [i,k] of [...metricKeys].entries()) {
    if(i===6) assert.equal(result[k],undefined);
    else assert.equal(result[k].value,String((i+1)*11));
  }
  limits(result);
});
