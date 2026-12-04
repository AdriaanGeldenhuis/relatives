import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BoardEngine } from './BoardEngine';
import { applyGravity, gravityLanes, refill } from './GravityEngine';
import { detectMatches } from './MatchDetector';
import { adjacent, positionKey } from './rules';
import { GEM_COLORS } from './types';
import type {
  ActionResult, Board, BoardEvent, BoardSnapshot, Combo, Direction, GameAction, Gem, GemColor, LevelDefinition,
  ObstaclePlacement, Position, Special, StartingCell,
} from './types';

const level = (overrides: Partial<LevelDefinition> = {}): LevelDefinition => ({
  id: 'test',
  worldId: 'test',
  name: 'Test',
  rows: 8,
  cols: 8,
  seed: 128,
  colors: [...GEM_COLORS],
  moves: 20,
  objectives: [{ kind: 'score', target: 100_000 }],
  starThresholds: [200, 600, 1000],
  ...overrides,
});

function gem(color: GemColor, id = 1): Gem {
  return { kind: 'gem', color, id };
}

function board(colors: (GemColor | null)[][]): Board {
  let id = 1;
  return colors.map((row) => row.map((color) => color ? gem(color, id++) : null));
}

const makeSeededBoard = () => Array.from({ length: 8 }, (_, row) =>
  Array.from({ length: 8 }, (_, col): StartingCell => GEM_COLORS[(row + 2 * col) % GEM_COLORS.length]!),
);

function tagged<T extends BoardEvent['type']>(events: BoardEvent[], type: T): Extract<BoardEvent, { type: T }>[] {
  return events.filter((event): event is Extract<BoardEvent, { type: T }> => event.type === type);
}

describe('match detection', () => {
  it('detects runs and creates row and column Lightning Crystals', () => {
    const row = detectMatches(board([['ruby', 'ruby', 'ruby', 'ruby']]), { row: 0, col: 2 });
    expect(row.specials).toEqual([{ at: { row: 0, col: 2 }, special: 'lightning-row' }]);
    const column = detectMatches(board([['ruby'], ['ruby'], ['ruby'], ['ruby']]));
    expect(column.specials).toEqual([{ at: { row: 0, col: 0 }, special: 'lightning-column' }]);
  });

  it('detects squares, L shapes, and T shapes with a deterministic destination tie-break', () => {
    const square = detectMatches(board([['ruby', 'ruby'], ['ruby', 'ruby']]));
    expect(square.specials).toEqual([{ at: { row: 0, col: 0 }, special: 'butterfly' }]);
    const L = detectMatches(board([['ruby', null, null], ['ruby', null, null], ['ruby', 'ruby', 'ruby']]));
    expect(L.specials).toEqual([{ at: { row: 2, col: 0 }, special: 'bomb' }]);
    const T = detectMatches(board([['ruby', 'ruby', 'ruby'], [null, 'ruby', null], [null, 'ruby', null]]));
    expect(T.specials).toEqual([{ at: { row: 0, col: 1 }, special: 'bomb' }]);
  });

  it('gives a straight five precedence and never creates two specials from overlapping cells', () => {
    const matches = detectMatches(board([
      ['ruby', 'ruby', 'ruby', 'ruby', 'ruby'],
      [null, null, 'ruby', null, null],
      [null, null, 'ruby', null, null],
    ]), { row: 0, col: 3 });
    expect(matches.specials).toEqual([{ at: { row: 0, col: 3 }, special: 'rainbow' }]);
    expect(matches.cells).toHaveLength(7);
  });

  it('breaks a run at a cell without a playable gem', () => {
    const matches = detectMatches(board([['ruby', 'ruby', null, 'ruby', 'ruby']]));
    expect(matches.cells).toHaveLength(0);
  });
});

