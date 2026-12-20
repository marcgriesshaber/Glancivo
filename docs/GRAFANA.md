# Grafana widgets

1. On the companion computer, connect with your Grafana URL (including any subpath) and a read-only token if required.
2. Under **Account → Grafana**, click **Add Grafana Metric**. Pick a Prometheus source from the list. If there is only one, it is selected automatically.
3. Choose a suggested measurement directly, or narrow the list with a category and a few words in any order. Only categories matching the source appear. Search accepts friendly names and Prometheus identifiers. Use the arrow keys to browse and Enter to preview, or click a row. Filtering alone keeps the current selection. The companion builds the query, fills in a short title, suggests a unit when known and previews the current value. For multiple series, use **Combine values** to choose an average, maximum, minimum, sum or count.
4. Under **Widgets → Grafana**, use the single repeatable **Grafana Metric** add tile. On the computer it defaults to **New metric** whenever capacity remains. Each click opens an empty independent editor; **Save metric** appends the new page. Cancelling or a failed save adds no page. To restore a removed metric, explicitly choose it from the saved list instead.
5. Use **Configure** on any active page to edit it independently. Removing a page preserves its saved configuration. Account also has one **Add Grafana Metric** control and shows only configured metrics for individual editing; saving there does not add a page. Existing configurations, including legacy metrics, are retained.

Widget protocol v9 supports the 22 keys `QXYZefjkquwy0123456789`, including numeric keys. Protocol v8 supports `QXYZ`; v7 supports `Q`. Keys are internal identities, never preallocated or numbered cards. Each instance has its own datasource, query, title and unit.

External source additions require a connected source on both desktop and phone. Existing pages can still be removed or reordered while the source is disconnected. Follow **Open Account** to connect; phone users configure connections on the paired computer. Phones can add only saved metric slots and never configure queries or send credentials.

The paired display advertises signed capability `|9` via `X-Meter-Settings-V10-Proof`. Its encrypted widget header starts with available keys and optional display titles (e.g. `@GQX|QLatency|XCPU:`) before the usual sequence and records. Older displays keep their original wire format. Phone settings expose `sources` and `grafanaMetrics` with display titles only (no query, UID, URL or token). Availability expires after two minutes without an update. Previews are simulator examples, not live readings.

**Advanced** is optional. Use it to change the title or unit, supply a custom PromQL expression, or enter a UID manually if discovery is restricted. A unit is a label, not a conversion. Suggestions depend on metric names; a matching name does not guarantee current samples. No dashboard editing rights are needed.

![Grafana metric editor with test data](assets/companion/grafana-editor.png)

## Direct Grafana reader

`src/grafana.mjs` exports `async readGrafana(config)` and `async listGrafana(config)`.
Requires Node.js 20+; no npm dependencies. Only `url` is required. All supplied
options must be strings. Optional strings default to empty. Supply both `uid`
and `query`, or neither, independently for each slot. The legacy flat string contract is
`{url, token, uid, query, unit, name, uid2, query2, unit2, name2, uid3, query3, unit3, name3, uid4, query4, unit4, name4}`.
The keyed contract is `{url, token, metrics: {Q: {uid, query, unit, name}, "0": {uid, query, unit, name}}}`. All instances share one URL and token. Keys may be omitted; legacy flat configuration remains supported. Choose **Account → Add account → Grafana** in the companion.

Use the Grafana instance base URL, including its self-hosted subpath, for example
`https://grafana.example.org/monitoring/`. Grafana Cloud uses the stack's Grafana
URL (`https://YOUR-STACK.grafana.net/`), not a direct Prometheus/Mimir endpoint
or the Cloud management API. The owner provides the Prometheus datasource UID
and PromQL expression. UID accepts letters, digits, underscores and hyphens.

```js
import {readGrafana} from '../src/grafana.mjs';
const summaries = await readGrafana({
  url: process.env.GRAFANA_URL,
  token: process.env.GRAFANA_TOKEN ?? '',
  uid: 'prometheus',
  query: 'sum(up)',
  unit: 'targets',
  name: 'Targets',
  uid2: 'prometheus',
  query2: 'sum(rate(http_requests_total[5m]))',
  unit2: 'req/s',
  name2: 'Request rate',
});
```

Do not log credentials or raw responses. The example reads credentials at runtime;
never commit them or supply live credentials to tests or agent inputs.

## Results and requests

The returned object contains successful resources only:

- `G`: active alerts from GET
  `api/alertmanager/grafana/api/v2/alerts?active=true&silenced=false&inhibited=false`.
  Counts only `status.state === "active"`; suppressed and unprocessed alerts do
  not contribute. This is the built-in Grafana Alertmanager, not every external
  Alertmanager or the pending rule count. The label is empty. When active alerts have a string severity label, detail is
  `N critical` and note is `N warning` (case-insensitive exact severity values);
  otherwise both are empty. Alert names and annotations are discarded.
- Each configured metric: independent GET `api/datasources/proxy/uid/UID/api/v1/query?query=EXPRESSION`
  when UID and query are supplied. Requires a successful Prometheus scalar or
  exactly one vector sample with a finite numeric value and timestamp. Empty,
  multiple-series, histogram, NaN and infinite results are unavailable. Aggregate
  explicitly in PromQL if needed. No automatic summation or unit conversion occurs.

