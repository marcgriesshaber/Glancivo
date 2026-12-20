import {readFileSync, writeFileSync, renameSync, rmSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {readAgents} from './agents.mjs';
import {readGrafana,listGrafana,listGrafanaMetrics,metricKeys,configuredMetrics} from './grafana.mjs';
import {readTrello} from './trello.mjs';
import {readCloud} from './cloud-costs.mjs';

// A billable Cost Explorer call should never run at display polling frequency.
const fields = ['name','uid','query','unit'];
const legacyFields = ['', '2','3','4'].flatMap(s => fields.map(f => f+s));
function persist(path,config) {
  const tmp = path+'.'+randomUUID();
  try {
    writeFileSync(tmp,JSON.stringify(config),{flag:'wx',mode:0o600});
    renameSync(tmp,path);
  } finally { rmSync(tmp,{force:true}); }
}
const definitions = {
  agents: {keys:'EIJL', fields:['url','token'], seconds:10, read:readAgents},
  grafana: {keys:'G'+metricKeys, fields:['url','token','metrics',...legacyFields], seconds:60, read:readGrafana},
  trello: {keys:'UV', fields:['feed'], seconds:300, read:readTrello},
  azure: {keys:'N', fields:['subscription','budget'], seconds:3600, read:async c=>({N:await readCloud('azure',c)})},
  aws: {keys:'O', fields:['profile','budget'], seconds:21600, read:async c=>({O:await readCloud('aws',c)})},
};
function validate(def, config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error();
  const result = {};
  for (const [k,v] of Object.entries(config)) {
    if (k === 'metrics' && def === definitions.grafana) {
      result.metrics = Object.fromEntries(Object.entries(configuredMetrics({metrics:v})).map(([key,m]) => [key,validate({fields},m)]));
      continue;
    }
    if (!def.fields.includes(k) || typeof v !== 'string' || v.length > 8192) throw Error();
    if (v.trim()) result[k] = v.trim();
  }
  for (const k of ['url','feed']) if (def.fields.includes(k) && !result[k]) throw Error();
  return result;
}

// One local secret file and generation per provider. A slow read cannot restore
// a disconnected account, and a failed replacement never destroys a working one.
export function createSources({stateDirectory,clock=Date.now,readers={}}) {
  const slots = new Map();
  for (const [id,def] of Object.entries(definitions)) {
    const path = join(stateDirectory,`source-${id}.json`);
    const slot = {path,def,id,version:0,next:0,status:'off',read:readers[id] ?? def.read};
    try {
      slot.config = validate(def,JSON.parse(readFileSync(path,'utf8')));
      slot.status = 'loading';
    } catch (e) { if (e.code !== 'ENOENT') slot.status = 'error'; }
    slots.set(id,slot);
  }
  async function refresh(s,config,save) {
    const version = ++s.version;
    s.busy = true;
    try {
      const tiles = await s.read(config);
      if (save && s.id === 'grafana' && Object.keys(configuredMetrics(config)).some(k=>!tiles[k])) return false;
      const hasData = [...s.def.keys].some(k => tiles[k]?.value && tiles[k].value !== '--');
      // A metrics-only viewer may list/query Prometheus but not read alerts.
      // Let them configure the first metric without requiring a manual query.
      if (!hasData && !(s.id === 'grafana' && !Object.keys(configuredMetrics(config)).length &&
          (await listGrafana(config)).length)) return false;
      if (s.version !== version) return false;
      if (save) persist(s.path,config);
      // Only consecutive measured samples, never extrapolate from a single value.
      if (save || s.status === 'error') s.history = {};
      s.history ??= {};
      for (const key of 'EIJLG'+metricKeys) {
        const tile = tiles[key];
        const value = Number(tile?.value);
        if (!Number.isFinite(value)) { delete s.history[key]; continue; }
        const series = s.history[key] ??= [];
        series.push(value);
        if (series.length > 16) series.shift();
        const low = Math.min(0,...series), range = Math.max(0,...series)-low;
        if (series.length > 1 && range > 0 && Number.isFinite(range)) {
          tile.chart = series.map(n=>Math.round(9*((n-low)/range))).join('');
          if (metricKeys.includes(key)) {
            const fmt = n=>String(Number(n.toPrecision(4)));
            tile.note = `Low ${fmt(Math.min(...series))}   High ${fmt(Math.max(...series))}`;
          }
        }
      }
      Object.assign(s,{config,tiles,status:'connected',next:clock()+s.def.seconds*1000});
      return true;
    } catch { return false; }
    finally {
      if (version === s.version) {
        s.busy = false;
        if (!save && s.next <= clock()) {
          s.status = 'error';
          s.next = clock()+s.def.seconds*1000;
        }
      }
    }
  }
  // Both editors need connection state after restart, before a page is selected.
  function restore(s) {
    if (s.config && !s.busy && s.status === 'loading') void refresh(s,s.config,false);
  }
  return {
    status() {
      for (const s of slots.values()) restore(s);
      return Object.fromEntries([...slots].map(([id,s])=>[id,s.status]));
    },
    availableKeys() {
      let keys = '';
      for (const s of slots.values()) {
        restore(s);
        if (s.status !== 'connected') continue;
        const metrics = s.id === 'grafana' && configuredMetrics(s.config);
        for (const k of s.def.keys) {
          if (!metricKeys.includes(k) || (metrics[k] && s.tiles[k])) keys += k;
        }
      }
      return keys;
    },
    metrics() {
      return configuredMetrics(slots.get('grafana').config ?? {});
    },
    async metric({id,action,key,metric}) {
      const s = slots.get('grafana'), config = s.config;
      if (id !== 'grafana' || !config) throw Error();
      const auth = {url:config.url,token:config.token};
      if (action === 'list' || action === 'catalog') {
        const data = action === 'list' ? {datasources:await listGrafana(auth)} :
          {metrics:await listGrafanaMetrics(auth,metric?.uid)};
        if (s.config !== config) throw Error();
        return data;
      }
      if (typeof key !== 'string' || key.length !== 1 || !metricKeys.includes(key) || !['save','preview','clear'].includes(action)) throw Error();
      const next = {...config,metrics:configuredMetrics(config)};
      for (const f of legacyFields) delete next[f];
      delete next.metrics[key];
      let tile;
      if (action !== 'clear') {
        const values = validate({fields},metric);
        if (!values.uid || !values.query || values.name?.length > 20 || values.unit?.length > 10) throw Error();
        next.metrics[key] = values;
        // Only query the edited metric. An unrelated broken panel must not block editing.
        tile = (await s.read({...auth,...values},{includeAlerts:false})).Q;
        if (!tile || s.config !== config) throw Error();
        if (!values.name) tile.label = 'Metric '+(metricKeys.indexOf(key)+1);
        if (action === 'preview') return {value:tile.value};
      }
      persist(s.path,next);
      ++s.version;
      s.config = next;
      s.busy = false;
      s.tiles ??= {};
      delete s.history?.[key];
      if (tile) { s.tiles[key]=tile; s.status='connected'; }
      else delete s.tiles[key];
      return {value:tile?.value ?? ''};
    },
    async change({id,config,disconnect}) {
      const s = slots.get(id);
      if (!s) return false;
      if (disconnect === true) {
        rmSync(s.path,{force:true});
        ++s.version;
        Object.assign(s,{status:'off',busy:false,tiles:null,config:null,history:null,next:0});
        return true;
      }
      if (s.busy) return false;
      return refresh(s,validate(s.def,config),true);
    },
    snapshot(pages) {
      const result = {};
      for (const s of slots.values()) {
        const keys = [...s.def.keys].filter(k=>pages.includes(k));
        if (!keys.length) continue;
        if (s.config && !s.busy && clock() >= s.next) void refresh(s,s.config,false);
        const metrics = s.id === 'grafana' && s.config && configuredMetrics(s.config);
        for (const key of keys) {
          const tile = s.tiles?.[key];
          const reason = metricKeys.includes(key) && metrics && !metrics[key] ? 'Set up metric on computer' :
            {off:'Connect on computer',error:'Check source access',loading:'Refreshing',connected:'Not reported'}[s.status];
          result[key] = tile ? {...tile,stale:s.status==='error' || tile.stale} : {value:'--',label:reason,detail:'Companion / Account'};
        }
      }
      return result;
    },
  };
}
