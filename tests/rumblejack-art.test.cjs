'use strict';

// Rumblejack art: drawRun, cards, title, particles and cache behaviour, run in
// Node against a recording 2D context that tracks the real transform matrix.

const assert = require('node:assert/strict');
const { test } = require('node:test');

// ------------------------------------------------------------- mock canvas
function multiply(m, n) {
    return {
        a: m.a * n.a + m.c * n.b, b: m.b * n.a + m.d * n.b,
        c: m.a * n.c + m.c * n.d, d: m.b * n.c + m.d * n.d,
        e: m.a * n.e + m.c * n.f + m.e, f: m.b * n.e + m.d * n.f + m.f,
    };
}

// Canvas keeps its transform in 32-bit floats, as Chromium does.
const f32 = (m) => ({ a: Math.fround(m.a), b: Math.fround(m.b), c: Math.fround(m.c), d: Math.fround(m.d), e: Math.fround(m.e), f: Math.fround(m.f) });
const IDENTITY = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

class MockContext {
    constructor(canvas) {
        this.canvas = canvas;
        this.m = { ...IDENTITY };
        this.stack = [];
        this.globalAlpha = 1;
        this.lineWidth = 1;
        this.fillStyle = '#000';
        this.strokeStyle = '#000';
        this.font = '10px sans-serif';
        this.calls = 0;
        this.blits = [];
    }

    getTransform() { return f32(this.m); }
    setTransform(a, b, c, d, e, f) {
        this.m = typeof a === 'object' ? { a: a.a, b: a.b, c: a.c, d: a.d, e: a.e, f: a.f } : { a, b, c, d, e, f };
    }
    resetTransform() { this.m = { ...IDENTITY }; }
    transform(a, b, c, d, e, f) { this.m = multiply(this.m, { a, b, c, d, e, f }); }
    translate(x, y) { this.m = multiply(this.m, { a: 1, b: 0, c: 0, d: 1, e: x, f: y }); }
    scale(x, y) { this.m = multiply(this.m, { a: x, b: 0, c: 0, d: y, e: 0, f: 0 }); }
    rotate(r) { this.m = multiply(this.m, { a: Math.cos(r), b: Math.sin(r), c: -Math.sin(r), d: Math.cos(r), e: 0, f: 0 }); }
    save() { this.stack.push({ m: { ...this.m }, globalAlpha: this.globalAlpha }); }
    restore() {
        const top = this.stack.pop();
        if (top) Object.assign(this, top);
    }
    drawImage(image, ...args) {
        this.calls++;
        for (const value of args) assert.ok(Number.isFinite(value), `drawImage got ${args}`);
        if (args.length === 8) this.blits.push({ image, m: f32(this.m), sw: args[2], sh: args[3], dx: args[4], dy: args[5], dw: args[6], dh: args[7] });
    }
    createLinearGradient() { return { addColorStop() {} }; }
    createRadialGradient() { return { addColorStop() {} }; }
    createPattern() { return null; }
    measureText(text) { return { width: String(text).length * 10 }; }
    getImageData() { return { data: new Uint8ClampedArray(4) }; }
}
const NOOP = ['beginPath', 'closePath', 'moveTo', 'lineTo', 'arc', 'arcTo', 'ellipse', 'quadraticCurveTo', 'bezierCurveTo', 'rect', 'roundRect',
    'fill', 'stroke', 'clip', 'fillRect', 'strokeRect', 'clearRect', 'fillText', 'strokeText', 'setLineDash'];
for (const name of NOOP) {
    MockContext.prototype[name] = function noop(...args) {
        this.calls++;
        for (const value of args) {
            if (typeof value === 'number') assert.ok(Number.isFinite(value), `${name} got a non-finite argument`);
        }
    };
}

class MockCanvas {
    constructor(width = 300, height = 150) {
        this.width = width;
        this.height = height;
        this.context = null;
        MockCanvas.live.add(this);
    }

    getContext() {
        this.context ||= new MockContext(this);
        return this.context;
    }
}
MockCanvas.live = new Set();

globalThis.OffscreenCanvas = MockCanvas;
globalThis.Path2D = class { moveTo() {} lineTo() {} quadraticCurveTo() {} bezierCurveTo() {} closePath() {} arc() {} rect() {} };

require('../games/rumblejack/js/levels.js');
require('../games/rumblejack/js/engine.js');
require('../games/rumblejack/js/sprites.js');
require('../games/rumblejack/js/renderer.js');
const { autopilot } = require('./rumblejack-autopilot.cjs');

