import { specialFamily } from './SpecialGemEngine';
import type { GemColor, ObjectiveProgress, Obstacle, Special } from './types';

type ObjectiveEvent =
  | { kind: 'collect'; color: GemColor }
  | { kind: 'destroy'; obstacle: Obstacle }
  | { kind: 'score'; points: number }
  | { kind: 'rescue'; objectId: string }
  | { kind: 'deliver'; objectId: string }
  | { kind: 'activate'; special: Special };

export function advanceObjectives(objectives: ObjectiveProgress[], event: ObjectiveEvent): void {
  for (const objective of objectives) {
    const { definition } = objective;
    let delta = 0;
    if (definition.kind === 'collect' && event.kind === 'collect' && definition.color === event.color) delta = 1;
    if (definition.kind === 'destroy' && event.kind === 'destroy'
      && (!definition.obstacle || definition.obstacle === event.obstacle.kind)) delta = 1;
    if (definition.kind === 'score' && event.kind === 'score') delta = event.points;
    if (definition.kind === 'rescue' && event.kind === 'rescue'
      && (!definition.objectId || definition.objectId === event.objectId)) delta = 1;
    if (definition.kind === 'deliver' && event.kind === 'deliver'
      && (!definition.objectId || definition.objectId === event.objectId)) delta = 1;
    if (definition.kind === 'activate' && event.kind === 'activate'
      && (!definition.special || definition.special === event.special || definition.special === specialFamily(event.special))) delta = 1;
    objective.progress = Math.min(definition.target, objective.progress + delta);
  }
}
