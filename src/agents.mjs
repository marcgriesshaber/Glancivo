// Numeric-only, read-only status protocol. Never publish endpoint text or errors.
const fields = { E: ['active', 'Active agents'], I: ['waiting', 'Waiting for input'],
  J: ['completed', 'Completed tasks'], L: ['activity', 'Tool calls completed'] };
const widget = (value, label, detail = '', note = '') => ({value, label, detail, note, chart: ''});
const unavailable = detail => Object.fromEntries(Object.entries(fields).map(([key, [, label]]) =>
  [key, widget('--', label, detail, 'No verified data')]));
const count = n => Number.isSafeInteger(n) && n >= 0;
function endpoint(text) {
  const u = new URL(text);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if ((u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) ||
      u.username || u.password || u.search || u.hash) throw Error();
  return u;
}
async function snapshot(u, token) {
  const response = await fetch(u, {method: 'GET', redirect: 'error',
    signal: AbortSignal.timeout(5000), credentials: 'omit', cache: 'no-store',
    headers: {Accept: 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})}});
  if (!response.ok || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
    await response.body?.cancel(); throw Error();
  }
  const reader = response.body.getReader();
  let size = 0;
  const parts = [];
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 16384) throw Error();
      parts.push(value);
    }
  } finally { await reader.cancel(); }
  const data = JSON.parse(Buffer.concat(parts).toString('utf8'));
  const age = Date.now() - Date.parse(data?.observedAt);
  if (data?.version !== 1 || typeof data.observedAt !== 'string' || !Number.isFinite(age) || age < -30000 || age > 120000) throw Error();
  for (const [name] of Object.values(fields)) {
    if (Object.hasOwn(data, name) && !count(data[name])) throw Error();
  }
  if (!Object.values(fields).some(([name]) => Object.hasOwn(data, name))) throw Error();
  return data;
}

export async function readAgents({url, token} = {}) {
  try {
    if (typeof url !== 'string' || url.length > 8192) return unavailable('Configure status endpoints');
    const lines = [...new Set(url.split(/\r?\n/).map(s => s.trim()).filter(Boolean))];
    if (!lines.length || lines.length > 16) return unavailable('Configure status endpoints');
    // Validate the entire configuration before sending any authorization header.
    const urls = lines.map(endpoint);
    if (token !== undefined && token !== '' &&
        (typeof token !== 'string' || !/^[A-Za-z0-9._~+\/-]{1,2048}=*$/.test(token))) throw Error();
    const origin = urls[0].origin;
    const results = await Promise.all(urls.map(u => snapshot(u, u.origin === origin ? token : undefined).catch(() => null)));
    return Object.fromEntries(Object.entries(fields).map(([key, [name, label]]) => {
      const known = results.filter(r => r && Object.hasOwn(r, name));
      if (known.length !== results.length) return [key, widget('--', label,
        `${known.length}/${results.length} sources report`, 'Incomplete or unavailable')];
      const total = known.reduce((n, r) => n + r[name], 0);
      if (!count(total) || String(total).length > 12) return [key, widget('--', label, 'Count exceeds display limit', 'No verified total')];
      const other = {E:'I', I:'E', J:'L', L:'J'}[key];
      const field = fields[other][0];
      const related = results.reduce((n,r)=>n+r[field],0);
      const context = {E:'waiting for input', I:'active', J:'tool calls', L:'tasks completed'}[key];
      return [key, widget(String(total), '', count(related) ? `${related} ${context}`.slice(0,28) : '',
        key === 'J' || key === 'L' ? 'Since last restart' : '')];
    }));
  } catch { return unavailable('Invalid status configuration'); }
}