describe('board generation and swaps', () => {
  it('starts 32 seeded boards stable with at least one legal move and unique gem IDs', () => {
    for (let seed = 0; seed < 32; seed++) {
      const engine = new BoardEngine(level({ seed }));
      const { board: generated } = engine.getSnapshot();
      expect(detectMatches(generated).cells).toHaveLength(0);
      expect(engine.legalSwaps().length).toBeGreaterThan(0);
      expect(new Set(generated.flat().map((tile) => tile?.id)).size).toBe(64);
    }
  });

  it('preserves holes and fixed starting gems and rejects malformed authored starts', () => {
    const mask = Array.from({ length: 8 }, () => Array<boolean>(8).fill(true));
    mask[0]![0] = false;
    const startingBoard = Array.from({ length: 8 }, () => Array<StartingCell>(8).fill(null));
    startingBoard[0]![1] = 'ruby';
    const engine = new BoardEngine(level({ mask, startingBoard }));
    expect(engine.getSnapshot().board[0]![0]).toBeNull();
    expect(engine.getSnapshot().board[0]![1]).toMatchObject({ color: 'ruby' });
    startingBoard[0]![2] = 'ruby';
    startingBoard[0]![3] = 'ruby';
    expect(() => new BoardEngine(level({ mask, startingBoard }))).toThrow(/Authored starting match/);
  });

  it('reverses invalid swaps without consuming moves and refuses non-adjacent swaps', () => {
    const engine = new BoardEngine(level());
    const initial = engine.getSnapshot();
    const legal = engine.legalSwaps();
    const invalid = initial.board.flatMap((row, rowIndex) => row.slice(1).map((_, col) => ({
      from: { row: rowIndex, col }, to: { row: rowIndex, col: col + 1 },
    }))).find(({ from, to }) => !legal.some((swap) =>
      positionKey(swap.from) === positionKey(from) && positionKey(swap.to) === positionKey(to),
    ))!;
    const rejected = engine.dispatch({ type: 'swap', ...invalid });
    expect(rejected.reason).toBe('no-match');
    expect(rejected.snapshot).toEqual(initial);
    expect(tagged(rejected.events, 'swap')).toEqual([{ type: 'swap', valid: false, ...invalid }]);
    expect(engine.dispatch({ type: 'swap', from: { row: 0, col: 0 }, to: { row: 1, col: 1 } }).reason)
      .toBe('invalid-swap');
  });

  it('debits exactly one move and settles identically after restoring a stable snapshot', () => {
    const current = new BoardEngine(level());
    const first = current.dispatch({ type: 'swap', ...current.legalSwaps()[0]! });
    const restored = new BoardEngine(level(), first.snapshot);
    const next = { type: 'swap', ...restored.legalSwaps()[0]! } as const;
    const continued = restored.dispatch(next);
    expect(first.accepted).toBe(true);
    expect(first.snapshot.movesRemaining).toBe(19);
    expect(continued).toEqual(current.dispatch(next));
    expect(continued.snapshot.turn).toBe(2);
    expect(detectMatches(continued.snapshot.board).cells).toHaveLength(0);
  });

  it('restores the board, objectives, move count, and RNG after a cascade safety limit', () => {
    const valid = level();
    const checkpoint = new BoardEngine(valid).getSnapshot();
    // Deliberately impossible content outside the supported authored schema.
    const pathological = new BoardEngine({ ...valid, colors: ['ruby'] }, checkpoint);
    const result = pathological.dispatch({ type: 'booster', booster: 'cross', at: { row: 3, col: 3 } });
    expect(result.reason).toBe('resolution-limit');
    expect(result.snapshot).toEqual(checkpoint);
    expect(result.events).toEqual([]);
  });

  it('keeps input out during playback, and during pause until resumed', () => {
    const engine = new BoardEngine(level());
    const swap = { type: 'swap', ...engine.legalSwaps()[0]! } as const;
    engine.setInputLocked(true);
    for (let attempt = 0; attempt < 50; attempt++) expect(engine.dispatch(swap).reason).toBe('input-locked');
    engine.setInputLocked(false);
    expect(engine.dispatch({ type: 'pause' }).snapshot.phase).toBe('PAUSED');
    expect(engine.dispatch(swap).reason).toBe('wrong-phase');
    expect(engine.dispatch({ type: 'resume' }).snapshot.phase).toBe('WAITING_FOR_INPUT');
    expect(engine.dispatch(swap).snapshot.movesRemaining).toBe(19);
  });

  it('protects internal state from a consumer changing returned events', () => {
    const game = new BoardEngine(level());
    const result = game.dispatch({ type: 'swap', ...game.legalSwaps()[0]! });
    const refill = tagged(result.events, 'refill')[0]!;
    refill.tiles[0]!.tile.id = -1;
    expect(game.getSnapshot()).toEqual(result.snapshot);
  });

  it('reshuffles a dead board for free and preserves objective progress', () => {
    const game = new BoardEngine(level({ rows: 4, cols: 4, seed: 1, moves: 50 }));
    for (let turn = 0; turn < 6; turn++) game.dispatch({ type: 'swap', ...game.legalSwaps()[0]! });
    const before = game.getSnapshot();
    const result = game.dispatch({ type: 'swap', ...game.legalSwaps()[0]! });
    expect(tagged(result.events, 'shuffle')).toHaveLength(1);
    expect(result.snapshot.movesRemaining).toBe(before.movesRemaining - 1);
    expect(result.snapshot.objectives[0]!.progress).toBe(result.snapshot.score);
    expect(result.snapshot.score).toBeGreaterThan(before.score);
    expect(game.legalSwaps().length).toBeGreaterThan(0);
  });

  it('awards final-move victory before defeat and allows an explicit defeat continuation', () => {
    const winner = new BoardEngine(level({ moves: 1, objectives: [{ kind: 'score', target: 100 }] }));
    const win = winner.dispatch({ type: 'swap', ...winner.legalSwaps()[0]! });
    expect(win.snapshot.phase).toBe('VICTORY');
    expect(win.snapshot.movesRemaining).toBe(0);
    expect(tagged(win.events, 'finale')).toEqual([]);
    const loser = new BoardEngine(level({ moves: 1 }));
    const loss = loser.dispatch({ type: 'swap', ...loser.legalSwaps()[0]! });
    expect(loss.snapshot.phase).toBe('DEFEAT');
    const retry = loser.dispatch({ type: 'continue' });
    expect(retry.snapshot.phase).toBe('WAITING_FOR_INPUT');
    expect(retry.snapshot.movesRemaining).toBe(5);
    expect(retry.snapshot.continuations).toBe(1);
    expect(retry.snapshot.score).toBe(loss.snapshot.score);
  });
});

describe('gravity and Realm Shift', () => {
  it.each<Direction>(['down', 'up', 'left', 'right'])('falls %s within independently segmented lanes', (direction) => {
    const initial = board([['ruby', null, null], [null, null, 'sapphire'], [null, null, null]]);
    const lanes = gravityLanes(3, 3, direction, (at) => at.row !== 1 || at.col !== 0);
    const { falling } = applyGravity(initial, lanes, () => false);
    if (direction === 'down' || direction === 'left') expect(initial[0]![0]).toMatchObject({ color: 'ruby' });
    expect(falling).toHaveLength(1);
    const expected = { down: { row: 2, col: 2 }, up: { row: 0, col: 2 }, left: { row: 1, col: 1 }, right: { row: 0, col: 2 } };
    expect(falling[0]!.to).toEqual(expected[direction]);
  });

  it('refills configured segments while leaving closed lanes empty', () => {
    const initial = board([[null, null], [null, null], [null, null]]);
    const lanes = gravityLanes(3, 2, 'up', (at) => at.row !== 1 || at.col !== 0);
    const filled = refill(initial, lanes, (lane) => positionKey(lane.at(-1)!) === '2:1', () => gem('ruby'));
    expect(filled.map(({ at }) => positionKey(at))).toEqual(['0:1', '1:1', '2:1']);
    expect(initial.every((row) => row[0] === null)).toBe(true);
  });

  it('detects object delivery through an intermediate exit and preserves other tiles', () => {
    const initial = board([[null], [null], [null], ['ruby']]);
    initial[0]![0] = { kind: 'object', objectId: 'lumi', id: 22 };
    const lanes = gravityLanes(4, 1, 'down', () => true);
    const result = applyGravity(initial, lanes, ({ row }) => row === 1);
    expect(result.delivered).toEqual([{ at: { row: 1, col: 0 }, tile: { kind: 'object', objectId: 'lumi', id: 22 } }]);
    expect(initial[3]![0]).toMatchObject({ color: 'ruby' });
    expect(initial[1]![0]).toBeNull();
  });

  it('shifts only for an accepted move, respects restrictions, resets and recharges', () => {
    const engine = new BoardEngine(level({ realmShift: ['left'], initialEnergy: 100 }));
    expect(engine.dispatch({ type: 'queue-shift', direction: 'right' }).reason).toBe('shift-unavailable');
    engine.dispatch({ type: 'queue-shift', direction: 'left' });
    const bad = engine.dispatch({ type: 'swap', from: { row: 0, col: 0 }, to: { row: 1, col: 1 } });
    expect(bad.snapshot.energy).toBe(100);
    expect(bad.snapshot.queuedShift).toBe('left');
    const shift = engine.dispatch({ type: 'swap', ...engine.legalSwaps()[0]! });
    expect(tagged(shift.events, 'shift')).toEqual([{ type: 'shift', direction: 'left' }]);
    expect(tagged(shift.events, 'refill').every(({ direction }) => direction === 'left')).toBe(true);
    expect(shift.snapshot.queuedShift).toBeNull();
    expect(shift.snapshot.energy).toBeGreaterThan(0);
    expect(shift.snapshot.energy).toBeLessThan(100);
    const ordinary = engine.dispatch({ type: 'swap', ...engine.legalSwaps()[0]! });
    expect(tagged(ordinary.events, 'shift')).toHaveLength(0);
    expect(tagged(ordinary.events, 'refill').every(({ direction }) => direction === 'down')).toBe(true);
  });
});

