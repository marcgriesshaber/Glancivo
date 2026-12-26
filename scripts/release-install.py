#!/usr/bin/env python3
"""Run the companion setup wizard from a verified GitHub release."""

import argparse
import base64
from contextlib import contextmanager, nullcontext
import time
import hashlib
import hmac
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
import zipfile
import zlib

REPO = 'marcgriesshaber/Glancivo'
# The signed manifest identity and installed storage remain the v1.4.0 identity.
DISPLAY_NAME = 'Glancivo'
SIGNED_REPO = 'marcgriesshaber/CodexUsageDisplay'
REPOSITORY_ID = 1474539039
REPO_API = f'https://api.github.com/repos/{REPO}'
IMMUTABLE_API = f'https://api.github.com/repositories/{REPOSITORY_ID}'
API = f'{REPO_API}/releases'
DOWNLOAD = f'https://github.com/{REPO}/releases/download'
RUNTIME = 'CodexMeter-Setup.zip'
DRAFT_AUTH_ENV = {'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'}
MAX_DOWNLOAD = 32 * 1024 * 1024
MAX_EXPANDED = 128 * 1024 * 1024
MAX_ENTRIES = 1024
RELEASE_TAG = re.compile(r'[A-Za-z0-9][A-Za-z0-9._+-]{0,127}')
SEMVER = re.compile(r'v?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)'
                    r'(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?')
WINDOWS_DEVICE = re.compile(r'(?i)(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])')
WINDOWS = os.name == 'nt'


def repository_url(url):
    """Trust only Glancivo and its immutable API ID, not the legacy namespace."""
    parsed = urlsplit(url)
    if parsed.scheme != 'https' or parsed.fragment:
        return None
    if parsed.netloc == 'api.github.com':
        roots = (REPO_API, IMMUTABLE_API)
    elif parsed.netloc == 'github.com':
        roots = (DOWNLOAD,)
    else:
        return None
    for root in roots:
        if url.startswith(root + '/') or url.startswith(root + '?') or url == root:
            return parsed.netloc, url[len(root):]
    return None


class ReleaseRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        source = repository_url(req.full_url)
        target = repository_url(newurl)
        destination = urlsplit(newurl)
        # A rename may change only the repository prefix, never the resource.
        rename = source is not None and target == source
        cdn = (source is not None or urlsplit(req.full_url).netloc in
               ('release-assets.githubusercontent.com', 'objects.githubusercontent.com')) and (
            urlsplit(req.full_url).netloc != 'api.github.com' or
            req.get_header('Accept') == 'application/octet-stream') and (
            destination.scheme == 'https' and destination.netloc in
            ('release-assets.githubusercontent.com', 'objects.githubusercontent.com'))
        if not (rename or cdn):
            if fp is not None:
                fp.close()
            raise ValueError('Unexpected GitHub release redirect')
        redirected = super().redirect_request(req, fp, code, msg, headers, newurl)
        if rename and req.get_header('Authorization'):
            redirected.add_unredirected_header('Authorization', req.get_header('Authorization'))
        return redirected


urlopen = build_opener(ReleaseRedirects()).open


def open_release(request):
    """Retry API lookup by the same repository's ID, never via another repository."""
    url = request.full_url if isinstance(request, Request) else request
    try:
        return urlopen(request, timeout=30)
    except (OSError, http.client.HTTPException) as error:
        if isinstance(error, HTTPError):
            if error.code != 404:
                raise
        elif not isinstance(error, (URLError, ConnectionError, TimeoutError, http.client.HTTPException)):
            raise
        if not repository_url(url) or not url.startswith(REPO_API + '/'):
            raise
        replacement = IMMUTABLE_API + url[len(REPO_API):]
        if isinstance(error, HTTPError):
            error.close()
        if isinstance(request, Request):
            replacement = api_request(replacement, request.get_header('Accept'), None)
            if request.get_header('Authorization'):
                replacement.add_unredirected_header('Authorization', request.get_header('Authorization'))
        return urlopen(replacement, timeout=30)


def api_request(url, accept, token):
    if not repository_url(url) or urlsplit(url).netloc != 'api.github.com':
        raise ValueError('Unexpected GitHub API URL')
    request = Request(url, headers={'Accept': accept, 'X-GitHub-Api-Version': '2022-11-28'})
    if token:
        # urllib drops unredirected headers when following GitHub's signed CDN URL.
        request.add_unredirected_header('Authorization', f'Bearer {token}')
    return request


def github_json(url, token=None):
    request = api_request(url, 'application/vnd.github+json', token)
    with open_release(request) as response:
        data = response.read(8 * 1024 * 1024 + 1)
        if len(data) > 8 * 1024 * 1024:
            raise ValueError('GitHub metadata exceeds size limit')
        return json.loads(data), 'rel="next"' in response.headers.get('Link', '')


def api_json(suffix):
    return github_json(API + suffix)


def pages(fetch):
    page, more = 1, True
    while more:
        entries, more = fetch(f'?per_page=100&page={page}')
        yield from entries
        page += 1


def semver(tag):
    match = SEMVER.fullmatch(tag) if isinstance(tag, str) and RELEASE_TAG.fullmatch(tag) else None
    if not match:
        return ()
    identifiers = match[4].split('.') if match[4] else []
    if any(part.isdecimal() and len(part) > 1 and part.startswith('0') for part in identifiers):
        return ()
    return (*map(int, match.groups()[:3]), not identifiers,
            tuple((False, int(part)) if part.isdecimal() else (True, part) for part in identifiers))


def release_asset(release, *names, draft=False):
    for name in names:
        matches = [asset for asset in release.get('assets') or [] if asset.get('name') == name]
        if not matches:
            continue
        if len(matches) != 1 or matches[0].get('state') != 'uploaded':
            raise ValueError(f'Expected one uploaded asset named {name}')
        asset = matches[0]
        raw_digest = asset.get('digest')
        digest = isinstance(raw_digest, str) and re.fullmatch(r'sha256:([0-9a-fA-F]{64})', raw_digest)
        if not digest:
            raise ValueError(f'GitHub did not supply a valid SHA-256 for {name}')
        if type(asset.get('size')) is not int or not 0 < asset['size'] <= MAX_DOWNLOAD:
            raise ValueError(f'Unexpected GitHub asset size for {name}')
        asset_id = asset.get('id') if draft else None
        if draft and (type(asset_id) is not int or asset_id <= 0):
            raise ValueError(f'GitHub did not supply a valid asset ID for {name}')
        return name, digest[1].lower(), asset['size'], asset_id
    raise ValueError(f"Release {release['tag_name']} is missing {' or '.join(names)}")


def release_assets(release, args, *, menu=False, draft=False):
    tag = release.get('tag_name')
    if not isinstance(tag, str) or not RELEASE_TAG.fullmatch(tag):
        raise ValueError('Unsupported GitHub release tag')
    published_at = release.get('published_at')
    if draft and release.get('draft') is not True:
        raise ValueError(f'Release {tag} is not a draft; omit --draft for published releases.')
    if not draft and (release.get('draft') is not False or not isinstance(published_at, str) or not published_at):
        raise ValueError(f'Release {tag} is not published; choose a published tag.')
    prerelease = release.get('prerelease')
    if not isinstance(prerelease, bool):
        raise ValueError(f'Release {tag} has no valid prerelease flag.')
    if prerelease and getattr(args, 'update_companion', False):
        raise ValueError('Companion updates require a stable release, not a prerelease')
    if prerelease and not (draft or menu or args.preview):
        raise ValueError(f'Release {tag} is a prerelease; explicitly rerun with --preview to allow it.')
    firmware = None if args.skip_flash else release_asset(
        release, *(f'CodexUsageDisplay-{tag}-USB-{layout}.zip' for layout in ('ota', 'baseline', 'preview')), draft=draft)
    assets = tuple(release_asset(release, name, draft=draft) for name in (RUNTIME, MANIFEST, SIGNATURE))
    if not semver(tag):
        raise ValueError('Companion requires a semantic release version')
    return tag, assets, firmware


