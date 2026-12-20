# CodexMeter screenshots

[Project overview](../README.md) · [Installation](GETTING-STARTED.md) · [Documentation](README.md)

## Companion display

These 480×480 captures come from the [SDL simulator](../ui-simulator/README.md), which renders the firmware UI. They use synthetic accounts and quota data. The overview shows both providers when connected, or just the connected provider. The details show each quota window and its reset time.

<img src="assets/companion/parallel.png" width="280" alt="Codex and Claude remaining allowances shown together on one screen"> <img src="assets/companion/claude-details.png" width="280" alt="Claude Code details showing five-hour and seven-day allowances and reset times">

Codex uses a blue gradient ring; Claude Code uses an orange one. With both connected, Codex is the outer ring and Claude Code is the inner ring. The **Usage rings** tile in [Screen lineup](COMPANION-SETUP.md#change-device-settings-in-the-browser) previews this two-provider view.

[Claude Code only](assets/companion/claude.png) · [Display controls](DISPLAY-UI.md)

## Codex without Claude Code

<img src="assets/companion/codex.png" width="280" alt="Codex-only overview with a quota ring and reset countdown"> <img src="assets/companion/codex-details.png" width="280" alt="Codex-only details with the five-hour limit and an example Codex Spark quota">

The overview shows the main Codex quota. The details show how much was used and when it resets, plus the model-specific quota when available.

## GitHub widgets

<img src="assets/companion/github-pr-dark.png" width="240" alt="Open pull requests"> <img src="assets/companion/github-reviews-dark.png" width="240" alt="Reviews requested from you"> <img src="assets/companion/github-issues-dark.png" width="240" alt="Open issues assigned to you">

Synthetic public-profile data, rendered by the same simulator as the widget library. [Connect GitHub](COMPANION-SETUP.md#github-widgets) to choose among 14 GitHub pages.

<img src="assets/companion/changes-dark.png" width="240" alt="Code changes in dark mode with green additions and red deletions"> <img src="assets/companion/changes-light.png" width="240" alt="Code changes in light mode with thousands separators">

[GitHub widget library in the phone settings editor](assets/companion/github-library-phone.png) with synthetic data.

## Expanded widget library

Examples from GitHub, Harness and System, with simulator data:

![Actions, PR health, review requests, contributions, agent status, forecast, activity heatmap and system monitor](assets/companion/widget-gallery.png)

## Accounts and widgets

In **Device settings → Account**, choose **Account hinzufügen**. The desktop picker shows only services you haven't connected. Once connected, each service has its own status and controls. These browser captures use test accounts.

<img src="assets/companion/accounts.png" width="71%" alt="Desktop account picker with all seven services available"> <img src="assets/companion/connected-accounts.png" width="25%" alt="Connected services and four configurable Grafana metric slots">

On the computer, [filter and preview Grafana metrics](GRAFANA.md). On your phone, reorder pages with the arrows or drag handles. [See the full mobile lineup](assets/companion/source-phone.png).

<img src="assets/companion/grafana-editor.png" width="57%" alt="Grafana test instance with the Storage filter and a live preview of Active series"> <img src="assets/companion/mobile-order.png" width="38%" alt="Phone browser showing four chosen widgets and the fixed Settings page">

### Deadlines and cloud costs

<img src="assets/companion/next-deadline.png" width="32%" alt="Trello next deadline in local time"> <img src="assets/companion/azure-cost.png" width="32%" alt="Azure monthly spending in euros"> <img src="assets/companion/aws-cost.png" width="32%" alt="AWS monthly spending in dollars">

The simulator uses sample deadlines and budgets. [Trello](TRELLO.md) uses the companion computer’s time zone. [Cloud cost](CLOUD-COSTS.md) widgets use the provider’s billing currency.

## Software update

<img src="assets/companion/ota-writing-dark.png" width="240" alt="Firmware transfer at 64 percent with speed and estimated time remaining"> <img src="assets/companion/ota-writing-light.png" width="240" alt="The same transfer in light mode"> <img src="assets/companion/ota-verifying-dark.png" width="240" alt="All bytes written, firmware verification in progress">

Simulator examples, not a release announcement. Under **Settings → System → Software update**, the ring counts bytes written to the inactive firmware slot. Download and installation happen together. Speed and estimated transfer time appear once enough data has arrived. Keep power connected at 100%: verification and restart still follow. The display confirms success only after the new firmware passes its startup checks.

The currently running firmware draws this screen. When upgrading from an older version, the ring appears on the **next** update.

## Wi-Fi setup

<img src="assets/companion/wifi-setup.png" width="280" alt="First Wi-Fi setup step with an English instruction and a QR code for the demo access point">

The QR code and network details are demo values, not a live setup network. See [pairing a display](PAIR-DISPLAY.md).

## Reference hardware

<img src="assets/hardware-reference-natural.png" width="360" alt="Physical Waveshare ESP32-S3-Touch-AMOLED-2.16 showing the earlier Codex quota ring">

Physical Waveshare reference board running the earlier BLE baseline. The display uses the simulator's synthetic 73% / 6d 3h fixture. The background is retouched; this is not the current firmware UI. For the earlier simulator UI, see [overview](assets/ui-overview.png) and [details](assets/ui-details.png).
