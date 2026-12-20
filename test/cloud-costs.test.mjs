import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {createCloudReader,readCloud} from '../src/cloud-costs.mjs';

// Synthetic values only; never invoke installed credential providers or live HTTPS.
const subscription='00000000-0000-0000-0000-000000000001';
const now=new Date('2026-12-20T12:34:56Z');
const azureAuth={accessToken:'synthetic-token',tokenType:'Bearer',subscription,expires_on:Math.floor(+now/1000)+3600};
const awsAuth={Version:1,AccessKeyId:'SYNTHETICACCESSKEY',SecretAccessKey:'synthetic-secret',SessionToken:'synthetic-session',Expiration:'2026-12-20T13:34:56Z'};
const azureResponse=()=>({properties:{columns:[{name:'Currency',type:'String'},{name:'PreTaxCost',type:'Number'}],rows:[['USD',12.5]],nextLink:null}});
const awsResponse=()=>({ResultsByTime:[{TimePeriod:{Start:'2026-12-01',End:'2026-12-21'},Estimated:true,Total:{UnblendedCost:{Amount:'12.50',Unit:'USD'}},Groups:[]}],GroupDefinitions:[]});
function fixture(id, overrides={}) {
  const calls={cli:[],http:[]};
  const reader=createCloudReader({clock:()=>now,env:{},run:async(...a)=>{calls.cli.push(a);return JSON.stringify(id==='azure'?azureAuth:awsAuth);},request:async(...a)=>{calls.http.push(a);return Response.json(id==='azure'?azureResponse():awsResponse());},...overrides});
  return {reader,calls};
}
const safe=async(p)=>assert.rejects(p,{message:'Cloud data unavailable'});
function limits(w) {
  for(const [key,max] of Object.entries({value:12,label:26,detail:28,note:28,chart:84})) {
    assert.equal(typeof w[key],'string');assert.ok(w[key].length<=max);assert.match(w[key],/^[\x20-\x7e]*$/);
  }
  assert.match(w.chart,/^\d{0,84}$/);
}
test('exported async API and Azure direct aggregate, selected subscription and budget',async()=>{
  assert.equal(typeof readCloud,'function');
  const {reader,calls}=fixture('azure',{platform:'linux'});
  const w=await reader('azure',{subscription,budget:'100'});
  assert.deepEqual(w,{value:'12.50',label:'USD',detail:'Budget 100.00 USD   12.5%',note:'Forecast unavailable',chart:'99000000000000000000'});limits(w);
  assert.equal(calls.cli[0][0],'az');assert.ok(calls.cli[0][1].includes(subscription));assert.equal(calls.cli[0][2].shell,false);
  const [url,o]=calls.http[0];assert.equal(new URL(url).hostname,'management.azure.com');assert.ok(url.includes(subscription));
  assert.equal(o.redirect,'error');assert.equal(o.method,'POST');assert.equal(o.headers.Authorization,'Bearer synthetic-token');
  assert.equal(JSON.parse(o.body).timeframe,'MonthToDate');assert.equal(JSON.parse(o.body).type,'ActualCost');
});
test('AWS profile exports credentials only; validate SigV4 independently',async()=>{
  const {reader,calls}=fixture('aws',{platform:'linux'});const w=await reader('aws',{profile:'owner-work'});limits(w);
  assert.equal(w.note,'Estimated; may change');assert.equal(w.label,'USD');
  assert.deepEqual(calls.cli[0].slice(0,2),['aws',['configure','export-credentials','--format','process','--profile','owner-work']]);
  const [url,o]=calls.http[0];assert.equal(url,'https://ce.us-east-1.amazonaws.com/');
  assert.deepEqual(JSON.parse(o.body),{TimePeriod:{Start:'2026-12-01',End:'2026-12-21'},Granularity:'MONTHLY',Metrics:['UnblendedCost']});
  const sha=x=>createHash('sha256').update(x).digest('hex'), mac=(k,x)=>createHmac('sha256',k).update(x).digest();
  const signed='content-type;host;x-amz-date;x-amz-security-token;x-amz-target';
  const canonical=['POST','/','','content-type:application/x-amz-json-1.1\nhost:ce.us-east-1.amazonaws.com\nx-amz-date:20261220T123456Z\nx-amz-security-token:synthetic-session\nx-amz-target:AWSInsightsIndexService.GetCostAndUsage\n',signed,sha(o.body)].join('\n');
  let key='AWS4synthetic-secret';for(const part of ['20261220','us-east-1','ce','aws4_request'])key=mac(key,part);
  const signature=mac(key,'AWS4-HMAC-SHA256\n20261220T123456Z\n20261220/us-east-1/ce/aws4_request\n'+sha(canonical)).toString('hex');
  assert.equal(o.headers.Authorization,`AWS4-HMAC-SHA256 Credential=SYNTHETICACCESSKEY/20261220/us-east-1/ce/aws4_request, SignedHeaders=${signed}, Signature=${signature}`);
});
test('AWS env credentials, explicit profile precedence, partial env rejected',async()=>{
  const env={AWS_ACCESS_KEY_ID:awsAuth.AccessKeyId,AWS_SECRET_ACCESS_KEY:awsAuth.SecretAccessKey};
  const {reader,calls}=fixture('aws',{env});await reader('aws');assert.equal(calls.cli.length,0);assert.ok(!('x-amz-security-token' in calls.http[0][1].headers));
  await reader('aws',{profile:'named'});assert.equal(calls.cli.length,1);
  await safe(fixture('aws',{env:{AWS_ACCESS_KEY_ID:'partial'}}).reader('aws'));
});
test('Windows Azure fixed cmd launcher and AWS exe, strict injection rejection before auth',async()=>{
  const a=fixture('azure',{platform:'win32'});await a.reader('azure',{subscription});
  assert.deepEqual(a.calls.cli[0].slice(0,2),['cmd.exe',['/d','/s','/c',`az.cmd account get-access-token --resource https://management.azure.com/ --output json --subscription ${subscription}`]]);
  const b=fixture('aws',{platform:'win32'});await b.reader('aws',{profile:'safe_profile'});assert.equal(b.calls.cli[0][0],'aws.exe');
  for(const cfg of [{profile:'x & whoami'},{profile:'x%PATH%'},{profile:'-x'},{subscription:'$(whoami)'},{budget:'0'},{budget:'NaN'},{budget:'1e2'},{budget:'-1'},{budget:1},{other:'x'},null]) {
    await assert.rejects(a.reader('azure',cfg),{message:'Invalid cloud configuration'});
  }
  await assert.rejects(a.reader('other'),{message:'Invalid cloud configuration'});assert.equal(a.calls.cli.length,1);
});
test('reject malformed Azure aggregates, pagination, currency, dates and credentials',async()=>{
  for(const mutate of [r=>delete r.properties,r=>r.properties.rows=[],r=>r.properties.rows.push(['USD',1]),r=>r.properties.nextLink='https://evil.invalid',r=>r.properties.rows[0][0]='private text',r=>r.properties.rows[0][1]=null,r=>r.properties.columns[1].name='Unknown',r=>r.properties.rows[0].push(7)]) {
    const r=azureResponse();mutate(r);await safe(fixture('azure',{request:async()=>Response.json(r)}).reader('azure'));
  }
  for(const patch of [{accessToken:'bad\r\nheader'},{expires_on:0},{subscription:'bad'},{tokenType:'Basic'},{expires_on:'bad'}]) {
    const f=fixture('azure',{run:async()=>JSON.stringify({...azureAuth,...patch})});await safe(f.reader('azure'));assert.equal(f.calls.http.length,0);
  }
  await safe(fixture('azure').reader('azure',{subscription:'00000000-0000-0000-0000-000000000002'}));
});
test('reject partial AWS aggregates, pagination and invalid credentials',async()=>{
  for(const mutate of [r=>r.NextPageToken='more',r=>r.ResultsByTime=[],r=>r.ResultsByTime.push(r.ResultsByTime[0]),r=>delete r.ResultsByTime[0].Estimated,r=>delete r.ResultsByTime[0].Total,r=>r.ResultsByTime[0].TimePeriod.End='2026-12-20',r=>r.ResultsByTime[0].Groups=[{}],r=>r.ResultsByTime[0].Total.UnblendedCost.Amount='NaN',r=>r.ResultsByTime[0].Total.UnblendedCost.Unit='usd']) {
    const r=awsResponse();mutate(r);await safe(fixture('aws',{request:async()=>Response.json(r)}).reader('aws'));
  }
  for(const patch of [{AccessKeyId:''},{SecretAccessKey:null},{SessionToken:'bad\n'},{Expiration:'2000-01-01'},{Expiration:'bad'}])await safe(fixture('aws',{run:async()=>JSON.stringify({...awsAuth,...patch})}).reader('aws'));
});
test('all auth, transport and parsing errors have fixed messages',async()=>{
  for(const status of [204,301,401,403,429,500])await safe(fixture('aws',{request:async()=>new Response(null,{status})}).reader('aws'));
  for(const overrides of [{run:async()=>{throw Error('SECRET');}},{run:async()=>'{SECRET'},{request:async()=>{throw Error('SECRET');}},{request:async()=>new Response('{SECRET')},{request:async()=>new Response('x'.repeat(1048577))}])await safe(fixture('aws',overrides).reader('aws'));
});
test('bounded auth, headers and streaming body time, abort signal',async()=>{
  for(const overrides of [{run:async()=>new Promise(()=>{})},{request:async()=>new Promise(()=>{})},{request:async()=>new Response(new ReadableStream({start(){},cancel(){}}))}]) {
    const f=fixture('aws',{timeout:20,...overrides});await assert.rejects(f.reader('aws'),{message:'Cloud request timed out'});
    if(f.calls.cli.length)assert.equal(f.calls.cli[0][2].signal.aborted,true);
  }
});
test('month boundary uses UTC and end exclusive tomorrow; output limits and zero',async()=>{
  const {reader}=fixture('aws',{clock:()=>new Date('2027-01-01T00:00:00Z'),run:async()=>JSON.stringify({...awsAuth,Expiration:undefined}),request:async(_,o)=>{
    const b=JSON.parse(o.body);assert.deepEqual(b.TimePeriod,{Start:'2027-01-01',End:'2027-01-02'});
    return Response.json({ResultsByTime:[{TimePeriod:b.TimePeriod,Estimated:false,Total:{UnblendedCost:{Amount:'0',Unit:'EUR'}}}]});
  }});const w=await reader('aws',{budget:'1'});assert.equal(w.value,'0.00');assert.equal(w.note,'0.0% used');limits(w);
  await safe(fixture('azure',{request:async()=>{const r=azureResponse();r.properties.rows[0][1]=1e12;return Response.json(r);}}).reader('azure'));
});
test('credits remain negative, budget overrun is not capped, charts stay bounded',async()=>{
  for(const [amount,ratio,chart] of [[-5,'-5.0%','0'.repeat(20)],[150,'150.0%','9'.repeat(20)]]) {
    const {reader}=fixture('azure',{request:async()=>{const r=azureResponse();r.properties.rows[0][1]=amount;return Response.json(r);}});
    const w=await reader('azure',{budget:'100'});assert.equal(w.detail,`Budget 100.00 USD   ${ratio}`);assert.equal(w.chart,chart);limits(w);
  }
  for(const patch of [{Version:2},{Version:undefined},{AccessKeyId:'x,y'}])await safe(fixture('aws',{run:async()=>JSON.stringify({...awsAuth,...patch})}).reader('aws'));
});