def gh_token():
    executable = 'gh.exe' if os.name == 'nt' else 'gh'
    gh = next((found for entry in os.get_exec_path() if Path(entry).is_absolute()
               if (found := shutil.which(str(Path(entry) / executable)))), None)
    hint = 'Draft access requires GitHub CLI (gh) authenticated for github.com with access to this repository.'
    if not gh:
        raise ValueError(hint)
    env = {key: value for key, value in os.environ.items() if key.upper() not in {'GH_DEBUG', 'DEBUG'}}
    env['GH_PROMPT_DISABLED'] = '1'
    result = subprocess.run([gh, 'auth', 'token', '--hostname', 'github.com'], stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env, timeout=15, check=False)
    token = result.stdout.strip()
    if result.returncode or not re.fullmatch(rb'[A-Za-z0-9_]+', token):
        raise ValueError(hint)
    return token.decode('ascii')


def select_draft(args, token):
    releases = pages(lambda suffix: github_json(API + suffix, token))
    matches = [release for release in releases if release.get('tag_name') == args.version]
    if len(matches) != 1:
        raise ValueError(f'No unique release tagged {args.version} at {DISPLAY_NAME}. Check the exact tag and draft access.')
    return release_assets(matches[0], args, draft=True)


def windows_choice(question, options):
    from msvcrt import getwch  # type: ignore[attr-defined]  # Windows-only stdlib API.

    print(question, flush=True)
    for _, label in options:
        print(f'  {label}')
    print('Arrow keys: select | Enter: confirm | Esc: cancel')
    index = width = 0
    while True:
        mark = f'> {index + 1}/{len(options)} {options[index][1]}'[:max(1, shutil.get_terminal_size().columns - 1)]
        print('\r' + mark.ljust(width), end='', flush=True)
        width = max(width, len(mark))
        key = getwch()
        if key in ('\x00', '\xe0'):
            key = getwch()
            index = max(0, min(len(options) - 1, index + {'H': -1, 'P': 1}.get(key, 0)))
        elif key in ('\r', '\x1b'):
            print()
            return options[index][0] if key == '\r' else None


def terminal_choice(question, options):
    if WINDOWS:
        return windows_choice(question, options)
    import select
    import termios
    import tty

    fd = sys.stdin.fileno()
    terminal = termios.tcgetattr(fd)
    index = width = 0
    try:
        tty.setcbreak(fd)
        print(question)
        for _, label in options:
            print(f'  {label}')
        print('Arrow keys: select | Enter: confirm | Esc: cancel')
        deadline = time.monotonic() + 900
        while True:
            mark = f'> {index + 1}/{len(options)} {options[index][1]}'[:max(1, shutil.get_terminal_size().columns - 1)]
            print('\r' + mark.ljust(width), end='', flush=True)
            width = max(width, len(mark))
            if not select.select([fd], [], [], max(0, deadline - time.monotonic()))[0]:
                raise ValueError('Keine Eingabe erhalten. Installer erneut im Terminal starten.')
            key = os.read(fd, 1)
            if key == b'\x1b':
                def next_key():
                    return os.read(fd, 1) if select.select([fd], [], [], .08)[0] else b''
                if next_key() in (b'[', b'O'):
                    index = max(0, min(len(options) - 1, index + {b'A': -1, b'B': 1}.get(next_key(), 0)))
                    continue
            if key in (b'\x1b', b'\r', b'\n', b'\x04', b''):
                return options[index][0] if key in (b'\r', b'\n') else None
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, terminal)
        print(flush=True)


def select_release(args, interactive):
    required = f'{RUNTIME}, {MANIFEST} and {SIGNATURE}'
    if not args.skip_flash:
        required += ' and a matching companion firmware USB ZIP'
    if args.version is not None:
        try:
            release, _ = api_json(f'/tags/{quote(args.version, safe="")}')
        except HTTPError as error:
            if error.code != 404:
                raise
            error.close()
            raise ValueError(f'No published release tagged {args.version} at {DISPLAY_NAME}. Check the exact GitHub release tag.') from None
        if release.get('tag_name') != args.version:
            raise ValueError(f'GitHub did not return the exact release tag {args.version}. Check the requested tag.')
        try:
            return release_assets(release, args)
        except ValueError as error:
            raise ValueError(f'{error} Check GitHub Releases or choose another tag with --version.') from None

    eligible = {}
    for release in pages(api_json):
        try:
            assets = release_assets(release, args, menu=interactive)
        except ValueError:
            continue
        eligible[assets[0]] = release['published_at'], release['prerelease'], assets
    choices = sorted(eligible.values(), key=lambda choice: (semver(choice[2][0]), choice[0]), reverse=True)
    if not choices and not interactive:
        channel = 'published' if args.preview else 'stable'
        hint = '' if args.preview else ' To allow prereleases, explicitly rerun with --preview.'
        raise ValueError(f'No compatible {channel} release at {DISPLAY_NAME}. Check GitHub Releases for one with {required} '
                         f'with valid SHA-256 metadata.{hint}')
    if not interactive:
        return (max(choices, key=lambda choice: (choice[0], semver(choice[2][0]))) if args.preview else choices[0])[2]


    newest_tags = {}
    for entry in pages(lambda suffix: github_json(f'{REPO_API}/tags{suffix}')):
        tag = entry.get('name')
        version = semver(tag)
        if version:
            preview = not version[3]
            newest_tags[preview] = max(newest_tags.get(preview, ()), (version, tag))
    newest_installable = {}
    for _, preview, assets in choices:
        newest_installable.setdefault(preview, assets[0])
    for number, name, preview in ((1, 'Stable', False), (2, 'Preview', True)):
        installable = newest_installable.get(preview)
        status = f'latest installable: {installable}' if installable else 'no publicly installable release'
        print(f'{number}. {name} ({status})' + (' [default]' if installable and not preview else ''))
        if preview in newest_tags:
            _, tag = newest_tags[preview]
            unavailable = '' if tag in eligible else ' (not publicly installable in this mode)'
            print(f'   Latest tag: {tag}{unavailable}')
    if not choices:
        raise ValueError(f'No compatible published release at {DISPLAY_NAME}. Check GitHub Releases for one with {required} '
                         'with valid SHA-256 metadata.')
    if WINDOWS:
        channels: list[tuple[bool | None, str]] = (
            [(False, 'Stable')] if False in newest_installable else [(None, 'Cancel')])
        if True in newest_installable:
            channels.append((True, 'Preview'))
        if False in newest_installable:
            channels.append((None, 'Cancel'))
        selected = windows_choice('Select a release channel', channels)
        if selected is not None:
            versions = [(assets, assets[0]) for _, preview, assets in choices if preview == selected]
            assets, label = versions[0]
            versions[0] = assets, f'{label} (neueste installierbare Version)'
            version = windows_choice('Select a version', [*versions, (None, 'Cancel')])
            if version is not None:
                return version
        raise ValueError('Versionsauswahl abgebrochen.')
    while True:
        try:
            channel = input('Select channel (Stable / Preview): ').strip().lower()
        except EOFError:
            raise ValueError('No release choice received. Rerun in a terminal or use --version TAG.') from None
        selected = {'': False, 'stable': False, '1': False, 'preview': True, '2': True}.get(channel)
        if selected in newest_installable:
            break
        print('Choose an available channel; Preview requires an explicit choice.', file=sys.stderr)
    choices = [item for item in choices if item[1] == selected]
    print('Compatible releases (newest first):')
    options = {}
    for index, (_, preview, assets) in enumerate(choices, 1):
        options[str(index)] = assets
        channel = 'preview' if preview else 'stable'
        print(f'  {index}. {assets[0]} ({channel})' + (' [Latest installable]' if index == 1 else ''))
    while True:
        try:
            answer = input('Select a number [Enter = latest installable]: ').strip().lower()
            if answer in ('', 'latest', 'latest installable'):
                answer = '1'
        except EOFError:
            raise ValueError('No release choice received. Rerun in a terminal or use --version TAG.') from None
        if answer in options:
            return options[answer]
        print(f'Enter a number from 1 to {len(options)}, or press Enter for the default.', file=sys.stderr)


