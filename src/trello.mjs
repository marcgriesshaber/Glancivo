// Read-only, aggregate-only adapter. Feed URLs and calendar text never leave this module.
const MAX_BYTES = 1024 * 1024;
const MAX_FEEDS = 8;
const TIMEOUT_MS = 10000;
const DAY = 86400000;
const widget = (value, label, detail = '', note = '') => ({value, label, detail, note, chart: ''});
const unavailable = () => ({
  U: widget('--', 'Trello unavailable', 'Check calendar feed'),
  V: widget('--', 'Trello unavailable', 'Check calendar feed'),
});

// Calendar dates use local components; DATE values retain their written date.
const dayKey = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
const localTime = time => {
  const d = new Date(time);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const calendarDay = row => row.allDay ? row.time : dayKey(new Date(row.time));
const deadlineTime = row => {
  if (!row.allDay) return row.time;
  const d = new Date(row.time);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();
};
function dayLabel(day, today) {
  if (day === today) return 'Today';
  if (day === today + DAY) return 'Tomorrow';
  const d = new Date(day);
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  return `${month} ${d.getUTCDate()}${d.getUTCFullYear() === new Date(today).getUTCFullYear() ? '' : `, ${d.getUTCFullYear()}`}`;
}
function remaining(time, now) {
  const minutes = Math.ceil((time - now) / 60000);
  if (minutes === 0) return 'Due now';
  if (minutes < 60) return `In ${minutes} min`;
  const hours = Math.floor(minutes / 60), mins = minutes % 60;
  if (hours < 24) return `In ${hours}h${mins ? ` ${mins}m` : ''}`;
  const days = Math.floor(hours / 24), rest = hours % 24;
  return `In ${days}d${rest ? ` ${rest}h` : ''}`;
}

function urls(feed) {
  if (typeof feed !== 'string' || feed.length > 8192) throw Error();
  const lines = [...new Set(feed.split(/\r?\n/).map(x => x.trim()).filter(Boolean))];
  if (lines.length > MAX_FEEDS) throw Error();
  for (const line of lines) {
    // Validate the original spelling too: URL normalization must not admit traversal,
    // encoded delimiters, userinfo, arbitrary endpoints, ports, queries or fragments.
    if (!/^https:\/\/trello\.com\/calendar\/[a-f0-9]{24}\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]{1,128}\.ics$/.test(line)) throw Error();
    const u = new URL(line);
    if (u.origin !== 'https://trello.com') throw Error();
  }
  return lines;
}

function date(property) {
  const {params, value} = property;
  if (params.some(p => !['VALUE=DATE', 'VALUE=DATE-TIME', 'TZID=UTC', 'TZID=Etc/UTC'].includes(p))) throw Error();
  if (new Set(params.map(p => p.split('=')[0])).size !== params.length) throw Error();
  const allDay = params.includes('VALUE=DATE');
  if (allDay && params.some(p => p.startsWith('TZID='))) throw Error();
  const m = value.match(allDay ? /^(\d{4})(\d{2})(\d{2})$/ : /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!m || +m[1] < 1000) throw Error();
  const parts = [+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)];
  const time = Date.UTC(parts[0], parts[1] - 1, parts[2], ...parts.slice(3));
  const d = new Date(time);
  if ([d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()].some((n, i) => n !== parts[i])) throw Error();
  return {time, allDay};
}

