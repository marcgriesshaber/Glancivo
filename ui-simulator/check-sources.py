"""Capture source pages and verify a full lineup through production LVGL navigation."""
import os
from pathlib import Path
import subprocess
import sys
from PIL import Image, ImageDraw

sim, output = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
output.mkdir(parents=True, exist_ok=True)
env = {**os.environ, 'SDL_VIDEODRIVER': 'dummy'}
keys = 'EIJLGQUVNOXYZefjkquwy0123456789'
for key in keys:
    subprocess.run([str(sim), '--page', 'widget-' + key, '--screenshot', str(output / f'{key}.bmp')],
                   env=env, check=True, stdout=subprocess.DEVNULL)
    Image.open(output / f'{key}.bmp').save(output / f'{key}.png')
lineup = 'rbpviahmngctoldxFBHRPMCSATzDWK' + keys
assert len(lineup) == len(set(lineup)) == 61
# Load each fixture, then apply the full order, tap through every page and Settings.
events = []
tick = 100
for i in range(len(lineup)-5):
    events.append(f'{tick} page {110+i}')
    tick += 20
events.append(f'{tick} remote pages-{lineup}')
for i in range(len(lineup)+1):
    tick += 30
    events.append(f'{tick} shot {output}/lineup-{i}.bmp')
    if i < len(lineup):
        tick += 30
        events.append(f'{tick} down 240,190')
        tick += 30
        events.append(f'{tick} up 240,190')
# Settings stays last; Close returns to the first page.
tick += 30
events.extend([f'{tick} down 240,434', f'{tick+30} up 240,434',
               f'{tick+60} shot {output}/lineup-wrap.bmp', f'{tick+90} end done'])
script = output / 'lineup.txt'
script.write_text('\n'.join(events) + '\n')
result = subprocess.run([str(sim), '--interaction-script', str(script)], env=env,
                        capture_output=True, text=True, timeout=30)
assert result.returncode == 0, result.stderr
assert f'Remote fixture: pages-{lineup} 1' in result.stdout, result.stdout
for i, key in enumerate(keys, 30):
    # The same shared page rendered directly and through navigation.
    a = Image.open(output / f'{key}.bmp').convert('RGB')
    if key in 'QXYZNO':
        # The suffix must end on the same baseline as the digits, not below.
        row = a.crop((32,120,450,235)).convert('L')
        digits = row.point(lambda v: 255 if v > 225 else 0).getbbox()
        assert digits, key
        unit = row.crop((digits[2]+3,0,row.width,row.height)).point(lambda v: 255 if v > 100 else 0).getbbox()
        assert unit and abs(unit[3]-digits[3]) <= 5, key
    b = Image.open(output / f'lineup-{i}.bmp').convert('RGB')
    assert a.crop((25, 70, 455, 440)).tobytes() == b.crop((25, 70, 455, 440)).tobytes(), key
subprocess.run([str(sim), '--page', 'settings', '--screenshot', str(output / 'settings.bmp')],
               env=env, check=True, stdout=subprocess.DEVNULL)
assert Image.open(output / 'settings.bmp').convert('RGB').crop((25, 70, 455, 440)).tobytes() == Image.open(output / f'lineup-{len(lineup)}.bmp').convert('RGB').crop((25, 70, 455, 440)).tobytes()
# Countdown text can advance while cycling, so compare the quota/title region.
assert Image.open(output / 'lineup-0.bmp').convert('RGB').crop((100, 140, 380, 280)).tobytes() == Image.open(output / 'lineup-wrap.bmp').convert('RGB').crop((100, 140, 380, 280)).tobytes()
sheet = Image.new('RGB', (480*5, 510*2), '#111318')
draw = ImageDraw.Draw(sheet)
for i, key in enumerate(keys[:10]):
    x, y = (i % 5)*480, (i // 5)*510
    sheet.paste(Image.open(output / f'{key}.png'), (x,y))
    draw.text((x+20,y+485), f'{key} - simulator fixture', fill='white')
sheet.save(output / 'sources-lineup.png')
print(f'{len(keys)} source captures and all {len(lineup)} lineup pages passed; Settings remains last.')
