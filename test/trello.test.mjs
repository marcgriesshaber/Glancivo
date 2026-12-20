import test from 'node:test';
import assert from 'node:assert/strict';
import {readTrello} from '../src/trello.mjs';

// Synthetic calendar capability, never a real URL or account secret.
const link = 'https://trello.com/calendar/' + 'a'.repeat(24) + '/fixture-member/fixture-secret.ics';
const second = link.replace('fixture-member', 'other-member');
process.env.TZ = 'Etc/UTC';
const now = Date.parse('2026-12-20T12:00:00Z');
const ics = (...events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.map(e => `BEGIN:VEVENT\n${e}\nEND:VEVENT`), 'END:VCALENDAR'].join('\r\n');
const event = (end, extra = '') => `DTEND:${end}\n${extra || 'SUMMARY:PRIVATE CARD'}`;
function setup(t, body = ics(), status = 200, headers = {}) {
  const calls = [];
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({url, options});
    return new Response(body, {status, headers});
  });
  return calls;
}
function safe(result) {
  assert.deepEqual(Object.keys(result), ['U', 'V']);
  for (const w of Object.values(result)) {
    for (const [k, max] of Object.entries({value:12,label:26,detail:28,note:28,chart:84})) {
      assert.equal(typeof w[k], 'string');
      assert.ok(w[k].length <= max, `${k}: ${w[k]}`);
      assert.match(w[k], k === 'chart' ? /^[0-9]*$/ : /^[\x20-\x7e]*$/);
    }
  }
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|fixture|trello\.com|BEGIN:|secret/i);
  return result;
}
const failed = r => { safe(r); assert.equal(r.U.label, 'Trello unavailable'); assert.equal(r.U.value, '--'); };

test('real end dates, local today boundaries, overdue today, future and no title leaks', async t => {
  const calls = setup(t, ics(
    event('20261220T000000Z'), event('20261220T115959Z'),
    event('20261220T130000Z', 'DTSTART:20261218T090000Z\nUID:one\nSUMMARY:PRIVATE'),
    event('20261221T000000Z'), event('20261219T235959Z'),
    'DTSTART:20261220T140000Z\nSUMMARY:PRIVATE START ONLY'));
  const r = safe(await readTrello({feed:link}));
  assert.equal(r.U.value, '3'); assert.equal(r.U.label, 'Cards'); assert.equal(r.U.detail, '2 past due today');
  assert.equal(r.U.note, 'Next at 13:00'); assert.equal(r.V.value, '13:00');
  assert.equal(r.V.label, 'Today'); assert.equal(r.V.detail, 'In 1h');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, link);
  assert.equal(calls[0].options.method, 'GET'); assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].options.credentials, 'omit');
  assert.deepEqual(calls[0].options.headers, {Accept:'text/calendar'});
  assert.ok(calls[0].options.signal instanceof AbortSignal);
});

test('explicit DUE beats start and end; all-day end is exclusive and all-day remains upcoming', async t => {
  setup(t, ics('DTSTART;VALUE=DATE:20261219\nDTEND;VALUE=DATE:20261221',
    'DTSTART:20261218T000000Z\nDTEND:20261223T000000Z\nDUE:20261221T110000Z'));
  const r = safe(await readTrello({feed:link}));
  assert.equal(r.U.value, '1'); assert.equal(r.V.value, 'All day'); assert.equal(r.V.label, 'Today'); assert.equal(r.V.detail, 'Due today');
});

test('statuses, alarms, folded properties, explicit UTC parameters and UID deduplication', async t => {
  const calls = setup(t, ics(event('20261220T130000Z', 'UID:same\nSUMMARY:PRIVATE\n folded\nBEGIN:VALARM\nDTEND:20261220T000000Z\nEND:VALARM'),
    event('20261220T130000Z', 'UID:same'),
    event('20261220T120000Z', 'STATUS:CANCELLED'),
    event('20261220T120000Z', 'STATUS:COMPLETED'),
    event('20261220T120000Z', 'COMPLETED:20261219T000000Z'),
    event('20261220T120000Z', 'PERCENT-COMPLETE:100'),
    'DTEND;TZID=UTC;VALUE=DATE-TIME:20261221T100000Z'));
  const r = safe(await readTrello({feed:` \n${link}\r\n${link}\n${second}\n`}));
  assert.equal(r.U.value, '1'); assert.equal(calls.length, 2);
});

