import { landmarks, worlds } from '../levels';
import type { LandmarkDefinition, WorldId } from '../levels';

const landmarkSlots = ['lantern', 'bridge', 'heartgrove'] as const;

export const worldPresentation = {
  'enchanted-forest': {
    file: 'forest', graphic: 'leaf', tint: '#c18bff',
    summary: 'Bring the lanterns, paths, and creatures of the forest back to life.',
    markers: [[27, 68], [69, 52], [49, 31]],
    glows: ['#ff9c4b99', '#ffc16e82', '#69efbc99'],
  },
  'frozen-kingdom': {
    file: 'frozen', graphic: 'snow', tint: '#83d7ff',
    summary: 'Crack layered ice, cross the snowfields, and thaw the Crystal Gate.',
    markers: [[25, 69], [66, 53], [55, 27]],
    glows: ['#80e8ff91', '#ffba7c80', '#a0ffd2a6'],
  },
  'ocean-of-secrets': {
    file: 'ocean', graphic: 'deliver', tint: '#69efcf',
    summary: 'Guide creatures through shifting currents and awaken the Sunken Observatory.',
    markers: [[72, 66], [27, 53], [54, 29]],
    glows: ['#ff8dcc94', '#affffca3', '#f5c68f91'],
  },
  'stormspire-heights': {
    file: 'stormspire', graphic: 'bolt', tint: '#ffd35e',
    summary: 'Ride the wind in every direction, break the clouds, and bring lightning back to the Stormspire.',
    markers: [[22, 62], [70, 56], [50, 36]],
    glows: ['#ffd35e99', '#9fb4ff99', '#fff3b0a6'],
  },
} as const satisfies Record<WorldId, {
  file: string; graphic: string; tint: string; summary: string;
  markers: readonly (readonly [number, number])[]; glows: readonly string[];
}>;

export function worldForLevel(level: number): WorldId {
  return (worlds.find(world => level <= world.lastLevel) ?? worlds.at(-1))?.id ?? 'enchanted-forest';
}

export function worldLandmarks(id: WorldId): LandmarkDefinition[] {
  return landmarks.filter(site => site.worldId === id);
}

export function worldSlots(id: WorldId): Partial<Record<string, typeof landmarkSlots[number]>> {
  return Object.fromEntries(worldLandmarks(id).map((site, index) => [site.id, landmarkSlots[index]]));
}

export function worldArtwork(id: WorldId): string {
  return `${import.meta.env.BASE_URL}art/${worldPresentation[id].file}.webp`;
}

export function restorationArtwork(id: WorldId, slot: number, restored: boolean): string {
  return `${import.meta.env.BASE_URL}art/restoration/${worldPresentation[id].file}-${slot + 1}-${restored ? 'lit' : 'dormant'}.webp`;
}