Alert denial does not hide a successful metric; metric failure does not hide
alerts. Failed resources are omitted, including on 401/403, malformed responses,
redirects, timeout and body overflow. All resources failing returns `{}`. A failed slot does not hide any other slot. Invalid
configuration throws a generic error. A real zero is shown only after a valid
response. Long numbers use reduced-precision scientific notation, never a
truncated exponent. No raw server errors, labels, query text or URLs are returned.

Every widget has string fields `value`, `label`, `detail`, `note`, `chart`, limited
to 12/26/28/28/84 characters respectively. Text is printable ASCII with wire
separators removed. `name` becomes the metric label/title, sanitized to at most 20 ASCII characters,
with `Metric 1` through `Metric 4` as empty-name fallbacks. `unit` appears in
the metric detail with at most 10 ASCII characters. Metric values contain only
the number; notes are empty. Supplied names and units are limited to 256 input characters. Charts are empty because
an instant sample supplies no historical series; no chart data is invented.

## Datasource and metric discovery

Selecting a source reads `api/datasources/proxy/uid/UID/api/v1/label/__name__/values` through the same Grafana connection. The desktop receives only classic Prometheus metric identifiers, not series labels. The picker filters them locally. Metric discovery is not part of periodic display updates. If access is denied or the result exceeds the response limit, use **Advanced**. A viewer who can list Prometheus sources can connect without Grafana alert permissions; saving still requires a successful single-value query.

`await listGrafana({url, token})` uses GET `api/datasources` under the same base
subpath, DNS pinning, authentication, timeout and body limits. It returns an array
of `{uid, name}` for valid Prometheus datasource entries only; it never returns
upstream URLs or credential fields. Names are discovery choices, not automatic
tile titles. Set the desired metric `name` explicitly. Transport failures and
invalid response envelopes return `[]`; invalid connection configuration throws
a generic error. Discovery needs datasource read/list permission (for example
`datasources:read` where granular RBAC is available), in addition to query
permission if metrics will be read.

## Transport and least permissions

Only direct HTTP(S) GET requests are made. All requests in one call share a five-second
budget including DNS, connection and body transfer, with a 1 MiB maximum body
per response. DNS answers are pinned to the connection. Redirects are rejected
without following Location. TLS uses Node's normal certificate validation.
URL userinfo, query strings and fragments are rejected; use `token` for an
optional service account Bearer header. Nothing is written to disk.

HTTPS is supported for Cloud and self-hosted deployments. HTTP with a bearer
is allowed only when every resolved address is loopback. Anonymous HTTP is
allowed only when every resolved address is loopback, RFC1918 IPv4 or IPv6 ULA.
Public HTTP and link-local addresses are rejected. Anonymous LAN traffic is
unencrypted; use HTTPS where traffic confidentiality is required.

Create a dedicated, expiring Grafana service account with read access only.
Do not use an administrator account, personal browser cookies, Basic auth or a
Grafana Cloud management token. For metrics grant `datasources:query` only for
the selected datasource where granular RBAC is available. Query permissions can
expose all data available through that datasource: constrain the datasource's
upstream credentials too. No datasource editing or dashboard write permission
is needed. See the [datasource proxy API](https://grafana.com/docs/grafana/latest/developer-resources/api-reference/http-api/api-legacy/data_source/).

For `G`, allow read access to alert instances in the relevant Grafana folders
(`alert.instances:read` in Grafana RBAC). Exact scopes and basic-role capabilities
vary by edition/version; start with the narrow alerting read role supported by
the installation. Do not grant alert rule writes, silence writes, provisioning,
contact point or notification policy editing. If alerts are unnecessary, leave
alert access denied: a valid `Q` still works. If only alerts are needed, omit UID
and query so no datasource permission is necessary. OSS installations without
granular RBAC may require the Viewer basic role, which is broader than a custom
role. Anonymous access must already be intentionally enabled by the owner.

The Alertmanager endpoint follows Grafana's internal frontend API and may change
between versions; deployment compatibility must be verified by the owner. See
[Grafana's alertmanager route definitions](https://github.com/grafana/grafana/blob/main/pkg/services/ngalert/api/tooling/definitions/alertmanager.go)
and [Grafana RBAC permissions](https://grafana.com/docs/grafana/latest/administration/roles-and-permissions/access-control/custom-role-actions-scopes/).

## Verification

Run `node --test test/grafana.test.mjs` with permission to bind a local loopback
HTTP server. Tests use actual HTTP fixture servers and synthetic credentials,
covering keyed instances, legacy and sparse configuration, datasource discovery, sanitized titles/units,
severity summaries, subpaths, query encoding, alert/metric isolation, headers, redirects,
invalid samples, field bounds, body limits and a stalled response.

The synthetic Playwright suite `test/sources-browser.py` retains v7/v8, phone, no-display and legacy cases and adds a v9 case that creates ten metrics through the same add control, edits one independently, restores a saved instance, and exercises numeric keys.

No live Grafana or Cloud credentials are required by the tests.
HTTPS/Cloud interoperability and real deployment RBAC remain unverified.
