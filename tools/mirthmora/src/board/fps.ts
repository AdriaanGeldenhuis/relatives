/**
 * Opt-in frame-rate overlay for checking smoothness on a real phone: add `fps=1` to the page query.
 * Shows the rendered board frames per second, the 95th-percentile frame time over the last two
 * seconds, and the last move time (swipe or second tap until the board accepts input again).
 */
export interface FpsOverlay {
  /** Call after every rendered board frame. */
  frame(): void;
  moveStarted(): void;
  boardUnlocked(): void;
  destroy(): void;
}

const WINDOW_MS = 2000;
const CAPACITY = 512;
const REFRESH_MS = 250;

export function fpsOverlayRequested(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('fps') === '1';
  } catch {
    return false;
  }
}

export function mountFpsOverlay(): FpsOverlay {
  const box = document.createElement('div');
  box.className = 'mm-fps';
  box.setAttribute('aria-hidden', 'true');
  box.textContent = 'fps …';
  document.body.append(box);

  const stamps = new Float64Array(CAPACITY);
  const deltas = new Float64Array(CAPACITY);
  const scratch = new Float64Array(CAPACITY);
  let head = 0;
  let count = 0;
  let previous = 0;
  let painted = 0;
  let moveStart = 0;
  let moveText = '–';

  const paint = (now: number): void => {
    let frames = 0;
    let recent = 0;
    for (let index = 0; index < count; index++) {
      const slot = (head - 1 - index + CAPACITY) % CAPACITY;
      const age = now - stamps[slot];
      if (age > WINDOW_MS) break;
      scratch[frames++] = deltas[slot];
      if (age <= 1000) recent++;
    }
    let p95 = 0;
    if (frames) {
      const sorted = scratch.subarray(0, frames).sort();
      p95 = sorted[Math.min(frames - 1, Math.floor(frames * 0.95))];
    }
    box.textContent = `${recent} fps · p95 ${p95.toFixed(1)} ms · move ${moveText}`;
  };

  return {
    frame() {
      const now = performance.now();
      if (previous) {
        stamps[head] = now;
        deltas[head] = now - previous;
        head = (head + 1) % CAPACITY;
        count = Math.min(count + 1, CAPACITY);
      }
      previous = now;
      if (now - painted >= REFRESH_MS) {
        painted = now;
        paint(now);
      }
    },
    moveStarted() {
      moveStart = performance.now();
    },
    boardUnlocked() {
      if (!moveStart) return;
      moveText = `${Math.round(performance.now() - moveStart)} ms`;
      moveStart = 0;
    },
    destroy() {
      box.remove();
    },
  };
}
