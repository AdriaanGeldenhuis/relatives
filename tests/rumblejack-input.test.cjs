'use strict';

// Rumblejack input: keyboard, touch and gamepad edges and menu navigation.
// Run with: node --test tests/rumblejack-input.test.cjs

const assert = require('node:assert/strict');
const path = require('node:path');
const { test, describe } = require('node:test');

const input = require(path.join(__dirname, '..', 'games', 'rumblejack', 'js', 'input.js'));

const idle = { left: false, right: false, up: false, down: false, jump: false, whirl: false, jumpPressed: false, whirlPressed: false, pausePressed: false };
const expectControls = (actual, changes) => assert.deepEqual(actual, { ...idle, ...changes });

// --- a very small DOM ---------------------------------------------------------

class FakeTarget {
    constructor() { this.listeners = new Map(); }
    addEventListener(type, handler) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(handler);
    }
    removeEventListener(type, handler) {
        const list = this.listeners.get(type) ?? [];
        const index = list.indexOf(handler);
        if (index !== -1) list.splice(index, 1);
    }
    listenerCount() {
        let count = 0;
        for (const list of this.listeners.values()) count += list.length;
        return count;
    }
    dispatch(type, init = {}) {
        const event = {
            type,
            target: this,
            currentTarget: this,
            repeat: false,
            altKey: false,
            ctrlKey: false,
            metaKey: false,
            button: 0,
            defaultPrevented: false,
            preventDefault() { this.defaultPrevented = true; },
            ...init,
        };
        for (const handler of [...(this.listeners.get(type) ?? [])]) {
            event.currentTarget = this;
            handler(event);
        }
        return event;
    }
}

// Enough selector support for the selectors input.js uses: tags, [attr],
// [attr="value"] and :not(...), joined with commas.
function splitList(selector) {
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let index = 0; index < selector.length; index++) {
        const char = selector[index];
        if (char === '(') depth++;
        else if (char === ')') depth--;
        else if (char === ',' && depth === 0) {
            parts.push(selector.slice(start, index).trim());
            start = index + 1;
        }
    }
    parts.push(selector.slice(start).trim());
    return parts.filter(Boolean);
}

function matchesSimple(element, selector) {
    const match = /^([a-z]*)((?:\[[^\]]+\])*)(?::not\((.*)\))?$/i.exec(selector);
    if (!match) throw new Error(`Unsupported selector in fake DOM: ${selector}`);
    const [, tag, attributes, negated] = match;
    if (tag && element.tagName !== tag.toUpperCase()) return false;
    for (const [, name, value] of attributes.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
        if (!element.attributes.has(name)) return false;
        if (value !== undefined && element.attributes.get(name) !== value) return false;
    }
    return !negated || !splitList(negated).some((part) => matchesSimple(element, part));
}

class FakeElement extends FakeTarget {
    constructor(tag, ownerDocument = null) {
        super();
        this.tagName = tag.toUpperCase();
        this.ownerDocument = ownerDocument;
        this.attributes = new Map();
        this.dataset = {};
        this.style = {};
        this.children = [];
        this.parentNode = null;
        this.className = '';
        this.textContent = '';
        this.rect = { left: 0, top: 0, width: 0, height: 0 };
        this.captured = [];
    }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
    removeAttribute(name) { this.attributes.delete(name); }
    hasAttribute(name) { return this.attributes.has(name); }
    get id() { return this.getAttribute('id') ?? ''; }
    set id(value) { this.setAttribute('id', value); }
    append(...nodes) {
        for (const node of nodes) {
            node.parentNode = this;
            this.children.push(node);
        }
    }
    prepend(node) {
        node.parentNode = this;
        this.children.unshift(node);
    }
    remove() {
        if (!this.parentNode) return;
        const siblings = this.parentNode.children;
        siblings.splice(siblings.indexOf(this), 1);
        this.parentNode = null;
    }
    contains(node) {
        for (let current = node; current; current = current.parentNode) if (current === this) return true;
        return false;
    }
    matches(selector) { return splitList(selector).some((part) => matchesSimple(this, part)); }
    closest(selector) {
        for (let current = this; current instanceof FakeElement; current = current.parentNode) if (current.matches(selector)) return current;
        return null;
    }
    querySelectorAll(selector) {
        const found = [];
        const walk = (node) => {
            for (const child of node.children) {
                if (child.matches(selector)) found.push(child);
                walk(child);
            }
        };
        walk(this);
        return found;
    }
    getBoundingClientRect() {
        const { left, top, width, height } = this.rect;
        return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top };
    }
    setPointerCapture(pointerId) { this.captured.push(pointerId); }
}

function fakePage() {
    const win = new FakeTarget();
    const doc = new FakeTarget();
    doc.hidden = false;
    doc.defaultView = win;
    doc.documentElement = new FakeElement('html', doc);
    doc.head = new FakeElement('head', doc);
    doc.body = new FakeElement('body', doc);
    doc.documentElement.append(doc.head, doc.body);
    doc.createElement = (tag) => new FakeElement(tag, doc);
    doc.getElementById = (id) => doc.documentElement.querySelectorAll(`[id="${id}"]`)[0] ?? null;
    win.document = doc;
    const element = (tag, attributes = {}, parent = doc.body) => {
        const node = new FakeElement(tag, doc);
        for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
        parent.append(node);
        return node;
    };
    return { win, doc, element };
}

// A scripted Gamepad API plus a manual animation-frame queue and clock.
function fakeGamepads() {
    const pads = [];
    const frames = [];
    let clock = 0;
    const navigator = { getGamepads: () => [...pads] };
    function pad(index = 0) {
        const gamepad = {
            index,
            id: `Fake pad ${index}`,
            mapping: 'standard',
            connected: true,
            buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
            axes: [0, 0, 0, 0],
            press(button, down = true) { this.buttons[button] = { pressed: down, value: down ? 1 : 0 }; },
            stick(x, y) { this.axes[0] = x; this.axes[1] = y; },
        };
        pads[index] = gamepad;
        return gamepad;
    }
    return {
        navigator,
        pad,
        unplug(index) { pads[index] = null; },
        now: () => clock,
        requestAnimationFrame(callback) {
            frames.push(callback);
            return frames.length;
        },
        // Runs the queued frame at time `at`.
        frame(at) {
            clock = at;
            const queued = frames.splice(0);
            for (const callback of queued) callback(at);
            return queued.length;
        },
        queued: () => frames.length,
    };
}

