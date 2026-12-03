import Phaser from 'phaser';
import { adjacent, OBSTACLE_RULES, positionKey } from '../core/rules';
import type { ActionResult, Board, BoardEvent, BoardSnapshot, Direction, Obstacle, Position, Tile } from '../core/types';
import { installBoardTextures } from './art/textures';
import { BoardEffects, CELL, center } from './effects';

type Visual = {
  container: Phaser.GameObjects.Container;
  shadow: Phaser.GameObjects.Image;
  image: Phaser.GameObjects.Image;
  icon: Phaser.GameObjects.Image;
};
type BlockerVisual = {
  image: Phaser.GameObjects.Image;
  marks: Phaser.GameObjects.Graphics;
};
export interface BoardPreferences {
  reducedMotion?: boolean;
  reducedFlashing?: boolean;
}
interface SceneOptions extends BoardPreferences {
  mask?: readonly (readonly boolean[])[];
  exits?: readonly Position[];
  quality?: 'low' | 'high';
  onReady: () => void;
}

const MOTION = { swap: 145, reverse: 120, clear: 175, cast: 295, refill: 180 };
const BOARD_ART = 'mm-gem-atlas';
const SIZE = CELL * 0.95;
const VECTORS: Record<Direction, Position> = {
  down: { row: 1, col: 0 },
  up: { row: -1, col: 0 },
  left: { row: 0, col: -1 },
  right: { row: 0, col: 1 },
};

