import type { ObstacleKind, Position } from './types';

interface ObstacleRule {
  hp: number;
  sharesCell: boolean;
  passable: boolean;
  adjacentDamage: boolean;
  directDamage: boolean;
  locksSwap?: boolean;
}

export const OBSTACLE_RULES: Readonly<Record<ObstacleKind, ObstacleRule>> = {
  ice: { hp: 1, sharesCell: true, passable: true, adjacentDamage: false, directDamage: true },
  crate: { hp: 1, sharesCell: false, passable: false, adjacentDamage: true, directDamage: true },
  stone: { hp: 2, sharesCell: false, passable: false, adjacentDamage: false, directDamage: true },
  vines: { hp: 2, sharesCell: true, passable: true, adjacentDamage: true, directDamage: true },
  chain: { hp: 1, sharesCell: true, passable: false, adjacentDamage: true, directDamage: true, locksSwap: true },
  treasure: { hp: 2, sharesCell: false, passable: false, adjacentDamage: true, directDamage: true },
  barrier: { hp: 3, sharesCell: false, passable: false, adjacentDamage: true, directDamage: true },
};

export const BALANCE = {
  energyPerGem: 2,
  energyLimit: 100,
  gemPoints: 50,
  obstaclePoints: 150,
  deliverPoints: 250,
  continueMoves: 5,
  maxCascades: 100,
  maxBoardAttempts: 500,
  /** Phase 3 finale: a win with moves left launches one Arrow per move left, up to this many. */
  finaleLaunches: 12,
} as const;

export const positionKey = ({ row, col }: Position) => `${row}:${col}`;
export const samePosition = (a: Position, b: Position) => a.row === b.row && a.col === b.col;
export const comparePositions = (a: Position, b: Position) => a.row - b.row || a.col - b.col;
export const adjacent = (a: Position, b: Position) => Math.abs(a.row - b.row) + Math.abs(a.col - b.col) === 1;

export function gridPositions(rows: number, cols: number): Position[] {
  return Array.from({ length: rows * cols }, (_, index) => ({
    row: Math.floor(index / cols),
    col: index % cols,
  }));
}