function setup({ playing = true, gamepads = null, touch = false, ...options } = {}) {
    const page = fakePage();
    const menu = [];
    const devices = [];
    const state = { playing, menuResult: undefined };
    const touchRoot = touch ? page.element('div', { class: 'stage' }) : null;
    const controller = input.create({
        document: page.doc,
        window: page.win,
        navigator: gamepads?.navigator ?? {},
        root: page.doc,
        touchRoot,
        isPlaying: () => state.playing,
        onMenuAction: (action, info) => {
            menu.push({ action, device: info.device, repeat: info.repeat, at: gamepads?.now() });
            return typeof state.menuResult === 'function' ? state.menuResult(action, info) : state.menuResult;
        },
        onDeviceChange: (device) => devices.push(device),
        requestAnimationFrame: gamepads?.requestAnimationFrame,
        now: gamepads?.now,
        ...options,
    });
    const key = (type, code, init = {}) => page.doc.dispatch(type, { code, key: '', target: page.doc.body, ...init });
    return { ...page, controller, menu, devices, state, touchRoot, key };
}

// --- pure logic ---------------------------------------------------------------

describe('keyboard reducer', () => {
    test('a press is an edge: reported by one read, then cleared, while the hold lasts until keyup', () => {
        const latch = input.createLatch();
        assert.equal(input.keyDown(latch, 'Space'), true);
        expectControls(latch.read(), { jump: true, jumpPressed: true });
        expectControls(latch.read(), { jump: true });
        input.keyUp(latch, 'Space');
        expectControls(latch.read(), {});
    });

    test('a tap shorter than one step still jumps once', () => {
        const latch = input.createLatch();
        input.keyDown(latch, 'Space');
        input.keyUp(latch, 'Space');
        expectControls(latch.read(), { jumpPressed: true });
        expectControls(latch.read(), {});
    });

    test('simultaneous keys combine, and letting one go keeps the others', () => {
        const latch = input.createLatch();
        input.keyDown(latch, 'ArrowRight');
        input.keyDown(latch, 'Space');
        input.keyDown(latch, 'KeyX');
        expectControls(latch.read(), { right: true, jump: true, whirl: true, jumpPressed: true, whirlPressed: true });
        input.keyUp(latch, 'Space');
        expectControls(latch.read(), { right: true, whirl: true });
    });

    test('two keys for one action: the action holds until both are up', () => {
        const latch = input.createLatch();
        input.keyDown(latch, 'ArrowLeft');
        input.keyDown(latch, 'KeyA');
        input.keyUp(latch, 'ArrowLeft');
        assert.equal(latch.read().left, true);
        input.keyUp(latch, 'KeyA');
        assert.equal(latch.read().left, false);
    });

    test('key repeat never makes a new edge', () => {
        const latch = input.createLatch();
        input.keyDown(latch, 'KeyX');
        latch.read();
        input.keyDown(latch, 'KeyX', true);
        input.keyDown(latch, 'KeyX', true);
        expectControls(latch.read(), { whirl: true });
        // A second keydown without repeat (a lost keyup) does not re-press either.
        input.keyDown(latch, 'KeyX', false);
        expectControls(latch.read(), { whirl: true });
        input.keyUp(latch, 'KeyX');
        input.keyDown(latch, 'KeyX');
        expectControls(latch.read(), { whirl: true, whirlPressed: true });
    });

    test('a repeat for a key cleared mid-hold holds it again without an edge', () => {
        const latch = input.createLatch();
        input.keyDown(latch, 'ArrowRight');
        input.keyDown(latch, 'Space');
        latch.clear();
        expectControls(latch.read(), {});
        input.keyDown(latch, 'Space', true);
        input.keyDown(latch, 'ArrowRight', true);
        expectControls(latch.read(), { right: true, jump: true });
    });

    test('the key map: WASD and arrows move, up keys also jump, K jumps, J and Shift whirl, Esc and P pause', () => {
        const latch = input.createLatch();
        for (const [code, expected] of [
            ['KeyA', { left: true }], ['KeyD', { right: true }], ['KeyS', { down: true }], ['ArrowDown', { down: true }],
            ['KeyW', { up: true, jump: true, jumpPressed: true }], ['ArrowUp', { up: true, jump: true, jumpPressed: true }],
            ['KeyK', { jump: true, jumpPressed: true }], ['KeyJ', { whirl: true, whirlPressed: true }],
            ['ShiftLeft', { whirl: true, whirlPressed: true }], ['ShiftRight', { whirl: true, whirlPressed: true }],
            ['Escape', { pausePressed: true }], ['KeyP', { pausePressed: true }],
        ]) {
            input.keyDown(latch, code);
            expectControls(latch.read(), expected);
            input.keyUp(latch, code);
        }
        assert.equal(input.keyDown(latch, 'KeyQ'), false);
        assert.equal(input.keyDown(latch, 'Enter'), false);
    });

    test('keyCode falls back to event.key when code is missing', () => {
        assert.equal(input.keyCode({ code: 'KeyX', key: 'x' }), 'KeyX');
        assert.equal(input.keyCode({ code: '', key: ' ' }), 'Space');
        assert.equal(input.keyCode({ key: 'Left' }), 'ArrowLeft');
        assert.equal(input.keyCode({ code: 'Unidentified', key: 'j' }), 'KeyJ');
        assert.equal(input.keyCode({ key: 'Dead' }), '');
    });
});

