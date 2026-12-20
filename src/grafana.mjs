import http from 'node:http';
import https from 'node:https';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';

const TIMEOUT = 5000;
const MAX_BODY = 1024 * 1024;
const text = (value, limit) => value.normalize('NFKD').replace(/\p{M}/gu, '')
  .replace(/[^ -~]|[|~]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
const widget = (value, label, detail = '', note = '') => ({
  value: text(value, 12), label: text(label, 26), detail: text(detail, 28),
  note: text(note, 28), chart: '',
});
function addressKind(address) {
  if (address.startsWith('::ffff:')) return addressKind(address.slice(7));
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    if (a === 127) return 'loopback';
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private';
  }
  if (address === '::1') return 'loopback';
  if (isIP(address) === 6 && /^(fc|fd)/i.test(address)) return 'private';
  return 'public';
}
function getJSON(url, token, addresses, signal) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.get(url, {
      signal, agent: false,
      headers: {Accept: 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})},
      // Pin the validated DNS answer; do not resolve again at connection time.
      lookup: (_host, options, done) => {
        const entries = options.family ? addresses.filter(a => a.family === options.family) : addresses;
        if (!entries.length) return done(Error('Unavailable'));
        if (options.all) done(null, entries);
        else done(null, entries[0].address, entries[0].family);
      },
    }, res => {
      if (res.statusCode !== 200 || Number(res.headers['content-length']) > MAX_BODY) {
        res.destroy(); reject(Error('Unavailable')); return;
      }
      let size = 0;
      const chunks = [];
      res.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_BODY) { res.destroy(); reject(Error('Unavailable')); }
        else chunks.push(chunk);
      });
      res.on('error', () => reject(Error('Unavailable')));
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { reject(Error('Unavailable')); }
      });
    });
    req.on('error', () => reject(Error('Unavailable')));
  });
}
function alerts(data) {
  if (!Array.isArray(data) || data.some(a => !a || !['active', 'suppressed', 'unprocessed'].includes(a.status?.state))) {
    throw Error('Unavailable');
  }
  const count = data.filter(a => a.status.state === 'active').length;
  const active = data.filter(a => a.status.state === 'active');
  const severity = active.some(a => typeof a.labels?.severity === 'string');
  const countSeverity = level => active.filter(a => typeof a.labels?.severity === 'string' && a.labels.severity.toLowerCase() === level).length;
  return widget(String(count), '', severity ? `${countSeverity('critical')} critical` : '',
    severity ? `${countSeverity('warning')} warning` : '');
}
function metric(data, unit, name) {
  if (data?.status !== 'success') throw Error('Unavailable');
  const {resultType, result} = data.data ?? {};
  const sample = resultType === 'scalar' ? result :
    resultType === 'vector' && Array.isArray(result) && result.length === 1 ? result[0]?.value : null;
  if (!Array.isArray(sample) || sample.length !== 2 || !Number.isFinite(sample[0]) ||
      typeof sample[1] !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(sample[1])) throw Error('Unavailable');
  const number = Number(sample[1]);
  if (!Number.isFinite(number)) throw Error('Unavailable');
  let value = String(number);
  for (let precision = 5; value.length > 12 && precision >= 0; precision--) {
    value = number.toExponential(precision);
  }
  return widget(value, text(name, 20), unit.trim()==='€' ? 'EUR' : text(unit, 10));
}

function validateConnection({url, token = ''} = {}) {
  if (typeof url !== 'string' || !url || typeof token !== 'string' ||
      url.length > 4096 || token.length > 4096 || /[^\x21-\x7e]/.test(token)) {
    throw Error('Invalid Grafana configuration');
  }
  return {url, token};
}
async function connect(config) {
  const {url, token} = validateConnection(config);
  let base;
  try { base = new URL(url); } catch { throw Error('Invalid Grafana URL'); }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash ||
      /%(?:2f|5c|2e)/i.test(base.pathname)) throw Error('Invalid Grafana URL');
  const signal = AbortSignal.timeout(TIMEOUT);
  let addresses;
  try {
    const hostname = base.hostname.replace(/^\[|\]$/g, '');
    addresses = await Promise.race([
      lookup(hostname, {all: true}),
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('Unavailable')), {once: true})),
    ]);
  } catch { return null; }
  if (base.protocol === 'http:' && (!addresses.length || addresses.some(a =>
    token ? addressKind(a.address) !== 'loopback' : addressKind(a.address) === 'public'))) {
    throw Error('HTTP requires private LAN; bearer requires HTTPS or loopback');
  }
  base.pathname = base.pathname.replace(/\/+$/, '') + '/';
  return {base, token, addresses, signal};
}

