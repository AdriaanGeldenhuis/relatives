import { describe, expect, it } from 'vitest';
import { BoardEngine } from '../core/BoardEngine';
import { GEM_COLORS } from '../core/types';
import type { LevelDefinition, ObjectiveDefinition, ObstaclePlacement, Special, StartingCell } from '../core/types';
import { getCampaignLevel } from '../levels';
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
