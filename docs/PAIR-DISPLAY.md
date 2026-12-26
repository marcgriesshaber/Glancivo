# Pair a display with its companion host

## Windows, macOS and Linux: Wi-Fi setup on the display and phone

Use the companion firmware built with `sdkconfig.defaults;sdkconfig.phone-setup`.
This profile uses Wi-Fi for the companion connection. In the setup command, pass
`--phone-setup --port COM3` on Windows or `--phone-setup --port /dev/cu.usbmodem…` on macOS or `--phone-setup --port /dev/ttyACM0` on Linux (replace the example with the actual USB port). New-display setup reuses the selected USB port automatically; no Host ID or token needs to be typed. Add
`--bundle ZIP --sha256 HASH` to flash a trusted baseline package first, or
`--skip-flash` when compatible firmware is already installed.

On Linux, use the current USB serial port. After flashing, the display may reconnect under a different number. The assistant matches its USB serial number. If permission is denied, check read/write access to the new device node, then resume with `--skip-flash --phone-setup --port /dev/ttyACM1` using the verified port.

Keep the PC on its usual network and leave the display connected by USB. The
assistant starts the companion and sends its pairing identity over USB. Scan the
QR code on screen **1/3** and confirm joining the display's Wi-Fi. You can also
select the displayed network and enter the password shown below the code.
Earlier firmware shows these details after you tap the Wi-Fi setup button.
Open the setup page from the phone's Wi-Fi prompt or visit `http://192.168.4.1/`.
Select your 2.4 GHz home network, enter its password and tap **Connect**.
The display connects to the home network, finds the companion and shows the
quota when it receives data. The PC assistant verifies an authenticated request.

## Pair from the computer

Run the owner-operated helper with Node.js 20+ after starting the companion service. Use **host-and-display firmware** with the `Codex-Meter-…` setup network, not the standalone account-login or phone-provisioning preview.

```sh
node scripts/pair-display.mjs
```

The guided command first looks for displays that authenticated to this companion in the last two minutes. Match the listed IP to the intended display (e.g. in your router) and select its entry; even one result requires a choice. On Windows use the arrow keys, Enter to confirm and Esc to cancel. On Linux and macOS, use the displayed option numbers. Verification waits for a new request from that IP and never connects to it. An IP is not a hardware ID. Wake or power on the display and choose **Search for displays again** to refresh if the list is empty. The list is kept in memory by the daemon and starts empty on restart. The firmware does not announce itself on the LAN; discovery cannot find unpaired devices, devices paired to another host or standalone firmware, and does not scan the network.

Choose **Pair a new display** for a new display and turn off other displays paired to this host until verification completes. On first boot, read the setup network and key from the display; to reopen host setup, hold the touchscreen for five seconds. Join **that exact password-protected network** in your computer's Wi-Fi settings with the displayed key. Do not join an open lookalike or use a VPN route for setup. The helper asks for the displayed key again to check the portal, and for your home 2.4 GHz Wi-Fi name and password. No secret is echoed. After the display says settings were saved and restarts, rejoin your usual network.

- **Split computers:** Run the same guided command on the companion host after flashing elsewhere if the host can join the setup Wi-Fi. Otherwise run the explicit command below from the Wi-Fi-capable computer. Start it **before** switching Wi-Fi. Set up OpenSSH access and verify the companion host's key independently beforehand; the command requires a trusted key, noninteractive SSH authentication and `curl` on the companion. `--port` is the daemon HTTP port, not SSH's port; use an SSH config alias for a custom SSH port.
- **No mDNS:** For Wi-Fi pairing, add `--host LAN_HOST_OR_IP` using the companion host's stable LAN hostname or IPv4 address as a fallback. Allow the daemon's port only on a trusted LAN, never the internet.
- **BLE-only firmware:** Use `pair --transport ble --single-display`; the computer still joins the display's setup Wi-Fi, but the helper only asks for the displayed key. The home Wi-Fi fields are not sent. The BLE radio and bridge run on the companion host, within range of the display.

```sh
node scripts/pair-display.mjs pair --transport wifi --single-display --ssh-target owner@companion
node scripts/pair-display.mjs verify --transport wifi --single-display
```

Turn off every other meter paired to this host when using `--single-display`. When multiple meters must stay online, use `--device ADDRESS` **instead**, with the expected Wi-Fi source IP or the BLE peer address as seen by the host (independently match it to the intended display).

## What verification means

The helper reads the daemon's loopback-only `/api/transports` and waits for a new Wi-Fi HMAC-authenticated device request or an authenticated BLE sync ACK. Health checks, a listening socket, cached events and the setup portal's save response are not proof. Daemons that don't report authenticated Wi-Fi requests can't verify Wi-Fi pairing. Wi-Fi confirms the display reached and authenticated to the host, not that fresh quota was rendered. Check the display for current quota before calling setup complete. BLE needs a usable quota snapshot to send. `verify` waits for fresh traffic without retrieving the token or changing settings; use `--timeout SECONDS` if the next device poll needs more than the default 120 seconds.

The helper reads the token from loopback or verified SSH into memory, not from a command argument, environment variable, or temporary file. It submits credentials only over the owner's verified WPA2 setup link (firmware uses HTTP inside that link), after matching the display's key and on the same direct connection. Do not share the setup key, capture traffic on that link, or run the helper under debug/session recording.

## Wizard and headless contract

Spawn `node scripts/pair-display.mjs` with an inherited owner terminal for guided local Wi-Fi setup. Explicit `verify` is noninteractive. For explicit `pair --stdin`, after the owner joins the setup network and the preflight prompt appears on stderr, supply one JSON line on a private pipe: `{ "setupKey": "…", "ssid": "…", "password": "…" }` (only `setupKey` for BLE). Do not type secrets in shell commands, save them to disk, or include them in logs. The helper does not switch Wi-Fi networks for the owner.

Stdout is one JSON result (except `--help`); prompts and safe diagnostics go to stderr. Exit `0`: `verified`. Exit `2`: `saved_unverified` or `unverified`; retry **verification** without flashing or writing again. Exit `1`: `error` (if the save response was lost, check the screen and try `verify` before retrying `pair`). Successful and pending results include `transport`; no result includes credentials.
