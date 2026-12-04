import Phaser from 'phaser';
import { adjacent, OBSTACLE_RULES, positionKey, samePosition } from '../core/rules';
import type { ActionResult, Board, BoardEvent, BoardSnapshot, Direction, Gem, GemColor, LocatedTile, Obstacle, Position, Special, Swap, Tile } from '../core/types';
import { ART, BOMB_EMBLEM, BOMB_FUSE, bombArt, installBoardTextures } from './art/textures';
import { BoardEffects, CELL, center } from './effects';
import type { SpellLook } from './effects';
import { bigMoment, dropInTiming, FEEL, FINALE, praiseFor, shakeFor } from './feel';
import type { PraiseWord } from './feel';
import { planSweep } from './sweep';
import type { SweepPlan, SweepStep } from './sweep';

type Visual = {
  container: Phaser.GameObjects.Container;
  /** Behind the gem: a Bomb's body or a Butterfly's wings. */
  back: Phaser.GameObjects.Image;
  image: Phaser.GameObjects.Image;
  flash: Phaser.GameObjects.Image;
  /** Over the gem: an Arrow, or the Rainbow Orb's colour ring. */
  icon: Phaser.GameObjects.Image;
  /** An Arrow's shimmer, a Bomb's fuse spark, or the Rainbow Orb's glass. */
  glint: Phaser.GameObjects.Image;
  /** Offsets the idle animation so specials do not move in lockstep. */
  phase: number;
  color?: GemColor;
  /**
   * While a special enters a lane through an edge inside the board, its art layers are hidden
   * (only its gem is cropped); this remembers which were showing (bits: back, icon, glint).
   */
  layers?: number;
};
/** One gem leaving the board in a clear (see `playClear`). */
type Pop = {
  id: number;
  visual: Visual;
  at: Position;
  color?: GemColor;
  /** A Butterfly taking off: it disappears without popping, the flying one takes over. */
  vanish: boolean;
  /** Thrown outward by a blast (board units). */
  push: { x: number; y: number } | null;
  x: number;
  y: number;
  scale: number;
};
type BlockerVisual = {
  image: Phaser.GameObjects.Image;
  marks: Phaser.GameObjects.Graphics;
};
type SwapAnimation = Swap & {
  a: number;
  b: number;
  first: Phaser.GameObjects.Container;
  second: Phaser.GameObjects.Container;
  finished: Promise<boolean>;
  /** Scene time at which the gems have arrived and only the overshoot settle remains. */
  arrive: number;
};
type FallEvent = Extract<BoardEvent, { type: 'fall' }>;
type RefillEvent = Extract<BoardEvent, { type: 'refill' }>;
type FinaleEvent = Extract<BoardEvent, { type: 'finale' }>;
/** New gems stay hidden beyond their lane's entry edge until they slide into the playable lane. */
type Clip = { vertical: boolean; edge: number; sign: number };
/** One gem's move into its cell. Entering gems carry their start; falling gems start from wherever they are. */
type Drop = {
  visual: Visual;
  at: Position;
  x: number;
  y: number;
  distance: number;
  delay: number;
  /** Where an entering gem starts; it is cropped at `clip` while it comes in through an edge inside the board. */
  entry?: { x: number; y: number; clip?: Clip };
  /** A fixed fall time (ms) instead of one from the distance: the level-start drop-in. */
  fall?: number;
};
type Settling = { tween: Phaser.Tweens.Tween; x: number; y: number };
/** A 0→1 progress driven by the scene's frame clock (see `progress`). */
type Motion = { start: number; duration: number; step: (t: number) => void; finish: () => void };
type Drag = { visual: Visual; at: Position; x: number; y: number };
export interface BoardPreferences {
  reducedMotion?: boolean;
  reducedFlashing?: boolean;
}
interface SceneOptions extends BoardPreferences {
  mask?: readonly (readonly boolean[])[];
  exits?: readonly Position[];
  quality?: 'low' | 'high';
  worldId?: string;
  /** Device pixels per board unit; the camera zooms by this so game coordinates stay in CELL units. */
  renderScale?: number;
  onReady: () => void;
  /** Called when the game loop wakes after sleeping through an idle board. */
  onWake?: () => void;
}

/** The most a chained playback stage is pulled back to make up for a late frame. */
const MAX_LATENESS = 50;
/** Frames with nothing moving before the game loop sleeps; any change wakes it again (see `wake`). */
const IDLE_FRAMES = 3;
const MOTION = {
  swap: 140,
  /** The swapped gems reach their cells at this point of the swap; only the overshoot settle remains. */
  swapArrive: 0.6,
  wobble: 150,
  clear: 150,
  handoff: 0.6,
  create: 110,
  land: 105,
  spring: 120,
  pulse: 300,
  laneStagger: 15,
  rankStagger: 6,
  rankStaggerLimit: 24,
  shortest: 90,
};
const BOARD_ART = 'mm-gem-atlas';
const BACKDROP_ART = 'mm-grid-backdrop';
const OVERLAY_ART = 'mm-board-overlay';
const FLASH_ART = 'mm-gem-flash';
const SIZE = CELL * 0.95;
const HALF = SIZE / 2;
const IMAGE_Y = -2;
/** Board units per unit of the 128-unit special art (see art/textures.ts), shown at the gem's size. */
const ART_UNIT = SIZE / 128;
/** A Bomb shows its gem as an emblem on its body; a Butterfly holds a smaller gem between its wings. */
const EMBLEM = { x: BOMB_EMBLEM.x * ART_UNIT, y: BOMB_EMBLEM.y * ART_UNIT, size: BOMB_EMBLEM.radius * 2.4 * ART_UNIT };
const FUSE = { x: BOMB_FUSE.x * ART_UNIT, y: BOMB_FUSE.y * ART_UNIT };
const BUTTERFLY_GEM = SIZE * 0.64;
/**
 * While only the specials' idle animation runs, the loop sleeps between frames and this timer wakes
 * it; the next animation frame after it lands about two display frames later, so about 30 fps.
 */
const AMBIENT_INTERVAL = 22;
/** A match that makes a special: its gems slide into the new special's cell, which then spins in. */
const CREATION = { slide: 120, appear: 200, label: 480 };
/** The label's font size in board units: about 20 CSS px on a 320 px wide phone. */
const LABEL_SIZE = 38;
const LABELS: Record<Special, { text: string; color: string }> = {
  'lightning-row': { text: 'ARROW!', color: '#fff4b8' },
  'lightning-column': { text: 'ARROW!', color: '#fff4b8' },
  bomb: { text: 'BOMB!', color: '#ffc27a' },
  butterfly: { text: 'BUTTERFLY!', color: '#ffc8f1' },
  rainbow: { text: 'RAINBOW ORB!', color: '#ffffff' },
};
/** The praise word's font size in board units: about 40 CSS px on a 320 px wide phone. */
const PRAISE_SIZE = 82;
/** Each praise word's colours: the top and bottom of its fill, and its outline. */
const PRAISE_LOOKS: Record<PraiseWord, { top: string; bottom: string; stroke: string; spark: number }> = {
  'Great!': { top: '#f4fff2', bottom: '#5ff0a6', stroke: '#0c3a2b', spark: 0x8dffc8 },
  'Awesome!': { top: '#fffbe2', bottom: '#ffc23a', stroke: '#4a2106', spark: 0xffe28a },
  'Amazing!': { top: '#fff0fb', bottom: '#ff6fcf', stroke: '#4a0b3a', spark: 0xffa8e6 },
  'Unstoppable!': { top: '#fff4e2', bottom: '#ff8433', stroke: '#4a1606', spark: 0xffb36b },
  'Legendary!': { top: '#ffffff', bottom: '#b58aff', stroke: '#23083d', spark: 0xd9c2ff },
  'FINALE!': { top: '#fffbe6', bottom: '#ffcf3f', stroke: '#3a1a05', spark: 0xfff0a8 },
};
/** A popping gem caught in a blast is thrown this far outward (board units). */
const BLAST_PUSH = 16;
/** How far (in cells) a swapped gem overshoots its new cell, and a refused one its home cell. */
const SWAP_OVERSHOOT = 3 / CELL;
const REFUSE_OVERSHOOT = 3.5 / CELL;
const VECTORS: Record<Direction, Position> = {
  down: { row: 1, col: 0 },
  up: { row: -1, col: 0 },
  left: { row: 0, col: -1 },
  right: { row: 0, col: 1 },
};
const BOARD_PALETTES = {
  forest: { stone: 0x211733, facet: 0x291e42, edge: 0x8864a9, sheen: 0xb291c8, route: 0x9debd4 },
  frozen: { stone: 0x142c46, facet: 0x193653, edge: 0x5086ae, sheen: 0x9bdbff, route: 0x93ddff },
  ocean: { stone: 0x12363b, facet: 0x173e45, edge: 0x478e89, sheen: 0x8be9c9, route: 0x92f8dd },
  storm: { stone: 0x1d2046, facet: 0x252a58, edge: 0x7f86d6, sheen: 0xffe7a0, route: 0xffd96e },
};

function boardPalette(worldId?: string) {
  if (worldId?.startsWith('frozen')) return BOARD_PALETTES.frozen;
  if (worldId?.startsWith('ocean')) return BOARD_PALETTES.ocean;
  if (worldId?.startsWith('storm')) return BOARD_PALETTES.storm;
  return BOARD_PALETTES.forest;
}

const still = (): void => undefined;

/** Gravity-like timing: longer drops take longer, but sub-linearly, and never drag on. */
function fallDuration(distance: number): number {
  return Math.min(320, 40 + 90 * Math.sqrt(Math.max(1, distance)));
}

/** A damped squash: compresses, rebounds slightly, rests at 0. Crosses 0 exactly at t = 0.5. */
function squashAt(t: number): number {
  return Math.sin(Math.PI * 2 * t) * (1 - t) * (1 - t) / 0.61;
}

/** Half a cosine wave from 0 to 1: starts and ends at rest, at most about 1.6x linear speed. */
function sineInOut(t: number): number {
  return (1 - Math.cos(Math.PI * t)) / 2;
}

/**
 * Swap travel: leaves at once but at most about twice linear speed (so the eye can follow it instead
 * of seeing a one-frame snap), slows into the neighbouring cell `overshoot` cells past it by 70 %,
 * then settles back.
 */
function swapEase(t: number, overshoot: number): number {
  const travel = 0.7;
  if (t >= travel) return 1 + overshoot * sineInOut(1 - (t - travel) / (1 - travel));
  const x = t / travel;
  return (1 + overshoot) * x * (1.2 + x * (0.6 - 0.8 * x));
}

/**
 * A refused swap's way home: slides back in the first half, then a short damped side-to-side
 * shake (past home by `overshoot` cells, back by two thirds of that, and so on) reads as "no".
 */
function refuseEase(t: number, overshoot: number): number {
  const travel = 0.5;
  if (t < travel) return (1 + overshoot) * sineInOut(t / travel);
  const shake = (t - travel) / (1 - travel);
  return 1 + overshoot * Math.cos(3 * Math.PI * shake) * (1 - shake);
}

export class BoardScene extends Phaser.Scene {
  private snapshot: BoardSnapshot;
  private readonly options: SceneOptions;
  private readonly visuals = new Map<number, Visual>();
  private readonly slots = new Map<string, number>();
  private readonly visualPool: Visual[] = [];
  private readonly specials = new Map<Visual, Special>();
  private readonly blockers = new Map<string, BlockerVisual>();
  private readonly pendingAnimations = new Set<() => void>();
  /** Playback animations that keep running in the background and must finish before the board settles. */
  private readonly tails: Promise<unknown>[] = [];
  /** Gems still dropping into place; the next wave waits only for the gems it touches. */
  private readonly inFlight = new Map<Visual, Promise<boolean>>();
  /** Decorative landing squashes; they may outlive playback and are completed before anything else moves a gem. */
  private readonly landings = new Map<Visual, Settling>();
  /** Running `progress` motions, advanced once per frame in `update`. */
  private readonly motions: Motion[] = [];
  /**
   * How long after their nominal end this frame's finished motions were noticed (at most one slow
   * frame). Stages chained on them start that much earlier, so slow frames do not stretch playback.
   */
  private lateness = 0;
  private latenessFrame = -1;
  private readonly forgetLateness = (): void => { this.lateness = 0; };
  private spring?: Settling & { visual: Visual };
  private drag?: Drag;
  private pulse?: { visual: Visual; tween: Phaser.Tweens.Tween };
  private ripple: Position | null = null;
  private selection: Position | null = null;
  private hint: readonly Position[] = [];
  private hintMatches: readonly Position[] = [];
  private direction: Direction | null = null;
  private deliveryFrom: Position | null = null;
  private deliveryExits: readonly Position[] = [];
  private anticipated?: SwapAnimation;
  private playbackRevision = 0;
  private cascade = 1;
  private renderScale: number;
  private backdrop?: Phaser.GameObjects.Image;
  private backdropVersion = 0;
  /** Off-screen painter for hints, selection and Realm Shift marks; baked into `overlayImage`. */
  private overlay!: Phaser.GameObjects.Graphics;
  private overlayImage?: Phaser.GameObjects.Image;
  private overlayBaked: readonly unknown[] = [];
  private overlayScale = 0;
  /** The canvas renderer cannot tint, so it flashes white gem silhouettes instead. */
  private flashArt = false;
  private idleFrames = 0;
  private asleep = false;
  private waking = false;
  private wakeRequested = 0;
  /** When the loop last went to sleep (performance.now() ms). */
  private sleptAt = 0;
  /** Frame time for the specials' idle animation. */
  private clock = 0;
  private ambientTimer?: ReturnType<typeof setTimeout>;
  /** This frame was woken only for the idle animation: render it and sleep again. */
  private ambientTick = false;
  /** Strength of the camera shake under way, so a weaker one does not cut it short. */
  private shaking = 0;
  private effects!: BoardEffects;
  /** The firing plan of the wave being shown: when each cell pops (see `cast` and `playClear`). */
  private sweep?: { t0: number; plan: SweepPlan };
  /** The swap that started the move being played: combos fire from its cells. */
  private lastSwap?: Swap;
  /** Specials made by a match appear once the matched gems have slid in (scene time). */
  private readonly creating = new Map<Visual, number>();
  /** When the gems of the latest match that made a special have slid into its cell (scene time). */
  private slideEnd = 0;
  /** "ARROW!", "BOMB!" … floating up from a newly made special. */
  private readonly labels: Phaser.GameObjects.Text[] = [];
  /** Per label: bumped when it is reused, so the float that showed it before stops moving it. */
  private readonly labelTokens: number[] = [];
  /** Per label: when it was shown (performance.now() ms), so the oldest is reused first. */
  private readonly labelShown: number[] = [];
  /** When the latest label has floated away (performance.now() ms), so page overlays can wait for it. */
  private labelsUntil = 0;
  private scoreText!: Phaser.GameObjects.Text;
  /** "Great!", "Awesome!" … "FINALE!": one big word in the centre of the board. */
  private praise!: Phaser.GameObjects.Text;
  /** Bumped for every new praise word, so the float that showed the one before stops moving it. */
  private praiseToken = 0;
  /** When the praise word has faded (performance.now() ms). */
  private praiseUntil = 0;
  /** The word the praise text last rendered: drawing a big outlined word costs a few ms, so a repeat reuses it. */
  private praiseWord = '';
  /**
   * Hit-stop: the board's motion clock (see `motionTime`) stands still from `holdFrom` to `holdTo`
   * (frame time); `held` is how long earlier hit-stops held it back in all.
   */
  private held = 0;
  private holdFrom = 0;
  private holdTo = 0;
  /** The motion clock at the last frame, so particles advance by motion time. */
  private lastClock = 0;
  /** This move has had its hit-stop (at most one per move, and one more for the finale). */
  private hitStopped = false;
  /** The next wave is the finale's: its Arrows fire one after another. */
  private finaleWave = false;
  /** The wave being shown came from a combo, which earns a praise word. */
  private waveCombo = false;
  /** A drop-in asked for before the scene was ready; it runs on the first frame. */
  private pendingDrop?: { direction: Direction; onStart?: () => void; resolve: () => void };
  /** The Hint's sliding preview of the gem to move, dressed like it (a special shows as that special). */
  private hintGhost!: Visual;
  private ready = false;
  private reducedMotion: boolean;
  private reducedFlashing: boolean;

