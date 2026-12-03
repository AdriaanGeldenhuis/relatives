import { DIRECTIONS, GEM_COLORS, OBSTACLES, SPECIALS } from '../core/types';
import { BOOSTER_IDS, defaultSettings, STARTING_GOLD } from './config';
import { UnsupportedSaveVersionError } from './errors';
import type { GameRun, PlayerProfile, RunMode, Settings, TrailJourney } from './types';

export const RUN_MODES: readonly RunMode[] = ['campaign', 'daily', 'expedition', 'trail'];

export function createPlayerProfile(now = new Date().toISOString()): PlayerProfile {
  return {
    schemaVersion: 3,
    revision: 0,
    gold: STARTING_GOLD,
    stars: 0,
    lifetimeStars: 0,
    unlockedLevel: 1,
    levels: {},
    daily: {},
    expeditions: {},
    trail: { active: null, records: [] },
    runs: {},
    inventory: { hammer: 1, cross: 1, swap: 1, shuffle: 1, rainbow: 1 },
    restored: [],
    settings: defaultSettings(),
    achievements: {},
    cosmetics: ['lumi'],
    selectedCosmetic: 'lumi',
    dailyReward: { lastDate: null, currentStreak: 0, bestStreak: 0, daysClaimed: 0 },
    claimedRewards: {},
    ledger: [{
      id: 'player-grant', reason: 'Starting supplies', recordedAt: now, gold: STARTING_GOLD, stars: 0,
      boosters: { hammer: 1, cross: 1, swap: 1, shuffle: 1, rainbow: 1 },
    }],
  };
}

