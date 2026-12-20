# Direct Grafana reader

`src/grafana.mjs` exports `async readGrafana({url, token, uid, query, unit})`.
Requires Node.js 20+; no npm dependencies. Only `url` is required. All supplied
options must be strings. Optional strings default to empty. Supply both `uid`
and `query`, or neither. Choose **Account → Add account → Grafana** in the companion.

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
  Alertmanager or the pending rule count. Alert labels and annotations are discarded.
- `Q`: independent GET `api/datasources/proxy/uid/UID/api/v1/query?query=EXPRESSION`
  when UID and query are supplied. Requires a successful Prometheus scalar or
  exactly one vector sample with a finite numeric value and timestamp. Empty,
  multiple-series, histogram, NaN and infinite results are unavailable. Aggregate
  explicitly in PromQL if needed. No automatic summation or unit conversion occurs.

Alert denial does not hide a successful metric; metric failure does not hide
alerts. Failed resources are omitted, including on 401/403, malformed responses,
redirects, timeout and body overflow. Both failing returns `{}`. Invalid
configuration throws a generic error. A real zero is shown only after a valid
response. Long numbers use reduced-precision scientific notation, never a
truncated exponent. No raw server errors, labels, query text or URLs are returned.

Every widget has string fields `value`, `label`, `detail`, `note`, `chart`, limited
to 12/26/28/28/84 characters respectively. Text is printable ASCII with wire
separators removed. `unit` appears in the metric detail. Charts are empty because
an instant sample supplies no historical series; no chart data is invented.

## Transport and least permissions

Only direct HTTP(S) GET requests are made. Both requests share a five-second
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
covering subpaths, query encoding, alert/metric isolation, headers, redirects,
invalid samples, field bounds, body limits and a stalled response.

No live Grafana or Cloud credentials are required by the tests.
HTTPS/Cloud interoperability and real deployment RBAC remain unverified.
