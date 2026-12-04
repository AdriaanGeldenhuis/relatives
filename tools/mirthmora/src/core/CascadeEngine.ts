import type { BoardModel } from './BoardModel';
import { applyGravity, gravityLanes, refill } from './GravityEngine';
import { detectMatches } from './MatchDetector';
import type { MatchPlan } from './MatchDetector';
import { advanceObjectives } from './Objectives';
import { areaBlast, columnBlast, crossBlast, isLightning, rowBlast } from './SpecialGemEngine';
import { adjacent, BALANCE, comparePositions, OBSTACLE_RULES, positionKey } from './rules';
import type { BoardEvent, Combo, Direction, Gem, GemColor, LocatedTile, Position, Special, TurnProgress } from './types';

export const RESOLUTION_LIMIT = Symbol('resolution-limit');

interface Effect {
  at: Position;
  special?: Special;
  combo?: Combo;
  targets: Position[];
  damageOnly?: boolean;
  progress?: TurnProgress;
}

export interface StartingWave {
  match?: MatchPlan;
  effects?: Effect[];
  consumed?: { at: Position; gem: Gem }[];
  activation?: Special;
  /** Specials swiped into a plain gem: each fires from its cell in the first wave, matched or not. */
  fire?: Position[];
}

export class CascadeEngine {
  constructor(
    private readonly model: BoardModel,
    private readonly events: BoardEvent[],
    private readonly direction: Direction,
  ) {}

  resolve(start: StartingWave): void {
    let wave = start;
    for (let cascade = 1; cascade <= BALANCE.maxCascades; cascade++) {
      this.resolveWave(wave, cascade);
      this.settle();
      this.model.phase('DETECTING_MATCHES', this.events);
      const match = detectMatches(this.model.data.board);
      if (match.cells.length === 0) return;
      wave = { match };
    }
    throw RESOLUTION_LIMIT;
  }

  combo(combo: Combo, gap: { at: Position; gem: Gem }[], at: Position): StartingWave {
    const positions = this.model.positions;
    const lightning = gap.map(({ gem }) => gem).find(isLightning);
    const selected = gap.find(({ gem }) => gem.special !== 'rainbow')?.gem;
    const exclude = new Set(gap.map(({ at }) => positionKey(at)));
    let effects: Effect[];

    switch (combo) {
      case 'lightning-lightning':
        effects = [{ at, combo, targets: crossBlast(positions, at, 0) }];
        break;
      case 'lightning-bomb':
        effects = [{ at, combo, targets: crossBlast(positions, at, 1) }];
        break;
      case 'bomb-bomb':
        effects = [{ at, combo, targets: areaBlast(positions, at, 3) }];
        break;
      case 'butterfly-lightning':
      case 'butterfly-bomb':
      case 'butterfly-butterfly': {
        const count = combo === 'butterfly-butterfly' ? 3 : 1;
        effects = [];
        for (let index = 0; index < count; index++) {
          const target = this.butterflyTarget(exclude) ?? at;
          exclude.add(positionKey(target));
          const targets = combo === 'butterfly-bomb' ? areaBlast(positions, target, 2)
            : combo === 'butterfly-lightning' ? this.lightningTargets(target, lightning?.special)
            : [target];
          effects.push({ at, combo, targets: [target, ...targets.filter((cell) => positionKey(cell) !== positionKey(target))] });
        }
        break;
      }
      case 'rainbow-color':
        effects = [{ at, combo, targets: this.colorTargets(selected!.color) }];
        break;
      case 'rainbow-rainbow':
        effects = [{ at, combo, targets: positions }];
        break;
      case 'rainbow-lightning':
      case 'rainbow-bomb':
      case 'rainbow-butterfly': {
        const targets = this.colorTargets(selected!.color);
        const special = selected!.special!;
        const alternating = special === 'lightning-row' ? 'lightning-column' : 'lightning-row';
        targets.forEach((target, index) => {
          if (exclude.has(positionKey(target))) return;
          const oldGem = this.model.tile(target) as Gem;
          const tile: Gem = {
            ...oldGem,
            special: combo === 'rainbow-lightning' && index % 2 === 1 ? alternating : special,
          };
          this.model.place(target, tile);
          this.events.push({ type: 'create', at: target, tile });
        });
        effects = [{ at, combo, targets }];
        break;
      }
    }

    return { effects, consumed: gap };
  }

  private progressSince(before: readonly number[]): number[] {
    return this.model.data.objectives.map(({ progress }, index) => progress - before[index]!);
  }

  private objectiveValues(): number[] {
    return this.model.data.objectives.map(({ progress }) => progress);
  }

