import {readFileSync, writeFileSync, renameSync, rmSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {readAgents} from './agents.mjs';
import {readGrafana} from './grafana.mjs';
import {readTrello} from './trello.mjs';
import {readCloud} from './cloud-costs.mjs';

// A billable Cost Explorer call should never run at display polling frequency.
const definitions = {
  agents: {keys:'EIJL', fields:['url','token'], seconds:10, read:readAgents},
  grafana: {keys:'GQ', fields:['url','token','uid','query','unit'], seconds:60, read:readGrafana},
  trello: {keys:'UV', fields:['feed'], seconds:300, read:readTrello},
  azure: {keys:'N', fields:['subscription','budget'], seconds:3600, read:async c=>({N:await readCloud('azure',c)})},
  aws: {keys:'O', fields:['profile','budget'], seconds:21600, read:async c=>({O:await readCloud('aws',c)})},
};
function validate(def, config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error();
  const result = {};
  for (const [k,v] of Object.entries(config)) {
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
      if (save && s.id === 'grafana' && config.query && !tiles.Q) return false;
      if (s.version !== version || ![...s.def.keys].some(k => tiles[k]?.value && tiles[k].value !== '--')) return false;
      if (save) {
        const tmp = s.path+'.'+randomUUID();
        try {
          writeFileSync(tmp,JSON.stringify(config),{flag:'wx',mode:0o600});
          renameSync(tmp,s.path);
        } finally { rmSync(tmp,{force:true}); }
      }
      // Only consecutive measured samples, never extrapolate from a single value.
      if (save || s.status === 'error') s.history = {};
      s.history ??= {};
      for (const key of 'EIJLGQ') {
        const tile = tiles[key];
        const value = Number(tile?.value);
        if (!Number.isFinite(value)) { delete s.history[key]; continue; }
        const series = s.history[key] ??= [];
        series.push(value);
        if (series.length > 16) series.shift();
        const low = Math.min(0,...series), range = Math.max(0,...series)-low;
        if (series.length > 1 && range > 0) {
          tile.chart = series.map(n=>Math.round(9*((n-low)/range))).join('');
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
  return {
    status:()=>Object.fromEntries([...slots].map(([id,s])=>[id,s.status])),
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
        for (const key of keys) {
          const tile = s.tiles?.[key];
          const reason = {off:'Connect on computer',error:'Check source access',loading:'Refreshing',connected:'Not reported'}[s.status];
          result[key] = tile ? {...tile,stale:s.status==='error' || tile.stale} : {value:'--',label:reason,detail:'Companion / Account'};
        }
      }
      return result;
    },
  };
}