describe('gamepad mapping', () => {
    test('the stick deadzone is 0.35 and round', () => {
        const none = { left: false, right: false, up: false, down: false };
        assert.deepEqual(input.mapStick(0.34, 0), none);
        assert.deepEqual(input.mapStick(0.24, 0.24), none, 'a diagonal inside the circle stays dead');
        assert.deepEqual(input.mapStick(0.35, 0), { ...none, right: true });
        assert.deepEqual(input.mapStick(-0.9, 0.05), { ...none, left: true });
        assert.deepEqual(input.mapStick(0, 0.5), { ...none, down: true });
        assert.deepEqual(input.mapStick(0, -1), { ...none, up: true });
        assert.deepEqual(input.mapStick(NaN, undefined), none);
    });

    test('the stick reads eight ways, so a little drift does not add a second direction', () => {
        const none = { left: false, right: false, up: false, down: false };
        assert.deepEqual(input.mapStick(0.9, 0.3), { ...none, right: true }, '18° below right is still right');
        assert.deepEqual(input.mapStick(0.7, 0.7), { ...none, right: true, down: true });
        assert.deepEqual(input.mapStick(-0.6, -0.6), { ...none, left: true, up: true });
        assert.deepEqual(input.mapStick(-0.3, 0.9), { ...none, down: true });
    });

    test('standard mapping: A jumps, B and X whirl, Start pauses, the d-pad and stick move', () => {
        const pads = fakeGamepads();
        const pad = pads.pad();
        const read = () => input.readGamepad(pad);
        assert.equal(read().active, false);
        pad.press(0);
        assert.deepEqual([read().jump, read().confirm, read().whirl, read().active], [true, true, false, true]);
        pad.press(0, false);
        pad.press(1);
        assert.deepEqual([read().whirl, read().back, read().jump], [true, true, false]);
        pad.press(1, false);
        pad.press(2);
        assert.deepEqual([read().whirl, read().back], [true, false]);
        pad.press(2, false);
        pad.press(9);
        assert.equal(read().pause, true);
        pad.press(9, false);
        pad.press(8);
        assert.equal(read().back, true, 'Back/Select goes back in menus');
        pad.press(8, false);
        for (const [button, direction] of [[12, 'up'], [13, 'down'], [14, 'left'], [15, 'right']]) {
            pad.press(button);
            assert.equal(read()[direction], true);
            assert.equal(read().menu, direction);
            pad.press(button, false);
        }
        pad.stick(0.1, 0.8);
        assert.deepEqual([read().down, read().left, read().right, read().menu], [true, false, false, 'down']);
        pad.stick(0.3, 0.1);
        assert.deepEqual([read().right, read().active, read().menu], [false, false, null]);
    });

    test('analog buttons count past half travel, and old number buttons work', () => {
        assert.equal(input.readGamepad({ buttons: [{ pressed: false, value: 0.3 }], axes: [] }).jump, false);
        assert.equal(input.readGamepad({ buttons: [{ pressed: false, value: 0.8 }], axes: [] }).jump, true);
        assert.equal(input.readGamepad({ buttons: [1, 0, 0], axes: [] }).jump, true);
        assert.equal(input.readGamepad(null).jump, false);
    });

    test('menus read four ways: the d-pad first, else the firmer stick axis past 0.5', () => {
        assert.equal(input.menuDirection(0.9, 0, { up: true }), 'up');
        assert.equal(input.menuDirection(0.45, 0.1), null);
        assert.equal(input.menuDirection(0.6, 0.55), 'right');
        assert.equal(input.menuDirection(-0.2, -0.7), 'up');
    });

    test('non-standard pads ignore extra axes parked at -1', () => {
        const pad = { mapping: '', buttons: [], axes: [0, 0, -1, -1] };
        assert.equal(input.readGamepad(pad).active, false);
        assert.equal(input.readGamepad({ ...pad, mapping: 'standard', axes: [0, 0, 0, 0.9] }).active, true);
    });
});

describe('menu repeat', () => {
    test('a held direction acts at once, after the delay, then every interval', () => {
        const repeater = input.createRepeater({ delay: 380, interval: 120 });
        const emitted = [];
        for (let time = 0; time <= 800; time += 10) {
            const step = repeater.update('down', time);
            if (step) emitted.push([time, step.action, step.repeat]);
        }
        assert.deepEqual(emitted, [[0, 'down', false], [380, 'down', true], [500, 'down', true], [620, 'down', true], [740, 'down', true]]);
    });

    test('release and re-press acts at once; a new direction acts at once', () => {
        const repeater = input.createRepeater({ delay: 380, interval: 120 });
        assert.deepEqual(repeater.update('down', 0), { action: 'down', repeat: false });
        assert.equal(repeater.update('down', 100), null);
        assert.equal(repeater.update(null, 116), null);
        assert.deepEqual(repeater.update('down', 133), { action: 'down', repeat: false });
        assert.deepEqual(repeater.update('right', 150), { action: 'right', repeat: false });
        assert.equal(repeater.update('right', 529), null);
        assert.deepEqual(repeater.update('right', 530), { action: 'right', repeat: true });
    });

    test('a stalled frame catches up with one step, not a burst', () => {
        const repeater = input.createRepeater({ delay: 380, interval: 120 });
        repeater.update('up', 0);
        assert.equal(repeater.update('up', 2000).repeat, true);
        assert.equal(repeater.update('up', 2016), null);
        assert.equal(repeater.update('up', 2110), null);
        assert.equal(repeater.update('up', 2120).repeat, true);
    });

    test('a direction already held when menus open waits for a release', () => {
        const repeater = input.createRepeater();
        repeater.hold('left');
        assert.equal(repeater.update('left', 0), null);
        assert.equal(repeater.update('left', 5000), null);
        assert.equal(repeater.update(null, 5016), null);
        assert.equal(repeater.update('left', 5032).action, 'left');
    });
});

