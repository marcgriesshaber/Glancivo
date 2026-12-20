import {execFile} from 'node:child_process';
import {createHash, createHmac} from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = () => { throw Error('Cloud data unavailable'); };
const hash = s => createHash('sha256').update(s).digest('hex');
const hmac = (k,s) => createHmac('sha256',k).update(s).digest();
const date = d => d.toISOString().slice(0,10);
const number = v => typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+(?:\.\d+)?$/.test(v) ? Number(v) : NaN;
const money = v => { const n=number(v); if (!Number.isFinite(n) || Math.abs(n)>1e12) fail(); return n; };
const currency = v => { if (typeof v!=='string' || !/^[A-Z]{3}$/.test(v)) fail(); return v; };
const credential = v => typeof v==='string' && /^[\x21-\x7e]{1,16384}$/.test(v);
function execute(file,args,options) {
  return new Promise((resolve,reject) => execFile(file,args,options,(err,stdout) => err ? reject(Error('Cloud authentication failed')) : resolve(stdout)));
}

// A complete daily forecast includes actual rows: its sum is already the month total.
function forecastTotal(result, now, unit) {
  const p=result?.properties;
  if (!p || (p.nextLink!==undefined && p.nextLink!==null && p.nextLink!=='') || !Array.isArray(p.columns) || !Array.isArray(p.rows)) fail();
  const types={PreTaxCost:'Number',UsageDate:'Number',CostStatus:'String',Currency:'String'};
  const names=p.columns.map(c=>c?.name);
  if(names.length!==4 || new Set(names).size!==4 || p.columns.some(c=>!Object.hasOwn(types,c?.name) || types[c?.name]!==c?.type))fail();
  const days=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,0)).getUTCDate();
  const seen=new Set(); let total=0, hasForecast=false;
  for(const row of p.rows) {
    if(!Array.isArray(row) || row.length!==4)fail();
    const [cost,day,status,cur]=['PreTaxCost','UsageDate','CostStatus','Currency'].map(k=>row[names.indexOf(k)]);
    if(!Number.isInteger(day) || !['Actual','Forecast'].includes(status) || currency(cur)!==unit)fail();
    const d=new Date(Date.UTC(Math.floor(day/10000),Math.floor(day/100)%100-1,day%100));
    if(d.getUTCFullYear()!==now.getUTCFullYear() || d.getUTCMonth()!==now.getUTCMonth() || Number(date(d).replaceAll('-',''))!==day || seen.has(day))fail();
    if(status==='Actual' && d>now || status==='Forecast' && d<new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())))fail();
    seen.add(day); hasForecast ||= status==='Forecast'; total=money(total+money(cost));
  }
  if(seen.size!==days || !hasForecast)fail();
  return total;
}
const bar = percent => '9'.repeat(Math.max(0,Math.min(20,Math.floor(percent/5)))).padEnd(20,'0');
function azureWidget(amount, unit, budget, forecast, now) {
  const elapsed=(+now-Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1))/(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1)-Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1))*100;
  const available=forecast!==undefined && `Forecast ${forecast.toFixed(2)} ${unit}`.length<=28;
  const note=available?`Forecast ${forecast.toFixed(2)} ${unit}`:'Forecast unavailable';
  const percent=budget?amount/+budget*100:available && forecast>0?amount/forecast*100:elapsed;
  const basis=budget ? `Budget ${Number(budget).toFixed(2)} ${unit}` :
    available && forecast>0 ? 'of forecast' : 'of month elapsed';
  const ratio=`${percent.toFixed(1)}%`;
  const detail=budget ? `${basis}   ${ratio}` : `${ratio} ${basis}`;
  return {value:amount.toFixed(2),label:unit,detail:detail.length<=28?detail:basis,note,chart:bar(percent)};
}

function checked(widget) {
  for (const [field,limit] of Object.entries({value:12,label:26,detail:28,note:28,chart:84})) {
    if(widget[field].length>limit || !/^[\x20-\x7e]*$/.test(widget[field]))fail();
  }
  return widget;
}

