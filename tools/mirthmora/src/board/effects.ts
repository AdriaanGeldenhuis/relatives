import Phaser from 'phaser';
import type { GemColor, Position } from '../core/types';
import { ART } from './art/textures';
import { SWEEP } from './sweep';
import type { SweepStep } from './sweep';

export const CELL = 72;
export const center = ({ row, col }: Position) => ({ x: (col + 0.5) * CELL, y: (row + 0.5) * CELL });

type Spark = { x: number; y: number; vx: number; vy: number; age: number; lifetime: number; size: number; color: number; drag: number };
type Shard = Spark & { angle: number; spin: number };
type Flier = {
  container: Phaser.GameObjects.Container;
  wings: Phaser.GameObjects.Image;
  gem: Phaser.GameObjects.Image;
  load: Phaser.GameObjects.Image;
};
/** What a firing looks like: the gem colour of a flying Butterfly, and the art of the special it carries. */
export interface SpellLook {
  color?: GemColor;
  carry?: string;
  /** Gem colour of the carried special, when it shows a gem (an Arrow). */
  carryColor?: GemColor;
}
type Spell = {
  step: SweepStep;
  /** Scene time (ms) at which the wave started; the step's times count from here. */
  t0: number;
  reduced: boolean;
  x: number;
  y: number;
  /** A Butterfly's landing point. */
  lx: number;
  ly: number;
  /** Beams and the wipe: how far the farthest target is (board units). */
  radius: number;
  heads: Phaser.GameObjects.Image[];
  glow: Phaser.GameObjects.Image | null;
  flier: Flier | null;
  /** One-off moments already shown (the FIRED and LANDED bits). */
  done: number;
  /** Beams: how many have landed. */
  landed: number;
};

/** A finale launch streaking in from above the board to its cell along a gentle curve. */
type Comet = {
  x0: number;
  y0: number;
  /** The curve's control point. */
  cx: number;
  cy: number;
  x1: number;
  y1: number;
  /** Scene time (ms) it leaves, and how long it flies. */
  start: number;
  duration: number;
  color: number;
  head: Phaser.GameObjects.Image | null;
};

const FIRED = 1;
const LANDED = 2;
/** Trail samples behind a comet's head, and how far apart they are along its flight (0 to 1). */
const COMET_TRAIL = 8;
const COMET_GAP = 0.04;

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
const RAINBOW = [0xff5a7a, 0xffb347, 0xfff36b, 0x5dffa2, 0x4fd6ff, 0x8d7bff, 0xff6be3];
const LIMITS = {
  high: { sparks: 108, shards: 72 },
  low: { sparks: 40, shards: 18 },
};
const MAX_SPELLS = 40;
const HEADS = 24;
const GLOWS = 18;
const FLIERS = 4;
const SHARD_GRAVITY = 980;
/** Unit vectors for heads: right, left, down, up. */
const DIRECTIONS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const HEAD_SIZE = CELL * 1.35;

/** Removes an item in O(1) without allocating; draw order of particles does not matter. */
function release<T>(items: T[], index: number, pool?: T[]): void {
  const item = items[index];
  const last = items.pop()!;
  if (index < items.length) items[index] = last;
  pool?.push(item);
}

const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);

/** How many heads a firing needs: two or four directions, one or three lines each. */
function headCount(step: SweepStep): number {
  if (step.kind === 'flight') return step.carried === 'arrow' ? 2 : 0;
  if (step.kind !== 'arrow' && step.kind !== 'cross' && step.kind !== 'wide') return 0;
  return (step.axis === 'both' ? 4 : 2) * (step.reach * 2 + 1);
}

/**
 * The board's particles and firings. Firings follow a timed plan (see `sweep.ts`) and draw with one
 * Graphics object plus pooled sprites; nothing here allocates per frame.
 */
export class BoardEffects {
  private readonly sparks: Spark[] = [];
  private readonly pool: Spark[] = [];
  private readonly shards: Shard[] = [];
  private readonly shardPool: Shard[] = [];
  private readonly spells: Spell[] = [];
  private readonly heads: Phaser.GameObjects.Image[] = [];
  private readonly glows: Phaser.GameObjects.Image[] = [];
  private readonly fliers: Flier[] = [];
  /** Short-lived glows: a creation flash or a landing. */
  private readonly flares: { image: Phaser.GameObjects.Image; start: number; duration: number; size: number; alpha: number }[] = [];
  private readonly comets: Comet[] = [];
  private readonly cometPool: Comet[] = [];
  private readonly graphics: Phaser.GameObjects.Graphics;
  private readonly limits: typeof LIMITS.high;
  private width = 0;
  private height = 0;
  private dim = false;
  /** Scratch point for comet paths, so painting allocates nothing. */
  private readonly point = { x: 0, y: 0 };