describe('touch geometry', () => {
    const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

    test('pickRect: inside wins, else the nearest within slop, else none', () => {
        const rects = [rect(0, 100, 70, 70), rect(82, 100, 70, 70)];
        assert.equal(input.pickRect(30, 130, rects), 0);
        assert.equal(input.pickRect(100, 130, rects), 1);
        assert.equal(input.pickRect(78, 130, rects, 20), 1, 'the gap goes to the nearer arrow');
        assert.equal(input.pickRect(74, 130, rects, 20), 0);
        assert.equal(input.pickRect(78, 130, rects, 0), -1);
        assert.equal(input.pickRect(400, 130, rects, 50), -1);
        assert.equal(input.pickRect(30, 130, [rect(0, 0, 0, 0), rects[0]]), 1, 'hidden buttons never match');
    });

    test('pad axes follow the buttons, so the quarter-turned view swipes the right way', () => {
        assert.deepEqual(input.padAxes(rect(0, 100, 70, 70), rect(82, 100, 70, 70)), { ux: 1, uy: 0, vx: -0, vy: 1 });
        // rotate(90deg): the pad's x runs down the screen, its down points left.
        assert.deepEqual(input.padAxes(rect(300, 20, 70, 70), rect(300, 102, 70, 70)), { ux: 0, uy: 1, vx: -1, vy: 0 });
        assert.deepEqual(input.padAxes(null, null), { ux: 1, uy: 0, vx: 0, vy: 1 });
    });

    function tracker(kind, rects, actions, start) {
        return {
            kind, rects, actions,
            axes: kind === 'move' ? input.padAxes(rects[0], rects[1]) : null,
            startX: start[0], startY: start[1], slop: 50, swipeAt: 30, index: -1, swipe: false,
        };
    }

    test('move pad: slide between the arrows without lifting, and swipe down for down', () => {
        const rects = [rect(0, 100, 70, 70), rect(82, 100, 70, 70), rect(34, 178, 84, 40)];
        const move = tracker('move', rects, ['left', 'right', 'down'], [117, 135]);
        const step = (x, y, first = false) => {
            Object.assign(move, input.steerTouch(move, x, y, first));
            return input.touchActions(move);
        };
        assert.deepEqual(step(117, 135, true), ['right']);
        assert.deepEqual(step(77, 135), ['right'], 'the gap keeps the nearer arrow');
        assert.deepEqual(step(30, 135), ['left']);
        assert.deepEqual(step(30, 160), ['left'], 'a short drop is not a swipe');
        assert.deepEqual(step(30, 167), ['left', 'down'], 'a swipe down adds down');
        assert.deepEqual(step(30, 158), ['left', 'down'], 'and holds through a small wobble back');
        assert.deepEqual(step(30, 140), ['left']);
        assert.deepEqual(step(76, 200), ['down'], 'the crouch button is down alone');
        assert.deepEqual(step(600, 135), [], 'far off the pad lets go');
    });

    test('move pad in the CSS-rotated view: the swipe follows the pad, not the screen', () => {
        // The pad turned a quarter clockwise: left above right on screen, the
        // pad's down pointing to the screen's left.
        const rects = [rect(300, 20, 70, 70), rect(300, 102, 70, 70), rect(258, 54, 40, 84)];
        const move = tracker('move', rects, ['left', 'right', 'down'], [335, 137]);
        Object.assign(move, input.steerTouch(move, 335, 137, true));
        assert.deepEqual(input.touchActions(move), ['right']);
        Object.assign(move, input.steerTouch(move, 335, 177));
        assert.deepEqual(input.touchActions(move), ['right'], 'screen-down is along the pad, not a swipe');
        Object.assign(move, input.steerTouch(move, 335, 60));
        assert.deepEqual(input.touchActions(move), ['left'], 'sliding up the screen reaches the left arrow');
        Object.assign(move, input.steerTouch(move, 300, 137));
        assert.deepEqual(input.touchActions(move), ['right', 'down'], 'screen-left is the pad\'s down');
    });

    test('action pad: a thumb keeps its button until it is clearly on the other', () => {
        const rects = [rect(500, 200, 64, 64), rect(578, 240, 92, 92)];
        const action = tracker('action', rects, ['whirl', 'jump'], [624, 286]);
        Object.assign(action, input.steerTouch(action, 624, 286, true));
        assert.deepEqual(input.touchActions(action), ['jump']);
        Object.assign(action, input.steerTouch(action, 572, 250));
        assert.deepEqual(input.touchActions(action), ['jump'], 'the gap keeps jump held');
        Object.assign(action, input.steerTouch(action, 540, 230));
        assert.deepEqual(input.touchActions(action), ['whirl']);
        const late = tracker('action', rects, ['whirl', 'jump'], [700, 100]);
        Object.assign(late, input.steerTouch(late, 700, 100, true));
        assert.deepEqual(input.touchActions(late), [], 'a touch well away from both presses nothing');
    });
});

// --- the controller with fake DOM objects --------------------------------------

