import { BoardModel } from './BoardModel';
import { CascadeEngine, RESOLUTION_LIMIT } from './CascadeEngine';
import { detectMatches, hasMatchAt } from './MatchDetector';
import { crossBlast, comboFor, firesOnSwipe } from './SpecialGemEngine';
import { adjacent, BALANCE, comparePositions, OBSTACLE_RULES } from './rules';
import type {
  ActionResult, BoardEvent, BoardSnapshot, Combo, GameAction, Gem, LevelDefinition,
  Position, Rejection, StartingCell, Swap,
} from './types';

const IMPOSSIBLE_SHUFFLE = Symbol('unshufflable');
const STABLE_PHASES = ['WAITING_FOR_INPUT', 'PAUSED', 'VICTORY', 'DEFEAT'] as const;

export interface EngineOptions {
  /**
   * Play the Phase 3 finale when a win leaves moves (default true). Only a preview that asks whether a move wins,
   * such as the hint, turns it off: the finale never changes whether a level is won, it only adds score after the win.
   */
  finale?: boolean;
}

/** Deterministic, synchronous rules. Animation and persistence consume the returned events and snapshot. */
export class BoardEngine {
  private readonly model: BoardModel;
  private inputLocked = false;

  constructor(level: LevelDefinition, snapshot?: BoardSnapshot, private readonly options: EngineOptions = {}) {
    if (!Number.isInteger(level.rows) || !Number.isInteger(level.cols)
      || level.rows < 2 || level.rows > 20 || level.cols < 2 || level.cols > 20
      || !Number.isInteger(level.moves) || level.moves < 1
      || !level.objectives.length || !level.colors.length || !Number.isInteger(level.seed)
      || level.initialEnergy !== undefined && (level.initialEnergy < 0 || level.initialEnergy > BALANCE.energyLimit)) {
      throw new Error(`Invalid board settings for level ${level.id}.`);
    }
    if (snapshot && (snapshot.schemaVersion !== 1 || snapshot.levelId !== level.id || snapshot.seed !== level.seed
      || !STABLE_PHASES.some((phase) => phase === snapshot.phase)
      || snapshot.board.length !== level.rows || snapshot.board.some((row) => row.length !== level.cols))) {
      throw new Error(`Incompatible saved board for level ${level.id}.`);
    }
    this.model = new BoardModel(level, snapshot);
    if (!snapshot) this.generate();
  }

  getSnapshot(): BoardSnapshot {
    return this.model.snapshot();
  }

  setInputLocked(locked: boolean): void {
    this.inputLocked = locked;
  }

  legalSwaps(): Swap[] {
    return this.findSwaps(false);
  }

  dispatch(action: GameAction): ActionResult {
    const model = this.model;
    const events: BoardEvent[] = [];
    const result = (reason?: Rejection): ActionResult => {
      const snapshot = model.snapshot();
      const recorded = structuredClone(events);
      return reason ? { accepted: false, reason, events: recorded, snapshot } : { accepted: true, events: recorded, snapshot };
    };
    if (this.inputLocked) return result('input-locked');
    const checkpoint = model.snapshot();
    try {
      switch (action.type) {
        case 'pause':
          if (checkpoint.phase !== 'WAITING_FOR_INPUT') return result('wrong-phase');
          model.phase('PAUSED', events);
          return result();
        case 'resume':
          if (checkpoint.phase !== 'PAUSED') return result('wrong-phase');
          model.phase('WAITING_FOR_INPUT', events);
          return result();
        case 'continue':
          if (checkpoint.phase !== 'DEFEAT') return result('wrong-phase');
          model.data.movesRemaining += BALANCE.continueMoves;
          model.data.continuations++;
          this.finish(events);
          return result();
      }
      if (checkpoint.phase !== 'WAITING_FOR_INPUT') return result('wrong-phase');
      if (action.type === 'queue-shift') {
        if (action.direction !== null
          && (checkpoint.energy < BALANCE.energyLimit || !model.level.realmShift?.includes(action.direction))) {
          return result('shift-unavailable');
        }
        model.data.queuedShift = action.direction;
        return result();
      }
      const rejection = action.type === 'swap'
        ? this.swap(action, events, false)
        : this.activateBooster(action, events);
      if (rejection && action.type === 'booster') {
        model.restore(checkpoint);
        events.length = 0;
      }
      return result(rejection);
    } catch (error) {
      model.restore(checkpoint);
      events.length = 0;
      if (error === RESOLUTION_LIMIT) return result('resolution-limit');
      if (error === IMPOSSIBLE_SHUFFLE) return result('unshufflable');
      throw error;
    }
  }

