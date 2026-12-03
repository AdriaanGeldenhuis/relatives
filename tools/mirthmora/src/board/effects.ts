import type Phaser from 'phaser';
import type { BoardEvent, GemColor, Position } from '../core/types';

export const CELL = 72;
export const center = ({ row, col }: Position) => ({ x: (col + 0.5) * CELL, y: (row + 0.5) * CELL });

type Vec = ReturnType<typeof center>;
type SpecialEffect = Extract<BoardEvent, { type: 'effect' }>;
type Spark = Vec & { vx: number; vy: number; age: number; lifetime: number; size: number; color: number };
type Spell = {
  event: SpecialEffect;
  start: Vec;
  destinations: Vec[];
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
const MAX_SPARKS = 135;
const MAX_SPELLS = 28;

function stroke(graphics: Phaser.GameObjects.Graphics, from: Vec, to: Vec): void {
  graphics.lineBetween(from.x, from.y, to.x, to.y);
}

export class BoardEffects {
  private readonly sparks: Spark[] = [];
  private readonly pool: Spark[] = [];
  private readonly spells: Spell[] = [];
  private readonly graphics: Phaser.GameObjects.Graphics;

  constructor(scene: Phaser.Scene) {
    this.graphics = scene.add.graphics().setDepth(30);
  }

  burst(at: Position, color?: GemColor, quantity = 7): void {
    const { x, y } = center(at);
    for (let index = 0; index < quantity && this.sparks.length < MAX_SPARKS; index++) {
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

  cast(event: SpecialEffect, duration: number): void {
    if (this.spells.length >= MAX_SPELLS) return;
    this.spells.push({ event, start: center(event.at), destinations: event.targets.map(center), age: 0, duration });
  }

  update(delta: number, reducedFlashing: boolean): void {
    if (!this.sparks.length && !this.spells.length) {
      if (this.graphics.visible) this.graphics.clear().setVisible(false);
      return;
    }
    this.graphics.clear().setVisible(true);
    for (let index = this.sparks.length - 1; index >= 0; index--) {
      const spark = this.sparks[index];
      spark.age += delta;
      if (spark.age >= spark.lifetime) {
        this.pool.push(spark);
        this.sparks.splice(index, 1);
        continue;
      }
      spark.x += spark.vx * delta * 0.001;
      spark.y += spark.vy * delta * 0.001;
      spark.vy += 130 * delta * 0.001;
      const alpha = (1 - spark.age / spark.lifetime) * (reducedFlashing ? 0.46 : 0.86);
      this.graphics.fillStyle(spark.color, alpha);
      this.graphics.fillRect(spark.x, spark.y, spark.size, spark.size);
    }
    for (let index = this.spells.length - 1; index >= 0; index--) {
      const spell = this.spells[index];
      spell.age += delta;
      if (spell.age >= spell.duration) {
        this.spells.splice(index, 1);
        continue;
      }
      this.paintSpell(spell, reducedFlashing);
    }
  }

  private paintSpell(spell: Spell, reducedFlashing: boolean): void {
    const { event, start, destinations, age, duration } = spell;
    const time = age / duration;
    const opacity = (1 - time) * (reducedFlashing ? 0.31 : 0.87);
    const graphics = this.graphics;
    const code = event.combo ?? event.special ?? '';
    if (code.includes('butterfly')) {
      for (const end of destinations.slice(0, 4)) {
        const point = {
          x: start.x + (end.x - start.x) * time,
          y: start.y + (end.y - start.y) * time - Math.sin(Math.PI * time) * CELL * 0.72,
        };
        graphics.lineStyle(2, 0xd9abff, opacity * 0.55);
        stroke(graphics, { x: point.x - (end.x - start.x) * 0.12, y: point.y + 10 }, point);
        graphics.fillStyle(0xffe99d, reducedFlashing ? 0.60 : 0.96);
        const wing = 6 + Math.sin(time * 28) * 3;
        graphics.fillEllipse(point.x - 5, point.y - 1, wing, 12);
        graphics.fillEllipse(point.x + 5, point.y - 1, wing, 12);
        graphics.fillStyle(0xf6daff, opacity);
        graphics.fillCircle(end.x, end.y, 4 + time * 15);
      }
    }
    if (code.includes('lightning') && !code.startsWith('butterfly')) {
      const paths = destinations.filter((destination) => destination.x === start.x || destination.y === start.y);
      for (const end of paths.length ? paths : destinations.slice(0, 9)) {
        const mid = { x: (start.x + end.x) * 0.5 + 4, y: (start.y + end.y) * 0.5 - 4 };
        graphics.lineStyle(8, 0x79d9ff, opacity * 0.17);
        stroke(graphics, start, end);
        graphics.lineStyle(2, 0xc8faff, opacity);
        stroke(graphics, start, mid);
        stroke(graphics, mid, end);
      }
    }
    if (code.includes('bomb')) {
      const radius = CELL * (0.2 + time * (code === 'bomb-bomb' ? 3.4 : 2.5));
      graphics.lineStyle(2 + 5 * (1 - time), 0xffc682, opacity);
      graphics.strokeCircle(start.x, start.y, radius);
      graphics.lineStyle(2, 0xe069e5, opacity * 0.7);
      graphics.strokeCircle(start.x, start.y, radius * 0.81);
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