describe('controller: keyboard', () => {
    test('during play game keys latch and their default is prevented', () => {
        const { controller, key } = setup();
        const right = key('keydown', 'ArrowRight');
        const jump = key('keydown', 'Space');
        assert.equal(right.defaultPrevented, true);
        assert.equal(jump.defaultPrevented, true);
        expectControls(controller.controls(), { right: true, jump: true, jumpPressed: true });
        expectControls(controller.controls(), { right: true, jump: true });
        assert.equal(key('keydown', 'Space', { repeat: true }).defaultPrevented, true);
        expectControls(controller.controls(), { right: true, jump: true });
        key('keyup', 'Space');
        key('keyup', 'ArrowRight');
        expectControls(controller.controls(), {});
        assert.equal(key('keydown', 'Tab').defaultPrevented, false, 'other keys are left alone');
    });

    test('Escape and P latch pausePressed once; a held Escape does not pause again', () => {
        const { controller, key } = setup();
        key('keydown', 'Escape');
        expectControls(controller.controls(), { pausePressed: true });
        key('keydown', 'Escape', { repeat: true });
        expectControls(controller.controls(), {});
        key('keyup', 'Escape');
        key('keydown', 'KeyP');
        assert.equal(controller.controls().pausePressed, true);
    });

    test('keys typed into form controls or dialogs, or with Ctrl/Alt/Meta, are not stolen', () => {
        const { controller, key, element } = setup();
        const field = element('input', { type: 'text' });
        const range = element('input', { type: 'range' });
        const dialog = element('dialog', { open: '' });
        const inside = element('button', {}, dialog);
        for (const target of [field, range, inside]) {
            const event = key('keydown', 'Space', { target });
            assert.equal(event.defaultPrevented, false);
        }
        assert.equal(key('keydown', 'KeyA', { ctrlKey: true }).defaultPrevented, false);
        assert.equal(key('keydown', 'KeyX', { metaKey: true }).defaultPrevented, false);
        expectControls(controller.controls(), {});
    });

    test('Space on a focused button is left to the button, but other game keys still play', () => {
        const { controller, key, element } = setup();
        const button = element('button');
        assert.equal(key('keydown', 'Space', { target: button }).defaultPrevented, false);
        assert.equal(key('keydown', 'KeyK', { target: button }).defaultPrevented, true);
        expectControls(controller.controls(), { jump: true, jumpPressed: true });
    });

    test('keyups always release, even into a form control, and window blur drops held keys', () => {
        const { controller, key, element, win } = setup();
        key('keydown', 'ArrowLeft');
        key('keyup', 'ArrowLeft', { target: element('textarea') });
        expectControls(controller.controls(), {});
        key('keydown', 'ArrowRight');
        win.dispatch('blur');
        expectControls(controller.controls(), {});
    });

    test('outside play keys become menu actions and latch nothing for play', () => {
        const { controller, key, menu, state, element } = setup({ playing: false });
        assert.equal(key('keydown', 'ArrowDown').defaultPrevented, false, 'unhandled: default kept');
        state.menuResult = true;
        assert.equal(key('keydown', 'ArrowUp').defaultPrevented, true, 'handled: default prevented');
        key('keydown', 'ArrowUp', { repeat: true });
        key('keydown', 'KeyD');
        key('keydown', 'Enter');
        key('keydown', 'Enter', { repeat: true });
        key('keydown', 'Space');
        key('keydown', 'Escape');
        key('keydown', 'KeyP');
        key('keydown', 'KeyQ');
        assert.deepEqual(menu.map(({ action, repeat }) => [action, repeat]), [
            ['down', false], ['up', false], ['up', true], ['right', false], ['confirm', false], ['confirm', false], ['back', false], ['pause', false],
        ]);
        menu.length = 0;
        key('keydown', 'Enter', { target: element('button') });
        key('keydown', 'Space', { target: element('a', { href: '#' }) });
        const dialog = element('dialog', { open: '' });
        key('keydown', 'Escape', { target: element('button', {}, dialog) });
        key('keydown', 'ArrowDown', { target: element('select') });
        assert.deepEqual(menu, [], 'buttons, links, native dialogs and form controls keep their own keys');
        state.playing = true;
        expectControls(controller.controls(), {}, 'the Space that confirmed does not jump');
    });

    test('keyboardMenus: false leaves menu keys to the game', () => {
        const { key, menu } = setup({ playing: false, keyboardMenus: false });
        key('keydown', 'ArrowDown');
        key('keydown', 'Escape');
        key('keydown', 'Enter');
        assert.deepEqual(menu, []);
    });

    test('a root element scopes the keys to the game', () => {
        const page = fakePage();
        const game = page.element('main');
        const elsewhere = page.element('nav');
        const controller = input.create({ document: page.doc, window: page.win, navigator: {}, root: game });
        page.doc.dispatch('keydown', { code: 'Space', target: page.element('button', {}, elsewhere) });
        page.doc.dispatch('keydown', { code: 'KeyX', target: page.element('div', {}, elsewhere) });
        expectControls(controller.controls(), {});
        page.doc.dispatch('keydown', { code: 'KeyX', target: page.doc.body });
        page.doc.dispatch('keydown', { code: 'ArrowRight', target: page.element('canvas', {}, game) });
        expectControls(controller.controls(), { whirl: true, whirlPressed: true, right: true });
    });
});