describe('special combinations', () => {
  const combinations: [Special, Special, Combo, number][] = [
    ['lightning-row', 'lightning-column', 'lightning-lightning', 15],
    ['lightning-row', 'bomb', 'lightning-bomb', 39],
    ['bomb', 'bomb', 'bomb-bomb', 49],
    ['butterfly', 'lightning-row', 'butterfly-lightning', 8],
    ['butterfly', 'bomb', 'butterfly-bomb', 16],
    ['butterfly', 'butterfly', 'butterfly-butterfly', 1],
    ['rainbow', 'lightning-column', 'rainbow-lightning', 10],
    ['rainbow', 'bomb', 'rainbow-bomb', 10],
    ['rainbow', 'butterfly', 'rainbow-butterfly', 10],
    ['rainbow', 'rainbow', 'rainbow-rainbow', 64],
  ];

  it.each(combinations)('resolves %s and %s exactly once with the specified impact', (first, second, combo, size) => {
    const startingBoard = makeSeededBoard();
    startingBoard[3]![3] = { color: 'emerald', special: first };
    startingBoard[3]![4] = { color: 'amber', special: second };
    startingBoard[1]![1] = null;
    const engine = new BoardEngine(level({
      startingBoard,
      obstacles: [{ row: 1, col: 1, kind: 'crate' }],
      objectives: [{ kind: 'destroy', obstacle: 'crate', target: 1 }, { kind: 'activate', target: 100 }],
    }));
    const to = { row: 3, col: 4 };
    const result = engine.dispatch({ type: 'swap', from: { row: 3, col: 3 }, to });
    expect(result.accepted).toBe(true);
    const effects = tagged(result.events, 'effect').filter((effect) => effect.combo === combo);
    expect(effects).toHaveLength(combo === 'butterfly-butterfly' ? 3 : 1);
    expect(effects[0]?.at).toEqual(to);
    expect(effects[0]?.targets).toHaveLength(size);
    if (combo.startsWith('butterfly')) expect(effects[0]?.targets[0]).toEqual({ row: 1, col: 1 });
    const removed = tagged(result.events, 'clear').flatMap((wave) => wave.tiles.map(({ tile }) => tile.id));
    expect(new Set(removed).size).toBe(removed.length);
    expect(result.snapshot.objectives[1]!.progress).toBeGreaterThanOrEqual(2);
  });

  it('activates each overlapping chained special exactly once', () => {
    const startingBoard = makeSeededBoard();
    startingBoard[3]![3] = { color: 'emerald', special: 'lightning-row' };
    startingBoard[3]![4] = { color: 'amber', special: 'bomb' };
    startingBoard[4]![3] = { color: 'amethyst', special: 'lightning-column' };
    startingBoard[5]![3] = { color: 'amber', special: 'bomb' };
    const engine = new BoardEngine(level({
      startingBoard,
      objectives: [{ kind: 'activate', target: 100 }],
    }));
    const result = engine.dispatch({ type: 'swap', from: { row: 3, col: 3 }, to: { row: 3, col: 4 } });
    const chained = tagged(result.events, 'effect').filter((effect) => effect.special);
    expect(chained.filter(({ at }) => positionKey(at) === '4:3')).toHaveLength(1);
    expect(chained.filter(({ at }) => positionKey(at) === '5:3')).toHaveLength(1);
    expect(result.snapshot.objectives[0]!.progress).toBeGreaterThanOrEqual(4);
  });

  it('uses the swapped normal gem color for the Rainbow Orb and charges once per colored removal', () => {
    const startingBoard = makeSeededBoard();
    startingBoard[3]![3] = { color: 'emerald', special: 'rainbow' };
    const engine = new BoardEngine(level({ startingBoard }));
    const result = engine.dispatch({ type: 'swap', from: { row: 3, col: 3 }, to: { row: 3, col: 4 } });
    const first = tagged(result.events, 'clear')[0]!;
    expect(tagged(result.events, 'effect')[0]?.combo).toBe('rainbow-color');
    expect(first.tiles.every(({ tile }) =>
      tile.kind === 'gem' && (tile.color === 'amber' || tile.special === 'rainbow'),
    )).toBe(true);
    const count = tagged(result.events, 'clear').flatMap((wave) => wave.tiles)
      .filter(({ tile }) => tile.kind === 'gem' && tile.special !== 'rainbow').length;
    expect(result.snapshot.energy).toBe(Math.min(100, count * 2));
  });
});