  private swap({ from, to }: Swap, events: BoardEvent[], free: boolean): Rejection | undefined {
    const model = this.model;
    const left = this.swappableGem(from);
    const right = this.swappableGem(to);
    if (!left || !right || !adjacent(from, to)) return 'invalid-swap';
    const combo = comboFor(left, right);
    // A move that swipes an Arrow, Bomb or Butterfly into a plain gem fires it from the cell it moves into.
    // A free (booster) swap only repositions, so it fires a special only through a match, as before.
    const fire = free || combo ? [] : [
      ...firesOnSwipe(left) ? [{ ...to }] : [],
      ...firesOnSwipe(right) ? [{ ...from }] : [],
    ];

    model.phase('SWAPPING', events);
    model.swap(from, to);
    const matched = hasMatchAt(model.data.board, to) || hasMatchAt(model.data.board, from);
    const accepted = Boolean(free || combo || matched || fire.length);
    events.push({ type: 'swap', from: { ...from }, to: { ...to }, valid: accepted });
    model.phase('DETECTING_MATCHES', events);
    if (!accepted) {
      model.swap(from, to);
      model.phase('WAITING_FOR_INPUT', events);
      return 'no-match';
    }

    const queued = free ? null : model.data.queuedShift;
    const direction = queued ?? model.level.normalGravity ?? 'down';
    if (!free) {
      model.data.movesRemaining--;
      model.data.turn++;
      if (queued) {
        model.data.energy = 0;
        model.data.queuedShift = null;
        events.push({ type: 'shift', direction: queued });
      }
    }

    const resolver = new CascadeEngine(model, events, direction);
    if (combo) {
      resolver.resolve(resolver.combo(combo, [{ at: from, gem: right }, { at: to, gem: left }], to));
    } else if (matched || fire.length) {
      resolver.resolve({ match: matched ? detectMatches(model.data.board, to) : undefined, fire });
    }
    this.finish(events);
  }

  private activateBooster(
    { booster, at, to, color }: Extract<GameAction, { type: 'booster' }>,
    events: BoardEvent[],
  ): Rejection | undefined {
    const model = this.model;
    if (model.level.boosters && !model.level.boosters.includes(booster)) return 'booster-unavailable';
    if (booster === 'shuffle') {
      if (!this.shuffle(events, false)) return 'invalid-target';
      this.finish(events);
      return;
    }
    if (!at || !model.playable(at)) return 'invalid-target';
    if (booster === 'swap') return to ? this.swap({ from: at, to }, events, true) : 'invalid-target';

    const tile = model.tile(at);
    const obstacle = model.obstacle(at);
    const resolver = new CascadeEngine(model, events, model.level.normalGravity ?? 'down');
    if (booster === 'hammer') {
      if (!obstacle && tile?.kind !== 'gem') return 'invalid-target';
      const effect = { at, targets: [at], damageOnly: Boolean(obstacle) };
      resolver.resolve({ effects: [effect] });
    } else if (booster === 'cross') {
      const targets = crossBlast(model.positions, at, 0);
      if (!targets.some((cell) => model.tile(cell)?.kind === 'gem' || model.obstacle(cell))) return 'invalid-target';
      resolver.resolve({ effects: [{ at, targets }] });
    } else {
      if (tile?.kind !== 'gem' || tile.special === 'rainbow') return 'invalid-target';
      if (model.level.rainbowBooster === 'place') {
        if (tile.special) return 'invalid-target';
        const placed = { ...tile, special: 'rainbow' } as const;
        model.place(at, placed);
        events.push({ type: 'create', at, tile: placed });
      } else {
        const selected = color ?? tile.color;
        const targets = model.positions.filter((cell) => {
          const gem = model.tile(cell);
          return gem?.kind === 'gem' && gem.special !== 'rainbow' && gem.color === selected;
        });
        if (targets.length === 0) return 'invalid-target';
        resolver.resolve({ effects: [{ at, special: 'rainbow', targets }], activation: 'rainbow' });
      }
    }
    this.finish(events);
  }

