import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, test } from 'vitest';
import { BoardEngine } from '../core/BoardEngine';
import { GEM_COLORS, RULES_VERSION } from '../core/types';
import type { BoardSnapshot, LevelDefinition } from '../core/types';
import {
  BOOSTERS, createPlayerProfile, DAILY_REWARD_GOLD, EXTRA_MOVES_PRICE, openPlayerStore, ProfileConflictError,
  STARTING_GOLD, UnsupportedSaveVersionError,
} from './index';
import type { GameRun, PlayerCommand, PlayerProfile, PlayerStore } from './index';

const NOW = '2026-12-02T18:00:00.000Z';

function browser() {
  const indexedDB = new IDBFactory();
  const open = () => openPlayerStore({ indexedDB, databaseName: 'test-mirthmora', now: () => NOW });
  async function writeRaw(key: string, value: unknown): Promise<void> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('test-mirthmora');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('player', 'readwrite');
        tx.objectStore('player').put(value, key);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }
  return { open, writeRaw };
}

function firstClear(stars = 1, overrides: Partial<Extract<PlayerCommand, { type: 'finishCampaign' }>> = {}) {
  return { type: 'finishCampaign', level: 1, levelId: 'forest-01', score: 300, stars, rewardGold: 20, ...overrides } as const;
}

async function commit(store: PlayerStore, command: PlayerCommand): Promise<PlayerProfile> {
  const { profile } = await store.read();
  return store.update(profile.revision, command);
}

function board(overrides: Partial<BoardSnapshot> = {}): BoardSnapshot {
  return {
    schemaVersion: 1, levelId: 'forest-01', seed: 245, phase: 'WAITING_FOR_INPUT', board: [[{ kind: 'gem', id: 1, color: 'ruby' }]],
    obstacles: [], objectives: [{ definition: { kind: 'collect', color: 'ruby', target: 6 }, progress: 1 }],
    movesRemaining: 9, score: 10, energy: 2, queuedShift: null, rngState: 15, nextTileId: 2, turn: 0, continuations: 0,
    ...overrides,
  };
}

function campaignRun(snapshot = board()): GameRun {
  return { id: 'run-01', mode: 'campaign', levelId: snapshot.levelId, contentVersion: 1, snapshot };
}

