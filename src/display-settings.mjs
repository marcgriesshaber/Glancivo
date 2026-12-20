import { createCipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { metricKeys } from './grafana.mjs';

// A boot session identifies one live panel even when several share a host/pairing key.
// Never persist commands across a restart/re-pair; never infer settings from quota.
const LIVE = 75_000, WAIT = 145_000;
const reportPattern = /^([a-f0-9]{16}):(\d{1,3}):([01]):([01]):(\d{1,3}):(\d{1,2}):(\d{1,2}):([a-f0-9]{16}|-):([01]):([A-Za-z0-9 .?!-]{1,80})(?::([a-zA-Z0-9]{1,61})(?::([0npfbrutsld]{3}))?)?(?:\|([0-9]{1,10})\|(-|gh-[a-zA-Z0-9-]{1,44})(?:\|([a-zA-Z0-9])(?:\|([0-9-]{19,41}))?)?)?(?![\s\S])/;
const sourceKeys = 'EIJLGUVNO' + metricKeys;
const extraMetrics = metricKeys.slice(4);
const widgets = 'ahmngctoldxFBHRPMCSATzDWK' + sourceKeys;
const privatePages = pages => [...pages].some(k => ('DWK'+sourceKeys).includes(k));
const layout = (pages, expanded, version) => (version >= 6 || !/[DWK]/.test(pages)) &&
  (version >= 9 || ![...pages].some(k => extraMetrics.includes(k))) &&
  (version >= 8 || !/[XYZ]/.test(pages)) &&
  (version >= 7 || ![...pages].some(k => sourceKeys.includes(k))) && /[rb]/.test(pages) && new Set(pages).size === pages.length &&
  [...pages].every(k => 'rbpvi'.includes(k) || (expanded && widgets.includes(k)));

// Prioritize the visible tile without starving the rest of a long carousel.
function widgetHeaders(key, nonce, sequence, d, pages, active, values, availability) {
  const keys = [...pages].filter(k => widgets.includes(k) && k !== active);
  const start = (d.cursor ?? 0) % (keys.length || 1);
  const queue = [...keys.slice(start), ...keys.slice(0,start)];
  if (widgets.includes(active) && pages.includes(active)) queue.unshift(active);
  let text = availability === undefined ? sequence : `@${availability}:${sequence}`, consumed = 0;
  const clean = (s,n) => String(s ?? '').replace(/[^\x20-\x7e]|[|~]/g,'-').trim().slice(0,n);
  for (const k of queue) {
    const w = values[k] ?? {};
    const fields = [k,w.stale ? 1 : 0,clean(w.value,12),clean(w.label,26),clean(w.detail,28),clean(w.note,28),
      /^\d{1,84}$/.test(w.chart ?? '') ? w.chart : ''];
    const record = '~' + fields.join('|');
    if (text.length + record.length > 730) break;
    text += record;
    if (k !== active) consumed++;
  }
  d.cursor = start + consumed;
  return {'X-Meter-Widgets':text,'X-Meter-Widgets-Proof':settingsProof(key,'widgets',nonce,text)};
}

// Encrypt both headers for authenticated accounts. A fresh IV also protects against replayed requests.
function seal(key, nonce, kind, text) {
  const secret = createHmac('sha256',key).update(`codex-meter-v2\nprivate-${kind}\n${nonce}`).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',secret,iv);
  return '!' + Buffer.concat([iv,cipher.update(text,'ascii'),cipher.final(),cipher.getAuthTag()]).toString('base64');
}

function githubHeaders(key, nonce, sequence, g) {
  const fields = [sequence, g.state, g.login, g.authenticated ? 'auth' : g.code];
  for (const prefix of ['pr','review','issue']) {
    fields.push(g[prefix+'s'], g[prefix+'Repo'], g[prefix+'Num']);
  }
  const text = fields.map(v => v ?? '').join('|');
  return {'X-Meter-GitHub':text, 'X-Meter-GitHub-Proof':settingsProof(key,'github',nonce,text)};
}
export function settingsProof(key, kind, nonce, text) {
  return createHmac('sha256', key).update(`codex-meter-v2\nsettings-${kind}\n${nonce}\n${text}`).digest('hex');
}
function automationState(text) {
  if (!/^(?:0|[1-9]\d*)-(?:0|[1-9]\d*)-(?:0|[1-9]\d*)-(?:0|[1-9]\d*)-(?:0|[1-9]\d*)-(?:0|[1-9]\d*)-[01]-[01]-(?:0|[1-9]\d*)-(?:0|[1-9]\d*)(?![\s\S])/.test(text ?? '')) return;
  const [enabled,start,end,cap,zone,seconds,clock,active,minutes,offlineCap] = text.split('-').map(Number);
  if (minutes > 1440 || offlineCap < 5 || offlineCap > 100 || enabled > 1 || start > 1439 || end > 1439 || start === end || cap < 5 || cap > 100 || zone > 1561 || (seconds !== 0 && (seconds < 3 || seconds > 3600))) return;
  return {enabled:!!enabled,start,end,cap,zone,seconds,clock:!!clock,active:!!active,minutes,offlineCap};
}
function permitted(action, s) {
  if (typeof action !== 'string') return false;
  if (action.startsWith('schedule-')) return !!s.automation && !!automationState(action.slice(9) + '-0-0-0-0-10');
  if (action.startsWith('offline-')) return !!s.automation && !!automationState('0-0-1-5-0-0-0-0-' + action.slice(8));
  if (action.startsWith('carousel-')) return !!s.automation && /^carousel-(?:0|[3-9]|[1-9]\d{1,2}|[12]\d{3}|3[0-5]\d{2}|3600)(?![\s\S])/.test(action);

  if (s.v4 && action.startsWith('pages-')) return layout(action.slice(6), s.widgets >= 5, s.widgets);
  if (action === 'identify-key' || /^key-[0npfbrutsld]{3}$/.test(action)) return !!s.bindings;
  if (/^brightness-(?:[5-9]|[1-9]\d|100)$/.test(action) || /^night-[01]$/.test(action)) return true;
  if (['pages-rb','pages-br','pages-r','pages-b'].includes(action)) return ['rb','br','r','b'].includes(s.pages);
  if (/^dim-[01]$/.test(action)) return !!(s.flags & 1);
  if (action === 'theme-light' || action === 'theme-dark') return !!(s.flags & 64);
  if (action === 'previous' || action === 'next') return s.count > 1;
  const flag = {wifi:2, check:4, install:8, reset:16};
  return Object.hasOwn(flag, action) && Boolean(flag[action] & s.flags);
}
export function displaySettings(key, clock = Date.now, github, provider, availableKeys = () => '', metrics = () => ({})) {
  const devices = new Map();
  function phoneCatalog() {
    const keys = availableKeys(), saved = metrics();
    // Only display titles travel with availability, never query text or datasource IDs.
    // Even 22 maximum-length titles leave room for a complete visible widget.
    let catalog = keys;
    for (const k of metricKeys) {
      if (!keys.includes(k) || !saved[k]?.name) continue;
      catalog += '|' + k + saved[k].name.replace(/[^\x20-\x7e]|[:|~]/g,'-').slice(0,20);
    }
    return catalog;
  }
  function canAdd(action, pages) {
    if (!action.startsWith('pages-')) return true;
    const allowed = pages + availableKeys();
    return [...action.slice(6)].every(k => !sourceKeys.includes(k) || allowed.includes(k));
  }
  function fresh(d) { return clock() - d.seen <= LIVE; }
  function expire(d) {
    if (d.pending && clock() >= d.pending.until) { d.pending = null; d.result = 'Expired without confirmation'; }
  }
  return {
    list() { return [...devices.values()].map(d => {
      expire(d);
      const {pending, v4, sequence, cursor, ...view} = d;
      if (v4) {
        const {state,login,code,authenticated} = github.snapshot();
        view.github = {state,login,code,...(authenticated ? {authenticated:true} : {})};
      }
      return {...view, online:fresh(d), pending:pending?.action ?? null};
    }); },
    enqueue(id, action) {
      const d = devices.get(id);
      if (!d || !fresh(d)) return 409;
      expire(d);
      if (d.pending) return 409;
      if (typeof action !== 'string') return 400;
      if (d.v4 && action.startsWith('gh-')) {
        if (!github.action(action)) return 400;
        if (provider) provider({state:'off'},'');
        return 202;
      }
      if (!permitted(action, d)) return 400;
      if (!canAdd(action, d.pages)) return 403;
      d.pending = {id:randomBytes(8).toString('hex'), action, until:clock()+WAIT}; d.result = null;
      return 202;
    },
    report(nonce, text, mac, address, release) {
      if (!/^[a-f0-9]{32}$/.test(nonce) || typeof text !== 'string' || text.length > 319 || !/^[a-f0-9]{64}$/.test(mac ?? '')) return;
      const version = Number(/\|([6-9])$/.exec(text)?.[1] ?? 5);
      const sourceReport = version >= 9;
      const m = reportPattern.exec(version >= 6 ? text.slice(0,-2) : text);
      if (!m || !timingSafeEqual(Buffer.from(mac,'hex'), Buffer.from(settingsProof(key,'report',nonce,text),'hex'))) return;
      const [,id,b,n,a,f,index,count,ack,ok,ota,pages,bindings,sequence,action,active,automationText] = m;
      if (active && (!provider || !('rbspvi'+widgets).includes(active) || (version < 9 && extraMetrics.includes(active)))) return;
      const automation = automationText === undefined ? undefined : automationState(automationText);
      if (automationText !== undefined && !automation) return;
      const v4 = sequence !== undefined;
      if (v4 && (!github || !pages || +sequence > 0xffffffff)) return;
      if (version >= 6 && !automation) return;
      if (pages && (!layout(pages,active,version) || (!v4 && /[pvi]/.test(pages)))) return;
      if (+b < 5 || +b > 100 || +f > 127 || (+f & 96) === 32 || +index > +count || (+index === 0) !== (+count === 0)) return;
      const d = devices.get(id) ?? {id,pending:null,result:null};
      d.v4 = v4;
      let extra;
      if (v4) {
        if (action !== '-' && d.sequence !== sequence) {
          if (!github.action(action)) return;
          d.sequence = sequence;
        }
        const g = github.snapshot();
        extra = githubHeaders(key, nonce, sequence, g);
        if (active) {
          // Aggregate live subscriptions; different panels must not cancel each other's refresh.
          let requested = pages;
          for (const other of devices.values()) {
            if (other !== d && other.widgets >= 5 && fresh(other)) requested += other.pages;
          }
          const values = provider(g,[...new Set(requested)].join(''));
          Object.assign(extra, widgetHeaders(key,nonce,sequence,d,pages,active,values,sourceReport ? phoneCatalog() : undefined));
        }
        if (sourceReport || g.authenticated || g.state === 'pending' || privatePages(pages)) {
          for (const name of ['GitHub','Widgets']) {
            const field = 'X-Meter-' + name;
            if (extra[field]) extra[field] = seal(key,nonce,name.toLowerCase(),extra[field]);
          }
        }
      }
      if (active) d.widgets = version; else delete d.widgets;
      expire(d);
      if (ack === d.pending?.id) { d.result = ok === '1' ? 'Display acknowledged' : 'Display could not apply the request'; d.pending = null; }
      Object.assign(d,{automation,brightness:+b, night:n==='1', autoDim:a==='1', flags:+f,index:+index,count:+count,ota,pages,bindings,address,release,seen:clock()});
      devices.delete(id); devices.set(id,d);
      if (devices.size > 16) devices.delete(devices.keys().next().value);
      if (d.pending && /^(schedule|carousel|offline)-/.test(d.pending.action) && !permitted(d.pending.action, d)) {
        d.pending = null; d.result = 'Display no longer supports this request';
      }
      if (d.pending && !canAdd(d.pending.action, pages)) {
        d.pending = null; d.result = 'Connect the source before adding this widget';
      }
      if (!d.pending) return extra;
      const command = `${id}:${d.pending.id}:${d.pending.action}`;
      return {...extra,'X-Meter-Command':command,'X-Meter-Command-Proof':settingsProof(key,'command',nonce,command)};
    },
  };
}