def download(tag, asset, folder, token=None):
    name, expected, size, asset_id = asset
    target = folder / name
    if asset_id is not None:
        if not token:
            raise ValueError('Missing draft authentication')
        request = api_request(f'{API}/assets/{asset_id}', 'application/octet-stream', token)
    else:
        request = f'{DOWNLOAD}/{quote(tag, safe="")}/{quote(name, safe="")}'
    digest = hashlib.sha256()
    remaining = size
    with open_release(request) as response, target.open('xb') as output:
        while chunk := response.read(min(65536, remaining + 1)):
            remaining -= len(chunk)
            if remaining < 0:
                raise ValueError(f'Download exceeds GitHub asset size: {name}')
            digest.update(chunk)
            output.write(chunk)
    if remaining or digest.hexdigest() != expected:
        raise ValueError(f'Download did not match GitHub size and SHA-256: {name}')
    return target


def extract_runtime(archive, destination):
    # Track implied directories too: case aliases can collide on Windows and macOS.
    paths = {}
    seen = set()
    with zipfile.ZipFile(archive) as zipped:
        members = zipped.infolist()
        if len(members) > MAX_ENTRIES or sum(m.file_size for m in members) > MAX_EXPANDED:
            raise ValueError('Runtime ZIP exceeds extraction limits')
        for member in members:
            name = member.orig_filename
            directory = name.endswith('/')
            parts = (name[:-1] if directory else name).split('/')
            mode = stat.S_IFMT(member.external_attr >> 16)
            if (len(parts) > 16 or any(not re.fullmatch(r'[A-Za-z0-9_.+ -]{1,128}', part)
                                       or part.startswith(' ') or part.endswith(('.', ' '))
                                       or WINDOWS_DEVICE.fullmatch(part.split('.')[0].rstrip())
                                       for part in parts)
                    or mode not in (0, stat.S_IFDIR if directory else stat.S_IFREG)
                    or (directory and member.file_size)
                    or member.flag_bits & 1
                    or member.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)):
                raise ValueError(f'Unsafe runtime ZIP entry: {name!r}')
            for depth in range(1, len(parts) + 1):
                path = '/'.join(parts[:depth])
                key = path.lower()
                entry = (path, directory or depth < len(parts))
                if paths.setdefault(key, entry) != entry:
                    raise ValueError(f'Conflicting runtime ZIP entry: {name!r}')
            key = '/'.join(parts).lower()
            if key in seen:
                raise ValueError(f'Duplicate runtime ZIP entry: {name!r}')
            seen.add(key)
            target = destination.joinpath(*parts)
            if directory:
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with zipped.open(member) as source, target.open('xb') as output:
                    shutil.copyfileobj(source, output, 65536)
    if not (destination / 'scripts' / 'setup.mjs').is_file():
        raise ValueError(f'{RUNTIME} is missing scripts/setup.mjs')


def owner_directory(create=True):
    if os.name == 'nt':
        home = Path.home()
    else:
        from pwd import getpwuid
        home = Path(getpwuid(os.getuid()).pw_dir)
    folder = home / '.codex-meter-releases'
    if create:
        folder.mkdir(mode=0o700, exist_ok=True)
    elif not folder.exists() and not folder.is_symlink():
        return folder
    info = folder.lstat()
    if (not stat.S_ISDIR(info.st_mode)
            or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or (os.name != 'nt' and (info.st_uid != os.getuid() or info.st_mode & 0o077))):
        raise ValueError(f'Refusing to use a non-private runtime directory: {folder}')
    return folder


MANIFEST = 'companion-manifest.json'
SIGNATURE = 'companion-manifest.sig'
LEGACY_PUBLIC_KEY = '''-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEpR4+AaK5bgRGx3Z3ljxDmY8Qg1Kb
KI0vYp6DDjizQNAzuM31/bfn76TGw34DERHlkmVPq9b6mIHtYZyGCV30GA==
-----END PUBLIC KEY-----'''
PUBLIC_KEY = '''-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEwzRaKNn65aye+iSu9xos4gb9vyok
/4XMYUE9Vu9OSiDtEUCVhf4oerWcLWP6AJPIFOJijy7Y5sXK0YNNi9BOWA==
-----END PUBLIC KEY-----'''


def companion_public_key(tag):
    # Older published releases remain installable. An old signature can never
    # authorize a new version, and a mismatch never falls back to another key.
    version = semver(tag)
    if not version:
        raise ValueError('Companion requires a semantic release version')
    return LEGACY_PUBLIC_KEY if version[:3] < (1, 2, 4) else PUBLIC_KEY


def verify_runtime(node, tag, assets, temp, token):
    runtime, manifest, signature = assets
    if manifest[2] > 4096 or signature[2] > 80:
        raise ValueError('Companion signature metadata exceeds limits')
    doc = download(tag, manifest, temp, token).read_bytes()
    sig = download(tag, signature, temp, token).read_bytes()
    verify = "const c=require('node:crypto'),fs=require('node:fs');const [key,sig]=process.argv.slice(1);process.exit(c.verify('sha256',fs.readFileSync(0),key,Buffer.from(sig,'hex'))?0:1)"
    env = {k: v for k, v in os.environ.items() if k.upper() not in ('NODE_OPTIONS', 'NODE_PATH', 'NODE_V8_COVERAGE')}
    flags = subprocess.DETACHED_PROCESS if os.name == 'nt' and env.get('METER_NATIVE_WINDOWS_SERVICE') == '1' else 0
    if subprocess.run([node, '-e', verify, '--', companion_public_key(tag), sig.hex()], cwd=temp, env=env, input=doc,
                      timeout=10, creationflags=flags).returncode:
        raise ValueError('Invalid companion release signature')
    # Compare canonical bytes, not a parsed object with possibly ambiguous duplicate keys/types.
    expected = manifest_bytes(tag, runtime[1], runtime[2])
    if doc != expected:
        raise ValueError('Signed manifest does not match the repository, tag, asset, size and digest')
    return download(tag, runtime, temp, token)


def manifest_bytes(tag, digest, size):
    return (json.dumps(dict(schema=1, repo=SIGNED_REPO, tag=tag, asset=RUNTIME, size=size, sha256=digest),
                       sort_keys=True, separators=(',', ':')) + '\n').encode('ascii')


@contextmanager
def owner_lock(home):
    with (home / 'installer.lock').open('a+b') as handle:
        try:
            if WINDOWS:
                import msvcrt
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)  # type: ignore[attr-defined]  # Windows stdlib
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise ValueError('Another companion install or update is active') from None
        yield


def save_state(home, state):
    target = home / 'current.json'
    with tempfile.NamedTemporaryFile(mode='w', dir=home, delete=False, encoding='ascii') as handle:
        json.dump(state, handle)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(handle.name, target)


def read_state(home):
    target = home / 'current.json'
    if not target.exists():
        return None
    state = json.loads(target.read_bytes())
    for key in ('anchor', 'slot'):
        if not re.fullmatch(r'slot-[a-zA-Z0-9_~-]+', state[key]) or not (home / state[key]).is_dir():
            raise ValueError('Invalid installed companion slot')
    if not semver(state['tag']):
        raise ValueError('Invalid installed companion version')
    return state


def commit_first_install(home, root):
    """Record a first installation whose service is registered and verified healthy."""
    starting = root / '.starting-install.json'
    hook = home / 'statusline.cjs'
    if not hook.exists():
        with hook.open('x', encoding='ascii') as handle:
            handle.write(f"import('./{root.name}/scripts/companion-entry.mjs');\n")
    state = json.loads(starting.read_bytes())
    save_state(home, state)
    starting.unlink()
    return state


def adopt_running_first_install(home):
    """Recover a first install whose wizard failed after the service had started.

    Such a service runs from its slot's .starting-install.json, but without
    current.json every signed update was refused. Adopt it only when exactly one
    activated slot exists and the running service reports that slot's release.
    """
    candidates = [path for path in home.glob('slot-*/.starting-install.json')
                  if (path.parent / '.managed').is_file()]
    if len(candidates) != 1:
        return None
    root = candidates[0].parent
    state = json.loads(candidates[0].read_bytes())
    if (state.get('slot') != root.name or state.get('anchor') != root.name or not semver(state.get('tag', ''))
            or 'trial' in state):
        return None
    try:
        check_health(state['tag'], seconds=2)
    except ValueError:
        return None
    print(f"Recovering the running companion {state['tag']} whose first installation was not recorded ...", flush=True)
    return commit_first_install(home, root)


