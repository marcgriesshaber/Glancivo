# Agent monitoring

`src/agents.mjs` exports `async readAgents({url, token})`. It performs read-only
GET requests to newline-separated JSON status URLs and returns E/I/J/L widgets.
Choose **Account → Add account → AI Agents** in the desktop companion. Use
`http://127.0.0.1:9477/status` for a local Hermes exporter, then add its pages under Widgets.

## Verified Hermes interface

Reviewed official Nous public documentation on 2026-12-20:

- [Observer hooks](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/developer-guide/observer-hooks.md): turn start/end and tool lifecycle semantics.
- [Event hooks](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/features/hooks.md): `register(ctx)` / `ctx.register_hook`, CLI and gateway operation, and `kanban_task_completed`.
- [Plugin management](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/features/plugins.md): explicit plugin enablement.

These sources document hooks; a stable REST endpoint supplying the requested
aggregate monitoring fields was not verified. The implementation therefore uses
an actual in-process hook exporter rather than guessing a Hermes REST route or
scraping sessions. Use a Hermes release with the `on_human_input_request` and
`on_human_input_resolved` observer hooks for clarification and approval events.

## Install exporter locally or on a VPS

Owner-run steps below create files outside this repository. No installation or
private configuration access was performed by this change.

1. Create `~/.hermes/plugins/hermes-meter/` in the desired Hermes home/profile.
2. Copy `scripts/hermes-meter.py` there as `__init__.py`.
3. Copy `scripts/hermes-meter.yaml` as `plugin.yaml` in that directory:

   ```yaml
   name: hermes-meter
   version: "1.0.0"
   description: Read-only numeric lifecycle monitoring
   ```

4. Run `hermes plugins enable hermes-meter` for that home/profile and restart
   Hermes with `HERMES_METER_PORT=9477` in its process environment. Check plugin
   load success using Hermes' normal plugin management. This requires a release
   supporting all five hooks registered in the script.
5. From that host, GET `http://127.0.0.1:9477/status`. Perform a real turn and
   confirm `active` appears and transitions back to zero. A completed tool call
   increments `activity`; a kanban completion increments `completed` only in the
   process receiving that event.

The exporter is a Python standard-library plugin loaded into the real Hermes
process. Running it standalone deliberately fails: a separate process cannot
observe Hermes lifecycle callbacks. It binds only IPv4 loopback, exposes only
`GET /status`, does not log requests, and has no event ingestion/write endpoint.
Hook callbacks return no directives. They ignore messages, history, arguments,
results, summaries, model/provider details and errors. Only opaque lifecycle IDs
are retained in memory to track active sessions and deduplicate completed tasks;
IDs never leave the process. State is lost on restart. The completed-task ID set
is retained for the process lifetime, so memory grows with observed task count.

Each instrumented process needs a distinct port. A gateway covers only sessions
whose hooks run in that process; CLI and kanban workers are separate processes.
Do not enable this on multiple same-host processes with the same port. Use
per-process environments/profiles and list each independent status endpoint.
Child workers inheriting an already-used port need separate configuration; this
exporter does not auto-discover them or claim fleet-wide coverage.

For a remote VPS, either forward the loopback port using the owner's existing
SSH access (`ssh -N -L 9477:127.0.0.1:9477 USER@VPS`) and read the local loopback
URL, or place an owner-managed HTTPS reverse proxy in front of loopback. The
proxy must use a publicly trusted certificate (or an owner-configured trusted CA)
and enforce access controls, optionally a bearer token. Do not expose the Python
HTTP listener publicly. TLS validation stays enabled; there is no bypass option.
No cloud relay is required. Multiple VPS tunnels can use different local ports.

## JSON status contract for Hermes and other agents

Each URL identifies one independent monitoring scope. It must return HTTP 200
with `Content-Type: application/json` and a JSON object such as this **schema
example, not live data**:

