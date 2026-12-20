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

`value` is the returned cost rounded to two decimals; `detail` identifies its
currency. With a budget, detail also shows the user-entered monthly budget in
that same currency, and note shows cost / budget as a percentage. This budget is
local input, not a budget fetched from Azure or AWS, and does not change any
cloud budget. No currency conversion, forecast or monthly extrapolation occurs.
Negative credits remain negative; percentages over 100 are retained.

ASCII limits are 12/26/28/28/84 for value/label/detail/note/chart. A budget creates
a 20-digit progress bar (0 or 9), capped visually at 100%; negative costs and
missing budgets have an empty chart. Unsupported magnitudes that cannot fit
are rejected rather than silently truncated. Missing costs are never zero.
Explicit provider zero costs are valid.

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
streamed JSON. CLI output is limited to 64 KiB; the HTTP body to 1 MiB. There are
no application retries, redirects or pagination follow-ups. A continuation token,
unexpected groups, missing aggregate, multiple aggregate rows, invalid currency,
nonfinite cost, invalid credential output or malformed JSON rejects the complete
read. No partial totals are returned. CLI credentials stay in memory; no token,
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
HTTP failures, body limits and deadlines. No installed CLI, real credential,
account or network request is used by these tests.

Native Windows process execution and live provider/account interoperability
remain unverified. These tests do not establish firmware, display or hardware
acceptance.