  constructor(scene: Phaser.Scene, quality: 'low' | 'high' = 'high', gemArt = '') {
    this.graphics = scene.add.graphics().setDepth(30);
    this.limits = LIMITS[quality];
    for (let index = 0; index < HEADS; index++) {
      this.heads.push(scene.add.image(0, 0, ART.head).setDisplaySize(HEAD_SIZE, HEAD_SIZE).setDepth(32).setVisible(false));
    }
    for (let index = 0; index < GLOWS; index++) {
      this.glows.push(scene.add.image(0, 0, ART.glow).setBlendMode(Phaser.BlendModes.ADD).setDepth(31).setVisible(false));
    }
    for (let index = 0; index < FLIERS; index++) {
      const wings = scene.add.image(0, 0, ART.wings);
      const gem = scene.add.image(0, 2, gemArt, 'ruby');
      const load = scene.add.image(0, 30, ART.orb);
      const container = scene.add.container(0, 0, [load, wings, gem]).setDepth(33).setVisible(false);
      this.fliers.push({ container, wings, gem, load });
    }
  }

  /** The board's size in units; heads fly until they have left it. */
  setBoard(cols: number, rows: number): void {
    this.width = cols * CELL;
    this.height = rows * CELL;
  }

  reset(): void {
    this.pool.push(...this.sparks);
    this.sparks.length = 0;
    this.shardPool.push(...this.shards);
    this.shards.length = 0;
    for (let index = this.spells.length - 1; index >= 0; index--) this.finish(index);
    for (const flare of this.flares) this.glows.push(flare.image.setVisible(false));
    this.flares.length = 0;
    for (let index = this.comets.length - 1; index >= 0; index--) this.land(index);
    this.graphics.clear().setVisible(false);
  }

  /** Sparks from a cell, or from (x, y) when the gem has moved off its cell. */
  burst(at: Position, color?: GemColor, quantity = 7, x = (at.col + 0.5) * CELL, y = (at.row + 0.5) * CELL): void {
    this.burstAt(x, y, color ? SPARK_COLORS[color] : 0xffe9a4, quantity, 1);
  }

  /** Sparks flying out of a point; `force` scales their speed. */
  burstAt(x: number, y: number, color: number, quantity: number, force: number): void {
    for (let index = 0; index < quantity; index++) {
      const angle = index / quantity * Math.PI * 2 + Math.random() * 0.4;
      const speed = (45 + Math.random() * 120) * force;
      if (!this.spark(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, 230 + Math.random() * 220, 1.1 + Math.random() * 2.5, color)) return;
    }
  }

  private spark(x: number, y: number, vx: number, vy: number, lifetime: number, size: number, color: number, drag = 0): boolean {
    if (this.sparks.length >= this.limits.sparks) return false;
    const spark = this.pool.pop() ?? { x, y, vx: 0, vy: 0, age: 0, lifetime: 0, size: 0, color: 0, drag: 0 };
    spark.x = x;
    spark.y = y;
    spark.vx = vx;
    spark.vy = vy;
    spark.lifetime = lifetime;
    spark.age = 0;
    spark.size = size;
    spark.color = color;
    spark.drag = drag;
    this.sparks.push(spark);
    return true;
  }

