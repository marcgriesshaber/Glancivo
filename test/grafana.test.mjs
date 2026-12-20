import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {readGrafana} from '../src/grafana.mjs';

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
