# Install Glancivo

Upgrading from CodexMeter? [Keep your existing installation and pairing](GLANCIVO.md).

[Project overview](../README.md) · [Screenshots](SCREENSHOTS.md) · [Documentation](README.md)

## Requirements

- **Display:** Waveshare ESP32-S3-Touch-AMOLED-2.16, a USB data cable, and a 2.4 GHz home Wi-Fi network. Before flashing, save the [manufacturer's recovery image](INSTALLATION.md) for your exact board revision.
- **Computer:** Python 3.10+ and Node.js 20+. Run setup in an interactive terminal as the same user who runs Codex or [Claude Code](CLAUDE-COMPANION.md), not as an administrator. The computer running the companion must stay awake to refresh quotas.

The launcher verifies the signed companion package from a [GitHub release](https://github.com/marcgriesshaber/Glancivo/releases). You do not need to clone the repository. To review the script first, download and inspect [`install.sh`](../install.sh) or [`install.ps1`](../install.ps1), then run it locally.

## Linux, Ubuntu on WSL, and macOS (Bash)

Install `curl` if needed. Linux and WSL need a running systemd user manager to install the service. macOS starts the service at graphical login. To flash from WSL, the display must be available as a serial device inside WSL; otherwise flash from Windows.

```bash
curl -qfsSL --max-time 30 https://raw.githubusercontent.com/marcgriesshaber/Glancivo/main/install.sh | bash
```

## Windows (PowerShell)

Open Windows PowerShell 5.1 or PowerShell 7 as your normal user. On first install, approve the Windows administrator prompt to register the native service. The service runs without a terminal, and starts quota collection as your signed-in user. For an existing installation, see [companion migration](COMPANION-MIGRATION.md).

```powershell
irm https://raw.githubusercontent.com/marcgriesshaber/Glancivo/main/install.ps1 -UseBasicParsing -TimeoutSec 30 -ErrorAction Stop | iex
```

## Set up and pair the display

Use **↑/↓** to select, **Enter** to confirm, or **Esc** to cancel:

- **Install the companion service only:** Installs the service without USB or pairing. The installer asks for permission before allowing access from your local network. If the signed companion is already installed, you can start it (or leave it running) or explicitly check for and install a signed update. Neither choice changes pairing. For a missing service registration, use `--service-only --version TAG` with the exact installed tag.
- **Set up a new display:** Flashes companion firmware over USB, then guides you through pairing. **This clears saved Wi-Fi, pairing, and display settings.** Confirm the board model and select the display's USB port. If you cannot see it, select **Scan ports again**. If the board stays in download mode after flashing, briefly press **RESET** without holding **BOOT**. A new companion installation asks separately for LAN permission.

On **Windows, macOS and Linux**, leave USB connected so the assistant can transfer pairing details. Scan the QR code on step **1/3** with your phone, join the display's temporary Wi-Fi network, and select your 2.4 GHz home network on the setup page. See [local pairing](PAIR-DISPLAY.md) for USB access and retry instructions.

Once live quotas appear on the display, you can power it from a USB adapter. Keep the companion computer awake on your home network.

## Advanced options

Verify the release and companion package without installing anything or accessing USB:

```bash
curl -qfsSL --max-time 30 https://raw.githubusercontent.com/marcgriesshaber/Glancivo/main/install.sh | bash -s -- --service-only --dry-run
```

```powershell
& ([scriptblock]::Create((irm 'https://raw.githubusercontent.com/marcgriesshaber/Glancivo/main/install.ps1' -UseBasicParsing -TimeoutSec 30 -ErrorAction Stop))) --service-only --dry-run
```

| Option | Use it to… |
| --- | --- |
| `--service-only` | Install the companion without device prompts. |
| `--advanced` | Choose a release channel and version in the terminal. |
| `--version TAG` | Use that exact published tag. Add `--preview` for a prerelease tag; without a tag, `--preview` also allows automatic prerelease selection. |
| `--dry-run` | Verify packages without installing. Combine with `--flash-only` to check the USB package. |
| `--flash-only` / `--skip-flash` | Flash on the computer with USB, then install and pair on the always-on host without flashing again. After pairing, you can turn off the USB computer. |
| `--skip-pairing` | Defer pairing. The installer will not report the connection as verified. |
| `--update-companion` | Update a managed service explicitly, without USB or new pairing. With no tag, the updater checks GitHub **Latest**. |

**Already flashed?** If setup stopped after a successful flash, resume with `--skip-flash`. If you originally supplied `--version TAG`, use the same tag. If a download stalls, cancel with **Ctrl+C** and try the dry run first.

## Updates and troubleshooting

- **Firmware:** Moving from 1.0.0 to 1.1.0 requires the one-time [USB OTA migration](INSTALLATION.md), which preserves Wi-Fi and pairing. You can then check for signed updates under **Settings → System → Software update**. The device installs only after you confirm.
- **Change Wi-Fi:** Hold the touchscreen for five seconds to reopen setup without flashing again.
- **Existing 1.1.1 companion:** Follow the [migration guide](COMPANION-MIGRATION.md) to back up the old service and keep a way to restore it. Do not stop an unknown process on port 8787 or delete pairing files.
- **Get help:** [Configure and verify the companion](COMPANION-SETUP.md) · [Retry pairing](PAIR-DISPLAY.md) · [USB firmware and recovery](INSTALLATION.md).