  constructor(snapshot: BoardSnapshot, options: SceneOptions) {
    super('mirthmora-puzzle');
    this.snapshot = snapshot;
    this.options = options;
    this.renderScale = options.renderScale ?? 1;
    this.reducedMotion = options.reducedMotion ?? false;
    this.reducedFlashing = options.reducedFlashing ?? false;
  }

  preload(): void {
    const directory = `${import.meta.env.BASE_URL}gems/`;
    this.load.atlas(BOARD_ART, `${directory}forest-gems.webp`, `${directory}forest-gems.json`);
  }

  create(): void {
    installBoardTextures(this.textures, this.options.quality === 'low' ? 1 : 2);
    if (this.renderer.type === Phaser.CANVAS) this.installFlashArt();
    this.cameras.main.setOrigin(0, 0).setZoom(this.renderScale);
    this.drawBackdrop();
    this.overlay = this.make.graphics(undefined, false);
    this.effects = new BoardEffects(this, this.options.quality, BOARD_ART);
    this.effects.setBoard(this.snapshot.board[0].length, this.snapshot.board.length);
    this.hintGhost = this.takeVisual();
    this.hintGhost.container.setDepth(26).setVisible(false);
    this.scoreText = this.add.text(0, 0, '', {
      fontFamily: "'Outfit Variable', 'Trebuchet MS', system-ui, sans-serif",
      fontSize: '27px',
      fontStyle: '900',
      color: '#fff1ad',
      stroke: '#251238',
      strokeThickness: 6,
      resolution: this.renderScale,
    }).setDepth(35).setOrigin(0.5).setVisible(false);
    this.praise = this.add.text(0, 0, '', {
      fontFamily: "'Outfit Variable', 'Trebuchet MS', system-ui, sans-serif",
      fontSize: `${PRAISE_SIZE}px`,
      fontStyle: '900',
      color: '#fff6cf',
      stroke: '#2a0f3d',
      strokeThickness: 16,
      // Only the outline casts the shadow (it covers the fill's), which halves the blur work.
      shadow: { offsetX: 0, offsetY: 6, color: '#12051f', blur: 10, fill: false, stroke: true },
      padding: { x: 8, y: 4 },
      resolution: this.renderScale,
    }).setDepth(38).setOrigin(0.5).setVisible(false);
    for (let index = 0; index < 4; index++) {
      this.labelTokens.push(0);
      this.labelShown.push(0);
      this.labels.push(this.add.text(0, 0, '', {
        fontFamily: "'Outfit Variable', 'Trebuchet MS', system-ui, sans-serif",
        fontSize: `${LABEL_SIZE}px`,
        fontStyle: '900',
        color: '#fff6cf',
        stroke: '#2a0f3d',
        strokeThickness: 10,
        shadow: { offsetX: 0, offsetY: 3, color: '#12051f', blur: 6, fill: true, stroke: true },
        resolution: this.renderScale,
      }).setDepth(36).setOrigin(0.5).setVisible(false));
    }
    this.ready = true;
    this.renderStable(this.snapshot);
    this.paintOverlay();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.cancel());
    // A sleeping loop draws nothing, so redraw whatever a restored context or a shown page lost.
    this.game.events.on(Phaser.Core.Events.VISIBLE, this.wake, this);
    this.renderer.on(Phaser.Renderer.Events.RESTORE_WEBGL, this.wake, this);
    // A drop-in asked for before now parks the gems before the first frame shows them at rest.
    const drop = this.pendingDrop;
    this.pendingDrop = undefined;
    if (drop) void this.startDropIn(drop.direction, drop.onStart).then(drop.resolve);
    this.options.onReady();
  }

  update(time: number, _delta: number): void {
    this.asleep = false;
    const clock = this.motionTime(time);
    if (this.holdTo > this.holdFrom && time >= this.holdTo) this.endHold();
    // Particles advance by motion time too, so a hit-stop freezes them with everything else.
    const step = Math.min(Math.max(0, clock - this.lastClock), 50);
    this.lastClock = clock;
    this.advanceMotions(clock, time);
    const sparking = this.effects.update(clock, step, this.reducedFlashing);
    const ambient = this.ambient();
    if (ambient) {
      this.clock = clock;
      this.specials.forEach(this.animateSpecial);
    }
    const tick = this.ambientTick;
    this.ambientTick = false;
    if (sparking || this.motions.length || this.pendingAnimations.size || this.tweens.tweens.length
      || this.cameras.main.shakeEffect.isRunning || this.holdTo > this.holdFrom) {
      this.idleFrames = 0;
    } else if (tick || ++this.idleFrames >= IDLE_FRAMES) {
      // Nothing moves: stop the loop instead of redrawing the same board every frame. This frame
      // still renders; `wake` restarts the loop as soon as anything changes. Idle specials keep
      // animating at a lower frame rate, woken by a timer.
      this.asleep = true;
      this.sleptAt = performance.now();
      this.game.loop.sleep();
      if (ambient && this.ambientTimer === undefined) this.ambientTimer = setTimeout(this.ambientWake, AMBIENT_INTERVAL);
    }
  }

  private ambient(): boolean {
    return !this.reducedMotion && !this.reducedFlashing && this.options.quality !== 'low' && this.specials.size > 0;
  }

  private readonly ambientWake = (): void => {
    this.ambientTimer = undefined;
    if (!this.ready || !this.ambient()) return;
    this.ambientTick = true;
    this.wake();
  };

  /**
   * Restarts a sleeping game loop on the next animation frame. Every change to the board calls this
   * (public methods and every new animation); while the loop runs it only resets the idle count.
   */
  wake(): void {
    this.idleFrames = 0;
    if (!this.asleep || this.waking) return;
    this.waking = true;
    this.wakeRequested = Date.now();
    requestAnimationFrame(this.resume);
  }

  private readonly resume = (): void => {
    this.waking = false;
    if (!this.asleep || !this.ready) return;
    this.asleep = false;
    // The tween clock stood still while the loop slept; let it run on from the wake request, so
    // a tween created meanwhile starts there instead of jumping ahead by the whole sleep.
    const tweens = this.tweens;
    const slept = this.wakeRequested - tweens.prevTime;
    if (slept > 0) {
      tweens.startTime += slept;
      tweens.prevTime += slept;
    }
    // An idle special's timer tick is a real (lower-rate) frame, so the ?fps=1 overlay keeps counting it,
    // unless the page was hidden meanwhile and the tick came late.
    if (!this.ambientTick || performance.now() - this.sleptAt > 250) this.options.onWake?.();
    this.game.loop.wake();
  };

  /** Scene time for new motions: the motion clock of this frame, or of real time while the loop sleeps. */
  private now(): number {
    return this.motionTime(this.asleep ? performance.now() : this.time.now);
  }

  /**
   * The board's motion clock at frame (or real) time `time`: it runs with time, except that it stands
   * still during a hit-stop. Every playback motion, firing, particle and float counts on it.
   */
  private motionTime(time: number): number {
    const hold = this.holdTo - this.holdFrom;
    return time - this.held - (hold > 0 ? Math.min(Math.max(0, time - this.holdFrom), hold) : 0);
  }

  /**
   * Holds the board's motion clock, and its tweens, for `duration` ms from this frame: the impact
   * of a big moment lands with a beat of stillness. It drops no frames; the camera shake runs on.
   */
  private hitStop(duration: number): void {
    if (!this.ready || this.reducedMotion || duration <= 0) return;
    if (this.holdTo > this.holdFrom) this.endHold();
    const time = this.asleep ? performance.now() : this.time.now;
    this.holdFrom = time;
    this.holdTo = time + duration;
    this.tweens.timeScale = 0;
    this.wake();
  }

  private endHold(): void {
    this.held += Math.max(0, this.holdTo - this.holdFrom);
    this.holdFrom = 0;
    this.holdTo = 0;
    if (this.tweens) this.tweens.timeScale = 1;
  }

  private readonly animateSpecial = (special: Special, visual: Visual): void => {
    this.pose(visual, special, this.clock + visual.phase);
  };

  /**
   * Places a special's layers for its idle animation at `time` (ms): an Arrow pulses while a
   * shimmer runs along it, a Bomb wobbles with a flickering fuse, a Butterfly flaps its wings and
   * the Rainbow Orb spins. `time` null is the resting pose. Allocates nothing; it runs every frame.
   */
  private pose({ back, image, flash, icon, glint }: Visual, special: Special, time: number | null): void {
    const t = time ?? 0;
    const still = time === null;
    if (special === 'lightning-row' || special === 'lightning-column') {
      const rest = SIZE / icon.frame.realWidth;
      icon.setScale(still ? rest : rest * (1 + 0.035 * Math.sin(t / 260)));
      // A shimmer runs along the arrow every 1.6 s, then rests.
      const run = (t % 1600) / 1000;
      const along = (run - 0.5) * SIZE * 0.9;
      const across = special === 'lightning-row';
      glint.setPosition(across ? along : 0, IMAGE_Y + (across ? 0 : along))
        .setAlpha(still || run >= 1 ? 0 : Math.sin(Math.PI * run) * 0.95);
    } else if (special === 'bomb') {
      const angle = still ? 0 : Math.sin(t / 210) * 0.07;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      back.setRotation(angle);
      image.setRotation(angle).setPosition(EMBLEM.x * cos - EMBLEM.y * sin, IMAGE_Y + EMBLEM.x * sin + EMBLEM.y * cos);
      flash.setRotation(angle).setPosition(image.x, image.y);
      const flicker = still ? 1 : 0.82 + 0.18 * Math.sin(t / 31) * Math.sin(t / 47);
      glint.setPosition(FUSE.x * cos - FUSE.y * sin, IMAGE_Y + FUSE.x * sin + FUSE.y * cos)
        .setScale(flicker * 26 / glint.frame.realWidth).setRotation(still ? 0 : t / 90);
    } else if (special === 'butterfly') {
      const rest = SIZE * 1.04 / back.frame.realWidth;
      // Two quick flaps, then a glide.
      const beat = (t % 1500) / 1500;
      const flap = still || beat > 0.5 ? 0 : Math.abs(Math.sin(beat * Math.PI * 4));
      back.setScale(rest * (1 - 0.42 * flap), rest);
      image.setY(IMAGE_Y + 3 + (still ? 0 : Math.sin(t / 380) * 1.4));
      flash.setY(image.y);
    } else if (special === 'rainbow') {
      icon.setAngle(still ? 0 : (t * 0.05) % 360);
    }
  }

  /** Follows the host's size: `scale` device pixels per board unit. */
  setRenderScale(scale: number): void {
    if (!(scale > 0) || Math.abs(scale - this.renderScale) < 0.001) return;
    this.renderScale = scale;
    if (!this.ready) return;
    this.wake();
    this.cameras.main.setZoom(scale);
    this.drawBackdrop();
    this.bakeOverlay();
    this.scoreText.setResolution(scale);
    this.praise.setResolution(scale);
    for (const label of this.labels) label.setResolution(scale);
  }

  cancel(): void {
    this.stopPlayback();
    this.stopPulse();
    this.releaseDrag(false);
    this.ready = false;
    if (this.ambientTimer !== undefined) clearTimeout(this.ambientTimer);
    this.ambientTimer = undefined;
    this.pendingDrop?.resolve();
    this.pendingDrop = undefined;
  }

  private stopPlayback(): void {
    this.playbackRevision++;
    this.anticipated = undefined;
    for (const done of this.pendingAnimations) done();
    this.tails.length = 0;
    this.inFlight.clear();
    this.finishDecorations();
    this.effects?.reset();
    this.sweep = undefined;
    this.lastSwap = undefined;
    this.creating.clear();
    this.finaleWave = false;
    this.waveCombo = false;
    if (this.holdTo > this.holdFrom) this.endHold();
    if (this.scoreText) {
      this.tweens.killTweensOf(this.scoreText);
      this.scoreText.setVisible(false);
    }
    this.praiseToken++;
    this.praise?.setVisible(false);
    for (const label of this.labels) label.setVisible(false);
    const shake = this.cameras?.main?.shakeEffect;
    if (shake?.isRunning) shake.reset();
    this.shaking = 0;
  }

  /**
   * Ends the running playback at once (the finale, or a drop-in): every motion, firing, float and
   * shake stops, the board shows `snapshot`, and the pending `play` or `dropIn` resolves.
   */
  skip(snapshot: BoardSnapshot): void {
    this.pendingDrop?.resolve();
    this.pendingDrop = undefined;
    if (!this.ready) {
      this.snapshot = snapshot;
      return;
    }
    this.wake();
    this.stopPlayback();
    this.renderStable(snapshot);
  }

  render(snapshot: BoardSnapshot): void {
    this.wake();
    this.stopPlayback();
    this.setHint([]);
    this.renderStable(snapshot);
  }

  private renderStable(snapshot: BoardSnapshot): void {
    this.snapshot = snapshot;
    if (!this.ready) return;
    this.renderTiles(snapshot.board);
    const keys = new Set(snapshot.obstacles.map(positionKey));
    for (const [key, graphic] of this.blockers) {
      if (!keys.has(key)) {
        graphic.image.destroy();
        graphic.marks.destroy();
        this.blockers.delete(key);
      }
    }
    for (const obstacle of snapshot.obstacles) this.drawObstacle(obstacle, obstacle);
    this.paintOverlay();
    this.refreshPulse();
  }

  setSelection(selection: Position | null): void {
    this.wake();
    this.selection = selection;
    this.paintOverlay();
    this.refreshPulse();
  }

  setHint(hint: readonly Position[]): void {
    if (!hint.length && !this.hint.length && !this.hintMatches.length) return;
    this.wake();
    this.hint = hint;
    this.hintMatches = [];
    if (this.hintGhost) {
      this.tweens.killTweensOf(this.hintGhost.container);
      this.hintGhost.container.setVisible(false);
    }
    this.paintOverlay();
  }

  previewHint(from: Position, to: Position, matches: readonly Position[]): void {
    this.setHint([from, to]);
    this.hintMatches = matches;
    this.paintOverlay();
    if (!this.ready || this.reducedMotion || this.reducedFlashing) return;
    this.wake();
    const tile = this.snapshot.board[from.row]?.[from.col];
    if (tile?.kind !== 'gem') return;
    const target = center(to);
    const ghost = this.hintGhost.container;
    this.dress(this.hintGhost, tile);
    ghost.setScale((CELL * 0.8) / SIZE).setPosition(center(from).x, center(from).y).setAlpha(0.86).setVisible(true);
    this.tweens.add({
      targets: ghost, ...target, alpha: 0.38, duration: 530, ease: 'Cubic.InOut',
      onComplete: () => { if (this.ready) ghost.setVisible(false); },
    });
  }

  setDeliveryPreview(from: Position | null, exits: readonly Position[] = []): void {
    this.wake();
    this.deliveryFrom = from;
    this.deliveryExits = exits;
    this.paintOverlay();
  }

  setDirection(direction: Direction | null): void {
    this.wake();
    this.direction = direction;
    this.paintOverlay();
  }

  setPreferences(preferences: BoardPreferences): void {
    this.wake();
    this.reducedMotion = preferences.reducedMotion ?? this.reducedMotion;
    this.reducedFlashing = preferences.reducedFlashing ?? this.reducedFlashing;
    if (this.reducedMotion || this.reducedFlashing) {
      if (this.hintGhost) {
        this.tweens.killTweensOf(this.hintGhost.container);
        this.hintGhost.container.setVisible(false);
      }
      for (const [visual, special] of this.specials) this.pose(visual, special, null);
    }
    if (this.reducedMotion) {
      this.releaseDrag(false);
      this.finishDecorations();
    }
    this.refreshPulse();
    this.paintOverlay();
  }

  /** Drag preview: the held gem follows the finger by (dx, dy) cells; the caller clamps and axis-locks. */
  setDrag(at: Position, dx: number, dy: number): void {
    if (!this.ready || this.reducedMotion || this.anticipated) return;
    this.wake();
    if (this.drag && !samePosition(this.drag.at, at)) this.releaseDrag(false);
    if (!this.drag) {
      if (!this.swappable(at)) return;
      const id = this.slots.get(positionKey(at));
      const visual = id === undefined ? undefined : this.visuals.get(id);
      if (!visual) return;
      // Only this gem stops what it was doing; other gems keep landing or springing back.
      this.finishLanding(visual);
      if (this.spring?.visual === visual) this.finishSpring(false);
      this.drag = { visual, at, ...center(at) };
      visual.container.setDepth(12);
    }
    const { visual, x, y } = this.drag;
    visual.container.setPosition(x + dx * CELL, y + dy * CELL);
  }

  /** Springs a previewed gem back to its cell, unless a swap already took it over. */
  releaseDrag(animate = true): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = undefined;
    const { container } = drag.visual;
    if (!this.ready) return;
    this.wake();
    if (!animate || this.reducedMotion || (container.x === drag.x && container.y === drag.y)) {
      container.setPosition(drag.x, drag.y).setDepth(10);
      return;
    }
    this.finishSpring();
    const tween = this.tweens.add({
      targets: container, x: drag.x, y: drag.y, duration: MOTION.spring, ease: 'Back.Out', easeParams: [2.2],
      onComplete: () => {
        if (this.spring?.tween !== tween) return;
        this.spring = undefined;
        container.setDepth(10);
      },
    });
    this.spring = { visual: drag.visual, tween, x: drag.x, y: drag.y };
  }

  /**
   * How long (ms) a creation label ("ARROW!" …) or a praise word ("Great!" …) still shows over the
   * board; 0 when none does.
   */
  labelTime(): number {
    const labels = this.labels.some((label) => label.visible) ? this.labelsUntil : 0;
    const praise = this.praise?.visible ? this.praiseUntil : 0;
    const until = Math.max(labels, praise);
    return until ? Math.max(0, Math.ceil(until - performance.now())) : 0;
  }

  async beginSwap(from: Position, to: Position): Promise<void> {
    if (this.anticipated) return;
    this.wake();
    this.setHint([]);
    this.anticipated = this.startSwap(from, to);
    if (!this.anticipated) this.releaseDrag();
    await this.anticipated?.finished;
  }

  async play({ events, snapshot }: ActionResult, onEvent?: (event: BoardEvent) => void): Promise<void> {
    if (!this.ready) {
      this.snapshot = snapshot;
      return;
    }
    const revision = ++this.playbackRevision;
    this.cascade = 1;
    this.ripple = null;
    this.sweep = undefined;
    this.lastSwap = undefined;
    this.hitStopped = false;
    this.finaleWave = false;
    this.waveCombo = false;
    this.wake();
    // Landings and a drag spring-back from before this move keep running; each stage finishes them
    // only for the gems it moves (see startSwap, playClear, drop and the shuffle).
    if (this.anticipated && !events.some((event) => event.type === 'swap')) {
      const animation = this.anticipated;
      this.anticipated = undefined;
      await this.finishSwap(animation, false);
    }
    let creations: Promise<void>[] = [];
    /** Specials made by a match in this move: they get the creation moment and a label. */
    const made = new Set<BoardEvent>();
    for (let index = 0; index < events.length && revision === this.playbackRevision; index++) {
      const event = events[index];
      const settling = event.type === 'fall' || event.type === 'deliver' || event.type === 'refill'
        || (event.type === 'phase' && (event.phase === 'APPLYING_GRAVITY' || event.phase === 'REFILLING'));
      if (creations.length && event.type !== 'create' && !settling) {
        await Promise.all(creations);
        creations = [];
        if (revision !== this.playbackRevision) return;
      }
      // Cascades overlap: a later wave starts as soon as the gems it involves have landed.
      const arriving = this.arrivals(event, events, index);
      if (arriving) {
        await arriving;
        if (revision !== this.playbackRevision) return;
      }
      onEvent?.(event);
      if (event.type === 'effect') {
        const batch = [event];
        while (events[index + 1]?.type === 'effect') {
          const next = events[++index] as typeof event;
          batch.push(next);
          onEvent?.(next);
        }
        const nextClear = events.slice(index + 1).find((next) => next.type === 'clear');
        if (nextClear?.type === 'clear') this.cascade = nextClear.cascade;
        await this.cast(batch);
        continue;
      }
      if (event.type === 'create') {
        creations.push(this.showCreation(event, made.has(event)));
        continue;
      }
      if (event.type === 'finale') {
        await this.playFinale(event);
        continue;
      }
      if (event.type === 'clear') {
        // A match's new specials follow its clear directly; boosters and Rainbow combos make theirs elsewhere.
        const specials: Extract<BoardEvent, { type: 'create' }>[] = [];
        for (let next = index + 1; events[next]?.type === 'create'; next++) {
          const creation = events[next] as Extract<BoardEvent, { type: 'create' }>;
          specials.push(creation);
          made.add(creation);
        }
        await this.playClear(event, specials);
        continue;
      }
      if (event.type === 'swap' && event.valid) this.lastSwap = event;
      const phase = events[index + 1];
      const refill = events[index + 2];
      if (event.type === 'fall' && phase?.type === 'phase' && phase.phase === 'REFILLING' && refill?.type === 'refill') {
        index += 2;
        onEvent?.(phase);
        onEvent?.(refill);
        await this.playDrop(event, refill);
        continue;
      }
      await this.animate(event);
    }
    await Promise.all(creations);
    while (revision === this.playbackRevision && (this.inFlight.size || this.tails.length)) {
      await Promise.all([...this.inFlight.values(), ...this.tails.splice(0)]);
    }
    if (revision === this.playbackRevision) this.renderStable(snapshot);
  }

  /**
   * What an event must wait for: a clear (or the damage leading to it) waits for its own gems, a
   * delivery for its own object, the rest for every gem.
   */
  private arrivals(event: BoardEvent, events: readonly BoardEvent[], index: number): Promise<unknown> | undefined {
    if (!this.inFlight.size) return undefined;
    if (event.type === 'deliver') {
      const visual = this.visuals.get(event.tile.id);
      return visual && this.inFlight.get(visual);
    }
    let clear: Extract<BoardEvent, { type: 'clear' }> | undefined;
    if (event.type === 'clear') clear = event;
    else if (event.type === 'obstacle') {
      for (let next = index + 1; next < events.length; next++) {
        const later = events[next];
        if (later.type === 'clear') clear = later;
        if (later.type !== 'obstacle' && later.type !== 'phase') break;
      }
    } else if (event.type !== 'effect' && event.type !== 'shuffle' && event.type !== 'swap' && event.type !== 'finale') {
      return undefined;
    }
    const waits: Promise<boolean>[] = [];
    if (clear) {
      for (const { tile } of clear.tiles) {
        const visual = this.visuals.get(tile.id);
        const pending = visual && this.inFlight.get(visual);
        if (pending) waits.push(pending);
      }
    } else {
      waits.push(...this.inFlight.values());
    }
    return waits.length ? Promise.all(waits) : undefined;
  }

  private current(revision: number): boolean {
    return this.ready && revision === this.playbackRevision;
  }

  private playable({ row, col }: Position): boolean {
    return row >= 0 && row < this.snapshot.board.length
      && col >= 0 && col < this.snapshot.board[0].length
      && (this.options.mask?.[row]?.[col] ?? true);
  }

  private swappable(at: Position): boolean {
    return this.snapshot.board[at.row]?.[at.col]?.kind === 'gem'
      && !this.snapshot.obstacles.some((blocker) => samePosition(at, blocker) && OBSTACLE_RULES[blocker.kind].locksSwap);
  }

  /**
   * White gem silhouettes for the pop flash on the canvas renderer, which ignores `setTintFill`.
   * Low quality draws at most 1.5 device pixels per unit, so 128 px is plenty.
   */
  private installFlashArt(): void {
    const size = 128;
    for (const color of this.textures.get(BOARD_ART).getFrameNames()) {
      const frame = this.textures.getFrame(BOARD_ART, color);
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(frame.source.image as CanvasImageSource, frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight, 0, 0, size, size);
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      this.textures.addCanvas(`${FLASH_ART}-${color}`, canvas);
    }
    this.flashArt = true;
  }

  /** Paints the board stones at the current render scale, so they map 1:1 to device pixels. */
  private drawBackdrop(): void {
    const scale = this.renderScale;
    const graphics = this.make.graphics(undefined, false).setScale(scale);
    const palette = boardPalette(this.options.worldId);
    for (const [row, line] of this.snapshot.board.entries()) {
      for (const [col] of line.entries()) {
        if (!this.playable({ row, col })) continue;
        const x = col * CELL + 2.5;
        const y = row * CELL + 2.5;
        const size = CELL - 5;
        graphics.fillStyle((row + col) % 2 ? palette.stone : palette.facet, 0.98);
        graphics.fillRoundedRect(x, y, size, size, 9);
        graphics.fillStyle(palette.sheen, 0.035);
        graphics.fillTriangle(x + 5, y + 8, x + size - 8, y + 4, x + 19, y + size - 8);
        graphics.lineStyle(1.2, palette.edge, 0.38);
        graphics.strokeRoundedRect(x + 0.5, y + 0.5, size - 1, size - 1, 9);
        graphics.lineStyle(1, palette.sheen, 0.18);
        graphics.lineBetween(x + 9, y + 2, x + size - 9, y + 2);
        graphics.lineStyle(1.3, 0x0d0920, 0.42);
        graphics.lineBetween(x + 8, y + size - 2, x + size - 8, y + size - 2);
      }
    }
    for (const exit of this.options.exits ?? []) {
      const { x, y } = center(exit);
      graphics.fillStyle(0x9877d8, 0.39);
      graphics.fillCircle(x, y, CELL * 0.34);
      graphics.lineStyle(2, 0xf1cd81, 0.91);
      graphics.strokeCircle(x, y, CELL * 0.37);
      graphics.lineStyle(2, 0xe5fbff, 0.67);
      graphics.strokeCircle(x, y, CELL * 0.27);
      for (let corner = 0; corner < 4; corner++) {
        const angle = Math.PI / 4 + (corner * Math.PI) / 2;
        graphics.fillStyle(0xffe29f, 0.91);
        graphics.fillCircle(x + Math.cos(angle) * 28, y + Math.sin(angle) * 28, 2.5);
      }
    }
    const key = `${BACKDROP_ART}-${++this.backdropVersion}`;
    const width = Math.max(1, Math.ceil(this.snapshot.board[0].length * CELL * scale));
    const height = Math.max(1, Math.ceil(this.snapshot.board.length * CELL * scale));
    graphics.generateTexture(key, width, height);
    graphics.destroy();
    const previous = this.backdrop?.texture.key;
    if (this.backdrop) this.backdrop.setTexture(key);
    else this.backdrop = this.add.image(0, 0, key).setOrigin(0).setDepth(0);
    this.backdrop.setScale(1 / scale);
    if (previous && previous !== key) this.textures.remove(previous);
  }

  private takeVisual(): Visual {
    const available = this.visualPool.pop();
    if (available) return available;
    const back = this.add.image(0, IMAGE_Y, ART.wings).setVisible(false);
    const image = this.add.image(0, IMAGE_Y, BOARD_ART, 'ruby').setDisplaySize(SIZE, SIZE);
    const flash = this.add.image(0, IMAGE_Y, BOARD_ART, 'ruby').setDisplaySize(SIZE, SIZE)
      .setBlendMode(Phaser.BlendModes.ADD).setTintFill(0xffffff).setVisible(false);
    const icon = this.add.image(0, IMAGE_Y, ART.orb).setVisible(false);
    const glint = this.add.image(0, IMAGE_Y, ART.glint).setVisible(false);
    const container = this.add.container(0, 0, [back, image, flash, icon, glint]).setDepth(10);
    return { container, back, image, icon, flash, glint, phase: Math.random() * 10000 };
  }

  /** Lays out a gem's layers: a plain gem, or one of the four specials (see `pose` for their idle motion). */
  private dress(visual: Visual, tile: Gem): void {
    const { back, image, flash, icon, glint } = visual;
    const special = tile.special;
    visual.layers = undefined;
    back.setVisible(false).setRotation(0).setPosition(0, IMAGE_Y);
    icon.setVisible(false).setRotation(0).setPosition(0, IMAGE_Y);
    glint.setVisible(false).setRotation(0).setAlpha(1).setPosition(0, IMAGE_Y).setBlendMode(Phaser.BlendModes.ADD);
    let size = SIZE;
    let x = 0;
    let y = IMAGE_Y;
    if (special === 'lightning-row' || special === 'lightning-column') {
      icon.setTexture(special === 'lightning-row' ? ART.arrowRow : ART.arrowColumn).setDisplaySize(SIZE, SIZE).setVisible(true);
      glint.setTexture(ART.glint).setDisplaySize(30, 30).setAngle(special === 'lightning-row' ? 0 : 90).setVisible(true);
    } else if (special === 'bomb') {
      back.setTexture(bombArt(tile.color)).setDisplaySize(SIZE, SIZE).setVisible(true);
      glint.setTexture(ART.spark).setDisplaySize(26, 26).setVisible(true);
      size = EMBLEM.size;
      x = EMBLEM.x;
      y += EMBLEM.y;
    } else if (special === 'butterfly') {
      back.setTexture(ART.wings).setDisplaySize(SIZE * 1.04, SIZE * 1.04).setVisible(true);
      size = BUTTERFLY_GEM;
      y += 3;
    } else if (special === 'rainbow') {
      icon.setTexture(ART.orb).setDisplaySize(SIZE, SIZE).setVisible(true);
      glint.setTexture(ART.glass).setDisplaySize(SIZE, SIZE).setBlendMode(Phaser.BlendModes.NORMAL).setVisible(true);
    }
    image.setTexture(BOARD_ART, tile.color).setDisplaySize(size, size).setRotation(0).setPosition(x, y)
      .setVisible(special !== 'rainbow');
    if (this.flashArt) flash.setTexture(`${FLASH_ART}-${tile.color}`);
    else flash.setTexture(BOARD_ART, tile.color);
    flash.setDisplaySize(size, size).setRotation(0).setPosition(x, y);
    if (special) this.pose(visual, special, null);
  }

  private addTile(tile: Tile, at: Position): Visual {
    const visual = this.visuals.get(tile.id) ?? this.takeVisual();
    this.visuals.set(tile.id, visual);
    this.slots.set(positionKey(at), tile.id);
    const { x, y } = center(at);
    visual.container.setVisible(true).setAlpha(1).setScale(1).setAngle(0).setDepth(10);
    // A gem springing back to this very cell keeps its spring; its tween ends exactly here.
    const spring = this.spring;
    if (spring?.visual !== visual || spring.x !== x || spring.y !== y) visual.container.setPosition(x, y);
    visual.image.setCrop().setAlpha(1);
    visual.flash.setVisible(false).setAlpha(0);
    this.specials.delete(visual);
    if (tile.kind === 'object') {
      visual.color = undefined;
      visual.layers = undefined;
      visual.image.setTexture('mm-delivery').setDisplaySize(SIZE, SIZE).setRotation(0).setPosition(0, IMAGE_Y).setVisible(true);
      visual.back.setVisible(false);
      visual.icon.setVisible(false);
      visual.glint.setVisible(false);
    } else {
      visual.color = tile.color;
      this.dress(visual, tile);
      if (tile.special) this.specials.set(visual, tile.special);
    }
    return visual;
  }

  private removeTile(id: number): void {
    const visual = this.visuals.get(id);
    if (!visual) return;
    this.visuals.delete(id);
    this.specials.delete(visual);
    this.finishLanding(visual);
    if (this.pulse?.visual === visual) this.stopPulse();
    if (this.spring?.visual === visual) this.finishSpring();
    if (this.drag?.visual === visual) this.drag = undefined;
    visual.container.setVisible(false);
    this.visualPool.push(visual);
  }

  private renderTiles(board: Board): void {
    const ids = new Set(board.flat().filter((tile): tile is Tile => tile !== null).map((tile) => tile.id));
    for (const [id] of this.visuals) {
      if (!ids.has(id)) this.removeTile(id);
    }
    this.slots.clear();
    for (const [row, line] of board.entries()) {
      for (const [col, tile] of line.entries()) {
        if (tile) this.addTile(tile, { row, col });
      }
    }
  }

  private drawObstacle(at: Position, obstacle: Obstacle | null): void {
    const key = positionKey(at);
    let visual = this.blockers.get(key);
    if (!obstacle) {
      if (visual) {
        visual.image.destroy();
        visual.marks.destroy();
        this.blockers.delete(key);
      }
      return;
    }
    const { x, y } = center(at);
    const texture = `mm-obstacle-${obstacle.kind}`;
    if (!visual) {
      visual = {
        image: this.add.image(x, y, texture).setDepth(18),
        marks: this.add.graphics().setDepth(19),
      };
      this.blockers.set(key, visual);
    }
    visual.image.setTexture(texture).setDisplaySize(CELL * 0.97, CELL * 0.97).setAlpha(1);
    const marks = visual.marks.clear();
    if (OBSTACLE_RULES[obstacle.kind].hp > 1 || obstacle.hp > 1) {
      const spacing = Math.min(5.5, 40 / obstacle.hp);
      const edge = x - spacing * (obstacle.hp - 1) / 2;
      for (let index = 0; index < obstacle.hp; index++) {
        marks.fillStyle(0x271437, 0.92);
        marks.fillCircle(edge + spacing * index, y + 21, spacing * 0.57);
        marks.fillStyle(0xffdf99, 0.95);
        marks.fillCircle(edge + spacing * index, y + 21, spacing * 0.31);
      }
    }
    if (obstacle.rescueId) {
      marks.fillStyle(0xf6d888, 1);
      marks.fillCircle(x - 20, y - 18, 8);
      marks.fillStyle(0x4b2b52, 1);
      marks.fillCircle(x - 22.5, y - 18, 1.45);
      marks.fillCircle(x - 17.5, y - 18, 1.45);
    }
  }

  private paintOverlay(): void {
    if (!this.ready) return;
    const graphics = this.overlay.clear();
    this.paintDeliveryRoute();
    for (const at of this.hintMatches) {
      const { x, y } = center(at);
      graphics.fillStyle(0x8effcf, 0.13);
      graphics.fillRoundedRect(x - 31, y - 31, 62, 62, 8);
      graphics.lineStyle(2.6, 0xa9ffe0, 0.94);
      graphics.strokeRoundedRect(x - 31, y - 31, 62, 62, 8);
    }
    for (const at of this.hint) {
      const { x, y } = center(at);
      graphics.lineStyle(3, 0xffdc8b, 0.87);
      graphics.strokeRoundedRect(x - 31, y - 31, 62, 62, 8);
      graphics.lineStyle(1, 0xffeda7, 0.56);
      graphics.strokeRoundedRect(x - 28, y - 28, 56, 56, 6);
    }
    if (this.hint.length >= 2 && adjacent(this.hint[0], this.hint[1])) {
      const first = center(this.hint[0]);
      const second = center(this.hint[1]);
      const x = (first.x + second.x) / 2;
      const y = (first.y + second.y) / 2;
      graphics.fillStyle(0x332145, 1);
      graphics.fillCircle(x, y, 10);
      graphics.lineStyle(1.5, 0xffdb8d, 1);
      graphics.strokeCircle(x, y, 10);
      this.arrow(x, y, Math.atan2(second.y - first.y, second.x - first.x), 7, 0xffe6a0, 1);
    }
    if (this.selection) {
      const { x, y } = center(this.selection);
      graphics.fillStyle(0xffd378, 0.13);
      graphics.fillRoundedRect(x - 31, y - 31, 62, 62, 8);
      graphics.lineStyle(2.5, 0xffd166, 1);
      graphics.strokeRoundedRect(x - 31, y - 31, 62, 62, 8);
      graphics.fillStyle(0xffe3a1, 1);
      graphics.fillCircle(x - 28, y - 28, 3);
      graphics.fillCircle(x + 28, y + 28, 3);
    }
    if (this.direction) {
      const vector = VECTORS[this.direction];
      const rows = this.snapshot.board.length;
      const cols = this.snapshot.board[0].length;
      const angle = Math.atan2(vector.row, vector.col);
      for (const at of [{ row: 0, col: 0 }, { row: 0, col: cols - 1 }, { row: rows - 1, col: 0 }, { row: rows - 1, col: cols - 1 }]) {
        const { x, y } = center(at);
        const margin = CELL / 2 - 10;
        const markX = x + (at.col === 0 ? -margin : margin);
        const markY = y + (at.row === 0 ? -margin : margin);
        graphics.fillStyle(0x281a45, 0.96);
        graphics.fillCircle(markX, markY, 9);
        this.arrow(markX, markY, angle, 6.5, 0xcdb8ff, 0.95);
      }
    }
    this.bakeOverlay();
  }

  /**
   * Draws the overlay once into a texture at the render scale. A live Graphics object would be
   * re-tessellated by Phaser on every rendered frame, even though it only changes on input.
   */
  private bakeOverlay(): void {
    const graphics = this.overlay;
    const commands = graphics.commandBuffer;
    const scale = this.renderScale;
    if (scale === this.overlayScale && commands.length === this.overlayBaked.length
      && commands.every((command, index) => command === this.overlayBaked[index])) return;
    this.overlayBaked = commands.slice();
    this.overlayScale = scale;
    if (!commands.length) {
      this.overlayImage?.setVisible(false);
      return;
    }
    const width = Math.max(1, Math.ceil(this.snapshot.board[0].length * CELL * scale));
    const height = Math.max(1, Math.ceil(this.snapshot.board.length * CELL * scale));
    let texture = this.textures.exists(OVERLAY_ART) ? this.textures.get(OVERLAY_ART) as Phaser.Textures.CanvasTexture : null;
    if (texture) texture.setSize(width, height).context.clearRect(0, 0, width, height);
    else texture = this.textures.createCanvas(OVERLAY_ART, width, height);
    if (!texture) return;
    graphics.setScale(scale).generateTexture(OVERLAY_ART, width, height);
    this.overlayImage ??= this.add.image(0, 0, OVERLAY_ART).setOrigin(0).setDepth(25);
    // Re-read the frame size, which changes with the render scale.
    this.overlayImage.setTexture(OVERLAY_ART).setScale(1 / scale).setVisible(true);
  }

  private paintDeliveryRoute(): void {
    const from = this.deliveryFrom;
    if (!from || !this.direction || !this.deliveryExits.length) return;
    const { row, col } = VECTORS[this.direction];
    const color = boardPalette(this.options.worldId).route;
    const stops = new Set(this.snapshot.obstacles
      .filter(({ kind }) => !OBSTACLE_RULES[kind].passable).map(positionKey));
    const angle = Math.atan2(row, col);
    const points: Position[] = [];
    const graphics = this.overlay;
    for (let at = from; this.playable(at) && !stops.has(positionKey(at)); at = { row: at.row + row, col: at.col + col }) {
      points.push(at);
      if (this.deliveryExits.some((exit) => samePosition(exit, at))) break;
    }
    const endpoint = points[points.length - 1];
    const reachesExit = endpoint && this.deliveryExits.some((exit) => samePosition(exit, endpoint));
    for (const at of points) {
      const { x, y } = center(at);
      if (at === from) {
        graphics.lineStyle(2, color, 0.9);
        graphics.strokeRoundedRect(x - 31, y - 31, 62, 62, 8);
      } else {
        const dx = col * CELL * 0.28;
        const dy = row * CELL * 0.28;
        graphics.fillStyle(color, reachesExit ? 0.12 : 0.06);
        graphics.fillRoundedRect(x - 32, y - 32, 64, 64, 7);
        this.arrow(x - dx, y - dy, angle, 7, color, reachesExit ? 0.95 : 0.43);
      }
    }
    for (const exit of this.deliveryExits) {
      const { x, y } = center(exit);
      const selected = reachesExit && samePosition(exit, endpoint);
      graphics.lineStyle(selected ? 4 : 2, color, selected ? 1 : 0.68);
      graphics.strokeRoundedRect(x - 32, y - 32, 64, 64, 10);
      graphics.fillStyle(0x103049, 0.95);
      graphics.fillCircle(x + 23, y - 23, 8);
      this.arrow(x + 23, y - 23, angle, 5, color, 1);
    }
  }

  private arrow(x: number, y: number, angle: number, size: number, color: number, alpha: number): void {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    this.overlay.lineStyle(2, color, alpha);
    this.overlay.lineBetween(x - cos * size, y - sin * size, x + cos * size, y + sin * size);
    const tip = { x: x + cos * size, y: y + sin * size };
    for (const side of [-1, 1]) {
      const arm = angle + Math.PI + side * 0.64;
      this.overlay.lineBetween(tip.x, tip.y, tip.x + Math.cos(arm) * size, tip.y + Math.sin(arm) * size);
    }
  }

  /** Long cascades speed up a little, but no animation drops below what the eye can follow. */
  private duration(milliseconds: number, compress = false): number {
    if (this.reducedMotion) return 16;
    return compress && this.cascade >= 3 ? Math.max(MOTION.shortest, Math.round(milliseconds * 0.8)) : milliseconds;
  }

  private settle(create: (done: () => void) => () => void): Promise<boolean> {
    if (!this.ready) return Promise.resolve(false);
    this.wake();
    return new Promise((resolve) => {
      let stop: () => void;
      const cancel = (): void => {
        stop();
        this.pendingAnimations.delete(cancel);
        resolve(false);
      };
      this.pendingAnimations.add(cancel);
      stop = create(() => {
        this.pendingAnimations.delete(cancel);
        resolve(true);
      });
    });
  }

  private tween(config: Phaser.Types.Tweens.TweenBuilderConfig): Promise<boolean> {
    return this.settle((done) => {
      const tween = this.tweens.add({ ...config, onComplete: done });
      return () => { tween.remove(); };
    });
  }

  /**
   * A cancellable 0→1 progress; `step` runs once per frame and once more with 1 on completion.
   * It runs on the frame clock from the current frame, so chained playback stages start without
   * the frame or two a new tween spends getting going.
   */
  private progress(duration: number, step: (t: number) => void, delay = 0): Promise<boolean> {
    return this.settle((done) => {
      const pulled = this.latenessFrame === this.time.now ? this.lateness : 0;
      const motion: Motion = { start: this.now() - pulled + delay, duration: Math.max(1, duration), step, finish: done };
      this.motions.push(motion);
      return () => {
        const index = this.motions.indexOf(motion);
        if (index >= 0) this.removeMotion(index);
      };
    });
  }

  /** Runs every motion to motion time `time`; `frame` is the frame time, for the lateness bookkeeping. */
  private advanceMotions(time: number, frame: number): void {
    let lateness = MAX_LATENESS;
    let finished = false;
    for (let index = 0; index < this.motions.length;) {
      const motion = this.motions[index];
      const elapsed = time - motion.start;
      if (elapsed < motion.duration) {
        if (elapsed > 0) motion.step(elapsed / motion.duration);
        index++;
        continue;
      }
      this.removeMotion(index);
      lateness = Math.min(lateness, elapsed - motion.duration);
      finished = true;
      motion.step(1);
      motion.finish();
    }
    if (finished && lateness > 0) {
      // Chained stages are created by promise callbacks before the next task runs.
      this.lateness = lateness;
      this.latenessFrame = frame;
      setTimeout(this.forgetLateness, 0);
    }
  }

  private removeMotion(index: number): void {
    const last = this.motions.pop();
    if (last && index < this.motions.length) this.motions[index] = last;
  }

  private wait(ms: number): Promise<boolean> {
    return this.progress(ms, still);
  }

  private finishLanding(visual: Visual): void {
    const landing = this.landings.get(visual);
    if (!landing) return;
    this.landings.delete(visual);
    landing.tween.remove();
    visual.container.setScale(1).setPosition(landing.x, landing.y);
  }

  /** Stops a drag spring-back; `settle` puts the gem in its cell, otherwise it stays where it is. */
  private finishSpring(settle = true): void {
    const spring = this.spring;
    if (!spring) return;
    this.spring = undefined;
    spring.tween.remove();
    if (settle) spring.visual.container.setPosition(spring.x, spring.y).setDepth(10);
  }

  /** Completes every decorative motion so gems sit exactly in their cells. */
  private finishDecorations(): void {
    for (const visual of [...this.landings.keys()]) this.finishLanding(visual);
    this.finishSpring();
  }

  private stopPulse(): void {
    const pulse = this.pulse;
    if (!pulse) return;
    this.pulse = undefined;
    pulse.tween.remove();
    pulse.visual.container.setScale(1);
  }

  /** A tap-selected gem breathes gently until it is deselected. */
  private refreshPulse(): void {
    this.stopPulse();
    if (!this.ready || this.reducedMotion || !this.selection) return;
    const id = this.slots.get(positionKey(this.selection));
    const visual = id === undefined ? undefined : this.visuals.get(id);
    if (!visual) return;
    this.finishLanding(visual);
    const tween = this.tweens.add({
      targets: visual.container, scale: 1.06, duration: MOTION.pulse, ease: 'Sine.InOut', yoyo: true, repeat: -1,
    });
    this.pulse = { visual, tween };
  }

  /**
   * Shows one wave of firings: each special charges and bursts, and its heads, blast, flight or
   * beams sweep the board; a special they reach fires when they reach it (see `sweep.ts`). The
   * clear that follows pops each gem as a sweep reaches it.
   */
  private async cast(events: readonly Extract<BoardEvent, { type: 'effect' }>[]): Promise<void> {
    const board = this.snapshot.board;
    const finale = this.finaleWave;
    this.finaleWave = false;
    const plan = planSweep(events, {
      rows: board.length,
      cols: board[0].length,
      reduced: this.reducedMotion,
      swap: this.lastSwap,
      special: (at) => this.specialAt(at),
      // The finale's Arrows go off one after another, a fireworks rush.
      stagger: finale ? FINALE.fire : undefined,
    });
    const t0 = this.start();
    this.sweep = { t0, plan };
    this.waveCombo = events.some((event) => event.combo !== undefined);
    for (const step of plan.steps) {
      this.effects.cast(step, t0, this.look(step), this.reducedMotion);
      if (!this.reducedMotion) this.charge(step, t0);
      this.quake(step, t0);
    }
    // The impact of a big moment (a combo, a Rainbow Orb, the finale's first Arrow) lands with a beat
    // of stillness, once per move.
    const big = this.hitStopped || this.reducedMotion ? undefined
      : finale ? plan.steps[0] : plan.steps.find((step) => bigMoment(step.event.special, step.event.combo));
    if (big) {
      this.hitStopped = true;
      const revision = this.playbackRevision;
      void this.later(t0, big.fire, 1, still).then((reached) => {
        if (reached && this.current(revision)) this.hitStop(FEEL.hitStop);
      });
    }
    // The clear, and the goal counters it moves, begin as the first gem pops.
    const lead = Math.min(plan.lead, 200);
    if (lead > 4) await this.wait(lead);
  }

  private visualAt(at: Position): Visual | undefined {
    const id = this.slots.get(positionKey(at));
    return id === undefined ? undefined : this.visuals.get(id);
  }

  private specialAt(at: Position): Special | undefined {
    const visual = this.visualAt(at);
    return visual && this.specials.get(visual);
  }

  /** Scene time from which a chained stage counts, like `progress` (it makes up for a late frame). */
  private start(): number {
    return this.now() - (this.latenessFrame === this.time.now ? this.lateness : 0);
  }

  /** A motion over `duration` ms that starts `offset` ms after a wave that started at `t0`. */
  private later(t0: number, offset: number, duration: number, step: (t: number) => void): Promise<boolean> {
    const motion = this.progress(duration, step, t0 + offset - this.start());
    this.tails.push(motion);
    return motion;
  }

  /** The cells a combo consumed: where the swap ended, and where it started. */
  private comboCells(step: SweepStep): Position[] {
    const swap = this.lastSwap;
    if (!step.event.combo || !swap || !samePosition(swap.to, step.event.at)) return [step.event.at];
    return [step.event.at, swap.from];
  }

  /** A flying Butterfly looks like the one that took off, carrying the special it was swapped with. */
  private look(step: SweepStep): SpellLook {
    if (step.kind !== 'flight') return {};
    const look: SpellLook = {};
    for (const at of this.comboCells(step)) {
      const visual = this.visualAt(at);
      const special = visual && this.specials.get(visual);
      if (!visual || !special) continue;
      if (special === 'butterfly' && !look.color) look.color = visual.color;
      else if (special === 'bomb') look.carry = bombArt(visual.color ?? 'ruby');
      else if (special === 'lightning-row' || special === 'lightning-column') look.carry = special === 'lightning-row' ? ART.arrowRow : ART.arrowColumn;
    }
    return look;
  }

  /**
   * The firing special gets ready on its own cell before it bursts: an Arrow swells and glows, a
   * Bomb swells and shivers while its fuse burns, an Orb lifts and spins. A combo's partner slides
   * into the firing cell. Each pops (see `playClear`) when it fires.
   */
  private charge(step: SweepStep, t0: number): void {
    const { kind, event } = step;
    if (kind === 'flight' || kind === 'strike') return;
    const origin = center(step.origin);
    const cells = this.comboCells(step);
    const owned = cells.length > 1 || (event.special !== undefined && this.specialAt(event.at) === event.special);
    if (!owned) return;
    const flash = !this.reducedFlashing;
    const lead = Math.max(1, step.fire - step.start);
    for (const at of cells) {
      const visual = this.visualAt(at);
      if (!visual) continue;
      const { container } = visual;
      this.finishLanding(visual);
      if (this.spring?.visual === visual) this.finishSpring();
      const home = center(at);
      const orb = kind === 'beams' && this.specials.get(visual) === 'rainbow';
      if (kind === 'beams' && !orb) continue;
      const swell = kind === 'bomb' ? 1.32 : orb ? 1.3 : 1.22;
      const shiver = kind === 'bomb' ? 1.6 : 0;
      // An Orb holds its lift until its last beam has landed.
      const until = orb ? Math.max(lead, (this.sweep?.plan.hits.get(positionKey(at)) ?? step.fire) - step.start) : lead;
      let started = false;
      void this.later(t0, step.start, until, (t) => {
        if (!started) {
          started = true;
          container.setDepth(12);
          if (flash && visual.image.visible) visual.flash.setVisible(true);
        }
        const rise = Math.min(1, t * until / lead);
        const ease = rise * (2 - rise);
        const jitter = shiver * rise;
        container.setScale(1 + (swell - 1) * ease)
          .setPosition(
            home.x + (origin.x - home.x) * ease + (jitter ? Math.sin(t * until * 0.11) * jitter : 0),
            home.y + (origin.y - home.y) * ease + (orb ? -8 * ease : 0) + (jitter ? Math.cos(t * until * 0.17) * jitter : 0),
          );
        if (orb) container.setRotation(t * until * 0.012);
        if (flash && visual.flash.visible) visual.flash.setAlpha(0.6 * ease);
      });
    }
  }

  /**
   * The camera shakes as a firing bursts, harder the more cells it reaches (see `shakeFor`): an Arrow
   * lightly, a Bomb hard, Bomb + Bomb hardest, up to a cap.
   */
  private quake(step: SweepStep, t0: number): void {
    if (this.reducedMotion || this.reducedFlashing || this.options.quality === 'low') return;
    const carried = step.kind === 'flight';
    if (carried && (!step.carried || step.release === undefined)) return;
    const kind = carried ? (step.carried === 'bomb' ? 'bomb' : 'arrow') : step.kind;
    // A Butterfly's first target is its landing cell; what it carries reaches the rest.
    const shake = shakeFor(kind, step.event.targets.length - (carried ? 1 : 0), step.event.combo);
    if (!shake) return;
    const revision = this.playbackRevision;
    void this.later(t0, carried ? step.release! : step.fire, 1, still).then((fired) => {
      if (fired && this.current(revision)) this.shake(shake.duration, shake.intensity);
    });
  }

  private shake(duration: number, intensity: number): void {
    const camera = this.cameras.main;
    if (!camera.shakeEffect.isRunning) this.shaking = 0;
    else if (intensity <= this.shaking) return;
    this.shaking = intensity;
    // Phaser scales the shake by the camera's pixel size and its zoom, then zooms it again; both grow
    // with the render scale, so divide that out to keep the shake the same share of the board on screen.
    camera.shake(duration, intensity / (this.renderScale * this.renderScale), true);
  }

  private async animate(event: BoardEvent): Promise<void> {
    switch (event.type) {
      case 'swap': await this.playSwap(event); break;
      case 'clear': await this.playClear(event); break;
      case 'fall': await this.playDrop(event, undefined); break;
      case 'refill': await this.playDrop(undefined, event); break;
      case 'obstacle': {
        // A firing breaks an obstacle when its sweep gets there.
        const sweep = this.sweep;
        const hit = sweep?.plan.hits.get(positionKey(event.at));
        const strike = () => {
          this.drawObstacle(event.at, event.obstacle);
          this.effects.burst(event.at, undefined, this.reducedMotion ? 1 : 4);
        };
        if (sweep && hit !== undefined && sweep.t0 + hit - this.start() > 4) {
          const revision = this.playbackRevision;
          void this.later(sweep.t0, hit, 1, still).then((reached) => {
            if (reached && this.current(revision)) strike();
          });
        } else {
          strike();
        }
        break;
      }
      case 'deliver':
        this.effects.burst(event.at, undefined, this.reducedMotion ? 2 : 12);
        this.removeTile(event.tile.id);
        if (this.slots.get(positionKey(event.at)) === event.tile.id) this.slots.delete(positionKey(event.at));
        break;
      case 'shuffle': {
        this.finishDecorations();
        const outgoing = [...this.visuals.values()].map((visual) => visual.container);
        if (outgoing.length && !await this.tween({ targets: outgoing, alpha: 0.28, duration: this.duration(90) })) break;
        this.renderTiles(event.board);
        const incoming = [...this.visuals.values()].map((visual) => visual.container.setAlpha(0.38));
        if (incoming.length) await this.tween({ targets: incoming, alpha: 1, duration: this.duration(105) });
        break;
      }
      case 'shift':
        this.setDirection(event.direction);
        break;
      case 'phase':
      case 'create':
      case 'effect':
        break;
    }
  }

  /**
   * A new special appears. One made by a match (`made`) waits for the matched gems to slide into
   * its cell, then spins in with a flash under a big label; one placed by a Rainbow combo or a
   * booster just pops in.
   */
  private async showCreation(event: Extract<BoardEvent, { type: 'create' }>, made = false): Promise<void> {
    const existing = this.slots.get(positionKey(event.at));
    if (existing !== undefined && existing !== event.tile.id) this.removeTile(existing);
    // A gem turned into a special keeps its id; let its pop start from rest.
    const prior = this.visuals.get(event.tile.id);
    if (prior) {
      this.finishLanding(prior);
      if (this.spring?.visual === prior) this.finishSpring();
    }
    const visual = this.addTile(event.tile, event.at);
    const special = event.tile.special;
    if (this.reducedMotion) {
      this.effects.burst(event.at, event.tile.color, 2);
      if (made && special) this.showLabel(special, event.at);
      return;
    }
    const { container } = visual;
    if (!made || !special) {
      this.effects.burst(event.at, event.tile.color, 9);
      container.setScale(0.71).setDepth(12);
      const completed = await this.tween({ targets: container, scale: 1, duration: this.duration(MOTION.create, true), ease: 'Back.Out' });
      if (completed) container.setDepth(10);
      return;
    }
    const revision = this.playbackRevision;
    // Appear as the matched gems arrive (see `playClear`).
    const slide = Math.max(0, this.slideEnd - this.start());
    this.creating.set(visual, this.start() + slide);
    container.setScale(0).setDepth(12);
    let shown = false;
    const appeared = await this.progress(CREATION.appear, (t) => {
      if (!shown) {
        shown = true;
        const { x, y } = center(event.at);
        if (!this.reducedFlashing) this.effects.flare(x, y + IMAGE_Y, CELL * 2.4, 320, this.start());
        this.effects.burst(event.at, event.tile.color, 14);
        this.effects.burstAt(x, y, 0xfff4c4, 8, 1.6);
        this.showLabel(special, event.at);
      }
      // Overshoot to about 118 %, settle to 100 %, while turning in from a third of a turn back.
      const ease = 1 + 3.4 * Math.pow(t - 1, 3) + 2.4 * Math.pow(t - 1, 2);
      if (!this.landings.has(visual)) container.setScale(Math.max(0, ease));
      container.setRotation(-2.1 * (1 - t) * (1 - t));
    }, slide);
    if (this.creating.get(visual) !== undefined) this.creating.delete(visual);
    if (appeared && this.current(revision)) container.setRotation(0).setDepth(10);
    if (appeared && this.current(revision) && !this.landings.has(visual)) container.setScale(1);
  }

  /**
   * "ARROW!", "BOMB!" … floats up from a new special's cell for about half a second and fades as the
   * board unlocks; it never holds up play. A label it would overlap stands aside: an older one (from an
   * earlier wave) or the same word fades out at once, and a different word from the same wave stacks.
   */
  private showLabel(special: Special, at: Position): void {
    let index = this.labels.findIndex((text) => !text.visible);
    if (index < 0) index = this.labelShown.indexOf(Math.min(...this.labelShown));
    const label = this.labels[index];
    if (!label) return;
    // A reused label's earlier float goes stale, so it cannot move or hide the new one.
    const token = ++this.labelTokens[index]!;
    this.labelShown[index] = performance.now();
    const { text, color } = LABELS[special];
    const width = this.snapshot.board[0].length * CELL;
    const height = this.snapshot.board.length * CELL;
    label.setText(text).setColor(color).setScale(1).setAlpha(1).setVisible(false);
    // Kept inside the board even at the pop-in's largest scale (1.2); shrunk to fit a narrow board.
    const fit = Math.min(1, (width - 8) / (label.width * 1.2));
    const half = label.width * 0.6 * fit;
    const { x, y } = center(at);
    const left = Math.min(Math.max(x, half + 4), width - half - 4);
    let top = Math.max(y - CELL * 0.45, label.height / 2 + 2);
    this.labels.forEach((other, slot) => {
      if (other === label || !other.visible || Math.abs(other.x - left) >= (other.width + label.width) / 2
        || Math.abs(other.y - top) >= label.height * 0.9) return;
      if (other.text === text || performance.now() - this.labelShown[slot]! > 150) this.retireLabel(slot);
      else top = other.y - label.height >= label.height / 2 ? other.y - label.height : Math.min(other.y + label.height, height - label.height / 2);
    });
    // The praise word keeps the centre: a label it would cover moves above it, or below it.
    const praise = this.praise;
    if (praise.visible && Math.abs(praise.x - left) < (praise.displayWidth + label.width * fit) / 2) {
      const gap = praise.displayHeight / 2 + label.height / 2;
      if (Math.abs(praise.y - top) < gap + CELL * 0.35) {
        const above = praise.y - gap - 2;
        top = above >= label.height / 2 ? above : Math.min(praise.y + gap + CELL * 0.35, height - label.height / 2);
      }
    }
    const still = this.reducedMotion;
    // Placed now: the first progress step only runs on the next frame.
    label.setPosition(left, top).setScale((still ? 1 : 0.55) * fit).setVisible(true);
    this.labelsUntil = Math.max(this.labelsUntil, performance.now() + CREATION.label);
    const current = () => this.labelTokens[index] === token;
    void this.progress(CREATION.label, (t) => {
      if (!current() || !label.visible) return;
      const pop = still ? 1 : t < 0.15 ? 0.55 + 0.65 * (t / 0.15) : t < 0.3 ? 1.2 - 0.2 * ((t - 0.15) / 0.15) : 1;
      const rise = still ? 0 : (1 - (1 - t) * (1 - t)) * CELL * 0.35;
      label.setScale(pop * fit).setPosition(left, Math.max(label.height / 2, top - rise)).setAlpha(t < 0.5 ? 1 : 1 - (t - 0.5) / 0.5);
      if (t >= 1) label.setVisible(false);
    }).then((finished) => {
      if (!finished && current()) label.setVisible(false);
    });
  }

  /**
   * "Great!", "Awesome!" … "FINALE!" pops in big in the centre of the board, holds, and fades, in
   * about 700 ms (reduced motion: a short fade in place). It never holds up play or input, and it
   * stands clear of creation labels (see `showLabel`).
   */
  private showPraise(word: PraiseWord, length: number = FEEL.praise): void {
    const text = this.praise;
    if (!this.ready || !text) return;
    const token = ++this.praiseToken;
    const look = PRAISE_LOOKS[word];
    const width = this.snapshot.board[0].length * CELL;
    const height = this.snapshot.board.length * CELL;
    if (word !== this.praiseWord) {
      // The look goes straight into the style, so the word renders once (each style setter would
      // render it again). A one-line word's height depends only on the font, so it is known before.
      // The fill runs from light at the top to the word's colour at the bottom.
      const gradient = text.context.createLinearGradient(0, text.height * 0.2, 0, text.height * 0.8);
      gradient.addColorStop(0, look.top);
      gradient.addColorStop(1, look.bottom);
      text.style.color = gradient;
      text.style.stroke = look.stroke;
      this.praiseWord = word;
      text.setText(word);
    }
    text.setScale(1).setRotation(0).setAlpha(0);
    // Kept inside the board at the pop's largest scale; shrunk to fit a narrow board.
    const fit = Math.min(1, (width - 16) / (text.width * 1.18));
    const x = width / 2;
    const y = this.praiseSpot(text.width * fit, text.height * fit, width, height);
    const still = this.reducedMotion;
    const duration = still ? FEEL.praiseReduced : length;
    text.setPosition(x, y).setScale((still ? 1 : 0.35) * fit).setVisible(true);
    this.praiseUntil = performance.now() + duration;
    if (!still && !this.reducedFlashing) {
      this.effects.flare(x, y, Math.min(width, text.width * fit * 1.1), 380, this.start(), 0, 0.55);
      this.effects.burstAt(x, y, look.spark, this.options.quality === 'low' ? 6 : 14, 2.4);
    }
    const current = () => this.praiseToken === token;
    void this.progress(duration, (t) => {
      if (!current() || !text.visible) return;
      if (still) {
        text.setAlpha(t < 0.15 ? t / 0.15 : t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1);
      } else {
        // Pops past full size with a little twist, settles, swells slowly, then drifts up and fades.
        // The pop and the fade keep their pace (about 110, 100 and 200 ms); a longer word holds longer.
        const ms = t * duration;
        const out = duration - 200;
        let scale: number;
        let turn = 0;
        if (ms < 110) {
          const rise = ms / 110;
          const ease = 1 - (1 - rise) * (1 - rise) * (1 - rise);
          scale = 0.35 + 0.83 * ease;
          turn = -0.12 * (1 - ease);
        } else if (ms < 210) {
          scale = 1.18 - 0.18 * sineInOut((ms - 110) / 100);
        } else {
          scale = 1 + 0.06 * (ms - 210) / (duration - 210);
        }
        const fade = ms < out ? 1 : 1 - (ms - out) / 200;
        text.setScale(scale * fit).setRotation(turn).setAlpha(ms < 40 ? ms / 40 : fade)
          .setPosition(x, y - (ms < out ? 0 : (ms - out) / 200 * CELL * 0.3));
      }
      if (t >= 1) text.setVisible(false);
    }).then((finished) => {
      if (!finished && current()) text.setVisible(false);
    });
  }

  /**
   * Where the praise word sits: the centre of the board, unless a creation label floats there; then
   * the upper or the lower part of the board, whichever is free.
   */
  private praiseSpot(wordWidth: number, wordHeight: number, width: number, height: number): number {
    const half = Math.min(height / 2, wordHeight * 0.6);
    const spots = [height / 2, height * 0.3, height * 0.7];
    for (const spot of spots) {
      const y = Math.min(Math.max(spot, half), height - half);
      const clear = this.labels.every((label) => !label.visible
        || Math.abs(label.x - width / 2) >= (label.displayWidth + wordWidth) / 2
        || Math.abs(label.y - y) >= (label.displayHeight + wordHeight) / 2 + CELL * 0.35);
      if (clear) return y;
    }
    return height / 2;
  }

  /** Fades a label out quickly, ending its float, so a newer label can take its spot. */
  private retireLabel(slot: number): void {
    const label = this.labels[slot];
    if (!label) return;
    const token = ++this.labelTokens[slot]!;
    const from = label.alpha;
    const current = () => this.labelTokens[slot] === token;
    void this.progress(120, (t) => {
      if (!current()) return;
      label.setAlpha(from * (1 - t));
      if (t >= 1) label.setVisible(false);
    }).then((finished) => {
      if (!finished && current()) label.setVisible(false);
    });
  }

  /**
   * The finale: "FINALE!" pops, then each launch streaks in as a comet from above the top centre of
   * the board, one after another, and its gem spins into its Arrow as the comet lands. The finale
   * wave that follows fires those Arrows one after another (see `cast`).
   */
  private async playFinale(event: FinaleEvent): Promise<void> {
    const revision = this.playbackRevision;
    // The finale earns its own hit-stop, on its first Arrow.
    this.hitStopped = false;
    this.finaleWave = true;
    this.showPraise('FINALE!', FEEL.finaleWord);
    const launches = event.launches;
    if (!launches.length) return;
    if (this.reducedMotion) {
      for (const launch of launches) void this.arm(launch, revision, false);
      await this.wait(FINALE.reduced);
      return;
    }
    const t0 = this.start();
    const fromX = this.snapshot.board[0].length * CELL / 2;
    const fromY = -CELL * 0.6;
    const armed: Promise<unknown>[] = [];
    for (const [index, launch] of launches.entries()) {
      const { x, y } = center(launch.at);
      const depart = FINALE.lead + index * FINALE.stagger;
      // Comets fan out to either side, so they read as separate streaks.
      const bend = (index % 2 ? 1 : -1) * CELL * (0.7 + 0.3 * (index % 3));
      this.effects.comet(fromX, fromY, x, y + IMAGE_Y, t0 + depart, FINALE.flight, launch.tile.color, bend);
      armed.push(this.later(t0, depart + FINALE.flight, 1, still).then((landed) => (
        landed && this.current(revision) ? this.arm(launch, revision, true) : false
      )));
    }
    await Promise.all(armed);
  }

  /** A finale launch's gem becomes its Arrow: with a spin, a flash and a burst unless `animate` is false. */
  private arm(launch: FinaleEvent['launches'][number], revision: number, animate: boolean): Promise<boolean> {
    const tile: Gem = launch.tile.special ? launch.tile : { ...launch.tile, special: 'lightning-row' };
    const key = positionKey(launch.at);
    const existing = this.slots.get(key);
    if (existing !== undefined && existing !== tile.id) this.removeTile(existing);
    const prior = this.visuals.get(tile.id);
    if (prior) {
      this.finishLanding(prior);
      if (this.spring?.visual === prior) this.finishSpring();
    }
    const visual = this.addTile(tile, launch.at);
    this.effects.burst(launch.at, tile.color, animate ? 10 : 3);
    if (!animate) return Promise.resolve(true);
    const { x, y } = center(launch.at);
    const flash = !this.reducedFlashing;
    if (flash) this.effects.flare(x, y + IMAGE_Y, CELL * 2.1, 280, this.start());
    this.effects.burstAt(x, y, 0xfff4c4, this.options.quality === 'low' ? 3 : 6, 1.5);
    const { container } = visual;
    container.setDepth(12);
    if (flash && visual.image.visible) visual.flash.setVisible(true).setAlpha(0.8);
    const spin = this.progress(FINALE.spin, (t) => {
      const ease = 1 - (1 - t) * (1 - t);
      container.setRotation(-Math.PI * 2 * (1 - ease)).setScale(1 + 0.32 * Math.sin(Math.PI * Math.min(1, t * 1.25)) * (1 - t * 0.4));
      if (visual.flash.visible) visual.flash.setAlpha(0.8 * (1 - t));
    }).then((done) => {
      if (done && this.current(revision)) {
        container.setRotation(0).setScale(1).setDepth(10);
        visual.flash.setVisible(false);
      }
      return done;
    });
    this.tails.push(spin);
    return spin;
  }

  /**
   * The level-start drop-in: every gem falls in from beyond the side gravity comes from, lane after
   * lane and deepest first in each lane, speeding up as it falls and squashing as it lands (see
   * `dropInTiming`). Resolves once all have landed; at once with reduced motion. Asked for before
   * the scene is ready, it runs on the first frame, so the gems never show at rest first.
   */
  dropIn(direction: Direction = 'down', onStart?: () => void): Promise<void> {
    if (this.ready) return this.startDropIn(direction, onStart);
    this.pendingDrop?.resolve();
    return new Promise((resolve) => { this.pendingDrop = { direction, onStart, resolve }; });
  }

  private async startDropIn(direction: Direction, onStart?: () => void): Promise<void> {
    if (!this.ready || this.reducedMotion) return;
    this.wake();
    const revision = this.playbackRevision;
    const gravity = VECTORS[direction];
    const vertical = gravity.row !== 0;
    const board = this.snapshot.board;
    const lanes = vertical ? board[0].length : board.length;
    const depth = vertical ? board.length : board[0].length;
    const timing = dropInTiming(lanes, depth);
    const forward = gravity.row + gravity.col > 0;
    const drops: Drop[] = [];
    const blocking = new Set(this.snapshot.obstacles.filter(({ kind }) => !OBSTACLE_RULES[kind].passable).map(positionKey));
    for (let lane = 0; lane < lanes; lane++) {
      // The lane's cells from the side gravity comes from to the side it pulls towards; each
      // contiguous run of playable cells fills from beyond its first cell.
      let run: Position[] = [];
      for (let step = 0; step <= depth; step++) {
        const along = forward ? step : depth - 1 - step;
        const at = vertical ? { row: along, col: lane } : { row: lane, col: along };
        if (step < depth && this.playable(at) && !blocking.has(positionKey(at))) {
          run.push(at);
          continue;
        }
        if (!run.length) continue;
        // A run at the board's edge comes in from beyond the canvas; one that starts inside the board
        // (below a gap in its shape, or a blocker) is cropped at that edge.
        const first = center(run[0]);
        const inside = step - run.length > 0;
        const clip: Clip | undefined = !inside ? undefined : vertical
          ? { vertical, edge: first.y - gravity.row * CELL / 2, sign: gravity.row }
          : { vertical, edge: first.x - gravity.col * CELL / 2, sign: gravity.col };
        for (const cell of run) {
          const visual = this.visualAt(cell);
          if (!visual) continue;
          this.finishLanding(visual);
          const { x, y } = center(cell);
          const entry = { x: x - gravity.col * run.length * CELL, y: y - gravity.row * run.length * CELL, clip };
          visual.container.setPosition(entry.x, entry.y).setDepth(9);
          if (clip) this.clipEntry(visual, clip);
          // Deepest first: a gem's rank counts from the far side of its lane.
          const rank = depth - 1 - (vertical ? (forward ? cell.row : depth - 1 - cell.row) : (forward ? cell.col : depth - 1 - cell.col));
          const delay = Math.round(lane * timing.lane + rank * timing.rank);
          drops.push({ visual, at: cell, x, y, distance: run.length, delay, entry, fall: timing.fall });
        }
        run = [];
      }
    }
    // The gems wait out of sight while the first frames upload the board's art, which can take a
    // while; the drop counts from the first frame after that, so none of it is skipped.
    for (let frame = 0; frame < 2; frame++) {
      if (!await this.wait(1) || !this.current(revision)) return;
    }
    this.lateness = 0;
    onStart?.();
    await Promise.all(drops.map((drop) => this.drop(drop, gravity, revision)));
  }

  private startSwap(from: Position, to: Position): SwapAnimation | undefined {
    if (!this.ready || !adjacent(from, to)) return;
    if (!this.swappable(from) || !this.swappable(to)) return;
    const a = this.slots.get(positionKey(from));
    const b = this.slots.get(positionKey(to));
    if (a === undefined || b === undefined) return;
    const firstVisual = this.visuals.get(a);
    const secondVisual = this.visuals.get(b);
    if (!firstVisual || !secondVisual) return;
    const { container: first } = firstVisual;
    const { container: second } = secondVisual;
    this.finishLanding(firstVisual);
    this.finishLanding(secondVisual);
    // A drag preview hands its gem over: the swap continues from wherever the finger left it, and
    // so does a gem still springing back from an earlier, too-short drag.
    if (this.spring?.visual === firstVisual || this.spring?.visual === secondVisual) this.finishSpring(false);
    if (this.drag && this.drag.visual !== firstVisual && this.drag.visual !== secondVisual) this.releaseDrag(false);
    this.drag = undefined;
    if (this.pulse?.visual === firstVisual || this.pulse?.visual === secondVisual) this.stopPulse();
    first.setDepth(12);
    const duration = this.duration(MOTION.swap);
    const ahead = this.overshootRoom(to, from, SWAP_OVERSHOOT);
    const behind = this.overshootRoom(from, to, SWAP_OVERSHOOT);
    const finished = Promise.all([
      this.moveSwapTile(first, to, duration, (t) => swapEase(t, ahead)),
      this.moveSwapTile(second, from, duration, (t) => swapEase(t, behind)),
    ]).then((results) => results.every(Boolean));
    // Swaps start on input, between frames: count from now rather than from the last frame.
    const now = Math.max(this.now(), this.motionTime(performance.now()));
    return { from, to, a, b, first, second, finished, arrive: now + duration * MOTION.swapArrive };
  }

  private moveSwapTile(container: Phaser.GameObjects.Container, to: Position, duration: number, ease: (t: number) => number): Promise<boolean> {
    return this.tween({ targets: container, ...center(to), duration, ease });
  }

  /**
   * How far (in cells) a gem moving from `origin` into `target` may overshoot: `wanted`, or at the
   * board edge only its own cell's margin, so the canvas edge never cuts it off.
   */
  private overshootRoom(target: Position, origin: Position, wanted: number): number {
    const rowStep = target.row - origin.row;
    const row = target.row + rowStep;
    const col = 2 * target.col - origin.col;
    if (row >= 0 && row < this.snapshot.board.length && col >= 0 && col < this.snapshot.board[0].length) return wanted;
    // The gem art sits IMAGE_Y above the cell centre, so it has less margin at the top than at the bottom.
    return Math.min(wanted, Math.max(0, CELL / 2 - HALF - IMAGE_Y * rowStep) / CELL);
  }

  private async finishSwap(animation: SwapAnimation, valid: boolean): Promise<void> {
    const { a, b, from, to, first, second, finished } = animation;
    if (valid) {
      // The matched gems may start popping while the swapped pair settles its small overshoot.
      this.slots.set(positionKey(from), b);
      this.slots.set(positionKey(to), a);
      this.tails.push(finished.then((completed) => {
        if (completed && this.ready) first.setDepth(10);
      }));
      const remaining = animation.arrive - this.now();
      if (remaining > 4) await this.wait(remaining);
      return;
    }
    if (!await finished || !this.ready) return;
    // Not a match: slide back and shake a little so the refusal reads clearly.
    const duration = this.duration(MOTION.wobble);
    const home = this.overshootRoom(from, to, REFUSE_OVERSHOOT);
    const away = this.overshootRoom(to, from, REFUSE_OVERSHOOT);
    const reversed = await Promise.all([
      this.moveSwapTile(first, from, duration, (t) => refuseEase(t, home)),
      this.moveSwapTile(second, to, duration, (t) => refuseEase(t, away)),
    ]);
    if (!reversed.every(Boolean)) return;
    if (this.ready) first.setDepth(10);
  }

  private async playSwap({ from, to, valid }: Extract<BoardEvent, { type: 'swap' }>): Promise<void> {
    const anticipated = this.anticipated;
    const revision = this.playbackRevision;
    this.anticipated = undefined;
    const sameSwap = anticipated && samePosition(from, anticipated.from) && samePosition(to, anticipated.to);
    if (anticipated && !sameSwap) await this.finishSwap(anticipated, false);
    if (revision !== this.playbackRevision) return;
    const animation = sameSwap ? anticipated : this.startSwap(from, to);
    if (animation) await this.finishSwap(animation, valid);
  }

  /**
   * Each cleared gem pops: a quick swell with a white flash, then it implodes and fades while
   * shards fly out. A gem reached by a firing pops when the sweep gets to it (see `cast`), one
   * caught in a blast is thrown outward, and the gems of a match that made a special slide into
   * that special's cell instead. Gravity starts while the last pops are still finishing.
   */
  private async playClear(event: Extract<BoardEvent, { type: 'clear' }>, made: readonly Extract<BoardEvent, { type: 'create' }>[] = []): Promise<void> {
    const revision = this.playbackRevision;
    this.cascade = event.cascade;
    const sweep = this.sweep;
    this.sweep = undefined;
    const plan = sweep?.plan;
    const elapsed = sweep ? this.start() - sweep.t0 : 0;
    const into = this.reducedMotion ? undefined : this.slides(event, made, plan);
    const groups = new Map<number, Pop[]>();
    const sliding: (Pop & { to: Position })[] = [];
    let rows = 0;
    let cols = 0;
    let latest = 0;
    let popped = 0;
    for (const { at, tile } of event.tiles) {
      rows += at.row;
      cols += at.col;
      const visual = this.visuals.get(tile.id);
      if (!visual) continue;
      this.finishLanding(visual);
      const key = positionKey(at);
      if (this.slots.get(key) === tile.id) this.slots.delete(key);
      popped++;
      const pop: Pop = {
        id: tile.id, visual, at, color: tile.kind === 'gem' ? tile.color : undefined,
        vanish: plan?.vanish.has(key) ?? false, push: null, x: 0, y: 0, scale: 1,
      };
      const to = into?.get(tile.id);
      if (to) {
        sliding.push({ ...pop, to });
        continue;
      }
      const delay = this.reducedMotion ? 0 : Math.max(0, Math.round((plan?.hits.get(key) ?? elapsed) - elapsed));
      if (plan && !this.reducedMotion) pop.push = this.blastPush(plan, at);
      latest = Math.max(latest, delay);
      const group = groups.get(delay);
      if (group) group.push(pop);
      else groups.set(delay, [pop]);
    }
    if (event.tiles.length) this.ripple = { row: rows / event.tiles.length, col: cols / event.tiles.length };
    if (!popped) return;
    // A cascade, a big wave or a combo earns a word in the centre of the board; an ordinary clear
    // shows its score where it happened, unless a new special's label says more.
    const word = praiseFor(event.cascade, event.tiles.length, this.waveCombo);
    this.waveCombo = false;
    if (word) {
      this.showPraise(word);
    } else if (!this.reducedMotion && event.score > 0 && !this.scoreText.visible && !made.length) {
      const { x, y } = center(event.tiles[Math.floor(event.tiles.length / 2)].at);
      this.scoreText.setText(`+${event.score}`).setPosition(x, y - 12).setScale(0.7).setAlpha(1).setVisible(true);
      this.tweens.add({ targets: this.scoreText, scale: 1, duration: 110, ease: 'Back.Out' });
      this.tweens.add({
        targets: this.scoreText, y: y - 42, alpha: 0, duration: 520, delay: 60, ease: 'Sine.In',
        onComplete: () => this.scoreText.setVisible(false),
      });
    }
    const remove = (pops: readonly Pop[]) => (completed: boolean) => {
      if (completed && this.current(revision)) for (const { id } of pops) this.removeTile(id);
    };
    if (this.reducedMotion) {
      const pops = [...groups.values()].flat();
      remove(pops)(await this.tween({ targets: pops.map(({ visual }) => visual.container), alpha: 0, duration: this.duration(MOTION.clear) }));
      return;
    }
    const low = this.options.quality === 'low';
    const sparks = low ? 2 : (event.cascade > 2 ? 3 : 4);
    const shards = low ? 2 : (event.cascade > 2 ? 3 : 4);
    const flash = !this.reducedFlashing;
    const duration = this.duration(MOTION.clear, true);
    const grow = 0.3;
    for (const [delay, pops] of groups) {
      let started = false;
      this.tails.push(this.progress(duration, (t) => {
        if (!started) {
          started = true;
          for (const pop of pops) {
            const { container, image, flash: white } = pop.visual;
            pop.x = container.x;
            pop.y = container.y;
            pop.scale = container.scaleX;
            if (pop.vanish) {
              container.setVisible(false);
              continue;
            }
            container.setDepth(11);
            if (flash && image.visible) white.setVisible(true).setAlpha(0);
            if (shards) this.effects.shatter(pop.at, pop.color, shards, pop.x, pop.y);
            this.effects.burst(pop.at, pop.color, sparks, pop.x, pop.y);
          }
        }
        let scale: number;
        let alpha = 1;
        let glow: number;
        if (t < grow) {
          const rise = t / grow;
          scale = 1 + 0.15 * rise * (2 - rise);
          glow = 0.6 * rise;
        } else {
          const fall = (t - grow) / (1 - grow);
          scale = 1.15 * (1 - fall * fall);
          alpha = fall < 0.35 ? 1 : 1 - (fall - 0.35) / 0.65;
          glow = 0.6 * (1 - fall) * (1 - fall);
        }
        const thrown = t * (2 - t);
        for (const pop of pops) {
          if (pop.vanish) continue;
          const { container, flash: white } = pop.visual;
          container.setScale(scale * pop.scale).setAlpha(alpha);
          if (pop.push) container.setPosition(pop.x + pop.push.x * thrown, pop.y + pop.push.y * thrown);
          if (white.visible) white.setAlpha(glow);
        }
      }, delay).then(remove(pops)));
    }
    let settle = latest + duration * MOTION.handoff;
    // Nothing falls until the sweep has reached everything it hits, obstacles included (a
    // Butterfly still in flight lands on its goal tile before the board refills).
    if (plan) for (const hit of plan.hits.values()) settle = Math.max(settle, hit - elapsed);
    if (sliding.length) {
      // The matched gems gather into the new special's cell; it appears as they arrive (see `showCreation`).
      const slide = CREATION.slide;
      this.slideEnd = this.start() + slide;
      settle = Math.max(settle, slide * 0.75);
      for (const pop of sliding) {
        const { container } = pop.visual;
        pop.x = container.x;
        pop.y = container.y;
        container.setDepth(11);
      }
      this.tails.push(this.progress(slide, (t) => {
        const pull = t * t;
        for (const { visual: { container }, to, x, y } of sliding) {
          const end = center(to);
          container.setPosition(x + (end.x - x) * pull, y + (end.y - y) * pull)
            .setScale(1 - 0.45 * pull).setAlpha(t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4 * 0.85);
        }
      }).then(remove(sliding)));
    }
    await this.wait(settle);
  }

  /** The matched gems, by tile id, that slide into the cell of the special their match made. */
  private slides(event: Extract<BoardEvent, { type: 'clear' }>, made: readonly Extract<BoardEvent, { type: 'create' }>[], plan?: SweepPlan): Map<number, Position> {
    const into = new Map<number, Position>();
    if (!made.length) return into;
    const cleared = new Map<string, LocatedTile>();
    for (const item of event.tiles) cleared.set(positionKey(item.at), item);
    for (const { at, tile } of made) {
      // Same-colour plain gems of this clear connected to the new special's cell, that no firing reached.
      const queue = [at];
      const seen = new Set([positionKey(at)]);
      for (let index = 0; index < queue.length; index++) {
        const cell = queue[index];
        const key = positionKey(cell);
        const item = cleared.get(key);
        const anchor = index === 0;
        const joins = item?.tile.kind === 'gem' && item.tile.color === tile.color && !item.tile.special
          && !plan?.hits.has(key) && !into.has(item.tile.id);
        if (joins) into.set(item.tile.id, at);
        else if (!anchor) continue;
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const next = { row: cell.row + dr, col: cell.col + dc };
          const nextKey = positionKey(next);
          if (seen.has(nextKey)) continue;
          seen.add(nextKey);
          queue.push(next);
        }
      }
    }
    return into;
  }

  /** How far a gem caught in a blast is thrown outward: farther the nearer it was to the bomb. */
  private blastPush(plan: SweepPlan, at: Position): { x: number; y: number } | null {
    const key = positionKey(at);
    for (const step of plan.steps) {
      const bomb = step.kind === 'bomb' ? step.origin : step.carried === 'bomb' ? step.landing : undefined;
      if (!bomb || !step.hits.has(key) || samePosition(bomb, at)) continue;
      const dx = at.col - bomb.col;
      const dy = at.row - bomb.row;
      const distance = Math.hypot(dx, dy);
      const force = BLAST_PUSH * (1.2 - 0.25 * Math.min(distance, 3)) / distance;
      return { x: dx * force, y: dy * force };
    }
    return null;
  }

  /**
   * Gravity and refill as one motion: gems accelerate into place, squash on landing, and lanes
   * ripple outward from the cleared area. New gems enter from beyond each lane's entry cell.
   * Drops run in the background; later events wait for the gems they involve (see `arrivals`).
   */
  private async playDrop(fall: FallEvent | undefined, refill: RefillEvent | undefined): Promise<void> {
    const direction = fall?.direction ?? refill?.direction;
    if (!direction) return;
    const revision = this.playbackRevision;
    const gravity = VECTORS[direction];
    const vertical = gravity.row !== 0;
    const laneOf = (at: Position) => (vertical ? at.col : at.row);
    const depthOf = (at: Position) => at.row * gravity.row + at.col * gravity.col;
    const drops: Drop[] = [];
    for (const { from, tile } of fall?.tiles ?? []) {
      if (this.slots.get(positionKey(from)) === tile.id) this.slots.delete(positionKey(from));
    }
    for (const { from, to, tile } of fall?.tiles ?? []) {
      const visual = this.visuals.get(tile.id) ?? this.addTile(tile, from);
      this.slots.set(positionKey(to), tile.id);
      drops.push({ visual, at: to, ...center(to), distance: Math.abs(from.row - to.row) + Math.abs(from.col - to.col), delay: 0 });
    }
    if (refill) {
      const lanes = new Map<number, LocatedTile[]>();
      for (const item of refill.tiles) {
        const lane = lanes.get(laneOf(item.at));
        if (lane) lane.push(item);
        else lanes.set(laneOf(item.at), [item]);
      }
      for (const tiles of lanes.values()) {
        tiles.sort((first, second) => depthOf(first.at) - depthOf(second.at));
        // Each contiguous run is one lane segment; it fills from the far side of its first cell.
        for (let start = 0, end = 1; end <= tiles.length; end++) {
          if (end < tiles.length && depthOf(tiles[end].at) === depthOf(tiles[end - 1].at) + 1) continue;
          const run = tiles.slice(start, end);
          start = end;
          const first = center(run[0].at);
          const clip: Clip = vertical
            ? { vertical, edge: first.y - gravity.row * CELL / 2, sign: gravity.row }
            : { vertical, edge: first.x - gravity.col * CELL / 2, sign: gravity.col };
          for (const { at, tile } of run) {
            const visual = this.addTile(tile, at);
            const { x, y } = center(at);
            const entry = { x: x - gravity.col * run.length * CELL, y: y - gravity.row * run.length * CELL, clip };
            if (!this.reducedMotion) {
              // Park it beyond the entry edge straight away, so it never shows mid-board while it waits.
              visual.container.setPosition(entry.x, entry.y).setDepth(9);
              this.clipEntry(visual, clip);
            }
            drops.push({ visual, at, x, y, distance: run.length, delay: 0, entry });
          }
        }
      }
    }
    if (!drops.length) return;
    if (this.reducedMotion) {
      const moving = drops.filter((drop) => !drop.entry);
      await Promise.all(moving.map(({ visual, x, y }) => this.tween({ targets: visual.container, x, y, duration: this.duration(0), ease: 'Cubic.Out' })));
      return;
    }
    let origin = this.ripple ? laneOf(this.ripple) : 0;
    if (!this.ripple) {
      for (const drop of drops) origin += laneOf(drop.at) / drops.length;
    }
    const byLane = new Map<number, Drop[]>();
    for (const drop of drops) {
      const lane = byLane.get(laneOf(drop.at));
      if (lane) lane.push(drop);
      else byLane.set(laneOf(drop.at), [drop]);
    }
    const pace = this.cascade >= 3 ? 0.8 : 1;
    const now = this.start();
    for (const [lane, members] of byLane) {
      members.sort((first, second) => depthOf(second.at) - depthOf(first.at));
      // Lanes ripple outward from the cleared area; both lanes beside a centre between them go first.
      let offset = Math.max(0, Math.ceil(Math.abs(lane - origin) - 0.5)) * MOTION.laneStagger;
      // A lane holding a special that is about to appear waits for it, so it never falls unseen.
      for (const { visual } of members) {
        const ready = this.creating.get(visual);
        if (ready !== undefined) offset = Math.max(offset, (ready - now) / pace);
      }
      const earlier: Promise<boolean>[] = [];
      for (const [rank, drop] of members.entries()) {
        drop.delay = Math.round((offset + Math.min(rank * MOTION.rankStagger, MOTION.rankStaggerLimit)) * pace);
        const pending = this.inFlight.get(drop.visual);
        if (pending) earlier.push(pending);
      }
      // A lane still settling from the previous wave continues once it has arrived.
      const gate = earlier.length ? Promise.all(earlier) : undefined;
      for (const drop of members) {
        const { visual } = drop;
        const run = gate
          ? gate.then(() => (this.current(revision) ? this.drop(drop, gravity, revision) : false))
          : this.drop(drop, gravity, revision);
        const tracked: Promise<boolean> = run.then((arrived) => {
          if (this.inFlight.get(visual) === tracked) this.inFlight.delete(visual);
          return arrived;
        });
        this.inFlight.set(visual, tracked);
      }
    }
  }

  private drop(drop: Drop, gravity: Position, revision: number): Promise<boolean> {
    const { visual, x, y, entry } = drop;
    const { container } = visual;
    this.finishLanding(visual);
    if (this.spring?.visual === visual) this.finishSpring();
    const sx = entry?.x ?? container.x;
    const sy = entry?.y ?? container.y;
    const clip = entry?.clip;
    return this.progress(drop.fall ?? this.duration(fallDuration(drop.distance), true), (t) => {
      const travel = t * (0.2 + 0.8 * t);
      container.setPosition(sx + (x - sx) * travel, sy + (y - sy) * travel);
      if (clip) this.clipEntry(visual, clip);
    }, drop.delay).then((arrived) => {
      if (arrived && this.current(revision)) {
        if (clip) {
          visual.image.setCrop().setVisible(this.specials.get(visual) !== 'rainbow');
          this.showLayers(visual, true);
        }
        if (entry) container.setDepth(10);
        this.land(visual, x, y, gravity, drop.distance);
      }
      return arrived;
    });
  }

  /** Hides the part of an entering gem that is still beyond its lane's entry edge. */
  private clipEntry(visual: Visual, { vertical, edge, sign }: Clip): void {
    const { container, image } = visual;
    const scale = vertical ? container.scaleY : container.scaleX;
    const half = HALF * scale;
    const middle = vertical ? container.y + IMAGE_Y * scale : container.x;
    const hidden = Phaser.Math.Clamp(sign > 0 ? edge - (middle - half) : middle + half - edge, 0, half * 2);
    // A special's other layers are not cropped: they show only once it is all the way in.
    if (this.specials.has(visual)) this.showLayers(visual, hidden <= 0);
    if (hidden >= half * 2 - 0.01 || this.specials.get(visual) === 'rainbow') {
      image.setVisible(false);
      return;
    }
    image.setVisible(true);
    if (hidden <= 0) {
      if (image.isCropped) image.setCrop();
      return;
    }
    const { realWidth, realHeight } = image.frame;
    const cut = hidden / (half * 2) * (vertical ? realHeight : realWidth);
    if (vertical) image.setCrop(0, sign > 0 ? cut : 0, realWidth, realHeight - cut);
    else image.setCrop(sign > 0 ? cut : 0, 0, realWidth - cut, realHeight);
  }

  /** Hides a special's art layers (back, icon, glint) while it enters, and shows them as they were. */
  private showLayers(visual: Visual, show: boolean): void {
    const { back, icon, glint } = visual;
    if (!show) {
      if (visual.layers !== undefined) return;
      visual.layers = (back.visible ? 1 : 0) | (icon.visible ? 2 : 0) | (glint.visible ? 4 : 0);
      back.setVisible(false);
      icon.setVisible(false);
      glint.setVisible(false);
    } else if (visual.layers !== undefined) {
      const layers = visual.layers;
      visual.layers = undefined;
      back.setVisible((layers & 1) !== 0);
      icon.setVisible((layers & 2) !== 0);
      glint.setVisible((layers & 4) !== 0);
    }
  }

  /** A short squash on impact, anchored at the landing edge, then a small rebound to rest. */
  private land(visual: Visual, x: number, y: number, gravity: Position, distance: number): void {
    if (this.reducedMotion || !this.ready) return;
    this.finishLanding(visual);
    const { container } = visual;
    const vertical = gravity.row !== 0;
    const sign = vertical ? gravity.row : gravity.col;
    const amount = distance > 1 ? 0.14 : 0.11;
    const duration = this.duration(MOTION.land, true);
    const tween = this.tweens.addCounter({
      from: 0, to: 1, duration,
      onUpdate: (counter: Phaser.Tweens.Tween) => {
        const squash = amount * squashAt(counter.getValue() ?? 1);
        const along = 1 - squash;
        const across = 1 + squash * 0.72;
        const shift = sign * squash * HALF;
        if (vertical) container.setScale(across, along).setPosition(x, y + shift);
        else container.setScale(along, across).setPosition(x + shift, y);
      },
      onComplete: () => {
        if (this.landings.get(visual)?.tween !== tween) return;
        this.landings.delete(visual);
        container.setScale(1).setPosition(x, y);
      },
    });
    this.landings.set(visual, { tween, x, y });
  }
}