  /** Gem-coloured shards thrown out of a popping gem; they tumble and fall with gravity. */
  shatter(at: Position, color: GemColor | undefined, quantity: number, x = (at.col + 0.5) * CELL, y = (at.row + 0.5) * CELL): void {
    for (let index = 0; index < quantity && this.shards.length < this.limits.shards; index++) {
      const shard = this.shardPool.pop()
        ?? { x, y, vx: 0, vy: 0, age: 0, lifetime: 0, size: 0, color: 0, drag: 0, angle: 0, spin: 0 };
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

  /** A soft glow that swells and fades at a point, starting `delay` ms after `now`. */
  flare(x: number, y: number, size: number, duration: number, now: number, delay = 0, alpha = 1): void {
    const image = this.glows.pop();
    if (!image) return;
    image.setPosition(x, y).setVisible(false);
    this.flares.push({ image, start: now + delay, duration, size, alpha });
  }

  /**
   * A finale launch: a comet in the gem's colour streaks from (x0, y0) to (x1, y1), leaving at scene
   * time `start` and arriving `duration` ms later, its path bent `bend` board units to one side.
   * The scene turns the gem into its Arrow when it arrives.
   */
  comet(x0: number, y0: number, x1: number, y1: number, start: number, duration: number, color: GemColor | undefined, bend: number): void {
    const comet = this.cometPool.pop()
      ?? { x0, y0, cx: 0, cy: 0, x1, y1, start, duration, color: 0, head: null };
    const dx = x1 - x0;
    const dy = y1 - y0;
    const span = Math.hypot(dx, dy) || 1;
    comet.x0 = x0;
    comet.y0 = y0;
    comet.x1 = x1;
    comet.y1 = y1;
    // The control point sits a third of the way along, pushed sideways: the comet curves in.
    comet.cx = x0 + dx * 0.35 - (dy / span) * bend;
    comet.cy = y0 + dy * 0.35 + (dx / span) * bend;
    comet.start = start;
    comet.duration = Math.max(1, duration);
    comet.color = color ? SPARK_COLORS[color] : 0xffe9a4;
    comet.head = null;
    this.comets.push(comet);
  }

  /** Shows one planned firing; its times count from `t0`, the wave's start in scene time. */
  cast(step: SweepStep, t0: number, look: SpellLook, reduced: boolean): void {
    if (this.spells.length >= MAX_SPELLS) return;
    const { x, y } = center(step.origin);
    const landing = step.landing ? center(step.landing) : null;
    let radius = 0;
    for (const { at } of step.order) radius = Math.max(radius, Math.hypot((at.col + 0.5) * CELL - x, (at.row + 0.5) * CELL - y));
    const spell: Spell = {
      step, t0, reduced, x, y, lx: landing?.x ?? x, ly: landing?.y ?? y, radius,
      heads: [], glow: null, flier: null, done: 0, landed: 0,
    };
    if (!reduced) {
      for (let count = headCount(step); count > 0 && this.heads.length; count--) spell.heads.push(this.heads.pop()!);
      if (step.kind !== 'strike') spell.glow = this.glows.pop() ?? null;
      if (step.kind === 'flight' && landing) {
        spell.flier = this.fliers.pop() ?? null;
        const flier = spell.flier;
        if (flier) {
          flier.gem.setTexture(flier.gem.texture.key, look.color ?? 'ruby').setDisplaySize(CELL * 0.66, CELL * 0.66);
          flier.wings.setDisplaySize(CELL * 1.2, CELL * 1.2);
          if (look.carry) {
            flier.load.setTexture(look.carry).setDisplaySize(CELL * 0.62, CELL * 0.62).setVisible(true);
          } else {
            flier.load.setVisible(false);
          }
          flier.container.setPosition(x, y).setScale(1).setRotation(0).setVisible(false);
        }
      }
    }
    this.spells.push(spell);
  }

  /** Advances and draws every particle and firing; returns whether any of them is still showing. */
  update(time: number, delta: number, reducedFlashing: boolean): boolean {
    this.dim = reducedFlashing;
    if (!this.sparks.length && !this.shards.length && !this.spells.length && !this.flares.length && !this.comets.length) {
      if (this.graphics.visible) this.graphics.clear().setVisible(false);
      return false;
    }
    const graphics = this.graphics.clear().setVisible(true);
    const seconds = delta * 0.001;
    // Firings first: they may throw sparks this frame.
    for (let index = this.spells.length - 1; index >= 0; index--) {
      const spell = this.spells[index];
      const local = time - spell.t0;
      if (local >= spell.step.end) {
        this.finish(index);
        continue;
      }
      if (local < spell.step.start) continue;
      if (spell.reduced) this.paintCalm(spell, local);
      else this.paintSpell(spell, local);
    }
    for (let index = this.comets.length - 1; index >= 0; index--) {
      const comet = this.comets[index];
      const t = (time - comet.start) / comet.duration;
      if (t >= 1) this.land(index);
      else if (t >= 0) this.paintComet(comet, t);
    }
    for (let index = this.flares.length - 1; index >= 0; index--) {
      const flare = this.flares[index];
      const t = (time - flare.start) / flare.duration;
      if (t >= 1) {
        this.glows.push(flare.image.setVisible(false));
        release(this.flares, index);
        continue;
      }
      if (t < 0) continue;
      const size = flare.size * (0.55 + 0.6 * Math.sqrt(t));
      flare.image.setDisplaySize(size, size).setAlpha(flare.alpha * (1 - t) * (1 - t) * (reducedFlashing ? 0.35 : 1)).setVisible(true);
    }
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
      if (spark.drag) {
        const keep = Math.max(0, 1 - spark.drag * seconds);
        spark.vx *= keep;
        spark.vy *= keep;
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
    return true;
  }

  /** Retires a comet: its head goes back to the pool. */
  private land(index: number): void {
    const comet = this.comets[index];
    if (comet.head) this.glows.push(comet.head.setVisible(false));
    comet.head = null;
    release(this.comets, index, this.cometPool);
  }

  /** Where a comet is at flight progress `u` (0 to 1) along its curve: written into `out`. */
  private cometAt(comet: Comet, u: number, out: { x: number; y: number }): void {
    const v = 1 - u;
    out.x = v * v * comet.x0 + 2 * v * u * comet.cx + u * u * comet.x1;
    out.y = v * v * comet.y0 + 2 * v * u * comet.cy + u * u * comet.y1;
  }

  /** A comet at flight time `t`: it speeds up as it falls in, with a tapering trail and a glowing head. */
  private paintComet(comet: Comet, t: number): void {
    const graphics = this.graphics;
    const bright = this.dim ? 0.4 : 1;
    const u = t * (0.35 + 0.65 * t);
    const point = this.point;
    this.cometAt(comet, u, point);
    const headX = point.x;
    const headY = point.y;
    // The trail: segments back along the path, narrowing and fading, a coloured band round a white core.
    let lastX = headX;
    let lastY = headY;
    for (let sample = 1; sample <= COMET_TRAIL; sample++) {
      const along = Math.max(0, u - sample * COMET_GAP * (0.5 + u));
      this.cometAt(comet, along, point);
      const fade = 1 - (sample - 0.5) / COMET_TRAIL;
      graphics.lineStyle(CELL * 0.34 * fade + 2, comet.color, 0.32 * fade * bright);
      graphics.lineBetween(lastX, lastY, point.x, point.y);
      graphics.lineStyle(CELL * 0.11 * fade + 1, this.dim ? comet.color : 0xfffbe8, 0.85 * fade * bright);
      graphics.lineBetween(lastX, lastY, point.x, point.y);
      lastX = point.x;
      lastY = point.y;
      if (along <= 0) break;
    }
    graphics.fillStyle(comet.color, 0.5 * bright);
    graphics.fillCircle(headX, headY, CELL * 0.2);
    if (!this.dim) {
      graphics.fillStyle(0xffffff, 0.95);
      graphics.fillCircle(headX, headY, CELL * 0.11);
    }
    // The head glow is taken from the pool only once the comet is in flight.
    comet.head ??= this.glows.pop() ?? null;
    comet.head?.setPosition(headX, headY).setDisplaySize(CELL * 1.3, CELL * 1.3).setAlpha(0.9 * bright).setVisible(true);
    if (Math.random() < 0.55) {
      this.spark(headX, headY, (Math.random() - 0.5) * 70, -20 - Math.random() * 40, 240 + Math.random() * 120, 1.2 + Math.random() * 2, comet.color, 1.5);
    }
  }

  private finish(index: number): void {
    const spell = this.spells[index];
    for (const head of spell.heads) this.heads.push(head.setVisible(false));
    spell.heads.length = 0;
    if (spell.glow) this.glows.push(spell.glow.setVisible(false));
    spell.glow = null;
    if (spell.flier) {
      spell.flier.container.setVisible(false);
      this.fliers.push(spell.flier);
    }
    spell.flier = null;
    release(this.spells, index);
  }

  private paintSpell(spell: Spell, local: number): void {
    const step = spell.step;
    switch (step.kind) {
      case 'arrow':
      case 'cross':
      case 'wide':
        this.paintCharge(spell, local, step.fire);
        this.paintHeads(spell, local, spell.x, spell.y, step.fire, 0);
        break;
      case 'bomb':
        this.paintBomb(spell, local, spell.x, spell.y, step.fire, step.reach, step.event.combo === 'bomb-bomb');
        break;
      case 'flight':
        this.paintFlight(spell, local);
        break;
      case 'beams':
        this.paintBeams(spell, local);
        break;
      case 'wipe':
        this.paintWipe(spell, local);
        break;
      case 'strike':
        this.paintStrike(spell, local);
        break;
    }
  }

  /** A glow gathers on the special until it fires, then blooms and fades. */
  private paintCharge(spell: Spell, local: number, fire: number): void {
    const glow = spell.glow;
    if (!glow) return;
    const step = spell.step;
    const before = fire - step.start;
    let size: number;
    let alpha: number;
    if (local < fire) {
      const t = before > 0 ? (local - step.start) / before : 1;
      size = CELL * (0.7 + 0.8 * t);
      alpha = 0.25 + 0.6 * t;
    } else {
      const t = clamp01((local - fire) / 220);
      size = CELL * (1.5 + 1.3 * t);
      alpha = 0.85 * (1 - t);
    }
    glow.setPosition(spell.x, spell.y).setDisplaySize(size, size).setAlpha(alpha * (this.dim ? 0.35 : 1)).setVisible(alpha > 0.01);
  }

  /**
   * Heads fly out from (x, y) at `step.pace` ms per cell after `fire`, leaving a glowing band
   * behind them that fades once they have left the board. `first` is the first head to use.
   */
  private paintHeads(spell: Spell, local: number, x: number, y: number, fire: number, first: number): void {
    const step = spell.step;
    if (local < fire) return;
    const graphics = this.graphics;
    const travelled = (local - fire) / step.pace * CELL;
    const lanes = step.kind === 'flight' ? 0 : step.reach;
    const big = lanes > 0 || step.axis === 'both';
    const longest = Math.max(this.width, this.height) + CELL;
    // The heads are gone once the farthest has left the board; then the band fades.
    let exit = 0;
    for (let index = 0; index < 4; index++) {
      if (!this.uses(step, index)) continue;
      exit = Math.max(exit, this.edge(index, x, y));
    }
    const gone = travelled - exit;
    const fade = gone <= 0 ? 1 : clamp01(1 - gone / (SWEEP.arrowTail / step.pace * CELL));
    const bright = (this.dim ? 0.4 : 1) * fade;
    let head = first;
    for (let index = 0; index < 4; index++) {
      if (!this.uses(step, index)) continue;
      const [dx, dy] = DIRECTIONS[index];
      const reach = Math.min(travelled, this.edge(index, x, y), longest);
      for (let lane = -lanes; lane <= lanes; lane++) {
        const ox = x + (dy !== 0 ? lane * CELL : 0);
        const oy = y + (dx !== 0 ? lane * CELL : 0);
        const tx = ox + dx * reach;
        const ty = oy + dy * reach;
        // The glowing band behind the head: a wide soft glow, a brighter middle, a white core.
        for (let layer = 0; layer < 3; layer++) {
          const thickness = layer === 0 ? CELL * 0.95 : layer === 1 ? CELL * 0.46 : 10;
          const alpha = (layer === 0 ? 0.2 : layer === 1 ? 0.38 : 0.95) * bright;
          graphics.fillStyle(layer === 2 ? 0xfffdf0 : layer === 1 ? 0xffe6a0 : 0xffc75e, alpha);
          if (dx !== 0) graphics.fillRect(Math.min(ox, tx), oy - thickness / 2, Math.abs(tx - ox), thickness);
          else graphics.fillRect(ox - thickness / 2, Math.min(oy, ty), thickness, Math.abs(ty - oy));
        }
        const sprite = spell.heads[head++];
        const flying = travelled < this.edge(index, x, y) + CELL * 0.6;
        if (sprite) {
          sprite.setVisible(flying && fade > 0);
          if (flying) {
            sprite.setPosition(tx, ty).setRotation(Math.atan2(dy, dx)).setAlpha(this.dim ? 0.6 : 1)
              .setDisplaySize(HEAD_SIZE * (big ? 1.2 : 1), HEAD_SIZE * (big ? 1.2 : 1));
          }
        } else if (flying) {
          // Out of pooled heads: draw a plain one.
          const size = CELL * 0.32;
          graphics.fillStyle(0xfff3c0, bright);
          graphics.fillTriangle(tx + dx * size, ty + dy * size, tx - dy * size, ty + dx * size, tx + dy * size, ty - dx * size);
        }
      }
    }
  }

  /** Whether heads fly in direction `index` (right, left, down, up). */
  private uses(step: SweepStep, index: number): boolean {
    if (step.axis === 'both') return true;
    return step.axis === 'row' ? index < 2 : index >= 2;
  }

  /** How far a head from (x, y) flies in direction `index` before it has left the board. */
  private edge(index: number, x: number, y: number): number {
    switch (index) {
      case 0: return this.width - x + CELL / 2;
      case 1: return x + CELL / 2;
      case 2: return this.height - y + CELL / 2;
      default: return y + CELL / 2;
    }
  }

  /** The fuse burns while heat gathers, then a flash, a shockwave ring to the blast's edge, and debris. */
  private paintBomb(spell: Spell, local: number, x: number, y: number, fire: number, reach: number, big: boolean): void {
    const glow = spell.glow;
    const graphics = this.graphics;
    const step = spell.step;
    const ring = step.pace;
    if (local < fire) {
      const t = clamp01((local - Math.min(step.start, fire - 1)) / Math.max(1, fire - step.start));
      glow?.setPosition(x, y).setDisplaySize(CELL * (0.9 + 0.9 * t), CELL * (0.9 + 0.9 * t))
        .setAlpha((0.2 + 0.5 * t) * (this.dim ? 0.35 : 1)).setVisible(true);
      // Sparks spit from the fuse.
      if (Math.random() < 0.7) {
        this.spark(x + CELL * 0.3, y - CELL * 0.4, (Math.random() - 0.3) * 90, -60 - Math.random() * 80, 220, 1.4 + Math.random() * 1.6, 0xffd27a);
      }
      return;
    }
    if (!(spell.done & FIRED)) {
      spell.done |= FIRED;
      this.burstAt(x, y, 0xffd08a, big ? 30 : 20, big ? 2.6 : 2);
      this.burstAt(x, y, 0xff8a5c, big ? 14 : 8, big ? 1.8 : 1.4);
    }
    const t = clamp01((local - fire) / ring);
    const edge = (reach * Math.SQRT2 + 0.25) * CELL;
    const radius = edge * (1 - (1 - t) * (1 - t));
    const after = clamp01((local - fire - ring) / SWEEP.bombTail);
    const bright = this.dim ? 0.4 : 1;
    if (glow) {
      // The flash fills the blast area at once, then fades as the ring runs out.
      const flash = this.dim ? 0.3 : 1;
      const size = edge * 2 * (0.75 + 0.3 * t);
      const alpha = flash * (1 - t) * (1 - t);
      glow.setPosition(x, y).setDisplaySize(size, size).setAlpha(alpha).setVisible(alpha > 0.02);
    }
    if (t < 1) {
      this.shock(x, y, t, radius, big ? Math.PI / 8 : 0);
    } else {
      graphics.lineStyle(2, 0xffe2a6, 0.5 * (1 - after) * bright);
      graphics.strokeCircle(x, y, edge * (1 + 0.08 * after));
    }
  }

  /** A blast at progress `t`: a fireball inside the shockwave ring and short rays bursting out ahead of it. */
  private shock(x: number, y: number, t: number, radius: number, turn: number): void {
    const graphics = this.graphics;
    const bright = this.dim ? 0.4 : 1;
    const fade = 1 - t;
    graphics.fillStyle(0xff9a4a, 0.34 * fade * fade * bright);
    graphics.fillCircle(x, y, radius * 0.7);
    if (!this.dim) {
      graphics.fillStyle(0xffffff, 0.75 * fade * fade * fade);
      graphics.fillCircle(x, y, CELL * 0.5 + radius * 0.3);
      graphics.lineStyle(4 + 5 * fade, 0xfff1c8, 0.8 * fade);
      for (let ray = 0; ray < 8; ray++) {
        const angle = ray * Math.PI / 4 + turn;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        graphics.lineBetween(x + cos * radius * 0.55, y + sin * radius * 0.55, x + cos * radius * 1.12, y + sin * radius * 1.12);
      }
    }
    graphics.lineStyle(4 + 12 * fade, 0xffe2a6, 0.95 * (1 - t * 0.6) * bright);
    graphics.strokeCircle(x, y, radius);
    graphics.lineStyle(3 + 5 * fade, 0xff6a2e, 0.85 * fade * bright);
    graphics.strokeCircle(x, y, radius * 0.86);
  }

  /** A Butterfly flies in an arc with a sparkle trail, lands with a burst, and fires what it carries. */
  private paintFlight(spell: Spell, local: number): void {
    const step = spell.step;
    const landed = step.landed ?? step.start;
    const flier = spell.flier;
    if (!step.landing) {
      if (!(spell.done & LANDED)) {
        spell.done |= LANDED;
        this.burstAt(spell.x, spell.y, 0xffc6f2, 12, 1.2);
      }
      return;
    }
    if (local < landed) {
      const t = clamp01((local - step.start) / Math.max(1, landed - step.start));
      const dx = spell.lx - spell.x;
      const dy = spell.ly - spell.y;
      const span = Math.hypot(dx, dy);
      const lift = Math.min(CELL * 2.2, CELL * 0.55 + span * 0.35);
      const ease = t * t * (3 - 2 * t);
      const px = spell.x + dx * ease;
      const py = spell.y + dy * ease - Math.sin(Math.PI * ease) * lift;
      if (flier) {
        const flap = Math.abs(Math.cos(local / 42));
        const size = 1 + 0.25 * Math.sin(Math.PI * t);
        flier.container.setPosition(px, py).setScale(size).setRotation(Math.max(-0.5, Math.min(0.5, dx / (span || 1) * 0.35))).setVisible(true);
        flier.wings.setScale(flier.wings.scaleY * (0.4 + 0.6 * flap), flier.wings.scaleY);
      }
      for (let count = 0; count < 2; count++) {
        this.spark(px + (Math.random() - 0.5) * 16, py + (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 40, 20 + Math.random() * 40,
          280 + Math.random() * 160, 1.4 + Math.random() * 2.2, Math.random() < 0.5 ? 0xffc6f2 : 0xfff1a8, 2);
      }
      if (spell.glow) spell.glow.setPosition(px, py).setDisplaySize(CELL * 1.3, CELL * 1.3).setAlpha(this.dim ? 0.15 : 0.4).setVisible(true);
      return;
    }
    if (!(spell.done & LANDED)) {
      spell.done |= LANDED;
      flier?.container.setVisible(false);
      this.burstAt(spell.lx, spell.ly, 0xffc6f2, 12, 1.4);
      this.burstAt(spell.lx, spell.ly, 0xfff1a8, 8, 1);
    }
    const t = clamp01((local - landed) / SWEEP.landing);
    const bright = this.dim ? 0.4 : 1;
    if (spell.glow) {
      const size = CELL * (1.2 + 1.2 * t);
      spell.glow.setPosition(spell.lx, spell.ly).setDisplaySize(size, size).setAlpha(0.9 * (1 - t) * bright).setVisible(t < 1);
    }
    if (t < 1) {
      this.graphics.lineStyle(3 + 3 * (1 - t), 0xffd0f6, 0.9 * (1 - t) * bright);
      this.graphics.strokeCircle(spell.lx, spell.ly, CELL * (0.25 + 0.6 * t));
    }
    const release = step.release ?? landed;
    if (step.carried === 'arrow') {
      this.paintHeads(spell, local, spell.lx, spell.ly, release, 0);
    } else if (step.carried === 'bomb' && local >= release) {
      this.paintBlast(spell, local, release);
    }
  }

  /** A carried Bomb's blast at a Butterfly's landing point. */
  private paintBlast(spell: Spell, local: number, release: number): void {
    const step = spell.step;
    const t = clamp01((local - release) / step.pace);
    if (t >= 1) return;
    const edge = (step.reach * Math.SQRT2 + 0.25) * CELL;
    if (!(spell.done & FIRED)) {
      spell.done |= FIRED;
      this.burstAt(spell.lx, spell.ly, 0xffd08a, 18, 2);
    }
    this.shock(spell.lx, spell.ly, t, edge * (1 - (1 - t) * (1 - t)), 0);
  }

  /** The Orb lifts in a glow, then sends a beam to each target in turn. */
  private paintBeams(spell: Spell, local: number): void {
    const step = spell.step;
    const graphics = this.graphics;
    const bright = this.dim ? 0.4 : 1;
    const order = step.order;
    const last = order.length ? order[order.length - 1].time : step.fire;
    if (spell.glow) {
      const lift = clamp01((local - step.start) / Math.max(1, step.fire - step.start));
      const ending = clamp01((local - last) / 200);
      const pulse = 1 + 0.08 * Math.sin(local / 40);
      const size = CELL * (0.8 + 0.9 * lift) * pulse;
      spell.glow.setPosition(spell.x, spell.y - 8 * lift).setDisplaySize(size, size)
        .setAlpha((0.3 + 0.55 * lift) * (1 - ending) * (this.dim ? 0.35 : 1)).setVisible(true);
    }
    const ox = spell.x;
    const oy = spell.y - 8;
    for (let index = 0; index < order.length; index++) {
      const { at, time } = order[index];
      const begin = time - step.travel;
      if (local < begin) break;
      const after = local - time;
      const alpha = after < 0 ? 1 : 1 - after / 200;
      if (alpha <= 0) continue;
      const reach = clamp01((local - begin) / Math.max(1, step.travel));
      const tx = (at.col + 0.5) * CELL;
      const ty = (at.row + 0.5) * CELL;
      const ex = ox + (tx - ox) * reach;
      const ey = oy + (ty - oy) * reach;
      const color = RAINBOW[index % RAINBOW.length];
      graphics.lineStyle(18, color, 0.3 * alpha * bright);
      graphics.lineBetween(ox, oy, ex, ey);
      graphics.lineStyle(8, color, 0.85 * alpha * bright);
      graphics.lineBetween(ox, oy, ex, ey);
      graphics.lineStyle(3, 0xffffff, 0.95 * alpha * bright);
      graphics.lineBetween(ox, oy, ex, ey);
      if (after >= 0) {
        graphics.lineStyle(3, color, alpha * bright);
        graphics.strokeCircle(tx, ty, 10 + after * 0.14);
      }
    }
    while (spell.landed < order.length && local >= order[spell.landed].time) {
      const { at } = order[spell.landed++];
      this.burstAt((at.col + 0.5) * CELL, (at.row + 0.5) * CELL, RAINBOW[spell.landed % RAINBOW.length], 4, 0.8);
    }
  }

  /** Rainbow + Rainbow: rainbow rings roll out across the whole board. */
  private paintWipe(spell: Spell, local: number): void {
    const step = spell.step;
    const graphics = this.graphics;
    const bright = this.dim ? 0.4 : 1;
    const lift = clamp01((local - step.start) / Math.max(1, step.fire - step.start));
    const t = clamp01((local - step.fire) / Math.max(1, step.pace));
    const after = clamp01((local - step.fire - step.pace) / SWEEP.tail);
    if (spell.glow) {
      const size = CELL * (1 + 2.2 * lift + 1.5 * t);
      spell.glow.setPosition(spell.x, spell.y).setDisplaySize(size, size)
        .setAlpha((0.4 + 0.5 * lift) * (1 - after) * (this.dim ? 0.35 : 1)).setVisible(true);
    }
    if (local < step.fire) return;
    const radius = (spell.radius + CELL * 0.5) * t;
    graphics.fillStyle(0xffffff, 0.07 * (1 - after) * bright);
    graphics.fillCircle(spell.x, spell.y, radius);
    for (let band = 0; band < RAINBOW.length; band++) {
      const r = radius - band * 9;
      if (r <= 0) break;
      graphics.lineStyle(8, RAINBOW[band], 0.85 * (1 - after) * bright);
      graphics.strokeCircle(spell.x, spell.y, r);
    }
  }

  private paintStrike(spell: Spell, local: number): void {
    const step = spell.step;
    if (local < step.fire) return;
    const bright = this.dim ? 0.4 : 1;
    const t = clamp01((local - step.fire) / 260);
    if (!(spell.done & FIRED)) {
      spell.done |= FIRED;
      for (const at of step.event.targets) this.burstAt((at.col + 0.5) * CELL, (at.row + 0.5) * CELL, 0xffe9a4, 10, 1.3);
    }
    this.graphics.lineStyle(3 + 4 * (1 - t), 0xe5c8ff, (1 - t) * bright);
    for (const at of step.event.targets) this.graphics.strokeCircle((at.col + 0.5) * CELL, (at.row + 0.5) * CELL, CELL * (0.15 + 0.4 * t));
  }

  /**
   * Reduced motion: the cells a firing will clear light up in place and fade, with nothing moving,
   * so the result still reads.
   */
  private paintCalm(spell: Spell, local: number): void {
    const step = spell.step;
    const graphics = this.graphics;
    // Up quickly, held until the cells clear, then gone before the board refills under it.
    const envelope = local < SWEEP.reducedLead ? clamp01(local / 60) : clamp01(1 - (local - SWEEP.reducedLead) / 50);
    const kind = step.kind;
    const color = kind === 'bomb' ? 0xffa25e : kind === 'flight' ? 0xffb8ee : kind === 'beams' || kind === 'wipe' ? 0xbfe8ff : 0xffe08a;
    const inset = 5;
    graphics.fillStyle(color, 0.32 * envelope);
    for (const at of step.event.targets) graphics.fillRect(at.col * CELL + inset, at.row * CELL + inset, CELL - inset * 2, CELL - inset * 2);
    graphics.lineStyle(3, color, 0.85 * envelope);
    graphics.strokeRect(step.origin.col * CELL + inset, step.origin.row * CELL + inset, CELL - inset * 2, CELL - inset * 2);
    if (step.landing) graphics.strokeRect(step.landing.col * CELL + inset, step.landing.row * CELL + inset, CELL - inset * 2, CELL - inset * 2);
  }
}
