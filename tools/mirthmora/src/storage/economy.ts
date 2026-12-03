import { RULES_VERSION } from '../core/types';
import { ACHIEVEMENTS, BOOSTER_IDS, BOOSTERS, DAILY_REWARD_GOLD, EXTRA_MOVES_PRICE } from './config';
import { PlayerActionError } from './errors';
import { identifier, integer, utcDay, validRun, validSettings } from './schema';
import type { BoosterId, GameRun, PlayerCommand, PlayerProfile, RunMode } from './types';

function requireAction(condition: boolean, message: string): asserts condition {
  if (!condition) throw new PlayerActionError(message);
}

function claim(profile: PlayerProfile, key: string, now: string): boolean {
  if (Object.hasOwn(profile.claimedRewards, key)) return false;
  profile.claimedRewards[key] = now;
  return true;
}

function spendGold(profile: PlayerProfile, cost: number): void {
  requireAction(profile.gold >= cost, 'You need more Gold for that.');
  profile.gold -= cost;
}

function unlockCosmetic(profile: PlayerProfile, id: string): void {
  if (!profile.cosmetics.includes(id)) profile.cosmetics.push(id);
}

function finishCurrentRun(
  profile: PlayerProfile, mode: RunMode, runId: string | undefined, now: string, matchesResult: (run: GameRun) => boolean,
): boolean {
  if (runId === undefined) return true;
  requireAction(identifier(runId), 'This adventure could not be identified.');
  const key = `result:${mode}:${runId}`;
  if (!claim(profile, key, now)) return false;
  const activeRun = profile.runs[mode];
  requireAction(activeRun?.id === runId, 'This adventure was replaced by a newer run.');
  requireAction(activeRun.snapshot.phase === 'VICTORY' && matchesResult(activeRun), 'This reward requires a matching saved victory.');
  delete profile.runs[mode];
  return true;
}

function saveRun(profile: PlayerProfile, command: Extract<PlayerCommand, { type: 'saveRun' }>, now: string): string {
  const { run, consumeBooster, purchaseExtraMoves } = command;
  requireAction(validRun(run), 'This board is still moving or could not be saved.');
  requireAction(!(consumeBooster && purchaseExtraMoves), 'Finish the current action before making another purchase.');

  const previous = profile.runs[run.mode];
  const sameRun = previous?.id === run.id;
  if (sameRun && previous.levelId === run.levelId) {
    requireAction(run.snapshot.turn >= previous.snapshot.turn, 'This save belongs to an older turn.');
  }

  if (consumeBooster) {
    requireAction(BOOSTER_IDS.includes(consumeBooster), 'That booster is unavailable.');
    requireAction(sameRun && run.mode !== 'expedition' && previous.levelId === run.levelId
      && JSON.stringify(previous.snapshot) !== JSON.stringify(run.snapshot), 'Choose a valid target for this booster.');
    requireAction(profile.inventory[consumeBooster] > 0, `You are out of ${BOOSTERS[consumeBooster].name}.`);
    profile.inventory[consumeBooster]--;
  }

  if (purchaseExtraMoves) {
    requireAction(sameRun && run.mode === 'campaign' && previous.levelId === run.levelId
      && previous.snapshot.phase === 'DEFEAT' && !previous.extended && previous.snapshot.continuations === 0
      && run.snapshot.continuations === 1 && run.snapshot.movesRemaining === previous.snapshot.movesRemaining + 5
      && run.snapshot.phase === 'WAITING_FOR_INPUT', 'Five extra moves are available once after a campaign defeat.');
    spendGold(profile, EXTRA_MOVES_PRICE);
  }

  profile.runs[run.mode] = {
    ...structuredClone(run),
    rulesVersion: run.rulesVersion ?? (sameRun ? previous.rulesVersion : undefined) ?? RULES_VERSION,
    extended: !!(purchaseExtraMoves || (sameRun && previous.extended) || run.extended),
  };
  if (run.mode === 'daily' && run.dailyDate && !Object.hasOwn(profile.daily, run.dailyDate)) {
    profile.daily[run.dailyDate] = { bestScore: 0, completed: false, playedAt: now };
  }
  if (consumeBooster) return `Used ${BOOSTERS[consumeBooster].name}`;
  return purchaseExtraMoves ? 'Five extra moves' : 'Saved progress';
}

