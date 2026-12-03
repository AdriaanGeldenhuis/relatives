import { RandomGenerator } from '../core/RandomGenerator';
import type { LevelDefinition } from '../core/types';
import trailPack from './trail-pack.json';
import { parseLevel } from './validation';

export const TRAIL_UNLOCK_LEVEL = 10;
export const trailVersion = trailPack.version;
export const TRAIL_MILESTONES = [
  { stage: 5, id: 'lumi-trail-ember', name: 'Trail Ember' },
  { stage: 10, id: 'lumi-trail-aurora', name: 'Trail Aurora' },
  { stage: 20, id: 'lumi-trail-crown', name: 'Trail Crown' },
] as const;

export interface TrailBoard {
  tier: 1 | 2 | 3;
  trial: boolean;
  level: LevelDefinition;
}

export interface TrailPath {
  version: number;
  seed: number;
  path: string[];
  stagesCleared: number;
}

export const trailBoards: readonly TrailBoard[] = trailPack.boards.map(({ level, tier, trial }) => {
  if ((tier !== 1 && tier !== 2 && tier !== 3) || typeof trial !== 'boolean') {
    throw new Error(`Invalid Endless Trail tier or trial for ${level.id}.`);
  }
  return { tier, trial, level: parseLevel(level) };
});

const boardsById = new Map(trailBoards.map(board => [board.level.id, board]));

export function getTrailBoard(id: string): TrailBoard | undefined {
  return boardsById.get(id);
}

/** Both choices are reproducible from the saved seed and last eight visited boards. */
export function trailChoices(journey: TrailPath): TrailBoard[] {
  if (journey.version !== trailVersion || journey.path.length !== journey.stagesCleared) return [];
  const stage = journey.stagesCleared + 1;
  const tier = stage < 5 ? 1 : stage < 10 ? 2 : 3;
  const trial = stage % 5 === 0;
  const recent = new Set(journey.path.slice(-8));
  const eligible = trailBoards.filter(board => board.tier === tier && board.trial === trial && !recent.has(board.level.id));
  const draw = new RandomGenerator(journey.seed ^ Math.imul(stage, 0x9e3779b1));
  return draw.shuffled(eligible).slice(0, 2);
}