test('unconfigured, valid empty, start-only and past-only calendars are distinct from failure', async t => {
  const calls = setup(t);
  for (const feed of ['', ' \r\n ']) assert.equal(safe(await readTrello({feed})).U.label, 'Connect Trello');
  assert.equal(calls.length, 0);
  let r = safe(await readTrello({feed:link}));
  assert.equal(r.U.value, '0'); assert.equal(r.V.value, 'None');
  globalThis.fetch = async () => new Response(ics(event('20261219T000000Z'), 'DTSTART:20261220T190000Z'));
  r = safe(await readTrello({feed:link})); assert.equal(r.U.value, '0'); assert.equal(r.V.value, 'None');
});

test('strict URL validation rejects every input before any request', async t => {
  const calls = setup(t);
  const bad = [undefined, null, 123, [], 'http'+link.slice(5), link.replace('trello.com', 'trello.com.evil.test'),
    link.replace('trello.com', 'evil.test@trello.com'), link.replace('trello.com', 'trello.com:443'),
    link+'?key=x', link+'#x', link.replace('/calendar/', '/api/'), link.replace('fixture-secret', '%66ixture-secret'),
    link.replace('/calendar/', '/x/../calendar/'), link.replace('https:', 'webcal:'), link.replace('trello.com', 'www.trello.com'),
    link+'\nhttps://localhost/a.ics', 'x'.repeat(8193),
    Array.from({length:9}, (_,i) => link.replace('fixture-member', `member${i}`)).join('\n')];
  for (const feed of bad) failed(await readTrello({feed}));
  assert.equal(calls.length, 0);
});

test('malformed structure, invalid dates, ambiguity, floating time and recurrence fail closed', async t => {
  setup(t);
  const bodies = ['', '<html>PRIVATE</html>', 'BEGIN:VCALENDAR', ics().replace('END:VCALENDAR',''),
    ics(event('20260230T120000Z')), ics(event('20261220T240000Z')), ics(event('20261220T120060Z')),
    ics(event('20261220T120000')), ics('DTEND;TZID=Europe/Berlin:20261220T120000'),
    ics('DTEND;VALUE=DATE:20260230'), ics('DTEND:20261220T130000Z\nDTEND:20261220T140000Z'),
    ics(event('20261220T120000Z','DTSTART:20261221T120000Z')),
    ics(event('20261220T120000Z','RRULE:FREQ=DAILY')), ics(event('20261220T120000Z','STATUS:UNKNOWN')),
    ics(event('20261220T120000Z','UID:conflict'),event('20261221T120000Z','UID:conflict')),
    ics(event('20261220T120000Z')).replace('END:VEVENT','END:VALARM'),
    ics('DTEND;VALUE=DATE;VALUE=DATE:20261220')];
  for (const body of bodies) {
    globalThis.fetch = async () => new Response(body);
    failed(await readTrello({feed:link}));
  }
});

test('HTTP, redirect, MIME, transport and partial multi-board failure never leak', async t => {
  setup(t);
  for (const status of [204, 301, 302, 401, 403, 404, 429, 500]) {
    globalThis.fetch = async () => new Response(status === 204 ? null : 'PRIVATE', {status});
    failed(await readTrello({feed:link}));
  }
  globalThis.fetch = async () => new Response(ics(), {headers:{'content-type':'text/html'}});
  failed(await readTrello({feed:link}));
  globalThis.fetch = async () => { throw Error(link+' PRIVATE'); };
  failed(await readTrello({feed:link}));
  globalThis.fetch = async url => new Response(url === link ? ics(event('20261220T130000Z')) : 'PRIVATE');
  failed(await readTrello({feed:`${link}\n${second}`}));
  globalThis.fetch = async () => ({status:200, redirected:true, body:null});
  failed(await readTrello({feed:link}));
});

test('bounded declared and streaming body sizes, UTF-8 and supported MIME', async t => {
  setup(t);
  for (const headers of [{'content-length':'1048577'}, {'content-length':'invalid'}]) {
    globalThis.fetch = async () => new Response(ics(), {headers});
    failed(await readTrello({feed:link}));
  }
  let cancelled = false;
  globalThis.fetch = async () => new Response(new ReadableStream({
    pull(c) { c.enqueue(new Uint8Array(600000)); }, cancel() { cancelled = true; },
  }));
  failed(await readTrello({feed:link})); assert.ok(cancelled);
  globalThis.fetch = async () => new Response(new Uint8Array([0xff]));
  failed(await readTrello({feed:link}));
  for (const type of ['text/calendar; charset=utf-8','text/plain','application/octet-stream']) {
    globalThis.fetch = async () => new Response(ics(), {headers:{'content-type':type}});
    assert.equal((await readTrello({feed:link})).U.value, '0');
  }
});