describe('controller: gamepad', () => {
    test('during play controls() polls the pad: A is an edge, held for variable jumps', () => {
        const pads = fakeGamepads();
        const { controller, devices } = setup({ gamepads: pads });
        const pad = pads.pad();
        expectControls(controller.controls(), {});
        assert.equal(controller.lastDevice, 'keyboard', 'a pad at rest does not take over');
        pad.press(0);
        pad.stick(0.8, 0);
        expectControls(controller.controls(), { right: true, jump: true, jumpPressed: true });
        assert.equal(controller.lastDevice, 'gamepad');
        assert.deepEqual(devices, ['gamepad']);
        expectControls(controller.controls(), { right: true, jump: true });
        pad.press(0, false);
        pad.press(2);
        pad.stick(0, 0.9);
        expectControls(controller.controls(), { down: true, whirl: true, whirlPressed: true });
        pad.press(2, false);
        pad.stick(0, 0);
        pad.press(9);
        expectControls(controller.controls(), { pausePressed: true });
        expectControls(controller.controls(), {});
    });

    test('keyboard and gamepad combine', () => {
        const pads = fakeGamepads();
        const { controller, key } = setup({ gamepads: pads });
        const pad = pads.pad();
        key('keydown', 'ArrowLeft');
        pad.press(1);
        expectControls(controller.controls(), { left: true, whirl: true, whirlPressed: true });
        assert.equal(controller.lastDevice, 'gamepad');
        key('keydown', 'KeyX');
        assert.equal(controller.lastDevice, 'keyboard');
    });

    test('menus: d-pad and stick navigate with repeat, A confirms, B backs, Start pauses', () => {
        const pads = fakeGamepads();
        const { controller, menu, win } = setup({ playing: false, gamepads: pads });
        const pad = pads.pad();
        win.dispatch('gamepadconnected', { gamepad: pad });
        assert.equal(controller.lastDevice, 'gamepad');
        assert.equal(pads.queued(), 1, 'a connected pad starts the menu poll');
        pad.press(13);
        for (let time = 0; time <= 640; time += 16) pads.frame(time);
        pad.press(13, false);
        pads.frame(656);
        pad.stick(-0.9, 0.1);
        pads.frame(672);
        pad.stick(0, 0);
        pad.press(0);
        pads.frame(688);
        pads.frame(704);
        pad.press(0, false);
        pad.press(1);
        pads.frame(720);
        pad.press(1, false);
        pad.press(9);
        pads.frame(736);
        assert.deepEqual(menu.map(({ action, repeat, device }) => [action, repeat, device]), [
            ['down', false, 'gamepad'], ['down', true, 'gamepad'], ['down', true, 'gamepad'], ['down', true, 'gamepad'],
            ['left', false, 'gamepad'], ['confirm', false, 'gamepad'], ['back', false, 'gamepad'], ['pause', false, 'gamepad'],
        ]);
        // 60 fps frames: at once, then the first frame past 380 ms, then every 120 ms.
        assert.deepEqual(menu.slice(0, 4).map(({ at }) => at), [0, 384, 512, 624]);
        assert.equal(controller.controls().jumpPressed, false, 'menu presses never latch for play');
    });

    test('the A that confirms Play does not also jump when the run starts', () => {
        const pads = fakeGamepads();
        const { controller, menu, state, win } = setup({ playing: false, gamepads: pads });
        const pad = pads.pad();
        win.dispatch('gamepadconnected', { gamepad: pad });
        state.menuResult = (action) => {
            if (action === 'confirm') {
                state.playing = true;
                controller.clear();
            }
            return true;
        };
        pad.press(0);
        pads.frame(16);
        assert.deepEqual(menu.map(({ action }) => action), ['confirm']);
        expectControls(controller.controls(), { jump: true }, 'held, but no edge');
        pad.press(0, false);
        controller.controls();
        pad.press(0);
        expectControls(controller.controls(), { jump: true, jumpPressed: true });
    });

    test('Start pauses play once; the same held Start does not then fire the pause menu', () => {
        const pads = fakeGamepads();
        const { controller, menu, state, win } = setup({ gamepads: pads });
        const pad = pads.pad();
        win.dispatch('gamepadconnected', { gamepad: pad });
        pad.press(9);
        pad.press(13);
        assert.equal(controller.controls().pausePressed, true);
        state.playing = false;
        controller.clear();
        pads.frame(16);
        pads.frame(600);
        assert.deepEqual(menu, [], 'neither the held Start nor the held d-pad acts in the menu');
        pad.press(9, false);
        pad.press(13, false);
        pads.frame(616);
        pad.press(9);
        pads.frame(632);
        assert.deepEqual(menu.map(({ action }) => action), ['pause']);
    });

    test('clear() drops keys and edges but keeps a held pad from re-pressing', () => {
        const pads = fakeGamepads();
        const { controller, key } = setup({ gamepads: pads });
        const pad = pads.pad();
        pad.press(0);
        key('keydown', 'ArrowRight');
        controller.clear();
        expectControls(controller.controls(), { jump: true }, 'A went down before clear() and was never read: no edge');
        key('keydown', 'KeyX');
        controller.clear();
        expectControls(controller.controls(), { jump: true });
    });

    // A pause and its resume: keys still held through them keep the hero
    // running (a real keyboard stops repeating → once Escape is pressed, so
    // nothing would bring it back), while unread presses are dropped.
    test('clear({ keepHeld: true }) keeps held keys through a pause and drops only the edges', () => {
        const { controller, state, key } = setup();
        key('keydown', 'ArrowRight');
        expectControls(controller.controls(), { right: true });
        key('keydown', 'Escape');
        assert.equal(controller.controls().pausePressed, true);
        // The game pauses: menus own the keyboard now.
        state.playing = false;
        controller.clear({ keepHeld: true });
        key('keyup', 'Escape');
        key('keydown', 'Escape'); // resumes from the menu (not a play key)
        state.playing = true;
        controller.clear({ keepHeld: true });
        key('keyup', 'Escape');
        expectControls(controller.controls(), { right: true }, 'still running on resume, with no pause edge');
        // A jump pressed but never read before the pause does not fire after it.
        key('keydown', 'Space');
        controller.clear({ keepHeld: true });
        expectControls(controller.controls(), { right: true, jump: true });
        key('keyup', 'Space');
        // A key let go during the pause is released as usual.
        state.playing = false;
        key('keyup', 'ArrowRight');
        state.playing = true;
        controller.clear({ keepHeld: true });
        expectControls(controller.controls(), {});
        // The full clear (play starting or ending) still drops held keys.
        key('keydown', 'ArrowLeft');
        controller.clear();
        expectControls(controller.controls(), {});
    });

    test('the menu poll stops when the pad leaves, and the hints fall back', () => {
        const pads = fakeGamepads();
        const { controller, devices, win } = setup({ playing: false, gamepads: pads });
        const pad = pads.pad();
        win.dispatch('gamepadconnected', { gamepad: pad });
        pads.frame(16);
        assert.equal(pads.queued(), 1);
        pads.unplug(0);
        win.dispatch('gamepaddisconnected', { gamepad: pad });
        assert.equal(controller.lastDevice, 'keyboard');
        assert.deepEqual(devices, ['gamepad', 'keyboard']);
        pads.frame(32);
        assert.equal(pads.queued(), 0, 'no pads, no polling');
    });

    test('getGamepads throwing (blocked by policy) is treated as no pads', () => {
        const { controller } = setup({ navigator: { getGamepads() { throw new Error('blocked'); } } });
        expectControls(controller.controls(), {});
    });
});