const R = globalThis.Rumblejack;
const A = R.art;
// Real page sizes: desktop 1280x720 page and the phone's rotated 844x390 stage.
const SCREENS = {
    desktop: { width: 1280, height: 720, scale: 1280 / 880 },
    phone: { width: 1266, height: 585, scale: 1.1073298454284668 },
    odd: { width: 1688, height: 680, scale: 680 / 450 },
};

function screen(kind) {
    const { width, height, scale } = SCREENS[kind];
    const canvas = new MockCanvas(width, height);
    const ctx = canvas.getContext('2d');
    return { ctx, scale, viewWidth: width / scale };
}

// Draws one frame the way game.js frames it (margin 24, scale + translate).
function frame(view, run, time, particles = [], cameraY) {
    const { ctx, scale, viewWidth } = view;
    ctx.setTransform(scale, 0, 0, scale, -24 * scale, 0);
    const camera = R.cameraTarget(run, viewWidth, R.VIEW_HEIGHT);
    R.drawRun(ctx, run, viewWidth + 48, camera.x - 24, time, particles, cameraY ?? camera.y);
}

function play(course, seconds, onFrame) {
    const run = R.createRun(course);
    const particles = [];
    let time = 0;
    for (let step = 0; step < Math.round(seconds / R.STEP); step++) {
        R.update(run, autopilot(run, R));
        for (const event of run.events) R.burst(particles, event, false);
        run.events.length = 0;
        if (step % 8 === 0) {
            time += 8 * R.STEP;
            R.advanceParticles(particles, 8 * R.STEP);
            onFrame(run, time, particles);
        }
    }
    return run;
}

test('the renderer and sprites keep their exports', () => {
    for (const name of ['drawRun', 'drawCard', 'drawTitleScene', 'burst', 'advanceParticles', 'drawHero', 'releaseCaches', 'warmCaches', 'setReducedMotion']) {
        assert.equal(typeof R[name], 'function', name);
    }
    for (const name of ['drawEnemy', 'drawNet', 'drawSeed', 'drawPuff', 'heroBody', 'stepLength']) assert.equal(typeof A[name], 'function', name);
});

test('every course draws mid-run at desktop and phone sizes', () => {
    for (const course of R.courses) {
        for (const kind of ['desktop', 'phone']) {
            const view = screen(kind);
            play(course, 14, (run, time, particles) => frame(view, run, time, particles));
            assert.ok(view.ctx.calls > 1000, `${course.id} ${kind} drew`);
            assert.equal(view.ctx.stack.length, 0, 'save/restore balanced');
        }
    }
});

test('backdrop and terrain caches are copied 1:1 at any device scale', () => {
    for (const kind of ['desktop', 'phone', 'odd']) {
        R.releaseCaches(null);
        const view = screen(kind);
        const run = R.createRun(R.courses[0]);
        for (let i = 0; i < 3; i++) R.update(run, autopilot(run, R));
        frame(view, run, 1);
        view.ctx.blits.length = 0;
        frame(view, run, 1.02);
        const device = view.ctx.blits.filter((b) => b.m.a === 1 && b.m.d === 1 && b.m.b === 0 && b.m.c === 0);
        assert.ok(device.length >= 6, `${kind}: sky, layers and terrain chunks use device blits (${device.length})`);
        for (const blit of device) {
            assert.equal(blit.dw, blit.sw, `${kind}: blit width is 1:1`);
            assert.equal(blit.dh, blit.sh, `${kind}: blit height is 1:1`);
            assert.ok(Number.isInteger(blit.dw) && Number.isInteger(blit.dh), `${kind}: whole device pixels`);
            assert.ok(Number.isInteger(blit.dx) && Number.isInteger(blit.dy), `${kind}: snapped to device pixels`);
        }
        // Repeated parallax tiles butt together exactly: no 1-px gap or overlap.
        const byImage = new Map();
        for (const blit of device) byImage.set(blit.image, [...(byImage.get(blit.image) || []), blit]);
        let tiled = 0;
        for (const blits of byImage.values()) {
            if (blits.length < 2) continue;
            tiled++;
            blits.sort((a, b) => a.dx - b.dx);
            for (let i = 1; i < blits.length; i++) assert.equal(blits[i].dx, blits[i - 1].dx + blits[i - 1].dw, `${kind}: tiles abut`);
        }
        assert.ok(tiled >= 1, `${kind}: a parallax layer repeats across the screen`);
        // Neighbouring terrain chunks share an edge too.
        const chunks = device.filter((b) => b.sw < b.image.width).sort((a, b) => a.dx - b.dx);
        for (let i = 1; i < chunks.length; i++) {
            if (chunks[i].image !== chunks[i - 1].image && chunks[i].dx < chunks[i - 1].dx + chunks[i - 1].dw + 2) {
                assert.equal(chunks[i].dx, chunks[i - 1].dx + chunks[i - 1].dw, `${kind}: chunks abut`);
            }
        }
    }
});

