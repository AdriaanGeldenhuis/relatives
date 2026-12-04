import { positionKey } from '../core/rules';
import type { BoardEvent, Position, Special } from '../core/types';

export type EffectEvent = Extract<BoardEvent, { type: 'effect' }>;

/** How a firing looks on the board. */
export type SweepKind =
  /** An Arrow: two heads fly out along its row or column. */
  | 'arrow'
  /** Arrow + Arrow, or the Cross booster: four heads along the row and the column. */
  | 'cross'
  /** Arrow + Bomb: four heads, three lines wide. */
  | 'wide'
  /** A Bomb (5 × 5), or Bomb + Bomb (7 × 7). */
  | 'bomb'
  /** A Butterfly flies to its target, and fires whatever it carries there. */
  | 'flight'
  /** A Rainbow Orb lifts and sends a beam to every target, one after another. */
  | 'beams'
  /** Rainbow + Rainbow: a slow wave across the whole board. */
  | 'wipe'
  /** The Hammer: one cell. */
  | 'strike';

/** One firing, timed in ms from the start of the wave. */
export interface SweepStep {
  event: EffectEvent;
  kind: SweepKind;
  origin: Position;
  start: number;
  /** When it bursts: an Arrow launches, a Bomb detonates, a Butterfly takes off, an Orb has lifted. */
  fire: number;
  end: number;
  /** For heads: along the row, the column, or both. */
  axis: 'row' | 'column' | 'both';
  /** Heads: how many lines either side of the centre line (0 or 1). Bombs: the blast radius in cells. */
  reach: number;
  /** Heads: ms per cell. Bombs and the wipe: ms for the wave to reach its edge. */
  pace: number;
  /** A Butterfly's landing cell, when it lands, and what fires there. */
  landing?: Position;
  landed?: number;
  carried?: 'arrow' | 'bomb';
  /** When what the Butterfly carried fires at its landing cell. */
  release?: number;
  /** Beams: how long each beam takes to reach its target. */
  travel: number;
  /** Beams and the wipe: the targets in the order they are reached, with when. */
  order: { at: Position; time: number }[];
  /** When each cell this firing reaches is hit. */
  hits: Map<string, number>;
}

export interface SweepPlan {
  steps: SweepStep[];
  /** When each cell pops, in ms from the start of the wave. Cells not listed pop at once. */
  hits: Map<string, number>;
  /** Cells whose special leaves without popping: a Butterfly taking off. */
  vanish: Set<string>;
  /** When the first cell pops. */
  lead: number;
  /** When the last firing has finished showing. */
  end: number;
}

export interface SweepOptions {
  rows: number;
  cols: number;
  /** Reduced motion: every firing shows at once, briefly and without moving parts. */
  reduced: boolean;
  /** The swap that started the move: combos consume the specials at both of its cells. */
  swap?: { from: Position; to: Position };
  /** The special whose gem sits at `at` as the wave starts, if any. */
  special(at: Position): Special | undefined;
  /**
   * The finale's fireworks rush: firings start this many ms apart, in order, unless a sweep reaches
   * one sooner. Without it every firing that nothing sets off starts at once.
   */
  stagger?: number;
}

export const SWEEP = {
  /** Every firing shows for at least this long; a whole wave, chains included, for about this long at most. */
  minimum: 350,
  cap: 1600,
  arrowCharge: 60,
  arrowCell: 25,
  arrowTail: 230,
  crossCharge: 110,
  bombFuse: 120,
  bombRing: 210,
  bigFuse: 170,
  bigRing: 330,
  bombTail: 170,
  flightBase: 250,
  flightCell: 24,
  flightLongest: 470,
  landing: 200,
  orbLift: 150,
  beamTravel: 70,
  beamSpan: 420,
  comboBeamSpan: 650,
  beamGap: [24, 70],
  wipeLift: 180,
  wipeSpan: 1050,
  strike: 80,
  tail: 250,
  reducedLead: 170,
  reducedEnd: 300,
} as const;

function kindOf(event: EffectEvent): SweepKind {
  switch (event.combo ?? event.special) {
    case 'lightning-row':
    case 'lightning-column':
      return 'arrow';
    case 'lightning-lightning':
      return 'cross';
    case 'lightning-bomb':
      return 'wide';
    case 'bomb':
    case 'bomb-bomb':
      return 'bomb';
    case 'butterfly':
    case 'butterfly-lightning':
    case 'butterfly-bomb':
    case 'butterfly-butterfly':
      return 'flight';
    case 'rainbow':
    case 'rainbow-color':
    case 'rainbow-lightning':
    case 'rainbow-bomb':
    case 'rainbow-butterfly':
      return 'beams';
    case 'rainbow-rainbow':
      return 'wipe';
    default:
      return event.targets.length > 1 ? 'cross' : 'strike';
  }
}

const distance = (a: Position, b: Position): number => Math.hypot(a.row - b.row, a.col - b.col);

/** When an outward wave that slows as it spreads (radius 1 − (1 − t)²) reaches `fraction` of its edge. */
function ringTime(fraction: number): number {
  return 1 - Math.sqrt(1 - Math.min(1, Math.max(0, fraction)));
}

