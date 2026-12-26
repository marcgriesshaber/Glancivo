# Set up and verify the companion

Use USB only for initial setup. After pairing, power the display from a USB-C adapter. The companion computer needs internet access and must stay awake for fresh quota data. The phone and the computer used to flash the display can be off if another computer runs the companion.

## Change device settings in the browser

On the companion computer open `http://127.0.0.1:8787/` → **Device settings**. Use compatible companion **and** display firmware: 1.2.9 and earlier do not support this feature. A paired Wi-Fi display reports its settings and acknowledges changes on subsequent polls. Offline values are read-only; the dashboard never treats a queued action as applied. Select a display if more than one has connected.

- **Screen lineup:** choose **+ Add widget** to open the library, then tap **+** beside the widget you want. The bin removes a widget from the lineup, not from the library; you can add it again. Drag a tile by its grip (or focus the grip and use the arrow keys) to reorder. At least one usage widget stays visible, and Settings is always last. Swipe left or right on the display to move through your pages. The thumbnails are screenshots from the display simulator, not live quota readings.
- **Display:** change normal brightness, night mode and idle dimming. The display saves these preferences just as it does after a touch change.
- **Appearance → Scheduled dimming:** set a start time, end time, time zone and brightness limit. For example, 22:00 to 07:00 at 10% dims through midnight and restores your normal setting at 07:00. Choose Europe/Berlin for automatic summer time. A fixed UTC offset does not change with the seasons. The lowest applicable brightness limit wins, including manual Night mode. Until the display has a valid clock it keeps your usual brightness rules. Stable Wi-Fi firmware gets time from `pool.ntp.org`; check Wi-Fi and NTP access if the clock stays unavailable.
- **Appearance → Offline dimming:** set how long to wait without a companion connection (1–1440 minutes) and a brightness limit (5–100%). For example, dim to 10% after the computer has been asleep for five minutes. A successful reconnect resets the timer and removes only the offline limit. A lower night or idle limit still applies. This timer does not require the clock to sync.
- **Widgets → Carousel:** set the interval (3–3600 seconds) to cycle through your saved pages in order. Settings is never part of the loop. Add at least two widgets to see movement. You can still swipe manually. Opening Settings pauses the carousel.
- **Account:** step through accounts on the display. Provider login remains on the computer.
- **Wi-Fi:** open the setup screen; physically activate setup on the display and enter credentials in its protected setup portal, not in this dashboard.
- **Software update:** check for a signed update and review an offered installation on the display. Confirm installation there.
- **System:** view the reported release or open the factory-reset confirmation on the display. Nothing is erased from the browser.

All three automations are off by default. Turn one on to reveal its fields, then choose [Save schedule](assets/companion/dimming.png), [Save offline dimming](assets/companion/offline.png) or [Save carousel](assets/companion/carousel.png) and wait for confirmation. Switching it off hides the fields and sends the change immediately. The display remembers your settings and runs them with the browser closed. If the switches are missing, update both the display and the desktop companion and reload the editor.

Add, remove or reorder several pages in a row on desktop or phone. The preview changes immediately. While the display is busy, the editor combines further edits and sends just the latest order after confirmation. Keep the editor open until **Layout saved on display** appears. If the display rejects a change, check the reported order and retry.

### Adding accounts

Open **Account → Account hinzufügen**. The logos below the button show which services are still available. Expand the list and choose a service to open its sign-in dialog. Connected services are listed separately. Once all available services are connected, the button disappears until you disconnect one. Use the companion computer for API keys, not the display's phone editor.

### Additional read-only sources

Update **both** the companion and firmware. On your computer open **Account → Account hinzufügen**, select the source, connect it, then use **Widgets → Add widget** on the phone or desktop. The companion verifies access before saving. No client app registration or client secret is needed.

