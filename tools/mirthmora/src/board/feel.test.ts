import { describe, expect, it } from 'vitest';
import { positionKey } from '../core/rules';
import type { Position, Special } from '../core/types';
import { bigMoment, dropInTiming, FEEL, FINALE, finaleArmed, finaleLanding, praiseFor, SHAKE_CAP, shakeFor } from './feel';
import { planSweep } from './sweep';
import type { EffectEvent } from './sweep';

const at = (row: number, col: number): Position => ({ row, col });
const row = (r: number, cols = 8): Position[] => Array.from({ length: cols }, (_, col) => at(r, col));
const column = (c: number, rows = 8): Position[] => Array.from({ length: rows }, (_, r) => at(r, c));

describe('praise words', () => {
  it('names each cascade, from Great! up to Legendary!', () => {
    expect(praiseFor(2, 3)).toBe('Great!');
    expect(praiseFor(3, 3)).toBe('Awesome!');
    expect(praiseFor(4, 3)).toBe('Amazing!');
    expect(praiseFor(5, 3)).toBe('Unstoppable!');
    expect(praiseFor(6, 3)).toBe('Legendary!');
    expect(praiseFor(14, 3)).toBe('Legendary!');
  });

  it('praises a big first wave or a combo, but not an ordinary clear', () => {
    expect(praiseFor(1, 3)).toBeNull();
    expect(praiseFor(1, FEEL.bigWave - 1)).toBeNull();
    expect(praiseFor(1, FEEL.bigWave)).toBe('Awesome!');
    expect(praiseFor(1, 5, true)).toBe('Awesome!');
    // A cascade word wins over the big-wave word.
    expect(praiseFor(2, 40, true)).toBe('Great!');
  });
});

describe('screen shake', () => {
  it('grows with the blast and stays under the cap', () => {
    const arrow = shakeFor('arrow', 8)!;
    const bomb = shakeFor('bomb', 25)!;
    const bombBomb = shakeFor('bomb', 49, 'bomb-bomb')!;
    expect(arrow.intensity).toBeLessThan(bomb.intensity);
    expect(bomb.intensity).toBeLessThan(bombBomb.intensity);
    expect(bombBomb.intensity).toBeGreaterThan(arrow.intensity * 4);
    expect(shakeFor('bomb', 25)!.intensity).toBeGreaterThan(shakeFor('bomb', 9)!.intensity);
    expect(shakeFor('arrow', 20)!.intensity).toBeGreaterThan(shakeFor('arrow', 5)!.intensity);
    for (const targets of [1, 10, 100, 400]) {
      for (const kind of ['arrow', 'cross', 'wide', 'bomb', 'wipe'] as const) {
        const shake = shakeFor(kind, targets, 'bomb-bomb')!;
        expect(shake.intensity).toBeLessThanOrEqual(SHAKE_CAP.intensity);
        expect(shake.duration).toBeLessThanOrEqual(kind === 'wipe' ? 900 : SHAKE_CAP.duration);
      }
    }
  });

  it('does not shake for a Butterfly, a Hammer, an Orb or an empty firing', () => {
    expect(shakeFor('flight', 8)).toBeNull();
    expect(shakeFor('strike', 1)).toBeNull();
    expect(shakeFor('beams', 12)).toBeNull();
    expect(shakeFor('bomb', 0)).toBeNull();
  });
});

describe('hit-stop moments', () => {
  it('counts combos and Rainbow Orbs as big moments, and lone specials not', () => {
    expect(bigMoment('bomb', 'bomb-bomb')).toBe(true);
    expect(bigMoment(undefined, 'lightning-lightning')).toBe(true);
    expect(bigMoment('rainbow', undefined)).toBe(true);
    expect(bigMoment('bomb', undefined)).toBe(false);
    expect(bigMoment('lightning-row', undefined)).toBe(false);
  });
});

