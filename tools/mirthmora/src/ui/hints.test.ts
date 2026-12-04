import { describe, expect, it } from 'vitest';
import { BoardEngine } from '../core/BoardEngine';
import { GEM_COLORS } from '../core/types';
import type { LevelDefinition, ObjectiveDefinition, ObstaclePlacement, Special, StartingCell } from '../core/types';
import { dailyVariants, getCampaignLevel } from '../levels';
import { bestHint, tutorialHint } from './hints';

// Rows 0-4 repeat a pattern with no match and no matching move, and no gold gem can line up with the gold
// special at (2, 3) in one swap; rows 5-7 are generated for a legal start.
function boardWith(special: Special): StartingCell[][] {
  return Array.from({ length: 8 }, (_, row) => Array.from({ length: 8 }, (_, col): StartingCell => {
    if (row > 4) return null;
    const color = GEM_COLORS[(row + 2 * col) % GEM_COLORS.length]!;
    return row === 2 && col === 3 ? { color: 'gold', special } : color;
  }));
}

function level(special: Special, objectives: ObjectiveDefinition[], obstacles: ObstaclePlacement[] = []): LevelDefinition {
  const startingBoard = boardWith(special);
  for (const { row, col } of obstacles) startingBoard[row]![col] = null;
  return {
    id: 'hint-test', worldId: 'test', name: 'Hint test', rows: 8, cols: 8, seed: 128, moves: 20,
    colors: [...GEM_COLORS], objectives, obstacles, starThresholds: [200, 600, 1000], startingBoard,
  };
}

describe('hints for swiping a special', () => {
  it.each<[Special, string]>([
    ['lightning-row', 'Swipe the Arrow to break the whole row.'],
    ['lightning-column', 'Swipe the Arrow to break the whole column.'],
    ['bomb', 'Swipe the Bomb to blast everything around it.'],
  ])('suggests firing a %s for an activate goal, with the special as the gem that moves', (special, message) => {
    const definition = level(special, [{ kind: 'activate', target: 1 }]);
    const hint = bestHint(new BoardEngine(definition), definition)!;
    expect(hint.message).toBe(message);
    expect(hint.from).toEqual({ row: 2, col: 3 });
    expect(hint.matches).toContainEqual(hint.to);
  });

  it('names the goal a swiped Butterfly reaches', () => {
    const definition = level('butterfly', [{ kind: 'destroy', obstacle: 'crate', target: 1 }], [{ row: 0, col: 7, kind: 'crate' }]);
    const hint = bestHint(new BoardEngine(definition), definition)!;
    expect(hint.message).toBe('Swipe the Butterfly to send it to your goal and clear an obstacle.');
    expect(hint.from).toEqual({ row: 2, col: 3 });
  });

  it('keeps the ordinary wording for a plain tutorial move', () => {
    const first = getCampaignLevel(1)!;
    const [from, to] = first.tutorial!.highlight!;
    const hint = tutorialHint(first, new BoardEngine(first).getSnapshot(), { from: from!, to: to! });
    expect(hint?.message).toBe('Move the Ruby Heart up to collect Ruby Hearts.');
  });
});

describe('hints for combos and Rainbow Orbs', () => {
  it('names a Rainbow Orb and the colour it clears, never the gem the Orb hides', () => {
    const definition = level('rainbow', [{ kind: 'activate', target: 1 }]);
    const hint = bestHint(new BoardEngine(definition), definition)!;
    expect(hint.from).toEqual({ row: 2, col: 3 });
    expect(hint.message).toMatch(/^Swipe the Rainbow Orb into the (.+) to clear every \1\.$/);
    expect(hint.message).not.toContain('Golden Star');
  });

  it('names both specials of a combo and prefers it to firing one of them alone', () => {
    const definition = level('bomb', [{ kind: 'activate', target: 1 }]);
    definition.startingBoard![2]![4] = { color: 'ruby', special: 'lightning-row' };
    const hint = bestHint(new BoardEngine(definition), definition)!;
    expect([hint.from, hint.to]).toEqual(expect.arrayContaining([{ row: 2, col: 3 }, { row: 2, col: 4 }]));
    expect(hint.message).toMatch(/^Swipe the (Bomb into the Arrow|Arrow into the Bomb) for a combo\.$/);
  });

  it('teaches the lesson combo on level 11', () => {
    const lesson = getCampaignLevel(11)!;
    const [from, to] = lesson.tutorial!.highlight!;
    const hint = bestHint(new BoardEngine(lesson), lesson)!;
    expect([hint.from, hint.to]).toEqual([from, to]);
    expect(hint.message).toBe('Swipe the two Arrows together for a combo.');
    expect(tutorialHint(lesson, new BoardEngine(lesson).getSnapshot(), { from: from!, to: to! })?.message).toBe(hint.message);
  });

  it('counts cracked goal obstacles, so a hint-following player clears every barrier', () => {
    // Two Bombs and four 2-layer barriers: the Bomb+Bomb combo cracks three, one Bomb alone breaks two and
    // leaves two untouched that no later hint would aim at without credit for cracking them.
    const daily = dailyVariants.find(({ id }) => id === 'garden-daily-v1-9')!;
    const engine = new BoardEngine(daily);
    expect(bestHint(engine, daily)!.message).toBe('Swipe the two Bombs together for a combo.');
    while (engine.getSnapshot().phase === 'WAITING_FOR_INPUT') {
      const hint = bestHint(engine, daily)!;
      expect(engine.dispatch({ type: 'swap', from: hint.from, to: hint.to }).accepted).toBe(true);
    }
    expect(engine.getSnapshot().phase).toBe('VICTORY');
  });

  it('takes a move that wins the level over a Bomb that only cracks thick obstacles', () => {
    const board = Array.from({ length: 8 }, (_, row) => Array.from({ length: 8 }, (_, col): StartingCell =>
      GEM_COLORS[(row + 2 * col) % GEM_COLORS.length]!));
    // Swapping (6,2) with (7,2) lines up three Ruby Hearts on row 7 next to the last 1-layer vine.
    board[7]![0] = 'ruby'; board[7]![1] = 'ruby'; board[6]![2] = 'ruby'; board[7]![2] = 'gold';
    // A Bomb with three 2-layer vines in its reach: cracking them is worth less than finishing the goal.
    board[1]![6] = { color: 'gold', special: 'bomb' };
    const definition: LevelDefinition = {
      id: 'hint-credit', worldId: 'test', name: 'Hint credit', rows: 8, cols: 8, seed: 7, moves: 20,
      colors: [...GEM_COLORS], starThresholds: [200, 600, 1000], startingBoard: board,
      objectives: [{ kind: 'destroy', obstacle: 'vines', target: 1 }],
      obstacles: [
        { row: 7, col: 0, kind: 'vines', hp: 1 },
        { row: 0, col: 6, kind: 'vines' }, { row: 0, col: 7, kind: 'vines' }, { row: 2, col: 7, kind: 'vines' },
      ],
    };
    const engine = new BoardEngine(definition);
    const hint = bestHint(engine, definition)!;
    expect(engine.dispatch({ type: 'swap', from: hint.from, to: hint.to }).snapshot.phase).toBe('VICTORY');
  });
});