| Source | What you need | Display | Minimum refresh interval |
| --- | --- | --- | --- |
| [AI Agents](AGENTS.md) | Install the Hermes observer plugin or provide compatible JSON endpoints | Active sessions, pending human input, completed Kanban tasks and tool activity | 10 seconds |
| [Grafana](GRAFANA.md) | Instance URL including any subpath; read-only service account token unless anonymous. Optional Prometheus UID and single-value PromQL | Active alerts and independently configured metric pages | 1 minute |
| [Trello](TRELLO.md) | Personal iCalendar links, one per board | Due today and next deadline in the companion computer's local time, not undated cards | 5 minutes |
| [Azure](CLOUD-COSTS.md) | `az login` as the companion user; optional subscription ID | Actual cost this month and optional budget | 1 hour |
| [AWS](CLOUD-COSTS.md) | AWS environment credentials or signed-in AWS CLI v2 profile | Unblended cost this month and optional budget | 6 hours |

Cloud data is queried directly over HTTPS. The CLI only supplies credentials. Enter a positive monthly limit in the billing currency to enable the budget bar. These local limits do not change provider budgets. **AWS may charge per Cost Explorer request**, including connection checks. After connection, a source refreshes only when a paired display requests one of its pages. Actual cadence depends on display polling. Recent relative charts use up to 16 observed samples in memory; no estimated agent progress is shown.

On the desktop, select **Widgets → Grafana → Add Grafana Metric**. Pick a Prometheus source, then click a suggestion or search its metrics. Check the automatic preview and save. No UID or PromQL is required for this flow. Repeat to add another independent page. Use **Configure** to edit just one page. The phone can add saved metrics and arrange pages but cannot edit queries.

Source settings, including private calendar URLs and tokens, are saved **unencrypted** in the local companion state directory (owner-only file mode on POSIX; protect the account directory on Windows). Tokens and calendar URLs are not sent back to browsers or panels. The desktop editor can read metric names, units, datasource UIDs and queries; never put secrets in them. Disconnect under Account to delete the saved connection. A failed refresh marks previous readings as cached. Unreported fields are unavailable, not zero.

## Clockodo widgets

Update both companion and display. On the companion computer open **Device settings → Account → Account hinzufügen → Clockodo**. Enter the email and personal API key from **Clockodo → Personal data**. The companion verifies access before saving. Under **Widgets → + Add widget → Clockodo** on desktop or phone, add and reorder these pages:

- **Today:** total time and hourly bars. A blinking dot marks a running timer. Current task shows elapsed hours and minutes since the timer started (even across midnight) and the project name, not the entry description. Only Today requests the active project via `GET /v4/projects/{id}`. The shortened project name is visible on paired displays with Today enabled. Missing project access does not hide the timer.
- **This week:** Monday through today, daily bars relative to your busiest day, and today's total.
- **Daily target:** tracked time including a running timer, today's target, and time remaining or over target. This page reads your personal annual user report with day details, retaining only today's target for five minutes. Missing targets or report permissions show “Target unavailable”, not an assumed workday. A zero target is a valid day off.

