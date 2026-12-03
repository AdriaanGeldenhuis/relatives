import Phaser from 'phaser';
import { adjacent, OBSTACLE_RULES, positionKey, samePosition } from '../core/rules';
import type { ActionResult, Board, BoardEvent, BoardSnapshot, Direction, Obstacle, Position, Special, Swap, Tile } from '../core/types';
import { installBoardTextures } from './art/textures';
import { BoardEffects, CELL, center } from './effects';

type Visual = {
  container: Phaser.GameObjects.Container;
  image: Phaser.GameObjects.Image;
  icon: Phaser.GameObjects.Image;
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
};
export interface BoardPreferences {
  reducedMotion?: boolean;
  reducedFlashing?: boolean;
}
interface SceneOptions extends BoardPreferences {
  mask?: readonly (readonly boolean[])[];
  exits?: readonly Position[];
  quality?: 'low' | 'high';
  worldId?: string;
  onReady: () => void;
}

const MOTION = { swap: 103, reverse: 88, clear: 113, refill: 126 };
const BOARD_ART = 'mm-gem-atlas';
const BACKDROP_ART = 'mm-grid-backdrop';
const SIZE = CELL * 0.95;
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
};

function boardPalette(worldId?: string) {
  if (worldId?.startsWith('frozen')) return BOARD_PALETTES.frozen;
  if (worldId?.startsWith('ocean')) return BOARD_PALETTES.ocean;
  return BOARD_PALETTES.forest;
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
  private selection: Position | null = null;
  private hint: readonly Position[] = [];
  private hintMatches: readonly Position[] = [];
  private direction: Direction | null = null;
  private deliveryFrom: Position | null = null;
  private deliveryExits: readonly Position[] = [];
  private anticipated?: SwapAnimation;
  private playbackRevision = 0;
  private cascade = 1;
  private overlay!: Phaser.GameObjects.Graphics;
  private effects!: BoardEffects;
  private scoreText!: Phaser.GameObjects.Text;
  private hintGhost!: Phaser.GameObjects.Image;
  private ready = false;
  private reducedMotion: boolean;
  private reducedFlashing: boolean;

  constructor(snapshot: BoardSnapshot, options: SceneOptions) {
    super('mirthmora-puzzle');
    this.snapshot = snapshot;
    this.options = options;
    this.reducedMotion = options.reducedMotion ?? false;
    this.reducedFlashing = options.reducedFlashing ?? false;
  }

  preload(): void {
    const directory = `${import.meta.env.BASE_URL}gems/`;
    this.load.atlas(BOARD_ART, `${directory}forest-gems.webp`, `${directory}forest-gems.json`);
  }

  create(): void {
    installBoardTextures(this.textures);
    this.drawBackdrop();
    this.overlay = this.add.graphics().setDepth(25);
    this.effects = new BoardEffects(this);
    this.hintGhost = this.add.image(0, 0, BOARD_ART, 'ruby').setDepth(26).setVisible(false);
    this.scoreText = this.add.text(0, 0, '', {
      fontFamily: 'Georgia, serif',
      fontSize: '20px',
      fontStyle: 'bold',
      color: '#fff1ad',
      stroke: '#251238',
      strokeThickness: 4,
    }).setDepth(35).setOrigin(0.5).setVisible(false);
    this.ready = true;
    this.renderStable(this.snapshot);
    this.paintOverlay();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.cancel());
    this.options.onReady();
  }

  update(time: number, delta: number): void {
    this.effects?.update(Math.min(delta, 50), this.reducedFlashing);
    if (this.reducedMotion || this.reducedFlashing || this.options.quality === 'low') return;
    const wave = Math.sin(time / 290) * 0.5 + 0.5;
    for (const [{ icon }, special] of this.specials) {
      if (special === 'rainbow') icon.setAngle(wave * 13 - 6.5);
      else if (special === 'butterfly') icon.setDisplaySize(40 - wave * 6, 40);
      else if (special === 'bomb') icon.setDisplaySize(39 + wave * 3, 39 + wave * 3);
      else icon.setAngle(wave * 6 - 3);
    }
  }

  cancel(): void {
    this.ready = false;
    this.stopPlayback();
  }

  private stopPlayback(): void {
    this.playbackRevision++;
    this.anticipated = undefined;
    for (const done of this.pendingAnimations) done();
    this.effects?.reset();
    if (this.scoreText) {
      this.tweens.killTweensOf(this.scoreText);
      this.scoreText.setVisible(false);
    }
  }

  render(snapshot: BoardSnapshot): void {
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
  }

  setSelection(selection: Position | null): void {
    this.selection = selection;
    this.paintOverlay();
  }

  setHint(hint: readonly Position[]): void {
    if (!hint.length && !this.hint.length && !this.hintMatches.length) return;
    this.hint = hint;
    this.hintMatches = [];
    if (this.hintGhost) {
      this.tweens.killTweensOf(this.hintGhost);
      this.hintGhost.setVisible(false);
    }
    this.paintOverlay();
  }

  previewHint(from: Position, to: Position, matches: readonly Position[]): void {
    this.setHint([from, to]);
    this.hintMatches = matches;
    this.paintOverlay();
    if (!this.ready || this.reducedMotion || this.reducedFlashing) return;
    const tile = this.snapshot.board[from.row]?.[from.col];
    if (tile?.kind !== 'gem') return;
    const target = center(to);
    this.hintGhost.setTexture(BOARD_ART, tile.color).setDisplaySize(CELL * 0.8, CELL * 0.8)
      .setPosition(center(from).x, center(from).y).setAlpha(0.86).setVisible(true);
    this.tweens.add({
      targets: this.hintGhost, ...target, alpha: 0.38, duration: 530, ease: 'Cubic.InOut',
      onComplete: () => { if (this.ready) this.hintGhost.setVisible(false); },
    });
  }

  setDeliveryPreview(from: Position | null, exits: readonly Position[] = []): void {
    this.deliveryFrom = from;
    this.deliveryExits = exits;
    this.paintOverlay();
  }

  setDirection(direction: Direction | null): void {
    this.direction = direction;
    this.paintOverlay();
  }

  setPreferences(preferences: BoardPreferences): void {
    this.reducedMotion = preferences.reducedMotion ?? this.reducedMotion;
    this.reducedFlashing = preferences.reducedFlashing ?? this.reducedFlashing;
    if (this.reducedMotion || this.reducedFlashing) {
      if (this.hintGhost) {
        this.tweens.killTweensOf(this.hintGhost);
        this.hintGhost.setVisible(false);
      }
      for (const [{ icon }, special] of this.specials) icon.setAngle(0).setDisplaySize(special === 'rainbow' ? SIZE : 40, special === 'rainbow' ? SIZE : 40);
    }
    this.paintOverlay();
  }

  async beginSwap(from: Position, to: Position): Promise<void> {
    if (this.anticipated) return;
    this.setHint([]);
    this.anticipated = this.startSwap(from, to);
    await this.anticipated?.finished;
  }

  async play({ events, snapshot }: ActionResult, onEvent?: (event: BoardEvent) => void): Promise<void> {
    if (!this.ready) {
      this.snapshot = snapshot;
      return;
    }
    const revision = ++this.playbackRevision;
    this.cascade = 1;
    if (this.anticipated && !events.some((event) => event.type === 'swap')) {
      const animation = this.anticipated;
      this.anticipated = undefined;
      await this.finishSwap(animation, false);
    }
    let creations: Promise<void>[] = [];
    for (let index = 0; index < events.length && revision === this.playbackRevision; index++) {
      const event = events[index];
      const settling = event.type === 'fall' || event.type === 'deliver' || event.type === 'refill'
        || (event.type === 'phase' && (event.phase === 'APPLYING_GRAVITY' || event.phase === 'REFILLING'));
      if (creations.length && event.type !== 'create' && !settling) {
        await Promise.all(creations);
        creations = [];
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
        creations.push(this.showCreation(event));
        continue;
      }
      const phase = events[index + 1];
      const refill = events[index + 2];
      if (event.type === 'fall' && phase?.type === 'phase' && phase.phase === 'REFILLING' && refill?.type === 'refill') {
        index += 2;
        const falling = this.playFall(event);
        onEvent?.(phase);
        onEvent?.(refill);
        await Promise.all([falling, this.playRefill(refill)]);
        continue;
      }
      await this.animate(event);
    }
    await Promise.all(creations);
    if (revision === this.playbackRevision) this.renderStable(snapshot);
  }

  private playable({ row, col }: Position): boolean {
    return row >= 0 && row < this.snapshot.board.length
      && col >= 0 && col < this.snapshot.board[0].length
      && (this.options.mask?.[row]?.[col] ?? true);
  }

  private drawBackdrop(): void {
    const graphics = this.make.graphics(undefined, false);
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
    graphics.generateTexture(BACKDROP_ART);
    graphics.destroy();
    this.add.image(0, 0, BACKDROP_ART).setOrigin(0).setDepth(0);
  }

  private takeVisual(): Visual {
    const available = this.visualPool.pop();
    if (available) return available;
    const image = this.add.image(0, -2, BOARD_ART, 'ruby').setDisplaySize(SIZE, SIZE);
    const icon = this.add.image(20, -20, 'mm-special-bomb').setDisplaySize(32, 32);
    const container = this.add.container(0, 0, [image, icon]).setDepth(10);
    return { container, image, icon };
  }

  private addTile(tile: Tile, at: Position): Visual {
    const visual = this.visuals.get(tile.id) ?? this.takeVisual();
    this.visuals.set(tile.id, visual);
    this.slots.set(positionKey(at), tile.id);
    const { x, y } = center(at);
    visual.container.setVisible(true).setAlpha(1).setScale(1).setPosition(x, y).setDepth(10);
    visual.icon.setAngle(0);
    this.specials.delete(visual);
    if (tile.kind === 'object') {
      visual.image.setTexture('mm-delivery').setDisplaySize(SIZE, SIZE).setVisible(true);
      visual.icon.setVisible(false);
    } else {
      visual.image.setTexture(BOARD_ART, tile.color).setDisplaySize(SIZE, SIZE).setVisible(tile.special !== 'rainbow');
      if (tile.special) {
        const rainbow = tile.special === 'rainbow';
        this.specials.set(visual, tile.special);
        visual.icon
          .setTexture(`mm-special-${tile.special}`)
          .setPosition(rainbow ? 0 : 15, rainbow ? -2 : -14)
          .setDisplaySize(rainbow ? SIZE : 40, rainbow ? SIZE : 40)
          .setVisible(true);
      } else {
        visual.icon.setVisible(false);
      }
    }
    return visual;
  }

  private removeTile(id: number): void {
    const visual = this.visuals.get(id);
    if (!visual) return;
    this.visuals.delete(id);
    this.specials.delete(visual);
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

  private duration(milliseconds: number, compress = false): number {
    return this.reducedMotion ? 16 : compress && this.cascade >= 3 ? Math.round(milliseconds * 0.64) : milliseconds;
  }

  private settle(create: (done: () => void) => () => void): Promise<boolean> {
    if (!this.ready) return Promise.resolve(false);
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

  private wait(ms: number): Promise<boolean> {
    return this.settle((done) => {
      const timer = this.time.delayedCall(ms, done);
      return () => { timer.remove(false); };
    });
  }

  private async cast(events: readonly Extract<BoardEvent, { type: 'effect' }>[]): Promise<void> {
    const hasCombo = events.some((event) => event.combo);
    const spellDuration = (event: typeof events[number]) => {
      const code = event.combo ?? event.special ?? '';
      if (code.includes('butterfly')) return 200;
      if (code.includes('bomb')) return 178;
      if (code.includes('rainbow')) return 158;
      return 108;
    };
    const duration = this.duration(Math.max(...events.map(spellDuration)), true);
    for (const event of events) {
      if (!this.reducedMotion) this.effects.cast(event, duration);
      this.effects.burst(event.at, undefined, this.reducedMotion ? 2 : 10);
    }
    if (hasCombo && !this.reducedMotion && !this.reducedFlashing && this.options.quality !== 'low') {
      this.cameras.main.shake(120, 0.0026);
    }
    await this.wait(duration);
  }

  private async animate(event: BoardEvent): Promise<void> {
    switch (event.type) {
      case 'swap': await this.playSwap(event); break;
      case 'clear': await this.playClear(event); break;
      case 'fall': await this.playFall(event); break;
      case 'refill': await this.playRefill(event); break;
      case 'obstacle':
        this.drawObstacle(event.at, event.obstacle);
        this.effects.burst(event.at, undefined, this.reducedMotion ? 1 : 4);
        break;
      case 'deliver':
        this.effects.burst(event.at, undefined, this.reducedMotion ? 2 : 12);
        this.removeTile(event.tile.id);
        if (this.slots.get(positionKey(event.at)) === event.tile.id) this.slots.delete(positionKey(event.at));
        break;
      case 'shuffle': {
        const outgoing = [...this.visuals.values()].map((visual) => visual.container);
        if (outgoing.length && !await this.tween({ targets: outgoing, alpha: 0.28, duration: this.duration(75) })) break;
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

  private async showCreation(event: Extract<BoardEvent, { type: 'create' }>): Promise<void> {
    const existing = this.slots.get(positionKey(event.at));
    if (existing !== undefined && existing !== event.tile.id) this.removeTile(existing);
    const visual = this.addTile(event.tile, event.at);
    this.effects.burst(event.at, event.tile.color, this.reducedMotion ? 2 : 9);
    if (!this.reducedMotion) {
      visual.container.setScale(0.71);
      await this.tween({ targets: visual.container, scale: 1, duration: this.duration(85, true), ease: 'Back.Out' });
    }
  }

  private startSwap(from: Position, to: Position): SwapAnimation | undefined {
    if (!this.ready || !adjacent(from, to)) return;
    const eligible = [from, to].every((at) => this.snapshot.board[at.row]?.[at.col]?.kind === 'gem'
      && !this.snapshot.obstacles.some((blocker) => samePosition(at, blocker) && OBSTACLE_RULES[blocker.kind].locksSwap));
    if (!eligible) return;
    const a = this.slots.get(positionKey(from));
    const b = this.slots.get(positionKey(to));
    if (a === undefined || b === undefined) return;
    const first = this.visuals.get(a)?.container;
    const second = this.visuals.get(b)?.container;
    if (!first || !second) return;
    first.setDepth(12);
    const finished = Promise.all([
      this.moveSwapTile(first, to, MOTION.swap), this.moveSwapTile(second, from, MOTION.swap),
    ]).then((results) => results.every(Boolean));
    return { from, to, a, b, first, second, finished };
  }

  private moveSwapTile(container: Phaser.GameObjects.Container, to: Position, duration: number): Promise<boolean> {
    return this.tween({ targets: container, ...center(to), duration: this.duration(duration), ease: 'Sine.InOut' });
  }

  private async finishSwap({ a, b, from, to, first, second, finished }: SwapAnimation, valid: boolean): Promise<void> {
    if (!await finished || !this.ready) return;
    if (valid) {
      this.slots.set(positionKey(from), b);
      this.slots.set(positionKey(to), a);
    } else {
      const reversed = await Promise.all([
        this.moveSwapTile(first, from, MOTION.reverse), this.moveSwapTile(second, to, MOTION.reverse),
      ]);
      if (!reversed.every(Boolean)) return;
    }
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

  private async playClear(event: Extract<BoardEvent, { type: 'clear' }>): Promise<void> {
    this.cascade = event.cascade;
    const containers = [];
    for (const { at, tile } of event.tiles) {
      const visual = this.visuals.get(tile.id);
      if (!visual) continue;
      containers.push(visual.container);
      const sparks = this.reducedMotion ? 1 : this.options.quality === 'low' ? 3 : (event.cascade > 2 ? 4 : 7);
      this.effects.burst(at, tile.kind === 'gem' ? tile.color : undefined, sparks);
      if (this.slots.get(positionKey(at)) === tile.id) this.slots.delete(positionKey(at));
    }
    if (!containers.length) return;
    if (!this.reducedMotion && event.score > 0 && !this.scoreText.visible) {
      const { x, y } = center(event.tiles[Math.floor(event.tiles.length / 2)].at);
      const feedback = ['MAGICAL!', 'SPECTACULAR!', 'UNSTOPPABLE!', 'REALM MASTER!', 'MIRTHMORA!'];
      this.scoreText.setText(event.cascade > 1 ? feedback[Math.min(event.cascade - 2, feedback.length - 1)] : `+${event.score}`)
        .setPosition(x, y - 12).setAlpha(1).setVisible(true);
      this.tweens.add({
        targets: this.scoreText, y: y - 39, alpha: 0, duration: 465, ease: 'Sine.Out',
        onComplete: () => this.scoreText.setVisible(false),
      });
    }
    const completed = await this.tween({
      targets: containers,
      alpha: 0,
      scaleX: this.reducedMotion ? 1 : 1.25,
      scaleY: this.reducedMotion ? 1 : 0.72,
      duration: this.duration(MOTION.clear, true),
      ease: 'Quad.Out',
    });
    if (completed) for (const { tile } of event.tiles) this.removeTile(tile.id);
  }

  private async playFall({ tiles }: Extract<BoardEvent, { type: 'fall' }>): Promise<void> {
    for (const { from, tile } of tiles) {
      if (this.slots.get(positionKey(from)) === tile.id) this.slots.delete(positionKey(from));
    }
    await Promise.all(tiles.map(async ({ from, to, tile }) => {
      const visual = this.visuals.get(tile.id) ?? this.addTile(tile, from);
      this.slots.set(positionKey(to), tile.id);
      const distance = Math.abs(from.row - to.row) + Math.abs(from.col - to.col);
      await this.tween({
        targets: visual.container, ...center(to), duration: this.duration(Math.min(207, 76 + 24 * distance), true),
        ease: 'Cubic.Out',
      });
    }));
  }

  private async playRefill({ tiles, direction }: Extract<BoardEvent, { type: 'refill' }>): Promise<void> {
    const { row, col } = VECTORS[direction];
    const ordered = tiles.map(({ at, tile }) => {
      const visual = this.addTile(tile, at);
      const { x, y } = center(at);
      if (!this.reducedMotion) {
        visual.container.setPosition(x - col * CELL * 0.95, y - row * CELL * 0.95).setAlpha(0).setDepth(9);
      }
      return { visual, x, y };
    });
    if (!ordered.length || this.reducedMotion) return;
    await Promise.all(ordered.map(async ({ visual, x, y }) => {
      const completed = await this.tween({
        targets: visual.container, x, y, alpha: 1, duration: this.duration(MOTION.refill, true), ease: 'Cubic.Out',
      });
      if (completed) visual.container.setDepth(10);
    }));
  }
}