const forecastResponse=(unit='USD',total=420,at=now)=>({properties:{
  columns:[{name:'Currency',type:'String'},{name:'CostStatus',type:'String'},{name:'PreTaxCost',type:'Number'},{name:'UsageDate',type:'Number'}],
  nextLink:null,rows:Array.from({length:new Date(Date.UTC(at.getUTCFullYear(),at.getUTCMonth()+1,0)).getUTCDate()},(_,i)=>[
    unit,i+1<at.getUTCDate()?'Actual':'Forecast',total/new Date(Date.UTC(at.getUTCFullYear(),at.getUTCMonth()+1,0)).getUTCDate(),at.getUTCFullYear()*10000+(at.getUTCMonth()+1)*100+i+1])
}});
function azureForecast(result=forecastResponse(),overrides={}) {
  return fixture('azure',{request:async(url)=>Response.json(url.includes('/forecast?')?result:azureResponse()),...overrides});
}
test('Azure genuine monthly forecast request and no double counting of actual',async()=>{
  const calls=[];
  const f=azureForecast(forecastResponse(),{request:async(url,o)=>{calls.push([url,o]);return Response.json(url.includes('/forecast?')?forecastResponse():azureResponse());}});
  const w=await f.reader('azure',{budget:'500'});
  assert.deepEqual(w,{value:'12.50',label:'USD',detail:'Budget 500.00 USD   2.5%',note:'Forecast 420.00 USD',chart:'0'.repeat(20)});limits(w);
  assert.equal(calls.length,2);
  const [url,o]=calls[1];assert.equal(url,`https://management.azure.com/subscriptions/${subscription}/providers/Microsoft.CostManagement/forecast?api-version=2025-03-01`);
  assert.equal(o.method,'POST');assert.equal(o.redirect,'error');assert.equal(o.headers.Authorization,'Bearer synthetic-token');
  assert.deepEqual(JSON.parse(o.body),{type:'ActualCost',timeframe:'Custom',timePeriod:{from:'2026-12-01T00:00:00.000Z',to:'2026-12-31T23:59:59.000Z'},includeActualCost:true,includeFreshPartialCost:false,dataset:{granularity:'Daily',aggregation:{totalCost:{name:'PreTaxCost',function:'Sum'}}}});
});
test('Azure bars always identify budget, forecast or UTC elapsed month basis',async()=>{
  const w=await azureForecast(forecastResponse('USD',25)).reader('azure');
  assert.equal(w.detail,'50.0% of forecast');assert.equal(w.chart,'9'.repeat(10)+'0'.repeat(10));assert.equal(w.note,'Forecast 25.00 USD');
  for(const total of [0,-5]) {
    const w=await azureForecast(forecastResponse('USD',total)).reader('azure');
    assert.match(w.detail,/^\d+\.\d% of month elapsed$/);assert.equal(w.chart,'9'.repeat(12)+'0'.repeat(8));limits(w);
  }
  const unavailable=await fixture('azure').reader('azure');
  assert.match(unavailable.detail,/of month elapsed$/);assert.equal(unavailable.note,'Forecast unavailable');assert.match(unavailable.chart,/^[09]{20}$/);
});
test('Azure rejects incomplete, paginated, invalid-date, mixed-currency forecasts but preserves actual',async()=>{
  for(const mutate of [r=>delete r.properties,r=>r.properties.nextLink='https://evil.invalid',r=>r.properties.rows.pop(),r=>r.properties.rows=[],r=>r.properties.rows.push(r.properties.rows[0]),r=>r.properties.rows[0][0]='EUR',r=>r.properties.rows[0][1]='FreshPartialCost',r=>r.properties.rows[0][2]='NaN',r=>r.properties.rows[0][3]=20261200,r=>r.properties.rows[0][3]=20261301,r=>r.properties.rows[0][3]='20261201',r=>r.properties.rows[0][3]=20261201.5,r=>r.properties.rows[30][3]=20261131,r=>r.properties.rows[0][1]='Forecast',r=>r.properties.rows[30][1]='Actual',r=>r.properties.columns[0].name='Unknown',r=>r.properties.rows[0].push(1),r=>r.properties.columns[0].type='Number']) {
    const r=forecastResponse();mutate(r);
    const w=await azureForecast(r).reader('azure',{budget:'100'});assert.equal(w.value,'12.50');assert.equal(w.note,'Forecast unavailable');assert.equal(w.chart,'99000000000000000000');limits(w);
  }
});
test('Azure optional forecast HTTP, parsing, body-size and timeout failures preserve actual',async()=>{
  for(const failure of [async()=>{throw Error('SECRET');},async()=>new Response(null,{status:403}),async()=>new Response('{SECRET'),async()=>new Response('x'.repeat(1048577)),async()=>new Promise(()=>{}),async()=>new Response(new ReadableStream({start(){},cancel(){}}))]) {
    const f=fixture('azure',{timeout:40,request:async(url)=>url.includes('/forecast?')?failure():Response.json(azureResponse())});
    const w=await f.reader('azure');assert.equal(w.value,'12.50');assert.equal(w.note,'Forecast unavailable');limits(w);
  }
});
test('Azure global deadline during forecast preserves actual and aborts transport',async()=>{
  let signal;
  const f=fixture('azure',{timeout:60,request:async(url,o)=>{
    signal=o.signal;
    if(url.includes('/forecast?'))return new Promise(()=>{});
    await new Promise(resolve=>setTimeout(resolve,45));return Response.json(azureResponse());
  }});
  assert.equal((await f.reader('azure')).value,'12.50');assert.equal(signal.aborted,true);
});
test('Azure full UTC month including leap year and year rollover, arbitrary column order',async()=>{
  for(const instant of ['2028-02-01T00:00:00Z','2027-01-01T00:00:00Z']) {
    const at=new Date(instant);let body;
    const f=fixture('azure',{clock:()=>at,run:async()=>JSON.stringify({...azureAuth,expires_on:+at/1000+3600}),request:async(url,o)=>{
      if(!url.includes('/forecast?'))return Response.json(azureResponse());
      body=JSON.parse(o.body);return Response.json(forecastResponse('USD',100,at));
    }});
    const w=await f.reader('azure');assert.equal(w.note,'Forecast 100.00 USD');assert.equal(w.chart,'99000000000000000000');
    assert.equal(body.timePeriod.from,at.toISOString());assert.equal(body.timePeriod.to,instant.startsWith('2028')?'2028-02-29T23:59:59.000Z':'2027-01-31T23:59:59.000Z');
  }
});
test('Azure field limits retain actual and omit optional percent when it will not fit',async()=>{
  const w=await azureForecast(forecastResponse('USD',999999999999)).reader('azure',{budget:'0.01'});
  assert.equal(w.value,'12.50');assert.equal(w.note,'Forecast 999999999999.00 USD');limits(w);
});

test('Azure EUR wire example retains actual and reports forecast plus budget percentage',async()=>{
  const f=fixture('azure',{request:async(url)=>{
    const r=url.includes('/forecast?')?forecastResponse('EUR',420):azureResponse();
    if(!url.includes('/forecast?'))r.properties.rows[0]=['EUR',125];
    return Response.json(r);
  }});
  assert.deepEqual(await f.reader('azure',{budget:'500'}),{value:'125.00',label:'EUR',detail:'Budget 500.00 EUR   25.0%',note:'Forecast 420.00 EUR',chart:'99999000000000000000'});
});
