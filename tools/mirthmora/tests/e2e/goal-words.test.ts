// Unit tests for the goal words the game screen shows. They run under vitest (npm test), not Playwright: screens.ts reaches
// the level packs through JSON imports, which Playwright's loader cannot import.
import { describe, expect, it } from 'vitest';
import type { ObjectiveDefinition, ObjectiveProgress } from '../../src/core/types';
import { defeatSummary, goalLeft, goalSentence, startGoals } from '../../src/ui/screens';

const progress = (definition: ObjectiveDefinition, done = 0): ObjectiveProgress => ({ definition, progress: done });

describe('goal sentences', () => {
  it('names each goal in plain words, singular and plural', () => {
    expect(goalSentence({ kind: 'collect', color: 'ruby', target: 9 })).toBe('Collect 9 Ruby Hearts');
    expect(goalSentence({ kind: 'collect', color: 'emerald', target: 1 })).toBe('Collect 1 Emerald Leaf');
    expect(goalSentence({ kind: 'collect', color: 'emerald', target: 12 })).toBe('Collect 12 Emerald Leaves');
    expect(goalSentence({ kind: 'destroy', obstacle: 'ice', target: 3 })).toBe('Break 3 Ice');
    expect(goalSentence({ kind: 'destroy', obstacle: 'crate', target: 1 })).toBe('Break 1 Crate');
    expect(goalSentence({ kind: 'destroy', obstacle: 'treasure', target: 2 })).toBe('Open 2 Treasure Boxes');
    expect(goalSentence({ kind: 'destroy', obstacle: 'vines', target: 4 })).toBe('Clear 4 Magical Vines');
    expect(goalSentence({ kind: 'destroy', target: 5 })).toBe('Break 5 Obstacles');
    expect(goalSentence({ kind: 'activate', special: 'lightning', target: 1 })).toBe('Fire 1 Arrow');
    expect(goalSentence({ kind: 'activate', special: 'butterfly', target: 2 })).toBe('Send 2 Butterflies');
    expect(goalSentence({ kind: 'activate', special: 'bomb', target: 1 })).toBe('Set off 1 Bomb');
    expect(goalSentence({ kind: 'activate', target: 3 })).toBe('Fire 3 specials');
    expect(goalSentence({ kind: 'score', target: 9900 })).toBe(`Score ${(9900).toLocaleString()} points`);
    expect(goalSentence({ kind: 'rescue', target: 1 })).toBe('Free the creature');
    expect(goalSentence({ kind: 'rescue', target: 2 })).toBe('Free 2 creatures');
    expect(goalSentence({ kind: 'rescue', objectId: 'fern-moth', target: 1 })).toBe('Free the Fern Moth');
    expect(goalSentence({ kind: 'deliver', objectId: 'lantern-sprite', target: 1 })).toBe('Guide the Lantern Sprite to an exit');
    expect(goalSentence({ kind: 'deliver', target: 1 })).toBe('Guide the creature to an exit');
    expect(goalSentence({ kind: 'deliver', target: 2 })).toBe('Guide 2 creatures to an exit');
  });

  it('shows what is left of goals a resumed run has started, and skips finished ones', () => {
    const goals = startGoals([
      progress({ kind: 'collect', color: 'ruby', target: 9 }, 5),
      progress({ kind: 'destroy', obstacle: 'ice', target: 3 }, 3),
      progress({ kind: 'activate', special: 'lightning', target: 2 }, 1),
      progress({ kind: 'rescue', target: 2 }, 1),
    ]);
    expect(goals.map(goal => goal.text)).toEqual(['Collect 4 more Ruby Hearts', 'Fire 1 more Arrow', 'Free 1 more creature']);
    expect(goals[0]!.details.color).toBe('ruby');
  });

  it('names what a goal still needs', () => {
    expect(goalLeft({ kind: 'collect', color: 'ruby', target: 9 }, 1)).toBe('1 Ruby Heart');
    expect(goalLeft({ kind: 'destroy', obstacle: 'ice', target: 9 }, 2)).toBe('2 Ice');
    expect(goalLeft({ kind: 'rescue', objectId: 'bridge-owl', target: 1 }, 1)).toBe('the Bridge Owl');
    expect(goalLeft({ kind: 'rescue', target: 3 }, 1)).toBe('1 trapped creature');
    expect(goalLeft({ kind: 'deliver', target: 2 }, 2)).toBe('2 lost creatures');
    expect(goalLeft({ kind: 'score', target: 2400 }, 1)).toBe('1 point');
  });
});

describe('the out-of-moves line', () => {
  it('cheers a near miss on one goal', () => {
    const summary = defeatSummary([progress({ kind: 'collect', color: 'ruby', target: 9 }, 7)]);
    expect(summary).toMatchObject({ near: true, text: 'So close! Only 2 Ruby Hearts to go!' });
  });

  it('lists several goals left, singular and plural', () => {
    expect(defeatSummary([
      progress({ kind: 'collect', color: 'ruby', target: 9 }, 7), progress({ kind: 'destroy', obstacle: 'ice', target: 3 }, 2),
    ]).text).toBe('So close! Only 2 Ruby Hearts and 1 Ice to go!');
    expect(defeatSummary([
      progress({ kind: 'collect', color: 'gold', target: 20 }, 19), progress({ kind: 'activate', special: 'lightning', target: 2 }, 0),
      progress({ kind: 'deliver', objectId: 'lantern-sprite', target: 1 }, 0), progress({ kind: 'score', target: 9900 }, 9900),
    ]).text).toBe('So close! Only 1 Golden Star, 2 Arrows and the Lantern Sprite to go!');
  });

  it('counts a quarter of a big target as close', () => {
    expect(defeatSummary([progress({ kind: 'collect', color: 'sapphire', target: 20 }, 15)]).near).toBe(true);
    expect(defeatSummary([progress({ kind: 'collect', color: 'sapphire', target: 20 }, 14)]).near).toBe(false);
    expect(defeatSummary([progress({ kind: 'score', target: 10_000 }, 7600)]).text).toBe(`So close! Only ${(2400).toLocaleString()} points to go!`);
  });

  it('is calm when any goal is far off', () => {
    const summary = defeatSummary([progress({ kind: 'collect', color: 'ruby', target: 9 }, 8), progress({ kind: 'destroy', obstacle: 'crate', target: 5 }, 1)]);
    expect(summary).toMatchObject({ near: false, text: 'Still to go: 1 Ruby Heart and 4 Crates. Give the puzzle another try with a different approach.' });
    expect(summary.markup).not.toContain('So close');
  });
});
