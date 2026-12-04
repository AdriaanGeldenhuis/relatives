import type { Combo } from '../core/types';
import type { SweepKind } from './sweep';

/**
 * Pure timing and choice rules for the board's Phase 3 moments: praise words, hit-stop, screen
 * shake, the level-start drop-in and the finale. The board scene and the generated sounds share
 * them, so a sound lands on the frame its picture does.
 */

/** The big words in the centre of the board. */
export type PraiseWord = 'Great!' | 'Awesome!' | 'Amazing!' | 'Unstoppable!' | 'Legendary!' | 'FINALE!';

export const FEEL = {
  /** How long a praise word shows (ms); with reduced motion it only fades, for a shorter time. */
  praise: 700,
  praiseReduced: 480,
  /** "FINALE!" stays up while the launches streak in. */
  finaleWord: 1100,
  /** The board's motion clock stands still this long at the impact of a big moment. */
  hitStop: 40,
  /** One wave clearing at least this many gems earns "Awesome!" when no cascade word applies. */
  bigWave: 18,
} as const;

const CASCADE_WORDS: readonly PraiseWord[] = ['Great!', 'Awesome!', 'Amazing!', 'Unstoppable!', 'Legendary!'];

/**
 * The word for a clear: cascade 2 "Great!", 3 "Awesome!", 4 "Amazing!", 5 "Unstoppable!", 6 and
 * more "Legendary!". A first wave earns "Awesome!" when it clears `FEEL.bigWave` gems or comes
 * from a combo; an ordinary clear earns no word (it shows its score instead).
 */
export function praiseFor(cascade: number, cleared: number, combo = false): PraiseWord | null {
  if (cascade >= 2) return CASCADE_WORDS[Math.min(cascade - 2, CASCADE_WORDS.length - 1)]!;
  return cleared >= FEEL.bigWave || combo ? 'Awesome!' : null;
}

export interface Shake {
  /** ms */
  duration: number;
  /** Share of the board's size the camera moves at most. */
  intensity: number;
}

/** The strongest shake any one firing may cause, and the longest. */
export const SHAKE_CAP = { intensity: 0.008, duration: 420 } as const;

const SHAKE_WEIGHT: Partial<Record<SweepKind, number>> = { arrow: 0.6, cross: 0.8, wide: 0.8, bomb: 1, wipe: 0.38 };

/**
 * Camera shake for a firing that reaches `targets` cells: it grows with the square root of the
 * blast, so a Bomb + Bomb shakes about five times as hard as a lone Arrow, and is capped. A wipe
 * rolls on for its whole slow wave; Butterflies and the Hammer shake only for what they carry.
 */
export function shakeFor(kind: SweepKind, targets: number, combo?: Combo): Shake | null {
  const weight = SHAKE_WEIGHT[kind];
  if (!weight || targets <= 0) return null;
  const boost = combo === 'bomb-bomb' ? 1.2 : 1;
  const intensity = Math.min(SHAKE_CAP.intensity, Math.max(0.0008, 0.0009 * Math.sqrt(targets) * weight * boost));
  const duration = kind === 'wipe' ? 900 : Math.min(SHAKE_CAP.duration, Math.max(140, 120 + 6 * targets));
  return { duration, intensity };
}

/** Whether a firing is a big moment that earns the hit-stop: any combo, or a Rainbow Orb. */
export function bigMoment(special: string | undefined, combo: Combo | undefined): boolean {
  return Boolean(combo) || special === 'rainbow';
}

export interface DropInTiming {
  /** ms between neighbouring lanes (columns, or rows for sideways gravity). */
  lane: number;
  /** ms between neighbouring gems of one lane, the deepest first. */
  rank: number;
  /** ms each gem takes to fall in. */
  fall: number;
  /** ms until the last gem has landed. */
  landed: number;
}

/**
 * The level-start drop-in: lanes start one after another and each lane's gems land deepest first,
 * so the whole board has landed in about 600 to 700 ms, whatever its size (the landing squash adds
 * about 100 ms more).
 */
export function dropInTiming(lanes: number, depth: number): DropInTiming {
  const lane = lanes > 1 ? Math.min(36, 250 / (lanes - 1)) : 0;
  const rank = depth > 1 ? Math.min(10, 70 / (depth - 1)) : 0;
  const fall = 330;
  return { lane, rank, fall, landed: lane * Math.max(0, lanes - 1) + rank * Math.max(0, depth - 1) + fall };
}

/** The finale: the word pops, then each launch streaks in as a comet and spins into its Arrow. */
export const FINALE = {
  /** The first comet leaves this long after "FINALE!" pops. */
  lead: 200,
  /** Between comets. */
  stagger: 60,
  /** A comet's flight to its cell. */
  flight: 280,
  /** The gem's spin into its Arrow after the comet lands. */
  spin: 170,
  /** Between the Arrows of the finale wave firing, unless a sweep sets one off sooner. */
  fire: 60,
  /** Reduced motion: the gems turn into Arrows at once and the board holds this long. */
  reduced: 260,
} as const;

/** When launch `index` (0-based) lands on its cell, in ms after the finale event. */
export function finaleLanding(index: number): number {
  return FINALE.lead + index * FINALE.stagger + FINALE.flight;
}

/** When the finale's last launch has become an Arrow and the wave may fire (ms after the finale event). */
export function finaleArmed(launches: number): number {
  return launches > 0 ? finaleLanding(launches - 1) + FINALE.spin : 0;
}
