import type Phaser from 'phaser';
import type { BoardEvent, GemColor, Position } from '../core/types';

export const CELL = 72;
export const center = ({ row, col }: Position) => ({ x: (col + 0.5) * CELL, y: (row + 0.5) * CELL });

type Vec = ReturnType<typeof center>;
type SpecialEffect = Extract<BoardEvent, { type: 'effect' }>;
type Spark = Vec & { vx: number; vy: number; age: number; lifetime: number; size: number; color: number };
type Shard = Spark & { angle: number; spin: number };
type Spell = {
  event: SpecialEffect;
  start: Vec;
  destinations: Vec[];
  bolts: Vec[];
  age: number;
  duration: number;
};

const SPARK_COLORS: Record<GemColor, number> = {
  ruby: 0xff739c,
  sapphire: 0x70dfff,
  gold: 0xffe385,
  emerald: 0x76f6be,
  amethyst: 0xd7a0ff,
  amber: 0xffa667,
};
const SHARD_COLORS: Record<GemColor, number> = {
  ruby: 0xff4f7e,
  sapphire: 0x4fc8ff,
  gold: 0xffd34f,
  emerald: 0x45e8a2,
  amethyst: 0xc27dff,
  amber: 0xff8a3d,
};
const LIMITS = {
  high: { sparks: 108, shards: 72 },
  low: { sparks: 40, shards: 18 },
};
const MAX_SPELLS = 18;
const SHARD_GRAVITY = 980;

function stroke(graphics: Phaser.GameObjects.Graphics, from: Vec, to: Vec): void {
  graphics.lineBetween(from.x, from.y, to.x, to.y);
}

function lightningEnds(start: Vec, targets: Vec[]): Vec[] {
  const ends = new Map<string, Vec>();
  for (const target of targets) {
    const x = Math.sign(target.x - start.x);
    const y = Math.sign(target.y - start.y);
    if (Math.abs(x) === Math.abs(y)) continue;
    const key = `${x}:${y}`;
    const edge = ends.get(key);
    if (!edge || Math.abs(target.x - start.x) + Math.abs(target.y - start.y) > Math.abs(edge.x - start.x) + Math.abs(edge.y - start.y)) {
      ends.set(key, target);
    }
  }
  return [...ends.values()];
}

/** Removes an item in O(1) without allocating; draw order of particles does not matter. */
function release<T>(items: T[], index: number, pool?: T[]): void {
  const item = items[index];
  const last = items.pop()!;
  if (index < items.length) items[index] = last;
  pool?.push(item);
}

export class BoardEffects {
  private readonly sparks: Spark[] = [];
  private readonly pool: Spark[] = [];
  private readonly shards: Shard[] = [];
  private readonly shardPool: Shard[] = [];
  private readonly spells: Spell[] = [];
  private readonly graphics: Phaser.GameObjects.Graphics;
  private readonly limits: typeof LIMITS.high;

  constructor(scene: Phaser.Scene, quality: 'low' | 'high' = 'high') {
    this.graphics = scene.add.graphics().setDepth(30);
    this.limits = LIMITS[quality];
  }

  reset(): void {
    this.pool.push(...this.sparks);
    this.sparks.length = 0;
    this.shardPool.push(...this.shards);
    this.shards.length = 0;
    this.spells.length = 0;
    this.graphics.clear().setVisible(false);
  }

  burst(at: Position, color?: GemColor, quantity = 7): void {
    const { x, y } = center(at);
    for (let index = 0; index < quantity && this.sparks.length < this.limits.sparks; index++) {
      const spark = this.pool.pop() ?? { x, y, vx: 0, vy: 0, age: 0, lifetime: 0, size: 0, color: 0 };
      const angle = index / quantity * Math.PI * 2 + Math.random() * 0.4;
      const speed = 45 + Math.random() * 120;
      spark.x = x;
      spark.y = y;
      spark.vx = Math.cos(angle) * speed;
      spark.vy = Math.sin(angle) * speed;
      spark.lifetime = 230 + Math.random() * 220;
      spark.age = 0;
      spark.size = 1.1 + Math.random() * 2.5;
      spark.color = color ? SPARK_COLORS[color] : 0xffe9a4;
      this.sparks.push(spark);
    }
  }