// Dependency injection is for synthetic tests; normal callers use readCloud.
export function createCloudReader({request=globalThis.fetch, run=execute, env=process.env, platform=process.platform, clock=()=>new Date(), timeout=20000}={}) {
  return async function readCloud(id, config={}) {
    if (!['azure','aws'].includes(id) || !config || typeof config!=='object' || Array.isArray(config) ||
        Object.keys(config).some(k=>!['budget','subscription','profile'].includes(k)) ||
        Object.values(config).some(v=>typeof v!=='string') ||
        (config.subscription!==undefined && !UUID.test(config.subscription)) ||
        (config.profile!==undefined && !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(config.profile)) ||
        (config.budget!==undefined && (!/^\d+(?:\.\d{1,2})?$/.test(config.budget) || +config.budget<=0 || +config.budget>1e12))) {
      throw Error('Invalid cloud configuration');
    }
    const controller=new AbortController();
    let timer, actualWidget;
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Cloud request timed out'));},timeout);});
    const work=async()=>{
      const now=new Date(clock());
      const cli=async(file,args)=>JSON.parse(await run(file,args,{shell:false,windowsHide:true,timeout,maxBuffer:65536,signal:controller.signal,encoding:'utf8',env:{...env,AZURE_CORE_COLLECT_TELEMETRY:'false',AWS_CLI_AUTO_PROMPT:'off',AWS_PAGER:''}}));
      const post=async(url,body,headers)=>{
        const r=await request(url,{method:'POST',body,headers,redirect:'error',signal:controller.signal});
        if (!r.ok || !r.body) fail();
        const reader=r.body.getReader(), chunks=[]; let size=0;
        try { for (;;) { const {done,value}=await reader.read(); if(done)break; size+=value.length; if(size>1048576)fail(); chunks.push(Buffer.from(value)); } }
        catch(e){await reader.cancel().catch(()=>{});throw e;}
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
      };
      let amount, unit, estimated=false, forecast;
      if(id==='azure') {
        const args=['account','get-access-token','--resource','https://management.azure.com/','--output','json'];
        if(config.subscription)args.push('--subscription',config.subscription);
        // Azure CLI's Windows launcher is az.cmd. Every argument is fixed or a validated UUID.
        const auth=platform==='win32' ? await cli('cmd.exe',['/d','/s','/c',`az.cmd ${args.join(' ')}`]) : await cli('az',args);
        if (!credential(auth.accessToken) || auth.tokenType!=='Bearer' || !UUID.test(auth.subscription) ||
            !Number.isFinite(Number(auth.expires_on)) || Number(auth.expires_on)*1000<=+now+30000 ||
            (config.subscription && auth.subscription.toLowerCase()!==config.subscription.toLowerCase())) fail();
        const body=JSON.stringify({type:'ActualCost',timeframe:'MonthToDate',dataset:{granularity:'None',aggregation:{totalCost:{name:'PreTaxCost',function:'Sum'}}}});
        const result=await post(`https://management.azure.com/subscriptions/${auth.subscription}/providers/Microsoft.CostManagement/query?api-version=2025-03-01`,body,{'Content-Type':'application/json',Authorization:`Bearer ${auth.accessToken}`});
        const p=result.properties;
        if(!p || (p.nextLink!==null && p.nextLink!==undefined && p.nextLink!=='') || !Array.isArray(p.columns) || !Array.isArray(p.rows) || p.rows.length!==1)fail();
        const names=p.columns.map(c=>c.name), row=p.rows[0];
        if(names.length!==2 || p.columns.some(c=>c.type!==(c.name==='PreTaxCost'?'Number':'String')) || new Set(names).size!==names.length || !Array.isArray(row) || row.length!==names.length || !names.includes('PreTaxCost') || !names.includes('Currency'))fail();
        amount=money(row[names.indexOf('PreTaxCost')]); unit=currency(row[names.indexOf('Currency')]);
        actualWidget=checked(azureWidget(amount,unit,config.budget,undefined,now));
        let forecastTimer;
        try {
          const from=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1)).toISOString();
          const to=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1)-1000).toISOString();
          const forecastBody=JSON.stringify({type:'ActualCost',timeframe:'Custom',timePeriod:{from,to},includeActualCost:true,includeFreshPartialCost:false,dataset:{granularity:'Daily',aggregation:{totalCost:{name:'PreTaxCost',function:'Sum'}}}});
          const result=await Promise.race([
            post(`https://management.azure.com/subscriptions/${auth.subscription}/providers/Microsoft.CostManagement/forecast?api-version=2025-03-01`,forecastBody,{'Content-Type':'application/json',Authorization:`Bearer ${auth.accessToken}`}),
            new Promise((_,reject)=>{forecastTimer=setTimeout(()=>reject(Error('Forecast unavailable')),Math.min(5000,timeout/2));})
          ]);
          forecast=forecastTotal(result,now,unit);
        } catch { return actualWidget; }
        finally {clearTimeout(forecastTimer);}
        return checked(azureWidget(amount,unit,config.budget,forecast,now));
      } else {
        let auth;
        const hasEnv=['AWS_ACCESS_KEY_ID','AWS_SECRET_ACCESS_KEY','AWS_SESSION_TOKEN'].some(k=>env[k]!==undefined);
        if(!config.profile && hasEnv) auth={AccessKeyId:env.AWS_ACCESS_KEY_ID,SecretAccessKey:env.AWS_SECRET_ACCESS_KEY,SessionToken:env.AWS_SESSION_TOKEN};
        else {
          auth=await cli(platform==='win32'?'aws.exe':'aws',['configure','export-credentials','--format','process',...(config.profile?['--profile',config.profile]:[])]);
          if(auth.Version!==1)fail();
        }
        if((auth.Version!==undefined && auth.Version!==1) || !/^[A-Za-z0-9]{1,128}$/.test(auth.AccessKeyId ?? '') || !credential(auth.SecretAccessKey) || (auth.SessionToken!==undefined && !credential(auth.SessionToken)) ||
           (auth.Expiration!==undefined && (!Number.isFinite(Date.parse(auth.Expiration)) || Date.parse(auth.Expiration)<=+now+30000))) fail();
        const start=date(new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1)));
        const end=date(new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+1)));
        const body=JSON.stringify({TimePeriod:{Start:start,End:end},Granularity:'MONTHLY',Metrics:['UnblendedCost']});
        const stamp=now.toISOString().replace(/[:-]|\.\d{3}/g,''), day=stamp.slice(0,8), scope=`${day}/us-east-1/ce/aws4_request`;
        const headers={'content-type':'application/x-amz-json-1.1',host:'ce.us-east-1.amazonaws.com','x-amz-date':stamp,'x-amz-target':'AWSInsightsIndexService.GetCostAndUsage'};
        if(auth.SessionToken)headers['x-amz-security-token']=auth.SessionToken;
        const keys=Object.keys(headers).sort(), signed=keys.join(';');
        const canonical=`POST\n/\n\n${keys.map(k=>`${k}:${headers[k]}\n`).join('')}\n${signed}\n${hash(body)}`;
        const key=hmac(hmac(hmac(hmac('AWS4'+auth.SecretAccessKey,day),'us-east-1'),'ce'),'aws4_request');
        const signature=hmac(key,`AWS4-HMAC-SHA256\n${stamp}\n${scope}\n${hash(canonical)}`).toString('hex');
        headers.Authorization=`AWS4-HMAC-SHA256 Credential=${auth.AccessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`;
        const r=await post('https://ce.us-east-1.amazonaws.com/',body,headers);
        if((r.NextPageToken!==undefined && r.NextPageToken!=='') || !Array.isArray(r.ResultsByTime) || r.ResultsByTime.length!==1 || (r.GroupDefinitions!==undefined && (!Array.isArray(r.GroupDefinitions) || r.GroupDefinitions.length!==0)))fail();
        const b=r.ResultsByTime[0];
        if(b.TimePeriod?.Start!==start || b.TimePeriod?.End!==end || typeof b.Estimated!=='boolean' || (b.Groups!==undefined && (!Array.isArray(b.Groups) || b.Groups.length!==0)))fail();
        amount=money(b.Total?.UnblendedCost?.Amount);unit=currency(b.Total?.UnblendedCost?.Unit);estimated=b.Estimated;
      }
      const widget={value:amount.toFixed(2),label:unit,detail:'',note:estimated?'Estimated; may change':'Costs may be delayed',chart:''};
      if(config.budget) {
        const percent=amount/+config.budget*100;
        widget.detail=`Budget ${Number(config.budget).toFixed(2)} ${unit}`;
        widget.note=`${percent.toFixed(1)}% used${estimated?' (estimated)':''}`;
        widget.chart=percent<0?'':bar(percent);
      }
      return checked(widget);
    };
    try {return await Promise.race([work(),deadline]);}
    catch(e){
      if(actualWidget && e.message==='Cloud request timed out')return actualWidget;
      throw Error(e.message==='Cloud request timed out'?'Cloud request timed out':'Cloud data unavailable');
    }
    finally {clearTimeout(timer);controller.abort();}
  };
}
export const readCloud=createCloudReader();