describe('controller: touch', () => {
    // Lays the built buttons out on a 844x390 landscape phone screen.
    function layOut(controller, { rotated = false } = {}) {
        const buttons = Object.fromEntries(controller.touchLayer.querySelectorAll('button').map((button) => [button.dataset.input, button]));
        const place = (button, left, top, width, height) => {
            // rotate(90deg) about the top left, pinned at the screen's right
            // edge (390 wide in portrait): local (x, y) -> screen (390 - y, x).
            button.rect = rotated ? { left: 390 - top - height, top: left, width: height, height: width } : { left, top, width, height };
        };
        place(buttons.left, 20, 230, 74, 74);
        place(buttons.right, 106, 230, 74, 74);
        place(buttons.down, 55, 312, 90, 42);
        place(buttons.whirl, 640, 190, 66, 66);
        place(buttons.jump, 720, 240, 100, 100);
        const centre = (button) => ({ clientX: button.rect.left + button.rect.width / 2, clientY: button.rect.top + button.rect.height / 2 });
        return { buttons, centre };
    }

    function pads(controller) {
        const [move, action] = controller.touchLayer.children;
        return { move, action };
    }

    test('builds two pads of DOM buttons inside touchRoot, hidden until asked', () => {
        const { controller, touchRoot, doc } = setup({ touch: true });
        const layer = controller.touchLayer;
        assert.equal(layer.parentNode, touchRoot);
        assert.equal(layer.className, 'rj-touch');
        assert.equal(layer.dataset.visible, 'false');
        assert.equal(layer.getAttribute('aria-hidden'), 'true');
        assert.equal(layer.inert, true);
        const buttons = layer.querySelectorAll('button');
        assert.deepEqual(buttons.map((button) => button.dataset.input), ['left', 'right', 'down', 'whirl', 'jump']);
        assert.ok(buttons.every((button) => button.tabIndex === -1 && button.type === 'button' && button.getAttribute('aria-label')));
        assert.ok(doc.getElementById('rj-input-style'), 'the default skin is added once');
        controller.setTouchVisible(true);
        assert.equal(layer.dataset.visible, 'true');
        assert.equal(layer.getAttribute('aria-hidden'), null);
        assert.equal(controller.touchVisible, true);
    });

    test('multi-touch: hold right and tap jump; slide right to left without lifting', () => {
        const { controller, win, devices } = setup({ touch: true, touchVisible: true });
        const { buttons, centre } = layOut(controller);
        const { move, action } = pads(controller);
        win.dispatch('pointerdown', { pointerType: 'touch', pointerId: 1 });
        const down = move.dispatch('pointerdown', { pointerType: 'touch', pointerId: 1, ...centre(buttons.right) });
        assert.equal(down.defaultPrevented, true);
        assert.deepEqual(move.captured, [1]);
        assert.equal(controller.lastDevice, 'touch');
        assert.deepEqual(devices, ['touch']);
        action.dispatch('pointerdown', { pointerType: 'touch', pointerId: 2, ...centre(buttons.jump) });
        expectControls(controller.controls(), { right: true, jump: true, jumpPressed: true });
        assert.equal(buttons.right.dataset.pressed, 'true');
        assert.equal(buttons.jump.dataset.pressed, 'true');
        win.dispatch('pointerup', { pointerType: 'touch', pointerId: 2 });
        expectControls(controller.controls(), { right: true });
        assert.equal(buttons.jump.dataset.pressed, undefined);
        // Slide across the gap to the left arrow.
        win.dispatch('pointermove', { pointerType: 'touch', pointerId: 1, clientX: 102, clientY: 267 });
        assert.equal(controller.controls().right, true, 'the gap keeps the nearer arrow');
        win.dispatch('pointermove', { pointerType: 'touch', pointerId: 1, ...centre(buttons.left) });
        expectControls(controller.controls(), { left: true });
        assert.equal(buttons.left.dataset.pressed, 'true');
        assert.equal(buttons.right.dataset.pressed, undefined);
        win.dispatch('pointercancel', { pointerType: 'touch', pointerId: 1 });
        expectControls(controller.controls(), {});
        assert.equal(buttons.left.dataset.pressed, undefined);
    });

    test('whirl by sliding off jump, and crouch by swipe or button', () => {
        const { controller, win } = setup({ touch: true, touchVisible: true });
        const { buttons, centre } = layOut(controller);
        const { move, action } = pads(controller);
        action.dispatch('pointerdown', { pointerType: 'touch', pointerId: 5, ...centre(buttons.jump) });
        controller.controls();
        win.dispatch('pointermove', { pointerType: 'touch', pointerId: 5, ...centre(buttons.whirl) });
        expectControls(controller.controls(), { whirl: true, whirlPressed: true });
        win.dispatch('pointerup', { pointerType: 'touch', pointerId: 5 });
        const start = centre(buttons.left);
        move.dispatch('pointerdown', { pointerType: 'touch', pointerId: 6, ...start });
        win.dispatch('pointermove', { pointerType: 'touch', pointerId: 6, clientX: start.clientX, clientY: start.clientY + 40 });
        expectControls(controller.controls(), { left: true, down: true });
        assert.equal(buttons.down.dataset.pressed, 'true', 'a swipe lights the crouch button');
        win.dispatch('pointerup', { pointerType: 'touch', pointerId: 6 });
        move.dispatch('pointerdown', { pointerType: 'touch', pointerId: 7, ...centre(buttons.down) });
        expectControls(controller.controls(), { down: true });
    });

    test('in the quarter-turned portrait view the same thumbs do the same things', () => {
        const { controller, win } = setup({ touch: true, touchVisible: true });
        const { buttons, centre } = layOut(controller, { rotated: true });
        const { move, action } = pads(controller);
        move.dispatch('pointerdown', { pointerType: 'touch', pointerId: 1, ...centre(buttons.right) });
        action.dispatch('pointerdown', { pointerType: 'touch', pointerId: 2, ...centre(buttons.jump) });
        expectControls(controller.controls(), { right: true, jump: true, jumpPressed: true });
        win.dispatch('pointermove', { pointerType: 'touch', pointerId: 1, ...centre(buttons.left) });
        assert.equal(controller.controls().left, true);
        // The pad's down is the screen's left once turned.
        const at = centre(buttons.left);
        win.dispatch('pointermove', { pointerType: 'touch', pointerId: 1, clientX: at.clientX - 40, clientY: at.clientY });
        expectControls(controller.controls(), { left: true, down: true, jump: true });
    });

    test('touches are ignored while hidden or out of play, and clear() lets go of them', () => {
        const { controller, state, win } = setup({ touch: true });
        const { buttons, centre } = layOut(controller);
        const { move, action } = pads(controller);
        const hidden = move.dispatch('pointerdown', { pointerType: 'touch', pointerId: 1, ...centre(buttons.right) });
        assert.equal(hidden.defaultPrevented, false);
        controller.setTouchVisible(true);
        state.playing = false;
        action.dispatch('pointerdown', { pointerType: 'touch', pointerId: 2, ...centre(buttons.jump) });
        state.playing = true;
        expectControls(controller.controls(), {});
        move.dispatch('pointerdown', { pointerType: 'touch', pointerId: 3, ...centre(buttons.right) });
        controller.clear();
        assert.equal(buttons.right.dataset.pressed, undefined);
        win.dispatch('pointermove', { pointerType: 'touch', pointerId: 3, ...centre(buttons.left) });
        expectControls(controller.controls(), {});
        move.dispatch('pointerdown', { pointerType: 'touch', pointerId: 4, ...centre(buttons.right) });
        controller.setTouchVisible(false);
        expectControls(controller.controls(), {});
        move.dispatch('pointerdown', { pointerType: 'mouse', button: 2, pointerId: 9, ...centre(buttons.right) });
        expectControls(controller.controls(), {});
    });

    test('a thumb held on ▶ through a pause keeps running on resume; one lifted meanwhile does not', () => {
        const { controller, state, win } = setup({ touch: true, touchVisible: true });
        const { buttons, centre } = layOut(controller);
        const { move, action } = pads(controller);
        move.dispatch('pointerdown', { pointerType: 'touch', pointerId: 1, ...centre(buttons.right) });
        action.dispatch('pointerdown', { pointerType: 'touch', pointerId: 2, ...centre(buttons.jump) });
        expectControls(controller.controls(), { right: true, jump: true, jumpPressed: true });
        // Pause: the pads hide but keep the thumbs; the jump thumb lifts meanwhile.
        state.playing = false;
        controller.clear({ keepHeld: true });
        controller.setTouchVisible(false, { keepHeld: true });
        win.dispatch('pointerup', { pointerType: 'touch', pointerId: 2 });
        // Resume.
        state.playing = true;
        controller.setTouchVisible(true);
        controller.clear({ keepHeld: true });
        expectControls(controller.controls(), { right: true });
        assert.equal(buttons.right.dataset.pressed, 'true');
        win.dispatch('pointerup', { pointerType: 'touch', pointerId: 1 });
        expectControls(controller.controls(), {});
        // Hiding without keepHeld (play over) still lets go of every thumb.
        move.dispatch('pointerdown', { pointerType: 'touch', pointerId: 3, ...centre(buttons.right) });
        controller.setTouchVisible(false);
        expectControls(controller.controls(), {});
    });

    test('a mouse click means the keyboard hints', () => {
        const { controller, win } = setup({ device: 'touch' });
        assert.equal(controller.lastDevice, 'touch');
        win.dispatch('pointerdown', { pointerType: 'mouse', pointerId: 1 });
        assert.equal(controller.lastDevice, 'keyboard');
        win.dispatch('pointerdown', { pointerType: 'pen', pointerId: 2 });
        assert.equal(controller.lastDevice, 'touch');
    });
});