  private resolveWave({ match, effects = [], consumed = [], activation, fire = [] }: StartingWave, cascade: number): void {
    const model = this.model;
    const keys = new Set<string>();
    const clears = new Map<number, LocatedTile>();
    const updated = new Map<string, { at: Position; progress?: TurnProgress }>();
    const pointsBefore = model.data.score;
    const queue = [...effects];

    const activate = (gem: Gem) => {
      const special = gem.special;
      if (special) advanceObjectives(model.data.objectives, { kind: 'activate', special });
    };

    const beforeCombo = this.objectiveValues();
    if (activation) advanceObjectives(model.data.objectives, { kind: 'activate', special: activation });
    for (const { at, gem } of consumed) {
      clears.set(gem.id, { at, tile: gem });
      keys.add(positionKey(at));
      activate(gem);
    }
    if ((consumed.length || activation) && queue[0]) {
      queue[0] = { ...queue[0], progress: { objectives: this.progressSince(beforeCombo) } };
    }

    const mark = (at: Position) => {
      const tile = model.tile(at);
      keys.add(positionKey(at));
      if (tile?.kind !== 'gem' || clears.has(tile.id)) return;
      clears.set(tile.id, { at, tile });
      if (!tile.special) return;
      const before = this.objectiveValues();
      activate(tile);
      queue.push({ ...this.specialEffect(at, tile, keys), progress: { objectives: this.progressSince(before) } });
    };

    if (match?.cells.length || queue.length || fire.length) model.phase('ACTIVATING_SPECIALS', this.events);
    const matchCells = match?.cells ?? [];
    for (const at of matchCells) keys.add(positionKey(at));
    this.damage(matchCells, true, updated);
    for (const at of matchCells) mark(at);
    // A swiped special fires like a matched one, but its cell is not a match: no adjacent obstacle damage.
    // An Arrow's or Bomb's blast covers its own cell; a Butterfly flies off, so its cell takes the hit here.
    const flown = fire.filter((at) => {
      const tile = model.tile(at);
      return tile?.kind === 'gem' && tile.special === 'butterfly' && !keys.has(positionKey(at));
    });
    this.damage(flown, false, updated);
    for (const at of fire) mark(at);

    for (let index = 0; index < queue.length; index++) {
      const effect = queue[index]!;
      const { damageOnly, ...event } = effect;
      this.events.push({ type: 'effect', ...event });
      this.damage(effect.targets, false, updated);
      if (!damageOnly) {
        for (const at of effect.targets) keys.add(positionKey(at));
        for (const at of effect.targets) mark(at);
      }
    }
    for (const { at, progress } of updated.values()) {
      const remaining = model.obstacle(at);
      this.events.push({ type: 'obstacle', at, obstacle: remaining ? { ...remaining } : null, progress });
    }

    const tiles = [...clears.values()].sort((a, b) => comparePositions(a.at, b.at));
    if (tiles.length || updated.size) model.phase('CLEARING', this.events);
    const beforeClear = this.objectiveValues();
    const beforeClearScore = model.data.score;
    for (const { at, tile } of tiles) {
      model.place(at, null);
      if (tile.kind !== 'gem') continue;
      if (tile.special !== 'rainbow') {
        advanceObjectives(model.data.objectives, { kind: 'collect', color: tile.color });
        model.charge();
      }
      model.score(BALANCE.gemPoints * Math.min(cascade, 4));
    }
    if (tiles.length) this.events.push({
      type: 'clear', tiles, score: model.data.score - pointsBefore, cascade,
      progress: { objectives: this.progressSince(beforeClear), points: model.data.score - beforeClearScore, energy: model.data.energy },
    });

    for (const creation of match?.specials ?? []) {
      const at = creation.at;
      const replaced = tiles.find((tile) => positionKey(tile.at) === positionKey(at))?.tile;
      if (replaced?.kind !== 'gem') continue;
      const tile = model.gem(replaced.color, creation.special);
      model.place(at, tile);
      this.events.push({ type: 'create', at, tile });
    }
  }