def check_health(tag, seconds=15, port=8787):
    deadline = time.monotonic() + seconds
    reason = 'not listening'
    while True:
        connection = http.client.HTTPConnection('127.0.0.1', port, timeout=1)
        try:
            connection.request('GET', '/healthz')
            response = connection.getresponse()
            if response.status in (200, 503):
                health = json.loads(response.read(4097))
                actual = health.get('release')
                if not actual:
                    reason = 'legacy daemon without release identity'
                elif actual != tag:
                    reason = f'wrong release (reported {actual})' if semver(actual) else 'wrong release (invalid identity)'
                else:
                    reason = 'wrong protocol or transport (expected Wi-Fi listening and BLE disabled)'
                if actual == tag and health.get('v') == 1 and health.get('transport') == dict(mode='wifi', wifi='listening', ble='disabled'):
                    return
        except (OSError, ValueError, AttributeError, http.client.HTTPException):
            pass
        finally:
            connection.close()
        if time.monotonic() >= deadline:
            raise ValueError(f'Companion {tag} health check failed: {reason}')
        time.sleep(.25)


def external_companion(home, port, identity=False, *, standalone=False):
    """Recognize an owner's already configured companion for read-only reuse, never adoption."""
    def get(route, statuses=(200,), limit=4096):
        connection = http.client.HTTPConnection('127.0.0.1', port, timeout=1)
        try:
            connection.request('GET', route)
            response = connection.getresponse()
            if response.status not in statuses:
                raise ValueError('Unexpected response')
            data = response.read(limit + 1)
            if len(data) > limit:
                raise ValueError('Response too large')
            return json.loads(data)
        finally:
            connection.close()

    # Match the daemon's defaultStateDirectory. Never send the saved secret to a listener.
    env = os.environ
    if env.get('METER_STATE_DIR'):
        directory = Path(env['METER_STATE_DIR'])
    elif env.get('LOCALAPPDATA'):
        directory = Path(env['LOCALAPPDATA']) / 'CodexUsageMeter'
    else:
        directory = Path(env.get('XDG_STATE_HOME') or home.parent / '.local/state') / 'codex-usage-meter'
    try:
        if not directory.is_absolute():
            return None
        with (directory / 'host.json').open('rb') as stream:
            owner = json.loads(stream.read(4097))
        if owner.get('v') != 1 or not re.fullmatch(r'[A-Za-z0-9_-]{32,64}', owner['pairingToken']):
            return None
        peer = get('/api/host')
        if (peer.get('v') != 2 or peer.get('auth') != 'hmac-sha256' or peer.get('devicePath') != '/api/device'
                or not re.fullmatch(r'[A-Za-z0-9_-]{8,64}', owner['hostId']) or peer.get('hostId') != owner['hostId']
                or not hmac.compare_digest(peer['pairingToken'], owner['pairingToken'])):
            return None
        health = get('/healthz', (200, 503))
        service = get('/api/usage', (200, 503), 256 * 1024)['service']
        if (health.get('v') != 1 or health.get('transport') != dict(mode='wifi', wifi='listening', ble='disabled')
                or service.get('ownerAuthOnly') is not (False if standalone else True)
                or service['transports']['wifi']['bind'] != '0.0.0.0'):
            return None
        tag = health.get('release')
        if tag is not None and (not isinstance(tag, str) or not semver(tag)):
            return None
        if identity:
            # Compare across consent without exposing the saved secret.
            return hashlib.sha256((owner['hostId'] + ':' + owner['pairingToken']).encode('ascii')).digest()
        return tag or 'unversioned'
    except (OSError, ValueError, TypeError, KeyError, AttributeError, http.client.HTTPException):
        return None


def check_new_host(home, port=8787):
    state = read_state(home)
    # A running legacy host may already be paired. Never let the wizard adopt or replace it.
    connection = http.client.HTTPConnection('127.0.0.1', port, timeout=1)
    try:
        connection.connect()
    except ConnectionRefusedError:
        return False
    except TimeoutError:
        if WINDOWS:
            try:
                # Windows can silently drop a loopback connection to an unused port.
                with socket.socket() as probe:
                    probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
                    probe.bind(('0.0.0.0', port))
            except OSError:
                pass
            else:
                return False
        raise ValueError(f'The local service check on TCP {port} timed out. '
                         'Check whether a companion service or a Windows network filter is blocking the port.') from None
    finally:
        connection.close()
    if state and 'trial' not in state:
        check_health(state['tag'], seconds=0, port=port)
        return True
    if state:
        raise ValueError('A previous update was interrupted. Run --update-companion again first.')
    external = external_companion(home, port)
    if external:
        return external
    raise ValueError(f'Port {port} is already in use by an unverified listener. '
                     'The existing service and pairing are untouched. For a legacy installation, save its native '
                     'service definition first; follow the README legacy migration before retrying --skip-flash.')


# This program never prints process commands or endpoint response bodies. The
# pinned Process.Handle is retained across the consent prompt; Kill() therefore
# cannot target a replacement process that happens to reuse the numeric PID.
WINDOWS_MANAGED_LISTENER = r'''
$ErrorActionPreference = 'Stop'
$process = $null
try {
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    if ($sid -notmatch '^S-1-5-21-(?:[0-9]+-){3}[0-9]+$') { throw 'owner' }
    $name = "CodexUsageMeterCompanion-$sid"
    $anchor = $env:METER_REPAIR_ANCHOR
    $entry = Join-Path $anchor 'scripts\companion-entry.mjs'
    $config = Join-Path $anchor '.windows-service.json'
    $exe = Join-Path ([Environment]::GetFolderPath('ProgramFiles')) "CodexMeter-$sid\CompanionService.exe"
    $key = "HKLM:\SYSTEM\CurrentControlSet\Services\$name"
    $definition = Get-ItemProperty -LiteralPath $key
    $prefix = '"' + $exe + '" "' + $name + '" "' + $sid + '" "'
    $suffix = '" "' + $entry + '" "' + $config + '"'
    $pattern = '^' + [regex]::Escape($prefix) + '([A-Za-z]:\\[^"\r\n]+)' + [regex]::Escape($suffix) + '$'
    if ($definition.ObjectName -ine 'LocalSystem' -or $definition.ImagePath -inotmatch $pattern) { throw 'definition' }
    $node = $Matches[1]
    if ([IO.Path]::GetFileName($node) -ine 'node.exe') { throw 'node' }
    $image = $definition.ImagePath
    function ServiceRecord {
        $d = Get-ItemProperty -LiteralPath $key
        if ($d.ImagePath -cne $image -or $d.ObjectName -ine 'LocalSystem') { throw 'definition changed' }
        $s = Get-CimInstance Win32_Service -Filter "Name='$name'"
        if (-not $s -or $s.PathName -cne $image -or $s.StartName -ine 'LocalSystem') { throw 'service changed' }
        return $s
    }
    function Listener {
        $ids = @(Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction Stop |
            Select-Object -ExpandProperty OwningProcess -Unique)
        if ($ids.Count -ne 1 -or $ids[0] -le 0) { throw 'ambiguous listener' }
        return $ids[0]
    }
    function Owned($record) {
        $owner = Invoke-CimMethod -InputObject $record -MethodName GetOwnerSid
        return $owner.ReturnValue -eq 0 -and $owner.Sid -ceq $sid
    }
    $listenerId = Listener
    $record = Get-CimInstance Win32_Process -Filter "ProcessId=$listenerId"
    if (-not $record -or -not (Owned $record) -or $record.ExecutablePath -ine $node) { throw 'listener owner' }
    $process = Get-Process -Id $listenerId
    $null = $process.Handle
    if ([Math]::Abs(($process.StartTime - $record.CreationDate).TotalMilliseconds) -gt 20) { throw 'process changed' }
    $command = $record.CommandLine
    $created = $record.CreationDate
    function Revalidate {
        if ($process.HasExited -or (Listener) -ne $listenerId) { throw 'listener changed' }
        $r = Get-CimInstance Win32_Process -Filter "ProcessId=$listenerId"
        if (-not $r -or $r.CreationDate -ne $created -or $r.CommandLine -cne $command -or
            $r.ExecutablePath -ine $node -or -not (Owned $r)) { throw 'process changed' }
        return (ServiceRecord)
    }
    $service = Revalidate
    # Current services spawn a supervisor which forks the HTTP worker.
    $managedCommand = '"' + $node + '" "' + $entry + '" --windows-service "' + $config + '" --transport=wifi --interval-ms=300000 --bind=0.0.0.0 --port=8787 --owner-auth-only'
    if ($service.State -eq 'Running' -and $service.ProcessId -gt 0) {
        if ($record.ParentProcessId -eq $service.ProcessId) {
            if ($command -ine $managedCommand) { throw 'wrong entry' }
        } else {
            $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($record.ParentProcessId)"
            if (-not $parent -or $parent.ExecutablePath -ine $node -or $parent.CreationDate -gt $created -or
                $parent.ParentProcessId -ne $service.ProcessId -or $parent.CommandLine -ine $managedCommand -or
                -not (Owned $parent)) { throw 'wrong supervisor' }
        }
        Write-Output 'managed'; exit 0
    }
    if ($service.State -ne 'Stopped' -or $service.ProcessId -ne 0) { throw 'service is not stopped' }
    # Deliberately narrow grammar: no Node flags, shell, preload, extra options,
    # another Node executable. Relative src/daemon.mjs requires the
    # independently matched pairing identity; its cwd is never inferred.
    $daemon = '[A-Za-z]:\\[^"\r\n]+\\src\\daemon\.mjs'
    $standalone = '^(?:' + [regex]::Escape('"' + $node + '"') + '|' + [regex]::Escape($node) + '|node(?:\.exe)?) (?:"' + $daemon + '"|[A-Za-z]:\\[^\s"\r\n]+\\src\\daemon\.mjs|src[/\\]daemon\.mjs) --bind=0\.0\.0\.0$'
    if ($command -cnotmatch $standalone) { throw 'not an exact standalone command' }
    [Console]::WriteLine('standalone')
    if ([Console]::ReadLine() -cne 'stop-verified-listener') { exit 0 }
    $service = Revalidate
    if ($service.State -ne 'Stopped' -or $service.ProcessId -ne 0) { throw 'service changed' }
    $process.Kill()
    if (-not $process.WaitForExit(5000)) { throw 'exit timeout' }
    Write-Output 'stopped'
} catch {
    # Exception messages may contain raw command lines or local paths.
    Write-Output 'unverified'; exit 2
} finally { if ($process) { $process.Dispose() } }
'''


