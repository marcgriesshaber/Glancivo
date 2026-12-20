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
  return widget(String(count), 'Active alerts', 'Grafana Alertmanager', 'Suppressed alerts excluded');
}
function metric(data, unit) {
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
  return widget(value, 'Prometheus instant', unit, 'Latest query result');
}

/** Read independent Grafana summaries. Failed resources are omitted, never guessed. */
export async function readGrafana({url, token = '', uid = '', query = '', unit = ''} = {}) {
  if (typeof url !== 'string' || !url || [token, uid, query, unit].some(x => typeof x !== 'string') ||
      url.length > 4096 || token.length > 4096 || /[^\x21-\x7e]/.test(token) ||
      (uid && !/^[A-Za-z0-9_-]{1,256}$/.test(uid)) || query.length > 16384 || unit.length > 256 || Boolean(uid) !== Boolean(query)) {
    throw Error('Invalid Grafana configuration');
  }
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
  } catch { return {}; }
  if (base.protocol === 'http:' && (!addresses.length || addresses.some(a =>
    token ? addressKind(a.address) !== 'loopback' : addressKind(a.address) === 'public'))) {
    throw Error('HTTP requires private LAN; bearer requires HTTPS or loopback');
  }
  base.pathname = base.pathname.replace(/\/+$/, '') + '/';
  const result = {};
  const read = async (key, path, convert) => {
    try { result[key] = convert(await getJSON(new URL(path, base), token, addresses, signal)); }
    catch { /* No response bodies, credentials, URLs or server errors escape. */ }
  };
  const tasks = [read('G', 'api/alertmanager/grafana/api/v2/alerts?active=true&silenced=false&inhibited=false', alerts)];
  if (uid && query) {
    tasks.push(read('Q', `api/datasources/proxy/uid/${encodeURIComponent(uid)}/api/v1/query?${new URLSearchParams({query})}`,
      data => metric(data, token ? unit.split(token).join('') : unit)));
  }
  await Promise.all(tasks);
  return result;
}
