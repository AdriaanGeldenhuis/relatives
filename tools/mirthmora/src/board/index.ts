import Phaser from 'phaser';
import { adjacent, positionKey, samePosition } from '../core/rules';
import type { ActionResult, BoardEvent, BoardSnapshot, Direction, GemColor, ObstacleKind, Position, Special } from '../core/types';
import { CELL } from './effects';
import { fpsOverlayRequested, mountFpsOverlay } from './fps';
import { BoardScene } from './Scene';
import type { BoardPreferences } from './Scene';
import './style.css';

export interface BoardOptions extends BoardPreferences {
  snapshot: BoardSnapshot;
  mask?: readonly (readonly boolean[])[];
  exits?: readonly Position[];
  interactive?: boolean;
  quality?: 'low' | 'high';
  worldId?: string;
  onSwap?: (from: Position, to: Position) => void | Promise<void>;
  onCell?: (position: Position) => void | Promise<void>;
  onReady?: () => void;
  onError?: (error: unknown) => void;
}

export interface BoardView {
  beginSwap(from: Position, to: Position): Promise<void>;
  play(result: ActionResult, onEvent?: (event: BoardEvent) => void): Promise<void>;
  render(snapshot: BoardSnapshot): void;
  setLocked(locked: boolean): void;
  setPreferences(preferences: BoardPreferences): void;
  setTargeting(targeting: boolean): void;
  setDirectionPreview(direction: Direction | null): void;
  setDeliveryPreview(from: Position | null, exits?: readonly Position[]): void;
  previewHint(from: Position, to: Position, matches?: readonly Position[]): void;
  sendGoalTrail(at: Position, target: HTMLElement, color?: GemColor): void;
  setHint(positions: readonly Position[]): void;
  clearHint(): void;
  /**
   * How long (ms) a creation label ("ARROW!" …) or a praise word ("Great!" …) still shows over the
   * board; 0 when none does.
   */
  labelTime(): number;
  /**
   * Phase 3: the gems drop in as a level starts, lane by lane from the side `gravity` comes from
   * (the level's normal gravity; default 'down'), in about 600 to 700 ms. Resolves when they have
   * landed (at once with reduced motion); the board stays locked (aria-busy) meanwhile. Call it
   * right after `mountBoard` (or in `onReady`), so the gems never show at rest first. `onStart` runs
   * as the first gem starts to fall (never with reduced motion), for sound that lands with the picture.
   */
  dropIn(gravity?: Direction, onStart?: () => void): Promise<void>;
  /**
   * Phase 3: ends the running playback (the finale, or a drop-in) at once: effects, words, labels
   * and tweens stop, the board shows the playback's final snapshot, and the pending `play` (or
   * `dropIn`) resolves. Events not yet shown are not passed to `onEvent`; refresh from the result.
   */
  skipPlayback(): void;
  destroy(): void;
}

const GEM_NAMES: Record<GemColor, string> = {
  ruby: 'Ruby Heart',
  sapphire: 'Sapphire Crystal',
  gold: 'Golden Star',
  emerald: 'Emerald Leaf',
  amethyst: 'Amethyst Diamond',
  amber: 'Amber Stone',
};
const SPECIAL_NAMES: Record<Special, string> = {
  'lightning-row': 'Arrow, clears its row',
  'lightning-column': 'Arrow, clears its column',
  butterfly: 'Butterfly',
  bomb: 'Bomb',
  rainbow: 'Rainbow Orb',
};
const OBSTACLE_NAMES: Record<ObstacleKind, string> = {
  ice: 'ice',
  crate: 'wooden crate',
  stone: 'stone barrier',
  vines: 'magical vines',
  chain: 'locked chain',
  treasure: 'treasure box',
  barrier: 'layered magical barrier',
};
const ARROW_STEPS: Readonly<Record<string, Position>> = {
  ArrowDown: { row: 1, col: 0 },
  ArrowUp: { row: -1, col: 0 },
  ArrowLeft: { row: 0, col: -1 },
  ArrowRight: { row: 0, col: 1 },
};
const TRAIL_COLORS: Record<GemColor, string> = {
  ruby: '#ff578e', sapphire: '#72e4ff', gold: '#ffe286', emerald: '#66ffc2', amethyst: '#dc94ff', amber: '#ffa163',
};
const MAX_GOAL_TRAILS = 6;
/** Device-pixel ratio caps for the board canvas, by quality setting. */
const PIXEL_RATIO_CAP = { high: 2.5, low: 1.5 };
/**
 * Low quality runs at 30 fps. Phaser's limiter drops its accumulated time on every step, so a limit
 * of exactly 30 often needs three 60 Hz frames (about 20 fps); 32 steps on every second frame.
 */