// Rev-Whirl: stand still, hold Whirl (or Down) for up to 0.8 s, let go. The
// engine needs the hold on every step, with one press edge at the start.
describe('Rev-Whirl holds from every device', () => {
    const steps = 96; // 0.8 s of 1/120 s steps
    function holdsFor(read, flag) {
        const first = read();
        let held = first[flag];
        for (let step = 1; step < steps; step++) {
            const controls = read();
            held &&= controls[flag];
            if (flag === 'whirl') assert.equal(controls.whirlPressed, false, 'one press edge only');
        }
        return { first, held };
    }

    test('keyboard: X, J and Shift hold whirl; ArrowDown and S hold down', () => {
        for (const code of ['KeyX', 'KeyJ', 'ShiftLeft', 'ShiftRight']) {
            const { controller, key } = setup();
            key('keydown', code);
            // Auto-repeat while the key is held never makes a new press.
            const read = () => {
                key('keydown', code, { repeat: true });
                return controller.controls();
            };
            const { first, held } = holdsFor(read, 'whirl');
            assert.equal(first.whirlPressed, true, `${code} presses once`);
            assert.equal(held, true, `${code} stays held`);
            key('keyup', code);
            expectControls(controller.controls(), {});
        }
        for (const code of ['ArrowDown', 'KeyS']) {
            const { controller, key } = setup();
            key('keydown', code);
            assert.equal(holdsFor(() => controller.controls(), 'down').held, true, `${code} holds down`);
        }
    });

    test('touch: a thumb resting on Whirl holds it; the crouch button holds down', () => {
        const { controller, win, touchLayer } = (() => {
            const made = setup({ touch: true, touchVisible: true });
            return { ...made, touchLayer: made.controller.touchLayer };
        })();
        const buttons = Object.fromEntries(touchLayer.querySelectorAll('button').map((button) => [button.dataset.input, button]));
        buttons.left.rect = { left: 20, top: 230, width: 74, height: 74 };
        buttons.right.rect = { left: 106, top: 230, width: 74, height: 74 };
        buttons.down.rect = { left: 55, top: 312, width: 90, height: 42 };
        buttons.whirl.rect = { left: 640, top: 190, width: 66, height: 66 };
        buttons.jump.rect = { left: 720, top: 240, width: 100, height: 100 };
        const [move, action] = touchLayer.children;
        action.dispatch('pointerdown', { pointerType: 'touch', pointerId: 3, clientX: 673, clientY: 223 });
        const { first, held } = holdsFor(() => controller.controls(), 'whirl');
        assert.equal(first.whirlPressed, true);
        assert.equal(held, true, 'Whirl stays held while the thumb rests on it');
        win.dispatch('pointerup', { pointerType: 'touch', pointerId: 3 });
        expectControls(controller.controls(), {});
        move.dispatch('pointerdown', { pointerType: 'touch', pointerId: 4, clientX: 100, clientY: 333 });
        assert.equal(holdsFor(() => controller.controls(), 'down').held, true, 'the crouch button holds down');
    });

    test('gamepad: B or X held holds whirl; the stick or d-pad held down holds down', () => {
        for (const button of [1, 2]) {
            const pads = fakeGamepads();
            const { controller } = setup({ gamepads: pads });
            const pad = pads.pad();
            controller.controls();
            pad.press(button);
            const { first, held } = holdsFor(() => controller.controls(), 'whirl');
            assert.equal(first.whirlPressed, true, `button ${button} presses once`);
            assert.equal(held, true, `button ${button} stays held`);
        }
        for (const hold of [(pad) => pad.stick(0, 0.9), (pad) => pad.press(13)]) {
            const pads = fakeGamepads();
            const { controller } = setup({ gamepads: pads });
            const pad = pads.pad();
            hold(pad);
            assert.equal(holdsFor(() => controller.controls(), 'down').held, true);
        }
    });
});

test('destroy() removes listeners, the touch layer and its skin', () => {
    const pads = fakeGamepads();
    const { controller, key, doc, win, touchRoot } = setup({ touch: true, gamepads: pads });
    pads.pad().press(0);
    win.dispatch('gamepadconnected', {});
    controller.destroy();
    controller.destroy();
    assert.equal(touchRoot.children.length, 0);
    assert.equal(doc.getElementById('rj-input-style'), null);
    assert.equal(doc.listenerCount() + win.listenerCount(), 0);
    key('keydown', 'Space');
    pads.frame(16);
    assert.equal(pads.queued(), 0);
    assert.equal(controller.pollMenu(), 0);
});

test('two controllers share one skin until the last is destroyed', () => {
    const page = fakePage();
    const make = () => input.create({ document: page.doc, window: page.win, navigator: {}, touchRoot: page.element('div') });
    const first = make();
    const second = make();
    assert.equal(page.doc.head.children.filter((node) => node.id === 'rj-input-style').length, 1);
    first.destroy();
    assert.ok(page.doc.getElementById('rj-input-style'));
    second.destroy();
    assert.equal(page.doc.getElementById('rj-input-style'), null);
});

test('the module attaches to globalThis.Rumblejack.input', () => {
    assert.equal(globalThis.Rumblejack.input, input);
    assert.equal(input.DEADZONE, 0.35);
});
