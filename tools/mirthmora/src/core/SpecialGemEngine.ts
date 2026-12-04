import type { Combo, Gem, Position, Special, Tile } from './types';

type SpecialFamily = 'lightning' | 'bomb' | 'butterfly' | 'rainbow';

export function specialFamily(special: Special): SpecialFamily {
  return special === 'lightning-row' || special === 'lightning-column' ? 'lightning' : special;
}

export function comboFor(left: Tile, right: Tile): Combo | undefined {
  if (left.kind !== 'gem' || right.kind !== 'gem') return;
  const first = left.special && specialFamily(left.special);
  const second = right.special && specialFamily(right.special);
  if (!first || !second) {
    if (first === 'rainbow' || second === 'rainbow') return 'rainbow-color';
    return;
  }
  if (first === 'rainbow') return `rainbow-${second}`;
  if (second === 'rainbow') return `rainbow-${first}`;
  if (first === 'butterfly') return `butterfly-${second}`;
  if (second === 'butterfly') return `butterfly-${first}`;
  if (first === second) return first === 'bomb' ? 'bomb-bomb' : 'lightning-lightning';
  return 'lightning-bomb';
}

/** Arrows, Bombs and Butterflies fire when swiped into a plain gem; a Rainbow Orb needs a colour (a combo) instead. */
export function firesOnSwipe(tile: Tile): boolean {
  return tile.kind === 'gem' && Boolean(tile.special) && tile.special !== 'rainbow';
}

export function isLightning(gem: Gem): gem is Gem & { special: 'lightning-row' | 'lightning-column' } {
  return gem.special === 'lightning-row' || gem.special === 'lightning-column';
}

export function rowBlast(positions: readonly Position[], at: Position): Position[] {
  return positions.filter((position) => position.row === at.row);
}

export function columnBlast(positions: readonly Position[], at: Position): Position[] {
  return positions.filter((position) => position.col === at.col);
}

export function areaBlast(positions: readonly Position[], at: Position, radius: number): Position[] {
  return positions.filter((position) =>
    Math.abs(position.row - at.row) <= radius && Math.abs(position.col - at.col) <= radius,
  );
}

export function crossBlast(positions: readonly Position[], at: Position, radius: number): Position[] {
  return positions.filter((position) =>
    Math.abs(position.row - at.row) <= radius || Math.abs(position.col - at.col) <= radius,
  );
}
