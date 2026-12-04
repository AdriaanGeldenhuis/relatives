import { describe, expect, it } from 'vitest';
import { positionKey } from '../core/rules';
import type { Position, Special } from '../core/types';
import { planSweep, SWEEP } from './sweep';
import type { EffectEvent } from './sweep';

const at = (row: number, col: number): Position => ({ row, col });
const row = (r: number, cols = 8): Position[] => Array.from({ length: cols }, (_, col) => at(r, col));
const area = (center: Position, radius: number): Position[] => {
  const cells: Position[] = [];
  for (let r = center.row - radius; r <= center.row + radius; r++) {
    for (let c = center.col - radius; c <= center.col + radius; c++) if (r >= 0 && r < 8 && c >= 0 && c < 8) cells.push(at(r, c));
  }
  return cells;
};
const options = (specials: Record<string, Special>, reduced = false) => ({
  rows: 8, cols: 8, reduced, special: (cell: Position) => specials[positionKey(cell)],
});

describe('sweep planning', () => {
  it('shows a single Arrow for at least the minimum and sweeps out from it cell by cell', () => {
    const arrow: EffectEvent = { type: 'effect', at: at(3, 2), special: 'lightning-row', targets: row(3) };
    const plan = planSweep([arrow], options({ [positionKey(at(3, 2))]: 'lightning-row' }));
    const [step] = plan.steps;
    expect(step.end - step.start).toBeGreaterThanOrEqual(SWEEP.minimum);
    const near = plan.hits.get(positionKey(at(3, 3)))!;
    const far = plan.hits.get(positionKey(at(3, 7)))!;
    expect(far - near).toBeCloseTo(4 * SWEEP.arrowCell);
    // The Arrow itself pops as it fires.
    expect(plan.hits.get(positionKey(at(3, 2)))).toBe(step.fire);
  });

  it('lights the fuse before a Bomb blasts', () => {
    const bomb: EffectEvent = { type: 'effect', at: at(4, 4), special: 'bomb', targets: area(at(4, 4), 2) };
    const plan = planSweep([bomb], options({ [positionKey(at(4, 4))]: 'bomb' }));
    const [step] = plan.steps;
    expect(step.fire - step.start).toBe(SWEEP.bombFuse);
    expect(step.end - step.start).toBeGreaterThanOrEqual(SWEEP.minimum);
    expect(plan.hits.get(positionKey(at(2, 2)))!).toBeGreaterThan(plan.hits.get(positionKey(at(4, 5)))!);
  });

  it('starts a chained special when the sweep reaches it', () => {
    const arrow: EffectEvent = { type: 'effect', at: at(3, 1), special: 'lightning-row', targets: row(3) };
    const bomb: EffectEvent = { type: 'effect', at: at(3, 6), special: 'bomb', targets: area(at(3, 6), 2) };
    const specials = { [positionKey(at(3, 1))]: 'lightning-row', [positionKey(at(3, 6))]: 'bomb' } as Record<string, Special>;
    const plan = planSweep([arrow, bomb], options(specials));
    const [first, second] = plan.steps;
    expect(second.start).toBe(first.hits.get(positionKey(at(3, 6))));
    // The Bomb pops when it blasts, not when the Arrow's heads pass it.
    expect(plan.hits.get(positionKey(at(3, 6)))).toBe(second.fire);
  });

  it('speeds a long chain up to stay near the cap, but never below the minimum per firing', () => {
    const specials: Record<string, Special> = {};
    const events: EffectEvent[] = [];
    for (let r = 0; r < 8; r++) {
      const cell = at(r, r);
      const special: Special = r % 2 ? 'lightning-column' : 'bomb';
      specials[positionKey(cell)] = special;
      events.push({ type: 'effect', at: cell, special, targets: special === 'bomb' ? area(cell, 2) : Array.from({ length: 8 }, (_, rr) => at(rr, r)) });
    }
    const plan = planSweep(events, options(specials));
    expect(plan.end).toBeLessThanOrEqual(SWEEP.cap + 1);
    for (const step of plan.steps) expect(step.end - step.start).toBeGreaterThanOrEqual(SWEEP.minimum);
  });

  it('shows everything at once and briefly with reduced motion', () => {
    const bomb: EffectEvent = { type: 'effect', at: at(4, 4), special: 'bomb', targets: area(at(4, 4), 2) };
    const plan = planSweep([bomb], options({ [positionKey(at(4, 4))]: 'bomb' }, true));
    expect(new Set(plan.hits.values())).toEqual(new Set([SWEEP.reducedLead]));
    expect(plan.end).toBe(SWEEP.reducedEnd);
  });
});