describe('obstacles, objectives and boosters', () => {
  it('damages a multilayer obstacle before destroying it and counts both obstacles and rescues once', () => {
    const engine = new BoardEngine(level({
      obstacles: [{ row: 0, col: 0, kind: 'treasure', hp: 2, rescueId: 'lumi' }],
      objectives: [{ kind: 'destroy', obstacle: 'treasure', target: 1 }, { kind: 'rescue', objectId: 'lumi', target: 1 }],
    }));
    const target = { row: 0, col: 0 };
    const hit = engine.dispatch({ type: 'booster', booster: 'hammer', at: target });
    expect(hit.snapshot.obstacles).toMatchObject([{ hp: 1 }]);
    expect(hit.snapshot.objectives.map(({ progress }) => progress)).toEqual([0, 0]);
    const open = engine.dispatch({ type: 'booster', booster: 'hammer', at: target });
    expect(open.snapshot.obstacles).toHaveLength(0);
    expect(open.snapshot.objectives.map(({ progress }) => progress)).toEqual([1, 1]);
    expect(open.snapshot.phase).toBe('VICTORY');
    expect(open.snapshot.movesRemaining).toBe(20);
  });

  it('counts adjacent match damage but not nearby ordinary blast damage', () => {
    const startingBoard = makeSeededBoard();
    startingBoard[0]![0] = 'ruby';
    startingBoard[0]![1] = 'ruby';
    startingBoard[0]![2] = 'sapphire';
    startingBoard[1]![2] = 'ruby';
    startingBoard[1]![0] = null;
    const engine = new BoardEngine(level({
      startingBoard,
      obstacles: [{ row: 1, col: 0, kind: 'crate' }],
      objectives: [{ kind: 'destroy', obstacle: 'crate', target: 1 }],
    }));
    const result = engine.dispatch({ type: 'swap', from: { row: 1, col: 2 }, to: { row: 0, col: 2 } });
    expect(result.snapshot.phase).toBe('VICTORY');
    expect(result.snapshot.obstacles).toHaveLength(0);
    const isolated = new BoardEngine(level({
      startingBoard,
      obstacles: [{ row: 1, col: 0, kind: 'crate' }],
    }));
    const blast = isolated.dispatch({ type: 'booster', booster: 'cross', at: { row: 0, col: 2 } });
    const firstClear = blast.events.findIndex(({ type }) => type === 'clear');
    expect(tagged(blast.events.slice(0, firstClear), 'obstacle')).toHaveLength(0);
  });

  it('delivers an object without clearing or scoring it as a gem', () => {
    const startingBoard = makeSeededBoard();
    startingBoard[0]![0] = { objectId: 'lumi-lantern' };
    startingBoard[1]![1] = { color: 'emerald', special: 'rainbow' };
    const engine = new BoardEngine(level({
      startingBoard,
      exits: [{ row: 3, col: 0 }],
      objectives: [{ kind: 'deliver', objectId: 'lumi-lantern', target: 1 }],
    }));
    const result = engine.dispatch({ type: 'booster', booster: 'cross', at: { row: 5, col: 0 } });
    expect(tagged(result.events, 'deliver')).toHaveLength(1);
    expect(tagged(result.events, 'clear').every(({ tiles }) => tiles.every(({ tile }) => tile.kind === 'gem'))).toBe(true);
    expect(result.snapshot.objectives[0]!.progress).toBe(1);
    expect(result.snapshot.phase).toBe('VICTORY');
  });

  it('requires the manual shuffle to rearrange colors without using a move', () => {
    const engine = new BoardEngine(level());
    const initial = engine.getSnapshot();
    const result = engine.dispatch({ type: 'booster', booster: 'shuffle' });
    const colors = ({ board: current }: typeof initial) => current.flat().map((tile) => tile?.kind === 'gem' && tile.color);
    expect(result.accepted).toBe(true);
    expect(colors(result.snapshot)).not.toEqual(colors(initial));
    expect(colors(result.snapshot).sort()).toEqual(colors(initial).sort());
    expect(result.snapshot.movesRemaining).toBe(initial.movesRemaining);
    expect(tagged(result.events, 'shuffle')).toHaveLength(1);
  });

  it('checks booster permissions and validates targets before making a change', () => {
    const engine = new BoardEngine(level({ boosters: ['swap', 'cross'] }));
    const first = engine.getSnapshot();
    const illegal = engine.dispatch({ type: 'booster', booster: 'hammer', at: { row: 0, col: 0 } });
    expect(illegal.reason).toBe('booster-unavailable');
    const outside = engine.dispatch({ type: 'booster', booster: 'cross', at: { row: 99, col: 99 } });
    expect(outside.reason).toBe('invalid-target');
    expect(outside.snapshot).toEqual(first);
    const swap = engine.legalSwaps().find(({ from, to }) => adjacent(from, to))!;
    const free = engine.dispatch({ type: 'booster', booster: 'swap', at: swap.from, to: swap.to });
    expect(free.accepted).toBe(true);
    expect(free.snapshot.movesRemaining).toBe(first.movesRemaining);
  });
});