The companion uses its local calendar and reads your own entries, not approved payroll totals. When a widget is active, it refreshes on display polls about once per minute. Only GET requests go to [Clockodo](https://docs.clockodo.com/). Your personal key may grant more rights than this integration uses. It is saved locally in `clockodo.json` in the companion state folder, not in the browser or on the display. Protect that folder and its backups. The email doubles as the required API contact. All paired displays can show encrypted summaries. **Disconnect Clockodo** removes local credentials without revoking the key or changing entries. Offline displays may retain the last reading until they reconnect.

### GitHub widgets

Update **both** the Wi-Fi display and companion. After the first sync, choose **Account → Account hinzufügen → GitHub → Connect GitHub** on desktop or in the [phone editor](#from-an-iphone-on-the-same-wi-fi). The companion checks the signed-in account and fetches open PRs, review requests and assigned issues before confirming the connection. Zero results are valid. All paired displays share the account. Previously saved public profiles stay public until you disconnect and reconnect.

If the companion cannot find GitHub CLI, [install GitHub CLI](https://cli.github.com/) **on the computer running the companion**, not your phone. Sign in to GitHub.com with `gh auth login` under the same user, restart the companion after installation, then choose **Try again**. If the CLI is already installed, check that `gh` is on the companion's PATH. For data access errors, check your connection and GitHub permissions instead of reinstalling.

You can also tap **+** on a GitHub widget before connecting. Choose **Connect GitHub** in the dialog and keep the editor open. After connection the selected widget is added once, just before Settings. Cancel to leave the layout unchanged.

To enforce read permissions at GitHub, configure a [GitHub App](https://github.com/settings/apps) with Device Flow enabled and only read permissions. Install it on the repositories you want, set `METER_GITHUB_CLIENT_ID` to its public client ID in the companion process environment, then restart the companion. Choose the same Connect button, enter the one-time code at `https://github.com/login/device` and verify the app name. Reauthorize after expiry or companion restart. Never enter passwords, tokens or client secrets in the editor. Use a trusted LAN: authenticated GitHub snapshots are encrypted on the companion-to-display link, not all other traffic. See [permissions and limitations](GITHUB-WIDGETS.md).

Under **Widgets → + Add widget**, expand **GitHub**, **Harness** or **System**. The library lists high-priority widgets first. Use arrows or drag to mix categories in your own order. Keep at least one of Usage rings or Usage bars. Settings stays last.

- [GitHub](GITHUB-WIDGETS.md): 14 pages. Personal PRs, review requests and assigned issues span visible repositories, including private and organization projects when authorized. Repository widgets such as Actions and PR health use one recently pushed non-fork. Override with `METER_GITHUB_REPO=owner/name`. Permissions vary by widget. Updates run about every five minutes subject to request limits. No approvals, merges, edits, workflow triggers or mark-as-read operations.
- [Harness](HARNESS-WIDGETS.md): 12 pages including rings, bars, forecast, burn rate, reset, pace, history, account and provider comparisons, activity, agent status and sessions. History builds from local observations; status and session count require metadata hooks. Neither prompts nor responses are collected.
- System monitor: CPU load between polls, RAM usage and space used on the companion computer's home volume. The first CPU sample and disk query may show `--`.

[Simulator gallery (sample data)](assets/companion/widget-gallery.png)

One public profile is shared across displays paired to this companion. The OAuth token stays in companion memory only. Only the public login is saved for subsequent starts, which resume in public-profile mode. **Disconnect GitHub** clears the local connection, not your GitHub app authorization; revoke that separately in [GitHub settings](https://github.com/settings/applications). Existing GitHub tiles show connection instructions until removed or reconnected. Resetting the display does not reset the companion. Older displays retain the original usage-only editor.

### From an iPhone on the same Wi-Fi

Stay on the same trusted home Wi-Fi. Open **Settings → Phone settings** on the display, scan the QR code, and enter the four digits shown on the display in your phone browser. No certificate, app or second tap on the display is needed. The QR contains only the local address. The PIN is single-use, expires after 90 seconds and closes after three wrong guesses. To try again, leave and reopen Phone settings on the display. End access from the phone or leave the display's phone screen; sessions also end after ten minutes.

Check **Remember this device** at PIN login to skip the PIN in that browser for up to 30 days. Next time, open **Phone settings** on the display and scan again. With the box unchecked, the next session needs a new PIN. **Forget phones** on the display revokes all remembered browsers and ends the current session; factory reset also clears them. Private browsing, cleared cookies or a changed display IP can require the PIN again. Remembering requires a valid device clock; if it is unavailable you can still use the PIN for this session.

This temporary local page uses HTTP: the PIN, session and remembered credential are not encrypted end to end. Use it only on a trusted network; never port-forward it. Prefer a DHCP reservation for the display, and do not remember a shared phone. The page controls only this display. The computer's dashboard stays local to the computer, and destructive actions still require confirmation on the display.

## Choose the host

The simplest setup uses one computer. An always-on Linux computer with systemd or a Mac mini can also host the companion over Ethernet. The display needs **2.4 GHz Wi-Fi** and must be able to reach the host. Ethernet and Wi-Fi on the same router normally work. Avoid isolated guest networks and never expose the LAN endpoint to the internet or forward its port.

## Repair the companion

Open **Device settings → System → Desktop companion** on the computer. Compare the running version with the last authenticated display version. **Check for updates** asks the local service to catch up to that version, not to an unrelated GitHub release. The service checks after display contact, at startup and every six hours. It remembers the reported version and time for up to seven days of offline catch-up. A failed transfer keeps the previous release; attempts are spaced at least five minutes apart. After upgrading from an older supervisor, restart the service or computer once if **Restart needed** appears.

If the page says **Standalone** or **Service stopped**, run the normal launcher and choose **Install the companion service only**. If the port is free, start the installed service. If a separate copy blocks it, review the [recovery choices](COMPANION-REPAIR.md). Cancel leaves the process alone. No factory reset or USB cable is needed. A new Windows service restarts after crashes with delays of 5, 30 and then 60 seconds. A deliberate stop stays stopped.

For diagnostics, local `GET /healthz` separates provider health (`providerStatus`) from `managed`, `installation`, `registeredRelease`, `autoUpdate`, `updateState` and `issues`. A service conflict or failed update can leave `status` degraded while usage still works. These extra fields are not sent to LAN clients.

## Use the release launcher

Run the normal launcher and choose **Install the companion service only**. For a managed installation, it compares the installed version with the latest stable companion and offers **Update OLD to NEW** only when a newer version is available. Keeping the current service does not download the package or restart anything. A stopped service can still be started when GitHub is unreachable.

If the companion is already running under your user account, leave it running. The installer can reuse a separately installed Wi-Fi companion after checking its pairing identity, even when no quota is available yet. This does not migrate that installation or change its pairing token. An unrelated listener on port 8787 is not stopped or reused.

For manual pairing, open `http://127.0.0.1:8787/` on the companion computer. In **Device pairing**, copy **Host ID** and **Pairing token** into the matching fields on the display's setup page. These are companion values, not Claude or OpenAI credentials.

Start with the [installation guide on GitHub](https://github.com/marcgriesshaber/Glancivo/blob/main/docs/GETTING-STARTED.md). No GitHub login is needed for public releases. The launcher checks the signed companion manifest and release checksums; it does not install a ZIP from a source branch.

If you prefer to inspect the official launcher before running it, download `install.sh` or `install.ps1` and start with a dry run. On a remote Linux host, open an interactive terminal as the user who runs the companion, for example `ssh -t owner@companion`; replace the username and host and do not use `sudo`.

```bash
bash ./install.sh --service-only --dry-run
```

```powershell
.\install.ps1 --service-only --dry-run
```

Remove `--dry-run` to install the service. Replace `--service-only` with `--skip-flash` to pair a display that already has compatible firmware. On a separate computer used only to flash the display, pass `--flash-only`; on the always-on host use `--skip-flash`. If the host cannot join the temporary Wi-Fi network, follow [pairing from a Wi-Fi-capable computer](PAIR-DISPLAY.md).

Use `--advanced` to choose a release interactively, including betas. `--version TAG` uses the exact GitHub release tag and stops if required files are missing. Add `--preview` for prerelease tags. These flags belong to the launcher, not to `scripts/setup.mjs`. Later steps can still require interactive confirmation.

## Run setup from an extracted package

Use the release launcher if possible. For manual setup, get `CodexMeter-Setup.zip` and `CodexMeter-Setup.zip.sha256` from the same trusted [release](https://github.com/marcgriesshaber/Glancivo/releases), not the source-code ZIP. Verify the SHA-256 with `shasum -a 256 -c CodexMeter-Setup.zip.sha256` or compare `(Get-FileHash .\CodexMeter-Setup.zip -Algorithm SHA256).Hash` with the sidecar in PowerShell. A checksum detects damaged downloads but is not independent proof of authenticity. Extract into a permanent directory; the service uses files from that directory. The setup ZIP contains no firmware.

Open a terminal there as the user who will run the companion. Node.js 20+ is required. Leave the display unplugged for the dry run:

```sh
node --version
node scripts/setup.mjs --dry-run
```

To start interactive setup:

```sh
node scripts/setup.mjs
```

The manual assistant defaults to Wi-Fi discovery, not USB flashing. To flash, use a trusted [companion firmware package and recovery image](INSTALLATION.md) for the exact Waveshare board, not the protected standalone provisioning package. Connect a USB data cable. Flashing needs Python 3.10+ with `venv` and `ensurepip` (possibly `python3-venv` on Debian/Ubuntu) and access to PyPI. The assistant asks separately before writing firmware and before downloading the pinned `esptool` into a temporary Python environment. Both menus default to cancel. No global installation is needed. Dry runs and Wi-Fi discovery do not access USB. With `--skip-flash --phone-setup` the assistant uses USB for pairing only.

Identify the port yourself; it does not prove which board is attached. If several identical displays are connected, disconnect the others. Scan again or use the Windows unplug-and-reconnect option if the port is missing. Leave USB connected until the assistant confirms the write and the board restarts. For phone setup, leave it connected until pairing information has been transferred.

## Sign in, start the service, and pair

For Codex, make the official CLI available to the companion user. On Windows the assistant can prepare the runtime from the installed ChatGPT desktop app. If you need to sign in, run `codex login` as the companion user. On a headless server, use `codex login --device-auth` and approve it on your phone. A Claude-only host does not need Codex: see [Connect Claude Code](CLAUDE-COMPANION.md).

LAN access requires separate consent. The configured host polls every five minutes and does not change firewall or router rules. None of the services requires an open terminal:

| System | Native service | When it serves usage |
| --- | --- | --- |
| Windows 10/11 | Windows Service Control Manager (`services.msc`, **CodexUsageDisplay Companion**) | Windows starts the service at boot; it waits for the owner's sign-in to use that account. Locking the desktop does not stop it. Registration requires administrator approval; usage and updates run unprivileged as the owner. |
| Linux / WSL with systemd | `systemctl --user status codex-meter-host.service` | With the owner’s systemd user manager, normally at login. Boot without login requires existing lingering. |
| macOS | `launchctl print gui/$(id -u)/io.codex-meter.host` | At the owner's graphical login. |

Once both sides support synchronization, a paired display that has successfully booted newer firmware triggers installation of the companion from that exact signed release. Keep Node.js and the installer’s Python available on the host. See [update and recovery](COMPANION-MIGRATION.md) for existing installations and rollback behavior.

- **Existing Wi-Fi display:** The assistant lists displays that authenticated to this host in the last two minutes. Match the IP to the intended display, then select it even if it is the only result. The assistant waits for a new authenticated request from that IP. An IP is not a hardware identifier. Wake the display and choose **Search for displays again** if needed.
- **New display:** Choose **Pair a new display**. The assistant does not scan the network, so unpaired devices, devices paired to a different host, and standalone builds do not appear in the list. Join the password-protected `Codex-Meter-…` network shown on the intended device, then return to your home network after saving. Exit code `2` means pairing is not verified. Retry [pairing or verification](PAIR-DISPLAY.md), not flashing.
- **Separate host without Wi-Fi:** Use `node scripts/setup.mjs --flash-only` on the USB computer and `node scripts/setup.mjs --skip-flash --skip-pairing` on the host. Then [pair over SSH from the Wi-Fi-capable computer](PAIR-DISPLAY.md). Once paired, that computer can be turned off.

Account login stays on the host. Do not enter OpenAI credentials in the display's Wi-Fi portal or share the pairing key. The pairing key and host ID are not account device codes.

## Verify setup

1. Check that the service runs under the right user. A running process does not prove account access.
2. Check for fresh quota. `0 %` is valid and different from an unknown value.
3. Confirm an authenticated request and read current values on the physical display. Then verify that a USB power adapter works in place of the cable to the computer.
4. Check that the service starts at login. Test host sleep and wake: old readings should not look fresh, and fresh readings should return without pairing again.

If the service runs but pairing fails, check guest network isolation and the local firewall. If discovery is blocked, use the host's LAN address instead. Do not expose a port to the internet. If only quota is missing, verify the CLI login under the companion user before trying anything with USB.