  private settle(): void {
    const model = this.model;
    const { level, data } = model;
    const lanes = gravityLanes(level.rows, level.cols, this.direction, (at) => model.passable(at));
    const exits = new Set(level.exits?.map(positionKey));
    model.phase('APPLYING_GRAVITY', this.events);
    const { falling, delivered } = applyGravity(data.board, lanes, (at) => exits.has(positionKey(at)));
    if (falling.length) this.events.push({ type: 'fall', tiles: falling, direction: this.direction });
    for (const { at, tile } of delivered) {
      const before = this.objectiveValues();
      advanceObjectives(data.objectives, { kind: 'deliver', objectId: tile.objectId });
      model.score(BALANCE.deliverPoints);
      this.events.push({ type: 'deliver', at, tile, progress: { objectives: this.progressSince(before), points: BALANCE.deliverPoints } });
    }
    model.phase('REFILLING', this.events);
    const configuredSpawns = level.spawns?.[this.direction];
    const spawnKeys = configuredSpawns && new Set(configuredSpawns.map(positionKey));
    const filled = refill(data.board, lanes, (lane) => !spawnKeys || spawnKeys.has(positionKey(lane.at(-1)!)), () => model.gem());
    if (filled.length) this.events.push({ type: 'refill', tiles: filled, direction: this.direction });
  }

  private damage(targets: Position[], match: boolean, updated: Map<string, { at: Position; progress?: TurnProgress }>): void {
    const model = this.model;
    for (const obstacle of [...model.data.obstacles]) {
      const rule = OBSTACLE_RULES[obstacle.kind];
      const direct = rule.directDamage && targets.some((at) => positionKey(at) === positionKey(obstacle));
      const nearby = match && rule.adjacentDamage && targets.some((at) => adjacent(at, obstacle));
      if (!direct && !nearby) continue;
      const { row, col } = obstacle;
      const at = { row, col };
      const changed: { at: Position; progress?: TurnProgress } = { at };
      updated.set(positionKey(at), changed);
      obstacle.hp--;
      if (obstacle.hp > 0) continue;
      const before = this.objectiveValues();
      model.data.obstacles = model.data.obstacles.filter((existing) => existing !== obstacle);
      advanceObjectives(model.data.objectives, { kind: 'destroy', obstacle });
      if (obstacle.rescueId) {
        advanceObjectives(model.data.objectives, { kind: 'rescue', objectId: obstacle.rescueId });
      }
      model.score(BALANCE.obstaclePoints);
      changed.progress = { objectives: this.progressSince(before), points: BALANCE.obstaclePoints };
    }
  }

  private specialEffect(at: Position, gem: Gem, exclude: Set<string>): Effect {
    const special = gem.special!;
    let targets: Position[];
    switch (special) {
      case 'lightning-row':
      case 'lightning-column':
        targets = this.lightningTargets(at, special);
        break;
      case 'butterfly': {
        const target = this.butterflyTarget(exclude);
        if (target) exclude.add(positionKey(target));
        targets = target ? [target] : [];
        break;
      }
      case 'bomb':
        targets = areaBlast(this.model.positions, at, 2);
        break;
      case 'rainbow':
        targets = this.colorTargets(gem.color);
        break;
    }
    return { at, special, targets };
  }

  private lightningTargets(at: Position, special?: Special): Position[] {
    const positions = this.model.positions;
    return special === 'lightning-column' ? columnBlast(positions, at) : rowBlast(positions, at);
  }

  private colorTargets(color: GemColor): Position[] {
    return this.model.positions.filter((at) => {
      const tile = this.model.tile(at);
      return tile?.kind === 'gem' && tile.special !== 'rainbow' && tile.color === color;
    });
  }

  private butterflyTarget(exclude: Set<string>): Position | undefined {
    const { model } = this;
    const goals = model.data.objectives.filter(({ definition, progress }) => progress < definition.target);
    const candidates = model.positions.flatMap((at) => {
      if (exclude.has(positionKey(at))) return [];
      const obstacle = model.obstacle(at);
      const tile = model.tile(at);
      let priority = 0;
      if (obstacle && OBSTACLE_RULES[obstacle.kind].directDamage) {
        priority = 3;
        if (goals.some(({ definition }) => (
          definition.kind === 'destroy' && (!definition.obstacle || definition.obstacle === obstacle.kind)
        ) || (
          definition.kind === 'rescue' && obstacle.rescueId
          && (!definition.objectId || definition.objectId === obstacle.rescueId)
        ))) priority = 6;
      }
      if (tile?.kind === 'gem') {
        priority = Math.max(priority, 1);
        if (goals.some(({ definition }) => definition.kind === 'collect' && definition.color === tile.color)) {
          priority = Math.max(priority, 5);
        }
        if (tile.special && goals.some(({ definition }) => definition.kind === 'activate')) {
          priority = Math.max(priority, 4);
        }
      }
      return priority ? [{ at, priority }] : [];
    });
    candidates.sort((a, b) => b.priority - a.priority || comparePositions(a.at, b.at));
    return candidates[0]?.at;
  }
}
