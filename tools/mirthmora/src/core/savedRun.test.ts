import { describe, expect, it } from 'vitest';
import { campaignLevels } from '../levels';
import type { GameRun } from '../storage';
import { savedChallenge } from '../ui/runs';
import { BoardEngine } from './BoardEngine';
import { detectMatches } from './MatchDetector';
import { RULES_VERSION } from './types';
import type { BoardSnapshot } from './types';
import saved from './fixtures/saved-run-19985a9.json';

// An in-progress save written by the 19985a9 engine: forest-30 after four moves, with a row Arrow at (1, 1)
// and a queued Left Realm Shift. Saves keep board snapshots, not action logs, so it must continue as it is.
const run = saved as unknown as GameRun;

describe('a run saved before swipe-to-fire', () => {
  it('is still offered and loads unchanged', () => {
    expect(RULES_VERSION).toBe(1);
    const challenge = savedChallenge(run);
    expect(challenge?.mode).toBe('campaign');
    expect(challenge?.level.id).toBe('forest-30');
    const engine = new BoardEngine(challenge!.level, run.snapshot);
    expect(engine.getSnapshot()).toEqual(run.snapshot);
    expect(run.snapshot.queuedShift).toBe('left');
  });

  it('continues with the new rules: the saved Arrow fires when swiped and spends the queued shift', () => {
    const level = campaignLevels.find(({ id }) => id === run.levelId)!;
    const engine = new BoardEngine(level, run.snapshot);
    const arrow = { row: 1, col: 1 };
    const below = { row: 2, col: 1 };
    expect(engine.legalSwaps()).toContainEqual({ from: arrow, to: below });
    const fired = engine.dispatch({ type: 'swap', from: arrow, to: below });
    expect(fired.accepted).toBe(true);
    expect(fired.events).toContainEqual({ type: 'shift', direction: 'left' });
    expect(fired.events.find(({ type }) => type === 'effect')).toMatchObject({ at: below, special: 'lightning-row' });
    expect(fired.snapshot.movesRemaining).toBe(run.snapshot.movesRemaining - 1);
    expect(fired.snapshot.queuedShift).toBeNull();

    const play = (snapshot: BoardSnapshot) => {
      const game = new BoardEngine(level, snapshot);
      const results = [];
      while (game.getSnapshot().phase === 'WAITING_FOR_INPUT' && results.length < 12) {
        const result = game.dispatch({ type: 'swap', ...game.legalSwaps()[0]! });
        expect(result.accepted).toBe(true);
        expect(detectMatches(result.snapshot.board).cells).toEqual([]);
        results.push(result);
      }
      return results;
    };
    const continued = play(fired.snapshot);
    expect(continued.length).toBeGreaterThan(0);
    expect(play(fired.snapshot)).toEqual(continued);
  });
});