test('enemies are drawn by kind on the engine enemy clock', () => {
    const course = R.courses.find((c) => c.puffs.some((p) => p[2] === 'bot') && c.puffs.some((p) => p[2] === 'hopper'));
    assert.ok(course, 'a course has bots and hoppers');
    const view = screen('desktop');
    const real = A.drawEnemy;
    const seen = [];
    A.drawEnemy = (ctx, pos, ...rest) => {
        seen.push(pos);
        return real(ctx, pos, ...rest);
    };
    try {
        for (let index = 0; index < course.puffs.length; index++) {
            const run = R.createRun(course);
            const anchor = course.puffs[index][0];
            run.player.x = anchor - 200;
            run.time = 7.3;
            run.enemyTime = 5.1;
            seen.length = 0;
            view.ctx.setTransform(view.scale, 0, 0, view.scale, 0, 0);
            R.drawRun(view.ctx, run, view.viewWidth, anchor - 400, 1, [], 0);
            const expected = R.puffPosition(course, index, 5.1);
            const drawn = seen.find((pos) => Math.abs(pos.x - expected.x) < 1e-9 && pos.kind === expected.kind);
            assert.ok(drawn, `enemy ${index} (${expected.kind}) drawn at its enemy-clock position`);
        }
    } finally {
        A.drawEnemy = real;
    }
});

test('Little Devil nets are drawn and bounce on the net event', () => {
    const course = R.courses[0];
    const view = screen('phone');
    const run = R.createRun(course);
    const net = { x: run.player.x + 120, w: 240, y: 470 };
    run.nets = [net];
    const real = A.drawNet;
    const hits = [];
    A.drawNet = (ctx, n, time, hit) => {
        hits.push({ n, hit });
        return real(ctx, n, time, hit);
    };
    try {
        const particles = [];
        frame(view, run, 1, particles, 0);
        assert.equal(hits.length, 1);
        assert.equal(hits[0].hit, null);
        R.burst(particles, { type: 'net', x: net.x + 100, y: net.y }, false);
        assert.ok(particles.length > 0, 'net bounce has particles');
        R.advanceParticles(particles, .1);
        frame(view, run, 1.1, particles, 0);
        assert.equal(hits.length, 2);
        assert.ok(hits[1].hit && hits[1].hit.x === net.x + 100 && hits[1].hit.age > 0, 'the net dips where the hero landed');
    } finally {
        A.drawNet = real;
    }
});

test('every event bursts safely, seeds never make rings and particles stay bounded', () => {
    const types = ['jump', 'land', 'whirl', 'spring', 'boost', 'pop', 'bump', 'respawn', 'seed', 'gem', 'checkpoint', 'finish',
        'skid', 'ball', 'rev', 'revmax', 'release', 'loop', 'ramp', 'hurt', 'scatter', 'shake', 'net', 'mystery', '', null];
    for (const reduced of [false, true]) {
        const particles = [];
        for (const type of types) R.burst(particles, { type, x: 100, y: 200, power: .8, kind: 'bot', chain: 3, count: 6, left: 2 }, reduced);
        for (let i = 0; i < 40; i++) R.burst(particles, { type: 'finish', x: 10, y: 10 }, reduced);
        assert.ok(particles.length <= 340, `bounded (${particles.length})`);
        const view = screen('desktop');
        view.ctx.setTransform(1, 0, 0, 1, 0, 0);
        R.advanceParticles(particles, .05);
    }
    R.burst(null, { type: 'jump', x: 0, y: 0 });
    R.burst([], null);
    R.burst([], { type: 'jump' });
    const seed = [];
    for (let i = 0; i < 6; i++) R.burst(seed, { type: 'seed', x: 50 + i * 20, y: 300 }, false);
    assert.ok(seed.length > 0);
    assert.equal(seed.filter((p) => p.kind === 'ring').length, 0, 'no ring outlines for seed pickups');
    assert.equal(seed.filter((p) => p.kind === 'pip').length, 1, 'a quick stream shows one +1 at a time');
    R.setReducedMotion(false);
});