  /** Gem-coloured shards thrown out of a popping gem; they tumble and fall with gravity. */
  shatter(at: Position, color: GemColor | undefined, quantity: number): void {
    const { x, y } = center(at);
    for (let index = 0; index < quantity && this.shards.length < this.limits.shards; index++) {
      const shard = this.shardPool.pop()
        ?? { x, y, vx: 0, vy: 0, age: 0, lifetime: 0, size: 0, color: 0, angle: 0, spin: 0 };
      const angle = (index + Math.random() * 0.6) / quantity * Math.PI * 2;
      const speed = 150 + Math.random() * 150;
      shard.x = x + Math.cos(angle) * 9;
      shard.y = y + Math.sin(angle) * 9;
      shard.vx = Math.cos(angle) * speed;
      shard.vy = Math.sin(angle) * speed - 150;
      shard.lifetime = 300 + Math.random() * 160;
      shard.age = 0;
      shard.size = 4.5 + Math.random() * 3.5;
      shard.angle = Math.random() * Math.PI * 2;
      shard.spin = (Math.random() - 0.5) * 22;
      shard.color = color ? SHARD_COLORS[color] : 0xffe9a4;
      this.shards.push(shard);
    }
  }

  cast(event: SpecialEffect, duration: number): void {
    if (this.spells.length >= MAX_SPELLS) return;
    const start = center(event.at);
    const destinations = event.targets.map(center);
    const strike = event.combo === 'butterfly-lightning' ? destinations[0] ?? start : start;
    this.spells.push({ event, start, destinations, bolts: lightningEnds(strike, destinations), age: 0, duration });
  }

  /** Advances and draws every particle and spell; returns whether any of them is still showing. */
  update(delta: number, reducedFlashing: boolean): boolean {
    if (!this.sparks.length && !this.shards.length && !this.spells.length) {
      if (this.graphics.visible) this.graphics.clear().setVisible(false);
      return false;
    }
    const graphics = this.graphics.clear().setVisible(true);
    const seconds = delta * 0.001;
    for (let index = this.shards.length - 1; index >= 0; index--) {
      const shard = this.shards[index];
      shard.age += delta;
      if (shard.age >= shard.lifetime) {
        release(this.shards, index, this.shardPool);
        continue;
      }
      shard.x += shard.vx * seconds;
      shard.y += shard.vy * seconds;
      shard.vy += SHARD_GRAVITY * seconds;
      shard.angle += shard.spin * seconds;
      const life = shard.age / shard.lifetime;
      const alpha = (1 - life * life) * (reducedFlashing ? 0.55 : 0.95);
      const size = shard.size * (1 - life * 0.45);
      const cos = Math.cos(shard.angle) * size;
      const sin = Math.sin(shard.angle) * size;
      graphics.fillStyle(shard.color, alpha);
      graphics.fillTriangle(shard.x + cos, shard.y + sin, shard.x - sin * 0.55, shard.y + cos * 0.55, shard.x - cos * 0.8, shard.y - sin * 0.8);
      if (!reducedFlashing) {
        graphics.fillStyle(0xffffff, alpha * 0.55);
        graphics.fillTriangle(shard.x + cos * 0.7, shard.y + sin * 0.7, shard.x - sin * 0.3, shard.y + cos * 0.3, shard.x, shard.y);
      }
    }
    for (let index = this.sparks.length - 1; index >= 0; index--) {
      const spark = this.sparks[index];
      spark.age += delta;
      if (spark.age >= spark.lifetime) {
        release(this.sparks, index, this.pool);
        continue;
      }
      spark.x += spark.vx * seconds;
      spark.y += spark.vy * seconds;
      spark.vy += 130 * seconds;
      const alpha = (1 - spark.age / spark.lifetime) * (reducedFlashing ? 0.46 : 0.86);
      graphics.fillStyle(spark.color, alpha);
      graphics.fillCircle(spark.x, spark.y, spark.size * 0.7);
      if (!reducedFlashing && spark.size > 3) {
        graphics.lineStyle(0.95, spark.color, alpha * 0.85);
        graphics.lineBetween(spark.x - spark.size, spark.y, spark.x + spark.size, spark.y);
        graphics.lineBetween(spark.x, spark.y - spark.size, spark.x, spark.y + spark.size);
      }
    }
    for (let index = this.spells.length - 1; index >= 0; index--) {
      const spell = this.spells[index];
      spell.age += delta;
      if (spell.age >= spell.duration) {
        release(this.spells, index);
        continue;
      }
      this.paintSpell(spell, reducedFlashing);
    }
    return true;
  }

