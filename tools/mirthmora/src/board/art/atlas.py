"""Assemble Blender's six gem bakes into the runtime Phaser atlas."""
import json
from pathlib import Path
import sys

from PIL import Image, ImageDraw, ImageFilter


def main(source, target):
    names = ('ruby', 'sapphire', 'gold', 'emerald', 'amethyst', 'amber')
    frame_size = 192
    columns = 3
    atlas = Image.new('RGBA', (columns * frame_size, 2 * frame_size))
    mask = Image.new('L', (frame_size, frame_size))
    ImageDraw.Draw(mask).ellipse((20, 112, 172, 159), fill=205)
    shadow = Image.new('RGBA', mask.size, (5, 2, 16, 0))
    shadow.putalpha(mask.filter(ImageFilter.GaussianBlur(12)))
    frames = {}
    for index, name in enumerate(names):
        x = index % columns * frame_size
        y = index // columns * frame_size
        with Image.open(source / f'{name}.png') as gem:
            atlas.paste(Image.alpha_composite(shadow, gem.convert('RGBA')), (x, y))
        frames[name] = {
            'frame': {'x': x, 'y': y, 'w': frame_size, 'h': frame_size},
            'trimmed': False,
            'rotated': False,
        }
    target.mkdir(parents=True, exist_ok=True)
    atlas.save(target / 'forest-gems.webp', lossless=True, method=6)
    (target / 'forest-gems.json').write_text(json.dumps({
        'frames': frames,
        'meta': {'image': 'forest-gems.webp', 'size': {'w': atlas.width, 'h': atlas.height}},
    }, indent=2) + '\n')


if __name__ == '__main__':
    main(Path(sys.argv[1]), Path(sys.argv[2]))
