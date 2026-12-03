import type { Board, DeliveryObject, Direction, FallingTile, LocatedTile, Position, Tile } from './types';

export function gravityLanes(
  rows: number,
  cols: number,
  direction: Direction,
  passable: (at: Position) => boolean,
): Position[][] {
  const vertical = direction === 'down' || direction === 'up';
  const reverse = direction === 'down' || direction === 'right';
  const span = vertical ? rows : cols;
  const count = vertical ? cols : rows;
  const lanes: Position[][] = [];
  for (let index = 0; index < count; index++) {
    let lane: Position[] = [];
    for (let offset = 0; offset < span; offset++) {
      const coordinate = reverse ? span - offset - 1 : offset;
      const at = vertical ? { row: coordinate, col: index } : { row: index, col: coordinate };
      if (passable(at)) {
        lane.push(at);
      } else if (lane.length) {
        lanes.push(lane);
        lane = [];
      }
    }
    if (lane.length) lanes.push(lane);
  }
  return lanes;
}

export function applyGravity(
  board: Board,
  lanes: readonly Position[][],
  isExit: (at: Position) => boolean,
): { falling: FallingTile[]; delivered: { at: Position; tile: DeliveryObject }[] } {
  const falling: FallingTile[] = [];
  const delivered: { at: Position; tile: DeliveryObject }[] = [];
  for (const lane of lanes) {
    let writeIndex = 0;
    for (let index = 0; index < lane.length; index++) {
      const from = lane[index]!;
      const tile = board[from.row]![from.col];
      if (!tile) continue;
      if (tile.kind === 'object') {
        let exit: Position | undefined;
        for (let offset = index; offset >= writeIndex; offset--) {
          if (!isExit(lane[offset]!)) continue;
          exit = lane[offset];
          break;
        }
        if (exit) {
          board[from.row]![from.col] = null;
          if (exit !== from) falling.push({ from, to: exit, tile });
          delivered.push({ at: exit, tile });
          continue;
        }
      }
      const to = lane[writeIndex++]!;
      if (to === from) continue;
      board[from.row]![from.col] = null;
      board[to.row]![to.col] = tile;
      falling.push({ from, to, tile });
    }
  }
  return { falling, delivered };
}

export function refill(
  board: Board,
  lanes: readonly Position[][],
  spawnEnabled: (lane: Position[]) => boolean,
  newTile: () => Tile,
): LocatedTile[] {
  const filled: LocatedTile[] = [];
  for (const lane of lanes) {
    if (!spawnEnabled(lane)) continue;
    for (const at of lane) {
      if (board[at.row]![at.col]) continue;
      const tile = newTile();
      board[at.row]![at.col] = tile;
      filled.push({ at, tile });
    }
  }
  return filled;
}
