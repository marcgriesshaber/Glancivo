"""Exercise the POSIX USB handshake with synthetic credentials and kernel PTYs."""
import importlib.util
import os
import pty
import select
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

src = Path(sys.argv.pop(1)) if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / 'scripts/pair-usb-posix.py'
spec = importlib.util.spec_from_file_location('pair', src)
assert spec and spec.loader
pair = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pair)


class SerialTest(unittest.TestCase):
    def run_link(self, recognized):
        master, slave = pty.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        msg = pair.frame(dict(v=2, auth='hmac-sha256', hostId='demo-host', pairingToken='x'*40))
        seen = bytearray()
        def device():
            end = time.monotonic() + 2
            while time.monotonic() < end:
                if not select.select([master], [], [], .1)[0]:
                    continue
                seen.extend(os.read(master, 2048))
                if msg in seen:
                    os.write(master, b'METER_SETUP_OK\n')
                    return
                if b'METER_SETUP?\n' in seen:
                    os.write(master, b'METER_SETUP_V1\r\n' if recognized else b'METER_SETUP_OK\n')
        t = threading.Thread(target=device)
        t.start()
        try:
            self.assertEqual(pair.exchange(slave, msg, time.monotonic()+1.6), recognized)
        finally:
            t.join()
        self.assertIn(b'METER_SETUP?\n', seen)
        self.assertEqual(msg in seen, recognized)

    def test_linux_reenumeration(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for name, serial in [('ttyACM0', 'other'), ('ttyACM1', 'display')]:
                (root / name / 'device').mkdir(parents=True)
                (root / name / 'serial').write_text(serial)
            self.assertEqual(pair.linux_port('display', root), '/dev/ttyACM1')
            self.assertIsNone(pair.linux_port('missing', root))
            (root / 'ttyACM0/serial').write_text('display')
            with self.assertRaises(ValueError):
                pair.linux_port('display', root)

    def test_confirmed(self): self.run_link(True)
    def test_unrecognized_does_not_receive_identity(self): self.run_link(False)


if __name__ == '__main__': unittest.main()