  private finish(events: BoardEvent[]): void {
    const model = this.model;
    if (model.data.objectives.every(({ definition, progress }) => progress >= definition.target)) {
      if (this.options.finale !== false) this.finale(events);
      model.phase('VICTORY', events);
    } else if (model.data.movesRemaining === 0) {
      model.phase('DEFEAT', events);
    } else {
      if (this.findSwaps(true).length === 0 && !this.shuffle(events)) throw IMPOSSIBLE_SHUFFLE;
      model.phase('WAITING_FOR_INPUT', events);
    }
  }

  /**
   * Phase 3 finale, after every objective is complete: each move left (up to 12) turns a seeded random plain gem
   * that no obstacle covers into a row or column Arrow with the same tile id, and they all fire as one wave with
   * normal gravity and cascades. It spends no move and only adds score; objectives are capped at their targets.
   * A board with no plain gem skips it, and a finale that cannot settle is dropped: the win stands either way.
   */
  private finale(events: BoardEvent[]): void {
    const model = this.model;
    const movesLeft = model.data.movesRemaining;
    const pool = model.positions.filter((at) => {
      const tile = model.tile(at);
      return tile?.kind === 'gem' && !tile.special && !model.obstacle(at);
    });
    const count = Math.min(movesLeft, BALANCE.finaleLaunches, pool.length);
    if (count <= 0) return;
    const checkpoint = model.snapshot();
    const settled = events.length;
    // A partial Fisher-Yates shuffle picks the cells; then each launch, in board order, picks its direction.
    for (let index = 0; index < count; index++) {
      const pick = index + model.rng.integer(pool.length - index);
      [pool[index], pool[pick]] = [pool[pick]!, pool[index]!];
    }
    const launches = pool.slice(0, count).sort(comparePositions).map((cell) => {
      const at = { ...cell };
      const tile: Gem = { ...model.tile(at) as Gem, special: model.rng.integer(2) ? 'lightning-column' : 'lightning-row' };
      model.place(at, tile);
      return { at, tile };
    });
    events.push({ type: 'finale', launches, movesLeft });
    try {
      new CascadeEngine(model, events, model.level.normalGravity ?? 'down').resolve({ fire: launches.map(({ at }) => at) });
    } catch (error) {
      if (error !== RESOLUTION_LIMIT) throw error;
      model.restore(checkpoint);
      events.length = settled;
    }
  }

  private generate(): void {
    const model = this.model;
    const { level, data } = model;
    const writable: Position[] = [];
    for (const at of model.positions) {
      const obstacle = model.obstacle(at);
      const authored = level.startingBoard?.[at.row]?.[at.col] ?? null;
      if (obstacle && !OBSTACLE_RULES[obstacle.kind].sharesCell) {
        if (authored) throw new Error(`Starting tile overlaps a solid obstacle in ${level.id}.`);
        continue;
      }
      if (authored) {
        model.place(at, this.startingTile(authored));
      } else {
        writable.push(at);
      }
    }
    if (detectMatches(data.board).cells.length) throw new Error(`Authored starting match in ${level.id}.`);
    const firstGeneratedId = data.nextTileId;
    for (let attempt = 0; attempt < BALANCE.maxBoardAttempts; attempt++) {
      data.nextTileId = firstGeneratedId;
      for (const at of writable) model.place(at, null);
      // A starting board (and a shuffle) still needs a real match or combo, so seeded boards stay exactly as before.
      if (this.fillWithoutMatches(writable) && this.findSwaps(true, false).length > 0) {
        data.phase = 'WAITING_FOR_INPUT';
        return;
      }
    }
    throw new Error(`Unable to generate a legal starting board for ${level.id}.`);
  }

