import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { campaignLevels } from '../levels';
import type { GameRun } from '../storage';
import { savedChallenge } from '../ui/runs';
import { BoardEngine } from './BoardEngine';
import { detectMatches } from './MatchDetector';
import { RULES_VERSION } from './types';
import type { BoardEvent, BoardSnapshot, GameAction } from './types';
import saved from './fixtures/saved-run-19985a9.json';
import savedMidLevel from './fixtures/saved-run-2457661-ocean-61.json';
import savedWin from './fixtures/saved-run-2457661-victory.json';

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

// Saves written by the 2457661 engine, before the Phase 3 finale: forest-30 already won with 15 moves left (its
// published replay's final board), and ocean-61 one move before its replay wins, with that move and a digest of
// what the old engine did with it.
const won = savedWin as unknown as GameRun;
const { nextAction, wonBefore, ...midLevel } = savedMidLevel as unknown as GameRun & {
  nextAction: GameAction;
  wonBefore: { eventsHash: string; score: number; movesRemaining: number };
};
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

describe('runs saved before the Phase 3 finale', () => {
  it('loads a won run unchanged and plays no finale for it', () => {
    expect(digest(won.snapshot)).toBe('5ca6c915ab5422468bbd63ea9c009b770dc7ca03bb28159ff274d4b1bc356e43');
    expect(won.snapshot).toMatchObject({ phase: 'VICTORY', movesRemaining: 15, score: 16450 });
    const challenge = savedChallenge(won);
    expect(challenge?.level.id).toBe('forest-30');
    const engine = new BoardEngine(challenge!.level, won.snapshot);
    expect(engine.getSnapshot()).toEqual(won.snapshot);
    for (const action of [{ type: 'swap', ...engine.legalSwaps()[0]! }, { type: 'continue' }, { type: 'pause' }] as GameAction[]) {
      expect(engine.dispatch(action)).toMatchObject({ accepted: false, reason: 'wrong-phase', events: [] });
    }
    expect(engine.getSnapshot()).toEqual(won.snapshot);
  });

  it('plays the finale when a run saved mid-level wins, after exactly the win the old engine played', () => {
    const challenge = savedChallenge(midLevel);
    expect(challenge?.level.id).toBe('ocean-61');
    const level = challenge!.level;
    expect(level.normalGravity).toBe('right');
    expect(level.exits?.length).toBeGreaterThan(0);
    const engine = new BoardEngine(level, midLevel.snapshot);
    expect(engine.getSnapshot()).toEqual(midLevel.snapshot);
    const result = engine.dispatch(nextAction);
    expect(result.snapshot.phase).toBe('VICTORY');
    expect(result.snapshot.movesRemaining).toBe(wonBefore.movesRemaining);
    const at = result.events.findIndex(({ type }) => type === 'finale');
    const finale = result.events[at] as Extract<BoardEvent, { type: 'finale' }>;
    expect(finale.movesLeft).toBe(12);
    expect(finale.launches).toHaveLength(12);
    // Up to the finale, the win is exactly the one the old engine played; the finale only adds score.
    expect(digest([...result.events.slice(0, at), { type: 'phase', phase: 'VICTORY' }])).toBe(wonBefore.eventsHash);
    const plain = new BoardEngine(level, midLevel.snapshot, { finale: false }).dispatch(nextAction);
    expect(digest(plain.events)).toBe(wonBefore.eventsHash);
    expect(plain.snapshot.score).toBe(wonBefore.score);
    expect(result.snapshot.score).toBeGreaterThan(wonBefore.score);
    expect(result.snapshot.objectives).toEqual(plain.snapshot.objectives);
    expect(result.events.slice(at).filter((event) => event.type === 'refill').every((event) => event.direction === 'right')).toBe(true);
    expect(result.events.at(-1)).toEqual({ type: 'phase', phase: 'VICTORY' });
  });
});