/** Cells a combo consumes: the swapped pair, if the effect fires where the swap ended. */
function pair(event: EffectEvent, options: SweepOptions): Position[] {
  const swap = options.swap;
  if (!event.combo || !swap || positionKey(swap.to) !== positionKey(event.at)) return [event.at];
  return [event.at, swap.from];
}

/**
 * Times one wave of firings: each starts when the sweep that set it off reaches its cell, and each
 * cell pops when a sweep reaches it. If a chain would run past `SWEEP.cap`, its travel speeds up;
 * each firing still shows for at least `SWEEP.minimum`.
 */
export function planSweep(events: readonly EffectEvent[], options: SweepOptions): SweepPlan {
  let pace = 1;
  let plan = build(events, options, pace);
  for (let attempt = 0; attempt < 4 && plan.end > SWEEP.cap + 1 && pace > 0.3; attempt++) {
    pace = Math.max(0.3, pace * (SWEEP.cap - SWEEP.tail) / Math.max(1, plan.end - SWEEP.tail));
    plan = build(events, options, pace);
  }
  return plan;
}

function build(events: readonly EffectEvent[], options: SweepOptions, pace: number): SweepPlan {
  const steps: SweepStep[] = [];
  const hits = new Map<string, number>();
  const own = new Map<string, number>();
  const vanish = new Set<string>();
  const claim = (at: Position, time: number) => {
    const key = positionKey(at);
    const known = own.get(key);
    if (known === undefined || time < known) own.set(key, time);
  };

  for (const [index, event] of events.entries()) {
    const kind = kindOf(event);
    const key = positionKey(event.at);
    const staggered = options.stagger && !options.reduced ? index * options.stagger * pace : undefined;
    let start = staggered ?? 0;
    if (!options.reduced) {
      // A special set off by an earlier firing starts when that sweep reaches it.
      for (const earlier of steps) {
        const reached = earlier.hits.get(key);
        if (reached !== undefined) {
          start = staggered === undefined ? reached : Math.min(staggered, reached);
          break;
        }
      }
    }
    const step: SweepStep = {
      event, kind, origin: event.at, start, fire: start, end: start, axis: 'both', reach: 0, pace: 0, travel: 0, order: [], hits: new Map(),
    };
    const hit = (at: Position, time: number) => {
      const cell = positionKey(at);
      const known = step.hits.get(cell);
      if (known === undefined || time < known) step.hits.set(cell, time);
    };
    const cells = pair(event, options);

    if (options.reduced) {
      step.fire = SWEEP.reducedLead;
      step.end = SWEEP.reducedEnd;
      if (kind === 'flight') step.landing = event.targets[0];
      step.axis = event.special === 'lightning-column' ? 'column' : event.special === 'lightning-row' ? 'row' : 'both';
      step.reach = event.combo === 'lightning-bomb' ? 1 : event.combo === 'bomb-bomb' ? 3 : 2;
      for (const at of event.targets) hit(at, SWEEP.reducedLead);
      if (event.special && options.special(event.at) === event.special) claim(event.at, SWEEP.reducedLead);
      for (const at of event.combo ? cells : []) claim(at, SWEEP.reducedLead);
      step.order = event.targets.map((at) => ({ at, time: SWEEP.reducedLead }));
      steps.push(step);
      continue;
    }

    switch (kind) {
      case 'arrow':
      case 'cross':
      case 'wide': {
        step.axis = kind === 'arrow' ? (event.special === 'lightning-column' ? 'column' : 'row') : 'both';
        step.reach = kind === 'wide' ? 1 : 0;
        step.pace = SWEEP.arrowCell * pace;
        step.fire = start + (kind === 'arrow' ? SWEEP.arrowCharge : SWEEP.crossCharge) * pace;
        const { row, col } = event.at;
        for (const at of event.targets) {
          const across = Math.abs(at.row - row) <= step.reach && step.axis !== 'column';
          const upright = Math.abs(at.col - col) <= step.reach && step.axis !== 'row';
          const cells = Math.min(across ? Math.abs(at.col - col) : Infinity, upright ? Math.abs(at.row - row) : Infinity);
          hit(at, step.fire + (Number.isFinite(cells) ? cells : 0) * step.pace);
        }
        // The heads fly on until they have left the board.
        const span = Math.max(
          step.axis === 'column' ? 0 : Math.max(col, options.cols - 1 - col),
          step.axis === 'row' ? 0 : Math.max(row, options.rows - 1 - row),
        ) + 1;
        step.end = step.fire + span * step.pace + SWEEP.arrowTail;
        if (kind === 'arrow' && options.special(event.at) === event.special) claim(event.at, step.fire);
        if (kind !== 'arrow' && event.combo) for (const at of cells) claim(at, step.fire);
        break;
      }
      case 'bomb': {
        const big = event.combo === 'bomb-bomb';
        step.reach = big ? 3 : 2;
        step.pace = (big ? SWEEP.bigRing : SWEEP.bombRing) * pace;
        step.fire = start + (big ? SWEEP.bigFuse : SWEEP.bombFuse) * pace;
        const edge = step.reach * Math.SQRT2 + 0.2;
        for (const at of event.targets) hit(at, step.fire + step.pace * ringTime(distance(at, event.at) / edge));
        step.end = step.fire + step.pace + SWEEP.bombTail;
        if (big) for (const at of cells) claim(at, step.fire);
        else if (options.special(event.at) === 'bomb') claim(event.at, step.fire);
        break;
      }
      case 'flight': {
        const landing = event.targets[0];
        step.fire = start;
        if (event.combo) for (const at of cells) vanish.add(positionKey(at));
        else if (options.special(event.at) === 'butterfly') vanish.add(key);
        for (const at of event.combo ? cells : [event.at]) claim(at, start);
        if (!landing) {
          step.end = start + SWEEP.minimum;
          break;
        }
        step.landing = landing;
        const landed = start + Math.min(SWEEP.flightLongest, SWEEP.flightBase + SWEEP.flightCell * distance(landing, event.at)) * pace;
        step.landed = landed;
        hit(landing, landed);
        step.end = landed + SWEEP.landing;
        const rest = event.targets.slice(1);
        if (event.combo === 'butterfly-lightning' && rest.length) {
          step.carried = 'arrow';
          step.axis = rest.every((at) => at.row === landing.row) ? 'row' : 'column';
          step.pace = SWEEP.arrowCell * pace;
          const launch = landed + 40 * pace;
          step.release = launch;
          for (const at of rest) hit(at, launch + Math.abs(step.axis === 'row' ? at.col - landing.col : at.row - landing.row) * step.pace);
          const span = (step.axis === 'row' ? Math.max(landing.col, options.cols - 1 - landing.col) : Math.max(landing.row, options.rows - 1 - landing.row)) + 1;
          step.end = launch + span * step.pace + SWEEP.arrowTail;
        } else if (event.combo === 'butterfly-bomb' && rest.length) {
          step.carried = 'bomb';
          step.reach = 2;
          step.pace = SWEEP.bombRing * pace;
          const blast = landed + 60 * pace;
          step.release = blast;
          const edge = 2 * Math.SQRT2 + 0.2;
          for (const at of rest) hit(at, blast + step.pace * ringTime(distance(at, landing) / edge));
          step.end = blast + step.pace + SWEEP.bombTail;
        }
        break;
      }
      case 'beams': {
        const combo = Boolean(event.combo);
        // The Orb sends its beams from wherever it sits: a combo's swap may have left it on the other cell.
        const orb = cells.find((at) => options.special(at) === 'rainbow');
        if (orb) step.origin = orb;
        const origin = step.origin;
        step.fire = start + SWEEP.orbLift * pace;
        const order = [...event.targets].sort((a, b) => distance(a, origin) - distance(b, origin) || a.row - b.row || a.col - b.col);
        const [shortest, longest] = SWEEP.beamGap;
        const gap = Math.min(longest, Math.max(shortest, (combo && event.combo !== 'rainbow-color' ? SWEEP.comboBeamSpan : SWEEP.beamSpan) / Math.max(1, order.length))) * pace;
        step.pace = gap;
        step.travel = SWEEP.beamTravel * pace;
        step.order = order.map((at, index) => ({ at, time: step.fire + index * gap + SWEEP.beamTravel * pace }));
        for (const { at, time } of step.order) hit(at, time);
        const last = step.order.length ? step.order[step.order.length - 1]!.time : step.fire;
        step.end = last + SWEEP.tail;
        if (orb) claim(orb, last + 60 * pace);
        for (const at of cells) if (at !== orb && combo) claim(at, step.fire);
        break;
      }
      case 'wipe': {
        step.fire = start + SWEEP.wipeLift * pace;
        step.pace = SWEEP.wipeSpan * pace;
        let farthest = 1;
        for (const at of event.targets) farthest = Math.max(farthest, distance(at, event.at));
        step.order = event.targets.map((at) => ({ at, time: step.fire + step.pace * distance(at, event.at) / farthest }));
        for (const { at, time } of step.order) hit(at, time);
        step.end = step.fire + step.pace + SWEEP.tail;
        for (const at of cells) claim(at, step.fire);
        break;
      }
      case 'strike': {
        step.fire = start + SWEEP.strike * pace;
        for (const at of event.targets) hit(at, step.fire);
        step.end = step.fire;
        break;
      }
    }
    step.end = Math.max(step.end, start + SWEEP.minimum);
    steps.push(step);
  }

  for (const step of steps) {
    for (const [cell, time] of step.hits) {
      const known = hits.get(cell);
      if (known === undefined || time < known) hits.set(cell, time);
    }
  }
  // A firing special pops when it fires, not when an earlier sweep reaches it.
  for (const [cell, time] of own) hits.set(cell, time);
  let lead = Infinity;
  for (const time of hits.values()) lead = Math.min(lead, time);
  let end = 0;
  for (const step of steps) end = Math.max(end, step.end);
  return { steps, hits, vanish, lead: Number.isFinite(lead) ? lead : 0, end };
}