REPAIR_GUIDANCE = (
    'Unverified listeners are never stopped or adopted. Stop the standalone companion in its original terminal '
    '(Ctrl+C), or use its original service manager, then rerun --service-only and choose '
    'Start the installed service. Keep the installation directory, pairing and settings. '
    'For an older release without verifiable identity, use this manual stop procedure. '
    'See docs/COMPANION-REPAIR.md.'
)


@contextmanager
def windows_listener_proof(home, state):
    """Keep the verified listener handle alive until consent or cancellation."""
    import queue
    import threading

    anchor = home / state['anchor']
    if not (anchor / 'scripts/windows-service.ps1').is_file():
        raise ValueError('Legacy service ownership cannot be verified. ' + REPAIR_GUIDANCE)
    shell = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    payload = base64.b64encode(WINDOWS_MANAGED_LISTENER.encode('utf-16le')).decode('ascii')
    env = dict(windows_env(), METER_REPAIR_ANCHOR=str(anchor))
    process = subprocess.Popen([shell, '-NoProfile', '-NonInteractive', '-EncodedCommand', payload],
                               env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               stderr=subprocess.DEVNULL, text=True)
    try:
        ready = queue.Queue()
        def read_ready():
            ready.put(process.stdout.readline().strip())
        threading.Thread(target=read_ready, daemon=True).start()
        try:
            status = ready.get(timeout=20)
        except queue.Empty:
            raise ValueError('Listener verification timed out. ' + REPAIR_GUIDANCE) from None
        if status not in ('managed', 'standalone'):
            raise ValueError('The Windows service or listener could not be verified. ' + REPAIR_GUIDANCE)
        yield status, process
    finally:
        # Only the inspection helper is terminated here, never a listener.
        if process.poll() is None:
            process.kill()
        if not process.stdin.closed:
            process.communicate(timeout=5)


def inspect_or_repair_managed(home, state):
    """Called only by the interactive managed install path, under owner_lock."""
    with windows_listener_proof(home, state) as (status, process):
        if status == 'managed':
            return check_new_host(home)
        identity = external_companion(home, 8787, identity=True, standalone=True)
        if not identity:
            raise ValueError('The standalone listener does not prove matching pairing identity. ' + REPAIR_GUIDANCE)
        approved = terminal_choice(
            'A standalone companion occupies TCP 8787 while your installed Windows service is stopped.\n'
            'Recovery stops only that verified Node process and starts the installed service.\n'
            'Display updates pause briefly; pairing and settings are preserved. No USB or account login.',
            [(False, 'Cancel'), (True, 'Stop verified standalone companion and start installed service')])
        if approved is not True:
            raise ValueError('Recovery cancelled. ' + REPAIR_GUIDANCE)
        if read_state(home) != state or external_companion(home, 8787, identity=True, standalone=True) != identity:
            raise ValueError('Installation or pairing identity changed before recovery. ' + REPAIR_GUIDANCE)
        output, _ = process.communicate('stop-verified-listener\n', timeout=25)
        if process.returncode or output.strip() != 'stopped':
            raise ValueError('The listener changed or could not be stopped safely. ' + REPAIR_GUIDANCE)
    # Recheck the port before invoking a service manager. A replacement listener
    # is never killed; no attempt is made to reserve/adopt its socket.
    if check_new_host(home):
        raise ValueError('Another listener appeared during recovery. ' + REPAIR_GUIDANCE)
    restart(None, home / state['anchor'])
    check_health(state['tag'])
    with windows_listener_proof(home, state) as (status, _):
        if status != 'managed' or external_companion(home, 8787, identity=True) != identity:
            raise ValueError('Managed worker or pairing verification failed after restart. Keep settings and inspect the service.')
    print('Installed managed worker verified on loopback; pairing and settings preserved.')
    return True


def interactive_host_check(home, state):
    # Preserve the normal versioned startup and update workflow on every OS.
    try:
        return check_new_host(home)
    except ValueError as exc:
        if not state or 'trial' in state:
            raise
        if not WINDOWS:
            raise ValueError(f'{exc} {REPAIR_GUIDANCE}') from None
    with owner_lock(home):
        if read_state(home) != state:
            raise ValueError('Installation changed. Run the installer again.')
        return inspect_or_repair_managed(home, state)


def restart(node, anchor):
    if WINDOWS:
        if (anchor / 'scripts/windows-service.ps1').is_file():
            return windows_service(anchor, 'Restart')
        cmd = windows_command(anchor / 'scripts/install-autostart.ps1', '-OwnerAuthOnly', '-Restart')
    else:
        cmd = [node, anchor / 'scripts/host-service.mjs', 'restart']
    env = {k: v for k, v in os.environ.items() if k.upper() not in ('NODE_OPTIONS', 'NODE_PATH', 'PSMODULEPATH')}
    if subprocess.run(cmd, env=env, timeout=45).returncode:
        raise ValueError('Owner service restart failed')


