import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawnSync} from 'node:child_process';
import {readAgents} from '../src/agents.mjs';
const data = extra => ({version:1, observedAt:new Date().toISOString(), active:2, waiting:1, completed:3, activity:4, ...extra});

test('real loopback HTTP JSON integration, redirects rejected, bounded output', async t => {
  const server = createServer((req, res) => {
    if (req.url === '/redirect') {res.writeHead(302,{Location:'/ok'});res.end();return;}
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(data()));
  });
  try {
    await new Promise((resolve,reject) => {server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  } catch (e) { if (['EPERM','EACCES'].includes(e.code)) {t.skip('Sandbox prohibits sockets');return;} throw e; }
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url=`http://127.0.0.1:${server.address().port}`;
  const result=await readAgents({url:url+'/ok'});
  assert.equal(result.E.value,'2');assert.equal(result.I.value,'1');assert.equal(result.J.value,'3');assert.equal(result.L.value,'4');
  for(const w of Object.values(result)) for(const [k,n] of Object.entries({value:12,label:26,detail:28,note:28,chart:84})) {
    assert.ok(w[k].length<=n);assert.match(w[k],/^[ -~]*$/);
  }
  assert.equal((await readAgents({url:url+'/redirect'})).E.value,'--');
});

test('same origin authorization only, numeric aggregation, deduplication and no endpoint text',async t=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
  const calls=[];
  globalThis.fetch=async(u,o)=>{
    calls.push([String(u),o]);
    return Response.json(data({private:'must not appear'}));
  };
  const url='https://one.example/status\nhttps://one.example/other\nhttps://two.example/status\nhttps://one.example/status';
  const result=await readAgents({url,token:'fixture-only'});
  assert.equal(calls.length,3);assert.equal(result.E.value,'6');
  assert.equal(calls[0][1].headers.Authorization,'Bearer fixture-only');
  assert.equal(calls[1][1].headers.Authorization,'Bearer fixture-only');
  assert.equal(calls[2][1].headers.Authorization,undefined);
  assert.ok(calls.every(([,o])=>o.method==='GET' && o.redirect==='error' && o.signal));
  assert.doesNotMatch(JSON.stringify(result),/fixture|private|example/);
});

test('reject unsafe configuration before any network access',async t=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
  globalThis.fetch=()=>{throw Error('Network must not run');};
  for (const url of ['http://remote.example/status','https://user:secret@example.com/status','file:///etc/passwd','https://example.com/?token=secret','https://example.com/#secret','https://ok.example\ninvalid',Array(17).fill(0).map((_,i)=>`https://host${i}.example`).join('\n')]) {
    assert.equal((await readAgents({url})).E.value,'--');
  }
  assert.equal((await readAgents({url:'https://example.com',token:'bad\nheader'})).E.value,'--');
  assert.equal((await readAgents()).E.value,'--');
});

test('missing, stale, invalid, oversized and failed sources never invent zero or publish partial totals',async t=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
  for(const invalid of [{},data({version:2}),data({active:-1}),data({waiting:1.5}),data({completed:'3'}),data({observedAt:'bad'}),data({observedAt:new Date(Date.now()-121000).toISOString()}),data({observedAt:new Date(Date.now()+60000).toISOString()})]) {
    globalThis.fetch=async()=>Response.json(invalid);
    assert.equal((await readAgents({url:'https://example.com'})).E.value,'--');
  }
  globalThis.fetch=async()=>new Response(null,{status:302,headers:{Location:'https://other.example'}});
  assert.equal((await readAgents({url:'https://example.com'})).E.value,'--');
  globalThis.fetch=async()=>Response.json(data({padding:'x'.repeat(17000)}));
  assert.equal((await readAgents({url:'https://example.com'})).J.value,'--');
  globalThis.fetch=async u=>String(u).includes('bad')?new Response('private failure',{status:401}):Response.json(data());
  const partial=await readAgents({url:'https://good.example\nhttps://bad.example'});
  assert.equal(partial.E.value,'--');assert.equal(partial.E.detail,'1/2 sources report');
  globalThis.fetch=async()=>Response.json({version:1,observedAt:new Date().toISOString(),active:0});
  const missing=await readAgents({url:'https://example.com'});
  assert.equal(missing.E.value,'0');assert.equal(missing.I.value,'--');assert.equal(missing.J.value,'--');
  globalThis.fetch=async()=>{throw Error('secret endpoint response');};
  assert.doesNotMatch(JSON.stringify(await readAgents({url:'https://example.com'})),/secret|example/);
  globalThis.fetch=async()=>Response.json(data({active:1000000000000}));
  assert.equal((await readAgents({url:'https://example.com'})).E.value,'--');
});

test('Python exporter documented hooks and actual HTTP endpoint, without reading private stores',()=>{
  const p=spawnSync('python3',['-B','-c',`
import importlib.util, json, urllib.request
spec=importlib.util.spec_from_file_location('meter','scripts/hermes-meter.py')
m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
x=m.Meter()
assert 'active' not in x.snapshot()
x.begin(session_id='synthetic-session',user_message=object())
x.begin(session_id='synthetic-session')
assert x.snapshot()['active']==1
x.tool(result=object()); x.task(task_id='synthetic-task'); x.task(task_id='synthetic-task')
x.end(session_id='synthetic-session',completed=False,interrupted=True)
assert x.snapshot()['active']==0
assert x.snapshot()['completed']==1 and x.snapshot()['activity']==1
x.request(request_id='synthetic',prompt=object())
assert x.snapshot()['waiting']==1
x.resolved(request_id='synthetic')
assert x.snapshot()['waiting']==0
try:
    s=m.serve(x,0)
except PermissionError:
    s=None
    print('HTTP integration skipped: sandbox prohibits sockets')
try:
    if s is not None:
      with urllib.request.urlopen('http://127.0.0.1:%s/status'%s.server_port) as r:
        d=json.load(r)
        assert d['active']==0 and d['completed']==1
        assert 'synthetic' not in json.dumps(d)
finally:
    if s is not None: s.shutdown();s.server_close()
class Context:
    def __init__(self): self.hooks={}
    def register_hook(self,k,v): self.hooks[k]=v
import os
os.environ['HERMES_METER_PORT']='0'
class FakeServer:
    def shutdown(self): pass
    def server_close(self): pass
m.serve=lambda meter,port: FakeServer()
c=Context();s=m.register(c)
assert set(c.hooks)=={'pre_llm_call','on_session_end','on_session_finalize','post_tool_call','kanban_task_completed','on_human_input_request','on_human_input_resolved'}
s.shutdown();s.server_close()
`],{encoding:'utf8'});
  assert.equal(p.status,0,p.stderr);
  if(p.stdout.trim()) console.log(p.stdout.trim());
});
