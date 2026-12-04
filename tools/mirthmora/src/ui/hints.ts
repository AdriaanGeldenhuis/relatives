import { BoardEngine } from '../core/BoardEngine';
import { samePosition } from '../core/rules';
import { comboFor, firesOnSwipe } from '../core/SpecialGemEngine';
import type {
  BoardEvent, BoardSnapshot, GemColor, LevelDefinition, ObjectiveDefinition, Position, Special, Swap, Tile,
} from '../core/types';

const gemNames: Record<GemColor, [string, string]> = {
  ruby: ['Ruby Heart', 'Ruby Hearts'], sapphire: ['Sapphire Crystal', 'Sapphire Crystals'],
  gold: ['Golden Star', 'Golden Stars'], emerald: ['Emerald Leaf', 'Emerald Leaves'],
  amethyst: ['Amethyst Diamond', 'Amethyst Diamonds'], amber: ['Amber Stone', 'Amber Stones'],
};

const specialNames: Record<Special, string> = {
  'lightning-row': 'a row Arrow', 'lightning-column': 'a column Arrow', butterfly: 'a Butterfly',
  bomb: 'a Bomb', rainbow: 'a Rainbow Orb',
};

/** A special is named for what the board shows, never for its gem colour (a Rainbow Orb hides its gem). */
const specialTitles: Record<Special, [string, string]> = {
  'lightning-row': ['Arrow', 'Arrows'], 'lightning-column': ['Arrow', 'Arrows'], butterfly: ['Butterfly', 'Butterflies'],
  bomb: ['Bomb', 'Bombs'], rainbow: ['Rainbow Orb', 'Rainbow Orbs'],
};

function tileName(tile: Tile | null | undefined): string {
  if (tile?.kind !== 'gem') return 'highlighted gem';
  return tile.special ? specialTitles[tile.special][0] : gemNames[tile.color][0];
}