  private paintSpell(spell: Spell, reducedFlashing: boolean): void {
    const { event, start, destinations, age, duration } = spell;
    const time = age / duration;
    const brightness = reducedFlashing ? 0.39 : 0.94;
    const opacity = (1 - time) * brightness;
    const graphics = this.graphics;
    const code = event.combo ?? event.special ?? '';
    const impact = code.startsWith('butterfly-') ? destinations[0] ?? start : start;
    if (code.includes('butterfly')) {
      const targets = code === 'rainbow-butterfly' ? destinations.slice(0, 4) : destinations.slice(0, 1);
      const flight = Math.min(1, time / 0.76);
      for (const end of targets) {
        const point = {
          x: start.x + (end.x - start.x) * flight,
          y: start.y + (end.y - start.y) * flight - Math.sin(Math.PI * flight) * CELL * 0.76,
        };
        graphics.lineStyle(2, 0xd9abff, opacity * 0.55);
        stroke(graphics, { x: point.x - (end.x - start.x) * 0.12, y: point.y + 10 }, point);
        graphics.fillStyle(0xffe99d, brightness);
        const wing = 6 + Math.sin(time * 31) * 3;
        graphics.fillEllipse(point.x - 5, point.y - 1, wing, 15);
        graphics.fillEllipse(point.x + 5, point.y - 1, wing, 15);
        graphics.fillStyle(0xdba3ff, brightness);
        graphics.fillEllipse(point.x, point.y, 3.5, 11);
        graphics.lineStyle(2.5, 0xf6daff, brightness * (flight === 1 ? 0.85 : 0.37));
        graphics.strokeCircle(end.x, end.y, 11 + time * 5);
      }
    }
    if (code.includes('lightning') && (code !== 'butterfly-lightning' || time > 0.67)) {
      const travel = code === 'butterfly-lightning' ? Math.min(1, (time - 0.67) * 9) : Math.min(1, time * 5.2);
      for (const tip of spell.bolts) {
        const end = { x: impact.x + (tip.x - impact.x) * travel, y: impact.y + (tip.y - impact.y) * travel };
        const mid = { x: (impact.x + end.x) * 0.5 + 3, y: (impact.y + end.y) * 0.5 - 3 };
        graphics.lineStyle(13, 0x79d9ff, opacity * 0.24);
        stroke(graphics, impact, end);
        graphics.lineStyle(4, 0xe7fbff, opacity);
        stroke(graphics, impact, mid);
        stroke(graphics, mid, end);
      }
    }
    if (code === 'bomb' || code === 'bomb-bomb' || code === 'lightning-bomb' || code === 'butterfly-bomb') {
      const detonation = code === 'butterfly-bomb' ? 0.72 : 0.36;
      if (time < detonation) {
        const charge = time / detonation;
        graphics.fillStyle(0xffb859, brightness * 0.48);
        graphics.fillCircle(impact.x, impact.y, 12 + 10 * charge);
        graphics.lineStyle(2.5, 0xffdb99, brightness);
        graphics.strokeCircle(impact.x, impact.y, 29 - 12 * charge);
      } else {
        const wave = (time - detonation) / (1 - detonation);
        const radius = CELL * (0.22 + Math.sqrt(wave) * (code === 'bomb-bomb' ? 3.35 : 2.35));
        graphics.lineStyle(2 + 8 * (1 - wave), 0xffce84, brightness * (1 - wave));
        graphics.strokeCircle(impact.x, impact.y, radius);
        graphics.lineStyle(2, 0xef81e1, brightness * 0.65 * (1 - wave));
        graphics.strokeCircle(impact.x, impact.y, radius * 0.84);
      }
    }
    if (code.includes('rainbow')) {
      const palette = [0xf3adff, 0x82e6ff, 0xffba79, 0xddf795];
      for (const [index, end] of destinations.entries()) {
        const pulse = 1.8 + 10 * time;
        graphics.lineStyle(2, palette[index % palette.length], opacity);
        graphics.strokeCircle(end.x, end.y, pulse);
        if (index < 12) {
          graphics.lineStyle(1, palette[index % palette.length], opacity * 0.36);
          stroke(graphics, start, end);
        }
      }
    }
    if (!code) {
      graphics.lineStyle(3, 0xe5c8ff, opacity);
      for (const { x, y } of destinations) graphics.strokeCircle(x, y, 7 + 21 * time);
    }
  }
}