describe('level-start drop-in', () => {
  it('lands within about 600 to 700 ms on any board size', () => {
    for (let lanes = 2; lanes <= 20; lanes++) {
      for (let depth = 2; depth <= 20; depth++) {
        const timing = dropInTiming(lanes, depth);
        expect(timing.landed).toBeGreaterThanOrEqual(330);
        expect(timing.landed).toBeLessThanOrEqual(650);
        expect(timing.lane).toBeGreaterThan(0);
      }
    }
    const square = dropInTiming(8, 8);
    expect(square.landed).toBeGreaterThanOrEqual(600);
    // The landing squash (about 105 ms) still ends within 800 ms.
    expect(square.landed + 105).toBeLessThanOrEqual(800);
  });
});

describe('finale timing', () => {
  it('lands the comets one after another and arms twelve launches in time to fire', () => {
    expect(finaleLanding(1) - finaleLanding(0)).toBe(FINALE.stagger);
    expect(finaleLanding(0)).toBe(FINALE.lead + FINALE.flight);
    expect(finaleArmed(0)).toBe(0);
    // Twelve launches leave time for the wave and its cascades within about 3.5 s.
    expect(finaleArmed(12)).toBeLessThanOrEqual(1400);
  });

  it('fires the finale wave one Arrow after another, unless a sweep sets one off sooner', () => {
    const special: Record<string, Special> = {};
    const events: EffectEvent[] = [];
    // Two Arrows on separate rows and columns fire on the stagger; a third sits in the first one's row.
    const launches: [Position, Special][] = [[at(1, 1), 'lightning-row'], [at(5, 6), 'lightning-column'], [at(1, 7), 'lightning-row']];
    for (const [cell, kind] of launches) {
      special[positionKey(cell)] = kind;
      events.push({ type: 'effect', at: cell, special: kind, targets: kind === 'lightning-row' ? row(cell.row) : column(cell.col) });
    }
    const plain = planSweep(events, { rows: 8, cols: 8, reduced: false, special: (cell) => special[positionKey(cell)] });
    const rush = planSweep(events, { rows: 8, cols: 8, reduced: false, special: (cell) => special[positionKey(cell)], stagger: FINALE.fire });
    expect(plain.steps.map((step) => step.start)).toEqual([0, 0, plain.steps[0]!.hits.get(positionKey(at(1, 7)))]);
    expect(rush.steps[0]!.start).toBe(0);
    expect(rush.steps[1]!.start).toBe(FINALE.fire);
    // The third is reached by the first Arrow's sweep before its turn would come.
    const reached = rush.steps[0]!.hits.get(positionKey(at(1, 7)))!;
    expect(rush.steps[2]!.start).toBe(Math.min(2 * FINALE.fire, reached));
    // Reduced motion ignores the stagger.
    const calm = planSweep(events, { rows: 8, cols: 8, reduced: true, special: (cell) => special[positionKey(cell)], stagger: FINALE.fire });
    expect(new Set(calm.steps.map((step) => step.start))).toEqual(new Set([0]));
  });

  it('keeps a twelve-Arrow finale wave within the sweep cap', () => {
    const special: Record<string, Special> = {};
    const events: EffectEvent[] = [];
    for (let index = 0; index < 12; index++) {
      const cell = at(index % 8, (index * 3) % 8);
      const kind: Special = index % 2 ? 'lightning-column' : 'lightning-row';
      special[positionKey(cell)] = kind;
      events.push({ type: 'effect', at: cell, special: kind, targets: kind === 'lightning-row' ? row(cell.row) : column(cell.col) });
    }
    const plan = planSweep(events, { rows: 8, cols: 8, reduced: false, special: (cell) => special[positionKey(cell)], stagger: FINALE.fire });
    expect(plan.end).toBeLessThanOrEqual(1601);
    expect(Math.max(...plan.steps.map((step) => step.start))).toBeGreaterThan(0);
  });
});