export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function integer(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

export function identifier(value: unknown): value is string {
  return typeof value === 'string'
    && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(value)
    && !Object.hasOwn(Object.prototype, value)
    && value !== 'prototype';
}

function transactionKey(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(value) && !Object.hasOwn(Object.prototype, value);
}

export function utcDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function timestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function dictionary(value: unknown, validKey: (key: string) => boolean, validEntry: (entry: unknown) => boolean): boolean {
  return object(value) && Object.entries(value).every(([key, entry]) => validKey(key) && validEntry(entry));
}

export function validSettings(settings: unknown): settings is Settings {
  return object(settings)
    && typeof settings.music === 'boolean'
    && typeof settings.sound === 'boolean'
    && integer(settings.musicVolume, 0, 100)
    && integer(settings.soundVolume, 0, 100)
    && typeof settings.haptics === 'boolean'
    && typeof settings.reducedMotion === 'boolean'
    && typeof settings.reducedFlashing === 'boolean'
    && (settings.quality === 'high' || settings.quality === 'low')
    && typeof settings.trackStreaks === 'boolean';
}

function stableSnapshot(value: unknown): boolean {
  if (!object(value) || value.schemaVersion !== 1 || !identifier(value.levelId)
    || !['WAITING_FOR_INPUT', 'PAUSED', 'VICTORY', 'DEFEAT'].includes(String(value.phase))
    || !integer(value.movesRemaining) || !integer(value.score) || !integer(value.energy)
    || !integer(value.seed, 0, 0xFFFFFFFF) || !integer(value.rngState, 0, 0xFFFFFFFF)
    || !integer(value.nextTileId) || !integer(value.turn) || !integer(value.continuations)
    || (value.queuedShift !== null && !DIRECTIONS.some(direction => direction === value.queuedShift))
    || !Array.isArray(value.objectives) || !Array.isArray(value.obstacles)
    || !Array.isArray(value.board) || value.board.length === 0 || !Array.isArray(value.board[0])) return false;

  const width = value.board[0].length;
  const height = value.board.length;
  const nextTileId = value.nextTileId;
  const tileIds = new Set<number>();
  return width > 0
    && value.board.every(row => Array.isArray(row) && row.length === width && row.every(tile => {
      if (tile === null) return true;
      if (!object(tile) || !integer(tile.id, 0, nextTileId - 1) || tileIds.has(tile.id)) return false;
      tileIds.add(tile.id);
      return (tile.kind === 'gem' && GEM_COLORS.some(color => tile.color === color)
        && (tile.special === undefined || SPECIALS.some(special => tile.special === special)))
        || (tile.kind === 'object' && identifier(tile.objectId));
    }))
    && value.obstacles.every(obstacle => object(obstacle) && integer(obstacle.row, 0, height - 1)
      && integer(obstacle.col, 0, width - 1) && integer(obstacle.hp, 1)
      && OBSTACLES.some(kind => kind === obstacle.kind)
      && (obstacle.rescueId === undefined || identifier(obstacle.rescueId)))
    && value.objectives.every(objective => {
      if (!object(objective) || !object(objective.definition) || !integer(objective.progress)) return false;
      const { definition } = objective;
      if (!integer(definition.target, 1)) return false;
      switch (definition.kind) {
        case 'collect': return GEM_COLORS.some(color => color === definition.color);
        case 'destroy': return definition.obstacle === undefined || OBSTACLES.some(kind => kind === definition.obstacle);
        case 'activate': return definition.special === undefined || definition.special === 'lightning' || SPECIALS.some(special => special === definition.special);
        case 'rescue':
        case 'deliver': return definition.objectId === undefined || identifier(definition.objectId);
        case 'score': return true;
        default: return false;
      }
    });
}

export function validRun(run: unknown, expectedMode?: string): run is GameRun {
  if (!object(run) || !identifier(run.id) || !identifier(run.levelId)
    || !(typeof run.mode === 'string' && RUN_MODES.some(mode => mode === run.mode))
    || (expectedMode !== undefined && run.mode !== expectedMode)
    || (!identifier(run.contentVersion) && !integer(run.contentVersion, 1))
    || (run.rulesVersion !== undefined && !integer(run.rulesVersion, 1))
    || !object(run.snapshot) || run.snapshot.levelId !== run.levelId || !stableSnapshot(run.snapshot)
    || (run.extended !== undefined && typeof run.extended !== 'boolean')
    || (run.statistics !== undefined && (!object(run.statistics) || !Object.values(run.statistics).every(value => integer(value))))) return false;

  if (run.mode === 'daily') return utcDay(run.dailyDate);
  if (run.mode === 'expedition') {
    return identifier(run.routeId) && integer(run.boardIndex ?? 0, 0, 2) && integer(run.routeScore ?? 0) && integer(run.routeMoves ?? 0);
  }
  if (run.mode === 'trail') return identifier(run.trailId) && integer(run.trailStage, 1);
  return true;
}

function validTrailJourney(value: unknown): value is Record<string, unknown> & TrailJourney {
  return object(value) && identifier(value.id) && integer(value.version, 1) && integer(value.seed, 0, 0xffffffff)
    && integer(value.stagesCleared) && integer(value.score) && Array.isArray(value.path) && value.path.every(identifier)
    && value.path.length >= value.stagesCleared && value.path.length <= value.stagesCleared + 1;
}

function validTrail(value: unknown, run: unknown): boolean {
  if (!object(value) || !Array.isArray(value.records) || !value.records.every(record => validTrailJourney(record)
    && record.path.length === record.stagesCleared + 1 && timestamp(record.endedAt))) return false;
  const { active } = value;
  if (active === null) return run === undefined;
  if (!validTrailJourney(active)) return false;
  if (run === undefined) return active.path.length === active.stagesCleared;
  return validRun(run, 'trail') && run.trailId === active.id && run.contentVersion === active.version
    && run.trailStage === active.stagesCleared + 1 && active.path.length === run.trailStage
    && run.levelId === active.path.at(-1);
}

function isProfile(value: Record<string, unknown>): value is Record<string, unknown> & PlayerProfile {
  return value.schemaVersion === 3
    && integer(value.revision) && integer(value.gold) && integer(value.lifetimeStars) && integer(value.stars, 0, value.lifetimeStars)
    && integer(value.unlockedLevel, 1)
    && dictionary(value.levels, identifier, entry => object(entry) && integer(entry.index, 1)
      && integer(entry.bestScore) && integer(entry.stars, 1, 3) && typeof entry.mastered === 'boolean' && timestamp(entry.completedAt))
    && dictionary(value.daily, utcDay, entry => object(entry) && integer(entry.bestScore)
      && typeof entry.completed === 'boolean' && timestamp(entry.playedAt))
    && dictionary(value.expeditions, identifier, entry => object(entry) && integer(entry.bestScore)
      && integer(entry.bestMoves) && integer(entry.clears, 1))
    && object(value.runs) && Object.entries(value.runs).every(([mode, run]) => validRun(run, mode))
    && validTrail(value.trail, value.runs.trail)
    && object(value.inventory) && BOOSTER_IDS.every(booster => integer((value.inventory as Record<string, unknown>)[booster]))
    && Array.isArray(value.restored) && value.restored.every(identifier) && new Set(value.restored).size === value.restored.length
    && validSettings(value.settings)
    && dictionary(value.achievements, identifier, entry => object(entry) && timestamp(entry.unlockedAt) && typeof entry.claimed === 'boolean')
    && Array.isArray(value.cosmetics) && value.cosmetics.every(identifier) && identifier(value.selectedCosmetic)
    && value.cosmetics.includes(value.selectedCosmetic)
    && object(value.dailyReward) && (value.dailyReward.lastDate === null || utcDay(value.dailyReward.lastDate))
    && integer(value.dailyReward.currentStreak) && integer(value.dailyReward.bestStreak, value.dailyReward.currentStreak)
    && integer(value.dailyReward.daysClaimed)
    && dictionary(value.claimedRewards, transactionKey, timestamp)
    && Array.isArray(value.ledger) && value.ledger.every(entry => object(entry) && identifier(entry.id)
      && typeof entry.reason === 'string' && timestamp(entry.recordedAt)
      && integer(entry.gold, Number.MIN_SAFE_INTEGER) && integer(entry.stars, Number.MIN_SAFE_INTEGER)
      && dictionary(entry.boosters, key => BOOSTER_IDS.some(booster => booster === key), count => integer(count, Number.MIN_SAFE_INTEGER)));
}

/** Revision three adds the Endless Trail checkpoint, records, and audio volumes. */
export function decodeProfile(raw: unknown): PlayerProfile | null {
  if (!object(raw)) return null;
  if (integer(raw.schemaVersion, 4)) throw new UnsupportedSaveVersionError(raw.schemaVersion);
  if (isProfile(raw)) return raw;
  if (raw.schemaVersion === 2) {
    if (!object(raw.settings)) return null;
    const { musicVolume, soundVolume } = defaultSettings();
    const migrated = {
      ...raw,
      schemaVersion: 3,
      trail: { active: null, records: [] },
      settings: { musicVolume, soundVolume, ...raw.settings },
    };
    return isProfile(migrated) ? migrated : null;
  }
  if (raw.schemaVersion !== 1 || !integer(raw.revision) || !integer(raw.gold) || !integer(raw.stars) || !object(raw.inventory)) return null;

  const defaults = createPlayerProfile();
  const dailyReward = { ...defaults.dailyReward, ...(object(raw.dailyReward) ? raw.dailyReward : {}) };
  const claimedRewards = { ...(object(raw.claimedRewards) ? raw.claimedRewards : {}) };
  if (utcDay(dailyReward.lastDate) && !Object.hasOwn(claimedRewards, `visit:${dailyReward.lastDate}`)) {
    claimedRewards[`visit:${dailyReward.lastDate}`] = `${dailyReward.lastDate}T00:00:00.000Z`;
  }
  const firstCosmetic = Array.isArray(raw.cosmetics) ? raw.cosmetics[0] : undefined;
  const migrated: Record<string, unknown> = {
    ...defaults,
    ...raw,
    schemaVersion: 3,
    lifetimeStars: raw.lifetimeStars ?? raw.stars,
    settings: { ...defaults.settings, ...(object(raw.settings) ? raw.settings : {}) },
    selectedCosmetic: raw.selectedCosmetic ?? firstCosmetic ?? defaults.selectedCosmetic,
    dailyReward,
    claimedRewards,
    ledger: raw.ledger ?? [],
  };
  return isProfile(migrated) ? migrated : null;
}
