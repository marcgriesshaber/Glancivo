# Read-only Trello deadlines

`src/trello.mjs` exports `async readTrello({feed})` for Node.js 20+.
`feed` is a string containing one private personal board iCalendar HTTPS URL
per line. Blank lines and duplicate URLs are ignored. No npm dependencies,
app registration, REST API key, account login, or write operations are needed.
Choose **Account → Add account → Trello** on the computer running the companion.

Get the URL yourself in Trello: open the board's Calendar view, select
**Sync to personal calendar**, enable the URL if necessary, and copy it.
Alternatively, use the Calendar Power-Up settings and **Enable sync**.
Repeat for each board. See Trello's official
[calendar link instructions](https://support.atlassian.com/trello/docs/using-trello-with-google-calendar/)
and [Calendar Power-Up documentation](https://support.atlassian.com/trello/docs/using-the-calendar-power-up/).
A board administrator may need to enable feeds.

The supported URL shape is `https://trello.com/calendar/<board>/<segment>/<segment>.ics`:
`board` is 24 lowercase hexadecimal characters; the remaining two segments
contain 1–128 ASCII letters, digits, underscores or hyphens. Paste the original
personal feed link; arbitrary Trello pages, other hosts/subdomains, webcal,
HTTP, userinfo, explicit ports, queries, fragments and encoded paths are rejected.
Do not paste a real link into chat, source code, fixtures, logs or CI.
Anyone with the URL can read its calendar. The companion saves the link locally until disconnected.
The caller must keep configuration private and avoid logging fetch arguments.

```js
import {readTrello} from './src/trello.mjs';
// privateFeedText is supplied by the owner's private local configuration.
const widgets = await readTrello({feed: privateFeedText});
```

The result has exactly `U` (today's due count) and `V` (next upcoming deadline).
Each widget has ASCII string fields `value`, `label`, `detail`, `note`, `chart`,
limited to 12, 26, 28, 28 and 84 characters respectively. `chart` is empty;
nonempty charts would contain digits only. No card titles, descriptions, URLs,
UIDs, board/member names, raw server errors or response bodies are returned.
Firmware titles are **Due today** for U and **Next deadline** for V.
`U.value` is the count, with label **Cards**, an optional detail such as
**2 past due today**, and a useful next-deadline note such as **Next at 14:30**
or **Tomorrow at 15:30**. `V.value` is the local **HH:MM**, **All day**, or
**None**; its label is **Today**, **Tomorrow**, or a readable date such as
**Dec 23** (including the year when different). Its detail gives elapsed time
remaining, such as **In 2h 30m**, or **Due today** for an all-day deadline.
Unused fields are blank. Card names and technical timezone labels are omitted.

Calendar today and displayed times use the companion's system time zone,
including daylight saving changes. All-day dates keep their written calendar
date regardless of time zone. `U` includes earlier timed deadlines today;
`V` excludes elapsed timed deadlines but includes an all-day deadline throughout
its local calendar day. Earlier overdue dates are excluded from both. The count covers the selected boards' calendar events,
not an assigned-to-me filter or a guarantee of every card/checklist item.

Parsing uses explicit `DUE` when present, otherwise `DTEND`; `DTSTART` is
never substituted for a due date. This avoids counting a card's start date.
Timed dates must be UTC iCalendar `YYYYMMDDTHHMMSSZ`; optional `TZID=UTC`
or `TZID=Etc/UTC` is accepted. `VALUE=DATE` dates are supported. As required by
[iCalendar](https://www.rfc-editor.org/rfc/rfc5545), an all-day `DTEND` is
exclusive, so the preceding date is the deadline; an explicit `DUE` is inclusive.
Start-only events are ignored. Completed/cancelled events are excluded when
marked by `STATUS:COMPLETED`, `STATUS:CANCELLED`, `COMPLETED`, or
`PERCENT-COMPLETE:100`. Completion that the feed does not expose cannot be
inferred. Folded lines and nested alarms are supported. Identical event UIDs
are counted once across feeds; conflicting deadlines for one UID fail closed.
Floating/local times, recurrence and ambiguous/invalid due dates are not guessed.

An empty configuration returns **Connect Trello**. A valid empty calendar returns
zero and **None**. Invalid configuration, malformed calendars,
unsupported date formats, HTTP/transport errors, redirects, or any failed board
return **Trello unavailable** for both widgets. Partial board counts are never
presented as complete results. Feeds must contain a complete VERSION:2.0
VCALENDAR; private calendar bodies stay only in request-local memory.

Requests are GET-only, with redirect rejection, omitted credentials and no
referrer. Only standard HTTPS certificate verification is used. There is one
10-second total timeout covering all requests and streamed bodies, at most
eight unique feeds, 8192 configuration characters, and 1 MiB decoded body bytes
per feed. Oversized declared or streamed lengths fail; streams are cancelled and
requests aborted after completion/failure. HTML and unexpected MIME types are
rejected. There are no retries, persistence or background refreshes. The caller
controls polling; Trello/calendar caching can delay updates.

Run the synthetic offline tests (no real credentials or network calls):

```sh
node test/trello.test.mjs
```

Tests cover local date boundaries, positive/negative time zones, short and long
DST days, clock jumps/repeats, real end versus start dates, all-day/exclusive ends,
explicit due dates, statuses, deduplication, folded lines/alarms, empty calendars,
URL restrictions, malformed calendars, invalid dates, transport and HTTP errors,
partial failures, MIME/UTF-8 validation, body caps and stalled requests/bodies.
Live owner-account feed compatibility remains unverified.
