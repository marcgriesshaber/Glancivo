#!/usr/bin/env bash
# Parse the whole launcher before doing anything when piped into bash.
{
    set -eu
    expected='3a861c5482999c3dc3544fa3b18b71710458735aa436a3224d1922c593ea2e01'
    raw='https://raw.githubusercontent.com/marcgriesshaber/Glancivo'
    fail() { printf '%s\n' "$1" >&2; exit 1; }

    [[ $expected =~ ^[0-9a-f]{64}$ ]] || fail 'Installer bootstrap SHA256 has not been pinned.'
    command -v curl >/dev/null || fail 'curl is required. Install it and run this launcher again.'
    printf '%s\n' 'Glancivo: checking for Python 3.10+...' >&2
    python=''
    for candidate in python3 python; do
        if "$candidate" -I -c 'import sys; sys.exit(sys.version_info < (3, 10))' </dev/null 2>/dev/null; then
            python=$candidate
            break
        fi
    done
    [[ -n $python ]] || fail 'Python 3.10 or newer is required. Install it and run this launcher again.'

    tmp=$(mktemp -d "${TMPDIR:-/tmp}/codex-meter-install.XXXXXXXX")
    trap 'rm -rf -- "$tmp"' EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    bootstrap=$tmp/release-install.py
    verified=false
    # Keep a commit with the pinned bytes available before merge and during raw-cache skew.
    for ref in main fcf5437a2fb71b8239462d30605ccea45b59f0f5; do
        printf 'Glancivo: downloading the installer (%s, up to 30 seconds)...\n' "$ref" >&2
        if status=$(curl -q --fail --silent --show-error --max-time 30 \
            --output "$bootstrap" --write-out '%{http_code}' "$raw/$ref/scripts/release-install.py") &&
            [[ $status == 200 ]] &&
            actual=$("$python" -I -c 'from pathlib import Path; from hashlib import sha256; import sys; print(sha256(Path(sys.argv[1]).read_bytes()).hexdigest())' "$bootstrap" </dev/null) &&
            [[ $actual == "$expected" ]]; then
            verified=true
            break
        fi
    done
    "$verified" || fail 'Could not download an installer bootstrap matching the pinned SHA256. Run the same command again; do not bypass the check.'
    printf '%s\n' 'Glancivo: bootstrap verified; starting release setup...' >&2

    # In bash -s the launcher itself occupies stdin; prompts need the terminal instead.
    if [[ -z ${BASH_SOURCE[0]:-} && ! -t 0 ]]; then
        if { exec 3</dev/tty; } 2>/dev/null; then
            "$python" -I "$bootstrap" "$@" <&3 3<&-
        else
            "$python" -I "$bootstrap" "$@" </dev/null
        fi
    else
        "$python" -I "$bootstrap" "$@"
    fi
}