const LOW_FPS_LIMIT = 32;
/** How far a held gem follows the finger before release: towards a neighbour, or against the board edge. */
const DRAG_LIMIT = 0.3;
const EDGE_DRAG_LIMIT = 0.1;
const RESIZE_DEBOUNCE_MS = 90;
interface AccessibleCell {
  button: HTMLButtonElement;
  gridcell: HTMLDivElement;
  at: Position;
}
interface Gesture {
  pointer: number;
  from: AccessibleCell;
  x: number;
  y: number;
  swiped: boolean;
}

export function mountBoard(host: HTMLElement, options: BoardOptions): BoardView {
  const rows = options.snapshot.board.length;
  const cols = options.snapshot.board[0].length;
  const width = cols * CELL;
  const height = rows * CELL;
  const initialAspect = host.style.aspectRatio;
  const interactive = options.interactive ?? true;
  const canvasRoot = document.createElement('div');
  const controller = new AbortController();
  const { signal } = controller;
  const boardCells = new Map<string, AccessibleCell>();
  const grid = interactive ? document.createElement('div') : null;
  const trails = new Map<HTMLElement, Animation | null>();

  let ready = false;
  let locked = false;
  let targeting = false;
  let playing = false;
  /** The result being played, so a skip can show its final board. */
  let playingResult: ActionResult | undefined;
  /** Drop-ins under way (normally 0 or 1). */
  let dropping = 0;
  let playbackRevision = 0;
  let destroyed = false;
  let active: AccessibleCell | null = null;
  let selected: AccessibleCell | null = null;
  let suppressClick = false;
  let gesture: Gesture | null = null;
  let snapshot = options.snapshot;
  let direction: Direction | null = null;
  let requestPending = false;
  let reducedMotion = options.reducedMotion ?? false;
  let reducedFlashing = options.reducedFlashing ?? false;
  let labeledSnapshot: BoardSnapshot | undefined;
  let enabledControls: boolean | undefined;
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  const fps = fpsOverlayRequested() ? mountFpsOverlay() : null;
  const pixelRatioCap = PIXEL_RATIO_CAP[options.quality ?? 'high'];

  canvasRoot.className = 'mm-board-canvas';
  canvasRoot.setAttribute('aria-hidden', 'true');
  host.classList.add('mm-board');
  host.style.aspectRatio = `${cols} / ${rows}`;
  host.append(canvasRoot);

  if (grid) {
    grid.className = 'mm-board-grid';
    grid.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;
    grid.setAttribute('role', 'grid');
    grid.setAttribute('aria-label', 'MIRTHMORA puzzle board');
    grid.setAttribute('aria-rowcount', String(rows));
    grid.setAttribute('aria-colcount', String(cols));
    for (let row = 0; row < rows; row++) {
      const line = document.createElement('div');
      line.className = 'mm-board-row';
      line.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
      line.setAttribute('role', 'row');
      line.setAttribute('aria-rowindex', String(row + 1));
      for (let col = 0; col < cols; col++) {
        const gridcell = document.createElement('div');
        if (options.mask?.[row]?.[col] === false) {
          gridcell.setAttribute('aria-hidden', 'true');
          line.append(gridcell);
          continue;
        }
        gridcell.setAttribute('role', 'gridcell');
        gridcell.setAttribute('aria-colindex', String(col + 1));
        const at = { row, col };
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'mm-board-cell';
        button.dataset.row = String(row);
        button.dataset.col = String(col);
        button.tabIndex = -1;
        const cell = { button, gridcell, at };
        boardCells.set(positionKey(at), cell);
        if (!active) active = cell;
        gridcell.append(button);
        line.append(gridcell);
      }
      grid.append(line);
    }
    if (active) active.button.tabIndex = 0;
    host.append(grid);
  }

  /**
   * Device pixels per board unit: the canvas backing store matches the host's CSS size times the
   * (capped) device pixel ratio, while the scene keeps drawing in CELL units through camera zoom.
   */
  function measureScale(): number | null {
    const cssWidth = host.clientWidth;
    if (cssWidth < 1 || host.clientHeight < 1) return null;
    const ratio = Math.min(window.devicePixelRatio || 1, pixelRatioCap);
    return Math.max(1, Math.round(cssWidth * ratio)) / width;
  }

  let renderScale = measureScale() ?? 1;
  let pendingScale: number | undefined;

  const scene = new BoardScene(snapshot, {
    mask: options.mask,
    exits: options.exits,
    quality: options.quality,
    worldId: options.worldId,
    reducedMotion: options.reducedMotion,
    reducedFlashing: options.reducedFlashing,
    renderScale,
    onWake: fps?.resumed,
    onReady() {
      if (destroyed) return;
      ready = true;
      host.dataset.boardReady = 'true';
      applyResize();
      refreshControls();
      options.onReady?.();
    },
  });

  function applyResize(): void {
    resizeTimer = undefined;
    if (destroyed || !ready) return;
    const next = measureScale();
    if (!next) return;
    const queued = pendingScale !== undefined;
    pendingScale = Math.abs(next - renderScale) < 0.002 ? undefined : next;
    if (pendingScale === undefined || queued) return;
    game.events.once(Phaser.Core.Events.PRE_STEP, resizeBackingStore);
    scene.wake();
  }

  /**
   * Resizing the backing store clears the canvas, so it runs at the start of a game step, which
   * always renders: the cleared canvas is never shown, even when the low-quality frame limiter
   * skips the animation frame the loop wakes on.
   */
  function resizeBackingStore(): void {
    const next = pendingScale;
    pendingScale = undefined;
    if (destroyed || next === undefined) return;
    renderScale = next;
    game.scale.resize(Math.round(width * next), Math.round(height * next));
    scene.setRenderScale(next);
  }

  function scheduleResize(): void {
    if (resizeTimer !== undefined) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(applyResize, RESIZE_DEBOUNCE_MS);
  }

  function canPlay(): boolean {
    return ready && !destroyed && !locked && !playing && !dropping && !requestPending && snapshot.phase === 'WAITING_FOR_INPUT';
  }

  function refreshControls(): void {
    if (!grid) return;
    const enabled = canPlay();
    const enabledChanged = enabled !== enabledControls;
    if (enabledChanged) {
      enabledControls = enabled;
      if (enabled) fps?.boardUnlocked();
      grid.setAttribute('aria-busy', String(!enabled));
      for (const { button } of boardCells.values()) button.setAttribute('aria-disabled', String(!enabled));
    }
    if (labeledSnapshot === snapshot) return;
    labeledSnapshot = snapshot;
    const blockers = new Map(snapshot.obstacles.map((obstacle) => [positionKey(obstacle), obstacle]));
    for (const [key, { at, button, gridcell }] of boardCells) {
      const tile = snapshot.board[at.row][at.col];
      // A Rainbow Orb hides its gem and has no colour in play, so it is named only as the Orb.
      const piece = tile?.kind === 'gem' ? (tile.special === 'rainbow' ? undefined : GEM_NAMES[tile.color])
        : tile?.kind === 'object' ? 'delivery creature' : 'empty';
      const special = tile?.kind === 'gem' && tile.special ? SPECIAL_NAMES[tile.special] : undefined;
      const blocker = blockers.get(key);
      const obstacle = blocker
        ? `${OBSTACLE_NAMES[blocker.kind]}, ${blocker.hp} layer${blocker.hp === 1 ? '' : 's'}${blocker.rescueId ? ', rescue creature' : ''}`
        : undefined;
      const exit = options.exits?.some((location) => samePosition(location, at)) ? 'delivery exit' : undefined;
      button.setAttribute('aria-label', [
        `Row ${at.row + 1}, column ${at.col + 1}`, piece, special, obstacle, exit,
      ].filter(Boolean).join(', '));
      gridcell.setAttribute('aria-selected', String(selected?.button === button));
      button.dataset.piece = tile?.kind === 'gem' ? tile.color : (tile?.kind ?? '');
      button.dataset.special = tile?.kind === 'gem' ? (tile.special ?? '') : '';
      button.dataset.selected = String(selected?.button === button);
    }
  }

  function lookup(target: EventTarget | null): AccessibleCell | undefined {
    if (!(target instanceof Element)) return undefined;
    const button = target.closest<HTMLButtonElement>('button[data-row][data-col]');
    if (!button || !grid?.contains(button)) return undefined;
    return boardCells.get(positionKey({ row: Number(button.dataset.row), col: Number(button.dataset.col) }));
  }

  function focus(at: AccessibleCell, move: boolean): void {
    if (active !== at) {
      if (active) active.button.tabIndex = -1;
      active = at;
      active.button.tabIndex = 0;
    }
    if (move) at.button.focus({ preventScroll: true });
  }

  function pick(next: AccessibleCell | null): void {
    if (selected) {
      selected.gridcell.setAttribute('aria-selected', 'false');
      selected.button.dataset.selected = 'false';
    }
    selected = next;
    if (selected) {
      selected.gridcell.setAttribute('aria-selected', 'true');
      selected.button.dataset.selected = 'true';
    }
    scene.setSelection(next?.at ?? null);
  }

  function report(error: unknown): void {
    if (options.onError) options.onError(error);
    else console.error('MIRTHMORA board action failed', error);
  }

  function invoke(callback: () => void | Promise<void>): void {
    requestPending = true;
    refreshControls();
    const finish = () => {
      requestPending = false;
      if (destroyed) return;
      scene.releaseDrag();
      refreshControls();
    };
    try {
      void Promise.resolve(callback()).catch(report).finally(finish);
    } catch (error) {
      finish();
      report(error);
    }
  }

  function swap(from: AccessibleCell, to: AccessibleCell): void {
    if (!options.onSwap || !canPlay()) {
      scene.releaseDrag();
      return;
    }
    fps?.moveStarted();
    pick(null);
    scene.setHint([]);
    focus(to, true);
    invoke(() => options.onSwap?.(from.at, to.at));
  }

  function clearGesture(pointer?: number): void {
    if (!gesture || (pointer !== undefined && gesture.pointer !== pointer)) return;
    delete gesture.from.button.dataset.pressed;
    // A swipe hands the held gem to the swap animation; anything else springs back.
    if (!gesture.swiped) scene.releaseDrag();
    gesture = null;
  }

  /** The held gem follows the finger along the dominant axis, a little, before the swipe commits. */
  function previewDrag(from: AccessibleCell, dx: number, dy: number, cellSize: number): void {
    if (reducedMotion || targeting || cellSize <= 0) return;
    const vertical = Math.abs(dy) > Math.abs(dx);
    const travel = (vertical ? dy : dx) / cellSize;
    const step = Math.sign(travel);
    const neighbour = step !== 0 && boardCells.has(positionKey({
      row: from.at.row + (vertical ? step : 0),
      col: from.at.col + (vertical ? 0 : step),
    }));
    const limit = neighbour ? DRAG_LIMIT : EDGE_DRAG_LIMIT;
    const offset = Math.max(-limit, Math.min(limit, travel));
    scene.setDrag(from.at, vertical ? 0 : offset, vertical ? offset : 0);
  }

  function activate(cell: AccessibleCell): void {
    if (!canPlay()) return;
    focus(cell, false);
    if (targeting) {
      if (options.onCell) invoke(() => options.onCell?.(cell.at));
      return;
    }
    if (selected === cell) {
      pick(null);
    } else if (selected && adjacent(selected.at, cell.at)) {
      swap(selected, cell);
    } else {
      pick(cell);
    }
  }

  function onGestureMove(event: PointerEvent): void {
    if (!gesture || event.pointerId !== gesture.pointer || gesture.swiped || targeting || !canPlay()) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    const cellSize = Math.min(gesture.from.button.clientWidth, gesture.from.button.clientHeight);
    const threshold = Math.max(9, cellSize * 0.24);
    const from = gesture.from;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < threshold) {
      previewDrag(from, dx, dy, cellSize);
      return;
    }
    const vertical = Math.abs(dy) > Math.abs(dx);
    const to = boardCells.get(positionKey({
      row: from.at.row + (vertical ? Math.sign(dy) : 0),
      col: from.at.col + (vertical ? 0 : Math.sign(dx)),
    }));
    if (!to) {
      previewDrag(from, dx, dy, cellSize);
      return;
    }
    gesture.swiped = true;
    delete from.button.dataset.pressed;
    suppressClick = true;
    swap(from, to);
  }

  if (grid) {
    grid.addEventListener('focusin', (event) => {
      const cell = lookup(event.target);
      if (cell) focus(cell, false);
    }, { signal });
    grid.addEventListener('click', (event) => {
      const cell = lookup(event.target);
      if (!cell) return;
      if (suppressClick && event.detail !== 0) {
        suppressClick = false;
        event.preventDefault();
        return;
      }
      activate(cell);
    }, { signal });
    grid.addEventListener('pointerdown', (event) => {
      suppressClick = false;
      const cell = lookup(event.target);
      if (!cell || !canPlay() || event.button !== 0 || gesture) return;
      gesture = { pointer: event.pointerId, from: cell, x: event.clientX, y: event.clientY, swiped: false };
      cell.button.dataset.pressed = 'true';
      if (event.isTrusted) cell.button.setPointerCapture?.(event.pointerId);
    }, { signal });
    grid.addEventListener('pointermove', onGestureMove, { signal });
    grid.addEventListener('pointerup', (event) => {
      onGestureMove(event);
      clearGesture(event.pointerId);
    }, { signal });
    grid.addEventListener('pointercancel', (event) => {
      clearGesture(event.pointerId);
    }, { signal });
    grid.addEventListener('lostpointercapture', (event) => {
      clearGesture(event.pointerId);
    }, { signal });
    grid.addEventListener('keydown', (event) => {
      const cell = lookup(event.target);
      if (!cell) return;
      if (event.key === 'Escape' && selected) {
        pick(null);
        event.preventDefault();
        return;
      }
      const delta = ARROW_STEPS[event.key];
      if (!delta) return;
      event.preventDefault();
      let { row, col } = cell.at;
      while (true) {
        row += delta.row;
        col += delta.col;
        if (row < 0 || row >= rows || col < 0 || col >= cols) break;
        const next = boardCells.get(positionKey({ row, col }));
        if (next) {
          focus(next, true);
          break;
        }
      }
    }, { signal });
  }

  const game = new Phaser.Game({
    type: options.quality === 'low' ? Phaser.CANVAS : Phaser.AUTO,
    parent: canvasRoot,
    width: Math.round(width * renderScale),
    height: Math.round(height * renderScale),
    transparent: true,
    banner: false,
    disableContextMenu: true,
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
    audio: { noAudio: true },
    fps: { target: 60, limit: options.quality === 'low' ? LOW_FPS_LIMIT : 0, forceSetTimeOut: false },
    render: { antialias: true, roundPixels: false, powerPreference: 'default', mipmapFilter: 'LINEAR_MIPMAP_LINEAR' },
    scene,
  });
  if (fps) game.events.on(Phaser.Core.Events.POST_RENDER, fps.frame);

  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(scheduleResize) : null;
  resizeObserver?.observe(host);
  window.addEventListener('resize', scheduleResize, { signal });
  // A window moved to a screen with another pixel ratio keeps its CSS size, so neither of the above fires.
  const watchPixelRatio = (): void => {
    if (signal.aborted || typeof matchMedia !== 'function') return;
    matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`).addEventListener('change', () => {
      scheduleResize();
      watchPixelRatio();
    }, { once: true, signal });
  };
  watchPixelRatio();

  refreshControls();
  return {
    beginSwap(from, to) {
      return destroyed ? Promise.resolve() : scene.beginSwap(from, to);
    },
    async play(result, onEvent) {
      if (destroyed) return;
      const revision = ++playbackRevision;
      playing = true;
      playingResult = result;
      pick(null);
      refreshControls();
      try {
        await scene.play(result, onEvent);
      } finally {
        if (!destroyed && revision === playbackRevision) {
          snapshot = result.snapshot;
          playing = false;
          playingResult = undefined;
          scene.setDirection(direction ?? snapshot.queuedShift);
          refreshControls();
        }
      }
    },
    render(next) {
      if (destroyed) return;
      playbackRevision++;
      playing = false;
      playingResult = undefined;
      for (const animation of trails.values()) animation?.cancel();
      snapshot = next;
      scene.render(next);
      scene.setDirection(direction ?? next.queuedShift);
      refreshControls();
    },
    setLocked(next) {
      if (destroyed) return;
      locked = next;
      if (locked) {
        clearGesture();
        pick(null);
      }
      refreshControls();
    },
    setPreferences(preferences) {
      reducedMotion = preferences.reducedMotion ?? reducedMotion;
      if (reducedMotion) scene.releaseDrag(false);
      reducedFlashing = preferences.reducedFlashing ?? reducedFlashing;
      scene.setPreferences(preferences);
    },
    setTargeting(next) {
      targeting = next;
      host.classList.toggle('mm-board-targeting', next);
      if (next) scene.releaseDrag();
      pick(null);
    },
    setDirectionPreview(next) {
      direction = next;
      scene.setDirection(direction);
    },
    setDeliveryPreview(from, exits = options.exits) {
      scene.setDeliveryPreview(from, exits);
    },
    previewHint(from, to, matches = []) {
      scene.previewHint(from, to, matches);
    },
    sendGoalTrail(at, target, color) {
      if (destroyed || reducedMotion || !target.isConnected) return;
      let spark = [...trails].find(([, animation]) => !animation)?.[0];
      if (!spark) {
        if (trails.size >= MAX_GOAL_TRAILS) return;
        spark = document.createElement('span');
        spark.className = 'mm-goal-trail';
        spark.setAttribute('aria-hidden', 'true');
        document.body.append(spark);
      }
      const start = host.getBoundingClientRect();
      const end = target.getBoundingClientRect();
      const x = (at.col + 0.5) * start.width / cols + start.left;
      const y = (at.row + 0.5) * start.height / rows + start.top;
      const dx = end.left + end.width / 2 - x;
      const dy = end.top + end.height / 2 - y;
      spark.style.left = `${x}px`;
      spark.style.top = `${y}px`;
      spark.style.setProperty('--trail-color', color ? TRAIL_COLORS[color] : '#ffe8a3');
      const opacity = reducedFlashing ? 0.65 : 0.96;
      const animation = spark.animate([
        { transform: 'translate(-50%, -50%) scale(.5)', opacity },
        { transform: `translate(calc(-50% + ${dx * 0.27 + 24}px), calc(-50% + ${dy * 0.56 - 18}px)) scale(1)`, opacity, offset: 0.48 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.35)`, opacity: 0 },
      ], { duration: 335, easing: 'ease-out' });
      trails.set(spark, animation);
      const release = () => { if (trails.get(spark) === animation) trails.set(spark, null); };
      animation.onfinish = release;
      animation.oncancel = release;
    },
    setHint(positions) {
      scene.setHint(positions);
    },
    clearHint() {
      scene.setHint([]);
    },
    async dropIn(gravity = 'down', onStart) {
      if (destroyed) return;
      dropping++;
      clearGesture();
      pick(null);
      refreshControls();
      try {
        await scene.dropIn(gravity, onStart);
      } finally {
        dropping--;
        if (!destroyed) refreshControls();
      }
    },
    skipPlayback() {
      if (destroyed) return;
      if (playing && playingResult) scene.skip(playingResult.snapshot);
      else if (dropping) scene.skip(snapshot);
    },
    labelTime() {
      return destroyed ? 0 : scene.labelTime();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const [spark, animation] of trails) {
        animation?.cancel();
        spark.remove();
      }
      trails.clear();
      controller.abort();
      resizeObserver?.disconnect();
      if (resizeTimer !== undefined) clearTimeout(resizeTimer);
      fps?.destroy();
      scene.cancel();
      // Free the GPU context once Phaser has torn down: Phaser keeps a document listener that holds
      // the game, so an un-lost context would linger until the browser evicts it.
      game.events.once(Phaser.Core.Events.DESTROY, () => {
        const gl = game.renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer ? game.renderer.gl : null;
        if (gl) queueMicrotask(() => gl.getExtension('WEBGL_lose_context')?.loseContext());
      });
      game.destroy(true);
      // Phaser destroys on its next step; an idle board's loop sleeps, so run that step now.
      if (game.isRunning && !game.loop.running) game.loop.wake();
      grid?.remove();
      canvasRoot.remove();
      host.style.aspectRatio = initialAspect;
      host.classList.remove('mm-board', 'mm-board-targeting');
      delete host.dataset.boardReady;
    },
  };
}
