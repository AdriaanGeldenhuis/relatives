import Phaser from 'phaser';
import { adjacent, positionKey, samePosition } from '../core/rules';
import type { ActionResult, BoardSnapshot, Direction, GemColor, ObstacleKind, Position, Special } from '../core/types';
import { CELL } from './effects';
import { BoardScene } from './Scene';
import type { BoardPreferences } from './Scene';
import './style.css';

export interface BoardOptions extends BoardPreferences {
  snapshot: BoardSnapshot;
  mask?: readonly (readonly boolean[])[];
  exits?: readonly Position[];
  interactive?: boolean;
  quality?: 'low' | 'high';
  onSwap?: (from: Position, to: Position) => void | Promise<void>;
  onCell?: (position: Position) => void | Promise<void>;
  onReady?: () => void;
  onError?: (error: unknown) => void;
}

export interface BoardView {
  play(result: ActionResult): Promise<void>;
  render(snapshot: BoardSnapshot): void;
  setLocked(locked: boolean): void;
  setPreferences(preferences: BoardPreferences): void;
  setTargeting(targeting: boolean): void;
  setDirectionPreview(direction: Direction | null): void;
  previewHint(from: Position, to: Position): void;
  setHint(positions: readonly Position[]): void;
  clearHint(): void;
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
  'lightning-row': 'Lightning Crystal, row',
  'lightning-column': 'Lightning Crystal, column',
  butterfly: 'Mystic Butterfly',
  bomb: 'Nova Bomb',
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

  let ready = false;
  let locked = false;
  let targeting = false;
  let playing = false;
  let destroyed = false;
  let active: AccessibleCell | null = null;
  let selected: AccessibleCell | null = null;
  let suppressClick = false;
  let gesture: Gesture | null = null;
  let snapshot = options.snapshot;
  let direction: Direction | null = null;
  let requestPending = false;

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

  const scene = new BoardScene(snapshot, {
    mask: options.mask,
    exits: options.exits,
    quality: options.quality,
    reducedMotion: options.reducedMotion,
    reducedFlashing: options.reducedFlashing,
    onReady() {
      if (destroyed) return;
      ready = true;
      host.dataset.boardReady = 'true';
      refreshControls();
      options.onReady?.();
    },
  });

  function canPlay(): boolean {
    return ready && !destroyed && !locked && !playing && !requestPending && snapshot.phase === 'WAITING_FOR_INPUT';
  }

  function refreshControls(): void {
    if (!grid) return;
    grid.setAttribute('aria-busy', String(!canPlay()));
    const blockers = new Map(snapshot.obstacles.map((obstacle) => [positionKey(obstacle), obstacle]));
    for (const [key, { at, button, gridcell }] of boardCells) {
      const tile = snapshot.board[at.row][at.col];
      const piece = tile?.kind === 'gem' ? GEM_NAMES[tile.color] : tile?.kind === 'object' ? 'delivery creature' : 'empty';
      const special = tile?.kind === 'gem' && tile.special ? SPECIAL_NAMES[tile.special] : undefined;
      const blocker = blockers.get(key);
      const obstacle = blocker
        ? `${OBSTACLE_NAMES[blocker.kind]}, ${blocker.hp} layer${blocker.hp === 1 ? '' : 's'}${blocker.rescueId ? ', rescue creature' : ''}`
        : undefined;
      const exit = options.exits?.some((location) => samePosition(location, at)) ? 'delivery exit' : undefined;
      button.setAttribute('aria-label', [
        `Row ${at.row + 1}, column ${at.col + 1}`, piece, special, obstacle, exit,
      ].filter(Boolean).join(', '));
      button.setAttribute('aria-disabled', String(!canPlay()));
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
      if (!destroyed) refreshControls();
    };
    try {
      void Promise.resolve(callback()).catch(report).finally(finish);
    } catch (error) {
      finish();
      report(error);
    }
  }

  function swap(from: AccessibleCell, to: AccessibleCell): void {
    if (!options.onSwap || !canPlay()) return;
    pick(null);
    scene.setHint([]);
    focus(to, true);
    invoke(() => options.onSwap?.(from.at, to.at));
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
    const threshold = Math.max(9, Math.min(gesture.from.button.clientWidth, gesture.from.button.clientHeight) * 0.24);
    if (Math.max(Math.abs(dx), Math.abs(dy)) < threshold) return;
    const from = gesture.from;
    const vertical = Math.abs(dy) > Math.abs(dx);
    const to = boardCells.get(positionKey({
      row: from.at.row + (vertical ? Math.sign(dy) : 0),
      col: from.at.col + (vertical ? 0 : Math.sign(dx)),
    }));
    if (!to) return;
    gesture.swiped = true;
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
      if (event.isTrusted) cell.button.setPointerCapture?.(event.pointerId);
    }, { signal });
    grid.addEventListener('pointermove', onGestureMove, { signal });
    grid.addEventListener('pointerup', (event) => {
      onGestureMove(event);
      if (event.pointerId === gesture?.pointer) gesture = null;
    }, { signal });
    grid.addEventListener('pointercancel', (event) => {
      if (event.pointerId === gesture?.pointer) gesture = null;
    }, { signal });
    grid.addEventListener('lostpointercapture', (event) => {
      if (event.pointerId === gesture?.pointer) gesture = null;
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
    type: Phaser.AUTO,
    parent: canvasRoot,
    width,
    height,
    transparent: true,
    banner: false,
    disableContextMenu: true,
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
    audio: { noAudio: true },
    fps: { target: 60, limit: options.quality === 'low' ? 30 : 0, forceSetTimeOut: false },
    render: { antialias: true, roundPixels: false, powerPreference: 'default' },
    scene,
  });

  refreshControls();
  return {
    async play(result) {
      if (destroyed) return;
      playing = true;
      pick(null);
      refreshControls();
      try {
        await scene.play(result);
      } finally {
        if (!destroyed) {
          snapshot = result.snapshot;
          playing = false;
          scene.setDirection(direction ?? snapshot.queuedShift);
          refreshControls();
        }
      }
    },
    render(next) {
      if (destroyed) return;
      snapshot = next;
      scene.render(next);
      refreshControls();
    },
    setLocked(next) {
      if (destroyed) return;
      locked = next;
      if (locked) pick(null);
      refreshControls();
    },
    setPreferences(preferences) {
      scene.setPreferences(preferences);
    },
    setTargeting(next) {
      targeting = next;
      host.classList.toggle('mm-board-targeting', next);
      pick(null);
    },
    setDirectionPreview(next) {
      direction = next;
      scene.setDirection(direction);
    },
    previewHint(from, to) {
      scene.setHint([from, to]);
    },
    setHint(positions) {
      scene.setHint(positions);
    },
    clearHint() {
      scene.setHint([]);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      controller.abort();
      scene.cancel();
      game.destroy(true);
      grid?.remove();
      canvasRoot.remove();
      host.style.aspectRatio = initialAspect;
      host.classList.remove('mm-board', 'mm-board-targeting');
      delete host.dataset.boardReady;
    },
  };
}
