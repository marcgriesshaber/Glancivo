# Glancivo

Glancivo puts Codex and Claude Code quotas on a small Wi-Fi desk display. Add the pages you need, from GitHub reviews and running agents to API latency, deadlines and cloud costs.

**Already using CodexMeter?** This is the same project. Keep your pairing and accounts. Use [the upgrade instructions](docs/GLANCIVO.md) rather than setting up a new display. The old repository and package names are intentional.

<img src="docs/assets/companion/parallel.png" width="32%" alt="Remaining Codex and Claude Code quotas and reset times"> <img src="docs/assets/companion/github-reviews-dark.png" width="32%" alt="GitHub pull requests waiting for your review"> <img src="docs/assets/companion/active-agents.png" width="32%" alt="Active Hermes agents and requests for input">

<img src="docs/assets/companion/api-latency.png" width="32%" alt="Grafana API latency in milliseconds"> <img src="docs/assets/companion/clockodo-today.png" width="32%" alt="Clockodo hours today and the current task timer"> <img src="docs/assets/companion/azure-cost.png" width="32%" alt="Azure spending in euros against a monthly budget">

*Simulator screenshots with sample data.* [View the full gallery](docs/SCREENSHOTS.md)

Show either quota provider or both together. Tap for reset times, or let the display cycle through your pages. A local companion on Windows, macOS or Linux keeps credentials on your computer and sends readings over Wi-Fi. Keep it awake for fresh data. Signed firmware updates install only when you confirm.

## Installation

You need a **Waveshare ESP32-S3-Touch-AMOLED-2.16**, a USB data cable for initial setup, and 2.4 GHz Wi-Fi. Run the launcher in an interactive terminal as your normal user with **Python 3.10+** and **Node.js 20+**.

**Windows (PowerShell 5.1 or 7)**

```powershell
irm https://raw.githubusercontent.com/marcgriesshaber/Glancivo/main/install.ps1 -UseBasicParsing -TimeoutSec 30 -ErrorAction Stop | iex
```

**Linux, Ubuntu on WSL, and macOS (Bash)**

```bash
curl -qfsSL --max-time 30 https://raw.githubusercontent.com/marcgriesshaber/Glancivo/main/install.sh | bash
```

Choose **Install the companion service only** or **Set up a new display**. New-display setup flashes the board and clears saved Wi-Fi, pairing, and display settings. See the [installation guide](docs/GETTING-STARTED.md) for platform requirements, recovery, and advanced options.

## Connect your accounts

On the companion computer, open **Device settings → Account**. Choose the quota account to display, then select **Account hinzufügen** to see services you haven’t connected yet. Connecting a service doesn't add pages automatically.

<img src="docs/assets/companion/accounts.png" width="100%" alt="Account settings in the desktop browser with the seven optional services and their logos">

| Read-only connection | What you can put on the display |
| --- | --- |
| [GitHub](docs/GITHUB-WIDGETS.md) | Pull requests, reviews, issues, Actions and releases, including repositories you have permission to access |
| [Clockodo](docs/COMPANION-SETUP.md#clockodo-widgets) | Current task, hours today and this week, progress toward your daily target |
| [AI Agents (Hermes)](docs/AGENTS.md) | Active agents, requests for input, completed tasks and tool calls |
| [Grafana](docs/GRAFANA.md) | Firing alerts and independent Prometheus metrics (22 on widget protocol v9), including on self-hosted Grafana |
| [Trello](docs/TRELLO.md) | Cards due today and the next deadline in local time |
| [Azure and AWS](docs/CLOUD-COSTS.md) | Monthly costs, optional budgets and Azure’s month-end forecast when available. AWS may charge for Cost Explorer requests. |

## Choose what appears on your display

**On your computer**, open **Account → Grafana → Add Grafana Metric**. Pick a Prometheus source, filter by category or name, and click a result to preview it. Save the metric without writing PromQL. Under Widgets, repeat the same Grafana Metric add tile for each new page; edit or remove each instance separately. Removed metrics stay saved for explicit restoration. Phones add saved metrics only.

**On your phone or computer**, open **Widgets → Add widget**. Choose from 43 widgets, then drag pages or use the arrows to reorder them. Settings stays last. Use **Appearance** for night dimming.

<img src="docs/assets/companion/grafana-editor.png" width="57%" alt="Desktop Grafana picker filtered to Storage and series, with a live value preview"> <img src="docs/assets/companion/mobile-order.png" width="38%" alt="Phone web UI with reorder arrows for quota, agent, Grafana and Trello pages">

*Browser screenshots use sample accounts and a test Grafana instance.* [Connected accounts and more screenshots](docs/SCREENSHOTS.md#accounts-and-widgets) · [Setup and permissions](docs/COMPANION-SETUP.md) · [Usage history](docs/HARNESS-WIDGETS.md)

Glancivo is an independent project. Codex and Claude Code pages show subscription limits, not API spend.

[Documentation](docs/README.md) · [Releases](https://github.com/marcgriesshaber/Glancivo/releases) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT License](LICENSE)
