import { BoardEngine } from '../core/BoardEngine';
import { RULES_VERSION } from '../core/types';
import type { ActionResult, BoardSnapshot, GameAction, LevelDefinition } from '../core/types';
import { campaignLevels, contentVersion, dailyForDate, expeditions } from '../levels';
import type { CampaignLevel, DailyChallenge, ExpeditionRoute } from '../levels';
import type { GameRun, PlayerProfile, RunStatistics } from '../storage';

export type Challenge =
  | { mode: 'campaign'; level: CampaignLevel }
  | { mode: 'daily'; level: LevelDefinition; daily: DailyChallenge }
  | { mode: 'expedition'; level: LevelDefinition; route: ExpeditionRoute; index: number }
  | { mode: 'test'; level: LevelDefinition };

export interface ActiveGame {
  challenge: Challenge;
  engine: BoardEngine;
  run?: GameRun;
}

export function savedChallenge(run: GameRun): Challenge | undefined {
  if (run.contentVersion !== contentVersion || (run.rulesVersion ?? 1) !== RULES_VERSION) return undefined;
  if (run.mode === 'campaign') {
    const level = campaignLevels.find(value => value.id === run.levelId);
    return level ? { mode: 'campaign', level } : undefined;
  }
  if (run.mode === 'daily' && run.dailyDate) {
    const daily = dailyForDate(run.dailyDate);
    return daily.level.id === run.levelId ? { mode: 'daily', level: daily.level, daily } : undefined;
  }
  if (run.mode === 'expedition') {
    const route = expeditions.find(value => value.id === run.routeId);
    const index = run.boardIndex ?? 0;
    const level = route?.levels[index];
    return level?.id === run.levelId && route ? { mode: 'expedition', level, route, index } : undefined;
  }
  return undefined;
}

export function newRun(challenge: Exclude<Challenge, { mode: 'test' }>, snapshot: BoardSnapshot): GameRun {
  return {
    id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    mode: challenge.mode,
    levelId: challenge.level.id,
    contentVersion,
    rulesVersion: RULES_VERSION,
    snapshot,
    statistics: {},
    ...(challenge.mode === 'daily' ? { dailyDate: challenge.daily.date } : {}),
    ...(challenge.mode === 'expedition' ? {
      routeId: challenge.route.id, boardIndex: challenge.index, routeScore: 0, routeMoves: 0,
    } : {}),
  };
}

export function levelLabel(challenge: Challenge): string {
  if (challenge.mode === 'campaign') return String(challenge.level.number).padStart(2, '0');
  if (challenge.mode === 'daily') return 'Daily';
  if (challenge.mode === 'expedition') return `Route ${challenge.index + 1}/3`;
  return 'Test';
}

export function matchSavedRun(challenge: Challenge, profile: PlayerProfile): GameRun | undefined {
  if (challenge.mode === 'test') return undefined;
  const run = profile.runs[challenge.mode];
  return run?.levelId === challenge.level.id && run.contentVersion === contentVersion && (run.rulesVersion ?? 1) === RULES_VERSION ? run : undefined;
}

export function recordAction(before: BoardSnapshot, result: ActionResult, action: GameAction, stats: RunStatistics = {}): RunStatistics {
  const shifted = result.events.some(event => event.type === 'shift');
  const priorRescues = before.objectives.filter(x => x.definition.kind === 'rescue').reduce((sum, x) => sum + x.progress, 0);
  const nowRescues = result.snapshot.objectives.filter(x => x.definition.kind === 'rescue').reduce((sum, x) => sum + x.progress, 0);
  return {
    movesSpent: (stats.movesSpent ?? 0) + Number(action.type === 'swap'),
    realmShifts: (stats.realmShifts ?? 0) + Number(shifted),
    specialCombos: (stats.specialCombos ?? 0) + Number(result.events.some(event => event.type === 'effect' && event.combo && event.combo !== 'rainbow-color')),
    boostersUsed: (stats.boostersUsed ?? 0) + Number(action.type === 'booster'),
    shiftRescues: (stats.shiftRescues ?? 0) + (shifted ? Math.max(nowRescues - priorRescues, 0) : 0),
  };
}

export function mastered(level: CampaignLevel, snapshot: BoardSnapshot, run: GameRun): boolean {
  const stats = run.statistics ?? {};
  if (run.extended || stats.boostersUsed) return false;
  const { kind, target } = level.mastery;
  if (kind === 'moves') return snapshot.movesRemaining >= target;
  if (kind === 'score') return snapshot.score >= target;
  if (kind === 'combo') return (stats.specialCombos ?? 0) >= target;
  return (level.mastery.text.toLowerCase().includes('rescue') ? stats.shiftRescues ?? 0 : stats.realmShifts ?? 0) >= target;
}

export const levelRating = (level: LevelDefinition, score: number) => score >= level.starThresholds[2] ? 3 : score >= level.starThresholds[1] ? 2 : 1;
