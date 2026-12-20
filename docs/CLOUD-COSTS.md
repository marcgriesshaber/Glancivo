# Direct cloud cost widgets

Choose **Account → Add account → Azure** or **AWS** on the computer running the companion.
Authentication uses the owner's existing CLI session or AWS
environment credentials. No application registration is needed. The owner
performs login separately; this module never starts an interactive login.

```js
import {readCloud} from './src/cloud-costs.mjs';

// Optional strings; subscription must be a UUID, profile a simple CLI name.
const azure = await readCloud('azure', {subscription: subscriptionId, budget: '100'});
const aws = await readCloud('aws', {profile: 'billing-reader', budget: '200.00'});
```

`readCloud(id, config = {})` resolves to one object with string fields
`{value, label, detail, note, chart}`. `id` is `azure` or `aws`. The only config
keys are optional strings `budget`, `subscription`, and `profile`. Azure uses
`subscription`; AWS uses `profile`. Unknown keys, wrong types and malformed
values fail before authentication. Budget is a positive decimal with at most
two fraction digits, at most 1 trillion. No currency symbols or separators.

`value` is actual month-to-date spend rounded to two decimals; `label` is the
provider currency. A configured budget is local input in that same currency,
not a fetched cloud budget. No currency conversion or local cost extrapolation
occurs. Negative credits remain negative; percentages over 100 are retained.

Azure optionally reads the genuine Cost Management forecast. With a budget,
`detail` is `Budget 500.00 EUR   56.9%`; otherwise it explicitly labels the bar as
`50.0% of forecast` or `63.0% of month elapsed`. The note shows `Forecast 420.00 EUR`
or `Forecast unavailable`.
The forecast total already includes actual rows: the separately queried actual
is **never added to it**. Actual spend always remains the primary value.

Azure always sends a 20-digit chart containing only `9` and `0`. Its basis is
actual / budget when configured, otherwise actual / positive forecast, otherwise
the fraction of the UTC month elapsed. Each filled digit represents five percent;
the bar is visually clamped to 0–100%, including negative credits. A zero or
negative forecast is shown in the note but cannot be a spend-progress denominator.

AWS behavior is unchanged: its note shows estimated status or budget percentage,
and its chart is empty without a budget or for negative spend.
ASCII limits remain 12/26/28/28/84 for value/label/detail/note/chart. Optional
budget percentages are omitted when needed to fit the detail. Unsupported actual
or budget magnitudes that cannot fit are rejected rather than truncated.
Missing costs are never zero; explicit provider zero costs are valid.

## Authentication and permissions

