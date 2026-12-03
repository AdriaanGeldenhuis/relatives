import { describe, expect, test } from 'vitest';
import { BoardEngine } from '../core/BoardEngine';
import { detectMatches } from '../core/MatchDetector';
import { trailBoards, trailChoices, trailVersion } from './trail';
import type { TrailPath } from './trail';

describe('Endless Trail catalog', () => {
  test('publishes 36 standard boards and six authored trials with legal openings', () => {
    expect(trailBoards.filter(board => board.trial)).toHaveLength(6);
    for (const tier of [1, 2, 3]) expect(trailBoards.filter(board => !board.trial && board.tier === tier)).toHaveLength(12);
    expect(new Set(trailBoards.map(({ level }) => level.id)).size).toBe(42);
    for (const { level } of trailBoards) {
      const engine = new BoardEngine(level);
      expect(detectMatches(engine.getSnapshot().board).cells, level.id).toHaveLength(0);
      expect(engine.legalSwaps().length, level.id).toBeGreaterThan(0);
      expect(level.boosters, level.id).toEqual([]);
    }
  });

  test('scales stages, repeats trials every fifth stage, and never offers a recent board', () => {
    for (const seed of [0, 19, 0x9e3779b1, 0xffffffff]) {
      const journey: TrailPath = { version: trailVersion, seed, path: [], stagesCleared: 0 };
      for (let stage = 1; stage <= 250; stage++) {
        const choices = trailChoices(journey);
        expect(trailChoices(structuredClone(journey))).toEqual(choices);
        expect(choices).toHaveLength(2);
        expect(choices[0]!.level.id).not.toBe(choices[1]!.level.id);
        for (const board of choices) {
          expect(journey.path.slice(-8)).not.toContain(board.level.id);
          expect(board.tier).toBe(stage < 5 ? 1 : stage < 10 ? 2 : 3);
          expect(board.trial).toBe(stage % 5 === 0);
        }
        journey.path.push(choices[stage % 2]!.level.id);
        expect(trailChoices(journey)).toEqual([]);
        journey.stagesCleared++;
      }
    }
  });
});
