import { comparePositions, positionKey, samePosition } from './rules';
import type { Board, GemColor, Position, Special } from './types';

interface Line {
  cells: Position[];
  axis: 'row' | 'column';
}

interface Candidate {
  priority: number;
  cells: Position[];
  placements: Position[];
  special?: Special;
}

interface CreatedSpecial {
  at: Position;
  special: Special;
}

export interface MatchPlan {
  cells: Position[];
  specials: CreatedSpecial[];
}

function colorAt(board: Board, { row, col }: Position): GemColor | undefined {
  const tile = board[row]?.[col];
  if (tile?.kind === 'gem' && tile.special !== 'rainbow') return tile.color;
}

export function hasMatchAt(board: Board, at: Position): boolean {
  const color = colorAt(board, at);
  if (!color) return false;

  for (const [dr, dc] of [[1, 0], [0, 1]] as const) {
    let length = 1;
    for (const sign of [-1, 1]) {
      let offset = 1;
      while (colorAt(board, { row: at.row + sign * dr * offset, col: at.col + sign * dc * offset }) === color) {
        length++;
        offset++;
      }
    }
    if (length >= 3) return true;
  }

  for (const row of [at.row - 1, at.row]) {
    for (const col of [at.col - 1, at.col]) {
      if (squareAt(row, col).every((cell) => colorAt(board, cell) === color)) return true;
    }
  }
  return false;
}

function squareAt(row: number, col: number): Position[] {
  return [{ row, col }, { row, col: col + 1 }, { row: row + 1, col }, { row: row + 1, col: col + 1 }];
}

function scanLines(board: Board, axis: Line['axis']): Line[] {
  const rows = board.length;
  const cols = board[0]?.length ?? 0;
  const across = axis === 'row' ? rows : cols;
  const length = axis === 'row' ? cols : rows;
  const lines: Line[] = [];
  for (let lane = 0; lane < across; lane++) {
    let color: GemColor | undefined;
    let cells: Position[] = [];
    for (let offset = 0; offset <= length; offset++) {
      const at = axis === 'row' ? { row: lane, col: offset } : { row: offset, col: lane };
      const nextColor = offset < length ? colorAt(board, at) : undefined;
      if (nextColor !== color) {
        if (cells.length >= 3) lines.push({ cells, axis });
        cells = [];
        color = nextColor;
      }
      if (nextColor) cells.push(at);
    }
  }
  return lines;
}

function uniqueCells(cells: Position[]): Position[] {
  return [...new Map(cells.map((cell) => [positionKey(cell), cell])).values()].sort(comparePositions);
}

function candidatesFor(board: Board): Candidate[] {
  const rows = scanLines(board, 'row');
  const columns = scanLines(board, 'column');
  const candidates: Candidate[] = [];
  for (const line of [...rows, ...columns]) {
    if (line.cells.length >= 5) {
      candidates.push({ priority: 5, cells: line.cells, placements: line.cells, special: 'rainbow' });
    } else if (line.cells.length === 4) {
      candidates.push({
        priority: 3,
        cells: line.cells,
        placements: line.cells,
        special: line.axis === 'row' ? 'lightning-row' : 'lightning-column',
      });
    } else {
      candidates.push({ priority: 1, cells: line.cells, placements: line.cells });
    }
  }
  for (const row of rows) {
    for (const column of columns) {
      const intersection = row.cells.find((cell) => column.cells.some((other) => samePosition(cell, other)));
      if (intersection) {
        const cells = uniqueCells([...row.cells, ...column.cells]);
        candidates.push({ priority: 4, cells, placements: [intersection], special: 'bomb' });
      }
    }
  }
  for (let row = 0; row < board.length - 1; row++) {
    for (let col = 0; col < (board[row]?.length ?? 0) - 1; col++) {
      const cells = squareAt(row, col);
      const color = colorAt(board, { row, col });
      if (color && cells.every((cell) => colorAt(board, cell) === color)) {
        candidates.push({ priority: 2, cells, placements: cells, special: 'butterfly' });
      }
    }
  }
  return candidates;
}

export function detectMatches(board: Board, destination?: Position): MatchPlan {
  const candidates = candidatesFor(board);
  const remaining = new Set(candidates);
  const cells = uniqueCells(candidates.flatMap((candidate) => candidate.cells));
  const specials: CreatedSpecial[] = [];

  for (const start of candidates) {
    if (!remaining.delete(start)) continue;
    const group = [start];
    const seen = new Set(start.cells.map(positionKey));
    // The frontier expands by shared match cells, not by diagonal or orthogonal contact.
    for (let index = 0; index < group.length; index++) {
      for (const candidate of remaining) {
        if (!candidate.cells.some((cell) => seen.has(positionKey(cell)))) continue;
        remaining.delete(candidate);
        group.push(candidate);
        for (const cell of candidate.cells) seen.add(positionKey(cell));
      }
    }
    const containsDestination = (candidate: Candidate) =>
      Boolean(destination && candidate.cells.some((cell) => samePosition(cell, destination)));
    group.sort((a, b) =>
      b.priority - a.priority
      || Number(containsDestination(b)) - Number(containsDestination(a))
      || comparePositions(a.placements[0]!, b.placements[0]!),
    );
    const winner = group[0]!;
    if (winner.special) {
      specials.push({
        at: destination && containsDestination(winner) ? destination : winner.placements[0]!,
        special: winner.special,
      });
    }
  }
  specials.sort((left, right) => comparePositions(left.at, right.at));
  return { cells, specials };
}