function parse(text) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').trim().split('\n');
  const stack = [], events = [];
  let event, closed = false, version = false;
  for (const line of lines) {
    if (!line || line.length > 16384 || /[\r\x00]/.test(line)) throw Error();
    const match = /^([A-Za-z0-9-]+)((?:;[^:]*)?):(.*)$/.exec(line);
    if (!match) throw Error();
    const [, rawName, rawParams, value] = match;
    const name = rawName.toUpperCase();
    if (name === 'BEGIN') {
      if (closed || (!stack.length && value !== 'VCALENDAR') ||
          (stack.length && !((stack.length === 1 && ['VEVENT', 'VTIMEZONE'].includes(value)) ||
          (stack.at(-1) === 'VEVENT' && value === 'VALARM') ||
          (stack.at(-1) === 'VTIMEZONE' && ['STANDARD', 'DAYLIGHT'].includes(value))))) throw Error();
      stack.push(value);
      if (value === 'VEVENT') event = new Map();
    } else if (name === 'END') {
      if (stack.pop() !== value) throw Error();
      if (value === 'VEVENT') { events.push(event); event = null; }
      if (value === 'VCALENDAR') closed = true;
    } else {
      if (!stack.length) throw Error();
      if (stack.length === 1 && name === 'VERSION') {
        if (version || value !== '2.0' || rawParams) throw Error();
        version = true;
      }
      if (stack.at(-1) !== 'VEVENT') continue;
      if (!['UID', 'DUE', 'DTSTART', 'DTEND', 'STATUS', 'COMPLETED', 'PERCENT-COMPLETE', 'RRULE', 'RDATE', 'RECURRENCE-ID'].includes(name)) continue;
      if (event.has(name)) throw Error();
      event.set(name, {value, params: rawParams ? rawParams.slice(1).split(';') : []});
    }
  }
  if (!closed || stack.length || !version) throw Error();
  return events.map(e => {
    const status = e.get('STATUS')?.value;
    if (status && !['TENTATIVE', 'CONFIRMED', 'CANCELLED', 'COMPLETED', 'NEEDS-ACTION', 'IN-PROCESS'].includes(status)) throw Error();
    if (['CANCELLED', 'COMPLETED'].includes(status) || e.has('COMPLETED') || e.get('PERCENT-COMPLETE')?.value === '100') return null;
    if (['RRULE', 'RDATE', 'RECURRENCE-ID'].some(k => e.has(k))) throw Error();
    // A card start is never a deadline. DATE DTEND is an exclusive boundary.
    const key = e.has('DUE') ? 'DUE' : e.has('DTEND') ? 'DTEND' : null;
    if (!key) return null;
    const due = date(e.get(key));
    if (key === 'DTEND' && due.allDay) due.time -= DAY;
    if (e.has('DTSTART')) {
      const start = date(e.get('DTSTART'));
      if (start.allDay !== due.allDay || start.time > due.time) throw Error();
    }
    return {...due, uid: e.get('UID')?.value};
  }).filter(Boolean);
}

async function calendar(url, signal) {
  const response = await fetch(url, {
    method: 'GET', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
    headers: {Accept: 'text/calendar'}, signal,
  });
  let reader;
  try {
    if (response.status !== 200 || response.redirected || !response.body) throw Error();
    const length = response.headers.get('content-length');
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BYTES)) throw Error();
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (type && !['text/calendar', 'text/plain', 'application/octet-stream'].includes(type)) throw Error();
    reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) throw Error();
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
  } finally {
    if (reader) { void reader.cancel().catch(() => {}); reader.releaseLock(); }
    else if (response.body) void response.body.cancel().catch(() => {});
  }
}

export async function readTrello({feed} = {}) {
  let timer;
  const controller = new AbortController();
  try {
    const links = urls(feed);
    if (!links.length) return {
      U: widget('--', 'Connect Trello', 'Add personal calendar feed'),
      V: widget('--', 'Connect Trello', 'Add personal calendar feed'),
    };
    const now = Date.now(), today = dayKey(new Date(now));
    // One deadline for the entire operation, including streamed bodies. Race also
    // bounds a stalled transport; abort cancels the real fetch and reader.
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(Error()); }, TIMEOUT_MS);
    });
    const rows = await Promise.race([Promise.all(links.map(url => calendar(url, controller.signal))), timeout]);
    const seen = new Map();
    const dates = [];
    for (const row of rows.flat()) {
      if (row.uid) {
        const previous = seen.get(row.uid);
        if (previous && (previous.time !== row.time || previous.allDay !== row.allDay)) throw Error();
        if (previous) continue;
        seen.set(row.uid, row);
      }
      dates.push(row);
    }
    const count = dates.filter(d => calendarDay(d) === today).length;
    const past = dates.filter(d => !d.allDay && calendarDay(d) === today && d.time < now).length;
    const next = dates.filter(d => d.allDay ? d.time >= today : d.time >= now)
      .sort((a, b) => deadlineTime(a) - deadlineTime(b))[0];
    const label = next ? dayLabel(calendarDay(next), today) : '';
    const time = next ? (next.allDay ? 'All day' : localTime(next.time)) : '';
    const note = !next ? '' : next.allDay ? `${label}: all day` :
      `${label === 'Today' ? 'Next' : label} at ${time}`;
    return {
      U: widget(String(count), 'Cards', past ? `${past} past due today` : '', note),
      V: next ? widget(time, label, next.allDay ? (label === 'Today' ? 'Due today' : `Due ${label.toLowerCase()}`) : remaining(next.time, now)) :
        widget('None', '', '', ''),
    };
  } catch {
    return unavailable();
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