export class BoardScene extends Phaser.Scene {
  private snapshot: BoardSnapshot;
  private readonly options: SceneOptions;
  private readonly visuals = new Map<number, Visual>();
  private readonly slots = new Map<string, number>();
  private readonly visualPool: Visual[] = [];
  private readonly blockers = new Map<string, BlockerVisual>();
  private readonly pendingAnimations = new Set<() => void>();
  private selection: Position | null = null;
  private hint: readonly Position[] = [];
  private direction: Direction | null = null;
  private backdrop!: Phaser.GameObjects.Graphics;
  private overlay!: Phaser.GameObjects.Graphics;
  private effects!: BoardEffects;
  private scoreText!: Phaser.GameObjects.Text;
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
    this.backdrop = this.add.graphics().setDepth(0);
    this.overlay = this.add.graphics().setDepth(25);
    this.effects = new BoardEffects(this);
    this.scoreText = this.add.text(0, 0, '', {
      fontFamily: 'Georgia, serif',
      fontSize: '20px',
      fontStyle: 'bold',
      color: '#fff1ad',
      stroke: '#251238',
      strokeThickness: 4,
    }).setDepth(35).setOrigin(0.5).setVisible(false);
    this.ready = true;
    this.drawBackdrop();
    this.render(this.snapshot);
    this.paintOverlay();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.cancel());
    this.options.onReady();
  }

  update(_time: number, delta: number): void {
    this.effects?.update(Math.min(delta, 50), this.reducedFlashing);
  }

  cancel(): void {
    this.ready = false;
    for (const done of this.pendingAnimations) done();
  }

  render(snapshot: BoardSnapshot): void {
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
  }

  setSelection(selection: Position | null): void {
    this.selection = selection;
    this.paintOverlay();
  }

  setHint(hint: readonly Position[]): void {
    this.hint = hint;
    this.paintOverlay();
  }

  setDirection(direction: Direction | null): void {
    this.direction = direction;
    this.paintOverlay();
  }

  setPreferences(preferences: BoardPreferences): void {
    this.reducedMotion = preferences.reducedMotion ?? this.reducedMotion;
    this.reducedFlashing = preferences.reducedFlashing ?? this.reducedFlashing;
    this.paintOverlay();
  }

  async play({ events, snapshot }: ActionResult): Promise<void> {
    if (!this.ready) {
      this.snapshot = snapshot;
      return;
    }
    for (let index = 0; index < events.length && this.ready; index++) {
      const event = events[index];
      if (event.type === 'effect') {
        const batch = [event];
        while (events[index + 1]?.type === 'effect') {
          batch.push(events[++index] as typeof event);
        }
        await this.cast(batch);
        continue;
      }
      await this.animate(event);
    }
    this.render(snapshot);
  }

  private playable({ row, col }: Position): boolean {
    return row >= 0 && row < this.snapshot.board.length
      && col >= 0 && col < this.snapshot.board[0].length
      && (this.options.mask?.[row]?.[col] ?? true);
  }

  private drawBackdrop(): void {
    const graphics = this.backdrop.clear();
    for (const [row, line] of this.snapshot.board.entries()) {
      for (const [col] of line.entries()) {
        if (!this.playable({ row, col })) continue;
        const x = col * CELL + 2.5;
        const y = row * CELL + 2.5;
        const size = CELL - 5;
        graphics.fillStyle((row + col) % 2 ? 0x241a3a : 0x291e42, 0.98);
        graphics.fillRoundedRect(x, y, size, size, 9);
        graphics.lineStyle(1.2, 0x8560a9, 0.25);
        graphics.strokeRoundedRect(x + 0.5, y + 0.5, size - 1, size - 1, 9);
        graphics.lineStyle(1, 0xb291c8, 0.14);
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
  }

  private takeVisual(): Visual {
    const available = this.visualPool.pop();
    if (available) return available;
    const shadow = this.add.image(0, 21, 'mm-shadow').setDisplaySize(CELL * 1.05, CELL * 0.55);
    const image = this.add.image(0, -2, BOARD_ART, 'ruby').setDisplaySize(SIZE, SIZE);
    const icon = this.add.image(20, -20, 'mm-special-bomb').setDisplaySize(32, 32);
    const container = this.add.container(0, 0, [shadow, image, icon]).setDepth(10);
    return { container, shadow, image, icon };
  }

  private addTile(tile: Tile, at: Position): Visual {
    const visual = this.visuals.get(tile.id) ?? this.takeVisual();
    this.visuals.set(tile.id, visual);
    this.slots.set(positionKey(at), tile.id);
    const { x, y } = center(at);
    visual.container.setVisible(true).setAlpha(1).setScale(1).setPosition(x, y);
    if (tile.kind === 'object') {
      visual.image.setTexture('mm-delivery').setDisplaySize(SIZE, SIZE).setVisible(true);
      visual.icon.setVisible(false);
    } else {
      visual.image.setTexture(BOARD_ART, tile.color).setDisplaySize(SIZE, SIZE).setVisible(tile.special !== 'rainbow');
      if (tile.special) {
        const rainbow = tile.special === 'rainbow';
        visual.icon
          .setTexture(`mm-special-${tile.special}`)
          .setPosition(rainbow ? 0 : 17, rainbow ? -2 : -17)
          .setDisplaySize(rainbow ? SIZE : 32, rainbow ? SIZE : 32)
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
        if (!this.playable(at)) continue;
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

  private duration(milliseconds: number): number {
    return this.reducedMotion ? 22 : milliseconds;
  }

  private settle(create: (done: () => void) => void): Promise<void> {
    if (!this.ready) return Promise.resolve();
    return new Promise((resolve) => {
      const done = (): void => {
        this.pendingAnimations.delete(done);
        resolve();
      };
      this.pendingAnimations.add(done);
      create(done);
    });
  }

  private tween(config: Phaser.Types.Tweens.TweenBuilderConfig): Promise<void> {
    return this.settle((done) => this.tweens.add({ ...config, onComplete: done }));
  }

  private wait(ms: number): Promise<void> {
    return this.settle((done) => this.time.delayedCall(ms, done));
  }

  private async cast(events: readonly Extract<BoardEvent, { type: 'effect' }>[]): Promise<void> {
    const hasCombo = events.some((event) => event.combo);
    const duration = this.duration(hasCombo ? 360 : MOTION.cast);
    for (const event of events) {
      if (!this.reducedMotion) this.effects.cast(event, duration + 60);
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
      case 'create': {
        const existing = this.slots.get(positionKey(event.at));
        if (existing !== undefined && existing !== event.tile.id) this.removeTile(existing);
        const visual = this.addTile(event.tile, event.at);
        this.effects.burst(event.at, event.tile.color, this.reducedMotion ? 2 : 9);
        if (!this.reducedMotion) {
          visual.container.setScale(0.71);
          await this.tween({ targets: visual.container, scale: 1, duration: 130, ease: 'Back.Out' });
        }
        break;
      }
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
        this.slots.delete(positionKey(event.at));
        break;
      case 'shuffle': {
        const outgoing = [...this.visuals.values()].map((visual) => visual.container);
        if (outgoing.length) await this.tween({ targets: outgoing, alpha: 0.28, duration: this.duration(100) });
        if (!this.ready) break;
        this.renderTiles(event.board);
        const incoming = [...this.visuals.values()].map((visual) => visual.container.setAlpha(0.38));
        if (incoming.length) await this.tween({ targets: incoming, alpha: 1, duration: this.duration(155) });
        break;
      }
      case 'shift':
        this.setDirection(event.direction);
        await this.wait(this.duration(86));
        break;
      case 'phase':
      case 'effect':
        break;
    }
  }

  private async playSwap({ from, to, valid }: Extract<BoardEvent, { type: 'swap' }>): Promise<void> {
    const a = this.slots.get(positionKey(from));
    const b = this.slots.get(positionKey(to));
    if (a === undefined || b === undefined) return;
    const first = this.visuals.get(a)?.container;
    const second = this.visuals.get(b)?.container;
    if (!first || !second) return;
    first.setDepth(12);
    const tween = (visual: Phaser.GameObjects.Container, at: Position, duration: number) =>
      this.tween({ targets: visual, ...center(at), duration: this.duration(duration), ease: 'Sine.InOut' });
    await Promise.all([tween(first, to, MOTION.swap), tween(second, from, MOTION.swap)]);
    if (!this.ready) return;
    if (valid) {
      this.slots.set(positionKey(from), b);
      this.slots.set(positionKey(to), a);
    } else {
      await Promise.all([tween(first, from, MOTION.reverse), tween(second, to, MOTION.reverse)]);
    }
    if (this.ready) first.setDepth(10);
  }

  private async playClear(event: Extract<BoardEvent, { type: 'clear' }>): Promise<void> {
    const containers = [];
    for (const { at, tile } of event.tiles) {
      const visual = this.visuals.get(tile.id);
      if (!visual) continue;
      containers.push(visual.container);
      const sparks = this.reducedMotion ? 1 : this.options.quality === 'low' ? 3 : (event.cascade > 1 ? 5 : 7);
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
    await this.tween({
      targets: containers,
      alpha: 0,
      scaleX: this.reducedMotion ? 1 : 1.25,
      scaleY: this.reducedMotion ? 1 : 0.72,
      duration: this.duration(MOTION.clear),
      ease: 'Quad.Out',
    });
    if (this.ready) for (const { tile } of event.tiles) this.removeTile(tile.id);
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
        targets: visual.container, ...center(to), duration: this.duration(Math.min(270, 96 + 32 * distance)),
        ease: 'Quad.Out',
      });
    }));
  }

  private async playRefill({ tiles, direction }: Extract<BoardEvent, { type: 'refill' }>): Promise<void> {
    const { row, col } = VECTORS[direction];
    const ordered = tiles.map(({ at, tile }) => {
      const visual = this.addTile(tile, at);
      const { x, y } = center(at);
      if (!this.reducedMotion) {
        visual.container.setPosition(x - col * CELL * 1.05, y - row * CELL * 1.05).setAlpha(0);
      }
      return { visual, x, y };
    });
    if (!ordered.length || this.reducedMotion) return;
    await Promise.all(ordered.map(({ visual, x, y }) => this.tween({
      targets: visual.container, x, y, alpha: 1, duration: MOTION.refill, ease: 'Cubic.Out',
    })));
  }
}
