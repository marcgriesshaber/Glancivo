"""Refresh only the source tiles in the shared settings sprite, using LVGL."""
from pathlib import Path
from PIL import Image
import os, runpy, subprocess, sys, tempfile

sim = Path(sys.argv[1]).resolve()
sprite = Path(__file__).resolve().parents[1] / 'public/tiles.webp'
canvas = Image.open(sprite).convert('RGBA')
for col,name in enumerate(('agents','grafana','trello','azure','aws'),13):
    mark = Image.open(Path(__file__).parent/'marks'/f'{name}.png')
    assert mark.size == (140,140)
    canvas.paste(mark,(140*col,420))
# The web title masks and firmware use the same artwork. Keep cell 27 for Clockodo.
symbols = runpy.run_path(str(Path(__file__).with_name('source-symbols.py')))['symbols']()
for col,name in enumerate(('bot','chat','checklist','tools','bell','chart','calendar','clock','wallet'),18):
    mark = Image.new('RGBA',(140,140),'white')
    # Quantize only the mask, not the widget previews or the provider logos.
    mask = symbols[name].resize(mark.size,Image.Resampling.BILINEAR)
    mark.putalpha(mask.point(lambda n: round(n*2/255)*255/2))
    canvas.paste(mark,(140*col,420))
assert canvas.size == (3920,560)
with tempfile.TemporaryDirectory() as tmp:
    script = Path(tmp)/'events.txt'
    events = []
    tick = 100
    keys = 'EIJLGQUVNOXYZ'
    for row, theme in enumerate(['dark','light'],2):
        events.append(f'{tick} remote theme-{theme}')
        tick += 100
        for col,key in enumerate(keys,3):
            events += [f'{tick} page {135+col-3}', f'{tick+100} shot {tmp}/{row}-{key}.bmp']
            tick += 160
    script.write_text('\n'.join(events+[f'{tick} end done'])+'\n')
    subprocess.run([sim,'--interaction-script',script],check=True,env={**os.environ,'SDL_VIDEODRIVER':'dummy'})
    for row in (2,3):
        for col,key in enumerate(keys,3):
            tile = Image.open(Path(tmp)/f'{row}-{key}.bmp').convert('RGB')
            corner = tile.getpixel((4,4))
            assert isinstance(corner, tuple) and (sum(corner) > 384) == (row == 3)
            # The bottom row is reserved for provider marks and title masks.
            x,y = (col + 3*(row-2),2) if key in 'XYZ' else (col,row)
            canvas.paste(tile.resize((140,140),Image.Resampling.LANCZOS),(140*x,140*y))
# Keep the phone's embedded sprite below the 128 KiB fixture limit.
canvas.save(sprite,quality=50,method=6)
assert sprite.stat().st_size < 131072