describe('swiping an Arrow, Bomb or Butterfly fires it', () => {
  type Planted = [row: number, col: number, special: Special, color: GemColor];
  // Rows 0-4 follow the seeded pattern, so no match can involve row 2 or its neighbours unless a test plants one;
  // rows 5-7 are generated, which gives the board an ordinary matching move for a legal start.
  const fireBoard = (planted: Planted[], plain: [number, number, GemColor | null][] = []) => {
    const startingBoard = makeSeededBoard().map((line, row) => row < 5 ? line : line.map(() => null));
    for (const [row, col, special, color] of planted) startingBoard[row]![col] = { color, special };
    for (const [row, col, color] of plain) startingBoard[row]![col] = color;
    return startingBoard;
  };
  const steps = (events: BoardEvent[]) => events.map((event) => event.type === 'phase' ? event.phase : event.type);
  const keys = (cells: Position[]) => cells.map(positionKey).sort();
  const firstWave = (events: BoardEvent[]) => events.slice(0, events.findIndex(({ type }) => type === 'clear') + 1);
  const matchesAfterSwap = (engine: BoardEngine, from: Position, to: Position) => {
    const swapped = structuredClone(engine.getSnapshot().board);
    [swapped[from.row]![from.col], swapped[to.row]![to.col]] = [swapped[to.row]![to.col]!, swapped[from.row]![from.col]!];
    return detectMatches(swapped).cells;
  };
  const row = (index: number) => Array.from({ length: 8 }, (_, col) => ({ row: index, col }));
  const column = (index: number) => Array.from({ length: 8 }, (_, row) => ({ row, col: index }));

  it('fires a row Arrow along the row it moves into, with no match, for one move and one turn', () => {
    const engine = new BoardEngine(level({
      startingBoard: fireBoard([[2, 3, 'lightning-row', 'emerald']], [[3, 4, null]]),
      obstacles: [{ row: 3, col: 4, kind: 'crate' }],
    }));
    const before = engine.getSnapshot();
    const arrow = before.board[2]![3]!;
    const from = { row: 2, col: 3 };
    const to = { row: 1, col: 3 };
    expect(matchesAfterSwap(engine, from, to)).toEqual([]);
    const result = engine.dispatch({ type: 'swap', from, to });
    expect(result.accepted).toBe(true);
    expect(result.snapshot.movesRemaining).toBe(before.movesRemaining - 1);
    expect(result.snapshot.turn).toBe(before.turn + 1);
    expect(steps(result.events).slice(0, 12)).toEqual([
      'SWAPPING', 'swap', 'DETECTING_MATCHES', 'ACTIVATING_SPECIALS', 'effect', 'CLEARING', 'clear',
      'APPLYING_GRAVITY', 'fall', 'REFILLING', 'refill', 'DETECTING_MATCHES',
    ]);
    expect(tagged(result.events, 'swap')).toEqual([{ type: 'swap', from, to, valid: true }]);
    const [effect] = tagged(result.events, 'effect');
    expect(effect).toMatchObject({ at: to, special: 'lightning-row' });
    expect(effect!.combo).toBeUndefined();
    expect(keys(effect!.targets)).toEqual(keys(row(1)));
    const [clear] = tagged(result.events, 'clear');
    expect(clear!.cascade).toBe(1);
    expect(keys(clear!.tiles.map(({ at }) => at))).toEqual(keys(row(1)));
    expect(clear!.tiles).toContainEqual({ at: to, tile: arrow });
    // A swiped special is not a match, so the crate beside its new cell takes no adjacent damage.
    expect(tagged(firstWave(result.events), 'obstacle')).toEqual([]);
  });

  it('fires a column Arrow down the column it moves into, whichever gem is swiped', () => {
    const pairs: [Position, Position][] = [
      [{ row: 2, col: 3 }, { row: 2, col: 4 }],
      [{ row: 2, col: 4 }, { row: 2, col: 3 }],
    ];
    for (const [from, to] of pairs) {
      const engine = new BoardEngine(level({ startingBoard: fireBoard([[2, 3, 'lightning-column', 'emerald']]) }));
      expect(matchesAfterSwap(engine, from, to)).toEqual([]);
      const result = engine.dispatch({ type: 'swap', from, to });
      expect(result.accepted).toBe(true);
      const [effect] = tagged(result.events, 'effect');
      expect(effect).toMatchObject({ at: { row: 2, col: 4 }, special: 'lightning-column' });
      expect(keys(tagged(result.events, 'clear')[0]!.tiles.map(({ at }) => at))).toEqual(keys(column(4)));
    }
  });

  it('blasts the 5 x 5 area around the Bomb\'s new cell', () => {
    const engine = new BoardEngine(level({ startingBoard: fireBoard([[2, 3, 'bomb', 'amber']]) }));
    const from = { row: 2, col: 3 };
    const to = { row: 3, col: 3 };
    expect(matchesAfterSwap(engine, from, to)).toEqual([]);
    const result = engine.dispatch({ type: 'swap', from, to });
    const [effect] = tagged(result.events, 'effect');
    expect(effect).toMatchObject({ at: to, special: 'bomb' });
    const area = Array.from({ length: 25 }, (_, index) => ({ row: 1 + Math.floor(index / 5), col: 1 + index % 5 }));
    expect(keys(effect!.targets)).toEqual(keys(area));
    expect(keys(tagged(result.events, 'clear')[0]!.tiles.map(({ at }) => at))).toEqual(keys(area));
  });

  it('sends a swiped Butterfly to its goal tile and counts the activation', () => {
    const engine = new BoardEngine(level({
      startingBoard: fireBoard([[2, 3, 'butterfly', 'emerald']]),
      obstacles: [{ row: 6, col: 6, kind: 'crate' }],
      objectives: [{ kind: 'destroy', obstacle: 'crate', target: 1 }, { kind: 'activate', special: 'butterfly', target: 1 }],
    }));
    const from = { row: 2, col: 3 };
    const to = { row: 2, col: 4 };
    expect(matchesAfterSwap(engine, from, to)).toEqual([]);
    const result = engine.dispatch({ type: 'swap', from, to });
    const [effect] = tagged(result.events, 'effect');
    expect(effect).toMatchObject({ at: to, special: 'butterfly', targets: [{ row: 6, col: 6 }] });
    expect(effect!.progress?.objectives).toEqual([0, 1]);
    expect(tagged(result.events, 'obstacle')[0]).toMatchObject({ at: { row: 6, col: 6 }, obstacle: null });
    expect(result.snapshot.objectives.map(({ progress }) => progress)).toEqual([1, 1]);
    expect(result.snapshot.phase).toBe('VICTORY');
  });

  it('takes one layer off the obstacle under the cell a swiped Butterfly, Arrow or Bomb moves into', () => {
    for (const special of ['butterfly', 'lightning-column', 'bomb'] as const) {
      const engine = new BoardEngine(level({
        startingBoard: fireBoard([[2, 3, special, 'emerald']]),
        obstacles: [{ row: 2, col: 4, kind: 'vines' }, { row: 7, col: 7, kind: 'vines' }],
        objectives: [{ kind: 'destroy', obstacle: 'vines', target: 2 }],
      }));
      const from = { row: 2, col: 3 };
      const to = { row: 2, col: 4 };
      expect(matchesAfterSwap(engine, from, to)).toEqual([]);
      const result = engine.dispatch({ type: 'swap', from, to });
      expect(result.accepted).toBe(true);
      const under = tagged(firstWave(result.events), 'obstacle').filter(({ at }) => positionKey(at) === positionKey(to));
      expect(under, special).toHaveLength(1);
      expect(under[0]!.obstacle, special).toMatchObject({ kind: 'vines', hp: 1 });
    }
  });

  it('counts a fired Arrow toward an activate objective', () => {
    const engine = new BoardEngine(level({
      startingBoard: fireBoard([[2, 3, 'lightning-row', 'emerald']]),
      objectives: [{ kind: 'activate', special: 'lightning', target: 5 }],
    }));
    const result = engine.dispatch({ type: 'swap', from: { row: 2, col: 3 }, to: { row: 2, col: 4 } });
    expect(tagged(result.events, 'effect')[0]!.progress?.objectives).toEqual([1]);
    expect(result.snapshot.objectives[0]!.progress).toBeGreaterThanOrEqual(1);
  });

  it('resolves a match made by the other gem in the same first wave as the fired special', () => {
    // The amethyst gem swiped into the Arrow's cell lines up with the two amethysts above it.
    const engine = new BoardEngine(level({
      startingBoard: fireBoard([[2, 3, 'lightning-row', 'emerald']], [[0, 3, 'amethyst'], [1, 3, 'amethyst']]),
    }));
    const from = { row: 2, col: 3 };
    const to = { row: 2, col: 4 };
    expect(keys(matchesAfterSwap(engine, from, to))).toEqual(keys([{ row: 0, col: 3 }, { row: 1, col: 3 }, from]));
    const result = engine.dispatch({ type: 'swap', from, to });
    expect(result.accepted).toBe(true);
    expect(result.snapshot.movesRemaining).toBe(19);
    const wave = firstWave(result.events);
    expect(tagged(wave, 'effect')).toHaveLength(1);
    expect(tagged(wave, 'effect')[0]).toMatchObject({ at: to, special: 'lightning-row' });
    const cleared = keys(tagged(wave, 'clear')[0]!.tiles.map(({ at }) => at));
    expect(cleared).toEqual(keys([{ row: 0, col: 3 }, { row: 1, col: 3 }, ...row(2)]));
  });

  it('spends a queued Realm Shift exactly like a matching move', () => {
    const engine = new BoardEngine(level({
      startingBoard: fireBoard([[2, 3, 'lightning-row', 'emerald']]), realmShift: ['left'], initialEnergy: 100,
    }));
    engine.dispatch({ type: 'queue-shift', direction: 'left' });
    const result = engine.dispatch({ type: 'swap', from: { row: 2, col: 3 }, to: { row: 2, col: 4 } });
    expect(result.accepted).toBe(true);
    expect(steps(result.events).slice(0, 5)).toEqual(['SWAPPING', 'swap', 'DETECTING_MATCHES', 'shift', 'ACTIVATING_SPECIALS']);
    expect(tagged(result.events, 'shift')).toEqual([{ type: 'shift', direction: 'left' }]);
    expect(tagged(result.events, 'refill').every(({ direction }) => direction === 'left')).toBe(true);
    expect(result.snapshot.queuedShift).toBeNull();
    expect(result.snapshot.energy).toBeLessThan(100);
    expect(result.snapshot.movesRemaining).toBe(19);
  });

  it('keeps Rainbow and special-with-special swaps as combos', () => {
    const cases: [Special, Special | undefined, Combo][] = [
      ['rainbow', undefined, 'rainbow-color'],
      ['lightning-row', 'bomb', 'lightning-bomb'],
      ['butterfly', 'lightning-column', 'butterfly-lightning'],
    ];
    for (const [first, second, combo] of cases) {
      const planted: Planted[] = [[2, 3, first, 'emerald']];
      if (second) planted.push([2, 4, second, 'amber']);
      const engine = new BoardEngine(level({ startingBoard: fireBoard(planted) }));
      const result = engine.dispatch({ type: 'swap', from: { row: 2, col: 3 }, to: { row: 2, col: 4 } });
      const effects = tagged(firstWave(result.events), 'effect');
      expect(effects[0]?.combo).toBe(combo);
      expect(effects.filter(({ at, special }) => special && (positionKey(at) === '2:3' || positionKey(at) === '2:4')))
        .toEqual([]);
      expect(result.snapshot.movesRemaining).toBe(19);
    }
  });

  it('lets the Swap booster reposition a special without firing it', () => {
    const engine = new BoardEngine(level({ startingBoard: fireBoard([[2, 3, 'lightning-row', 'emerald']]), boosters: ['swap'] }));
    const before = engine.getSnapshot();
    const arrow = before.board[2]![3]!;
    const result = engine.dispatch({ type: 'booster', booster: 'swap', at: { row: 2, col: 3 }, to: { row: 2, col: 4 } });
    expect(result.accepted).toBe(true);
    expect(tagged(result.events, 'effect')).toEqual([]);
    expect(tagged(result.events, 'clear')).toEqual([]);
    expect(result.snapshot.board[2]![4]).toEqual(arrow);
    expect(result.snapshot.movesRemaining).toBe(before.movesRemaining);
    expect(result.snapshot.turn).toBe(before.turn);
  });

  it('cannot swipe a special that a chain locks, and still rejects plain swaps without a match', () => {
    const engine = new BoardEngine(level({
      startingBoard: fireBoard([[2, 3, 'lightning-row', 'emerald']]),
      obstacles: [{ row: 2, col: 3, kind: 'chain' }],
    }));
    const initial = engine.getSnapshot();
    expect(engine.dispatch({ type: 'swap', from: { row: 2, col: 3 }, to: { row: 2, col: 4 } }).reason).toBe('invalid-swap');
    expect(engine.legalSwaps().some(({ from, to }) => positionKey(from) === '2:3' || positionKey(to) === '2:3')).toBe(false);
    const plain = engine.dispatch({ type: 'swap', from: { row: 0, col: 0 }, to: { row: 0, col: 1 } });
    expect(plain.reason).toBe('no-match');
    expect(tagged(plain.events, 'swap')[0]?.valid).toBe(false);
    expect(plain.snapshot).toEqual(initial);
  });

  it('lists every swipe of a special among the legal moves', () => {
    const engine = new BoardEngine(level({ startingBoard: fireBoard([[2, 3, 'bomb', 'amber']]) }));
    const touching = engine.legalSwaps()
      .filter(({ from, to }) => positionKey(from) === '2:3' || positionKey(to) === '2:3')
      .map(({ from, to }) => positionKey(positionKey(from) === '2:3' ? to : from)).sort();
    expect(touching).toEqual(['1:3', '2:2', '2:4', '3:3']);
  });

  it('does not shuffle a board whose only move is firing a special', () => {
    // The seeded pattern has no matching move at all, so without a special the board must reshuffle.
    const pattern = (special?: Special) => makeSeededBoard().map((line, row) => line.map((color, col): Gem => ({
      kind: 'gem', id: row * 8 + col + 1, color: color as GemColor, ...special && row === 3 && col === 3 ? { special } : {},
    })));
    const definition = level();
    const stuck = (special?: Special) => new BoardEngine(definition, {
      ...new BoardEngine(definition).getSnapshot(), board: pattern(special), phase: 'DEFEAT', movesRemaining: 0, nextTileId: 65,
    });
    const control = stuck();
    expect(control.legalSwaps()).toEqual([]);
    expect(tagged(control.dispatch({ type: 'continue' }).events, 'shuffle')).toHaveLength(1);

    const armed = stuck('bomb');
    const resumed = armed.dispatch({ type: 'continue' });
    expect(resumed.snapshot.phase).toBe('WAITING_FOR_INPUT');
    expect(tagged(resumed.events, 'shuffle')).toEqual([]);
    expect(resumed.snapshot.board).toEqual(pattern('bomb'));
    const legal = armed.legalSwaps();
    expect(legal).toHaveLength(4);
    expect(legal.every(({ from, to }) => positionKey(from) === '3:3' || positionKey(to) === '3:3')).toBe(true);
    expect(armed.dispatch({ type: 'swap', ...legal[0]! }).accepted).toBe(true);
  });

  it('replays swipes deterministically from the start and from a restored snapshot', () => {
    const definition = level({
      startingBoard: fireBoard([[2, 3, 'lightning-row', 'emerald'], [0, 6, 'bomb', 'amber'], [4, 0, 'butterfly', 'ruby']]),
      objectives: [{ kind: 'activate', target: 50 }],
    });
    const play = (engine: BoardEngine, turns: number) => Array.from({ length: turns }, () => {
      const legal = engine.legalSwaps();
      const swipe = legal.find(({ from, to }) => [from, to].some((at) => {
        const tile = engine.getSnapshot().board[at.row]![at.col];
        return tile?.kind === 'gem' && tile.special;
      })) ?? legal[0]!;
      return engine.dispatch({ type: 'swap', ...swipe });
    });
    const first = play(new BoardEngine(definition), 8);
    const second = play(new BoardEngine(definition), 8);
    expect(first.every(({ accepted }) => accepted)).toBe(true);
    expect(second).toEqual(first);
    expect(first.some(({ events }) => tagged(events, 'effect').some(({ special, combo }) => special && !combo))).toBe(true);
    const restored = play(new BoardEngine(definition, first[3]!.snapshot), 4);
    expect(restored).toEqual(first.slice(4));
  });
});

