# 📟 CodexMeter

Track Codex and Claude Code usage, see which pull requests need your review, and follow GitHub activity on a dedicated desk display.

<img src="docs/assets/companion/parallel.png" width="32%" alt="Remaining Codex and Claude Code quotas and reset times"> <img src="docs/assets/companion/github-reviews-dark.png" width="32%" alt="GitHub pull requests waiting for your review"> <img src="docs/assets/companion/changes-dark.png" width="32%" alt="Lines added and deleted over the last seven days">

*Simulator screenshots with sample data.* [View the full gallery](docs/SCREENSHOTS.md)

## Features

- **Both providers at a glance:** Show Codex and Claude Code together, or use either one on its own. Tap the display for quota windows and reset times.
- **Choose your display pages:** In [Device settings → Screen lineup](docs/COMPANION-SETUP.md#change-device-settings-in-the-browser), browse 40 widgets grouped by source. Drag or use arrows to reorder. Settings stays last.
- **[Agents, monitoring and costs](docs/COMPANION-SETUP.md#additional-read-only-sources):** Connect Hermes, Grafana (including self-hosted), Trello, Azure and AWS without registering a client application.
- **[Read-only Clockodo](docs/COMPANION-SETUP.md#clockodo-widgets):** See today's hours, your week and progress toward your daily target. Connect with an email and API key on the companion computer.
- **[Read-only GitHub](docs/COMPANION-SETUP.md#github-widgets):** Connect on desktop or phone to include authorized private and organization repositories. Track Actions, PRs, review requests, issues, contributions and releases without changing anything on GitHub.
- **Local companion:** Runs on Windows, macOS, or Linux and sends quota data over home Wi-Fi. Account credentials stay on the companion computer, which must be awake for fresh readings.
- **Signed firmware updates:** Check for updates on the display and install them when you confirm.

CodexMeter is an independent project. It shows subscription limits, not API spend.

## Installation

You need a **Waveshare ESP32-S3-Touch-AMOLED-2.16**, a USB data cable for initial setup, and 2.4 GHz Wi-Fi. Run the launcher in an interactive terminal as your normal user with **Python 3.10+** and **Node.js 20+**.

**Windows (PowerShell 5.1 or 7)**

```powershell
irm https://raw.githubusercontent.com/marcgriesshaber/CodexUsageDisplay/main/install.ps1 -UseBasicParsing -TimeoutSec 30 -ErrorAction Stop | iex
```

**Linux, Ubuntu on WSL, and macOS (Bash)**

```bash
curl -qfsSL --max-time 30 https://raw.githubusercontent.com/marcgriesshaber/CodexUsageDisplay/main/install.sh | bash
```

Choose **Install the companion service only** or **Set up a new display**. New-display setup flashes the board and clears saved Wi-Fi, pairing, and display settings. See the [installation guide](docs/GETTING-STARTED.md) for platform requirements, recovery, and advanced options.

## Set up your widgets

In [Device settings](docs/COMPANION-SETUP.md#change-device-settings-in-the-browser), dim the display at night or after a connection loss under **Appearance**. Under **Widgets**, cycle through your chosen pages automatically. All three options run on the display.

On your [phone](docs/assets/companion/github-phone-authenticated.png) or [desktop](docs/assets/companion/github-desktop-authenticated.png), open **Device settings → Screen lineup**. Add a GitHub widget and choose **Connect GitHub**. For the default setup, sign in with `gh auth login` on the computer running the companion, not on your phone.

[14 GitHub widgets and permissions](docs/GITHUB-WIDGETS.md) · [Harness forecasts and usage history](docs/HARNESS-WIDGETS.md) · [Widget previews](docs/SCREENSHOTS.md#expanded-widget-library)

[Documentation](docs/README.md) · [Releases](https://github.com/marcgriesshaber/CodexUsageDisplay/releases) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT License](LICENSE)