function finishCampaign(profile: PlayerProfile, command: Extract<PlayerCommand, { type: 'finishCampaign' }>, now: string): string | null {
  const { level, levelId, rewardGold, score, stars } = command;
  requireAction(identifier(levelId) && integer(level, 1, profile.unlockedLevel), 'This campaign level is still locked.');
  requireAction(integer(stars, 1, 3) && integer(score) && integer(rewardGold), 'This level result is invalid.');
  const previous = profile.levels[levelId];
  requireAction(!previous || previous.index === level, 'This level was moved to a different campaign slot.');
  if (!finishCurrentRun(profile, 'campaign', command.runId, now, run => run.levelId === levelId && run.snapshot.score === score)) return null;

  const gainedStars = Math.max(0, stars - (previous?.stars ?? 0));
  if (!previous && claim(profile, `campaign:${levelId}`, now)) profile.gold += rewardGold;
  profile.stars += gainedStars;
  profile.lifetimeStars += gainedStars;
  profile.levels[levelId] = {
    index: level,
    bestScore: Math.max(previous?.bestScore ?? 0, score),
    stars: Math.max(previous?.stars ?? 0, stars),
    mastered: (previous?.mastered ?? false) || !!(previous && command.mastered),
    completedAt: previous?.completedAt ?? now,
  };
  profile.unlockedLevel = Math.max(profile.unlockedLevel, level + 1);
  return `Campaign level ${level} clear`;
}

function finishDaily(profile: PlayerProfile, command: Extract<PlayerCommand, { type: 'finishDaily' }>, now: string): string | null {
  const { date, score, rewardGold } = command;
  requireAction(utcDay(date) && integer(score) && integer(rewardGold), 'This daily result is invalid.');
  if (!finishCurrentRun(profile, 'daily', command.runId, now, run => run.dailyDate === date && run.snapshot.score === score)) return null;
  const previous = profile.daily[date];
  if (!previous?.completed && claim(profile, `daily:${date}`, now)) profile.gold += rewardGold;
  profile.daily[date] = { bestScore: Math.max(previous?.bestScore ?? 0, score), completed: true, playedAt: previous?.playedAt ?? now };
  return 'Daily challenge clear';
}

function finishExpedition(profile: PlayerProfile, command: Extract<PlayerCommand, { type: 'finishExpedition' }>, now: string): string | null {
  const { routeId, score, movesRemaining } = command;
  requireAction(identifier(routeId) && integer(score) && integer(movesRemaining), 'This Expedition result is invalid.');
  if (!finishCurrentRun(profile, 'expedition', command.runId, now, run => run.routeId === routeId && run.boardIndex === 2)) return null;
  const previous = profile.expeditions[routeId];
  const personalBest = !previous || score > previous.bestScore || (score === previous.bestScore && movesRemaining > previous.bestMoves);
  profile.expeditions[routeId] = {
    bestScore: personalBest ? score : previous.bestScore,
    bestMoves: personalBest ? movesRemaining : previous.bestMoves,
    clears: (previous?.clears ?? 0) + 1,
  };
  return 'Expedition clear';
}

const DAY_MS = 86_400_000;

function claimVisit(profile: PlayerProfile, date: string, now: string): string | null {
  requireAction(utcDay(date), 'This reward date is invalid.');
  if (!claim(profile, `visit:${date}`, now)) return null;
  const visit = profile.dailyReward;
  if (visit.lastDate === null || date > visit.lastDate) {
    if (profile.settings.trackStreaks) {
      const consecutive = visit.lastDate && Date.parse(date) - Date.parse(visit.lastDate) === DAY_MS;
      visit.currentStreak = consecutive ? visit.currentStreak + 1 : 1;
      visit.bestStreak = Math.max(visit.bestStreak, visit.currentStreak);
    } else {
      visit.currentStreak = 0;
    }
    visit.lastDate = date;
  }
  visit.daysClaimed++;
  profile.gold += DAILY_REWARD_GOLD;
  return 'Daily supply chest';
}

