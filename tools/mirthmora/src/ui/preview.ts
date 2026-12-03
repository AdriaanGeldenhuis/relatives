import type { BoardSnapshot, LevelDefinition } from '../core/types';

const spritePositions = {
  ruby: '0% 0%', sapphire: '50% 0%', gold: '100% 0%',
  emerald: '0% 100%', amethyst: '50% 100%', amber: '100% 100%',
} as const;

/** The menu board is static so Lumi is the only active renderer on this screen. */
export function showBoardPreview(host: HTMLElement, snapshot: BoardSnapshot, level: LevelDefinition): void {
  const grid = document.createElement('div');
  grid.className = 'preview-grid';
  grid.style.gridTemplate = `repeat(${level.rows}, minmax(0, 1fr)) / repeat(${level.cols}, minmax(0, 1fr))`;
  grid.setAttribute('aria-hidden', 'true');
  for (const [row, line] of snapshot.board.entries()) {
    for (const [col, tile] of line.entries()) {
      const cell = document.createElement('span');
      cell.className = 'preview-tile';
      if (level.mask?.[row]?.[col] === false) cell.classList.add('preview-tile--hole');
      if (tile?.kind === 'gem') {
        const sprite = document.createElement('i');
        sprite.className = 'preview-gem';
        sprite.style.backgroundPosition = spritePositions[tile.color];
        cell.append(sprite);
        if (tile.special) cell.classList.add('preview-tile--special');
      } else if (tile?.kind === 'object') {
        const object = document.createElement('i');
        object.className = 'preview-object';
        cell.append(object);
      }
      grid.append(cell);
    }
  }
  host.append(grid);
}
