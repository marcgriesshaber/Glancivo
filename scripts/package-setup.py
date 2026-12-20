"""Build CodexMeter-Setup.zip and its SHA-256 sidecar from committed HEAD."""
import argparse
import hashlib
from io import BytesIO
from pathlib import Path
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[1]
NAME = 'CodexMeter-Setup.zip'
# Explicit allowlist: never pick up local state or new files by walking a directory.
FILES = sorted('''
LICENSE
LICENSE-Octicons
LICENSE-Devicon
LICENSE-Hermes
THIRD_PARTY_NOTICES.md
ble/bridge.py
ble/protocol.py
ble/requirements-windows.txt
docs/COMPANION-SETUP.md
docs/CLAUDE-COMPANION.md
docs/INSTALLATION.md
docs/PAIR-DISPLAY.md
package.json
public/app.js
public/settings.html
public/settings.js
public/index.html
public/styles.css
public/tiles.webp
scripts/host-service.mjs
scripts/companion-entry.mjs
scripts/companion-supervisor.mjs
scripts/activate-install.mjs
scripts/install-autostart.ps1
scripts/install-display.py
scripts/pair-display.mjs
scripts/release-install.py
scripts/prepare-ble-windows.ps1
scripts/prepare-windows.ps1
scripts/pair-usb.ps1
scripts/pair-usb-macos.py
scripts/run-host-hidden.ps1
scripts/setup.mjs
scripts/start-host.ps1
scripts/terminal-choice.mjs
scripts/windows-service.ps1
scripts/windows-service.cs
src/account-registry.mjs
src/app-server-client.mjs
src/background-process.mjs
src/ble-helper-supervisor.mjs
src/claude-usage.mjs
scripts/claude-statusline.mjs
scripts/hermes-meter.py
scripts/hermes-meter.yaml
src/companion-status.mjs
src/daemon.mjs
src/daemon-worker.mjs
src/device-payload.mjs
src/device-response.mjs
src/display-settings.mjs
src/github.mjs
src/clockodo.mjs
src/sources.mjs
src/agents.mjs
src/grafana.mjs
src/trello.mjs
src/cloud-costs.mjs
src/github-widgets.mjs
src/harness-widgets.mjs
src/system-monitor.mjs
src/host-identity.mjs
src/mdns-advertiser.mjs
src/multi-account-meter.mjs
src/normalize-usage.mjs
src/plan-label.mjs
src/poll-schedule.mjs
src/probe-usage.mjs
src/read-usage.mjs
src/request-access.mjs
src/resolve-codex.mjs
src/single-instance-lock.mjs
src/transport-options.mjs
'''.split())


def git(*args):
    return subprocess.check_output(['git', '--no-replace-objects', '-C', str(ROOT), *args])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='new output directory (must not exist)')
    parser.add_argument('--commit', default='HEAD', help='firmware source revision (default: HEAD)')
    args = parser.parse_args()
    try:
        commit = git('rev-parse', '--verify', f'{args.commit}^{{commit}}').decode().strip()
        objects = {}
        for line in git('ls-tree', '-rz', commit, '--', *FILES).decode().split('\0')[:-1]:
            info, name = line.split('\t', 1)
            mode, kind, oid = info.split()
            if kind == 'blob' and mode in ('100644', '100755'):
                objects[name] = oid
        if missing := sorted(set(FILES) - objects.keys()):
            raise ValueError(f'missing or non-regular files in HEAD: {", ".join(missing)}')

        archive = BytesIO()
        with zipfile.ZipFile(archive, 'w') as bundle:
            for name in FILES:
                # Fixed metadata and no compression keep the ZIP independent of host and zlib.
                entry = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
                bundle.writestr(entry, git('cat-file', 'blob', objects[name]))
        data = archive.getvalue()
        checksum = f'{hashlib.sha256(data).hexdigest()}  {NAME}'
        args.output.mkdir()
        (args.output / NAME).write_bytes(data)
        (args.output / f'{NAME}.sha256').write_bytes(f'{checksum}\n'.encode('ascii'))
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.error(str(exc))
    print(f'Source: {commit}\n{checksum}')


if __name__ == '__main__':
    main()
