import { describe, expect, it } from 'vitest';
import { BoardEngine } from './BoardEngine';
import { applyGravity, gravityLanes, refill } from './GravityEngine';
import { detectMatches } from './MatchDetector';
import { adjacent, positionKey } from './rules';
import { GEM_COLORS } from './types';
import type {
  Board, BoardEvent, Combo, Direction, Gem, GemColor, LevelDefinition, Special, StartingCell,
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
