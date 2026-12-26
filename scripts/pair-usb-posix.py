"""Send the local companion identity over the single owner-selected USB port."""
import errno
import fcntl
import json
import os
from pathlib import Path
import re
import select
import stat
import sys
import termios
import time
import tty


def frame(identity):
    if (identity.get('v') != 2 or identity.get('auth') != 'hmac-sha256'
            or not re.fullmatch(r'[A-Za-z0-9_-]{8,64}', identity.get('hostId', ''))
            or not re.fullmatch(r'[A-Za-z0-9_-]{32,64}', identity.get('pairingToken', ''))):
        raise ValueError('Invalid identity')
    return ('\nMETER_SETUP ' + identity['hostId'] + ' ' + identity['pairingToken'] + '\n').encode('ascii')


def exchange(fd, message, deadline):
    saved = termios.tcgetattr(fd)
    try:
        tty.setraw(fd)
        attrs = termios.tcgetattr(fd)
        attrs[4] = attrs[5] = termios.B115200
        termios.tcsetattr(fd, termios.TCSANOW, attrs)
        termios.tcflush(fd, termios.TCIFLUSH)
        pending, recognized, sent, next_send = b'', False, False, 0
        while time.monotonic() < deadline:
            if time.monotonic() >= next_send:
                request = message if recognized else b'\nMETER_SETUP?\n'
                if os.write(fd, request) != len(request):
                    raise OSError('Incomplete serial write')
                sent = recognized
                next_send = time.monotonic() + 1
            if not select.select([fd], [], [], .2)[0]:
                continue
            chunk = os.read(fd, 512)
            if not chunk:
                raise OSError('Device disconnected')
            lines = (pending + chunk).split(b'\n')
            pending = lines.pop()
            if len(pending) > 4096:
                raise OSError('Invalid USB response')
            for line in lines:
                if line.rstrip(b'\r') == b'METER_SETUP_V1' and not recognized:
                    recognized, next_send = True, 0
                elif sent and line.rstrip(b'\r') == b'METER_SETUP_OK':
                    return True
        return False
    finally:
        termios.tcsetattr(fd, termios.TCSANOW, saved)


def linux_port(serial, sysfs=Path('/sys/class/tty')):
    matches = []
    for tty_path in sysfs.glob('ttyACM*'):
        try:
            if (tty_path / 'device/../serial').read_text().strip() == serial:
                matches.append('/dev/' + tty_path.name)
        except FileNotFoundError:
            continue  # USB device is still re-enumerating.
    if len(matches) > 1:
        raise ValueError('Ambiguous USB serial number')
    return matches[0] if matches else None


def main(port, serial=None):
    if sys.platform == 'linux':
        if not re.fullmatch(r'/dev/ttyACM[0-9]+', port):
            raise ValueError('Not a Linux USB serial port')
        if serial is None:
            serial = (Path('/sys/class/tty') / Path(port).name / 'device/../serial').read_text().strip()
        if not re.fullmatch(r'[A-Za-z0-9:._-]{1,128}', serial):
            raise ValueError('Invalid USB serial number')
    elif sys.platform != 'darwin' or serial or not re.fullmatch(r'/dev/(cu|tty)\.usb(modem|serial)[A-Za-z0-9._-]*', port):
        raise ValueError('Not a macOS USB serial port')
    message = frame(json.loads(sys.stdin.buffer.read(4097)))
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        if serial:
            port = linux_port(serial)
            if not port:
                time.sleep(.25)
                continue
        try:
            fd = os.open(port, os.O_RDWR | os.O_NONBLOCK | os.O_NOCTTY | os.O_NOFOLLOW)
        except OSError as exc:
            if exc.errno not in (errno.ENOENT, errno.ENXIO, errno.EBUSY):
                raise
            time.sleep(.25)
            continue
        try:
            info = os.fstat(fd)
            if not stat.S_ISCHR(info.st_mode):
                raise ValueError('Not a serial device')
            if serial:
                device = Path(f'/sys/dev/char/{os.major(info.st_rdev)}:{os.minor(info.st_rdev)}')
                if (device / 'device/../serial').read_text().strip() != serial:
                    raise ValueError('USB device changed')
            fcntl.ioctl(fd, termios.TIOCEXCL)
            return exchange(fd, message, deadline)
        finally:
            os.close(fd)
    return False


if __name__ == '__main__':
    try:
        ok = len(sys.argv) in (2, 3) and main(*sys.argv[1:])
    except (OSError, ValueError, TypeError, AttributeError, termios.error):
        ok = False  # Never include device input or credentials in diagnostics.
    if not ok:
        if sys.platform == 'linux':
            print('Check read/write access to the current /dev/ttyACM port after the display restarts.', file=sys.stderr)
        print('No USB pairing confirmation. Keep USB connected, open Wi-Fi setup on the display and retry.', file=sys.stderr)
    sys.exit(0 if ok else 1)
