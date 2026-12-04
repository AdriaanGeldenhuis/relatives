import { BOOSTERS as ENGINE_BOOSTERS } from '../core/types';
import type { BoosterId, PlayerProfile, Settings } from './types';

export const BOOSTER_IDS = ENGINE_BOOSTERS;

export const BOOSTERS: Record<BoosterId, { name: string; price: number; description: string }> = {
  hammer: { name: 'Magic Hammer', price: 80, description: 'Break a gem or damage an obstacle.' },
  cross: { name: 'Cross Arrows', price: 130, description: 'Break a row and a column at once.' },
  swap: { name: 'Mystic Swap', price: 70, description: 'Trade two neighbouring gems without spending a move.' },
  shuffle: { name: 'Shuffle Orb', price: 100, description: 'Rearrange the ordinary gems.' },
  rainbow: { name: 'Rainbow Orb', price: 160, description: 'Turn a chosen gem into a colour-clearing orb.' },
};

export const STARTING_GOLD = 500;
export const EXTRA_MOVES_PRICE = 150;
export const DAILY_REWARD_GOLD = 25;

export function defaultSettings(): Settings {
  return {
    music: true,
    sound: true,
    musicVolume: 75,
    soundVolume: 85,
    haptics: true,
    reducedMotion: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    reducedFlashing: false,
    quality: 'high',
    trackStreaks: false,
  };
}

interface Achievement {
  id: string;
  name: string;
  description: string;
  gold: number;
  booster?: BoosterId;
  cosmetic?: string;
  unlocked(profile: PlayerProfile): boolean;
}

export const ACHIEVEMENTS: readonly Achievement[] = [
  {
    id: 'forest-friend', name: 'Forest Friend', description: 'Win your first campaign level.', gold: 40, booster: 'hammer',
    unlocked: profile => Object.keys(profile.levels).length >= 1,
  },
  {
    id: 'spellweaver', name: 'Spellweaver', description: 'Master five campaign levels.', gold: 60, cosmetic: 'lumi-starlight',
    unlocked: profile => Object.values(profile.levels).filter(level => level.mastered).length >= 5,
  },
  {
    id: 'keeper', name: 'Keeper of Heartgrove', description: 'Restore all three forest landmarks.', gold: 100, cosmetic: 'lumi-heartgrove',
    unlocked: profile => ['lantern-hollow', 'whisperbridge', 'heartgrove'].every(id => profile.restored.includes(id)),
  },
  {
    id: 'daily-defender', name: 'Daily Defender', description: 'Complete seven different daily challenges.', gold: 80, booster: 'shuffle',
    unlocked: profile => Object.values(profile.daily).filter(challenge => challenge.completed).length >= 7,
  },
  {
    id: 'trailblazer', name: 'Trailblazer', description: 'Finish three different Expedition routes.', gold: 90, cosmetic: 'lumi-traveler',
    unlocked: profile => Object.keys(profile.expeditions).length >= 3,
  },
  {
    id: 'realm-champion', name: 'Realm Champion', description: 'Complete all 30 Enchanted Forest levels.', gold: 150, booster: 'rainbow',
    unlocked: profile => Object.values(profile.levels).filter(level => level.index <= 30).length >= 30,
  },
];