describe('Phase 3 finale', () => {
  const quickWin = (overrides: Partial<LevelDefinition> = {}) => level({ objectives: [{ kind: 'score', target: 100 }], ...overrides });
  const hash = (snapshot: BoardSnapshot) => createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  const steps = (events: BoardEvent[]) => events.map((event) => event.type === 'phase' ? event.phase : event.type);
  /** The same winning action with and without the finale, from the same board. */
  const win = (definition: LevelDefinition, choose?: (engine: BoardEngine) => GameAction) => {
    const engine = new BoardEngine(definition);
    const action = choose?.(engine) ?? { type: 'swap', ...engine.legalSwaps()[0]! };
    const plain = new BoardEngine(definition, engine.getSnapshot(), { finale: false }).dispatch(action);
    const result = engine.dispatch(action);
    expect(result.accepted).toBe(true);
    expect(result.snapshot.phase).toBe('VICTORY');
    return { result, plain };
  };
  const afterFinale = (events: BoardEvent[]) => events.slice(events.findIndex(({ type }) => type === 'finale') + 1);
  /** The finale may change the board, the score, energy and the RNG; never the win, the moves, the turn or a goal. */
  const expectAddsScoreOnly = ({ result, plain }: { result: ActionResult; plain: ActionResult }) => {
    const kept = ({ phase, movesRemaining, turn, objectives, continuations, queuedShift }: BoardSnapshot) => (
      { phase, movesRemaining, turn, objectives, continuations, queuedShift }
    );
    expect(kept(result.snapshot)).toEqual(kept(plain.snapshot));
    expect(result.snapshot.obstacles.length).toBeLessThanOrEqual(plain.snapshot.obstacles.length);
    expect(result.snapshot.objectives.every(({ definition, progress }) => progress === definition.target)).toBe(true);
    // Every point the finale adds arrives in an event's progress, so the HUD can count the score up exactly.
    const later = afterFinale(result.events);
    const points = later.reduce((sum, event) => sum + ('progress' in event ? event.progress?.points ?? 0 : 0), 0);
    expect(result.snapshot.score - plain.snapshot.score).toBe(points);
    for (const event of later) {
      if ('progress' in event && event.progress) expect(event.progress.objectives.every((gain) => gain === 0)).toBe(true);
    }
    expect(detectMatches(result.snapshot.board).cells).toEqual([]);
    const ids = result.snapshot.board.flat().flatMap((tile) => tile ? [tile.id] : []);
    expect(new Set(ids).size).toBe(ids.length);
  };

  it('turns up to 12 plain gems into Arrows with the same ids and fires them before VICTORY, for no move', () => {
    const { result, plain } = win(quickWin());
    expect(plain.snapshot.movesRemaining).toBe(19);
    expect(tagged(plain.events, 'finale')).toEqual([]);
    const finales = tagged(result.events, 'finale');
    expect(finales).toHaveLength(1);
    const { launches, movesLeft } = finales[0]!;
    expect(movesLeft).toBe(19);
    expect(result.snapshot.movesRemaining).toBe(19);
    expect(launches).toHaveLength(12);
    const cells = launches.map(({ at }) => at);
    expect(cells).toEqual([...cells].sort((a, b) => a.row - b.row || a.col - b.col));
    expect(new Set(cells.map(positionKey)).size).toBe(12);
    for (const { at, tile } of launches) {
      const gem = plain.snapshot.board[at.row]![at.col] as Gem;
      expect(gem.special).toBeUndefined();
      expect(tile).toEqual({ ...gem, special: tile.special });
      expect(['lightning-row', 'lightning-column']).toContain(tile.special);
    }
    expect(new Set(launches.map(({ tile }) => tile.special)).size).toBe(2);

    // The move plays out exactly as before; then the finale, one wave of Arrows, its cascades, and VICTORY last.
    const at = result.events.findIndex(({ type }) => type === 'finale');
    expect(plain.events.at(-1)).toEqual({ type: 'phase', phase: 'VICTORY' });
    expect(result.events.slice(0, at)).toEqual(plain.events.slice(0, -1));
    expect(steps(result.events.slice(at, at + 2))).toEqual(['finale', 'ACTIVATING_SPECIALS']);
    const fired = result.events.slice(at + 2, at + 2 + launches.length);
    expect(fired).toEqual(launches.map(({ at: cell, tile }) => expect.objectContaining({ type: 'effect', at: cell, special: tile.special })));
    expect(steps(result.events).filter((step) => step === 'VICTORY')).toEqual(['VICTORY']);
    expect(result.events.at(-1)).toEqual({ type: 'phase', phase: 'VICTORY' });
    const cleared = tagged(afterFinale(result.events), 'clear').flatMap(({ tiles }) => tiles.map(({ tile }) => tile.id));
    expect(cleared).toEqual(expect.arrayContaining(launches.map(({ tile }) => tile.id)));
    expect(result.snapshot.score).toBeGreaterThan(plain.snapshot.score + 12 * 50);
    expectAddsScoreOnly({ result, plain });
  });

  it('launches one Arrow per move left below 12 and none when no move is left', () => {
    for (const moves of [2, 4, 13]) {
      const { result } = win(quickWin({ moves }));
      const [finale] = tagged(result.events, 'finale');
      expect(finale?.movesLeft).toBe(moves - 1);
      expect(finale?.launches).toHaveLength(Math.min(12, moves - 1));
    }
    const last = win(quickWin({ moves: 1 }));
    expect(tagged(last.result.events, 'finale')).toEqual([]);
    expect(last.result).toEqual(last.plain);
  });

  it('is deterministic from the seed and from a restored snapshot', () => {
    const definition = level({ objectives: [{ kind: 'score', target: 1500 }] });
    const play = (engine: BoardEngine) => {
      const results: ActionResult[] = [];
      while (engine.getSnapshot().phase === 'WAITING_FOR_INPUT') results.push(engine.dispatch({ type: 'swap', ...engine.legalSwaps()[0]! }));
      return results;
    };
    const first = play(new BoardEngine(definition));
    const second = play(new BoardEngine(definition));
    expect(first.length).toBeGreaterThan(1);
    expect(tagged(first.at(-1)!.events, 'finale')).toHaveLength(1);
    expect(second).toEqual(first);
    expect(hash(second.at(-1)!.snapshot)).toBe(hash(first.at(-1)!.snapshot));
    expect(play(new BoardEngine(definition, first[0]!.snapshot))).toEqual(first.slice(1));
  });

  it('follows a booster win, never launches under an obstacle or from a special, and caps a destroy goal', () => {
    const open = new Set(['0:0', '0:1', '0:2', '7:7']);
    const obstacles: ObstaclePlacement[] = Array.from({ length: 64 }, (_, index) => ({ row: Math.floor(index / 8), col: index % 8 }))
      .filter((cell) => !open.has(positionKey(cell))).map((cell) => ({ ...cell, kind: 'ice' }));
    const startingBoard = Array.from({ length: 8 }, () => Array<StartingCell>(8).fill(null));
    startingBoard[0]![2] = { color: 'gold', special: 'bomb' };
    const definition = level({ obstacles, startingBoard, objectives: [{ kind: 'destroy', obstacle: 'ice', target: 1 }] });
    const outcome = win(definition, () => ({ type: 'booster', booster: 'hammer', at: { row: 3, col: 3 } }));
    const [finale] = tagged(outcome.result.events, 'finale');
    expect(finale!.movesLeft).toBe(20);
    expect(finale!.launches.map(({ at }) => positionKey(at))).toEqual(['0:0', '0:1', '3:3', '7:7']);
    // The Arrows break more ice for points, but the goal stays at 1 of 1.
    expect(outcome.result.snapshot.obstacles.length).toBeLessThan(outcome.plain.snapshot.obstacles.length);
    expect(outcome.result.snapshot.objectives[0]!.progress).toBe(1);
    expectAddsScoreOnly(outcome);
  });

  it('skips the launches on a board of specials and still wins', () => {
    const startingBoard = makeSeededBoard().map((line) => line.map((color): StartingCell => ({ color: color as GemColor, special: 'bomb' })));
    const definition = level({
      startingBoard, obstacles: [{ row: 3, col: 3, kind: 'ice' }],
      objectives: [{ kind: 'destroy', obstacle: 'ice', target: 1 }],
    });
    const { result, plain } = win(definition, () => ({ type: 'booster', booster: 'hammer', at: { row: 3, col: 3 } }));
    expect(result.snapshot.movesRemaining).toBe(20);
    expect(tagged(result.events, 'finale')).toEqual([]);
    expect(result).toEqual(plain);
  });

  it('delivers objects with reverse gravity during the finale, but never counts them past the goal', () => {
    // Gravity runs up to exits on row 0: the Hammer opens (0, 2), so the lantern below it is delivered and the
    // level is won. The finale's Arrows open (0, 5) above the second lantern, which is delivered for points only.
    const startingBoard = makeSeededBoard().map((line, row) => row < 5 ? line : line.map(() => null));
    startingBoard[1]![2] = { objectId: 'lantern' };
    startingBoard[1]![5] = { objectId: 'lantern' };
    const definition = quickWin({
      seed: 3, normalGravity: 'up', startingBoard, exits: [{ row: 0, col: 2 }, { row: 0, col: 5 }],
      objectives: [{ kind: 'deliver', objectId: 'lantern', target: 1 }],
    });
    const outcome = win(definition, () => ({ type: 'booster', booster: 'hammer', at: { row: 0, col: 2 } }));
    expect(tagged(outcome.plain.events, 'deliver')).toHaveLength(1);
    const late = afterFinale(outcome.result.events);
    expect(tagged(late, 'deliver')).toEqual([expect.objectContaining({ at: { row: 0, col: 5 }, progress: { objectives: [0], points: 250 } })]);
    expect(tagged(late, 'refill').every(({ direction }) => direction === 'up')).toBe(true);
    expect(outcome.result.snapshot.objectives[0]!.progress).toBe(1);
    expectAddsScoreOnly(outcome);
  });

  it('plays the finale after a continuation wins with moves left', () => {
    const definition = quickWin({ moves: 1, objectives: [{ kind: 'score', target: 500 }] });
    const engine = new BoardEngine(definition);
    expect(engine.dispatch({ type: 'swap', ...engine.legalSwaps()[0]! }).snapshot.phase).toBe('DEFEAT');
    const resumed = engine.dispatch({ type: 'continue' });
    expect(tagged(resumed.events, 'finale')).toEqual([]);
    let result = resumed;
    while (result.snapshot.phase === 'WAITING_FOR_INPUT') result = engine.dispatch({ type: 'swap', ...engine.legalSwaps()[0]! });
    expect(result.snapshot.phase).toBe('VICTORY');
    expect(result.snapshot.continuations).toBe(1);
    expect(result.snapshot.movesRemaining).toBeGreaterThan(0);
    expect(tagged(result.events, 'finale')[0]?.launches).toHaveLength(result.snapshot.movesRemaining);
  });

  it('drops a finale that cannot settle and keeps the win', () => {
    // Outside the authored schema: one colour, refilled only down column 0. The Hammer's win settles, but the
    // cells the Arrows clear in column 0 refill with endless matches.
    const startingBoard = makeSeededBoard().map((line, row) => line.map((color, col) => row > 4 || row === 0 && col === 5 ? null : color));
    const valid = level({ startingBoard, obstacles: [{ row: 0, col: 5, kind: 'crate' }] });
    const pathological: LevelDefinition = {
      ...valid, colors: ['ruby'], spawns: { down: [{ row: 0, col: 0 }] },
      objectives: [{ kind: 'destroy', obstacle: 'crate', target: 1 }],
    };
    const checkpoint = { ...new BoardEngine(valid).getSnapshot(), objectives: [{ definition: pathological.objectives[0]!, progress: 0 }] };
    const hammer = { type: 'booster', booster: 'hammer', at: { row: 0, col: 5 } } as const;
    const plain = new BoardEngine(pathological, checkpoint, { finale: false }).dispatch(hammer);
    const result = new BoardEngine(pathological, checkpoint).dispatch(hammer);
    expect(plain.snapshot.phase).toBe('VICTORY');
    // Moves are left and plain gems are open, so only the safety limit stops the finale here.
    expect(plain.snapshot.movesRemaining).toBe(20);
    expect(plain.snapshot.board.flat().some((tile) => tile?.kind === 'gem' && !tile.special)).toBe(true);
    expect(result).toEqual(plain);
  });
});
