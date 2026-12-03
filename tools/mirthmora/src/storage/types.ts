import type { BoardSnapshot, Booster } from '../core/types';
import type { TrailPath } from '../levels/trail';

export type BoosterId = Booster;

export type RunMode = 'campaign' | 'daily' | 'expedition' | 'trail';

export interface Settings {
  music: boolean;
  sound: boolean;
  musicVolume: number;
  soundVolume: number;
  haptics: boolean;
  reducedMotion: boolean;
  reducedFlashing: boolean;
  quality: 'high' | 'low';
  trackStreaks: boolean;
}

export interface RunStatistics {
  movesSpent?: number;
  realmShifts?: number;
  specialCombos?: number;
  boostersUsed?: number;
  shiftRescues?: number;
}

export interface GameRun {
  id: string;
  mode: RunMode;
  levelId: string;
  contentVersion: string | number;
  rulesVersion?: number;
  snapshot: BoardSnapshot;
  dailyDate?: string;
  routeId?: string;
  boardIndex?: number;
  routeScore?: number;
  routeMoves?: number;
  trailId?: string;
  trailStage?: number;
  extended?: boolean;
  statistics?: RunStatistics;
}

export interface LevelProgress {
  index: number;
  bestScore: number;
  stars: number;
  mastered: boolean;
  completedAt: string;
}

export interface DailyProgress {
  bestScore: number;
  completed: boolean;
  playedAt: string;
}

export interface ExpeditionProgress {
  bestScore: number;
  bestMoves: number;
  clears: number;
}

export interface TrailJourney extends TrailPath {
  id: string;
  score: number;
}

export interface TrailRecord extends TrailJourney {
  endedAt: string;
}

export interface TrailProgress {
  active: TrailJourney | null;
  records: TrailRecord[];
}

export interface DailyRewardProgress {
  lastDate: string | null;
  currentStreak: number;
  bestStreak: number;
  daysClaimed: number;
}

export interface AchievementProgress {
  unlockedAt: string;
  claimed: boolean;
}

export interface EconomyEntry {
  id: string;
  reason: string;
  recordedAt: string;
  gold: number;
  stars: number;
  boosters: Partial<Record<BoosterId, number>>;
}

export interface PlayerProfile {
  schemaVersion: 3;
  revision: number;
  gold: number;
  stars: number;
  lifetimeStars: number;
  unlockedLevel: number;
  levels: Record<string, LevelProgress>;
  daily: Record<string, DailyProgress>;
  expeditions: Record<string, ExpeditionProgress>;
  trail: TrailProgress;
  runs: Partial<Record<RunMode, GameRun>>;
  inventory: Record<BoosterId, number>;
  restored: string[];
  settings: Settings;
  achievements: Record<string, AchievementProgress>;
  cosmetics: string[];
  selectedCosmetic: string;
  dailyReward: DailyRewardProgress;
  claimedRewards: Record<string, string>;
  ledger: EconomyEntry[];
}

export type PlayerCommand =
  | { type: 'saveRun'; run: GameRun; consumeBooster?: BoosterId; purchaseExtraMoves?: boolean }
  | { type: 'startTrail'; id: string; seed: number }
  | { type: 'chooseTrailBoard'; trailId: string; levelId: string }
  | { type: 'discardRun'; mode: RunMode; runId: string }
  | { type: 'finishCampaign'; runId?: string; level: number; levelId: string; score: number; stars: number; rewardGold: number; mastered?: boolean }
  | { type: 'finishDaily'; runId?: string; date: string; score: number; rewardGold: number }
  | { type: 'finishExpedition'; runId?: string; routeId: string; score: number; movesRemaining: number }
  | { type: 'buyBooster'; booster: BoosterId }
  | { type: 'restoreLandmark'; id: string; levelRequired: number; cost: number }
  | { type: 'claimDailyReward'; date: string }
  | { type: 'claimAchievement'; id: string }
  | { type: 'selectCosmetic'; id: string }
  | { type: 'settings'; settings: Partial<Settings> };

export interface PlayerStore {
  read(): Promise<{ profile: PlayerProfile; recovered: boolean }>;
  update(expectedRevision: number, command: PlayerCommand): Promise<PlayerProfile>;
  close(): void;
}