test('releaseCaches keeps memory to the active course and theme', () => {
    R.releaseCaches(null);
    const view = screen('phone');
    for (const course of R.courses) {
        R.releaseCaches(course);
        play(course, 6, (run, time) => frame(view, run, time));
        const stats = A.cacheStats();
        assert.equal(stats.courses, 1, `${course.id}: only its own chunks are cached`);
        assert.ok(stats.chunks <= 6, `${course.id}: chunk count bounded (${stats.chunks})`);
        assert.ok(stats.layers <= 4, `${course.id}: only one theme's layers (${stats.layers})`);
        assert.ok(stats.pixels < 12e6, `${course.id}: cache pixels bounded (${stats.pixels})`);
    }
    R.releaseCaches(null);
    const empty = A.cacheStats();
    assert.equal(empty.courses + empty.chunks + empty.layers + empty.skies, 0);
});

test('a tiny colour-probe canvas never evicts the game caches', () => {
    R.releaseCaches(null);
    const view = screen('phone');
    const course = R.courses[1];
    play(course, 2, (run, time) => frame(view, run, time));
    const before = A.cacheStats();
    const probe = new MockCanvas(4, 4).getContext('2d');
    const fake = R.createRun(course);
    fake.player.x = -99999;
    probe.setTransform(1, 0, 0, 1, 0, -(R.VIEW_HEIGHT - 3));
    R.drawRun(probe, fake, 4, 2000, 0, []);
    assert.deepEqual(A.cacheStats(), before);
});

test('cards, the title scene and the hero draw in every shape', () => {
    for (const [index, course] of R.courses.entries()) {
        const canvas = new MockCanvas(720, 300);
        R.drawCard(canvas, course, index);
        assert.ok(canvas.context.calls > 200, `${course.id} card drew`);
        assert.ok(course.loops?.length, `${course.id} has a loop to frame`);
    }
    for (const reduced of [false, true]) {
        R.setReducedMotion(reduced);
        for (const [w, h] of [[1280, 720], [390, 844], [768, 1024], [320, 180]]) {
            const canvas = new MockCanvas(w, h);
            const ctx = canvas.getContext('2d');
            for (const t of [0, 1.7, 3.2, 4.9, 6.8]) R.drawTitleScene(ctx, w, h, t);
            assert.equal(ctx.stack.length, 0);
        }
    }
    R.setReducedMotion(false);
    const ctx = new MockCanvas(400, 400).getContext('2d');
    const states = ['idle', 'run', 'skid', 'jump', 'ball', 'fall', 'rev', 'dash', 'hurt', 'loop', 'victory', 'unknown'];
    for (const state of states) {
        for (const speed of [0, 400, 800, 1350]) R.drawHero(ctx, 100, 200, { state, speed, vx: speed, vy: -300, time: 1.2, rim: '#ffc46b', hurtTime: .6, shield: 1 });
    }
    R.drawHero(ctx, 0, 0);
    assert.equal(ctx.stack.length, 0);
});

test('the hero marker shows when he flies above the view', () => {
    const view = screen('desktop');
    const run = R.createRun(R.courses[2]);
    run.player.y = -60;
    run.player.floor = null;
    run.player.vy = -200;
    const real = R.drawHero;
    const calls = [];
    R.drawHero = (ctx, x, y, o) => {
        calls.push(o);
        return real(ctx, x, y, o);
    };
    try {
        frame(view, run, 1, [], 0);
    } finally {
        R.drawHero = real;
    }
    assert.equal(calls.length, 2, 'hero plus his off-screen badge');
    assert.ok(calls[1].scale < 1);
});

test('the title logo builds its letter art once, not on every frame', () => {
    R.releaseCaches(null);
    for (const [w, h] of [[1280, 720], [844, 390]]) {
        const canvas = new MockCanvas(w, h);
        const ctx = canvas.getContext('2d');
        R.drawTitleScene(ctx, w, h, 1);
        const before = MockCanvas.live.size;
        // Same moment every frame: the scene itself needs nothing new, so any
        // canvas made here would be the logo rebuilding (it once made 22 a frame).
        for (let i = 0; i < 30; i++) R.drawTitleScene(ctx, w, h, 1);
        assert.equal(MockCanvas.live.size - before, 0, `${w}x${h}: no canvases created after the first title frame`);
    }
});