```json
{
  "version": 1,
  "observedAt": "2026-12-20T12:00:00Z",
  "active": 2,
  "waiting": 1,
  "completed": 7,
  "activity": 14
}
```

Generate `observedAt` from a current authoritative snapshot, not by retimestamping
a stale cache. Counts must be nonnegative safe integers; omit unknown metrics.
The reader rejects snapshots older than 120 seconds or more than 30 seconds in
the future. Extra fields are ignored and never displayed. Keep endpoint output
numeric only; never put prompts, task names, identifiers or credentials in it.
Other agents can supply this protocol from their supported hooks/status API.

| Widget | Field | Meaning |
| --- | --- | --- |
| E | active | Currently executing agent sessions |
| I | waiting | Outstanding requests for human input |
| J | completed | Distinct completed tasks observed since exporter start |
| L | activity | Completed tool dispatch callbacks since exporter start |

Hermes exports E after its first observed turn, I from paired human input events,
J and L from Kanban and tool events. Idle, blocked and
interrupted are not evidence of waiting for human input. Interrupted/failed
turns remove the session from E and never increment J. J counts kanban tasks,
not chat turns. L counts `post_tool_call` dispatch outcomes, including errors or
blocks when Hermes emits them; it is activity, not a success rate or percent.
This exporter does not invent progress percentages or charts. It does not
provide historic totals, tasks completed before loading, or uninstrumented
processes. Before the first turn E remains unavailable rather than assuming the
installed lifecycle hooks work. J/L zero means no callbacks observed since start.

For each field, all configured sources must report a valid count or its widget
is `--` with coverage information. Successful partial totals are never presented
as complete. Counts are summed; use non-overlapping scopes and the same metric
semantics/epoch convention across providers. Exact duplicate URL lines are
removed; aliases and overlapping aggregators cannot be detected automatically.
Provider text never enters the widget. Fields are ASCII and bounded to
value/label/detail/note/chart lengths 12/26/28/28/84. Charts are empty because no
verified history is available. Totals too long for the display are unavailable.

## Reader use and transport

```js
import {readAgents} from '../src/agents.mjs';
const widgets = await readAgents({
  url: 'http://127.0.0.1:9477/status\nhttps://agents.example.org/status'
});
```

HTTPS is required except literal localhost/127.0.0.1/::1 HTTP. URLs containing
userinfo, queries or fragments are rejected before any request. Use only
owner-selected endpoints: this reader intentionally supports private network
hosts for local/VPS monitoring and is not an SSRF boundary for untrusted input.
At most 16 unique endpoints and 8192 configuration characters are accepted.
Requests run concurrently with a five-second timeout and 16 KiB response limit;
redirects fail. No cookies, file access or persistence are used. Standard Node
TLS verification applies; do not globally disable it in the parent process.

An optional `token` supplied by the owner at runtime becomes an Authorization
bearer header only for the origin of the first URL and URLs with that same
scheme/host/port. Other origins are queried anonymously. Put the intended
authenticated origin first. Separate calls are needed for independently
credentialed origins. Never put tokens in URLs, source, logs, screenshots or
examples. Errors and response bodies are not returned or logged. Poll at a
reasonable owner-selected interval (for example 15 seconds); the reader has no
background polling or cache and never reuses a failed snapshot.

## Verification

Run `node --test test/agents.test.mjs` (or `node test/agents.test.mjs` where the
sandbox disallows the test runner's subprocess setup). Tests cover aggregation,
origin isolation, unsafe URLs, missing/stale/invalid data, size limits, sanitized
errors, display bounds, exporter lifecycle/deduplication and HTTP behavior.
Socket integration tests skip explicitly on EPERM/EACCES; the Python hook tests
still run. No live Hermes, private stores or credentials are required. Owner-run
Hermes callback, remote TLS/proxy and long-running validation remain deployment
gaps; fixture callbacks are not evidence that an installed Hermes version works.
