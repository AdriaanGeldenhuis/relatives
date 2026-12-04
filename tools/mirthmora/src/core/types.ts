export const RULES_VERSION = 1;

export const GEM_COLORS = ['ruby', 'sapphire', 'gold', 'emerald', 'amethyst', 'amber'] as const;
export type GemColor = (typeof GEM_COLORS)[number];

export const DIRECTIONS = ['down', 'up', 'left', 'right'] as const;
export type Direction = (typeof DIRECTIONS)[number];

export const SPECIALS = ['lightning-row', 'lightning-column', 'butterfly', 'bomb', 'rainbow'] as const;
export type Special = (typeof SPECIALS)[number];
export type SpecialTarget = Special | 'lightning';

export const BOOSTERS = ['hammer', 'cross', 'swap', 'shuffle', 'rainbow'] as const;
export type Booster = (typeof BOOSTERS)[number];

export const OBSTACLES = ['ice', 'crate', 'stone', 'vines', 'chain', 'treasure', 'barrier'] as const;
export type ObstacleKind = (typeof OBSTACLES)[number];

export const PHASES = [
  'INITIALISING', 'WAITING_FOR_INPUT', 'SWAPPING', 'DETECTING_MATCHES',
  'ACTIVATING_SPECIALS', 'CLEARING', 'APPLYING_GRAVITY', 'REFILLING',
  'SHUFFLING', 'PAUSED', 'VICTORY', 'DEFEAT',
] as const;
export type Phase = (typeof PHASES)[number];

export interface Position {
  row: number;
  col: number;
}

export interface Gem {
  kind: 'gem';
  id: number;
  color: GemColor;
  special?: Special;
}

export interface DeliveryObject {
  kind: 'object';
  id: number;
  objectId: string;
}

export type Tile = Gem | DeliveryObject;
export type Board = (Tile | null)[][];
export type StartingCell = GemColor | { color: GemColor; special: Special } | { objectId: string } | null;

export interface ObstaclePlacement extends Position {
  kind: ObstacleKind;
  hp?: number;
  rescueId?: string;
}

export interface Obstacle extends Position {
  kind: ObstacleKind;
  hp: number;
  rescueId?: string;
}

export type ObjectiveDefinition =
  | { kind: 'collect'; color: GemColor; target: number }
  | { kind: 'destroy'; obstacle?: ObstacleKind; target: number }
  | { kind: 'score'; target: number }
  | { kind: 'rescue'; objectId?: string; target: number }
  | { kind: 'deliver'; objectId?: string; target: number }
  | { kind: 'activate'; special?: SpecialTarget; target: number };

export interface ObjectiveProgress {
  definition: ObjectiveDefinition;
  progress: number;
}

export interface LevelDefinition {
  id: string;
  worldId: string;
  name: string;
  rows: number;
  cols: number;
  seed: number;
  moves: number;
  colors: GemColor[];
  objectives: ObjectiveDefinition[];
  starThresholds: [number, number, number];
  mask?: boolean[][];
  startingBoard?: StartingCell[][];
  obstacles?: ObstaclePlacement[];
  spawns?: Partial<Record<Direction, Position[]>>;
  exits?: Position[];
  boosters?: Booster[];
  rainbowBooster?: 'place' | 'activate';
  realmShift?: Direction[];
  normalGravity?: Direction;
  initialEnergy?: number;
  difficulty?: 'tutorial' | 'easy' | 'medium' | 'hard' | 'expert';
  tutorial?: { title: string; text: string; highlight?: Position[] };
}

export interface BoardSnapshot {
  schemaVersion: 1;
  levelId: string;
  seed: number;
  phase: Phase;
  board: Board;
  obstacles: Obstacle[];
  objectives: ObjectiveProgress[];
  movesRemaining: number;
  score: number;
  energy: number;
  queuedShift: Direction | null;
  rngState: number;
  nextTileId: number;
  turn: number;
  continuations: number;
}

export type GameAction =
  | { type: 'swap'; from: Position; to: Position }
  | { type: 'queue-shift'; direction: Direction | null }
  | { type: 'booster'; booster: Booster; at?: Position; to?: Position; color?: GemColor }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'continue' };

export interface LocatedTile {
  at: Position;
  tile: Tile;
}

export interface FallingTile {
  from: Position;
  to: Position;
  tile: Tile;
}

export interface Swap {
  from: Position;
  to: Position;
}

export type Combo =
  | 'lightning-lightning' | 'lightning-bomb' | 'bomb-bomb'
  | 'butterfly-lightning' | 'butterfly-bomb' | 'butterfly-butterfly'
  | 'rainbow-lightning' | 'rainbow-bomb' | 'rainbow-butterfly' | 'rainbow-rainbow'
  | 'rainbow-color';

export interface TurnProgress {
  objectives: number[];
  points?: number;
  energy?: number;
}

export type BoardEvent =
  | ({ type: 'swap'; valid: boolean } & Swap)
  | { type: 'create'; at: Position; tile: Gem }
  | { type: 'clear'; tiles: LocatedTile[]; score: number; cascade: number; progress: TurnProgress }
  | { type: 'fall'; tiles: FallingTile[]; direction: Direction }
  | { type: 'refill'; tiles: LocatedTile[]; direction: Direction }
  | { type: 'effect'; at: Position; special?: Special; combo?: Combo; targets: Position[]; progress?: TurnProgress }
  | { type: 'obstacle'; at: Position; obstacle: Obstacle | null; progress?: TurnProgress }
  | { type: 'deliver'; at: Position; tile: DeliveryObject; progress: TurnProgress }
  /**
   * Victory with moves left (Phase 3 finale): each listed plain gem turns into an Arrow (same tile id), then they
   * all fire in the next wave, emitted as the usual ACTIVATING_SPECIALS/effect/clear/fall/refill events, before
   * phase VICTORY. `movesLeft` is the moves the player had left; the snapshot keeps movesRemaining at that value.
   */
  | { type: 'finale'; launches: { at: Position; tile: Gem }[]; movesLeft: number }
  | { type: 'shuffle'; board: Board }
  | { type: 'shift'; direction: Direction }
  | { type: 'phase'; phase: Phase };

export type Rejection =
  | 'input-locked' | 'wrong-phase' | 'invalid-swap' | 'no-match' | 'shift-unavailable'
  | 'booster-unavailable' | 'invalid-target' | 'resolution-limit' | 'unshufflable';

export interface ActionResult {
  accepted: boolean;
  reason?: Rejection;
  events: BoardEvent[];
  snapshot: BoardSnapshot;
}