test('no effect draws a closed ring, and every burst stays within its shapes', () => {
    const types = ['jump', 'land', 'whirl', 'spring', 'boost', 'pop', 'bump', 'respawn', 'seed', 'gem', 'checkpoint', 'finish',
        'skid', 'ball', 'rev', 'revmax', 'release', 'loop', 'ramp', 'hurt', 'scatter', 'shake', 'net'];
    for (const reduced of [false, true]) {
        for (const type of types) {
            const particles = [];
            R.burst(particles, { type, x: 100, y: 200, power: 1, kind: 'bot', chain: 3, count: 6, left: 2 }, reduced);
            assert.equal(particles.filter((p) => p.kind === 'ring').length, 0, `${type}: no ring particles`);
        }
    }
    R.setReducedMotion(false);
});

test('seed pickups draw behind the hero, start behind the seed and stay few', () => {
    const view = screen('desktop');
    const run = R.createRun(R.courses[0]);
    run.player.vx = 1100;
    frame(view, run, 1, [], 0);
    const particles = [];
    for (let i = 0; i < 20; i++) R.burst(particles, { type: 'seed', x: 500 + i * 30, y: 300 }, false);
    const pickups = particles.filter((p) => p.kind !== 'pip');
    assert.ok(pickups.length > 0);
    assert.ok(pickups.every((p) => p.back), 'wings, leaves and sparks are drawn in the behind-the-hero pass');
    const wings = particles.filter((p) => p.kind === 'wing');
    assert.ok(wings.length <= 6, `live wings capped (${wings.length})`);
    assert.ok(wings.every((p) => p.maxLife <= .3), 'wings are short-lived at speed');
    assert.ok(wings[0].x < 500 - 30, 'wings start behind the seed along the run');
    assert.equal(particles.filter((p) => p.kind === 'pip').length, 1);
    // Both passes draw, and between them every particle is drawn exactly once.
    const ctx = new MockCanvas(400, 400).getContext('2d');
    ctx.calls = 0;
    A.drawParticles(ctx, particles);
    const all = ctx.calls;
    ctx.calls = 0;
    A.drawParticles(ctx, particles, 'back');
    const back = ctx.calls;
    ctx.calls = 0;
    A.drawParticles(ctx, particles, 'front');
    assert.equal(back + ctx.calls, all);
    assert.ok(back > 0 && ctx.calls > 0);
});

test('the title hero runs clear of the menu buttons', () => {
    const real = R.drawHero;
    let seen = null;
    R.drawHero = (ctx, x, y, o) => {
        if (o?.scale === 1.3) seen = { x: ctx.getTransform().a * x + ctx.getTransform().e, k: ctx.getTransform().a };
        return real(ctx, x, y, o);
    };
    try {
        for (const [w, h, heroLeft] of [[844, 390, 397], [1280, 720, 418], [390, 844, 200]]) {
            const ctx = new MockCanvas(w, h).getContext('2d');
            for (const t of [.6, 1.5, 3, 5]) {
                R.drawTitleScene(ctx, w, h, t, { heroLeft });
                // His trailing scarf reaches ~60 units behind his feet.
                assert.ok(seen.x - 60 * seen.k >= heroLeft - 1, `${w}x${h} t=${t}: hero clear of the menu (${Math.round(seen.x)})`);
                assert.ok(seen.x + 40 * seen.k <= w, `${w}x${h}: hero on screen`);
            }
        }
    } finally {
        R.drawHero = real;
    }
});

test('warmCaches gets a course ready before its first frame', async () => {
    const course = R.courses[1];
    const view = screen('phone');
    R.releaseCaches(null);
    let before = MockCanvas.live.size;
    const run = R.createRun(course);
    frame(view, run, 1, [], 0);
    const cold = MockCanvas.live.size - before;
    R.releaseCaches(null);
    assert.ok(R.warmCaches(course, view.scale, view.viewWidth + 48), 'warm-up scheduled');
    for (let i = 0; i < 200 && A.cacheStats().layers < 4; i++) await new Promise((resolve) => setTimeout(resolve, 30));
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(A.cacheStats().layers, 4, 'backdrop layers built in idle time');
    before = MockCanvas.live.size;
    frame(view, R.createRun(course), 1, [], 0);
    const warm = MockCanvas.live.size - before;
    assert.ok(warm <= cold / 3, `first frame builds far less after warm-up (${warm} vs ${cold} canvases)`);
});