Azure runs only `az account get-access-token --resource
https://management.azure.com/ --output json`, adding `--subscription UUID` if
provided. Otherwise it uses the active subscription returned with the token.
Use a recent Azure CLI that returns UTC `expires_on`; expired or nearly expired
tokens fail. Subscription UUIDs must match when selected explicitly. The owner's
identity needs Cost Management read access at that subscription (for example,
Cost Management Reader, subject to the billing agreement's access policy).
See [Azure CLI token documentation](https://learn.microsoft.com/en-us/cli/azure/account#az-account-get-access-token).

AWS uses `aws configure export-credentials --format process`, optionally with
`--profile NAME`. This requires AWS CLI v2 with export-credentials support and
an already usable profile, including a separately established SSO session if
needed. Profile names accept ASCII letters, digits, underscore, dot and dash,
with a letter, digit or underscore first, up to 128 characters. An explicit
profile takes precedence over this module's direct environment credential path.
Without a profile, presence of any of `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY`, or `AWS_SESSION_TOKEN` selects that path: the access key
and secret must both exist, with an optional nonempty session token. Partial
environment credentials fail instead of falling back to another identity.
Otherwise the CLI's default credential resolution applies. Credential profiles
can themselves invoke credential helpers; their configuration must be trusted.
See [AWS export-credentials](https://docs.aws.amazon.com/cli/latest/reference/configure/export-credentials.html).

AWS needs `ce:GetCostAndUsage` permission and Cost Explorer enabled for the
identity's account/billing scope. The module does not enable it. Account and
organization visibility follow the existing identity's permissions.

On Linux/macOS, CLI processes use argument arrays with `shell: false`. On
Windows AWS uses `aws.exe`; Azure's `az.cmd` launcher uses `cmd.exe /d /s /c`
with fixed arguments and an optional validated UUID only. No profile, budget,
provider response or unrestricted input is interpolated into a shell command.
Install official CLIs on a trusted PATH. No credentials enter command arguments.

## HTTPS reads and semantics

Azure sends one POST to the public Azure management endpoint's subscription
[Cost Management query API](https://learn.microsoft.com/en-us/rest/api/cost-management/query/usage?view=rest-cost-management-2025-03-01),
API version `2025-03-01`, using `ActualCost`, `MonthToDate`, and a `PreTaxCost`
sum without grouping. Currency and cost columns are resolved by name. Sovereign
clouds and other billing scopes are not supported.

After a validated actual aggregate, Azure attempts a second subscription POST to
[Cost Management Forecast](https://learn.microsoft.com/en-us/rest/api/cost-management/forecast/usage?view=rest-cost-management-2025-03-01),
API version `2025-03-01`. It uses `ActualCost`, `Custom`, the full UTC calendar
month from the first day at 00:00:00 through the final day at 23:59:59,
`includeActualCost: true`, `includeFreshPartialCost: false`, and daily
`PreTaxCost` / `Sum` aggregation without filters or grouping. This is a provider
forecast, not a local linear projection. Availability depends on Azure access,
subscription history and provider support.

Forecast columns are resolved by name (`PreTaxCost`, `UsageDate`, `CostStatus`,
`Currency`) with validated types. Every calendar day must occur exactly once;
dates must be valid numeric YYYYMMDD values within the requested month. Status
must be `Actual` or `Forecast`, with no future actual or past forecast rows
(today may be either). At least one forecast row is required. Every row must
match the actual currency and contain a finite, bounded cost. Missing days,
duplicate dates, unknown status, malformed data or any nonempty pagination link
make the forecast unavailable. Pagination links are never followed. These strict
checks deliberately favor unavailable forecasts over potentially partial totals.

AWS sends one POST directly to `https://ce.us-east-1.amazonaws.com/`, calling
[GetCostAndUsage](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_GetCostAndUsage.html)
with `UnblendedCost`, monthly granularity, and the UTC month start through
**tomorrow's exclusive UTC date** to include today's available data. It does
not include future forecasts. The account scope comes from the credentials.
Standard [SigV4](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html)
uses Node's built-in SHA-256 and HMAC, region `us-east-1`, service `ce`, and signs
the session token when present. No SDK or CLI cost query is used.

Cost data may lag or change. AWS's `Estimated` flag is shown in the note, also
when a budget percentage is shown. Neither provider value is a final invoice.
AWS currently charges for Cost Explorer API requests; see
[official pricing](https://aws.amazon.com/aws-cost-management/aws-cost-explorer/pricing/).
Callers should cache results and choose a low polling frequency.

## Failure and security contract

Each call has a 20-second overall deadline covering authentication, HTTPS and
streamed JSON. The optional Azure forecast also has a five-second cap (half the
overall timeout when a smaller timeout is injected). If either deadline expires
after Azure actual spend has been validated, the call returns that actual spend
with `Forecast unavailable` and aborts transport. All other forecast failures
also preserve actual spend; failures before validated actual still reject.
CLI output is limited to 64 KiB; the HTTP body to 1 MiB. There are
no application retries, redirects or pagination follow-ups. A continuation token,
unexpected groups, missing aggregate, multiple aggregate rows, invalid currency,
nonfinite cost, invalid credential output or malformed JSON rejects the complete
actual read. No partial actual totals are returned; invalid optional forecasts
are discarded independently. CLI credentials stay in memory; no token,
provider response, subprocess output or raw exception is logged or persisted.
HTTPS uses the platform's standard TLS certificate verification.

Errors expose only `Invalid cloud configuration`, `Cloud data unavailable`, or
`Cloud request timed out`. Permission failures, missing CLI, expired login,
network errors, rate limits and invalid responses produce the same safe
unavailable message. Callers must mark existing widgets stale on rejection,
without replacing missing costs with zero.

## Verification

Run `node --test test/cloud-costs.test.mjs` (or execute that file directly for
individual TAP cases). Tests inject synthetic CLI and HTTPS implementations via
`createCloudReader`; production callers use `readCloud`. Coverage includes both
providers, budgets, SigV4 including session token, UTC boundaries, profile/env
selection, Windows invocation, injection rejection, malformed/partial responses,
HTTP failures, body limits and deadlines, plus genuine forecast request shape,
no double counting, complete daily coverage, invalid dates/status/currency,
forecast failures preserving actual, leap months, bar bases and field limits.
No installed CLI, real credential,
account or network request is used by these tests.

Native Windows process execution and live provider/account interoperability
remain unverified. These tests do not establish firmware, display or hardware
acceptance.