describe('IndexedDB save and economy', () => {
  test('persists settings and starting grant across reopened sessions', async () => {
    const { open } = browser();
    const first = await open();
    await commit(first, { type: 'settings', settings: { music: false, quality: 'low' } });
    first.close();
    const second = await open();
    const { profile } = await second.read();
    expect(profile.settings).toMatchObject({ music: false, quality: 'low' });
    expect(profile.inventory.hammer).toBe(1);
    expect(profile.gold).toBe(STARTING_GOLD);
    expect(profile.ledger).toHaveLength(1);
    second.close();
  });

  test('serializes concurrent reward claims and awards only improvement on replay', async () => {
    const { open } = browser();
    const first = await open();
    const second = await open();
    const results = await Promise.allSettled([first.update(0, firstClear()), second.update(0, firstClear())]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: expect.any(ProfileConflictError) });

    await commit(second, firstClear());
    const improved = await commit(first, firstClear(3, { score: 940, mastered: true }));
    expect(improved.gold).toBe(STARTING_GOLD + 20);
    expect(improved.stars).toBe(3);
    expect(improved.lifetimeStars).toBe(3);
    expect(improved.levels['forest-01']).toMatchObject({ bestScore: 940, stars: 3, mastered: true });
    expect(improved.ledger.map(entry => entry.gold)).toEqual([STARTING_GOLD, 20, 0]);
    first.close();
    second.close();
  });

  test('restoration spends Stars once and achievement chests grant stated contents once', async () => {
    const store = await browser().open();
    await expect(commit(store, { type: 'restoreLandmark', id: 'lantern', levelRequired: 1, cost: 3 })).rejects.toThrow('Complete level 1');
    await commit(store, firstClear(3));
    const restore = { type: 'restoreLandmark', id: 'lantern', levelRequired: 1, cost: 3 } as const;
    await commit(store, restore);
    const restored = await commit(store, restore);
    expect(restored.stars).toBe(0);
    expect(restored.lifetimeStars).toBe(3);
    expect(restored.cosmetics).toContain('lumi-firefly');
    const claim = { type: 'claimAchievement', id: 'forest-friend' } as const;
    await commit(store, claim);
    const rewarded = await commit(store, claim);
    expect(rewarded.inventory.hammer).toBe(2);
    expect(rewarded.gold).toBe(STARTING_GOLD + 20 + 40);
    store.close();
  });

  test('commits accepted boosters atomically and aborts invalid or unaffordable purchases', async () => {
    const { open } = browser();
    const store = await open();
    const run = campaignRun();
    await commit(store, { type: 'saveRun', run });
    await expect(commit(store, { type: 'saveRun', run, consumeBooster: 'hammer' })).rejects.toThrow('valid target');
    const newRun = campaignRun(board({ score: 20, turn: 1, rngState: 65 }));
    await commit(store, { type: 'saveRun', run: newRun, consumeBooster: 'hammer' });
    const restored = await (await open()).read();
    expect(restored.profile.inventory.hammer).toBe(0);
    expect(restored.profile.runs.campaign?.snapshot).toEqual(newRun.snapshot);

    for (let purchase = 0; purchase < 3; purchase++) await commit(store, { type: 'buyBooster', booster: 'rainbow' });
    await expect(commit(store, { type: 'buyBooster', booster: 'rainbow' })).rejects.toThrow('more Gold');
    const { profile } = await store.read();
    expect(profile.gold).toBe(STARTING_GOLD - 3 * BOOSTERS.rainbow.price);
    expect(profile.inventory.rainbow).toBe(4);
    store.close();
  });

  test('charges exactly once for accepted extra moves', async () => {
    const store = await browser().open();
    await commit(store, { type: 'saveRun', run: campaignRun(board({ phase: 'DEFEAT', movesRemaining: 0 })) });
    const continuation = {
      type: 'saveRun', run: campaignRun(board({ movesRemaining: 5, continuations: 1 })), purchaseExtraMoves: true,
    } as const;
    await commit(store, continuation);
    await expect(commit(store, continuation)).rejects.toThrow('available once');
    const { profile } = await store.read();
    expect(profile.gold).toBe(STARTING_GOLD - EXTRA_MOVES_PRICE);
    expect(profile.runs.campaign).toMatchObject({ extended: true, snapshot: { movesRemaining: 5, continuations: 1 } });
    store.close();
  });

  test('checks dates, maintains the daily archive, and preserves earned streak rewards', async () => {
    const store = await browser().open();
    await commit(store, { type: 'settings', settings: { trackStreaks: true } });
    const dates = ['2026-11-28', '2026-11-29', '2026-12-02', '2026-11-28'];
    for (const date of dates) await commit(store, { type: 'claimDailyReward', date });
    const date = dates[2]!;
    const daily = { type: 'finishDaily', date, score: 100, rewardGold: 50 } as const;
    await commit(store, daily);
    const result = await commit(store, { ...daily, score: 210 });
    expect(result.dailyReward).toMatchObject({ daysClaimed: 3, currentStreak: 1, bestStreak: 2 });
    expect(result.daily[date]).toMatchObject({ completed: true, bestScore: 210 });
    expect(result.gold).toBe(STARTING_GOLD + DAILY_REWARD_GOLD * 3 + 50);
    await expect(commit(store, { type: 'claimDailyReward', date: '2026-02-31' })).rejects.toThrow('date');
    store.close();
  });

  test('verifies an Expedition run result once and stores the suggested tiebreak', async () => {
    const store = await browser().open();
    const run: GameRun = { ...campaignRun(board({ phase: 'VICTORY' })), id: 'route-run-01', mode: 'expedition', routeId: 'route-01', boardIndex: 2 };
    await commit(store, { type: 'saveRun', run });
    const command = { type: 'finishExpedition', runId: run.id, routeId: run.routeId!, score: 1337, movesRemaining: 8 } as const;
    await commit(store, command);
    await commit(store, command);
    const score = await commit(store, { ...command, runId: undefined, movesRemaining: 9 });
    expect(score.expeditions['route-01']).toEqual({ bestScore: 1337, bestMoves: 9, clears: 2 });
    expect(score.gold).toBe(STARTING_GOLD);
    store.close();
  });

  test('settles only a matching stable engine victory after reopening', async () => {
    const { open } = browser();
    const store = await open();
    const level: LevelDefinition = {
      id: 'forest-01', worldId: 'forest', name: 'Trial', rows: 3, cols: 3, seed: 16,
      moves: 1, colors: [...GEM_COLORS], objectives: [{ kind: 'score', target: 10 }], starThresholds: [0, 100, 200],
    };
    const engine = new BoardEngine(level);
    const start = campaignRun(engine.getSnapshot());
    await commit(store, { type: 'saveRun', run: start });
    await expect(commit(store, firstClear(1, { runId: start.id }))).rejects.toThrow('matching saved victory');
    const swap = engine.legalSwaps()[0]!;
    const result = engine.dispatch({ type: 'swap', ...swap });
    expect(result.snapshot.phase).toBe('VICTORY');
    await commit(store, { type: 'saveRun', run: campaignRun(result.snapshot) });
    store.close();

    const resumed = await open();
    const snapshot = (await resumed.read()).profile.runs.campaign;
    expect(snapshot?.rulesVersion).toBe(RULES_VERSION);
    expect(new BoardEngine(level, snapshot?.snapshot).getSnapshot()).toEqual(result.snapshot);
    const reward = firstClear(1, { runId: start.id, score: result.snapshot.score });
    const settled = await commit(resumed, reward);
    expect(settled.runs.campaign).toBeUndefined();
    expect(settled.gold).toBe(STARTING_GOLD + 20);
    expect(await commit(resumed, reward)).toEqual(settled);
    resumed.close();
  });

  test('quarantines a corrupt primary and recovers the last valid checkpoint', async () => {
    const { open, writeRaw } = browser();
    const store = await open();
    const previous = await commit(store, firstClear(2));
    await commit(store, { type: 'settings', settings: { music: false } });
    await writeRaw('primary', { ...previous, gold: -3 });
    const repaired = await store.read();
    expect(repaired).toEqual({ profile: previous, recovered: true });
    expect(await store.read()).toEqual({ profile: previous, recovered: false });
    store.close();
  });

  test('migrates legacy profiles without a second starting grant and preserves newer saves', async () => {
    const { open, writeRaw } = browser();
    const store = await open();
    await store.read();
    await writeRaw('primary', {
      schemaVersion: 1, revision: 4, gold: 370, stars: 1, inventory: createPlayerProfile(NOW).inventory,
      dailyReward: { lastDate: '2026-12-02' },
    });
    const { profile } = await store.read();
    expect(profile).toMatchObject({ schemaVersion: 2, gold: 370, lifetimeStars: 1, revision: 4, ledger: [] });
    expect(await commit(store, { type: 'claimDailyReward', date: '2026-12-02' })).toEqual(profile);
    await writeRaw('primary', { schemaVersion: 99, gold: 5 });
    await expect(store.read()).rejects.toBeInstanceOf(UnsupportedSaveVersionError);
    await expect(store.read()).rejects.toBeInstanceOf(UnsupportedSaveVersionError);
    store.close();
  });
});
