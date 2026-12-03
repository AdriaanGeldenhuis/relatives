import { RandomGenerator } from './RandomGenerator';
import { BALANCE, OBSTACLE_RULES, gridPositions, samePosition } from './rules';
import { advanceObjectives } from './Objectives';
import type {
  BoardEvent, BoardSnapshot, Gem, GemColor, LevelDefinition, Obstacle, Phase, Position, Special, Tile,
} from './types';

export class BoardModel {
  public data: BoardSnapshot;
  public rng: RandomGenerator;
  public readonly positions: Position[];

  constructor(public readonly level: LevelDefinition, snapshot?: BoardSnapshot) {
    this.positions = gridPositions(level.rows, level.cols).filter((at) => this.playable(at));
    this.data = snapshot ? structuredClone(snapshot) : {
      schemaVersion: 1,
      levelId: level.id,
      seed: level.seed,
      phase: 'INITIALISING',
      board: Array.from({ length: level.rows }, () => Array<Tile | null>(level.cols).fill(null)),
      obstacles: (level.obstacles ?? []).map((obstacle) => ({
        ...obstacle,
        hp: obstacle.hp ?? OBSTACLE_RULES[obstacle.kind].hp,
      })),
      objectives: level.objectives.map((definition) => ({ definition: { ...definition }, progress: 0 })),
      movesRemaining: level.moves,
      score: 0,
      energy: level.initialEnergy ?? 0,
      queuedShift: null,
      rngState: level.seed >>> 0,
      nextTileId: 1,
      turn: 0,
      continuations: 0,
    };
    this.rng = new RandomGenerator(this.data.rngState);
  }

  snapshot(): BoardSnapshot {
    this.data.rngState = this.rng.state;
    return structuredClone(this.data);
  }

  restore(snapshot: BoardSnapshot) {
    this.data = snapshot;
    this.rng.state = snapshot.rngState;
  }

  playable({ row, col }: Position): boolean {
    const { rows, cols, mask } = this.level;
    return Number.isInteger(row) && Number.isInteger(col)
      && row >= 0 && col >= 0 && row < rows && col < cols
      && (mask?.[row]?.[col] ?? !mask);
  }

  tile(at: Position): Tile | null {
    return this.data.board[at.row]?.[at.col] ?? null;
  }

  place(at: Position, tile: Tile | null): void {
    this.data.board[at.row]![at.col] = tile;
  }

  swap(from: Position, to: Position): void {
    const tile = this.tile(from);
    this.place(from, this.tile(to));
    this.place(to, tile);
  }

  obstacle(at: Position): Obstacle | undefined {
    return this.data.obstacles.find((obstacle) => samePosition(at, obstacle));
  }

  passable(at: Position): boolean {
    if (!this.playable(at)) return false;
    const obstacle = this.obstacle(at);
    return !obstacle || OBSTACLE_RULES[obstacle.kind].passable;
  }

  gem(color?: GemColor, special?: Special): Gem {
    const colors = this.level.colors;
    const gem: Gem = {
      kind: 'gem',
      id: this.data.nextTileId++,
      color: color ?? colors[this.rng.integer(colors.length)]!,
    };
    if (special) gem.special = special;
    return gem;
  }

  phase(phase: Phase, events: BoardEvent[]): void {
    this.data.phase = phase;
    events.push({ type: 'phase', phase });
  }

  score(points: number): void {
    this.data.score += points;
    advanceObjectives(this.data.objectives, { kind: 'score', points });
  }

  charge(): void {
    this.data.energy = Math.min(BALANCE.energyLimit, this.data.energy + BALANCE.energyPerGem);
  }
}
