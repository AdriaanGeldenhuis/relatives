/** Unsigned 32-bit LCG state is sufficient to restore an exact replay. */
export class RandomGenerator {
  constructor(public state: number) {
    this.state >>>= 0;
  }

  integer(max: number): number {
    this.state = (Math.imul(1_664_525, this.state) + 1_013_904_223) >>> 0;
    return Math.floor(this.state / 0x1_0000_0000 * max);
  }

  shuffled<T>(values: readonly T[]): T[] {
    const shuffled = [...values];
    for (let index = shuffled.length - 1; index > 0; index--) {
      const target = this.integer(index + 1);
      [shuffled[index], shuffled[target]] = [shuffled[target]!, shuffled[index]!];
    }
    return shuffled;
  }
}