test('one bounded timeout covers stalled request and stalled response body', async t => {
  setup(t);
  let fire, requestedSignal;
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => { assert.equal(ms,10000); fire = callback; return 123; });
  t.mock.method(globalThis, 'clearTimeout', () => {});
  for (const body of [false,true]) {
    globalThis.fetch = async (_url, {signal}) => {
      requestedSignal = signal;
      if (!body) return new Promise(() => {});
      return new Response(new ReadableStream({start() {}}));
    };
    const pending = readTrello({feed:link});
    await new Promise(resolve => setImmediate(resolve));
    fire(); failed(await pending); assert.ok(requestedSignal.aborted);
  }
});

test('local calendar boundaries follow the system zone across short and long DST days', async t => {
  setup(t);
  t.after(() => { process.env.TZ = 'Etc/UTC'; });
  process.env.TZ = 'America/New_York';
  const cases = [
    // Spring day is 23 hours; next midnight is 04:00Z.
    ['2026-03-08T05:30:00Z', ['20260308T045959Z', '20260308T050000Z', '20260309T035959Z', '20260309T040000Z'], '23:59', 'In 22h 30m'],
    // Autumn day is 25 hours; next midnight is 05:00Z.
    ['2026-11-01T04:30:00Z', ['20261101T035959Z', '20261101T040000Z', '20261102T045959Z', '20261102T050000Z'], '23:59', 'In 1d'],
  ];
  for (const [instant, ends, time, relative] of cases) {
    Date.now = () => Date.parse(instant);
    globalThis.fetch = async () => new Response(ics(...ends.map(end => event(end))));
    const r = safe(await readTrello({feed:link}));
    assert.equal(r.U.value, '2'); assert.equal(r.U.detail, '1 past due today');
    assert.equal(r.V.label, 'Today'); assert.equal(r.V.value, time);
    assert.equal(r.V.detail, relative);
  }
});

test('DST clock jumps and repeats use local display time and elapsed remaining time', async t => {
  setup(t);
  t.after(() => { process.env.TZ = 'Etc/UTC'; });
  process.env.TZ = 'America/New_York';
  for (const [instant, end, time] of [
    ['2026-03-08T06:30:00Z', '20260308T073000Z', '03:30'],
    ['2026-11-01T05:30:00Z', '20261101T063000Z', '01:30'],
  ]) {
    Date.now = () => Date.parse(instant);
    globalThis.fetch = async () => new Response(ics(event(end)));
    const r = safe(await readTrello({feed:link}));
    assert.equal(r.V.value, time); assert.equal(r.V.detail, 'In 1h');
  }
});

test('all-day dates stay timezone neutral and timed deadlines use local today and tomorrow', async t => {
  setup(t);
  t.after(() => { process.env.TZ = 'Etc/UTC'; });
  for (const [zone, instant] of [
    ['America/Los_Angeles', '2026-12-21T07:30:00Z'],
    ['Pacific/Kiritimati', '2026-12-20T09:30:00Z'],
  ]) {
    process.env.TZ = zone;
    Date.now = () => Date.parse(instant);
    globalThis.fetch = async () => new Response(ics('DTEND;VALUE=DATE:20261221', 'DUE;VALUE=DATE:20261221'));
    let r = safe(await readTrello({feed:link}));
    assert.equal(r.U.value, '1'); assert.equal(r.V.value, 'All day'); assert.equal(r.V.label, 'Today');
    globalThis.fetch = async () => new Response(ics('DUE;VALUE=DATE:20261221'));
    r = safe(await readTrello({feed:link}));
    assert.equal(r.U.value, '0'); assert.equal(r.V.label, 'Tomorrow');
    const tomorrow = new Date(2026, 11, 21, 15, 30).toISOString().replace(/[-:]/g, '').replace('.000', '');
    globalThis.fetch = async () => new Response(ics(event(tomorrow)));
    r = safe(await readTrello({feed:link}));
    assert.equal(r.V.value, '15:30'); assert.equal(r.V.label, 'Tomorrow');
    assert.equal(r.U.note, 'Tomorrow at 15:30');
    assert.doesNotMatch(JSON.stringify(r), /UTC|Calendar deadlines/);
  }
});