  private startingTile(authored: NonNullable<StartingCell>) {
    const model = this.model;
    if (typeof authored === 'string') return model.gem(authored);
    if ('special' in authored) return model.gem(authored.color, authored.special);
    return { kind: 'object', id: model.data.nextTileId++, objectId: authored.objectId } as const;
  }

  private fillWithoutMatches(positions: readonly Position[], existing?: readonly Gem[]): boolean {
    const model = this.model;
    for (const [index, at] of positions.entries()) {
      const fixed = existing?.[index];
      const candidates = model.rng.shuffled(model.level.colors);
      let gem: Gem | undefined;
      for (const color of candidates) {
        gem = fixed ? { ...fixed, color } : model.gem(color);
        model.place(at, gem);
        if (!hasMatchAt(model.data.board, at)) break;
        gem = undefined;
      }
      if (!gem) return false;
    }
    return true;
  }

  private shuffle(events: BoardEvent[], allowReweave = true): boolean {
    const model = this.model;
    const positions: Position[] = [];
    const gems: Gem[] = [];
    for (const at of model.positions) {
      const tile = this.swappableGem(at);
      if (!tile || tile.special) continue;
      positions.push(at);
      gems.push(tile);
    }
    if (positions.length < 2) return false;
    model.phase('SHUFFLING', events);

    const valid = () => detectMatches(model.data.board).cells.length === 0 && this.findSwaps(true, false).length > 0;
    const complete = () => {
      events.push({ type: 'shuffle', board: structuredClone(model.data.board) });
      return true;
    };
    for (let attempt = 0; attempt < BALANCE.maxBoardAttempts / 2; attempt++) {
      const shuffled = model.rng.shuffled(gems);
      if (!allowReweave && shuffled.every((tile, index) => tile.color === gems[index]!.color)) continue;
      positions.forEach((at, index) => model.place(at, shuffled[index]!));
      if (valid()) return complete();
    }
    if (!allowReweave) return false;
    // A depleted color distribution can be intrinsically dead. Reweave normal colors while keeping tile IDs.
    for (let attempt = 0; attempt < BALANCE.maxBoardAttempts / 2; attempt++) {
      positions.forEach((at) => model.place(at, null));
      if (this.fillWithoutMatches(positions, gems) && valid()) return complete();
    }
    return false;
  }

  private swappableGem(at: Position): Gem | undefined {
    const model = this.model;
    if (!model.playable(at)) return;
    const obstacle = model.obstacle(at);
    if (obstacle && OBSTACLE_RULES[obstacle.kind].locksSwap) return;
    const tile = model.tile(at);
    return tile?.kind === 'gem' ? tile : undefined;
  }

  /** Legal moves in board order. `fires` counts swiping an Arrow, Bomb or Butterfly with no match as a move. */
  private findSwaps(firstOnly: boolean, fires = true): Swap[] {
    const model = this.model;
    const swaps: Swap[] = [];
    for (const from of model.positions) {
      const first = this.swappableGem(from);
      if (!first) continue;
      for (const to of [{ row: from.row, col: from.col + 1 }, { row: from.row + 1, col: from.col }]) {
        const second = this.swappableGem(to);
        if (!second) continue;
        const combo: Combo | undefined = comboFor(first, second);
        const fired = fires && (firesOnSwipe(first) || firesOnSwipe(second));
        if (!combo && first.color === second.color && !first.special && !second.special) continue;
        let accepted = Boolean(combo || fired);
        if (!accepted) {
          model.swap(from, to);
          accepted = hasMatchAt(model.data.board, from) || hasMatchAt(model.data.board, to);
          model.swap(from, to);
        }
        if (!accepted) continue;
        swaps.push({ from: { ...from }, to });
        if (firstOnly) return swaps;
      }
    }
    return swaps;
  }
}
