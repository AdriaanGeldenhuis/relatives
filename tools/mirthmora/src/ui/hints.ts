import { BoardEngine } from '../core/BoardEngine';
import { samePosition } from '../core/rules';
import type { BoardEvent, BoardSnapshot, GemColor, LevelDefinition, Position, Special, Swap } from '../core/types';

const gemNames: Record<GemColor, [string, string]> = {
  ruby: ['Ruby Heart', 'Ruby Hearts'], sapphire: ['Sapphire Crystal', 'Sapphire Crystals'],
  gold: ['Golden Star', 'Golden Stars'], emerald: ['Emerald Leaf', 'Emerald Leaves'],
  amethyst: ['Amethyst Diamond', 'Amethyst Diamonds'], amber: ['Amber Stone', 'Amber Stones'],
};

const specialNames: Record<Special, string> = {
  'lightning-row': 'Row Lightning', 'lightning-column': 'Column Lightning', butterfly: 'a Mystic Butterfly',
  bomb: 'a Nova Bomb', rainbow: 'a Rainbow Orb',
};

export interface BoardHint extends Swap {
  matches: Position[];
  message: string;
}

function firstWave(events: BoardEvent[]): BoardEvent[] {
  const end = events.findIndex((event, index) => event.type === 'phase' && event.phase === 'DETECTING_MATCHES'
    && index > 0 && events[index - 1]?.type !== 'swap');
  return end < 0 ? events : events.slice(0, end);
}

function inspect(level: LevelDefinition, before: BoardSnapshot, swap: Swap) {
  const result = new BoardEngine(level, before).dispatch({ type: 'swap', ...swap });
  if (!result.accepted) return;
  const events = firstWave(result.events);
  const gains = before.objectives.map(() => 0);
  for (const event of events) {
    if ('progress' in event) event.progress?.objectives.forEach((amount, index) => { gains[index]! += amount; });
  }
  const tiles = events.flatMap(event => event.type === 'clear' ? event.tiles : []);
  const created = events.flatMap(event => event.type === 'create' && event.tile.special ? [event.tile.special] : []);
  const matches = tiles.map(({ at }) => at);
  const source = before.board[swap.from.row]?.[swap.from.col];
  const movesIntoMatch = tiles.some(({ at, tile }) => samePosition(at, swap.to) && tile.id === source?.id);
  return {
    swap, events, gains, created, matches, source,
    rank: [gains.reduce((sum, count, index) => sum + count / before.objectives[index]!.definition.target, 0),
      created.length, tiles.length, Number(movesIntoMatch)],
  };
}

function describe(before: BoardSnapshot, candidate: NonNullable<ReturnType<typeof inspect>>): string {
  const { source, swap, events, created, gains } = candidate;
  const direction = swap.to.row < swap.from.row ? 'up' : swap.to.row > swap.from.row ? 'down'
    : swap.to.col < swap.from.col ? 'left' : 'right';
  const mover = source?.kind === 'gem' ? gemNames[source.color][0] : 'highlighted gem';
  const instruction = `Move the ${mover} ${direction}`;
  const goal = before.objectives.find(({ definition }, index) => definition.kind !== 'score' && gains[index]! > 0)?.definition;
  if (goal?.kind === 'collect') return `${instruction} to collect ${gemNames[goal.color][1]}.`;
  if (goal?.kind === 'deliver') return `${instruction} to guide the creature through its exit.`;
  if (goal?.kind === 'rescue') return `${instruction} to free a trapped creature.`;
  if (goal?.kind === 'destroy' && goal.obstacle === 'ice') return `${instruction} to break the ice.`;
  if (goal?.kind === 'destroy') return `${instruction} to clear an obstacle.`;
  if (goal?.kind === 'activate') return `${instruction} to fire a special gem.`;
  const iceHit = events.some(event => event.type === 'obstacle'
    && (event.obstacle?.kind === 'ice' || before.obstacles.some(obstacle => obstacle.kind === 'ice' && samePosition(obstacle, event.at))));
  if (iceHit) return `${instruction} to crack the ice.`;
  const special = created[0];
  if (special) return `${instruction} to make ${specialNames[special]}.`;
  if (events.some(event => event.type === 'effect')) return `${instruction} to set off a special.`;
  return `${instruction} to clear ${candidate.matches.length} gems.`;
}

export function tutorialHint(level: LevelDefinition, before: BoardSnapshot, swap: Swap): BoardHint | undefined {
  const candidate = inspect(level, before, swap);
  return candidate && { ...swap, matches: candidate.matches, message: describe(before, candidate) };
}

export function bestHint(engine: BoardEngine, level: LevelDefinition): BoardHint | undefined {
  const before = engine.getSnapshot();
  let best: ReturnType<typeof inspect>;
  for (const { from, to } of engine.legalSwaps()) {
    for (const swap of [{ from, to }, { from: to, to: from }]) {
      const candidate = inspect(level, before, swap);
      if (!candidate) continue;
      const firstDifference = best?.rank.findIndex((value, index) => value !== candidate.rank[index]);
      if (!best || firstDifference !== undefined && firstDifference >= 0 && candidate.rank[firstDifference]! > best.rank[firstDifference]!) {
        best = candidate;
      }
    }
  }
  return best && { ...best.swap, matches: best.matches, message: describe(before, best) };
}