function applyCommand(profile: PlayerProfile, command: PlayerCommand, now: string): string | null {
  switch (command.type) {
    case 'saveRun':
      return saveRun(profile, command, now);
    case 'discardRun':
      if (profile.runs[command.mode]?.id !== command.runId) return null;
      delete profile.runs[command.mode];
      return 'Abandoned run';
    case 'finishCampaign':
      return finishCampaign(profile, command, now);
    case 'finishDaily':
      return finishDaily(profile, command, now);
    case 'finishExpedition':
      return finishExpedition(profile, command, now);
    case 'buyBooster': {
      const { booster } = command;
      requireAction(BOOSTER_IDS.includes(booster), 'That booster is unavailable.');
      spendGold(profile, BOOSTERS[booster].price);
      profile.inventory[booster]++;
      return `Purchased ${BOOSTERS[booster].name}`;
    }
    case 'restoreLandmark': {
      const { id, levelRequired, cost } = command;
      requireAction(identifier(id) && integer(levelRequired, 1) && integer(cost), 'This landmark is invalid.');
      if (profile.restored.includes(id)) return null;
      requireAction(profile.unlockedLevel > levelRequired, `Complete level ${levelRequired} to restore this landmark.`);
      requireAction(profile.stars >= cost, 'Earn more Stars to restore this landmark.');
      profile.stars -= cost;
      profile.restored.push(id);
      if (profile.restored.length === 1) unlockCosmetic(profile, 'lumi-firefly');
      return `Restored ${id}`;
    }
    case 'claimDailyReward':
      return claimVisit(profile, command.date, now);
    case 'claimAchievement': {
      const achievement = ACHIEVEMENTS.find(item => item.id === command.id);
      const progress = profile.achievements[command.id];
      requireAction(!!achievement && !!progress, 'Complete the achievement to open its reward chest.');
      if (progress.claimed || !claim(profile, `achievement:${command.id}`, now)) return null;
      progress.claimed = true;
      profile.gold += achievement.gold;
      if (achievement.booster) profile.inventory[achievement.booster]++;
      if (achievement.cosmetic) unlockCosmetic(profile, achievement.cosmetic);
      return achievement.name;
    }
    case 'selectCosmetic':
      requireAction(profile.cosmetics.includes(command.id), 'This appearance is still locked.');
      if (profile.selectedCosmetic === command.id) return null;
      profile.selectedCosmetic = command.id;
      return 'Changed companion appearance';
    case 'settings': {
      const settings = { ...profile.settings, ...command.settings };
      requireAction(validSettings(settings), 'These settings could not be saved.');
      profile.settings = settings;
      if (!settings.trackStreaks) profile.dailyReward.currentStreak = 0;
      return 'Updated settings';
    }
  }
}

export function applyPlayerCommand(previous: PlayerProfile, command: PlayerCommand, now: string): PlayerProfile {
  const profile = structuredClone(previous);
  const reason = applyCommand(profile, command, now);
  if (reason === null) return previous;

  profile.revision++;
  for (const achievement of ACHIEVEMENTS) {
    if (!Object.hasOwn(profile.achievements, achievement.id) && achievement.unlocked(profile)) {
      profile.achievements[achievement.id] = { claimed: false, unlockedAt: now };
    }
  }

  const boosters: Partial<Record<BoosterId, number>> = {};
  for (const booster of BOOSTER_IDS) {
    const change = profile.inventory[booster] - previous.inventory[booster];
    if (change !== 0) boosters[booster] = change;
  }
  const gold = profile.gold - previous.gold;
  const stars = profile.stars - previous.stars;
  if (gold || stars || Object.keys(boosters).length > 0) {
    profile.ledger = [...profile.ledger.slice(-199), {
      id: `economy:${profile.revision}`, reason, recordedAt: now, gold, stars, boosters,
    }];
  }
  return profile;
}
