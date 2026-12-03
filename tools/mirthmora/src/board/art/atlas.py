"""Assemble Blender's six gem bakes into the runtime Phaser atlas."""
import json
from pathlib import Path
import sys

from PIL import Image


def main(source, target):
    names = ('ruby', 'sapphire', 'gold', 'emerald', 'amethyst', 'amber')
    frame_size = 192
    columns = 3
    atlas = Image.new('RGBA', (columns * frame_size, 2 * frame_size))
    frames = {}
    for index, name in enumerate(names):
        x = index % columns * frame_size
        y = index // columns * frame_size
        with Image.open(source / f'{name}.png') as gem:
            atlas.paste(gem, (x, y))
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