export const metricKeys = 'QXYZefjkquwy0123456789';

// A collection is authoritative once present, so cleared legacy slots stay cleared.
export function configuredMetrics(config = {}) {
  let entries;
  if (config.metrics !== undefined) {
    if (!config.metrics || typeof config.metrics !== 'object' || Array.isArray(config.metrics)) {
      throw Error('Invalid Grafana configuration');
    }
    entries = Object.entries(config.metrics);
  } else {
    entries = ['', '2', '3', '4'].map((suffix, index) => [metricKeys[index],
      Object.fromEntries(['uid','query','unit','name'].map(f => [f, config[f + suffix] === undefined ? '' : config[f + suffix]]))]);
  }
  const result = {};
  for (const [key, values] of entries) {
    if (key.length !== 1 || !metricKeys.includes(key) || !values || typeof values !== 'object' || Array.isArray(values) ||
        Object.keys(values).some(f => !['uid','query','unit','name'].includes(f))) throw Error('Invalid Grafana configuration');
    const {uid = '', query = '', unit = '', name = ''} = values;
    if ([uid, query, unit, name].some(x => typeof x !== 'string') ||
        (uid && !/^[A-Za-z0-9_-]{1,256}$/.test(uid)) || query.length > 16384 ||
        unit.length > 256 || name.length > 256 || Boolean(uid) !== Boolean(query)) {
      throw Error('Invalid Grafana configuration');
    }
    if (uid && query) result[key] = {uid, query, unit, name};
  }
  return result;
}

/** Read independent Grafana summaries. Failed resources are omitted, never guessed. */
export async function readGrafana(config = {}, {includeAlerts = true} = {}) {
  validateConnection(config);
  const slots = configuredMetrics(config);
  const connection = await connect(config);
  if (!connection) return {};
  const {base, token, addresses, signal} = connection;
  const clean = value => token ? value.split(token).join('') : value;
  const result = {};
  const read = async (key, path, convert) => {
    try { result[key] = convert(await getJSON(new URL(path, base), token, addresses, AbortSignal.timeout(TIMEOUT))); }
    catch { /* No response bodies, credentials, URLs or server errors escape. */ }
  };
  const tasks = [];
  if (includeAlerts) tasks.push(() => read('G', 'api/alertmanager/grafana/api/v2/alerts?active=true&silenced=false&inhibited=false', alerts));
  for (const [key, {uid, query, unit, name}] of Object.entries(slots)) {
    if (uid && query) tasks.push(() => read(key,
      `api/datasources/proxy/uid/${encodeURIComponent(uid)}/api/v1/query?${new URLSearchParams({query})}`,
      data => metric(data, clean(unit), text(clean(name), 20) || `Metric ${metricKeys.indexOf(key) + 1}`)));
  }
  // Queue requests rather than starting every configured instance at once.
  let cursor = 0;
  await Promise.all(Array.from({length: Math.min(4, tasks.length)}, async () => {
    while (cursor < tasks.length) await tasks[cursor++]();
  }));
  return result;
}

// Only fetch the metric dictionary on explicit desktop selection, never on a
// display poll. Return classic identifiers, not label values or server messages.
export async function listGrafanaMetrics(config, uid) {
  if (typeof uid !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(uid)) throw Error('Invalid datasource');
  const connection = await connect(config);
  if (!connection) throw Error('Unavailable');
  const {base, token, addresses, signal} = connection;
  const path = `api/datasources/proxy/uid/${uid}/api/v1/label/__name__/values`;
  const result = await getJSON(new URL(path,base),token,addresses,signal);
  if (result?.status !== 'success' || !Array.isArray(result.data)) throw Error('Unavailable');
  const names = new Set();
  for (const name of result.data) {
    if (typeof name === 'string' && /^[a-zA-Z_:][a-zA-Z0-9_:]{0,255}$/.test(name) &&
        (!token || !name.includes(token))) names.add(name);
  }
  return [...names].sort();
}

/** Discover Prometheus datasources without returning server errors or credentials. */
export async function listGrafana(config = {}) {
  const connection = await connect(config);
  if (!connection) return [];
  const {base, token, addresses, signal} = connection;
  try {
    const data = await getJSON(new URL('api/datasources', base), token, addresses, signal);
    if (!Array.isArray(data)) return [];
    return data.filter(item => item?.type === 'prometheus' &&
      typeof item.uid === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(item.uid) &&
      typeof item.name === 'string' && (!token || (!item.uid.includes(token) && !item.name.includes(token))))
      .map(({uid, name}) => ({uid, name}));
  } catch { return []; }
}