/** What swiping a special into a plain gem does. A Rainbow Orb needs a colour instead, so it is a combo. */
const swipeActions: Record<Exclude<Special, 'rainbow'>, string> = {
  'lightning-row': 'Swipe the Arrow to break the whole row',
  'lightning-column': 'Swipe the Arrow to break the whole column',
  bomb: 'Swipe the Bomb to blast everything around it',
  butterfly: 'Swipe the Butterfly to send it to your goal',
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

/**
 * Layers knocked off obstacles that an unfinished destroy or rescue goal still needs, as a share of that goal.
 * Obstacles the move breaks completely already count in the goal's progress (`gains`). Each goal's credit is
 * capped below what it still needs after those gains, so cracks never outrank a move that finishes the goal.
 */
function goalDamage(before: BoardSnapshot, events: BoardEvent[], gains: readonly number[]): number {
  const partial = before.objectives.map(() => 0);
  for (const event of events) {
    if (event.type !== 'obstacle' || !event.obstacle) continue;
    const old = before.obstacles.find(obstacle => samePosition(obstacle, event.at));
    if (!old || event.obstacle.hp >= old.hp) continue;
    before.objectives.forEach(({ definition, progress }, index) => {
      if (progress >= definition.target) return;
      const needed = definition.kind === 'destroy' ? !definition.obstacle || definition.obstacle === old.kind
        : definition.kind === 'rescue' && Boolean(old.rescueId) && (!definition.objectId || definition.objectId === old.rescueId);
      if (needed) partial[index]! += (old.hp - event.obstacle!.hp) / old.hp;
    });
  }
  return partial.reduce((credit, layers, index) => {
    const { definition, progress } = before.objectives[index]!;
    const remaining = Math.max(0, definition.target - progress - gains[index]!);
    return credit + Math.min(layers, 0.9 * remaining) / definition.target;
  }, 0);
}

function inspect(level: LevelDefinition, before: BoardSnapshot, swap: Swap) {
  // A hint only asks whether a move wins and what its first wave does, so it skips the finale that a win with
  // moves left plays: on a board where many moves win, simulating every finale would triple the hint's time.
  const result = new BoardEngine(level, before, { finale: false }).dispatch({ type: 'swap', ...swap });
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
  const target = before.board[swap.to.row]?.[swap.to.col];
  const movesIntoMatch = tiles.some(({ at, tile }) => samePosition(at, swap.to) && tile.id === source?.id);
  const combo = source && target ? comboFor(source, target) : undefined;
  // An Arrow, Bomb or Butterfly swiped into a plain gem fires; prefer showing the special as the gem that moves.
  const swiped = source && target && !combo ? [source, target].find(firesOnSwipe) : undefined;
  const progress = gains.reduce((sum, count, index) => sum + count / before.objectives[index]!.definition.target, 0);
  return {
    swap, events, gains, created, matches, source, target, combo,
    swiped: swiped?.kind === 'gem' ? swiped.special : undefined,
    // A move that wins the level outright first; then goal progress, with capped partial credit for cracking a
    // goal's obstacles; then a combo over a lone special.
    rank: [Number(result.snapshot.phase === 'VICTORY'), progress + goalDamage(before, events, gains), Number(Boolean(combo)), created.length, tiles.length,
      Number(movesIntoMatch), Number(source?.kind === 'gem' && Boolean(source.special))],
  };
}

function goalReason(goal: ObjectiveDefinition): string {
  switch (goal.kind) {
    case 'collect': return `collect ${gemNames[goal.color][1]}`;
    case 'deliver': return 'guide the creature through its exit';
    case 'rescue': return 'free a trapped creature';
    case 'destroy': return goal.obstacle === 'ice' ? 'break the ice' : 'clear an obstacle';
    case 'activate': return 'fire a special gem';
    case 'score': return 'raise your score';
  }
}

function describe(before: BoardSnapshot, candidate: NonNullable<ReturnType<typeof inspect>>): string {
  const { source, target, combo, swap, events, created, gains, swiped } = candidate;
  const direction = swap.to.row < swap.from.row ? 'up' : swap.to.row > swap.from.row ? 'down'
    : swap.to.col < swap.from.col ? 'left' : 'right';
  const instruction = `Move the ${tileName(source)} ${direction}`;
  const goal = before.objectives.find(({ definition }, index) => definition.kind !== 'score' && gains[index]! > 0)?.definition;
  const iceHit = events.some(event => event.type === 'obstacle'
    && (event.obstacle?.kind === 'ice' || before.obstacles.some(obstacle => obstacle.kind === 'ice' && samePosition(obstacle, event.at))));
  // Firing is the goal itself for an activate objective, so the swipe message says it all.
  const reason = goal?.kind === 'activate' ? undefined : goal ? goalReason(goal) : iceHit ? 'crack the ice' : undefined;
  const and = (skip = false) => reason && !skip ? ` and ${reason}` : '';
  if (combo === 'rainbow-color') {
    const gem = [source, target].find(tile => tile?.kind === 'gem' && !tile.special);
    const color = gem?.kind === 'gem' ? gem.color : undefined;
    const sameGoal = goal?.kind === 'collect' && goal.color === color;
    return `Swipe the ${tileName(source)} into the ${tileName(target)}${color ? ` to clear every ${gemNames[color][0]}` : ''}${and(sameGoal)}.`;
  }
  if (combo && source?.kind === 'gem' && target?.kind === 'gem' && source.special && target.special) {
    const [one, many] = specialTitles[source.special];
    const pair = one === specialTitles[target.special][0] ? `Swipe the two ${many} together`
      : `Swipe the ${one} into the ${tileName(target)}`;
    return `${pair} for a combo${and()}.`;
  }
  if (swiped && swiped !== 'rainbow') return `${swipeActions[swiped]}${and()}.`;
  if (goal) return `${instruction} to ${goalReason(goal)}.`;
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
