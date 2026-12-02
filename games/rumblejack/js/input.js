'use strict';

// Rumblejack input: keyboard, touch and gamepad for the runs and the menus,
// behind one small API.
//
//   const input = Rumblejack.input.create({ root, touchRoot, onMenuAction, isPlaying, onDeviceChange });
//   input.controls() -> { left, right, up, down, jump, whirl, jumpPressed, whirlPressed, pausePressed }
//
// The held flags say what is down right now. The *Pressed flags are edges:
// each press is reported by exactly one controls() call and then cleared, as
// game.js always did, so a frame that steps the run several times still jumps
// once. Key repeat never makes a new edge.
//
// While isPlaying() is false nothing latches for play. Keyboard and gamepad
// send menu actions instead: onMenuAction(action, info), where action is up,
// down, left, right, confirm, back or pause and info is { device, repeat,
// event? }. Returning true from onMenuAction marks a key as handled, which
// prevents its default. Enter or Space on a focused button is left to the
// browser (it clicks the button), and Escape inside an open <dialog> is left
// to the dialog.
//
// input.lastDevice is 'keyboard', 'touch' or 'gamepad' (a mouse counts as the
// keyboard); input.onDeviceChange (or the option) hears every change so the
// game can show matching control hints.
//
// Call input.clear() whenever play starts or ends, as game.js did with
// clearInput(): it drops held keys and fingers and any unread edge, so an
// Escape that paused cannot pause again on resume. For a pause and its
// resume, input.clear({ keepHeld: true }) drops only the unread edges (jump,
// whirl, pause): a key or finger still held through the pause keeps running
// the hero afterwards. (Real keyboards stop repeating a held key once another
// key is pressed, so a dropped arrow would never come back by itself.) A key
// let go during the pause is released as usual, and setTouchVisible(false,
// { keepHeld: true }) hides the pads without letting go of the fingers on them.
//
// options.keyboardMenus = false leaves menu keys entirely to the game (only
// gamepads then send menu actions).
//
// The touch controls are DOM buttons built inside touchRoot: a move pad (run
// left, run right and a small crouch button, or swipe down on the pad) and an
// action pad (a large Jump and Whirl). Each pad follows its pointers rather
// than its buttons, so a thumb can slide between the arrows, and several
// thumbs work at once. Hit-testing uses the buttons' on-screen boxes, which
// stay exact in the CSS quarter-turned portrait view. Pressed buttons carry
// data-pressed="true". The layer fills touchRoot (100% of its width and
// height, or its own height when touchRoot's is auto) with the pads at the
// bottom corners; the default skin is a <style> of zero-specificity rules, so
// the game's stylesheet overrides any of it.
(() => {
    const Rumblejack = (globalThis.Rumblejack ??= {});

    const DEADZONE = 0.35;
    // Menus want a firmer push than running, so stick drift never scrolls a list.
    const MENU_STICK = 0.5;
    const MENU_DELAY = 380;
    const MENU_INTERVAL = 120;
    const HELD = ['left', 'right', 'up', 'down', 'jump', 'whirl'];
    const DIRECTIONS = new Set(['up', 'down', 'left', 'right']);
    const STYLE_ID = 'rj-input-style';

    // During play: event.code -> the actions the key holds.
    const KEY_ACTIONS = Object.freeze({
        ArrowLeft: ['left'], KeyA: ['left'],
        ArrowRight: ['right'], KeyD: ['right'],
        ArrowUp: ['up', 'jump'], KeyW: ['up', 'jump'],
        ArrowDown: ['down'], KeyS: ['down'],
        Space: ['jump'], KeyK: ['jump'],
        KeyX: ['whirl'], KeyJ: ['whirl'], ShiftLeft: ['whirl'], ShiftRight: ['whirl'],
        Escape: ['pause'], KeyP: ['pause'],
    });

    // Outside play: event.code -> menu action.
    const MENU_KEYS = Object.freeze({
        ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
        ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
        Enter: 'confirm', NumpadEnter: 'confirm', Space: 'confirm',
        Escape: 'back', Backspace: 'back', KeyP: 'pause',
    });

    // Older and virtual keyboards can leave event.code empty.
    const KEY_NAMES = {
        ' ': 'Space', Spacebar: 'Space', Enter: 'Enter', Escape: 'Escape', Esc: 'Escape', Backspace: 'Backspace',
        ArrowLeft: 'ArrowLeft', Left: 'ArrowLeft', ArrowRight: 'ArrowRight', Right: 'ArrowRight',
        ArrowUp: 'ArrowUp', Up: 'ArrowUp', ArrowDown: 'ArrowDown', Down: 'ArrowDown', Shift: 'ShiftLeft',
    };

    function keyCode(event) {
        if (typeof event?.code === 'string' && event.code && event.code !== 'Unidentified') return event.code;
        const key = event?.key;
        if (typeof key !== 'string') return '';
        if (Object.hasOwn(KEY_NAMES, key)) return KEY_NAMES[key];
        return /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : '';
    }

    // --- held actions and pressed edges ---------------------------------------

    // Every input source (a key, a finger, a gamepad) holds a set of actions.
    // A source that starts holding jump, whirl or pause latches its edge until
    // the next read.
    function createLatch() {
        const sources = new Map();
        const pressed = { jump: false, whirl: false, pause: false };

        function holds(action) {
            for (const actions of sources.values()) if (actions.has(action)) return true;
            return false;
        }

        function set(source, actions, edge = true) {
            const next = new Set(actions);
            const before = sources.get(source);
            if (edge) {
                for (const action of next) if (Object.hasOwn(pressed, action) && !before?.has(action)) pressed[action] = true;
            }
            if (next.size === 0) sources.delete(source);
            else sources.set(source, next);
        }

        function read() {
            const result = {};
            for (const action of HELD) result[action] = holds(action);
            result.jumpPressed = pressed.jump;
            result.whirlPressed = pressed.whirl;
            result.pausePressed = pressed.pause;
            pressed.jump = false;
            pressed.whirl = false;
            pressed.pause = false;
            return result;
        }

        // keep(source) -> true leaves that source held (gamepads, which are
        // re-read from the hardware anyway).
        function clear(keep) {
            for (const source of [...sources.keys()]) if (!keep?.(source)) sources.delete(source);
            pressed.jump = false;
            pressed.whirl = false;
            pressed.pause = false;
        }

        return {
            set,
            read,
            clear,
            holds,
            has: (source) => sources.has(source),
            release: (source) => sources.delete(source),
            releaseWhere(test) {
                for (const source of [...sources.keys()]) if (test(source)) sources.delete(source);
            },
            sources: () => [...sources.keys()],
            pending: () => ({ ...pressed }),
        };
    }

    // A key held down twice (auto-repeat, or a lost keyup) never re-presses. A
    // repeat for a key the latch forgot (after clear()) holds it again without
    // an edge, so a run resumed with a key still down keeps moving.
    function keyDown(latch, code, repeat = false, keys = KEY_ACTIONS) {
        const actions = keys[code];
        if (!actions) return false;
        const source = `key:${code}`;
        if (!latch.has(source)) latch.set(source, actions, !repeat);
        return true;
    }

    function keyUp(latch, code) {
        latch.release(`key:${code}`);
    }

    // --- gamepads -------------------------------------------------------------

    function finite(value) {
        return Number.isFinite(value) ? value : 0;
    }

    // Eight-way stick: past a round deadzone the angle picks one of eight 45°
    // sectors, so a push right that drifts a little down is still just right.
    function mapStick(x, y, deadzone = DEADZONE) {
        const out = { left: false, right: false, up: false, down: false };
        const dx = finite(x);
        const dy = finite(y);
        if (Math.hypot(dx, dy) < deadzone) return out;
        const sector = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8;
        // 0 right, 1 right+down, 2 down, 3 down+left, 4 left, 5 left+up, 6 up, 7 up+right
        out.right = sector === 7 || sector <= 1;
        out.down = sector >= 1 && sector <= 3;
        out.left = sector >= 3 && sector <= 5;
        out.up = sector >= 5 && sector <= 7;
        return out;
    }

    // Four-way for menus: the d-pad, else the stick's stronger axis.
    function menuDirection(x, y, dpad = {}, threshold = MENU_STICK) {
        if (dpad.up) return 'up';
        if (dpad.down) return 'down';
        if (dpad.left) return 'left';
        if (dpad.right) return 'right';
        const dx = finite(x);
        const dy = finite(y);
        if (Math.max(Math.abs(dx), Math.abs(dy)) < threshold) return null;
        if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'left' : 'right';
        return dy < 0 ? 'up' : 'down';
    }

    function buttonDown(button) {
        if (typeof button === 'number') return button > 0.5;
        return Boolean(button && (button.pressed || button.value > 0.5));
    }

    // One pad in the standard mapping: A (0) jumps and confirms, B (1) whirls
    // and goes back, X (2) whirls, Back (8) goes back, Start (9) pauses, the
    // d-pad is 12-15 and the left stick is axes 0 and 1.
    function readGamepad(pad, deadzone = DEADZONE) {
        const buttons = pad?.buttons ?? [];
        const axes = pad?.axes ?? [];
        const down = (index) => buttonDown(buttons[index]);
        const stick = mapStick(axes[0], axes[1], deadzone);
        const dpad = { up: down(12), down: down(13), left: down(14), right: down(15) };
        let active = false;
        for (let index = 0; index < buttons.length; index++) if (buttonDown(buttons[index])) active = true;
        // Some non-standard pads park triggers on an axis at -1, so only the
        // standard sticks count as "the player touched the pad".
        const sticks = pad?.mapping === 'standard' ? 4 : 2;
        for (let index = 0; index + 1 < sticks; index += 2) {
            if (Math.hypot(finite(axes[index]), finite(axes[index + 1])) >= deadzone) active = true;
        }
        return {
            left: stick.left || dpad.left,
            right: stick.right || dpad.right,
            up: stick.up || dpad.up,
            down: stick.down || dpad.down,
            jump: down(0),
            whirl: down(1) || down(2),
            pause: down(9),
            confirm: down(0),
            back: down(1) || down(8),
            menu: menuDirection(axes[0], axes[1], dpad),
            active,
        };
    }

    // Held menu direction: acts at once, again after `delay`, then every
    // `interval`. A stalled frame catches up with one step, not a burst.
    function createRepeater({ delay = MENU_DELAY, interval = MENU_INTERVAL } = {}) {
        let current = null;
        let nextAt = Infinity;
        return {
            update(direction, now) {
                const next = direction || null;
                if (next !== current) {
                    current = next;
                    nextAt = next ? now + delay : Infinity;
                    return next ? { action: next, repeat: false } : null;
                }
                if (!next || now < nextAt) return null;
                nextAt = now - nextAt >= interval ? now + interval : nextAt + interval;
                return { action: next, repeat: true };
            },
            // A direction already held (from play) waits for a release first.
            hold(direction) {
                current = direction || null;
                nextAt = Infinity;
            },
            reset() {
                current = null;
                nextAt = Infinity;
            },
        };
    }

    // --- touch geometry ------------------------------------------------------

    function center(rect) {
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }

    // The rect containing the point (the one whose centre is nearest, if
    // several do), else the nearest rect within `slop` px, else -1.
    function pickRect(x, y, rects, slop = 0) {
        let best = -1;
        let bestGap = Infinity;
        let bestCentre = Infinity;
        rects.forEach((rect, index) => {
            if (!rect || !(rect.width > 0) || !(rect.height > 0)) return;
            const right = rect.right ?? rect.left + rect.width;
            const bottom = rect.bottom ?? rect.top + rect.height;
            const gap = Math.hypot(Math.max(rect.left - x, 0, x - right), Math.max(rect.top - y, 0, y - bottom));
            const middle = center(rect);
            const centre = Math.hypot(x - middle.x, y - middle.y);
            if (gap < bestGap || (gap === bestGap && centre < bestCentre)) {
                best = index;
                bestGap = gap;
                bestCentre = centre;
            }
        });
        return bestGap <= slop ? best : -1;
    }

    // The move pad's own axes on screen: x runs from its left button to its
    // right button and y (the pad's "down") is x turned a quarter clockwise.
    // In the quarter-turned portrait view the pad's down points to the
    // screen's left, and swipes read correctly either way.
    function padAxes(leftRect, rightRect) {
        if (!leftRect || !rightRect) return { ux: 1, uy: 0, vx: 0, vy: 1 };
        const from = center(leftRect);
        const to = center(rightRect);
        const length = Math.hypot(to.x - from.x, to.y - from.y);
        if (!(length > 0)) return { ux: 1, uy: 0, vx: 0, vy: 1 };
        const ux = (to.x - from.x) / length;
        const uy = (to.y - from.y) / length;
        return { ux, uy, vx: -uy, vy: ux };
    }

    // A finger on a pad: which button it is on and whether it has swiped down.
    // The move pad always takes the nearest button within its slop, so the gap
    // between the arrows never drops the run. The action pad keeps its button
    // until the finger is clearly on the other one, so a rolling thumb does
    // not cut a held jump short.
    function steerTouch(tracker, x, y, first = false) {
        if (tracker.kind === 'move') {
            const index = pickRect(x, y, tracker.rects, tracker.slop);
            let swipe = false;
            if (tracker.axes && tracker.swipeAt > 0) {
                const along = (x - tracker.startX) * tracker.axes.vx + (y - tracker.startY) * tracker.axes.vy;
                swipe = along > (tracker.swipe ? tracker.swipeAt * 0.6 : tracker.swipeAt);
            }
            return { index, swipe };
        }
        if (first || tracker.index < 0) return { index: pickRect(x, y, tracker.rects, tracker.slop), swipe: false };
        const inside = pickRect(x, y, tracker.rects, 0);
        return { index: inside >= 0 ? inside : tracker.index, swipe: false };
    }

    function touchActions(tracker) {
        const action = tracker.actions[tracker.index] ?? null;
        if (action === 'down') return ['down'];
        const actions = action ? [action] : [];
        if (tracker.swipe) actions.push('down');
        return actions;
    }

    // --- DOM helpers ---------------------------------------------------------

    const TYPING = 'input:not([type="button"], [type="submit"], [type="reset"], [type="checkbox"], [type="radio"], [type="image"]), textarea, select, [contenteditable]:not([contenteditable="false"])';
    const ACTIVATORS = 'button, a[href], summary, input, select, textarea, [contenteditable]:not([contenteditable="false"])';

    function closest(target, selector) {
        try {
            return typeof target?.closest === 'function' ? target.closest(selector) : null;
        } catch {
            return null;
        }
    }

    const TOUCH_CSS = `
:where(.rj-touch) {
    /* vmin is the stage's height both on a landscape screen and in the
       quarter-turned portrait view, so the thumbs get the same buttons. */
    --rj-arrow: clamp(54px, 19vmin, 86px);
    --rj-down: clamp(34px, 10.5vmin, 48px);
    --rj-jump: clamp(72px, 26vmin, 116px);
    --rj-whirl: clamp(52px, 18vmin, 80px);
    position: relative;
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    padding: 14px max(14px, var(--rj-touch-safe-right, env(safe-area-inset-right, 0px))) max(12px, var(--rj-touch-safe-bottom, env(safe-area-inset-bottom, 0px))) max(14px, var(--rj-touch-safe-left, env(safe-area-inset-left, 0px)));
    pointer-events: none;
    -webkit-user-select: none;
    user-select: none;
    -webkit-touch-callout: none;
    -webkit-tap-highlight-color: transparent;
    font-family: var(--title, 'Barlow Condensed', 'Arial Narrow', Impact, sans-serif);
    transition: opacity .2s ease, visibility 0s linear 0s;
}
:where(.rj-touch[data-visible="false"]) { opacity: 0; visibility: hidden; transition: opacity .2s ease, visibility 0s linear .2s; }
:where(.rj-touch-pad) {
    position: relative;
    display: grid;
    padding: 14px;
    margin: -14px;
    pointer-events: auto;
    touch-action: none;
}
:where(.rj-touch-pad[data-pad="move"]) {
    grid-template-columns: var(--rj-arrow) var(--rj-arrow);
    grid-template-areas: "left right" "down down";
    gap: 8px 12px;
}
:where(.rj-touch-pad[data-pad="action"]) {
    grid-template-areas: "whirl jump";
    align-items: end;
    gap: 14px;
}
:where(.rj-touch-button) {
    -webkit-appearance: none;
    appearance: none;
    position: relative;
    display: grid;
    place-items: center;
    margin: 0;
    padding: 0;
    border: 3px solid rgba(255, 244, 222, .55);
    border-radius: 24px;
    background: radial-gradient(circle at 50% 28%, rgba(92, 66, 126, .7), rgba(24, 17, 36, .62) 72%);
    box-shadow: 0 5px 0 rgba(10, 6, 16, .38), inset 0 2px 0 rgba(255, 255, 255, .18);
    color: #fff4de;
    font: inherit;
    font-style: italic;
    font-weight: 900;
    letter-spacing: .04em;
    line-height: 1;
    text-transform: uppercase;
    touch-action: none;
    -webkit-user-select: none;
    user-select: none;
    transition: scale .08s ease-out, translate .08s ease-out, background .08s, color .08s, box-shadow .08s;
}
:where(.rj-touch-button[data-input="left"]) { grid-area: left; width: var(--rj-arrow); height: var(--rj-arrow); }
:where(.rj-touch-button[data-input="right"]) { grid-area: right; width: var(--rj-arrow); height: var(--rj-arrow); }
:where(.rj-touch-button[data-input="down"]) { grid-area: down; justify-self: center; width: calc(var(--rj-arrow) * 1.2); height: var(--rj-down); border-radius: 18px; }
:where(.rj-touch-button[data-input="jump"]) { grid-area: jump; width: var(--rj-jump); height: var(--rj-jump); border-radius: 50%; border-color: rgba(220, 249, 118, .9); color: #dcf976; font-size: calc(var(--rj-jump) * .24); }
:where(.rj-touch-button[data-input="whirl"]) { grid-area: whirl; width: var(--rj-whirl); height: var(--rj-whirl); margin-bottom: calc(var(--rj-jump) * .52); border-radius: 50%; border-color: rgba(121, 240, 216, .9); color: #79f0d8; font-size: calc(var(--rj-whirl) * .25); }
:where(.rj-touch-button[data-pressed="true"]) { scale: .92; translate: 0 3px; background: #fff4de; color: #1d1528; box-shadow: 0 2px 0 rgba(10, 6, 16, .38); }
:where(.rj-touch-button[data-input="jump"][data-pressed="true"]) { background: #dcf976; }
:where(.rj-touch-button[data-input="whirl"][data-pressed="true"]) { background: #79f0d8; }
:where(.rj-touch-glyph) { display: block; width: 38%; aspect-ratio: 1; background: currentColor; pointer-events: none; }
:where(.rj-touch-button[data-input="left"] .rj-touch-glyph) { clip-path: polygon(6% 50%, 90% 4%, 90% 96%); }
:where(.rj-touch-button[data-input="right"] .rj-touch-glyph) { clip-path: polygon(94% 50%, 10% 4%, 10% 96%); }
:where(.rj-touch-button[data-input="down"] .rj-touch-glyph) { width: auto; height: 46%; aspect-ratio: 1.35; clip-path: polygon(50% 96%, 4% 8%, 96% 8%); }
:where(.rj-touch-label) { pointer-events: none; text-shadow: 0 2px 0 rgba(10, 6, 16, .35); }
:where(.rj-touch-button[data-pressed="true"] .rj-touch-label) { text-shadow: none; }
@media (prefers-reduced-motion: reduce) {
    :where(.rj-touch), :where(.rj-touch[data-visible="false"]), :where(.rj-touch-button) { transition: none; }
    :where(.rj-touch-button[data-pressed="true"]) { scale: none; translate: none; }
}
`;

    const styleUsers = new WeakMap();

    function adoptStyle(doc) {
        if (!doc?.head || typeof doc.createElement !== 'function') return;
        styleUsers.set(doc, (styleUsers.get(doc) ?? 0) + 1);
        if (doc.getElementById?.(STYLE_ID)) return;
        const style = doc.createElement('style');
        style.id = STYLE_ID;
        style.textContent = TOUCH_CSS;
        // First in <head>, so the game's own stylesheet can restyle the controls.
        if (typeof doc.head.prepend === 'function') doc.head.prepend(style);
        else doc.head.append(style);
    }

    function dropStyle(doc) {
        if (!doc || !styleUsers.has(doc)) return;
        const users = styleUsers.get(doc) - 1;
        if (users > 0) {
            styleUsers.set(doc, users);
            return;
        }
        styleUsers.delete(doc);
        doc.getElementById?.(STYLE_ID)?.remove?.();
    }

    const PADS = {
        move: [['left', 'Run left', 'glyph'], ['right', 'Run right', 'glyph'], ['down', 'Crouch', 'glyph']],
        action: [['whirl', 'Whirl', 'Whirl'], ['jump', 'Jump', 'Jump']],
    };

    // --- the input controller ------------------------------------------------

    function create(options = {}) {
        const doc = options.document ?? options.root?.ownerDocument ?? (options.root?.nodeType === 9 ? options.root : null) ?? globalThis.document ?? null;
        const win = options.window ?? doc?.defaultView ?? globalThis;
        const nav = options.navigator ?? win?.navigator ?? globalThis.navigator ?? null;
        const root = options.root ?? doc;
        const touchRoot = options.touchRoot ?? null;
        const keys = options.keys ?? KEY_ACTIONS;
        const menuKeys = options.keyboardMenus === false ? {} : (options.menuKeys ?? MENU_KEYS);
        const deadzone = options.deadzone ?? DEADZONE;
        const isPlaying = typeof options.isPlaying === 'function' ? options.isPlaying : () => true;
        const onMenuAction = typeof options.onMenuAction === 'function' ? options.onMenuAction : null;
        const now = typeof options.now === 'function' ? options.now : () => (win?.performance?.now?.() ?? Date.now());
        const raf = typeof options.requestAnimationFrame === 'function'
            ? options.requestAnimationFrame
            : (typeof win?.requestAnimationFrame === 'function' ? win.requestAnimationFrame.bind(win) : null);
        const caf = typeof options.cancelAnimationFrame === 'function'
            ? options.cancelAnimationFrame
            : (typeof win?.cancelAnimationFrame === 'function' ? win.cancelAnimationFrame.bind(win) : () => {});

        const latch = createLatch();
        const repeater = createRepeater({ delay: options.menuDelay ?? MENU_DELAY, interval: options.menuInterval ?? MENU_INTERVAL });
        const trackers = new Map();
        const listeners = [];
        let menuPrevious = { confirm: false, back: false, pause: false };
        let padFrame = 0;
        let destroyed = false;
        let touchVisible = false;
        let layer = null;
        const padButtons = {};
        let device = initialDevice();
        let previousDevice = device === 'gamepad' ? 'keyboard' : device;

        function initialDevice() {
            if (options.device === 'keyboard' || options.device === 'touch' || options.device === 'gamepad') return options.device;
            try {
                if (win?.matchMedia?.('(pointer: coarse)')?.matches) return 'touch';
                if (nav?.maxTouchPoints > 0 && !win?.matchMedia?.('(any-pointer: fine)')?.matches) return 'touch';
            } catch {
                // Fall through to the keyboard.
            }
            return 'keyboard';
        }

        function listen(target, type, handler, listenerOptions) {
            if (!target || typeof target.addEventListener !== 'function') return;
            target.addEventListener(type, handler, listenerOptions);
            listeners.push(() => target.removeEventListener(type, handler, listenerOptions));
        }

        function report(error) {
            if (typeof console !== 'undefined') console.error(error);
        }

        function setDevice(next) {
            if (next === device || destroyed) return;
            if (next !== 'gamepad') previousDevice = next;
            device = next;
            try {
                api.onDeviceChange?.(next);
            } catch (error) {
                report(error);
            }
        }

        function menu(action, info) {
            if (!onMenuAction || destroyed) return false;
            try {
                return onMenuAction(action, info) === true;
            } catch (error) {
                report(error);
                return false;
            }
        }

        // --- keyboard ---

        function ours(target) {
            if (!target || !root || root === doc || target === doc || target === win) return true;
            if (target === doc?.body || target === doc?.documentElement) return true;
            try {
                return typeof root.contains !== 'function' || root.contains(target);
            } catch {
                return true;
            }
        }

        function onKeyDown(event) {
            if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
            const target = event.target;
            if (closest(target, TYPING) || !ours(target)) return;
            const code = keyCode(event);
            setDevice('keyboard');
            if (isPlaying()) {
                if (!keys[code] || closest(target, 'dialog[open], [aria-modal="true"]')) return;
                // Space on a focused button presses that button, as before.
                if (code === 'Space' && closest(target, 'button, a[href], summary')) return;
                event.preventDefault();
                keyDown(latch, code, Boolean(event.repeat), keys);
                return;
            }
            const action = menuKeys[code];
            if (!action) return;
            if (event.repeat && !DIRECTIONS.has(action)) return;
            if (action === 'confirm' && closest(target, ACTIVATORS)) return;
            if (action === 'back' && closest(target, 'dialog[open]')) return;
            if (menu(action, { device: 'keyboard', repeat: Boolean(event.repeat), event })) event.preventDefault();
        }

        function onKeyUp(event) {
            keyUp(latch, keyCode(event));
        }

        // Keyups are lost while the window is in the background.
        function releaseKeys() {
            latch.releaseWhere((source) => source.startsWith('key:'));
        }

        // --- pointers and touch ---

        function onAnyPointer(event) {
            if (event.pointerType === 'touch' || event.pointerType === 'pen') setDevice('touch');
            else if (event.pointerType === 'mouse') setDevice('keyboard');
        }

        function paintPressed() {
            const lit = new Set();
            for (const tracker of trackers.values()) {
                const button = tracker.buttons[tracker.index];
                if (button) lit.add(button);
                if (tracker.swipe && tracker.down) lit.add(tracker.down);
            }
            for (const buttons of Object.values(padButtons)) {
                for (const button of buttons) {
                    const on = lit.has(button);
                    if (on && button.dataset.pressed !== 'true') button.dataset.pressed = 'true';
                    else if (!on && button.dataset.pressed) delete button.dataset.pressed;
                }
            }
        }

        function steer(pointerId, tracker, x, y, first) {
            const next = steerTouch(tracker, x, y, first);
            tracker.index = next.index;
            tracker.swipe = next.swipe;
            latch.set(`touch:${pointerId}`, touchActions(tracker), true);
            paintPressed();
        }

        function onPadDown(event) {
            const pad = event.currentTarget;
            const kind = pad?.dataset?.pad;
            if (!touchVisible || !padButtons[kind] || !isPlaying()) return;
            if (event.pointerType === 'mouse' && event.button !== 0) return;
            // Keeps focus where it was and stops the long-press menu and text selection.
            event.preventDefault();
            try {
                pad.setPointerCapture?.(event.pointerId);
            } catch {
                // The window-level listeners below still follow the pointer.
            }
            const buttons = padButtons[kind];
            const rects = buttons.map((button) => button.getBoundingClientRect());
            const size = Math.max(1, ...rects.map((rect) => Math.min(rect.width, rect.height)));
            const tracker = {
                kind,
                buttons,
                rects,
                actions: buttons.map((button) => button.dataset.input),
                axes: kind === 'move' ? padAxes(rects[0], rects[1]) : null,
                down: kind === 'move' ? buttons[2] : null,
                startX: event.clientX,
                startY: event.clientY,
                slop: kind === 'move' ? size * 0.75 : size * 0.4,
                swipeAt: Math.min(44, Math.max(20, size * 0.45)),
                index: -1,
                swipe: false,
            };
            trackers.set(event.pointerId, tracker);
            steer(event.pointerId, tracker, event.clientX, event.clientY, true);
        }

        function onPointerMove(event) {
            const tracker = trackers.get(event.pointerId);
            if (tracker) steer(event.pointerId, tracker, event.clientX, event.clientY, false);
        }

        function onPointerEnd(event) {
            if (!trackers.delete(event.pointerId)) return;
            latch.release(`touch:${event.pointerId}`);
            paintPressed();
        }

        function releaseTouches() {
            trackers.clear();
            latch.releaseWhere((source) => source.startsWith('touch:'));
            paintPressed();
        }

        function buildTouch() {
            if (!touchRoot || !doc || typeof doc.createElement !== 'function') return;
            adoptStyle(doc);
            layer = doc.createElement('div');
            layer.className = 'rj-touch';
            layer.setAttribute('role', 'group');
            layer.setAttribute('aria-label', 'Touch controls');
            for (const [kind, specs] of Object.entries(PADS)) {
                const pad = doc.createElement('div');
                pad.className = 'rj-touch-pad';
                pad.dataset.pad = kind;
                padButtons[kind] = specs.map(([input, label, face]) => {
                    const button = doc.createElement('button');
                    button.type = 'button';
                    button.className = 'rj-touch-button';
                    button.dataset.input = input;
                    button.tabIndex = -1;
                    button.setAttribute('aria-label', label);
                    const mark = doc.createElement('span');
                    mark.setAttribute('aria-hidden', 'true');
                    if (face === 'glyph') mark.className = 'rj-touch-glyph';
                    else {
                        mark.className = 'rj-touch-label';
                        mark.textContent = face;
                    }
                    button.append(mark);
                    pad.append(button);
                    return button;
                });
                listen(pad, 'pointerdown', onPadDown);
                listen(pad, 'contextmenu', (event) => event.preventDefault());
                layer.append(pad);
            }
            // The layer covers touchRoot, so the game's stylesheet positions
            // touchRoot (inline styles here would beat its rotated layout).
            touchRoot.append(layer);
            applyTouchVisible();
        }

        function applyTouchVisible() {
            if (!layer) return;
            layer.dataset.visible = String(touchVisible);
            if (touchVisible) layer.removeAttribute('aria-hidden');
            else layer.setAttribute('aria-hidden', 'true');
            layer.inert = !touchVisible;
        }

        function setTouchVisible(visible, { keepHeld = false } = {}) {
            touchVisible = Boolean(visible);
            if (!touchVisible && !keepHeld) releaseTouches();
            applyTouchVisible();
        }

        // --- gamepads ---

        function readPads() {
            let list;
            try {
                list = nav?.getGamepads?.() ?? [];
            } catch {
                list = [];
            }
            const pads = [];
            for (const pad of list ?? []) if (pad && pad.connected !== false) pads.push(pad);
            return pads;
        }

        // 'play': gamepad edges latch for controls() and menus stay quiet.
        // 'menu': menus hear edges and held directions, while play only takes
        // the held buttons as its baseline, so the A that confirmed "Play"
        // does not also jump. 'baseline': everything held now is old news.
        function pollPads(mode, time) {
            const pads = readPads();
            const seen = new Set();
            const merged = { confirm: false, back: false, pause: false };
            let direction = null;
            let active = false;
            for (const pad of pads) {
                const state = readGamepad(pad, deadzone);
                const source = `pad:${pad.index ?? pads.indexOf(pad)}`;
                seen.add(source);
                const actions = HELD.filter((action) => state[action]);
                if (state.pause) actions.push('pause');
                latch.set(source, actions, mode === 'play');
                merged.confirm ||= state.confirm;
                merged.back ||= state.back;
                merged.pause ||= state.pause;
                direction ??= state.menu;
                active ||= state.active;
            }
            latch.releaseWhere((source) => source.startsWith('pad:') && !seen.has(source));
            const previous = menuPrevious;
            menuPrevious = merged;
            if (mode !== 'menu') {
                repeater.hold(direction);
                if (active && mode === 'play') setDevice('gamepad');
                return pads.length;
            }
            if (active) setDevice('gamepad');
            const actions = [];
            for (const button of ['back', 'pause', 'confirm']) if (merged[button] && !previous[button]) actions.push({ action: button, repeat: false });
            const step = repeater.update(direction, time);
            if (step) actions.push(step);
            for (const { action, repeat } of actions) {
                // An action that started play ends the menu's turn.
                if (isPlaying()) break;
                menu(action, { device: 'gamepad', repeat });
            }
            return pads.length;
        }

        function padLoop(time) {
            padFrame = 0;
            if (destroyed) return;
            let count;
            try {
                count = isPlaying() ? readPads().length : pollPads('menu', Number.isFinite(time) ? time : now());
            } catch (error) {
                report(error);
                count = readPads().length;
            }
            if (count > 0) startPadLoop();
        }

        function startPadLoop() {
            if (!padFrame && !destroyed && raf) padFrame = raf(padLoop);
        }

        function onPadConnected() {
            setDevice('gamepad');
            startPadLoop();
        }

        function onPadDisconnected(event) {
            const index = event?.gamepad?.index;
            if (index !== undefined) latch.release(`pad:${index}`);
            if (readPads().length === 0 && device === 'gamepad') setDevice(previousDevice);
        }

        // --- the API ---

        function controls() {
            if (!destroyed && pollPads('play', now()) > 0) startPadLoop();
            return latch.read();
        }

        // Forgets every press so far: held keys, fingers and unread edges go,
        // and whatever a gamepad holds now must be let go before it counts.
        // { keepHeld: true } forgets only the unread edges: keys, fingers and
        // gamepad buttons still held stay held (without a new press).
        function clear({ keepHeld = false } = {}) {
            if (keepHeld) {
                latch.clear(() => true);
            } else {
                latch.clear();
                trackers.clear();
            }
            if (!destroyed) pollPads('baseline', now());
            paintPressed();
        }

        function destroy() {
            if (destroyed) return;
            destroyed = true;
            if (padFrame) caf(padFrame);
            padFrame = 0;
            for (const remove of listeners.splice(0)) remove();
            trackers.clear();
            latch.clear();
            if (layer) {
                layer.remove?.();
                layer = null;
                dropStyle(doc);
            }
        }

        const api = {
            controls,
            clear,
            setTouchVisible,
            destroy,
            // Steps gamepad menu navigation by hand, for a game that runs its
            // own loop; the controller also polls on its own while a pad is in.
            pollMenu: (time = now()) => (destroyed ? 0 : pollPads('menu', time)),
            onDeviceChange: typeof options.onDeviceChange === 'function' ? options.onDeviceChange : null,
            get lastDevice() { return device; },
            get touchVisible() { return touchVisible; },
            get touchLayer() { return layer; },
            get gamepads() { return readPads().length; },
        };

        listen(doc, 'keydown', onKeyDown);
        listen(doc, 'keyup', onKeyUp);
        listen(win, 'blur', releaseKeys);
        listen(doc, 'visibilitychange', () => {
            if (doc.hidden) {
                releaseKeys();
                releaseTouches();
            }
        });
        listen(win, 'pointerdown', onAnyPointer, { capture: true, passive: true });
        listen(win, 'pointermove', onPointerMove, { capture: true, passive: true });
        listen(win, 'pointerup', onPointerEnd, { capture: true, passive: true });
        listen(win, 'pointercancel', onPointerEnd, { capture: true, passive: true });
        listen(win, 'gamepadconnected', onPadConnected);
        listen(win, 'gamepaddisconnected', onPadDisconnected);

        buildTouch();
        if (options.touchVisible !== undefined) setTouchVisible(options.touchVisible);
        if (readPads().length > 0) startPadLoop();
        return api;
    }

    const input = Object.freeze({
        create,
        DEADZONE,
        MENU_DELAY,
        MENU_INTERVAL,
        KEY_ACTIONS,
        MENU_KEYS,
        keyCode,
        createLatch,
        keyDown,
        keyUp,
        mapStick,
        menuDirection,
        readGamepad,
        createRepeater,
        pickRect,
        padAxes,
        steerTouch,
        touchActions,
    });
    Rumblejack.input = input;
    if (typeof module !== 'undefined' && module.exports) module.exports = input;
})();