def windows_command(script, *args):
    shell = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    return [shell, '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, *args]


def windows_service(anchor, action, *args):
    cmd = windows_command(anchor / 'scripts/windows-service.ps1', '-Action', action, *args)
    if subprocess.run(cmd, env=windows_env(), timeout=120).returncode:
        raise ValueError(f'Windows SCM operation failed: {action}')


def needs_windows_recovery(home, state):
    # No extra menu for preview, simulated or non-native installations. Never
    # assume a missing policy if the service or its registry key is inaccessible.
    anchor = home / state['anchor']
    manager = home / state['slot'] / 'scripts/windows-service.ps1'
    if not (anchor / '.windows-service.json').is_file() or not manager.is_file():
        return False
    try:
        if b'RecoveryStatus' not in manager.read_bytes():
            return False
        result = subprocess.run(windows_command(manager, '-Action', 'RecoveryStatus', '-LegacyAnchor', str(anchor)),
                                env=windows_env(), capture_output=True, timeout=10)
        return result.returncode == 0 and result.stdout.strip() == b'missing'
    except (OSError, subprocess.TimeoutExpired):
        return False


def windows_env():
    # Windows PowerShell must load its own built-in modules, not PowerShell 7's.
    return {k: v for k, v in os.environ.items() if k.upper() != 'PSMODULEPATH'}


WINDOWS_LEGACY_HANDOFF = r'''
$ErrorActionPreference = 'Stop'
try {
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $name = "CodexUsageMeterCompanion-$sid"
    $runner = Join-Path $env:METER_LEGACY_ANCHOR 'scripts\run-host-hidden.ps1'
    $shell = Join-Path ([Environment]::GetFolderPath('System')) 'WindowsPowerShell\v1.0\powershell.exe'
    $task = Get-ScheduledTask -TaskPath '\' -TaskName $name
    $manager = $env:METER_MIGRATION_MANAGER
    function ListenOwners {
        Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue |
            Where-Object { $_.LocalAddress -in @('0.0.0.0','127.0.0.1','::','::ffff:127.0.0.1') } |
            Select-Object -ExpandProperty OwningProcess -Unique
    }
    function IsOwner($record) {
        (Invoke-CimMethod -InputObject $record -MethodName GetOwnerSid).Sid -eq $sid
    }
    # Task Scheduler can stop the PowerShell action without stopping its Node
    # child. Pin the live process handle while its parent can still prove it
    # belongs to this task. A port, executable name, or health JSON alone is not proof.
    $listener = @(ListenOwners)
    $process = $null
    if ($listener.Count -eq 1 -and $task.State -eq 'Running') {
        $worker = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener[0])"
        if ($worker -and $worker.Name -ieq 'node.exe' -and (IsOwner $worker) -and
            $worker.CommandLine -match '(?i)(?:^|\s)"?scripts[\\/]companion-entry\.mjs"?(?:\s|$)' -and
            $worker.CommandLine -match '(?:^|\s)--owner-auth-only(?:\s|$)') {
            $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($worker.ParentProcessId)"
            if ($parent -and $parent.ExecutablePath -ieq $shell -and (IsOwner $parent) -and
                $parent.CreationDate -le $worker.CreationDate -and
                $parent.CommandLine -imatch ('(?:^|\s)-File\s+"' + [regex]::Escape($runner) + '"(?:\s|$)') -and
                $parent.CommandLine -match '(?:^|\s)-OwnerAuthOnly(?:\s|$)') {
                $process = Get-Process -Id $worker.ProcessId -ErrorAction SilentlyContinue
                if ($process) {
                    $null = $process.Handle
                    if ([Math]::Abs(($process.StartTime - $worker.CreationDate).TotalMilliseconds) -gt 20) {
                        $process.Dispose(); $process = $null
                    }
                }
            }
        }
    }
    try {
        & $shell -NoProfile -ExecutionPolicy Bypass -File $manager -Action SuspendLegacy -LegacyAnchor $env:METER_LEGACY_ANCHOR
        if ($LASTEXITCODE -ne 0) { throw 'Could not suspend the old sign-in task.' }
        if ($process -and -not $process.WaitForExit(1500)) {
            if ($process.Id -in @(ListenOwners)) {
                $process.Kill()
                if (-not $process.WaitForExit(5000)) { throw 'The verified old companion did not exit.' }
                Write-Output 'Stopped the old companion process left by Task Scheduler.'
            }
        }
        if (@(ListenOwners).Count) {
            throw 'Port 8787 is still in use by an unverified process. Sign out of Windows (not just lock), sign back in and retry. No unverified process was stopped.'
        }
    } finally { if ($process) { $process.Dispose() } }
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
'''


def suspend_windows_legacy(candidate, anchor):
    env = dict(windows_env(), METER_MIGRATION_MANAGER=str(candidate / 'scripts/windows-service.ps1'),
               METER_LEGACY_ANCHOR=str(anchor))
    shell = windows_command(candidate)[0]
    payload = base64.b64encode(WINDOWS_LEGACY_HANDOFF.encode('utf-16-le')).decode('ascii')
    if subprocess.run([shell, '-NoProfile', '-NonInteractive', '-EncodedCommand', payload], env=env, timeout=45).returncode:
        raise ValueError('Could not hand off TCP 8787 from the old Windows task to the native service')
    # Read back the handoff independently of any task/process metadata.
    try:
        with socket.create_connection(('127.0.0.1', 8787), timeout=.5):
            raise ValueError('TCP 8787 did not become free after suspending the old Windows task')
    except (ConnectionRefusedError, TimeoutError):
        pass


def supervised_restart(node, anchor):
    print('@companion-restart', flush=True)
    if sys.stdin.readline().rstrip('\r\n') != 'ok':
        raise ValueError('Companion supervisor did not restart its worker')


def find_node():
    executable = 'node.exe' if os.name == 'nt' else 'node'
    for entry in os.get_exec_path():
        if Path(entry).is_absolute() and (found := shutil.which(str(Path(entry) / executable))):
            return found
    raise ValueError('Install Node.js 20+ and put it on PATH')


def start_installed_service(home, state):
    tag = state['tag']
    with owner_lock(home):
        if read_state(home) != state:
            raise ValueError('The installed companion changed during setup. Run the installer again.')
        if not check_new_host(home):
            try:
                restart(find_node() if not WINDOWS else None, home / state['anchor'])
                check_health(tag)
            except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
                raise ValueError(f'Could not start the installed companion ({tag}): {exc}. '
                                 f'If its task or service definition is missing, retry with --service-only --version {tag}. '
                                 'Keep your pairing and installation files.') from exc
    print(f'The companion service is running ({tag}). No version change, USB access or pairing.')
    return 0


def update(home, state, candidate, node, tag, digest, supervised=False):
    if not state:
        state = adopt_running_first_install(home)
    if not state:
        raise ValueError('No signed managed installation. Install once with --skip-flash first.')
    anchor = home / state['anchor']
    bounce = supervised_restart if supervised else restart
    if 'trial' in state:
        # An interrupted transaction can never commit itself.
        pending = state.pop('trial')
        if pending.get('windows_migration'):
            if not re.fullmatch(r'slot-[a-zA-Z0-9_~-]+', pending['slot']):
                raise ValueError('Invalid interrupted migration slot')
            previous_candidate = home / pending['slot']
            windows_service(previous_candidate, 'Uninstall')
            windows_service(previous_candidate, 'RestoreLegacy', '-LegacyAnchor', str(anchor))
        save_state(home, state)
        bounce(node, anchor)
        check_health(state['tag'])
    current = tag == state['tag'] and digest == state['digest']
    if not current and semver(tag) <= semver(state['tag']):
        raise ValueError('Update requires a strictly newer release')
    if not check_new_host(home):
        print(f"Starting the installed companion ({state['tag']}) before updating ...", flush=True)
        bounce(node, anchor)
        check_health(state['tag'])
    supports_sync = (candidate / 'scripts/companion-supervisor.mjs').is_file()
    if current:
        if supports_sync and not supervised and state.get('python') != sys.executable:
            try:
                save_state(home, dict(state, python=sys.executable))
                bounce(node, anchor)
                check_health(tag)
            except BaseException:
                save_state(home, state)
                bounce(node, anchor)
                check_health(tag)
                raise
        shutil.rmtree(candidate)
        print(f'Companion is already current: {tag}')
        return 0
    if supervised and not supports_sync:
        raise ValueError('Target release does not support automatic companion synchronization')
    python = (state.get('python') if supervised else sys.executable) if supports_sync else None
    migrate = WINDOWS and not (anchor / 'scripts/windows-service.ps1').is_file() and (candidate / 'scripts/windows-service.ps1').is_file()
    if migrate and (supervised or not sys.stdin.isatty()):
        raise ValueError('Migrate the Windows sign-in task in an interactive installer first (administrator consent required)')
    if migrate:
        print('Replacing the old Windows sign-in task with a native service. Approve Windows administrator consent.', flush=True)
        windows_service(candidate, 'CheckLegacy', '-LegacyAnchor', str(anchor))
    trial = dict(slot=candidate.name, tag=tag, until=time.time()+(240 if migrate else 90),
                 python=python, supervised=supervised, windows_migration=migrate)
    try:
        save_state(home, dict(state, trial=trial))
        if migrate:
            (candidate / '.managed').touch(exist_ok=True)
            suspend_windows_legacy(candidate, anchor)
            windows_service(candidate, 'Install', '-NodePath', node, '-LegacyAnchor', str(anchor))
        else:
            bounce(node, anchor)
        check_health(tag)
        new_state = dict(state, slot=candidate.name, tag=tag, digest=digest)
        if supports_sync:
            new_state['python'] = python
        if migrate:
            new_state['anchor'] = candidate.name
        save_state(home, new_state)
    except BaseException:
        if migrate:
            windows_service(candidate, 'Uninstall')
            windows_service(candidate, 'RestoreLegacy', '-LegacyAnchor', str(anchor))
        save_state(home, state)
        bounce(node, anchor)
        check_health(state['tag'])
        print(f"Rollback verified: {state['tag']}", file=sys.stderr)
        raise
    if migrate:
        # The old task is only a disabled recovery definition; remove it after commit.
        try:
            windows_service(candidate, 'RemoveLegacy', '-LegacyAnchor', str(anchor))
        except (OSError, ValueError, subprocess.TimeoutExpired):
            print('Native service verified; the disabled legacy task could not be removed.', file=sys.stderr)
    print(f'Companion updated and verified: {tag}')
    if state['slot'] != state['anchor']:
        shutil.rmtree(home / state['slot'], ignore_errors=True)
    return 0


def run(args, token=None):
    interactive = sys.stdin.isatty() and sys.stdout.isatty() and sys.stderr.isatty()
    if sys.platform not in ('win32', 'linux', 'darwin'):
        raise ValueError('Supported platforms: Windows, macOS and Linux')
    if not args.dry_run and not interactive and not args.update_companion:
        raise ValueError('Run the installer in a terminal or add --dry-run to validate the package.')
    intent = 'service' if args.service_only else None
    if not (args.dry_run or args.skip_flash or args.flash_only or args.phone_setup or args.port
            or args.service_only or args.skip_pairing or args.draft):
        intent = terminal_choice('What would you like to set up?', [
            ('service', 'Install the companion service only'),
            ('display', 'Set up a new display'), (None, 'Cancel'),
        ])
        if intent is None:
            print('Installation cancelled. No changes were made.')
            return 1
    if intent == 'service':
        args.skip_flash = True
        print('Keep this computer on to provide usage data. This option installs the service only.', flush=True)
    elif intent == 'display':
        print('This computer sets up the display over USB and then provides usage data. '
              'To run the service on a different computer, select Cancel and restart with --flash-only.', flush=True)
    managed = not args.dry_run and not args.flash_only
    if managed and os.name != 'nt' and os.getuid() == 0:
        raise ValueError('Run the installer as the signed-in user, without sudo.')
    running, installed = False, None
    offered = None
    if intent and managed:
        print('Checking for a companion service on port 8787 ...', flush=True)
        owner = owner_directory(create=False)
        state = read_state(owner)
        default_service = intent == 'service' and not (args.version or args.preview or args.advanced)
        # An interrupted activation can only be handled by the signed update path.
        pending = state and 'trial' in state
        running = False if default_service and pending else interactive_host_check(owner, state)
        installed = state if running else None
        if isinstance(running, str) and intent == 'service':
            if args.version and args.version != running:
                raise ValueError('A separately installed companion is running. Update it using its original installation method.')
            print('Your companion is already running at http://127.0.0.1:8787/. No installation or pairing changes.')
            print('This service is not managed by this installer. Use its original installation method to update it.')
            return 0
        if state and default_service:
            tag = state['tag']
            if not pending:
                print(f'Installed companion: {tag}. Checking for a newer stable release ...', flush=True)
                try:
                    latest, _ = api_json('/latest')
                    candidate = release_assets(latest, args)
                    version = semver(candidate[0])
                    if not version[3]:
                        raise ValueError('Latest is not a stable version')
                    if version > semver(tag):
                        offered = candidate
                    else:
                        print(f'No newer stable release (latest: {candidate[0]}).')
                except (OSError, ValueError, TypeError, KeyError, http.client.HTTPException) as error:
                    print(f'Update check unavailable: {error}. The installed service is unchanged.', file=sys.stderr)
            options: list[tuple[str | None, str]]
            # The stable service entry stays in its original slot. Use the
            # updated manager with that original anchor for opt-in SCM repair.
            recovery = WINDOWS and running and not pending and needs_windows_recovery(owner, state)
            if running:
                if not offered and not recovery:
                    print(f'The companion service is already running ({tag}).')
                    return 0
                question = f'The companion service is already running ({tag}).'
                options = [('keep', 'Keep it running')]
            else:
                status = 'has an interrupted update' if pending else 'is installed but not listening'
                question = f'Companion {tag} {status}. Starting or updating uses the existing local network settings.'
                options = [(None, 'Cancel')]
                if not pending:
                    options.append(('start', 'Start the installed service'))
                else:
                    options.append(('update', 'Recover interrupted update'))
            if offered:
                options.append(('update', f'Update {tag} to {offered[0]}'))
            if recovery:
                options.append(('recovery', 'Enable automatic crash recovery and restart service (administrator approval)'))
            action = terminal_choice(question, options)
            if action == 'recovery' and recovery:
                with owner_lock(owner):
                    if read_state(owner) != state:
                        raise ValueError('The installed version changed. Run setup again.')
                    windows_service(owner / state['slot'], 'Restart', '-LegacyAnchor', str(owner / state['anchor']))
                    check_health(tag)
                print('Crash recovery enabled. Service restarted and verified.')
                return 0
            if action is None:
                print('Installation cancelled. No changes were made.')
                return 1
            if action == 'keep':
                return 0
            if action == 'start':
                return start_installed_service(owner, state)
            args.update_companion = True
            intent = None  # The update path must not run the setup wizard or touch USB.
    print('Checking GitHub for a compatible Glancivo release ...', flush=True)
    if offered:
        tag, runtime, firmware = offered  # Use exactly the release the user approved.
    elif args.update_companion and not args.version:
        metadata, _ = api_json('/latest')
        tag, runtime, firmware = release_assets(metadata, args)
    else:
        tag, runtime, firmware = select_draft(args, token) if args.draft else select_release(args, interactive and args.advanced)
    version = semver(tag)
    if args.update_companion and (not version or not version[3]):
        raise ValueError('Companion updates require a stable semantic version')
    node = args.supervised_update or find_node()
    print(f'Selected release: {tag}' + (' (authenticated draft)' if args.draft else ''), flush=True)
    with tempfile.TemporaryDirectory(prefix='codex-meter-download-') as temp:
        temp = Path(temp)
        approved = False
        print('Downloading and verifying the signed companion package ...', flush=True)
        runtime_zip = verify_runtime(node, tag, runtime, temp, token)
        wizard_args = [f'--{flag}' for flag in ('dry-run', 'skip-flash', 'flash-only', 'skip-pairing', 'phone-setup')
                       if getattr(args, flag.replace('-', '_'))]
        if args.port is not None:
            wizard_args.append(f'--port={args.port}')
        if firmware is not None:
            print('Downloading the firmware package for this release ...', flush=True)
            bundle = download(tag, firmware, temp, token)
            wizard_args.extend(['--bundle', str(bundle), '--sha256', firmware[1]])
        if intent:
            wizard_args.append('--service-only' if intent == 'service' else '--new-display')
        if intent and managed:
            if installed and intent == 'service':
                if installed['tag'] != tag or installed['digest'] != runtime[0][1]:
                    raise ValueError('Another version is installed. To change it, use --update-companion --version TAG.')
                print(f'The companion service is already running ({tag}).')
                return 0
            if installed or isinstance(running, str):
                wizard_args.append(f"--keep-service={installed['tag'] if installed else running}")
                managed = False  # The display wizard may pair, but must never modify the existing service.
            else:
                approved = terminal_choice(
                    'Install the service under this user and listen on all IPv4 interfaces (TCP 8787)?\n'
                    'Use a trusted home network. The installer leaves the firewall and router settings intact.',
                    [(False, 'Cancel'), (True, 'Install service with local network access')])
                if not approved:
                    print('Installation cancelled. No changes were made.')
                    return 1
        if managed and not args.update_companion and not intent:
            owner = owner_directory(create=False)
            running = check_new_host(owner)
            if running:
                installed = read_state(owner)
                if installed and args.skip_flash and (installed['tag'] != tag or installed['digest'] != runtime[0][1]):
                    raise ValueError('To pair with the running service, use its version with --skip-flash --version TAG.')
                wizard_args.append(f"--keep-service={installed['tag'] if installed else running}")
                managed = False
        home = owner_directory() if managed else temp
        with owner_lock(home) if managed else nullcontext():
            if intent and managed and check_new_host(home):
                raise ValueError('The companion service started during setup. Run the installer again to use it.')
            return install_runtime(args, node, tag, runtime, runtime_zip, wizard_args, home, managed, approved)


def install_runtime(args, node, tag, runtime, runtime_zip, wizard_args, home, managed, approved=False):
    state = read_state(home) if managed else None
    if state and not args.update_companion:
        if state['tag'] != tag or 'trial' in state:
            raise ValueError('Existing signed installation: use --update-companion to change versions')
        if state['digest'] != runtime[0][1]:
            raise ValueError('Existing release tag has a different runtime digest')
    resume = state and not args.update_companion
    root = Path(tempfile.mkdtemp(prefix='slot-', dir=runtime_zip.parent if resume else home))
    try:
        extract_runtime(runtime_zip, root)
    except BaseException:
        shutil.rmtree(root)
        raise
    if args.update_companion:
        if args.dry_run:
            print(f'Signed companion {tag} verified; no service or state changes.')
            return 0
        try:
            return update(home, state, root, node, tag, runtime[0][1], supervised=bool(args.supervised_update))
        except BaseException:
            saved = read_state(home) or {}
            if saved.get('slot') != root.name and saved.get('trial', {}).get('slot') != root.name:
                shutil.rmtree(root)
            raise
    if managed and not state:
        if not (root / 'scripts/activate-install.mjs').is_file():
            shutil.rmtree(root)
            raise ValueError('Signed package does not support consent-gated first installation')
        (root / '.managed').touch(exist_ok=False)
        metadata = dict(tag=tag, slot=root.name, anchor=root.name, digest=runtime[0][1])
        if (root / 'scripts/companion-supervisor.mjs').is_file():
            metadata['python'] = sys.executable
        (root / '.pending-install.json').write_text(json.dumps(metadata), encoding='ascii')
    if not args.dry_run:
        print(f'Verified companion runtime: {root}', flush=True)
    blocked = {'NODE_OPTIONS', 'NODE_PATH', 'METER_SETUP_ANCHOR', 'METER_SETUP_LAN_APPROVED'}
    if args.draft:
        blocked |= DRAFT_AUTH_ENV
    if os.name == 'nt':
        blocked |= {'PYLAUNCHER_ALLOW_INSTALL', 'PYLAUNCHER_ALWAYS_INSTALL', 'PYTHON_MANAGER_AUTOMATIC_INSTALL'}
    env = {key: value for key, value in os.environ.items() if key.upper() not in blocked}
    if resume and state:
        env['METER_SETUP_ANCHOR'] = str(home / state['anchor'])
    if approved:
        env['METER_SETUP_LAN_APPROVED'] = '1'
    if os.name == 'nt':
        env['PYTHON_MANAGER_AUTOMATIC_INSTALL'] = 'false'
    try:
        result = subprocess.run([node, str(root / 'scripts' / 'setup.mjs'), *wizard_args], cwd=root, env=env, check=False)
    finally:
        # Only this invocation's unactivated slot. Never uninstall or undo an existing service.
        if managed and not state and (root / '.pending-install.json').is_file():
            shutil.rmtree(root)
    starting = root / '.starting-install.json'
    if managed and result.returncode in (0, 2):
        if not state and not starting.is_file():
            raise ValueError('First installation did not reach service registration')
        check_health(tag)
        if not state:
            commit_first_install(home, root)
    elif managed and not state and starting.is_file():
        # The wizard failed after the service was registered (for example while pairing).
        # A healthy service must still be recorded, or every later signed update is refused.
        try:
            check_health(tag)
        except ValueError:
            return result.returncode
        commit_first_install(home, root)
        print(f'Companion {tag} is installed and running; finish pairing with scripts/pair-display.mjs.', file=sys.stderr)
    return result.returncode


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('--advanced', action='store_true', help='choose channel and version in a terminal')
    parser.add_argument('--preview', action='store_true', help='allow prereleases in automatic or exact selection')
    parser.add_argument('--version', metavar='TAG', help='use this exact GitHub release tag without prompting')
    parser.add_argument('--draft', action='store_true', help='use an unpublished release with --version and GitHub CLI credentials')
    parser.add_argument('--dry-run', action='store_true', help='verify the selected release and run setup without installing')
    parser.add_argument('--update-companion', action='store_true', help='verify and activate a newer signed companion; no USB or pairing')
    parser.add_argument('--supervised-update', metavar='NODE', help=argparse.SUPPRESS)
    flash = parser.add_mutually_exclusive_group()
    flash.add_argument('--skip-flash', action='store_true')
    flash.add_argument('--flash-only', action='store_true')
    flash.add_argument('--service-only', action='store_true', help='install only the companion, without any device setup')
    parser.add_argument('--skip-pairing', action='store_true')
    parser.add_argument('--phone-setup', action='store_true', help='pair over USB and enter Wi-Fi details on a phone (Windows, macOS and Linux)')
    parser.add_argument('--port', metavar='USB_PORT')
    args = parser.parse_args(argv)
    if args.supervised_update and (not args.update_companion or args.draft or args.dry_run or not args.version
                                   or not Path(args.supervised_update).is_absolute()):
        parser.error('Invalid supervised update invocation')
    if args.update_companion:
        if args.preview or args.flash_only or args.phone_setup or args.port or args.skip_pairing or args.service_only or args.advanced:
            parser.error('--update-companion accepts only stable releases and no setup options')
        args.skip_flash = True
    if args.draft and args.version is None:
        parser.error('--draft requires an exact --version TAG')
    if args.draft and not args.dry_run and not (sys.stdin.isatty() and sys.stdout.isatty() and sys.stderr.isatty()):
        parser.error('Installing a draft requires an interactive terminal')
    if args.version is not None and not RELEASE_TAG.fullmatch(args.version):
        parser.error('--version must be an exact GitHub release tag (for example, v1.2.3)')
    if args.skip_flash and args.port is not None and not args.phone_setup:
        parser.error('--port cannot be used with --skip-flash')
    if args.service_only and (args.port is not None or args.phone_setup):
        parser.error('--service-only cannot be combined with device options')
    if args.advanced and args.dry_run:
        parser.error('--advanced needs an interactive install; use --dry-run --version TAG instead')
    try:
        if not args.draft:
            return run(args)
        token = gh_token()
        # The authenticated token belongs only to the API download path, never
        # to an elevated native service helper or anything from the ZIP.
        removed = {key: os.environ.pop(key) for key in list(os.environ) if key.upper() in DRAFT_AUTH_ENV}
        try:
            return run(args, token)
        finally:
            os.environ.update(removed)
    except (OSError, ValueError, TypeError, KeyError, RuntimeError, subprocess.TimeoutExpired, http.client.HTTPException,
            zipfile.BadZipFile, zlib.error) as error:
        print(f'Release setup stopped: {error}', file=sys.stderr)
        print('Run the same command with --dry-run to diagnose the problem. '
              'For the service only, use --service-only --dry-run. For options, use --help.', file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130


if __name__ == '__main__':
    sys.exit(main())
