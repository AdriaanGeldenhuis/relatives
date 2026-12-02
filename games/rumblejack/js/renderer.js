'use strict';

// Rumblejack renderer: bold parallax worlds, chunk-cached terrain, juicy particles,
// course cards and the animated title backdrop. Sprites live in sprites.js.
(() => {
    const R = Rumblejack;
    const { groundAt, puffPosition } = R;
    const A = R.art;
    const {
        TAU, random, clamp, lerp, makeCanvas, scaleOf, bucket, sprite, blit, fillOval, inkOval, ink, polyPath,
        stroke, twinkle, starPath, glowSprite,
    } = A;
    const VIEW = R.VIEW_HEIGHT || 450;
    const TW = 1024; // parallax tile width (world units)
    const BAND_BOTTOM = VIEW + 90;

    // ---------------------------------------------------------------- themes
    const THEMES = {
        fernfall: {
            id: 'fernfall', kind: 'forest',
            sky: [[0, '#2696ee'], [.4, '#62c9f8'], [.72, '#c2f1ff'], [1, '#fff0b0']],
            sun: { x: .8, y: 66, core: '#fffbe2', glow: '#ffe98a', rays: '#fff6c4' },
            rim: '#8fe04c', rimLight: '#e2ff86', rimDark: '#3e9a2c', drip: '#5bb83a',
            soil: '#d8713c', bands: ['#e99353', '#c05a2e', '#eba062', '#a8482a'], deep: '#5c2018',
            stone: '#f5ac72', stoneShade: '#c26b3c', root: '#6e3420', outline: '#2a1218',
            pit: '#3fd6e6', pitLight: '#d6ffff', fg: '#0b5034', fgLight: '#1f8a4a',
            dust: '#fff3d0', dustLine: '#b48a5a', mote: '#fff7a8', ledgeTop: '#8fe04c', debris: 'leaf', floorFill: '#0a3438',
        },
        emberglass: {
            id: 'emberglass', kind: 'cave',
            sky: [[0, '#1c0838'], [.36, '#3a1270'], [.72, '#6a2296'], [1, '#b4458a']],
            sun: { x: .3, y: 470, core: '#ff9a3c', glow: '#ff7a2a' },
            // Magma-lit glassy crust: amber rims, orange drips, glass-white highlights.
            rim: '#ffb042', rimLight: '#fff4c4', rimDark: '#c85a1a', drip: '#ff7a2a',
            soil: '#6b2aa0', bands: ['#7c39b4', '#5a218c', '#8d48c4', '#4c1a7a'], deep: '#1e0838',
            stone: '#ffb04a', stoneShade: '#d4602a', root: '#3a1266', outline: '#16052c',
            pit: '#ff6a2a', pitLight: '#ffd27a', fg: '#2a0d52', fgLight: '#5a28a0',
            dust: '#ffe2c8', dustLine: '#b86a4a', mote: '#ffb35a', ledgeTop: '#ffb042',
            bounce: '#ff8a3a', heroRim: '#ffc46b', debris: 'shard', floorFill: '#2a0c58',
        },
        cloudcap: {
            id: 'cloudcap', kind: 'sky',
            sky: [[0, '#1886ff'], [.42, '#4fb9ff'], [.78, '#a6e0ff'], [1, '#ecf9ff']],
            sun: { x: .22, y: 70, core: '#ffffff', glow: '#fff6c8', rays: '#ffffff' },
            rim: '#7cf0a6', rimLight: '#e6fff0', rimDark: '#27b083', drip: '#4fd49a',
            soil: '#ff83bd', bands: ['#ffa2d0', '#ee67a8', '#ffb3d8', '#d9579a'], deep: '#9c3478',
            stone: '#ffffff', stoneShade: '#ffc6e2', root: '#c24b8a', outline: '#5a1446',
            pit: '#f2f9ff', pitLight: '#ffffff', fg: '#ffffff', fgLight: '#d8ecff',
            dust: '#ffffff', dustLine: '#9ab4e0', mote: '#ffffff', ledgeTop: '#7cf0a6', debris: 'tuft', floorFill: '#9ccaf6',
        },
    };
    const smoothstep = (a, b, x) => {
        const t = clamp((x - a) / (b - a), 0, 1);
        return t * t * (3 - 2 * t);
    };
    const themeOf = (course) => THEMES[course?.theme] || THEMES[course?.id] || THEMES.fernfall;

    // ------------------------------------------------------ parallax layers
    const layerStore = new Map();
    const LAYERS = {
        forest: [{ f: .07, yf: .04, top: 110, cap: 2 }, { f: .19, yf: .1, top: 150, cap: 2 }, { f: .38, yf: .2, top: 80, cap: 2 }, { f: .64, yf: .34, top: 236, cap: 2 }],
        cave: [{ f: .07, yf: .04, top: -40, cap: 2 }, { f: .19, yf: .1, top: 120, cap: 2 }, { f: .38, yf: .2, top: -40, cap: 2 }, { f: .64, yf: .34, top: 250, cap: 2 }],
        sky: [{ f: .07, yf: .04, top: 110, cap: 2 }, { f: .19, yf: .1, top: 140, cap: 2 }, { f: .38, yf: .2, top: 110, cap: 2 }, { f: .64, yf: .34, top: 250, cap: 2 }],
    };

    function wrap(x, half, fn) {
        fn(x);
        if (x - half < 0) fn(x + TW);
        if (x + half > TW) fn(x - TW);
    }

    function wave(g, n, base, amp, seed, color, flat = .5) {
        // A seamless rolling silhouette with n peaks across the tile.
        const step = TW / n;
        const yAt = (i) => {
            const k = ((i % n) + n) % n;
            return base - (flat + random(k, seed) * (1 - flat)) * amp;
        };
        g.beginPath();
        g.moveTo(-step, BAND_BOTTOM);
        g.lineTo(-step, yAt(-1));
        for (let i = -1; i <= n; i++) {
            const x0 = i * step;
            const x1 = x0 + step;
            const y0 = yAt(i);
            const y1 = yAt(i + 1);
            const dip = Math.max(y0, y1) + amp * .35;
            g.quadraticCurveTo(x0 + step * .25, y0 - amp * .02, x0 + step * .5, (y0 + dip) / 2);
            g.quadraticCurveTo(x0 + step * .75, y1 - amp * .02, x1, y1);
        }
        g.lineTo(TW + step, BAND_BOTTOM);
        g.closePath();
        g.fillStyle = color;
        g.fill();
    }

    function blobs(g, circles, color) {
        g.beginPath();
        for (const [x, y, r] of circles) {
            g.moveTo(x + r, y);
            g.arc(x, y, r, 0, TAU);
        }
        g.fillStyle = color;
        g.fill();
    }

    function canopy(g, x, y, size, seed, base, light, shade, outline) {
        const circles = [];
        for (let i = 0; i < 6; i++) {
            const a = i / 6 * TAU + random(seed, i) * .6;
            circles.push([x + Math.cos(a) * size * .62, y + Math.sin(a) * size * .42, size * (.42 + random(seed, i + 9) * .22)]);
        }
        circles.push([x, y - size * .1, size * .6]);
        if (outline) {
            g.lineWidth = 5;
            g.strokeStyle = outline;
            for (const [cx, cy, r] of circles) { g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.stroke(); }
        }
        blobs(g, circles.map(([cx, cy, r]) => [cx + r * .12, cy + r * .2, r]), shade);
        blobs(g, circles.map(([cx, cy, r]) => [cx, cy, r * .92]), base);
        blobs(g, circles.map(([cx, cy, r]) => [cx - r * .22, cy - r * .3, r * .5]), light);
    }

    function cloudShape(g, x, y, w, seed, top, shade, outline) {
        const circles = [];
        const n = 5 + Math.floor(random(seed, 1) * 3);
        for (let i = 0; i < n; i++) {
            const t = i / (n - 1);
            const r = w * (.16 + Math.sin(t * Math.PI) * .2 + random(seed, i + 3) * .06);
            circles.push([x - w / 2 + t * w, y - r * .55, r]);
        }
        if (outline) {
            g.lineWidth = 4;
            g.strokeStyle = outline;
            for (const [cx, cy, r] of circles) { g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.stroke(); }
            g.beginPath();
            g.roundRect(x - w / 2 - w * .1, y - w * .1, w * 1.2, w * .2, w * .1);
            g.stroke();
        }
        blobs(g, circles, shade);
        g.beginPath();
        g.roundRect(x - w / 2 - w * .1, y - w * .1, w * 1.2, w * .2, w * .1);
        g.fillStyle = shade;
        g.fill();
        blobs(g, circles.map(([cx, cy, r]) => [cx - r * .08, cy - r * .16, r * .9]), top);
    }

    function crystalShape(g, x, y, size, light, mid, dark, outline, lean = 0) {
        const shards = [[-.55, .55, .5], [0, 1, .62], [.5, .7, .45], [-.25, .45, .35]];
        for (const [dx, h, w] of shards) {
            const bx = x + dx * size * .8;
            const tip = [bx + lean * size * .3 + dx * size * .3, y - h * size * 1.6];
            const pts = [[bx - w * size * .4, y], [bx - w * size * .45, y - h * size * 1.1], tip, [bx + w * size * .45, y - h * size * 1.1], [bx + w * size * .4, y]];
            polyPath(g, pts);
            if (outline) ink(g, mid, outline, 1.8);
            else { g.fillStyle = mid; g.fill(); }
            polyPath(g, [pts[1], tip, [bx, y - h * size * 1.1], [bx, y]]);
            g.fillStyle = light;
            g.fill();
            polyPath(g, [[bx, y - h * size * 1.1], tip, pts[3], pts[4], [bx, y]]);
            g.fillStyle = dark;
            g.fill();
        }
    }

    function fernFrond(g, x, y, length, angle, color, rib, width = 1) {
        g.save();
        g.translate(x, y);
        g.rotate(angle);
        g.beginPath();
        g.moveTo(0, 0);
        g.quadraticCurveTo(length * .5, -length * .12, length, 0);
        g.strokeStyle = rib;
        g.lineWidth = 2.5 * width;
        g.stroke();
        g.fillStyle = color;
        const leaves = 9;
        for (let i = 1; i < leaves; i++) {
            const t = i / leaves;
            const px = length * t;
            const py = -length * .12 * 4 * t * (1 - t) * .5;
            const l = length * .22 * (1 - t * .7) * width;
            for (const side of [-1, 1]) {
                g.beginPath();
                g.moveTo(px, py);
                g.quadraticCurveTo(px + l * .3, py + side * l * .7, px + l * .55, py + side * l);
                g.quadraticCurveTo(px + l * .1, py + side * l * .4, px, py);
                g.fill();
            }
        }
        g.restore();
    }

    function paintForest(g, i) {
        if (i === 0) {
            wave(g, 6, 228, 120, 11, '#a5dce0', .35);
            wave(g, 8, 268, 90, 12, '#7fc6cf', .3);
            const mist = g.createLinearGradient(0, 230, 0, 360);
            mist.addColorStop(0, '#ffffff00');
            mist.addColorStop(1, '#e8fbffcc');
            g.fillStyle = mist;
            g.fillRect(0, 230, TW, BAND_BOTTOM - 230);
            return;
        }
        if (i === 1) {
            // Jungle cliffs with turquoise waterfalls.
            const cliffs = [[0, 250, 300], [300, 214, 210], [510, 262, 230], [740, 228, 284]];
            for (const [cx, top, w] of cliffs) {
                wrap(cx + w / 2, w / 2 + 20, (mx) => {
                    const x = mx - w / 2;
                    g.beginPath();
                    g.moveTo(x, BAND_BOTTOM);
                    g.lineTo(x + 8, top + 18);
                    g.quadraticCurveTo(x + 10, top, x + 30, top);
                    g.lineTo(x + w - 30, top - 6);
                    g.quadraticCurveTo(x + w - 8, top - 4, x + w - 6, top + 16);
                    g.lineTo(x + w, BAND_BOTTOM);
                    g.closePath();
                    g.fillStyle = '#3fa58c';
                    g.fill();
                    for (let k = 0; k < 5; k++) {
                        const lx = x + 20 + random(cx, k) * (w - 40);
                        stroke(g, [[lx, top + 30 + random(cx, k + 5) * 40], [lx - 6, top + 110 + random(cx, k + 8) * 90]], '#2f8a76', 4);
                    }
                    g.fillStyle = '#5cc79c';
                    g.fillRect(x + 8, top + 8, w - 14, 7);
                    canopy(g, x + w * .25, top - 4, 34, cx + 1, '#3fb46c', '#7ae07c', '#2c9258');
                    canopy(g, x + w * .7, top - 8, 40, cx + 2, '#3fb46c', '#7ae07c', '#2c9258');
                });
            }
            for (const fall of FALLS) {
                wrap(fall.x, fall.w, (x) => {
                    const grad = g.createLinearGradient(0, fall.top, 0, BAND_BOTTOM);
                    grad.addColorStop(0, '#c8ffff');
                    grad.addColorStop(.2, '#6ef2ff');
                    grad.addColorStop(1, '#3fd0ea');
                    g.beginPath();
                    g.moveTo(x - fall.w / 2 - 4, fall.top - 4);
                    g.quadraticCurveTo(x, fall.top - 12, x + fall.w / 2 + 4, fall.top - 4);
                    g.lineTo(x + fall.w / 2 + 2, BAND_BOTTOM);
                    g.lineTo(x - fall.w / 2 - 2, BAND_BOTTOM);
                    g.closePath();
                    g.fillStyle = grad;
                    g.fill();
                    for (let k = 0; k < 4; k++) {
                        const lx = x - fall.w / 2 + 5 + k * (fall.w - 10) / 3;
                        stroke(g, [[lx, fall.top], [lx + (k - 1.5) * 1.5, BAND_BOTTOM]], '#ffffff66', 2);
                    }
                    blobs(g, [[x - fall.w * .6, 400, 20], [x, 394, 26], [x + fall.w * .6, 402, 20]], '#ecffffdd');
                });
            }
            return;
        }
        if (i === 2) {
            // Emerald forest: tall trees and tree ferns.
            g.fillStyle = '#1f8a52';
            g.fillRect(0, 380, TW, BAND_BOTTOM - 380);
            for (let k = 0; k < 7; k++) {
                const x = k * TW / 7 + random(k, 21) * 70;
                const top = 150 + random(k, 22) * 80;
                wrap(x, 110, (tx) => {
                    g.beginPath();
                    g.moveTo(tx - 10, BAND_BOTTOM);
                    g.quadraticCurveTo(tx - 6, top + 80, tx - 4, top);
                    g.lineTo(tx + 6, top);
                    g.quadraticCurveTo(tx + 8, top + 80, tx + 14, BAND_BOTTOM);
                    g.closePath();
                    g.fillStyle = '#3d7a6a';
                    g.fill();
                    stroke(g, [[tx - 1, top + 20], [tx, BAND_BOTTOM]], '#5a9a84', 3);
                    if (k % 3 === 1) {
                        for (let f = 0; f < 7; f++) fernFrond(g, tx, top, 64 + random(k, f) * 20, -Math.PI / 2 + (f - 3) * .52, '#3aa27a', '#2a7a62', 1.3);
                    } else canopy(g, tx, top - 10, 58 + random(k, 23) * 18, k, '#38a576', '#7fd89a', '#2a8566');
                });
            }
            const floor = g.createLinearGradient(0, 380, 0, BAND_BOTTOM);
            floor.addColorStop(0, '#2a8a64');
            floor.addColorStop(1, '#1a5a58');
            g.fillStyle = floor;
            g.fillRect(0, 380, TW, BAND_BOTTOM - 380);
            blobs(g, Array.from({ length: 17 }, (_, k) => [k * 64 + 32, 392 + random(k, 24) * 10, 34 + random(k, 25) * 14]), '#2f9a6c');
            blobs(g, Array.from({ length: 17 }, (_, k) => [k * 64 + 26, 386 + random(k, 24) * 10, 18 + random(k, 25) * 8]), '#52c27e');
            return;
        }
        // Near bushes with flowers.
        const circles = Array.from({ length: 22 }, (_, k) => [k * TW / 22 + random(k, 31) * 20, 330 + random(k, 32) * 34, 30 + random(k, 33) * 22]);
        const wrapped = circles.flatMap(([x, y, r]) => [[x, y, r], [x - TW, y, r], [x + TW, y, r]]);
        g.lineWidth = 6;
        g.strokeStyle = '#0c5a30';
        for (const [x, y, r] of wrapped) { g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke(); }
        g.fillStyle = '#0c5a30';
        g.fillRect(0, 360, TW, BAND_BOTTOM - 360);
        blobs(g, wrapped, '#14843f');
        blobs(g, wrapped.map(([x, y, r]) => [x - r * .2, y - r * .28, r * .55]), '#3fbf58');
        // Undergrowth falls into cool shadow with trunks, never a flat green slab.
        const under = g.createLinearGradient(0, 362, 0, BAND_BOTTOM);
        under.addColorStop(0, '#14843f');
        under.addColorStop(.45, '#0e5a44');
        under.addColorStop(1, '#0a3438');
        g.fillStyle = under;
        g.fillRect(0, 362, TW, BAND_BOTTOM - 362);
        for (let k = 0; k < 9; k++) {
            const x = (k + .3) * TW / 9 + random(k, 36) * 50;
            wrap(x, 20, (tx) => {
                polyPath(g, [[tx - 9, BAND_BOTTOM], [tx - 6, 372], [tx + 6, 372], [tx + 11, BAND_BOTTOM]]);
                g.fillStyle = '#0a3a30';
                g.fill();
                stroke(g, [[tx - 2, 380], [tx - 1, BAND_BOTTOM]], '#155a44', 2.4);
            });
        }
        for (let k = 0; k < 26; k++) {
            const x = random(k, 41) * TW;
            const y = 316 + random(k, 42) * 40;
            const pink = k % 3 !== 0;
            wrap(x, 8, (fx) => {
                for (let p = 0; p < 5; p++) fillOval(g, fx + Math.cos(p / 5 * TAU) * 3.4, y + Math.sin(p / 5 * TAU) * 3.4, 2.8, 2.8, pink ? '#ff6fa6' : '#ffe14a');
                fillOval(g, fx, y, 2, 2, pink ? '#fff2a8' : '#ff8a2a');
            });
        }
        for (let k = 0; k < 4; k++) {
            // Red spiky waratah-style blooms on stems.
            const x = (k + .5) * TW / 4 + random(k, 51) * 60;
            wrap(x, 14, (fx) => {
                stroke(g, [[fx, 380], [fx + 3, 300]], '#1f6a30', 3);
                for (let p = 0; p < 9; p++) {
                    const a = -Math.PI / 2 + (p - 4) * .32;
                    stroke(g, [[fx + 3, 296], [fx + 3 + Math.cos(a) * 13, 296 + Math.sin(a) * 15]], '#e8264f', 4);
                }
                fillOval(g, fx + 3, 296, 7, 9, '#ff3d64');
            });
        }
    }

    const FALLS = [{ x: 400, top: 214, w: 34 }, { x: 880, top: 228, w: 26 }];

    function paintCave(g, i) {
        if (i === 0) {
            g.fillStyle = '#3a1468';
            for (let k = 0; k < 14; k++) {
                const x = k * TW / 14 + random(k, 61) * 40;
                const len = 50 + random(k, 62) * 120;
                const w = 14 + random(k, 63) * 26;
                wrap(x, w, (sx) => { polyPath(g, [[sx - w, -40], [sx + w, -40], [sx + 2, len]]); g.fill(); });
            }
            wave(g, 7, 330, 140, 64, '#4a1a7e', .2);
            const haze = g.createLinearGradient(0, 220, 0, 420);
            haze.addColorStop(0, '#c0508a00');
            haze.addColorStop(1, '#c0508a66');
            g.fillStyle = haze;
            g.fillRect(0, 220, TW, BAND_BOTTOM - 220);
            for (let k = 0; k < 40; k++) {
                const x = random(k, 65) * TW;
                const y = 20 + random(k, 66) * 360;
                fillOval(g, x, y, 1.6, 1.6, k % 3 ? '#7ff6ff' : '#ffb35a');
            }
            return;
        }
        if (i === 1) {
            for (let k = 0; k < 6; k++) {
                const x = k * TW / 6 + random(k, 71) * 60;
                const top = 190 + random(k, 72) * 90;
                const w = 46 + random(k, 73) * 30;
                wrap(x, w + 40, (sx) => {
                    polyPath(g, [[sx - w, BAND_BOTTOM], [sx - w * .45, top + 30], [sx - 6, top], [sx + w * .5, top + 40], [sx + w, BAND_BOTTOM]]);
                    g.fillStyle = '#5a2490';
                    g.fill();
                    polyPath(g, [[sx - 6, top], [sx + w * .5, top + 40], [sx + w, BAND_BOTTOM], [sx + w * .2, BAND_BOTTOM]]);
                    g.fillStyle = '#4c1d80';
                    g.fill();
                    const cyan = k % 2 === 0;
                    const glow = g.createRadialGradient(sx, top + 6, 2, sx, top + 6, 70);
                    glow.addColorStop(0, cyan ? '#5ff0ff88' : '#ffa04088');
                    glow.addColorStop(1, cyan ? '#5ff0ff00' : '#ffa04000');
                    g.fillStyle = glow;
                    g.fillRect(sx - 70, top - 64, 140, 140);
                    crystalShape(g, sx, top + 14, 15 + random(k, 74) * 8, cyan ? '#d6ffff' : '#ffe0a0', cyan ? '#4fe6ff' : '#ff9a3a', cyan ? '#1f9ac8' : '#c8501f');
                });
            }
            return;
        }
        if (i === 2) {
            // Stalactites and big rock pillars.
            for (let k = 0; k < 8; k++) {
                const x = k * TW / 8 + random(k, 81) * 50;
                const len = 70 + random(k, 82) * 110;
                const w = 20 + random(k, 83) * 22;
                wrap(x, w, (sx) => {
                    polyPath(g, [[sx - w, -40], [sx + w, -40], [sx + w * .2, len * .6], [sx + 2, len]]);
                    g.fillStyle = '#6a2ca4';
                    g.fill();
                    polyPath(g, [[sx - w, -40], [sx - w * .2, -40], [sx + 2, len], [sx - w * .3, len * .5]]);
                    g.fillStyle = '#8644c0';
                    g.fill();
                    if (k % 2) crystalShape(g, sx + 2, len - 4, 6, '#d6ffff', '#4fe6ff', '#1f9ac8');
                });
            }
            for (let k = 0; k < 4; k++) {
                const x = k * TW / 4 + 80 + random(k, 84) * 80;
                const top = 160 + random(k, 85) * 70;
                const w = 50 + random(k, 86) * 25;
                wrap(x, w + 30, (sx) => {
                    g.beginPath();
                    g.moveTo(sx - w - 20, BAND_BOTTOM);
                    g.quadraticCurveTo(sx - w + 6, top + 120, sx - w * .55, top + 10);
                    g.quadraticCurveTo(sx, top - 16, sx + w * .6, top + 14);
                    g.quadraticCurveTo(sx + w - 4, top + 120, sx + w + 22, BAND_BOTTOM);
                    g.closePath();
                    g.fillStyle = '#6a2ca4';
                    g.fill();
                    g.beginPath();
                    g.moveTo(sx - w * .5, top + 14);
                    g.quadraticCurveTo(sx - w * .1, top - 6, sx + w * .3, top + 6);
                    g.strokeStyle = '#a66ae0';
                    g.lineWidth = 5;
                    g.stroke();
                    for (let b = 0; b < 4; b++) stroke(g, [[sx - w * .6 + b * 6, top + 60 + b * 40], [sx + w * .5 - b * 4, top + 70 + b * 40]], '#5a2296', 5);
                    crystalShape(g, sx + w * .25, top + 70, 10, '#ffe0a0', '#ff9a3a', '#c8501f');
                });
            }
            return;
        }
        // Near rocks and glowing mushrooms.
        const lumps = Array.from({ length: 14 }, (_, k) => [k * TW / 14 + random(k, 91) * 30, 350 + random(k, 92) * 26, 34 + random(k, 93) * 24]);
        const wrapped = lumps.flatMap(([x, y, r]) => [[x, y, r], [x - TW, y, r], [x + TW, y, r]]);
        g.lineWidth = 6;
        g.strokeStyle = '#1e0838';
        for (const [x, y, r] of wrapped) { g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke(); }
        g.fillStyle = '#1e0838';
        g.fillRect(0, 372, TW, BAND_BOTTOM - 372);
        blobs(g, wrapped, '#4a1a84');
        blobs(g, wrapped.map(([x, y, r]) => [x - r * .25, y - r * .3, r * .5]), '#6230a8');
        const low = g.createLinearGradient(0, 374, 0, BAND_BOTTOM);
        low.addColorStop(0, '#4a1a84');
        low.addColorStop(1, '#2a0c58');
        g.fillStyle = low;
        g.fillRect(0, 374, TW, BAND_BOTTOM - 374);
        for (let k = 0; k < 9; k++) {
            const x = random(k, 94) * TW;
            const y = 330 + random(k, 95) * 30;
            wrap(x, 40, (mx) => {
                const glow = g.createRadialGradient(mx, y - 14, 2, mx, y - 14, 34);
                glow.addColorStop(0, '#5ff0ff66');
                glow.addColorStop(1, '#5ff0ff00');
                g.fillStyle = glow;
                g.fillRect(mx - 34, y - 48, 68, 68);
                stroke(g, [[mx, y], [mx + 1, y - 14]], '#d6c8ff', 3);
                g.beginPath();
                g.ellipse(mx + 1, y - 15, 9, 6, 0, Math.PI, TAU);
                g.closePath();
                ink(g, '#5ff0ff', '#14052a', 1.6);
                fillOval(g, mx - 2, y - 18, 2, 1.4, '#ffffff');
            });
        }
    }

    function paintSky(g, i) {
        if (i === 0) {
            for (let k = 0; k < 5; k++) {
                const x = k * TW / 5 + random(k, 101) * 80;
                const y = 150 + random(k, 102) * 110;
                const w = 70 + random(k, 103) * 60;
                wrap(x, w, (sx) => {
                    g.beginPath();
                    g.moveTo(sx - w / 2, y);
                    g.quadraticCurveTo(sx, y - 10, sx + w / 2, y);
                    g.quadraticCurveTo(sx + w * .2, y + w * .35, sx, y + w * .6);
                    g.quadraticCurveTo(sx - w * .2, y + w * .3, sx - w / 2, y);
                    g.fillStyle = '#c4c8f4';
                    g.fill();
                    g.fillStyle = '#dde2fb';
                    g.fillRect(sx - w / 2 + 6, y - 3, w - 12, 4);
                    stroke(g, [[sx + w * .15, y + 2], [sx + w * .15, y + w * .5]], '#e8f0ff', 2);
                });
            }
            for (let k = 0; k < 6; k++) cloudShapeWrap(g, k * TW / 6 + random(k, 104) * 60, 410 + random(k, 105) * 20, 220, k + 40, '#f4fbff', '#cfe4ff');
            return;
        }
        if (i === 1) {
            for (let k = 0; k < 4; k++) cloudShapeWrap(g, k * TW / 4 + random(k, 111) * 90, 300 + random(k, 112) * 50, 230 + random(k, 113) * 70, k + 50, '#ffffff', '#d4e6ff');
            return;
        }
        if (i === 2) {
            // Candy-pink mesas with mint tops.
            for (let k = 0; k < 5; k++) {
                const x = k * TW / 5 + random(k, 121) * 70;
                const top = 170 + random(k, 122) * 100;
                const w = 70 + random(k, 123) * 50;
                wrap(x, w + 30, (sx) => {
                    g.beginPath();
                    g.moveTo(sx - w * .62, BAND_BOTTOM);
                    g.lineTo(sx - w * .5, top + 12);
                    g.quadraticCurveTo(sx - w * .5, top, sx - w * .38, top);
                    g.lineTo(sx + w * .4, top - 4);
                    g.quadraticCurveTo(sx + w * .52, top - 2, sx + w * .5, top + 14);
                    g.lineTo(sx + w * .64, BAND_BOTTOM);
                    g.closePath();
                    // Distant hazy spires: pale, low-saturation and soft-topped so
                    // they never read as ledges you can land on.
                    g.fillStyle = '#c8c2f0';
                    g.fill();
                    g.save();
                    g.clip();
                    for (let b = 0; b < 6; b++) {
                        g.fillStyle = b % 2 ? '#d4cff6' : '#bdb6ea';
                        g.fillRect(sx - w, top + 26 + b * 34, w * 2, 12);
                    }
                    g.fillStyle = '#b3acE4';
                    g.fillRect(sx + w * .18, top, w, BAND_BOTTOM);
                    const fade = g.createLinearGradient(0, top, 0, top + 200);
                    fade.addColorStop(0, '#e6f2ff00');
                    fade.addColorStop(1, '#e6f2ffaa');
                    g.fillStyle = fade;
                    g.fillRect(sx - w, top, w * 2, BAND_BOTTOM - top);
                    g.restore();
                    blobs(g, [[sx - w * .3, top - 2, 9], [sx + w * .05, top - 5, 12], [sx + w * .33, top - 1, 8]], '#ddd9fa');
                });
            }
            return;
        }
        const circles = Array.from({ length: 18 }, (_, k) => [k * TW / 18 + random(k, 131) * 24, 344 + random(k, 132) * 30, 32 + random(k, 133) * 20]);
        const wrapped = circles.flatMap(([x, y, r]) => [[x, y, r], [x - TW, y, r], [x + TW, y, r]]);
        blobs(g, wrapped, '#d9ecff');
        blobs(g, wrapped.map(([x, y, r]) => [x - r * .1, y - r * .14, r * .9]), '#ffffff');
        // The cloud sea deepens into cool blue with soft billows, so it never
        // reads as a flat white floor.
        const sea = g.createLinearGradient(0, 366, 0, BAND_BOTTOM);
        sea.addColorStop(0, '#eef6ff');
        sea.addColorStop(.45, '#cfe6ff');
        sea.addColorStop(1, '#9ccaf6');
        g.fillStyle = sea;
        g.fillRect(0, 366, TW, BAND_BOTTOM - 366);
        for (let row = 0; row < 2; row++) {
            for (let k = 0; k < 7; k++) {
                const bx = k * TW / 7 + random(k, 136 + row) * 60 + row * 70;
                const by = 418 + row * 56 + random(k, 137 + row) * 14;
                const r = 46 + random(k, 138 + row) * 30;
                wrap(bx, r * 1.8, (x) => {
                    g.globalAlpha = .22 - row * .06;
                    fillOval(g, x + r * .25, by + r * .22, r * 1.7, r * .42, '#7fb0e8');
                    g.globalAlpha = .55 - row * .15;
                    fillOval(g, x, by, r * 1.6, r * .36, '#ffffff');
                });
            }
        }
        g.globalAlpha = 1;
        for (let k = 0; k < 9; k++) {
            const x = random(k, 134) * TW;
            const y = 322 + random(k, 135) * 26;
            wrap(x, 40, (bx) => {
                // Pale blush blossoms, well away from the magenta of the
                // bramble puffs that walk in front of them.
                blobs(g, [[bx - 14, y + 6, 15], [bx, y - 4, 19], [bx + 16, y + 6, 14]], '#ffcfe5');
                blobs(g, [[bx - 6, y - 8, 8], [bx + 10, y - 2, 6]], '#ffeaf4');
                for (let p = 0; p < 4; p++) fillOval(g, bx - 14 + p * 9, y - 6 + (p % 2) * 9, 2.6, 2.6, '#ffffff');
            });
        }
    }

    function cloudShapeWrap(g, x, y, w, seed, top, shade) {
        // Puffs reach ~0.92w either side of centre: wrap the whole cloud.
        wrap(x, w, (cx) => cloudShape(g, cx, y, w, seed, top, shade));
    }

    const PAINTERS = { forest: paintForest, cave: paintCave, sky: paintSky };

    // Caches are built at the exact device scale (no rounding), so on the usual
    // plain scale+translate transform every blit is a 1:1 pixel copy. Above the
    // cap, or for odd scales, a snapped scaled copy keeps tiles seamless.
    const cacheScale = (s, cap) => Math.min(s, cap);
    const scaleKey = (s) => s.toFixed(5);

    // Only the active theme's layers and sky are kept: switching theme or
    // resizing drops the rest so cache memory stays bounded on phones.
    let layerOwner = '';
    let skyOwner = '';

    function layerCanvas(T, index, s) {
        const spec = LAYERS[T.kind][index];
        const sl = cacheScale(s, spec.cap);
        const owner = `${T.id}@${scaleKey(s)}`;
        if (owner !== layerOwner) {
            layerStore.clear();
            layerOwner = owner;
        }
        const key = `${T.id}:${index}`;
        let canvas = layerStore.get(key);
        if (!canvas) {
            // Whole-pixel tile width keeps the repeat seamless.
            const pw = Math.round(TW * sl);
            canvas = makeCanvas(pw, (BAND_BOTTOM - spec.top) * sl);
            const g = canvas.getContext('2d');
            g.setTransform(pw / TW, 0, 0, sl, 0, -spec.top * sl);
            g.lineCap = 'round';
            g.lineJoin = 'round';
            PAINTERS[T.kind](g, index);
            canvas.layerScale = sl;
            layerStore.set(key, canvas);
        }
        return canvas;
    }

    // Draws a cached canvas region at whole device pixels.
    function deviceBlit(ctx, m, img, sx, sy, sw, sh, dx, dy, dw, dh) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
        ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
    }

    const plain = (m) => Math.abs(m.b) < 1e-9 && Math.abs(m.c) < 1e-9 && m.a > 0 && Math.abs(m.a - m.d) < 1e-6;

    function liveDetails(ctx, T, index, width, camera, shift, time, s) {
        const spec = LAYERS[T.kind][index];
        const off = ((camera * spec.f) % TW + TW) % TW;
        if (T.kind === 'forest' && index === 1) {
            ctx.lineCap = 'round';
            for (let x0 = -off; x0 < width; x0 += TW) {
                for (const fall of FALLS) {
                    const fx = x0 + fall.x;
                    if (fx < -40 || fx > width + 40) continue;
                    const top = fall.top + shift;
                    for (let d = 0; d < 5; d++) {
                        const span = 210;
                        const y = top + ((time * 150 + d * 44 + fall.x) % span);
                        const lx = fx - fall.w / 2 + 6 + ((d * 7) % (fall.w - 10));
                        ctx.globalAlpha = .8;
                        stroke(ctx, [[lx, y], [lx, y + 18]], '#ffffff', 2.4);
                    }
                    ctx.globalAlpha = .7 + Math.sin(time * 6 + fall.x) * .2;
                    fillOval(ctx, fx, top - 3, fall.w * .62, 4, '#ffffff');
                    ctx.globalAlpha = 1;
                }
            }
        }
        if (T.kind === 'cave' && index === 1) {
            for (let x0 = -off; x0 < width; x0 += TW) {
                for (let k = 0; k < 6; k++) {
                    const x = x0 + k * TW / 6 + random(k, 71) * 60;
                    if (x < -20 || x > width + 20) continue;
                    const top = 190 + random(k, 72) * 90 + shift;
                    const tw = Math.sin(time * 2.2 + k * 1.7);
                    if (tw > .55) twinkle(ctx, x - 4, top - 6, 3 + (tw - .55) * 16, '#ffffff');
                }
            }
        }
    }

    // Tall courses: anchor the backdrop to the course's typical ground so the
    // horizon sits behind the trail, then parallax it as the camera climbs.
    const frames = new WeakMap();
    function courseFrame(course) {
        let frame = frames.get(course);
        if (frame) return frame;
        const H = course.height || VIEW;
        if (H <= VIEW) frame = { typical: 0, offset: 0 };
        else {
            const samples = [];
            for (const trail of course.trails) {
                for (let i = 1; i < trail.length; i++) {
                    const [x0, y0] = trail[i - 1];
                    const [x1, y1] = trail[i];
                    for (let x = x0; x < x1; x += 50) samples.push(y0 + (y1 - y0) * (x - x0) / (x1 - x0));
                }
            }
            samples.sort((a, b) => a - b);
            const ground = samples[Math.floor(samples.length / 2)] ?? H - 100;
            const typical = clamp(ground - VIEW * .66, 0, H - VIEW);
            frame = { typical, offset: clamp(ground - typical - 350, -80, 40) };
        }
        frames.set(course, frame);
        return frame;
    }

    // Sun glow and rays, painted straight into whatever canvas holds the sky.
    // Gradients fade to nothing inside their own radius, so nothing is clipped.
    function paintSun(g, T, x, y) {
        const { sun } = T;
        g.save();
        g.translate(x, y);
        if (T.kind === 'cave') {
            const glow = g.createRadialGradient(0, 0, 10, 0, 0, 380);
            glow.addColorStop(0, `${sun.glow}b0`);
            glow.addColorStop(.4, `${sun.glow}48`);
            glow.addColorStop(1, `${sun.glow}00`);
            g.fillStyle = glow;
            g.fillRect(-380, -380, 760, 760);
            g.restore();
            return;
        }
        for (let i = 0; i < 9; i++) {
            const a = .5 + i * .3 + random(i, 2) * .1;
            const w = .05 + random(i, 3) * .07;
            g.beginPath();
            g.moveTo(0, 0);
            g.arc(0, 0, 640, a - w, a + w);
            g.closePath();
            const ray = g.createRadialGradient(0, 0, 30, 0, 0, 640);
            ray.addColorStop(0, `${sun.rays}55`);
            ray.addColorStop(.6, `${sun.rays}22`);
            ray.addColorStop(1, `${sun.rays}00`);
            g.fillStyle = ray;
            g.fill();
        }
        const glow = g.createRadialGradient(0, 0, 18, 0, 0, 250);
        glow.addColorStop(0, `${sun.glow}ff`);
        glow.addColorStop(.25, `${sun.glow}80`);
        glow.addColorStop(1, `${sun.glow}00`);
        g.fillStyle = glow;
        g.beginPath();
        g.arc(0, 0, 250, 0, TAU);
        g.fill();
        fillOval(g, 0, 0, 40, 40, `${sun.glow}cc`);
        fillOval(g, 0, 0, 31, 31, sun.core);
        g.restore();
    }

    function paintSkyFill(g, T, w) {
        const grad = g.createLinearGradient(0, 0, 0, VIEW);
        for (const [at, color] of T.sky) grad.addColorStop(at, color);
        g.fillStyle = grad;
        g.fillRect(0, -40, w, VIEW + 80);
        paintSun(g, T, w * T.sun.x, T.sun.y);
    }

    const skyStore = new Map();
    function skyCanvas(T, width, s) {
        const ss = cacheScale(s, 2);
        const w = Math.ceil(width / 32) * 32;
        const owner = `${T.id}@${scaleKey(s)}`;
        if (owner !== skyOwner) {
            skyStore.clear();
            skyOwner = owner;
        }
        let canvas = skyStore.get(w);
        if (canvas) return canvas;
        skyStore.clear();
        canvas = makeCanvas(w * ss, (VIEW + 60) * ss);
        // Opaque: copying it needs no blending.
        const g = canvas.getContext('2d', { alpha: false });
        g.scale(ss, ss);
        g.translate(0, 30);
        paintSkyFill(g, T, Math.min(width, w));
        canvas.skyScale = ss;
        skyStore.set(w, canvas);
        return canvas;
    }

    // `direct` paints the backdrop without touching the caches (course cards).
    // view.floor (view units): everything below it is known to be covered by
    //   solid ground, so the cached copies stop there.
    // view.holes: [[x0, x1], ...] (view units) gaps in the ground where the
    //   cave's near rocks are left out, so a chasm never looks like a floor.
    // view.height: how far down the canvas shows; the backdrop's own floor
    //   colour fills any rows below the last layer.
    function background(ctx, T, width, camera, cameraY, frame, time, s, direct, view = {}) {
        const floor = view.floor ?? Infinity;
        const holes = T.kind === 'cave' && Array.isArray(view.holes) ? view.holes.filter(([a, b]) => b > 0 && a < width) : [];
        const m = ctx.getTransform();
        const flat = plain(m);
        const lift = frame.typical - cameraY;
        if (direct) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, -30, width, VIEW + 60);
            ctx.clip();
            paintSkyFill(ctx, T, width);
            ctx.restore();
        } else {
            const sky = skyCanvas(T, width, m.a);
            const k = m.a / sky.skyScale;
            if (flat) {
                const dy = Math.round(m.f - 30 * m.d);
                const rows = Math.min(sky.height, Math.ceil((m.f + floor * m.d - dy) / k));
                if (rows > 0) deviceBlit(ctx, m, sky, 0, 0, sky.width, rows, Math.round(m.e), dy, Math.round(sky.width * k), Math.round(rows * k));
            } else ctx.drawImage(sky, 0, -30, sky.width / sky.skyScale, sky.height / sky.skyScale);
        }
        const layers = LAYERS[T.kind];
        let layerBottom = BAND_BOTTOM;
        for (let i = 0; i < layers.length; i++) {
            const spec = layers[i];
            const cut = holes.length && i === layers.length - 1;
            if (cut) {
                ctx.save();
                ctx.beginPath();
                let from = -40;
                for (const [a, b] of holes) {
                    if (a > from) ctx.rect(from, -200, a - from, BAND_BOTTOM + 600);
                    from = Math.max(from, b);
                }
                ctx.rect(from, -200, width + 40 - from, BAND_BOTTOM + 600);
                ctx.clip();
            }
            const shift = lift * spec.yf + frame.offset * (.3 + spec.yf * 2);
            const off = ((camera * spec.f) % TW + TW) % TW;
            if (direct) {
                for (let x = -off; x < width; x += TW) {
                    ctx.save();
                    ctx.beginPath();
                    ctx.rect(x, spec.top + shift, TW, BAND_BOTTOM - spec.top);
                    ctx.clip();
                    ctx.translate(x, shift);
                    PAINTERS[T.kind](ctx, i);
                    ctx.restore();
                }
            } else {
                const canvas = layerCanvas(T, i, m.a);
                const sl = canvas.layerScale;
                const pw = canvas.width;
                const k = m.a / sl;
                if (flat) {
                    // Tiles repeat every `step` whole device pixels (the tile was
                    // painted exactly pw pixels wide), so neighbours always butt
                    // together: no 1-px gaps or double-blended columns.
                    const right = m.e + width * m.a;
                    const dy = Math.round(m.f + (spec.top + shift) * m.d);
                    const rows = Math.min(canvas.height, Math.ceil((m.f + floor * m.d - dy) / k));
                    const dh = Math.round(rows * k);
                    const step = k === 1 ? pw : Math.round(pw * k);
                    for (let d = Math.round(m.e - off * m.a); rows > 0 && d < right; d += step) {
                        deviceBlit(ctx, m, canvas, 0, 0, pw, rows, d, dy, step, dh);
                    }
                } else {
                    const h = canvas.height / sl;
                    for (let x = -off; x < width; x += TW) ctx.drawImage(canvas, x - .5 / m.a, spec.top + shift, TW + 1 / m.a, h);
                }
            }
            if (cut) ctx.restore();
            liveDetails(ctx, T, i, width, camera, shift, time, s);
            if (i === 1) motes(ctx, T, width, camera, time);
            layerBottom = BAND_BOTTOM + shift;
        }
        // At the lowest camera on tall courses the nearest layer can end above
        // the bottom of the canvas: carry its floor colour down, never a hard
        // strip of base colour and square-cut mesa feet.
        const viewH = view.height ?? VIEW;
        if (layerBottom - 2 < Math.min(viewH, floor)) {
            ctx.fillStyle = T.floorFill;
            ctx.fillRect(-8, layerBottom - 2, width + 16, Math.min(viewH, floor) - layerBottom + 12);
        }
    }

    function motes(ctx, T, width, camera, time) {
        const count = T.kind === 'cave' ? 26 : 18;
        const span = width + 160;
        for (let i = 0; i < count; i++) {
            const speed = T.kind === 'cave' ? 6 : 14 + (i % 4) * 5;
            const x = ((random(i, 5) * span - camera * (.25 + (i % 3) * .1) + time * speed) % span + span) % span - 80;
            let y;
            if (T.kind === 'cave') y = VIEW - ((time * (14 + i % 5 * 6) + random(i, 6) * VIEW) % (VIEW + 40));
            else y = 50 + random(i, 6) * 300 + Math.sin(i + time * 1.3) * 12;
            const r = i % 4 === 0 ? 2.6 : 1.6;
            ctx.globalAlpha = .5 + .4 * Math.sin(time * 3 + i);
            fillOval(ctx, x, y, r, r, T.mote);
        }
        ctx.globalAlpha = 1;
    }

    // ------------------------------------------------------------- pit haze
    function pitStrip(T) {
        return sprite(`pit-${T.id}`, 1, 1, 160, 0, 120, (g) => {
            const grad = g.createLinearGradient(0, -120, 0, 40);
            grad.addColorStop(0, `${T.pit}00`);
            grad.addColorStop(.5, `${T.pit}66`);
            grad.addColorStop(1, `${T.pit}ee`);
            g.fillStyle = grad;
            g.fillRect(0, -120, 1, 160);
        });
    }

    // Chasms between trails: misty water in the forest, a lava glow that
    // starts right at the lip in the caves, and a deepening blue drop with
    // falling wind in the sky (never a bank of solid-looking clouds).
    // viewBottom (world y) keeps the lava surface in view on tall courses.
    function pitHaze(ctx, T, course, left, right, time, viewBottom) {
        const H = course.height || VIEW;
        const trails = course.trails;
        const seen = Number.isFinite(viewBottom) ? viewBottom : H + 90;
        const bottom = Math.max(H + 90, seen + 12);
        for (let i = 0; i < trails.length - 1; i++) {
            const a = trails[i].at(-1);
            const b = trails[i + 1][0];
            if (b[0] < left || a[0] > right) continue;
            const x0 = a[0] - 10;
            const w = b[0] - a[0] + 20;
            const lip = Math.min(a[1], b[1]);
            if (T.kind === 'cave') lavaPit(ctx, x0, w, lip, Math.max(lip + 120, Math.min(H + 30, seen - 40)), bottom, time, i);
            else if (T.kind === 'sky') skyPit(ctx, x0, w, lip, H, time, i);
            else {
                const strip = pitStrip(T);
                const top = lip + 40;
                ctx.drawImage(strip.canvas, 0, 0, 1, strip.canvas.height, x0, top, w, bottom - top);
                const y = Math.max(a[1], b[1]) + 150;
                ctx.globalAlpha = .75;
                for (let k = 0; k < Math.ceil(w / 26); k++) {
                    const t = (time * .8 + random(k, 5)) % 1;
                    const x = x0 + 10 + random(k, 6) * (w - 20);
                    const py = y + 60 - t * 150;
                    fillOval(ctx, x, py, 3 + (1 - t) * 3, 3 + (1 - t) * 3, T.pitLight);
                }
                ctx.globalAlpha = 1;
            }
        }
    }

    // Gaps between trails in view, as [x0, x1] relative to the camera.
    function pitSpans(course, camera, width) {
        const spans = [];
        const trails = course.trails;
        for (let i = 0; i < trails.length - 1; i++) {
            const a = trails[i].at(-1)[0] - camera;
            const b = trails[i + 1][0][0] - camera;
            if (b > -20 && a < width + 20) spans.push([a + 2, b - 2]);
        }
        return spans;
    }

    // A glowing gap: warm from the lip down, a bright rolling lava surface
    // (kept inside the view) and embers drifting up out of it.
    function lavaPit(ctx, x0, w, lip, lava, bottom, time, seed) {
        const glow = ctx.createLinearGradient(0, lip - 26, 0, lava);
        const span = lava - lip + 26;
        glow.addColorStop(0, 'rgba(255, 122, 48, 0)');
        glow.addColorStop(26 / span, 'rgba(255, 116, 44, .8)');
        glow.addColorStop(Math.min(.9, 86 / span), 'rgba(255, 98, 36, .93)');
        glow.addColorStop(Math.min(.97, Math.max(.92, 1 - 30 / span)), '#ff8a30');
        glow.addColorStop(1, '#ffc65a');
        ctx.fillStyle = glow;
        ctx.fillRect(x0, lip - 26, w, span);
        const body = ctx.createLinearGradient(0, lava, 0, lava + 90);
        body.addColorStop(0, '#ff9a34');
        body.addColorStop(1, '#d9481a');
        ctx.fillStyle = body;
        ctx.fillRect(x0, lava, w, Math.max(0, bottom - lava));
        // Rolling surface: a dark crust line under a bright crest.
        ctx.beginPath();
        for (let x = x0; x <= x0 + w + 6; x += 6) {
            const y = lava + Math.sin(x * .05 + time * 2.6) * 2.6 + Math.sin(x * .13 - time * 1.7) * 1.4;
            if (x === x0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.lineWidth = 7;
        ctx.strokeStyle = '#e0521c';
        ctx.stroke();
        ctx.lineWidth = 3.4;
        ctx.strokeStyle = '#ffe58a';
        ctx.stroke();
        // Bubbles plopping on the surface.
        for (let k = 0; k < Math.ceil(w / 90); k++) {
            const t = (time * .7 + random(k + seed * 7, 8)) % 1;
            const bx = x0 + 14 + random(k + seed * 7, 9) * (w - 28);
            const r = 2 + Math.sin(t * Math.PI) * 4;
            ctx.globalAlpha = Math.sin(t * Math.PI);
            inkOval(ctx, bx, lava - 1 - r * .5, r, r * .8, '#ffd27a', '#e0521c', 0, 1);
        }
        // Embers rising out of the gap, brightest low down.
        const rise = lava - lip + 40;
        for (let k = 0; k < Math.ceil(w / 22); k++) {
            const t = (time * .32 + random(k + seed * 11, 5)) % 1;
            const ex = x0 + 10 + random(k + seed * 11, 6) * (w - 20) + Math.sin(time * 2 + k) * 6;
            const ey = lava - t * rise;
            ctx.globalAlpha = (1 - t) * .95;
            const r = 1.6 + (1 - t) * 2.2;
            fillOval(ctx, ex, ey, r, r, k % 3 ? '#ffd27a' : '#fff4c4');
        }
        ctx.globalAlpha = 1;
    }

    // An open drop into the sky: it deepens to a strong blue the further down
    // you look, with only faint wisps far below and wind streaks falling. The
    // blue fades out again by the floating islands' undersides (H + 90), so a
    // tall view never shows a dark column hanging below them.
    function skyPit(ctx, x0, w, lip, H, time, seed) {
        const top = lip - 4;
        const end = H + 90;
        if (end <= top + 20) return;
        const len = end - top;
        const at = (y) => clamp((y - top) / len, 0, 1);
        const deep = ctx.createLinearGradient(0, top, 0, end);
        deep.addColorStop(0, 'rgba(70, 150, 245, 0)');
        deep.addColorStop(at(top + 60), 'rgba(66, 140, 240, .42)');
        deep.addColorStop(at(top + 140), 'rgba(52, 116, 226, .7)');
        deep.addColorStop(at(Math.max(top + 150, end - 80)), 'rgba(38, 88, 200, .86)');
        deep.addColorStop(1, 'rgba(120, 180, 240, 0)');
        ctx.fillStyle = deep;
        ctx.fillRect(x0, top, w, len);
        // Faint, soft wisps far below: see-through, so nothing looks standable.
        ctx.globalAlpha = .26;
        for (let k = 0; k < Math.ceil(w / 80) + 1; k++) {
            const y = lip + 236 + random(k + seed, 3) * 30;
            if (y > end - 50) continue;
            const x = x0 + k * 80 + Math.sin(time * .5 + k + seed) * 10;
            fillOval(ctx, x, y, 40 + random(k + seed, 4) * 16, 9, '#e8f4ff');
        }
        // Wind streaks falling down the gap.
        for (let k = 0; k < Math.ceil(w / 34); k++) {
            const t = (time * .9 + random(k + seed * 5, 21)) % 1;
            const sx = x0 + 12 + random(k + seed * 5, 22) * (w - 24);
            const sy = lip + 34 + t * 200;
            if (sy > end - 40) continue;
            ctx.globalAlpha = Math.sin(t * Math.PI) * .55;
            stroke(ctx, [[sx, sy], [sx, sy + 18]], '#ffffff', 2);
            fillOval(ctx, sx, sy + 24, 1.6, 2.6, '#ffffff');
        }
        ctx.globalAlpha = 1;
    }

    // --------------------------------------------------------------- terrain
    function trailY(trail, x) {
        if (x <= trail[0][0]) return trail[0][1];
        for (let i = 1; i < trail.length; i++) {
            const [x1, y1] = trail[i];
            if (x > x1) continue;
            const [x0, y0] = trail[i - 1];
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
        }
        return trail.at(-1)[1];
    }

    function polyline(g, points, dy = 0) {
        g.beginPath();
        g.moveTo(points[0][0], points[0][1] + dy);
        for (let i = 1; i < points.length; i++) g.lineTo(points[i][0], points[i][1] + dy);
    }

    function surfacePoints(trail, left, right) {
        // Trail vertices clipped (generously) to [left, right], plus a slight overhang.
        const out = [];
        const start = trail[0][0];
        const end = trail.at(-1)[0];
        if (start >= left - 40) out.push([start - 7, trail[0][1] + 3]);
        for (let i = 0; i < trail.length; i++) {
            const [x] = trail[i];
            const next = trail[i + 1]?.[0] ?? x;
            const prev = trail[i - 1]?.[0] ?? x;
            if (next < left - 40 || prev > right + 40) continue;
            out.push(trail[i]);
        }
        if (end <= right + 40) out.push([end + 7, trail.at(-1)[1] + 3]);
        return out;
    }

    function drawLip(g, T, points, sampleXs, sampleY, kindSeed) {
        // Mossy drips, outline, rim, shade and highlight along a walkable top edge.
        const drips = [];
        for (const x of sampleXs) {
            const r = 4.5 + random(x * .37, kindSeed) * 3.2;
            drips.push([x, sampleY(x) + 9 + r * .35, r]);
        }
        g.fillStyle = T.outline;
        g.beginPath();
        for (const [x, y, r] of drips) { g.moveTo(x + r + 2.6, y); g.arc(x, y, r + 2.6, 0, TAU); }
        g.fill();
        polyline(g, points, 3.5);
        g.lineWidth = 13 + 5.2;
        g.strokeStyle = T.outline;
        g.stroke();
        g.fillStyle = T.drip;
        g.beginPath();
        for (const [x, y, r] of drips) { g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU); }
        g.fill();
        g.lineWidth = 13;
        g.strokeStyle = T.rim;
        g.stroke();
        polyline(g, points, 7.5);
        g.lineWidth = 4;
        g.strokeStyle = T.drip;
        g.stroke();
        polyline(g, points, -.5);
        g.lineWidth = 3.4;
        g.strokeStyle = T.rimLight;
        g.stroke();
    }

    function surfaceDecor(g, T, x, y, id) {
        const r = random(id, 7);
        if (T.kind === 'forest') {
            if (r < .45) {
                for (let b = 0; b < 4; b++) {
                    const bx = x + (b - 1.5) * 3.4;
                    const h = 7 + random(id, b + 2) * 7;
                    polyPath(g, [[bx - 2.4, y + 1], [bx + (b - 1.5) * 1.6, y - h], [bx + 2.4, y + 1]]);
                    g.fillStyle = b % 2 ? T.rim : T.rimLight;
                    g.fill();
                }
            } else if (r < .6) {
                stroke(g, [[x, y + 1], [x + 1, y - 11]], '#2f8a2a', 2);
                const pink = random(id, 9) < .5;
                for (let p = 0; p < 5; p++) fillOval(g, x + 1 + Math.cos(p / 5 * TAU) * 3, y - 12 + Math.sin(p / 5 * TAU) * 3, 2.6, 2.6, pink ? '#ff5f9a' : '#ffd23f');
                fillOval(g, x + 1, y - 12, 1.8, 1.8, '#fff6c8');
            } else if (r < .7) {
                stroke(g, [[x, y + 1], [x, y - 7]], '#fff0d8', 3.2);
                g.beginPath();
                g.ellipse(x, y - 8, 7, 5, 0, Math.PI, TAU);
                g.closePath();
                ink(g, '#ff7a3a', T.outline, 1.4);
                fillOval(g, x - 2.5, y - 10, 1.4, 1, '#fff2d6');
                fillOval(g, x + 2.5, y - 9.6, 1.1, .9, '#fff2d6');
            } else if (r < .78) {
                for (let f = 0; f < 4; f++) fernFrond(g, x, y + 1, 16, -Math.PI / 2 + (f - 1.5) * .55, T.rim, '#3a8a2a', .9);
            }
        } else if (T.kind === 'cave') {
            if (r < .35) {
                g.save();
                g.globalAlpha = .55;
                blit(g, glowSprite(1, r < .17 ? '#5ff0ff' : '#ffa040', 18), x, y - 6);
                g.restore();
                crystalShape(g, x, y + 2, 4 + random(id, 3) * 3, r < .17 ? '#e6ffff' : '#ffe6b0', r < .17 ? '#5ff0ff' : '#ffa040', r < .17 ? '#1f9ac8' : '#c8501f', T.outline);
            } else if (r < .55) {
                // Round glass beads half sunk in the crust: outlined and
                // rounded, so nothing on a walkable rim reads as a spike.
                const amber = random(id, 4) < .6;
                for (let b = 0; b < 3; b++) {
                    const bx = x + (b - 1) * 5.2;
                    const br = b === 1 ? 3.4 : 2.5;
                    const by = y - br * .55;
                    inkOval(g, bx, by, br, br * .9, amber ? '#ffcf6a' : '#8ff4ff', T.outline, 0, 1.1);
                    fillOval(g, bx - br * .35, by - br * .35, br * .35, br * .3, '#fffbe8');
                }
            }
        } else {
            if (r < .4) {
                for (let b = 0; b < 3; b++) blobs(g, [[x + (b - 1) * 5, y - 2 - (b % 2) * 2, 3.6]], b % 2 ? T.rimLight : T.rim);
            } else if (r < .6) {
                stroke(g, [[x, y + 1], [x, y - 9]], '#27b083', 2);
                for (let p = 0; p < 6; p++) fillOval(g, x + Math.cos(p / 6 * TAU) * 3.2, y - 10 + Math.sin(p / 6 * TAU) * 3.2, 2.4, 2.4, '#ffffff');
                fillOval(g, x, y - 10, 1.8, 1.8, '#ffd23f');
            }
        }
    }

    function soilDecor(g, T, x, ground, id, bottom) {
        const r = random(id, 11);
        const depth = 30 + random(id, 12) * 150;
        const y = ground + depth;
        if (y > bottom - 10) return;
        if (T.kind === 'forest') {
            if (r < .5) {
                const size = 6 + random(id, 13) * 9;
                const pts = [];
                for (let k = 0; k < 7; k++) {
                    const a = k / 7 * TAU;
                    const rr = size * (.75 + random(id, k + 20) * .35);
                    pts.push([x + Math.cos(a) * rr * 1.3, y + Math.sin(a) * rr]);
                }
                polyPath(g, pts);
                ink(g, T.stone, T.outline, 1.6);
                fillOval(g, x + size * .3, y + size * .35, size * .9, size * .45, T.stoneShade);
                fillOval(g, x - size * .4, y - size * .35, size * .4, size * .2, '#ffd9b0');
            } else if (r < .7) {
                g.beginPath();
                g.moveTo(x, ground + 8);
                g.bezierCurveTo(x + 10, ground + 26, x - 12, ground + 40, x + 4, ground + 58 + random(id, 14) * 30);
                g.strokeStyle = T.outline;
                g.lineWidth = 5.4;
                g.stroke();
                g.strokeStyle = T.root;
                g.lineWidth = 3;
                g.stroke();
            } else if (r < .8) {
                fillOval(g, x, y, 3, 3, '#ffd9b0');
                fillOval(g, x + 7, y + 5, 2, 2, '#ffd9b0');
            }
        } else if (T.kind === 'cave') {
            if (r < .4) {
                const cyan = random(id, 15) < .5;
                blit(g, glowSprite(1, cyan ? '#5ff0ff' : '#ffa040', 24), x, y - 6);
                crystalShape(g, x, y + 4, 5 + random(id, 13) * 5, cyan ? '#e6ffff' : '#ffe6b0', cyan ? '#5ff0ff' : '#ffa040', cyan ? '#1f9ac8' : '#c8501f', T.outline, random(id, 16) - .5);
            } else if (r < .65) {
                const size = 5 + random(id, 13) * 8;
                polyPath(g, [[x - size * 1.3, y], [x - size * .4, y - size], [x + size, y - size * .7], [x + size * 1.2, y + size * .4], [x, y + size * .8]]);
                ink(g, '#4a1a80', T.outline, 1.6);
            }
        } else if (r < .4) {
            // Candy-stripe pebble.
            const size = 4 + random(id, 13) * 6;
            inkOval(g, x, y, size * 1.5, size, '#ffd0e6', T.outline, random(id, 17) * .6 - .3, 1.4);
            fillOval(g, x - size * .4, y - size * .3, size * .5, size * .25, '#ffffff');
        } else if (r < .6) {
            twinkle(g, x, y, 4.5, '#ffe8f4');
        } else if (r < .7) {
            blobs(g, [[x - 5, y, 5], [x + 2, y - 3, 6], [x + 8, y, 4.5]], '#ffd6ea');
        }
    }

    function drawTrailBody(g, course, T, trail, left, right, bottom) {
        const start = trail[0][0];
        const end = trail.at(-1)[0];
        const y0 = trail[0][1];
        const y1 = trail.at(-1)[1];
        let minY = Infinity;
        for (const [, y] of trail) minY = Math.min(minY, y);
        const body = new Path2D();
        body.moveTo(start - 3, bottom);
        body.lineTo(start - 3, y0 + 120);
        body.quadraticCurveTo(start - 16, y0 + 70, start - 4, y0 + 36);
        body.quadraticCurveTo(start - 12, y0 + 16, start - 5, y0 + 4);
        for (const [x, y] of trail) body.lineTo(x, y);
        body.lineTo(end + 5, y1 + 4);
        body.quadraticCurveTo(end + 12, y1 + 16, end + 4, y1 + 36);
        body.quadraticCurveTo(end + 16, y1 + 70, end + 3, y1 + 120);
        body.lineTo(end + 3, bottom);
        body.closePath();
        g.fillStyle = T.soil;
        g.fill(body);
        g.save();
        g.clip(body);
        const from = Math.max(start - 30, left - 30);
        const to = Math.min(end + 30, right + 30);
        const depths = [[34, 12], [70, 16], [116, 12], [164, 20], [230, 14]];
        depths.forEach(([d, w], k) => {
            g.beginPath();
            for (let x = Math.floor(from / 24) * 24; x <= to + 24; x += 24) {
                const y = trailY(trail, x) + d + Math.sin(x * .011 + k * 2) * 6;
                if (x === Math.floor(from / 24) * 24) g.moveTo(x, y);
                else g.lineTo(x, y);
            }
            g.lineWidth = w;
            g.strokeStyle = T.bands[k % T.bands.length];
            g.globalAlpha = .75;
            g.stroke();
        });
        if (T.bounce) {
            // Warm magma light bouncing up under the glowing crust.
            g.beginPath();
            g.moveTo(from, trailY(trail, from) + 20);
            for (const [x, y] of trail) if (x > from && x < to) g.lineTo(x, y + 20);
            g.lineTo(to, trailY(trail, to) + 20);
            g.strokeStyle = T.bounce;
            g.globalAlpha = .22;
            g.lineWidth = 34;
            g.stroke();
            g.globalAlpha = .3;
            g.lineWidth = 14;
            g.stroke();
        }
        // Soil darkens with depth below the surface, whatever the height:
        // stacked translucent fills that follow the surface down to the bottom.
        const deepFrom = Math.max(start - 40, left - 40);
        const deepTo = Math.min(end + 40, right + 40);
        g.fillStyle = T.deep;
        for (const [dy, alpha] of [[95, .28], [165, .45], [235, .7], [300, 1]]) {
            g.beginPath();
            g.moveTo(deepFrom, trailY(trail, deepFrom) + dy);
            for (const [x, y] of trail) if (x > deepFrom && x < deepTo) g.lineTo(x, y + dy);
            g.lineTo(deepTo, trailY(trail, deepTo) + dy);
            g.lineTo(deepTo, bottom);
            g.lineTo(deepFrom, bottom);
            g.closePath();
            g.globalAlpha = alpha;
            g.fill();
        }
        g.globalAlpha = 1;
        for (let x = Math.floor(from / 46) * 46; x <= to; x += 46) {
            if (x < start + 6 || x > end - 6) continue;
            soilDecor(g, T, x + random(x, 3) * 20, trailY(trail, x), x / 46, bottom);
        }
        g.restore();
        g.lineWidth = 5;
        g.strokeStyle = T.outline;
        g.stroke(body);
        const samples = [];
        for (let x = Math.ceil(Math.max(start + 4, left - 30) / 12) * 12; x <= Math.min(end - 4, right + 30); x += 12) samples.push(x);
        drawLip(g, T, surfacePoints(trail, left, right), samples, (x) => trailY(trail, x), 1);
        for (let x = Math.ceil(Math.max(start + 14, left - 30) / 26) * 26; x <= Math.min(end - 14, right + 30); x += 26) {
            surfaceDecor(g, T, x + random(x, 1) * 10, trailY(trail, x + random(x, 1) * 10) - 2, x / 26);
        }
    }

    function drawLedge(g, T, ledge) {
        const { x, y, width: w } = ledge;
        const depth = 26 + Math.min(34, w * .1);
        // Soft contact shadow.
        g.save();
        g.globalAlpha = T.kind === 'sky' ? .08 : .16;
        fillOval(g, x + w * .52, y + depth + 6, w * .32, 6, '#10061a');
        g.restore();
        const body = new Path2D();
        body.moveTo(x - 2, y + 2);
        body.lineTo(x + w + 2, y + 2);
        body.quadraticCurveTo(x + w + 4, y + 16, x + w - 10, y + 20);
        body.quadraticCurveTo(x + w * .72, y + depth * .9, x + w * .5, y + depth);
        body.quadraticCurveTo(x + w * .26, y + depth * .9, x + 10, y + 20);
        body.quadraticCurveTo(x - 4, y + 16, x - 2, y + 2);
        body.closePath();
        g.fillStyle = T.soil;
        g.fill(body);
        g.save();
        g.clip(body);
        g.fillStyle = T.bands[1];
        g.fillRect(x - 4, y + 18, w + 8, 7);
        if (T.bounce) {
            g.globalAlpha = .3;
            g.fillStyle = T.bounce;
            g.fillRect(x - 4, y + 6, w + 8, 12);
            g.globalAlpha = 1;
        }
        g.fillStyle = T.deep;
        g.globalAlpha = .55;
        g.beginPath();
        g.ellipse(x + w * .5, y + depth + 4, w * .45, depth * .55, 0, 0, TAU);
        g.fill();
        g.globalAlpha = 1;
        for (let k = 0; k < Math.floor(w / 60); k++) soilDecor(g, T, x + 30 + k * 60, y - 14, x + k, y + depth + 40);
        g.restore();
        g.lineWidth = 5;
        g.strokeStyle = T.outline;
        g.stroke(body);
        // Hanging details.
        const hangs = Math.max(2, Math.floor(w / 70));
        for (let k = 0; k < hangs; k++) {
            const hx = x + 22 + (w - 44) * (k + .5) / hangs + (random(x, k) - .5) * 20;
            const t = (hx - x) / w;
            const hy = y + 20 + (depth - 20) * Math.sin(t * Math.PI) * .9;
            if (T.kind === 'forest') {
                const len = 14 + random(x, k + 4) * 26;
                g.beginPath();
                g.moveTo(hx, hy - 4);
                g.quadraticCurveTo(hx + 5, hy + len * .5, hx - 2, hy + len);
                g.strokeStyle = T.outline;
                g.lineWidth = 4.6;
                g.stroke();
                g.strokeStyle = '#3e9a2c';
                g.lineWidth = 2.4;
                g.stroke();
                inkOval(g, hx - 2, hy + len, 4.4, 2.6, T.rim, T.outline, .6, 1.2);
                inkOval(g, hx + 3, hy + len * .55, 3.6, 2.2, T.rim, T.outline, -.5, 1.2);
            } else if (T.kind === 'cave') {
                g.save();
                g.globalAlpha = .6;
                blit(g, glowSprite(1, '#5ff0ff', 18), hx, hy + 8);
                g.restore();
                g.save();
                g.translate(hx, hy - 2);
                g.scale(1, -1);
                crystalShape(g, 0, 0, 4 + random(x, k) * 3, '#e6ffff', '#5ff0ff', '#1f9ac8', T.outline);
                g.restore();
            } else {
                blobs(g, [[hx - 8, hy + 4, 9], [hx + 4, hy + 6, 11], [hx + 14, hy + 2, 7]], '#ffffff');
            }
        }
        const pts = [[x - 3, y + 2], [x + w + 3, y + 2]];
        const samples = [];
        for (let sx = x + 6; sx <= x + w - 6; sx += 12) samples.push(sx);
        drawLip(g, T, pts, samples, () => y, 2);
        for (let k = 0; k < Math.floor(w / 40); k++) surfaceDecor(g, T, x + 16 + k * 40 + random(x, k) * 10, y - 1, x / 40 + k);
    }

    // Everything static in [left, right]: loop backs, trails, ledges, ramps.
    function drawStatic(g, course, T, left, right) {
        const H = course.height || VIEW;
        const bottom = H + 80;
        for (const loop of course.loops || []) {
            if (loop.x + loop.r + 40 < left || loop.x - loop.r - 40 > right) continue;
            A.drawLoopBack(g, loop, T.id);
        }
        for (const trail of course.trails) {
            if (trail.at(-1)[0] + 40 < left || trail[0][0] - 40 > right) continue;
            drawTrailBody(g, course, T, trail, left, right, bottom);
        }
        for (const ledge of course.ledges) {
            if (ledge.x + ledge.width + 20 < left || ledge.x - 20 > right) continue;
            drawLedge(g, T, ledge);
        }
        for (const ramp of course.ramps || []) {
            if (ramp.x + ramp.w + 20 < left || ramp.x - 20 > right) continue;
            A.drawRamp(g, ramp, (x) => groundAt(course, x), T.id);
        }
    }

    const CHUNK = 512;
    const PAD = 64;
    const MAX_CHUNKS = 5;
    // Chunks are kept for the course being drawn only; other courses' chunks
    // are dropped as soon as a different course is drawn.
    const chunkStore = new Map();

    function chunkTop(course, x0, x1) {
        let top = Infinity;
        for (const trail of course.trails) {
            if (trail.at(-1)[0] < x0 || trail[0][0] > x1) continue;
            for (const [x, y] of trail) if (x >= x0 && x <= x1) top = Math.min(top, y);
            top = Math.min(top, trailY(trail, clamp(x0, trail[0][0], trail.at(-1)[0])), trailY(trail, clamp(x1, trail[0][0], trail.at(-1)[0])));
        }
        for (const l of course.ledges) if (l.x <= x1 && l.x + l.width >= x0) top = Math.min(top, l.y);
        for (const l of course.loops || []) if (l.x - l.r - 50 <= x1 && l.x + l.r + 50 >= x0) top = Math.min(top, l.y - l.r * 2 - 40);
        for (const r of course.ramps || []) if (r.x <= x1 && r.x + r.w >= x0) top = Math.min(top, (groundAt(course, r.x + r.w) ?? VIEW) - r.h - 20);
        return top - 40;
    }

    function chunk(course, T, index, s, keep = MAX_CHUNKS) {
        let entry = chunkStore.get(course);
        if (!entry || entry.s !== s) {
            chunkStore.clear();
            entry = { s, map: new Map() };
            chunkStore.set(course, entry);
        }
        let c = entry.map.get(index);
        if (c !== undefined) {
            entry.map.delete(index);
            entry.map.set(index, c);
            return c;
        }
        const x0 = index * CHUNK;
        const H = course.height || VIEW;
        const top = chunkTop(course, x0 - PAD - 60, x0 + CHUNK + PAD + 60);
        if (!Number.isFinite(top)) {
            entry.map.set(index, null);
            return null;
        }
        let low = -Infinity;
        for (const trail of course.trails) {
            if (trail.at(-1)[0] < x0 - PAD || trail[0][0] > x0 + CHUNK + PAD) continue;
            for (const [x, y] of trail) if (x >= x0 - PAD - 300 && x <= x0 + CHUNK + PAD + 300) low = Math.max(low, y);
            low = Math.max(low, trailY(trail, clamp(x0 - PAD, trail[0][0], trail.at(-1)[0])), trailY(trail, clamp(x0 + CHUNK + PAD, trail[0][0], trail.at(-1)[0])));
        }
        for (const l of course.ledges) if (l.x <= x0 + CHUNK + PAD && l.x + l.width >= x0 - PAD) low = Math.max(low, l.y + 90);
        const bottom = Math.min(H + 90, (Number.isFinite(low) ? low : top + 200) + 380);
        // Pixel origin on a course-wide grid so neighbouring chunks line up exactly.
        const ox = Math.floor((x0 - PAD) * s);
        const oy = Math.floor(top * s);
        const canvas = makeCanvas(Math.ceil((x0 + CHUNK + PAD) * s) - ox, Math.ceil(bottom * s) - oy);
        const g = canvas.getContext('2d');
        g.setTransform(s, 0, 0, s, -ox, -oy);
        g.lineCap = 'round';
        g.lineJoin = 'round';
        drawStatic(g, course, T, x0 - PAD, x0 + CHUNK + PAD);
        c = { canvas, top, bottom, ox, oy };
        entry.map.set(index, c);
        // Keep every visible chunk plus the one being warmed (wide screens need more).
        while (entry.map.size > Math.max(MAX_CHUNKS, keep)) entry.map.delete(entry.map.keys().next().value);
        return c;
    }

    function terrain(ctx, course, T, left, right, s, ahead, viewBottom) {
        const m = ctx.getTransform();
        const flat = plain(m);
        const cs = cacheScale(m.a, 2.5);
        const k = m.a / cs;
        const first = Math.floor(left / CHUNK);
        const last = Math.floor(right / CHUNK);
        const H = course.height || VIEW;
        const ex = Math.round(m.e);
        const ey = Math.round(m.f);
        for (let i = first; i <= last; i++) {
            const c = chunk(course, T, i, cs, last - first + 2);
            if (!c) continue;
            // Neighbouring chunks share pixel edges on a course-wide grid.
            const a = Math.floor(i * CHUNK * cs);
            const b = Math.floor((i + 1) * CHUNK * cs);
            if (flat && k === 1) deviceBlit(ctx, m, c.canvas, a - c.ox, 0, b - a, c.canvas.height, ex + a, ey + c.oy, b - a, c.canvas.height);
            else if (flat) {
                const d0 = Math.round(m.e + a * k);
                const d1 = Math.round(m.e + b * k);
                deviceBlit(ctx, m, c.canvas, a - c.ox, 0, b - a, c.canvas.height, d0, Math.round(m.f + c.oy * k), d1 - d0, Math.round(c.canvas.height * k));
            } else ctx.drawImage(c.canvas, a - c.ox, 0, b - a, c.canvas.height, a / cs - .5 / m.a, c.oy / cs, (b - a) / cs + 1 / m.a, c.canvas.height / cs);
            if (c.bottom < H + 90 && c.bottom < viewBottom) {
                // Deep rock below the cached chunk.
                ctx.fillStyle = T.deep;
                const x0 = i * CHUNK;
                for (const trail of course.trails) {
                    const l = Math.max(x0, trail[0][0] - 3);
                    const r = Math.min(x0 + CHUNK, trail.at(-1)[0] + 3);
                    if (r > l) ctx.fillRect(l - .5, c.bottom - 2, r - l + 1, H + 90 - c.bottom);
                }
            }
        }
        // Warm one chunk ahead so new terrain never stalls a frame later.
        if (ahead) chunk(course, T, ahead > 0 ? last + 1 : first - 1, cs, last - first + 2);
    }

    // --------------------------------------------------------------- objects
    const fxStore = new WeakMap();
    function fxFor(particles) {
        let fx = fxStore.get(particles);
        if (!fx) {
            fx = { springs: new Map(), checkpoints: new Map() };
            fxStore.set(particles, fx);
        }
        return fx;
    }

    const MILL_POLE = 112;
    function drawObjects(ctx, run, T, left, right, time, s, fx) {
        const { course } = run;
        for (const { x, y } of course.springs) {
            if (x < left || x > right) continue;
            A.drawSpring(ctx, x, y, time, fx?.springs.get(Math.round(x)));
        }
        for (const x of course.pads) if (x >= left - 80 && x <= right) A.drawGust(ctx, groundAt, course, x, time);
        course.checkpoints.forEach(({ x, y }, index) => {
            if (x >= left - 30 && x <= right + 30) A.drawCheckpoint(ctx, x, y, index <= run.checkpoint, time, fx?.checkpoints.get(Math.round(x)));
        });
        // The windmill stands back from the line; its bunting runs to a
        // striped pole on the line, so the hero's victory pose is clear of it.
        if (course.finish + 80 >= left && course.finish - 320 <= right) {
            const lineY = course.finishY ?? groundAt(course, course.finish);
            const millX = course.finish + 4 - MILL_POLE;
            A.drawMill(ctx, millX, groundAt(course, millX) ?? lineY, time, run.finished, s, MILL_POLE, lineY);
        }
        for (const mover of course.movers || []) drawMover(ctx, T, mover, run.time, left, right);
    }

    function drawMover(ctx, T, mover, runTime, left, right) {
        const pos = typeof R.moverPosition === 'function' ? R.moverPosition(mover, runTime) : mover;
        const x = pos.x ?? mover.x;
        const y = pos.y ?? mover.y;
        const w = mover.width ?? mover.w ?? 120;
        if (x + w < left || x > right) return;
        ctx.save();
        ctx.globalAlpha = .2;
        fillOval(ctx, x + w / 2, y + 26, w * .45, 6, '#10061a');
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.roundRect(x, y, w, 18, 8);
        ink(ctx, T.soil, T.outline, 2.4);
        ctx.beginPath();
        ctx.roundRect(x - 2, y - 2, w + 4, 9, 5);
        ink(ctx, T.rim, T.outline, 2);
        stroke(ctx, [[x + 6, y], [x + w - 6, y]], T.rimLight, 2);
        ctx.restore();
    }

    function seedRange(seeds, left) {
        let lo = 0;
        let hi = seeds.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (seeds[mid].x < left) lo = mid + 1;
            else hi = mid;
        }
        return lo;
    }

    // ------------------------------------------------------------------ hero
    const heroMemo = new WeakMap();

    function heroInputs(run, time) {
        const p = run.player;
        let m = heroMemo.get(p);
        if (!m) {
            m = { floor: p.floor, vy: p.vy, last: time, landAt: -9, landPow: 0, jumpAt: -9, dist: 0, phase: 0, idle: 0, hurt: 0, state: null };
            heroMemo.set(p, m);
        }
        const dt = clamp(time - m.last, 0, .1);
        m.last = time;
        const grounded = p.floor !== null && p.floor !== undefined;
        const wasGrounded = m.floor !== null && m.floor !== undefined;
        if (grounded && !wasGrounded) {
            m.landAt = time;
            m.landPow = clamp((m.vy || 0) / 900, .3, 1);
        }
        if (!grounded && wasGrounded && p.vy < -150) m.jumpAt = time;
        m.floor = p.floor;
        m.vy = p.vy;
        const state = A.deriveState(p);
        const speed = p.speed ?? (grounded ? Math.abs(p.vx) : Math.hypot(p.vx, p.vy));
        m.dist += speed * dt;
        if (state === 'run' || state === 'loop') m.phase += speed * dt / A.stepLength(speed);
        m.idle = state === 'idle' ? m.idle + dt : 0;
        m.hurt = state === 'hurt' ? m.hurt + dt : 0;
        const lt = time - m.landAt;
        const jt = time - m.jumpAt;
        let squash = 0;
        if (lt < .3) squash += m.landPow * Math.exp(-lt * 14) * Math.cos(lt * 22);
        if (jt < .25) squash -= .8 * Math.exp(-jt * 12);
        // When the Rev-Whirl charge tops out (for the gauge's one-off ping).
        const full = state === 'rev' && (p.rev || 0) >= .999;
        if (!full) m.revFullAt = null;
        else if (m.revFullAt === null || m.revFullAt === undefined) {
            m.revFullAt = time;
            m.revKick = true;
        }
        return {
            // The engine eases its tilt in every state (upright in the air).
            state, face: p.face, time, rev: p.rev || 0, angle: Number.isFinite(p.angle) && (grounded || state === 'loop' || 'state' in p) ? p.angle : 0,
            speed, vx: p.vx, vy: p.vy, shield: p.shield || 0, idleTime: p.idleTime ?? m.idle, hurtTime: p.hurtTime ?? Math.max(0, .75 - m.hurt),
            squash: clamp(squash, -.8, 1), distance: m.dist, phase: m.phase, ball: Boolean(p.loop?.ball),
            revFull: full ? time - m.revFullAt : -1,
            rim: themeOf(run.course).heroRim,
        };
    }

    function heroShadow(ctx, run, o) {
        const p = run.player;
        if (o.angle && Math.abs(o.angle) > .6) return;
        let ground = typeof p.floor === 'object' && p.floor !== null && Number.isFinite(p.floor.y) ? p.floor.y : groundAt(run.course, p.x);
        for (const l of run.course.ledges) {
            if (p.x >= l.x && p.x <= l.x + l.width && l.y >= p.y - 4 && (ground === null || l.y < ground)) ground = l.y;
        }
        if (ground === null || ground < p.y - 8) return;
        const h = ground - p.y;
        if (h > 220) return;
        const k = 1 - h / 260;
        ctx.globalAlpha = .32 * k;
        fillOval(ctx, p.x, ground + 1, 26 * k + 6, 5.5 * k + 1, '#12061c');
        ctx.globalAlpha = 1;
    }

    // ------------------------------------------------------------ foreground
    function fgSprites(T, s) {
        const sc = Math.min(bucket(s), 2);
        const bottom = sprite(`fgb-${T.id}`, sc, 260, 150, 130, 140, (g) => {
            if (T.kind === 'forest') {
                for (let f = 0; f < 7; f++) {
                    const a = -Math.PI / 2 + (f - 3) * .36;
                    const len = 86 + random(f, 3) * 40;
                    g.save();
                    g.translate((f - 3) * 12, 8);
                    g.rotate(a);
                    g.beginPath();
                    g.moveTo(0, 0);
                    for (let k = 0; k <= 8; k++) {
                        const t = k / 8;
                        g.lineTo(len * t, -(1 - t) * 15 - (k % 2 ? 6 : 0) * (1 - t));
                    }
                    for (let k = 8; k >= 0; k--) {
                        const t = k / 8;
                        g.lineTo(len * t, (1 - t) * 15 + (k % 2 ? 6 : 0) * (1 - t));
                    }
                    g.closePath();
                    g.fillStyle = f % 2 ? T.fg : '#0e6a42';
                    g.fill();
                    stroke(g, [[0, 0], [len * .95, 0]], T.fgLight, 2.4);
                    g.restore();
                }
                blobs(g, [[-60, 12, 30], [0, 16, 36], [60, 12, 28]], '#083d27');
            } else if (T.kind === 'cave') {
                // Soft rounded boulders with a glowing crystal cluster: low,
                // blunt and out of focus, so nothing reads as a spike hazard.
                const glow = g.createRadialGradient(6, -30, 4, 6, -30, 60);
                glow.addColorStop(0, '#5ff0ff55');
                glow.addColorStop(1, '#5ff0ff00');
                g.fillStyle = glow;
                g.fillRect(-60, -90, 130, 120);
                blobs(g, [[-62, 4, 30], [-26, -6, 40], [24, 0, 36], [62, 8, 26]], T.fg);
                blobs(g, [[-34, -22, 16], [14, -18, 15], [56, -6, 10]], T.fgLight);
                crystalShape(g, 4, -36, 9, '#e6ffff', '#5ff0ff', '#1f9ac8', null, -.2);
                crystalShape(g, -40, -40, 6, '#ffe6b0', '#ffa040', '#c8501f', null, .3);
            } else {
                blobs(g, [[-80, 6, 34], [-36, -18, 44], [18, -4, 40], [66, 8, 32], [100, 14, 24]], '#d6e9ff');
                blobs(g, [[-82, 2, 30], [-38, -24, 40], [14, -10, 36], [62, 4, 28], [98, 10, 20]], '#ffffff');
            }
        });
        const top = sprite(`fgt-${T.id}`, sc, 220, 110, 110, 6, (g) => {
            if (T.kind === 'forest') {
                g.beginPath();
                g.moveTo(-90, 0);
                g.quadraticCurveTo(-10, 46, 90, 0);
                g.strokeStyle = '#0b4429';
                g.lineWidth = 5;
                g.stroke();
                for (let k = 0; k < 13; k++) {
                    const t = k / 12;
                    const x = -90 + t * 180;
                    const y = 4 * 23 * t * (1 - t);
                    const len = 22 + (k % 3) * 9;
                    g.save();
                    g.translate(x, y);
                    g.rotate((k % 2 ? .35 : -.25) + (t - .5) * .4);
                    g.beginPath();
                    g.moveTo(0, 0);
                    g.quadraticCurveTo(12, len * .5, 0, len);
                    g.quadraticCurveTo(-12, len * .5, 0, 0);
                    g.fillStyle = k % 2 ? T.fg : '#0f6a40';
                    g.fill();
                    stroke(g, [[0, 2], [0, len * .8]], T.fgLight, 1.6);
                    g.restore();
                }
            } else if (T.kind === 'cave') {
                // Dangling roots with glowing bulbs.
                for (let k = 0; k < 6; k++) {
                    const x = -80 + k * 32;
                    const len = 34 + (k * 37 % 50);
                    g.beginPath();
                    g.moveTo(x, -6);
                    g.bezierCurveTo(x + 10, len * .3, x - 8, len * .6, x + 3, len);
                    g.strokeStyle = T.fg;
                    g.lineWidth = 6;
                    g.stroke();
                    g.strokeStyle = T.fgLight;
                    g.lineWidth = 2;
                    g.stroke();
                    if (k % 2 === 0) {
                        fillOval(g, x + 3, len + 4, 7, 8, '#ffa04066');
                        fillOval(g, x + 3, len + 4, 4, 5, '#ffd27a');
                    }
                }
                blobs(g, [[-70, -14, 26], [-20, -18, 30], [34, -16, 28], [84, -14, 22]], T.fg);
            } else {
                g.beginPath();
                g.moveTo(-100, 0);
                g.quadraticCurveTo(0, 30, 100, 10);
                g.strokeStyle = '#8a4a6a';
                g.lineWidth = 6;
                g.stroke();
                for (let k = 0; k < 7; k++) {
                    const bx = -80 + k * 28;
                    const by = 14 + (k % 2) * 12;
                    stroke(g, [[bx, by - 12], [bx, by]], '#8a4a6a', 2.4);
                    for (let p = 0; p < 5; p++) {
                        const a = p / 5 * TAU - Math.PI / 2;
                        fillOval(g, bx + Math.cos(a) * 6, by + Math.sin(a) * 6, 5.4, 4, k % 2 ? '#ffd0e8' : '#ff9ccc', a);
                    }
                    fillOval(g, bx, by, 3.4, 3.4, '#fff2a8');
                }
            }
        });
        return { bottom, top };
    }

    function foreground(ctx, T, width, camera, time, heroX, heroY, s, viewH = VIEW) {
        const { bottom, top } = fgSprites(T, s);
        const u = camera * 1.45;
        const stride = 470;
        for (let k = Math.floor((u - 200) / stride); k * stride - u < width + 200; k++) {
            const x = k * stride + random(k, 9) * 200 - u;
            if (random(k, 10) < .3) continue;
            const sway = Math.sin(time * 1.6 + k) * .04;
            const base = T.kind === 'sky' ? .8 : .95;
            // Fade smoothly as the hero comes near, rather than popping.
            const hide = (1 - smoothstep(100, 230, Math.abs(x - heroX))) * smoothstep(viewH - 230, viewH - 170, heroY);
            ctx.globalAlpha = lerp(base, .26, hide);
            // Scale-only transforms (the sway is a gentle stretch, not a tilt):
            // rotated copies of these big sprites are several times slower.
            ctx.save();
            ctx.translate(x, viewH + 14);
            const k2 = .7 + random(k, 11) * .5;
            ctx.scale(k2 * (k % 2 ? -1 : 1), k2 * (1 + sway));
            blit(ctx, bottom, 0, 0);
            ctx.restore();
            if (random(k, 12) < .35) {
                const tx = x + 120;
                const hideTop = (1 - smoothstep(90, 210, Math.abs(tx - heroX))) * (1 - smoothstep(130, 190, heroY));
                ctx.globalAlpha = lerp(.9, .3, hideTop);
                ctx.save();
                ctx.translate(tx, -4);
                ctx.scale(1, 1 + Math.sin(time * 1.2 + k) * .05);
                blit(ctx, top, 0, 0);
                ctx.restore();
            }
        }
        ctx.globalAlpha = 1;
    }

    // ------------------------------------------------------------- particles
    // Chunky outlined effects in the sprite style. Every event has its own look;
    // unknown events draw nothing. The theme sets dust colours and debris kind.
    let currentTheme = THEMES.fernfall;
    let heroDir = 1;
    // Where the hero was at the last drawn frame: pickup effects spawn behind
    // him and fade where they would cover him.
    const hero = { x: -1e9, y: 0, vx: 0, vy: 0 };
    const MAX_PARTICLES = 340;
    const DEBRIS = {
        leaf: { colors: ['#8fe04c', '#5bb83a', '#e2ff86', '#ff8ab4'], line: '#24521a' },
        shard: { colors: ['#5ff0ff', '#ffb042', '#e6ffff', '#ff7a2a'], line: '#16052c' },
        tuft: { colors: ['#ffffff', '#ffffff', '#ffd6ea'], line: '#9ab4e0' },
    };

    function spawn(particles, x, y, kind, o) {
        const life = o.life ?? .5;
        particles.push({
            x, y, kind, dx: 0, dy: 0, g: 0, drag: 0, size: 3, grow: 0, color: '#ffffff', rot: 0, spin: 0, delay: 0,
            flat: 1, ...o, life, maxLife: life,
        });
    }

    const rnd = (a, b) => a + Math.random() * (b - a);

    function burst(particles, event, reducedMotion) {
        if (!Array.isArray(particles) || !event || !Number.isFinite(event.x) || !Number.isFinite(event.y)) return;
        if (typeof reducedMotion === 'boolean' && typeof R.setReducedMotion === 'function') R.setReducedMotion(reducedMotion);
        const fx = fxFor(particles);
        const T = currentTheme;
        const { x, y } = event;
        const power = clamp(Number.isFinite(event.power) ? event.power : .5, 0, 1);
        const m = reducedMotion ? .35 : 1;
        const n = (count) => Math.max(1, Math.round(count * m));
        const dustLine = T.dustLine || '#b48a5a';
        // Outlined cartoon dust clouds thrown sideways (dir 0 = both ways).
        const puffs = (count, spread, up, size = 7, life = .45, dir = 0, ox = 0) => {
            for (let i = 0; i < n(count); i++) {
                const d = dir || (i % 2 ? 1 : -1);
                spawn(particles, x + ox + d * rnd(2, 12), y - rnd(1, 7), 'puff', {
                    dx: d * rnd(spread * .35, spread), dy: -rnd(up * .3, up), drag: 3.4, size: rnd(size * .7, size), grow: size * 1.5,
                    life: rnd(life * .7, life), color: T.dust, line: dustLine,
                });
            }
        };
        const disc = (color, from, to, life = .3, flat = 1, oy = 0, alpha = .5) => {
            if (reducedMotion && to > 70) to = 70;
            spawn(particles, x, y + oy, 'disc', { size: from, grow: (to - from) / life, life, color, flat, alpha });
        };
        // A starburst of short radial dashes (never a closed ring).
        const rays = (color, from, to, life = .32, oy = 0) => {
            if (reducedMotion && to > 60) to = 60;
            spawn(particles, x, y + oy - 24, 'rays', { size: from, grow: (to - from) / life, life, color, rot: rnd(0, 1) });
        };
        const flash = (size, oy = 0) => {
            if (reducedMotion) return;
            spawn(particles, x, y + oy, 'flash', { size, grow: size * 3, life: .11, rot: rnd(0, 1) });
        };
        const sparks = (count, colors, speed, size = 5, life = .5, gravity = 120, oy = 0) => {
            for (let i = 0; i < n(count); i++) {
                const a = rnd(0, TAU);
                const v = rnd(speed * .4, speed);
                spawn(particles, x, y + oy, 'spark', {
                    dx: Math.cos(a) * v, dy: Math.sin(a) * v - speed * .2, g: gravity, drag: 2, size: rnd(size * .6, size),
                    life: rnd(life * .6, life), color: colors[i % colors.length], spin: rnd(-6, 6),
                });
            }
        };
        const lines = (count, color, dir = 0, behind = 0) => {
            for (let i = 0; i < n(count); i++) {
                const d = dir || (i % 2 ? 1 : -1);
                spawn(particles, x - d * behind + rnd(-30, 30), y - rnd(8, 64), 'line', { dx: -d * rnd(500, 900), size: rnd(24, 54), life: rnd(.16, .28), color });
            }
        };
        const debris = (count, speed = 220, up = 260, oy = 0) => {
            const D = DEBRIS[T.debris] || DEBRIS.leaf;
            for (let i = 0; i < n(count); i++) {
                const a = -Math.PI / 2 + rnd(-1.2, 1.2);
                const v = rnd(speed * .5, speed);
                spawn(particles, x + rnd(-8, 8), y + oy - rnd(0, 6), T.debris || 'leaf', {
                    dx: Math.cos(a) * v, dy: Math.sin(a) * up / speed * v, g: T.debris === 'tuft' ? 120 : 520, drag: T.debris === 'leaf' ? 2.2 : 1.2,
                    size: rnd(4, 7), life: rnd(.6, .95), color: D.colors[i % D.colors.length], line: D.line, rot: rnd(0, TAU), spin: rnd(-9, 9),
                });
            }
        };
        const whoosh = (dir, size, color = '#ffffff', oy = -26) => {
            spawn(particles, x - dir * 18, y + oy, 'whoosh', { dx: -dir * 120, drag: 5, size, grow: size * 1.2, life: .3, color, dir });
        };
        switch (event.type) {
            case 'jump':
                puffs(4, 120, 26, 7, .36);
                disc('#ffffff', 8, 34, .2, .28, 0, .45);
                break;
            case 'land': {
                puffs(4 + Math.round(power * 7), 130 + power * 170, 24 + power * 30, 7 + power * 4, .5);
                disc('#ffffff', 12, 44 + power * 50, .24, .26, 0, .5);
                if (power > .55) debris(2 + Math.round(power * 4), 160 + power * 120, 220);
                if (power > .7) {
                    for (let i = 0; i < n(4); i++) {
                        const a = -Math.PI / 2 + (i - 1.5) * .55;
                        spawn(particles, x, y - 6, 'star', { dx: Math.cos(a) * 240, dy: Math.sin(a) * 200, g: 700, size: rnd(5, 7), life: .45, color: '#ffe14d', spin: rnd(-10, 10) });
                    }
                }
                break;
            }
            case 'skid':
                // Dust sprays forward off the planted foot, plus ground debris.
                puffs(5, 160, 60, 8, .45, heroDir, 22 * heroDir);
                debris(2, 160, 180);
                break;
            case 'ball':
                whoosh(heroDir, 26, '#ffffff');
                puffs(3, 90, 24, 6, .3, -heroDir);
                sparks(3, ['#c9ff5c', '#ffffff'], 140, 4, .3, 0, -26);
                break;
            case 'rev':
                puffs(4, 170, 34, 8, .42, -heroDir);
                disc('#d6ff6a', 10, 40, .2, .3, 0, .4);
                sparks(3, ['#e4ff6a', '#7ff6ff'], 170, 5, .3, 0, -16);
                break;
            case 'revmax':
                // The charge tops out: a bigger, hotter dust kick and a ping.
                flash(18, -60);
                puffs(8, 260, 46, 10, .5, -heroDir);
                sparks(8, ['#ff8a3d', '#ffe14d', '#ff4f6a', '#ffffff'], 260, 6, .4, 0, -22);
                break;
            case 'release':
                flash(22, -22);
                disc('#e4ff6a', 14, 92, .32, .38, -6, .45);
                puffs(10, 340, 50, 10, .55, -heroDir);
                whoosh(heroDir, 34, '#e4ff6a');
                lines(8, '#ffffff', heroDir, 40);
                sparks(8, ['#e4ff6a', '#7ff6ff', '#ffffff'], 300, 6, .45, 0, -20);
                break;
            case 'whirl':
                rays('#7ff6e0', 16, 54, .28);
                whoosh(heroDir, 30, '#7ff6e0', 0);
                sparks(8, ['#7ff6e0', '#ffffff', '#c9ff5c'], 260, 5, .4, 0);
                lines(5, '#d6fff6', heroDir, 30);
                break;
            case 'spring':
                for (let i = 0; i < (reducedMotion ? 1 : 3); i++) {
                    spawn(particles, x, y - 34 - i * 12, 'chevron', { size: 14, grow: 26, life: .34, color: i % 2 ? '#ff5fa2' : '#c9ff5c', dy: -260, delay: i * .06 });
                }
                disc('#ff8ac4', 10, 50, .22, .35, -28, .45);
                sparks(8, ['#c9ff5c', '#ff8ac4', '#ffffff'], 260, 6, .5, 300, -30);
                for (let i = 0; i < n(7); i++) {
                    const a = -Math.PI / 2 + rnd(-1.3, 1.3);
                    spawn(particles, x, y - 30, 'leaf', { dx: Math.cos(a) * rnd(120, 260), dy: Math.sin(a) * rnd(120, 260), g: 380, drag: 2.4, size: rnd(5, 7), life: rnd(.6, .9), color: i % 2 ? '#ff5fa2' : '#ffb3d6', line: '#7a1446', rot: rnd(0, TAU), spin: rnd(-8, 8) });
                }
                fx.springs.set(Math.round(x), 0);
                break;
            case 'boost':
                lines(7, '#bfffee', heroDir, 30);
                disc('#6dffd8', 10, 60, .22, .35, 0, .45);
                sparks(7, ['#6dffd8', '#ffffff'], 220, 5, .4, 0, -20);
                break;
            case 'loop':
                // A swoosh of sparkles along an arc over the hero, plus leaves.
                for (let i = 0; i < n(7); i++) {
                    const a = Math.PI + (i + .5) / 7 * Math.PI;
                    const r = 46 + power * 14;
                    spawn(particles, x + Math.cos(a) * r * heroDir, y - 30 + Math.sin(a) * r, 'spark', {
                        dx: -Math.sin(a) * 160 * heroDir, dy: Math.cos(a) * 160, drag: 3, size: rnd(4, 6.5), life: .34, delay: i * .025,
                        color: ['#ffffff', '#c9ff5c', '#7ff6ff'][i % 3], spin: 4,
                    });
                }
                debris(3, 180, 200, -10);
                lines(4, '#ffffff', heroDir, 20);
                break;
            case 'ramp':
                // Launch: speed lines stream behind the hero, never across him.
                lines(7, '#ffffff', heroDir, 70);
                puffs(5, 200, 50, 8, .4, -heroDir);
                disc('#ffe14d', 10, 50, .22, .5, 0, .4);
                sparks(5, ['#ffe14d', '#ffffff'], 240, 6, .45, 200);
                break;
            case 'pop': {
                flash(26);
                const robot = event.kind === 'bot' || event.kind === 'hopper';
                const colors = event.kind === 'hopper' ? ['#ff9a1f', '#5ff0e0'] : robot ? ['#ff5d4a', '#ffd23f'] : ['#5a1f5a', '#d64f92'];
                for (let i = 0; i < n(9); i++) {
                    const a = rnd(0, TAU);
                    const v = rnd(120, 320);
                    spawn(particles, x, y, robot && i % 3 === 0 ? 'bolt' : 'shard', { dx: Math.cos(a) * v, dy: Math.sin(a) * v - 160, g: 700, size: rnd(6, 9), life: rnd(.45, .7), color: colors[i % 2], line: robot ? '#2a0e14' : '#1f0a1f', spin: rnd(-14, 14), rot: a });
                }
                for (let i = 0; i < n(7); i++) {
                    const a = i / 7 * TAU;
                    spawn(particles, x + Math.cos(a) * 8, y + Math.sin(a) * 8, 'puff', { dx: Math.cos(a) * 120, dy: Math.sin(a) * 120, drag: 4, size: 8, grow: 16, life: .45, color: robot ? '#f2fbff' : '#ffe0f0', line: robot ? '#5a8aa0' : '#c25a8a' });
                }
                disc('#ffffff', 10, 64, .2, 1, 0, .55);
                sparks(5, ['#ffe14d', '#ffffff'], 240, 8, .5, 300);
                // Pops strung together in the air count up.
                if ((event.chain || 0) >= 2) spawn(particles, x, y - 30, 'pip', { dy: -110, drag: 1.8, size: 1.25, life: .75, text: `${Math.min(event.chain, 9)}x!`, color: '#c9ff5c' });
                break;
            }
            case 'net':
                // Little Devil safety net: a springy bounce.
                puffs(4, 140, 40, 7, .4);
                disc('#ffe14d', 10, 60, .24, .3, 0, .45);
                sparks(5, ['#ffe14d', '#ffffff', '#ff8a3d'], 220, 6, .45, 160, -10);
                if (fx) fx.net = { x, age: 0 };
                break;
            case 'bump':
                flash(18);
                for (let i = 0; i < n(5); i++) {
                    const a = -Math.PI / 2 + (i - 2) * .5;
                    spawn(particles, x, y, 'star', { dx: Math.cos(a) * 220, dy: Math.sin(a) * 220, g: 600, size: rnd(6, 9), life: .55, color: '#ffe14d', spin: rnd(-10, 10) });
                }
                disc('#ffffff', 10, 54, .18, 1, 0, .5);
                break;
            case 'hurt':
                flash(30);
                for (let i = 0; i < n(6); i++) {
                    const a = -Math.PI / 2 + (i - 2.5) * .5;
                    spawn(particles, x, y, 'star', { dx: Math.cos(a) * 240, dy: Math.sin(a) * 240, g: 600, size: rnd(7, 10), life: .6, color: '#ffe14d', spin: rnd(-10, 10) });
                }
                disc('#ff5f8a', 10, 56, .26, 1, -20, .4);
                break;
            case 'scatter':
                // Seeds knocked loose: a pink shock and cream-green leaf confetti.
                disc('#ff8ab4', 12, 60, .26, 1, 0, .4);
                for (let i = 0; i < n(12); i++) {
                    const a = rnd(0, TAU);
                    const v = rnd(120, 280);
                    spawn(particles, x, y, 'leaf', { dx: Math.cos(a) * v, dy: Math.sin(a) * v - 120, g: 420, drag: 2, size: rnd(4, 6), life: rnd(.6, .9), color: i % 2 ? '#fff5b0' : '#b9f23b', line: '#5a4a12', rot: a, spin: rnd(-10, 10) });
                }
                break;
            case 'respawn':
                for (let i = 0; i < n(12); i++) {
                    spawn(particles, x + rnd(-24, 24), y - rnd(0, 20), 'spark', { dy: -rnd(80, 220), size: rnd(4, 7), life: rnd(.4, .7), color: i % 2 ? '#e0c8ff' : '#ffffff', spin: 4 });
                }
                disc('#e0c8ff', 60, 14, .4, .5, -10, .4);
                break;
            case 'seed': {
                // The skyseed's leaf wings flutter off, with leaf confetti, an
                // upward sparkle and a +1 that floats up. All of it is drawn
                // behind the hero and starts a little behind the seed, so a
                // trail of pickups never covers his face.
                const fast = Math.abs(hero.vx) > 700;
                const bx = x - clamp(hero.vx, -1400, 1400) * .05;
                let wings = 0;
                for (const q of particles) if (q.kind === 'wing') wings++;
                if (wings < 6) {
                    for (const side of [-1, 1]) {
                        spawn(particles, bx + side * 9, y - 6, 'wing', { dx: side * rnd(90, 150), dy: -rnd(140, 210), g: 520, drag: 1.6, size: 1, life: fast ? .3 : .55, rot: side * .8, spin: side * rnd(8, 12), side, back: true });
                    }
                }
                for (let i = 0; i < n(fast ? 3 : 5); i++) {
                    const a = -Math.PI / 2 + rnd(-1.4, 1.4);
                    const v = rnd(70, 170);
                    spawn(particles, bx, y, 'leaf', { dx: Math.cos(a) * v, dy: Math.sin(a) * v, g: 260, drag: 2.6, size: rnd(2.6, 3.8), life: rnd(.4, .6) * (fast ? .7 : 1), color: ['#fff5b0', '#b9f23b', '#ffeb8a'][i % 3], line: '#7a5a12', rot: rnd(0, TAU), spin: rnd(-10, 10), back: true });
                }
                spawn(particles, bx, y - 10, 'spark', { dy: -140, drag: 3, size: 7, life: .3, color: '#ffffff', spin: 0, back: true });
                spawn(particles, bx + rnd(-6, 6), y, 'spark', { dy: -90, drag: 3, size: 4.5, life: .36, color: '#fff6b0', spin: 0, back: true });
                // One +1 at a time: a stream of pickups shows a single rising pip.
                let fresh = false;
                for (let i = particles.length - 1; i >= 0 && !fresh; i--) fresh = particles[i].kind === 'pip' && !particles[i].text && particles[i].maxLife - particles[i].life < .22;
                if (!fresh) spawn(particles, x + 6, y - 64, 'pip', { dy: -90, drag: 1.8, size: .9, life: .6 });
                break;
            }
            case 'gem':
                flash(24);
                rays('#6cffe6', 14, 70, .4);
                disc('#c9fff6', 10, 46, .3, 1, 0, .3);
                sparks(18, ['#6cffe6', '#ffffff', '#c9fff6'], 340, 8, .7, 60);
                break;
            case 'checkpoint':
                confetti(particles, x, y, n(28));
                disc('#e0ff70', 10, 80, .4, 1, 0, .35);
                sparks(6, ['#ffffff', '#e0ff70'], 200, 6, .5, 0);
                fx.checkpoints.set(Math.round(event.x), 0);
                break;
            case 'finish':
                // Confetti and fireworks; the windmill's sails spin up on their own.
                confetti(particles, x, y - 40, n(44));
                rays('#e0ff70', 22, 90, .5, -40);
                if (!reducedMotion) {
                    for (let i = 0; i < 6; i++) {
                        spawn(particles, x + rnd(-160, 160), y + 100, 'rocket', { dy: -rnd(520, 640), dx: rnd(-60, 60), g: 420, size: 3, life: rnd(.7, .95), delay: i * .22, color: ['#ff5fa2', '#ffde3d', '#5ff0e0', '#b6f23b', '#ff8a3d', '#ffffff'][i] });
                    }
                }
                break;
            case 'shake':
                // The caller shakes the camera; the jolt knocks loose grit and debris.
                puffs(2 + Math.round(power * 4), 150, 50, 6 + power * 3, .4);
                if (power >= .3) debris(1 + Math.round(power * 4), 200, 260);
                break;
            default:
                break;
        }
        if (particles.length > MAX_PARTICLES) particles.splice(0, particles.length - MAX_PARTICLES);
    }

    function confetti(particles, x, y, count) {
        const colors = ['#ff5fa2', '#ffde3d', '#5ff0e0', '#b6f23b', '#ff8a3d', '#a98bff'];
        for (let i = 0; i < count; i++) {
            const a = -Math.PI / 2 + rnd(-1.1, 1.1);
            const v = rnd(200, 460);
            spawn(particles, x, y, 'confetti', {
                dx: Math.cos(a) * v, dy: Math.sin(a) * v, g: 380, drag: 1.6, size: rnd(4, 7), life: rnd(1, 1.6),
                color: colors[i % colors.length], rot: rnd(0, TAU), spin: rnd(-12, 12),
            });
        }
    }

    function advanceParticles(particles, dt) {
        if (!Array.isArray(particles) || !(dt > 0)) return;
        const fx = fxStore.get(particles);
        if (fx) {
            if (fx.net) {
                fx.net.age += dt;
                if (fx.net.age > 1.5) fx.net = null;
            }
            for (const [key, age] of fx.springs) {
                if (age > 1) fx.springs.delete(key);
                else fx.springs.set(key, age + dt);
            }
            for (const [key, age] of fx.checkpoints) {
                if (age > 3) fx.checkpoints.delete(key);
                else fx.checkpoints.set(key, age + dt);
            }
        }
        for (let index = particles.length - 1; index >= 0; index--) {
            const p = particles[index];
            if (p.delay > 0) {
                p.delay -= dt;
                continue;
            }
            p.life -= dt;
            if (p.life <= 0) {
                if (p.kind === 'rocket') explode(particles, p);
                particles.splice(index, 1);
                continue;
            }
            if (p.drag) {
                const k = Math.exp(-p.drag * dt);
                p.dx *= k;
                p.dy *= k;
            }
            p.x += p.dx * dt;
            p.y += p.dy * dt;
            p.dy += (p.g ?? 220) * dt;
            if (p.grow) p.size += p.grow * dt;
            if (p.spin) p.rot += p.spin * dt;
        }
    }

    function explode(particles, p) {
        const colors = [p.color, '#ffffff', p.color, '#fff6b0'];
        for (let i = 0; i < 22; i++) {
            const a = i / 22 * TAU;
            const v = rnd(160, 280);
            spawn(particles, p.x, p.y, 'spark', { dx: Math.cos(a) * v, dy: Math.sin(a) * v, g: 160, drag: 1.4, size: rnd(4, 7), life: rnd(.6, .95), color: colors[i % 4], spin: 5 });
        }
        spawn(particles, p.x, p.y, 'disc', { size: 6, grow: 200, life: .3, color: p.color, alpha: .45 });
    }

    function leafPath(ctx, size) {
        ctx.beginPath();
        ctx.moveTo(-size, 0);
        ctx.quadraticCurveTo(0, -size * .8, size, 0);
        ctx.quadraticCurveTo(0, size * .8, -size, 0);
        ctx.closePath();
    }

    // pass: 'back' draws only pickup effects (behind the hero), 'front' the
    // rest; no pass draws everything.
    function drawParticles(ctx, particles, pass) {
        const back = pass === 'back';
        for (const p of particles) {
            if (p.delay > 0) continue;
            if (pass && Boolean(p.back) !== back) continue;
            const t = p.life / p.maxLife;
            // Pickup bits fade where they would cross the hero's body.
            const dim = p.back && Math.abs(p.x - hero.x) < 34 && p.y > hero.y - 96 && p.y < hero.y + 4 ? .4 : 1;
            switch (p.kind) {
                case 'puff':
                    ctx.globalAlpha = Math.min(1, t * 1.8) * .95;
                    inkOval(ctx, p.x, p.y, p.size, p.size * .84, p.color, p.line || '#b48a5a', 0, 1.1);
                    break;
                case 'dust':
                    ctx.globalAlpha = Math.min(1, t * 1.6) * .9;
                    fillOval(ctx, p.x, p.y, p.size, p.size * .86, p.color);
                    break;
                case 'disc':
                    // A soft filled puff of light, no outline.
                    ctx.globalAlpha = (p.alpha ?? .5) * t;
                    fillOval(ctx, p.x, p.y, Math.max(.5, p.size), Math.max(.5, p.size * p.flat), p.color);
                    ctx.globalAlpha = (p.alpha ?? .5) * t * .8;
                    fillOval(ctx, p.x, p.y, Math.max(.5, p.size * .55), Math.max(.5, p.size * .55 * p.flat), '#ffffff');
                    break;
                case 'rays': {
                    ctx.globalAlpha = Math.min(1, t * 1.8);
                    ctx.lineCap = 'round';
                    const len = 6 + 12 * t;
                    for (let k = 0; k < 8; k++) {
                        const a = p.rot + k * TAU / 8;
                        const r0 = p.size;
                        const r1 = p.size + len * (k % 2 ? .6 : 1);
                        stroke(ctx, [[p.x + Math.cos(a) * r0, p.y + Math.sin(a) * r0], [p.x + Math.cos(a) * r1, p.y + Math.sin(a) * r1]], p.color, 2 + 2.5 * t);
                    }
                    break;
                }
                case 'chevron':
                    // A rising "boing" arrow.
                    ctx.globalAlpha = Math.min(1, t * 1.8);
                    ctx.lineCap = 'round';
                    ctx.lineJoin = 'round';
                    ctx.beginPath();
                    ctx.moveTo(p.x - p.size, p.y + p.size * .45);
                    ctx.lineTo(p.x, p.y - p.size * .25);
                    ctx.lineTo(p.x + p.size, p.y + p.size * .45);
                    ctx.strokeStyle = '#2a1418';
                    ctx.lineWidth = 6.4;
                    ctx.stroke();
                    ctx.strokeStyle = p.color;
                    ctx.lineWidth = 3.6;
                    ctx.stroke();
                    break;
                case 'flash':
                    ctx.globalAlpha = Math.min(1, t * 1.6);
                    starPath(ctx, p.x, p.y, p.size, p.size * .42, 8, p.rot);
                    ctx.fillStyle = '#ffffff';
                    ctx.fill();
                    break;
                case 'spark':
                    ctx.globalAlpha = Math.min(1, t * 2) * dim;
                    twinkle(ctx, p.x, p.y, p.size * (.5 + t * .5), p.color);
                    break;
                case 'star':
                    ctx.globalAlpha = Math.min(1, t * 2);
                    starPath(ctx, p.x, p.y, p.size, p.size * .45, 5, p.rot);
                    ctx.fillStyle = p.color;
                    ctx.fill();
                    ctx.lineWidth = 1.6;
                    ctx.strokeStyle = '#5a2a1a';
                    ctx.stroke();
                    break;
                case 'line':
                    ctx.globalAlpha = t * .9;
                    stroke(ctx, [[p.x, p.y], [p.x + Math.sign(p.dx) * -p.size, p.y]], p.color, 2.6 * t + .6);
                    break;
                case 'whoosh': {
                    // A crescent of air peeling off behind a launch.
                    ctx.globalAlpha = t * .8;
                    ctx.save();
                    ctx.translate(p.x, p.y);
                    ctx.scale(p.dir < 0 ? -1 : 1, 1);
                    ctx.beginPath();
                    ctx.arc(0, 0, p.size, Math.PI * .55, Math.PI * 1.45);
                    ctx.arc(p.size * .35, 0, p.size * .8, Math.PI * 1.38, Math.PI * .62, true);
                    ctx.closePath();
                    ctx.fillStyle = p.color;
                    ctx.fill();
                    ctx.restore();
                    break;
                }
                case 'confetti': {
                    ctx.globalAlpha = Math.min(1, t * 2.5);
                    ctx.save();
                    ctx.translate(p.x + Math.sin(p.rot * 1.3) * 3, p.y);
                    ctx.rotate(p.rot);
                    ctx.scale(1, Math.cos(p.rot * 2.2));
                    ctx.fillStyle = p.color;
                    ctx.fillRect(-p.size / 2, -p.size * .3, p.size, p.size * .6);
                    ctx.restore();
                    break;
                }
                case 'leaf':
                case 'wing': {
                    ctx.globalAlpha = Math.min(1, t * 2.5) * dim;
                    ctx.save();
                    ctx.translate(p.x + Math.sin(p.rot * 1.5) * 3, p.y);
                    ctx.rotate(p.rot);
                    ctx.scale(1, .45 + .55 * Math.abs(Math.cos(p.rot * 1.7)));
                    if (p.kind === 'wing') {
                        ctx.beginPath();
                        ctx.moveTo(0, 0);
                        ctx.bezierCurveTo(6, -10, 17, -12, 21, -4);
                        ctx.bezierCurveTo(16, 1, 7, 3, 0, 0);
                        ink(ctx, p.side < 0 ? '#fff5b0' : '#ffeb8a', '#7a4a12', 1.6);
                    } else {
                        leafPath(ctx, p.size);
                        ink(ctx, p.color, p.line || '#24521a', .9);
                    }
                    ctx.restore();
                    break;
                }
                case 'tuft':
                    ctx.globalAlpha = Math.min(1, t * 2);
                    fillOval(ctx, p.x, p.y + p.size * .3, p.size * 1.6, p.size * .8, '#d6e6ff');
                    fillOval(ctx, p.x - p.size * .6, p.y, p.size * .8, p.size * .8, p.color);
                    fillOval(ctx, p.x + p.size * .5, p.y - p.size * .2, p.size, p.size, p.color);
                    break;
                case 'shard':
                    ctx.globalAlpha = Math.min(1, t * 2);
                    ctx.save();
                    ctx.translate(p.x, p.y);
                    ctx.rotate(p.rot);
                    polyPath(ctx, [[-p.size * .4, p.size * .3], [0, -p.size], [p.size * .4, p.size * .3]]);
                    ink(ctx, p.color, p.line || '#16052c', .9);
                    ctx.restore();
                    break;
                case 'pip': {
                    const pop = (p.size || 1) * (1 + .5 * clamp((t - .8) / .2, 0, 1));
                    ctx.globalAlpha = Math.min(1, t * 2.2);
                    ctx.save();
                    ctx.translate(p.x, p.y);
                    ctx.scale(pop, pop);
                    ctx.font = 'italic 900 19px "Barlow Condensed", "Arial Narrow", Impact, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.lineWidth = 4.5;
                    ctx.strokeStyle = '#4a2208';
                    ctx.strokeText(p.text || '+1', 0, 0);
                    ctx.fillStyle = p.text ? p.color : '#fff3a0';
                    ctx.fillText(p.text || '+1', 0, 0);
                    ctx.restore();
                    break;
                }
                case 'bolt':
                    // A loose hex nut from a popped Bluster-bot.
                    ctx.globalAlpha = Math.min(1, t * 2);
                    ctx.beginPath();
                    for (let k = 0; k < 6; k++) {
                        const a = p.rot + k * Math.PI / 3;
                        if (k) ctx.lineTo(p.x + Math.cos(a) * p.size * .7, p.y + Math.sin(a) * p.size * .7);
                        else ctx.moveTo(p.x + Math.cos(a) * p.size * .7, p.y + Math.sin(a) * p.size * .7);
                    }
                    ctx.closePath();
                    ink(ctx, '#c8d2e0', p.line || '#102a36', .9);
                    fillOval(ctx, p.x, p.y, p.size * .26, p.size * .26, '#102a36');
                    break;
                case 'rocket':
                    ctx.globalAlpha = 1;
                    stroke(ctx, [[p.x, p.y], [p.x - p.dx * .05, p.y - p.dy * .05]], p.color, 3);
                    fillOval(ctx, p.x, p.y, 3, 3, '#ffffff');
                    break;
                default:
                    ctx.globalAlpha = Math.max(0, Math.min(1, t));
                    fillOval(ctx, p.x, p.y, p.size || 2, (p.size || 2) * .7, p.color || '#ffffff', .4);
            }
        }
        ctx.globalAlpha = 1;
    }

    // Wind streaks rushing past at top speed.
    function speedStreaks(ctx, p, o, camera, width, time) {
        const k = clamp((o.speed - 950) / 400, 0, 1);
        const count = 3 + Math.round(k * 7);
        const dir = Math.abs(p.vx) > 40 ? Math.sign(p.vx) : p.face || 1;
        const span = width + 300;
        ctx.lineCap = 'round';
        for (let i = 0; i < count; i++) {
            const len = 50 + random(i, 1) * 110;
            const x = camera - 150 + ((((random(i, 2) * span - time * (900 + random(i, 3) * 700) * dir) % span) + span) % span);
            const y = p.y - 150 + random(i, 4) * 190 + Math.sin(time * 3 + i) * 4;
            ctx.globalAlpha = (.25 + .35 * k) * (.6 + .4 * random(i, 5));
            stroke(ctx, [[x, y], [x + len * dir, y]], '#ffffff', 2 + random(i, 6) * 2);
        }
        ctx.globalAlpha = 1;
    }

    // --------------------------------------------------------------- drawRun
    // Off-screen marker: when the hero flies above the top of the view, a badge
    // with his face and an arrow sits on the top edge right above him.
    function heroMarker(ctx, run, o, cameraY, time) {
        const p = run.player;
        const above = cameraY - (p.y - 92);
        if (above <= 0) return;
        const x = p.x;
        const y = cameraY + 32;
        const pulse = A.isReducedMotion() ? 0 : Math.sin(time * 9) * 1.5;
        ctx.save();
        ctx.globalAlpha = clamp(above / 30, 0, 1);
        polyPath(ctx, [[x, y - 24 - pulse], [x + 8, y - 15 - pulse], [x - 8, y - 15 - pulse]]);
        ink(ctx, '#ffe14d', '#1c0d21', 1.8);
        A.inkOval(ctx, x, y, 15, 15, '#ffffff', '#1c0d21', 0, 2.2);
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, 13.4, 0, TAU);
        ctx.clip();
        R.drawHero(ctx, x - 2.4, y + 30, { state: 'idle', face: o.face, time: 0, scale: .46, ghosts: false });
        ctx.restore();
        ctx.restore();
    }

    // Tiny targets (a few pixels, e.g. a colour probe) draw straight from the
    // painters so they never evict or rebuild the full-screen caches.
    function tinyTarget(ctx) {
        const canvas = ctx.canvas;
        return Boolean(canvas && canvas.width * canvas.height <= 4096);
    }

    const netHits = new WeakMap();

    function drawRun(ctx, run, width, camera, time, particles, cameraY) {
        const { course } = run;
        const T = themeOf(course);
        currentTheme = T;
        const H = course.height || VIEW;
        if (!Number.isFinite(cameraY)) {
            // Older callers pass no vertical camera: follow the engine's target on tall courses.
            cameraY = H > VIEW && typeof R.cameraTarget === 'function' ? R.cameraTarget(run, width, VIEW).y || 0 : 0;
        }
        const s = scaleOf(ctx);
        const sb = bucket(s);
        const fx = fxStore.get(particles);
        const reduced = A.isReducedMotion();
        const direct = tinyTarget(ctx);
        // How much world the canvas shows below the view top (taller than
        // VIEW when the game widens the view on touch screens).
        const m0 = ctx.getTransform();
        const viewH = ctx.canvas && m0.d > 0 && !direct ? clamp((ctx.canvas.height - m0.f) / m0.d, VIEW * .5, VIEW * 2.5) : VIEW;
        if (!direct && plain(m0)) {
            lastRun = { s: m0.a, width };
            if (warmJob) stopWarm();
        }
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        background(ctx, T, width, camera, cameraY, courseFrame(course), time, s, direct, { holes: pitSpans(course, camera, width), height: viewH });

        ctx.save();
        ctx.translate(-camera, -cameraY);
        const left = camera - 160;
        const right = camera + width + 160;
        pitHaze(ctx, T, course, camera - 20, camera + width + 20, time, cameraY + viewH);
        const vx = run.player.vx || 0;
        if (direct) drawStatic(ctx, course, T, camera - 8, camera + width + 8);
        else terrain(ctx, course, T, camera - 8, camera + width + 8, s, vx > 50 ? 1 : vx < -50 ? -1 : 0, cameraY + viewH + 40);
        if (Array.isArray(run.nets) && run.nets.length) {
            const hit = fx && fx.net ? fx.net : null;
            for (const net of run.nets) {
                if (net.x + net.w + 20 < left || net.x - 20 > right) continue;
                A.drawNet(ctx, net, time, hit);
            }
        }
        drawObjects(ctx, run, T, left, right, time, sb, fx);

        const seeds = course.seeds;
        for (let i = seedRange(seeds, left); i < seeds.length && seeds[i].x <= right; i++) {
            if (!run.seeds.has(i)) A.drawSeed(ctx, seeds[i].x, seeds[i].y, time * 4 + i * .55, sb);
        }
        course.gems.forEach(({ x, y }, index) => {
            if (x >= left && x <= right && !(run.gemMask & (1 << index))) A.drawGem(ctx, x, y, time + index, sb);
        });
        for (const loose of run.loose || []) {
            if (loose.x >= left && loose.x <= right) A.drawLoose(ctx, loose, time, sb);
        }
        const px = run.player.x;
        // Enemies move on the engine's enemy clock (slower in Little Devil mode).
        const enemyTime = Number.isFinite(run.enemyTime) ? run.enemyTime : run.time;
        for (let index = 0; index < course.puffs.length; index++) {
            if (run.popped.has(index)) continue;
            const pos = puffPosition(course, index, enemyTime);
            if (pos.x >= left && pos.x <= right) A.drawEnemy(ctx, pos, time + index, sb, px);
        }

        const o = heroInputs(run, time);
        const p = run.player;
        const memo = heroMemo.get(p);
        if (memo?.revKick) {
            memo.revKick = false;
            if (Array.isArray(particles)) burst(particles, { type: 'revmax', x: p.x, y: p.y }, reduced);
        }
        hero.x = p.x;
        hero.y = p.y;
        hero.vx = p.vx || 0;
        hero.vy = p.vy || 0;
        heroDir = Math.abs(hero.vx) > 40 ? Math.sign(hero.vx) : p.face < 0 ? -1 : 1;
        if (!reduced && o.speed > 950 && o.state !== 'idle') speedStreaks(ctx, p, o, camera, width, time);
        // Pickup confetti goes behind the hero; impacts go in front.
        if (Array.isArray(particles)) drawParticles(ctx, particles, 'back');
        heroShadow(ctx, run, o);
        R.drawHero(ctx, p.x, p.y, o);
        for (const loop of course.loops || []) {
            if (loop.x + loop.r + 40 >= left && loop.x - loop.r - 40 <= right) A.drawLoopFront(ctx, loop, T.id);
        }
        if (Array.isArray(particles)) drawParticles(ctx, particles, 'front');
        heroMarker(ctx, run, o, cameraY, time);
        ctx.restore();

        if (!direct) foreground(ctx, T, width, camera, time, run.player.x - camera, run.player.y - cameraY - 40, s, viewH);
    }

    // ------------------------------------------------------------- warm-up
    // Builds a course's backdrop, first terrain chunks and foreground sprites a
    // piece at a time in idle moments, so its first frame (behind the act
    // card) does not stall. Scale and view width default to the last run
    // drawn; without them it guesses from the stage canvas.
    let lastRun = null;
    let warmJob = null;
    const idle = (fn) => (typeof requestIdleCallback === 'function' ? { idle: requestIdleCallback(fn, { timeout: 600 }) } : { timer: setTimeout(fn, 24) });
    function stopWarm() {
        if (!warmJob) return;
        if (warmJob.handle?.idle !== undefined && typeof cancelIdleCallback === 'function') cancelIdleCallback(warmJob.handle.idle);
        if (warmJob.handle?.timer !== undefined) clearTimeout(warmJob.handle.timer);
        warmJob = null;
    }

    function guessView() {
        if (lastRun) return lastRun;
        if (typeof document === 'undefined' || typeof R.viewSize !== 'function') return null;
        const stage = document.getElementById('stage');
        if (!stage?.width || !stage.height) return null;
        const size = R.viewSize(stage.width, stage.height);
        return size?.scale > 0 ? { s: size.scale, width: stage.width / size.scale + 48 } : null;
    }

    function warmCaches(course, scale, width) {
        stopWarm();
        const view = scale > 0 ? { s: scale, width: width || 1000 } : guessView();
        if (!course?.trails?.length || !view) return false;
        const T = themeOf(course);
        const s = view.s;
        const cs = cacheScale(s, 2.5);
        const startX = course.trails[0][0][0];
        const first = Math.floor((startX - 200) / CHUNK);
        const last = Math.floor((startX + view.width + 200) / CHUNK);
        const jobs = [() => skyCanvas(T, view.width, s)];
        for (let i = 0; i < LAYERS[T.kind].length; i++) jobs.push(() => layerCanvas(T, i, s));
        for (let i = first; i <= last + 1; i++) jobs.push(() => chunk(course, T, i, cs, last - first + 3));
        jobs.push(() => fgSprites(T, s), () => pitStrip(T), () => {
            // Pickups, enemies and the curled-up hero, drawn once off screen so
            // their sprite frames exist before the run needs them.
            const g = makeCanvas(4, 4).getContext('2d');
            g.setTransform(s, 0, 0, s, -9999 * s, 0);
            const sb = bucket(s);
            for (let f = 0; f < 10; f++) A.drawSeed(g, 0, 0, f / 2.4 + .01, sb);
            A.drawGem(g, 0, 0, 0, sb);
            for (const kind of ['puff', 'bot', 'hopper']) A.drawEnemy(g, { x: 0, y: 0, kind, face: -1, lift: 0 }, 0, sb, 0);
            R.drawHero?.(g, 0, 0, { state: 'ball', time: 0, speed: 600, rim: T.heroRim });
        });
        const job = { jobs, handle: null };
        const step = () => {
            if (warmJob !== job) return;
            const next = job.jobs.shift();
            try {
                next?.();
            } catch {
                job.jobs.length = 0;
            }
            if (job.jobs.length) job.handle = idle(step);
            else warmJob = null;
        };
        warmJob = job;
        job.handle = idle(step);
        return true;
    }

    // Frees cached canvases for every course but `keepCourse` (null frees all).
    // Called by the game whenever a stage is left or changed.
    function releaseCaches(keepCourse = null) {
        stopWarm();
        const keepTheme = keepCourse ? themeOf(keepCourse) : null;
        for (const course of [...chunkStore.keys()]) {
            if (course !== keepCourse) chunkStore.delete(course);
        }
        if (!keepTheme || !layerOwner.startsWith(`${keepTheme.id}@`)) {
            layerStore.clear();
            layerOwner = '';
        }
        if (!keepTheme || !skyOwner.startsWith(`${keepTheme.id}@`)) {
            skyStore.clear();
            skyOwner = '';
        }
        logoCache.clear();
        A.releaseSprites(keepTheme ? [`fgb-${keepTheme.id}@`, `fgt-${keepTheme.id}@`, `pit-${keepTheme.id}@`] : []);
    }

    // -------------------------------------------------------------- drawCard
    function drawCard(canvas, course, index) {
        const ctx = canvas.getContext('2d');
        const T = themeOf(course);
        const length = course.length || 2000;
        // Frame the course's first loop, the hero sprinting in toward it.
        const loop = (course.loops || []).find((l) => l.x > 600 && l.x < length - 400);
        const width = loop ? 860 : 760;
        const k = canvas.width / width;
        const visible = canvas.height / k;
        const fallback = [{ camera: 1260, hero: 1395, state: 'run', speed: 900 }, { camera: 3690, hero: 3880, state: 'ball', air: 70 }, { camera: 6330, hero: 6440, state: 'dash' }];
        let view = loop
            ? { camera: loop.x - width * .6, hero: loop.x - loop.r - width * .25, state: 'run', speed: 900 }
            : fallback[index] || { camera: Math.round(length * .3), hero: Math.round(length * .3) + 160, state: 'run', speed: 900 };
        if (view.camera > length - 400) view = { camera: Math.max(0, length * .3), hero: length * .3 + 160, state: 'run', speed: 900 };
        const ground = groundAt(course, view.hero) ?? (course.finishY ?? 350);
        const H = course.height || VIEW;
        const floor = loop ? Math.max(ground, loop.y) : ground;
        const top = clamp(floor - visible * (loop ? .85 : .86), 0, Math.max(0, H - visible));
        // Frame the backdrop as if the camera sat where the game would put it.
        const cameraY = clamp(ground - VIEW * .66, 0, Math.max(0, H - VIEW));
        ctx.setTransform(k, 0, 0, k, 0, -(top - cameraY) * k);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const s = scaleOf(ctx);
        background(ctx, T, width, view.camera, cameraY, courseFrame(course), 0, s, true, { holes: pitSpans(course, view.camera, width), height: (top - cameraY) + visible });
        ctx.setTransform(k, 0, 0, k, -view.camera * k, -top * k);
        const left = view.camera - 80;
        const right = view.camera + width + 80;
        pitHaze(ctx, T, course, left, right, 0, top + visible);
        drawStatic(ctx, course, T, left, right);
        const fakeRun = { course, checkpoint: 0, finished: false, time: 0 };
        drawObjects(ctx, fakeRun, T, left, right, 0, bucket(s), null);
        course.seeds.forEach(({ x, y }) => {
            if (x > left && x < right) A.drawSeed(ctx, x, y, x * .1, bucket(s));
        });
        course.gems.forEach(({ x, y }, i) => {
            if (x > left && x < right) A.drawGem(ctx, x, y, i, bucket(s));
        });
        course.puffs.forEach((_, i) => {
            const { x, y } = puffPosition(course, i, 0);
            if (x > left && x < right) A.drawPuff(ctx, x, y, i, bucket(s), 0);
        });
        const hy = (groundAt(course, view.hero) ?? ground) - (view.air || 0);
        const slope = view.air ? 0 : Math.atan2((groundAt(course, view.hero + 6) ?? hy) - hy, 6);
        R.drawHero(ctx, view.hero, hy, { state: view.state, face: 1, time: .35, speed: view.speed ?? 900, vx: 560, vy: -260, distance: 30, phase: 1.1, angle: slope, rim: T.heroRim });
        for (const loop of course.loops || []) {
            if (loop.x + loop.r + 40 >= left && loop.x - loop.r - 40 <= right) A.drawLoopFront(ctx, loop, T.id);
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        // The player is looking at this stage: get its art ready in idle time.
        warmCaches(course);
        const shade = ctx.createLinearGradient(0, canvas.height * .55, 0, canvas.height);
        shade.addColorStop(0, '#10061a00');
        shade.addColorStop(1, '#10061a55');
        ctx.fillStyle = shade;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    // --------------------------------------------------------- title scene
    let titleCourse = null;
    function titleWorld() {
        if (titleCourse) return titleCourse;
        const points = [];
        for (let i = -4; i <= 1400; i++) points.push([i * 240, Math.round(352 + Math.sin(i * 1.1) * 9 + Math.sin(i * .43) * 12)]);
        const ledges = [];
        for (let i = 2; i < 1400; i += 5) ledges.push({ x: i * 240 + 40, y: 238 + (i % 3) * 14, width: 170 + (i % 4) * 30 });
        titleCourse = {
            id: 'fernfall', trails: [points], ledges, springs: [], pads: [], puffs: [], checkpoints: [], seeds: [], gems: [],
            loops: [], ramps: [], height: VIEW, length: 1400 * 240, finish: Infinity,
        };
        return titleCourse;
    }

    const TITLE_CYCLE = 7.5;
    // [start, end, startSpeed, endSpeed, state]
    const TITLE_SEGMENTS = [
        [0, 3, 800, 800, 'run'], [3, 3.4, 800, 0, 'skid'], [3.4, 4.45, 0, 0, 'rev'],
        [4.45, 6.4, 1500, 800, 'dash'], [6.4, 7.5, 800, 800, 'run'],
    ];
    const CYCLE_DISTANCE = TITLE_SEGMENTS.reduce((sum, [a, b, v0, v1]) => sum + (b - a) * (v0 + v1) / 2, 0);

    function titleMotion(time) {
        const cycles = Math.floor(time / TITLE_CYCLE);
        const u = time - cycles * TITLE_CYCLE;
        let distance = cycles * CYCLE_DISTANCE;
        for (const [a, b, v0, v1, state] of TITLE_SEGMENTS) {
            if (u >= b) {
                distance += (b - a) * (v0 + v1) / 2;
                continue;
            }
            const t = u - a;
            const speed = v0 + (v1 - v0) * t / (b - a);
            distance += t * (v0 + speed) / 2;
            return { distance, speed, state, phase: t / (b - a) };
        }
        return { distance, speed: 800, state: 'run', phase: 0 };
    }

    // Letter canvases per (size, scale, font) key. A small map rather than a
    // single slot, so a resize or font swap never makes two keys evict each
    // other every frame.
    const logoCache = new Map();
    let logoRatio = null;
    let fontAsked = false;
    let fontReady = false;
    const LOGO_FONT = (size) => `italic 900 ${size}px "Barlow Condensed", "Arial Narrow", Impact, sans-serif`;
    const LOGO_TEXT = 'RUMBLEJACK';

    function askLogoFont() {
        if (fontAsked || typeof document === 'undefined' || !document.fonts?.load) return;
        fontAsked = true;
        document.fonts.load(LOGO_FONT(80)).then((faces) => {
            if (faces.length) {
                fontReady = true;
                logoCache.clear();
                logoRatio = null;
            }
        }).catch(() => {});
    }

    // Logo width per pixel of font size, measured once per font state.
    function logoWidthRatio() {
        askLogoFont();
        if (logoRatio?.fontReady === fontReady) return logoRatio.ratio;
        const measure = makeCanvas(8, 8).getContext('2d');
        measure.font = LOGO_FONT(100);
        let width = 0;
        for (const ch of LOGO_TEXT) width += measure.measureText(ch).width * .94;
        logoRatio = { fontReady, ratio: width / 100 };
        return logoRatio.ratio;
    }

    // The painted part of a letter canvas, so each frame copies only those
    // pixels instead of the generous padding around the glyph.
    function trimBox(g, canvas) {
        const { width, height } = canvas;
        let data;
        try {
            data = g.getImageData(0, 0, width, height).data;
        } catch {
            return { x: 0, y: 0, w: width, h: height };
        }
        let x0 = width;
        let y0 = height;
        let x1 = -1;
        let y1 = -1;
        for (let y = 0; y < height; y++) {
            const row = y * width * 4;
            for (let x = 0; x < width; x++) {
                if (data[row + x * 4 + 3] === 0) continue;
                if (x < x0) x0 = x;
                if (x > x1) x1 = x;
                if (y < y0) y0 = y;
                y1 = y;
            }
        }
        if (x1 < 0) return { x: 0, y: 0, w: 1, h: 1 };
        return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    }

    function logoLetters(size, s) {
        askLogoFont();
        const key = `${size}:${s}:${fontReady}`;
        const hit = logoCache.get(key);
        if (hit) return hit;
        const text = LOGO_TEXT;
        const measure = makeCanvas(8, 8).getContext('2d');
        measure.font = LOGO_FONT(size);
        const letters = [];
        let x = 0;
        const pad = size * .3;
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            const w = measure.measureText(ch).width;
            const jack = i >= 6;
            const canvas = makeCanvas((w + pad * 2) * s, size * 1.5 * s);
            const g = canvas.getContext('2d');
            g.scale(s, s);
            g.font = LOGO_FONT(size);
            g.textBaseline = 'alphabetic';
            g.lineJoin = 'round';
            const bx = pad;
            const by = size * 1.08;
            const depth = Math.max(4, size * .09);
            for (let d = depth; d > 0; d -= 1) {
                g.fillStyle = d > depth * .5 ? '#1b0b22' : '#5a1f5a';
                g.strokeStyle = '#1b0b22';
                g.lineWidth = size * .14;
                g.strokeText(ch, bx + d * .5, by + d);
                g.fillText(ch, bx + d * .5, by + d);
            }
            g.lineWidth = size * .13;
            g.strokeStyle = '#1b0b22';
            g.strokeText(ch, bx, by);
            const grad = g.createLinearGradient(0, by - size * .75, 0, by);
            if (jack) {
                grad.addColorStop(0, '#f6ffb0');
                grad.addColorStop(.45, '#c4f53f');
                grad.addColorStop(1, '#55b51a');
            } else {
                grad.addColorStop(0, '#fffbe0');
                grad.addColorStop(.45, '#ffd83f');
                grad.addColorStop(1, '#ff8a1f');
            }
            g.fillStyle = grad;
            g.fillText(ch, bx, by);
            letters.push({ ch, canvas, x, w, pad, jack, trim: trimBox(g, canvas) });
            x += w * .94;
        }
        // Keep the two most recent sizes (e.g. across a rotation).
        while (logoCache.size >= 2) logoCache.delete(logoCache.keys().next().value);
        const entry = { key, letters, width: x, size };
        logoCache.set(key, entry);
        return entry;
    }

    // Letters bob and hop straight up and down (no per-letter rotation or
    // scaling), so on the usual plain transform each one is a 1:1 pixel copy
    // of its cached canvas: cheap enough for slow tablets.
    function drawLogo(ctx, width, height, time, top) {
        const m = ctx.getTransform();
        const s = scaleOf(ctx);
        const flat = plain(m) && m.a <= 3;
        const sc = flat ? +m.a.toFixed(4) : Math.min(bucket(s), 2.5);
        let size = Math.min(height * .25, width * .2);
        size = Math.round(Math.min(size, width * .88 / logoWidthRatio()));
        const logo = logoLetters(size, sc);
        const x0 = (width - logo.width) / 2;
        const y0 = top ?? height * .06;
        logo.letters.forEach((letter, i) => {
            const bob = Math.sin(time * 3.2 - i * .55) * size * .035;
            const hop = Math.max(0, Math.sin(time * 1.4 - i * .3)) ** 12 * size * .07;
            const lx = x0 + letter.x - letter.pad;
            const ly = y0 + bob - hop - size * .33;
            const { trim } = letter;
            if (flat) {
                deviceBlit(ctx, m, letter.canvas, trim.x, trim.y, trim.w, trim.h, Math.round(m.e + lx * m.a) + trim.x, Math.round(m.f + ly * m.d) + trim.y, trim.w, trim.h);
            } else {
                ctx.drawImage(letter.canvas, trim.x, trim.y, trim.w, trim.h, lx + trim.x / sc, ly + trim.y / sc, trim.w / sc, trim.h / sc);
            }
            if (letter.ch === 'J') {
                // A skyseed nestled in the hook of the J.
                const jx = x0 + letter.x + letter.w * .3;
                const jy = y0 + size * .5 + bob - hop;
                ctx.save();
                ctx.translate(jx, jy);
                ctx.scale(size / 80, size / 80);
                A.drawSeed(ctx, 0, 0, time * 4, bucket(s * size / 80));
                ctx.restore();
            }
        });
        for (let i = 0; i < 6; i++) {
            const t = (time * .7 + i / 6) % 1;
            const sx = x0 + random(i + Math.floor(time * .7 + i / 6) * 7, 3) * logo.width;
            const sy = y0 + size * (.2 + random(i, 4) * .9);
            ctx.globalAlpha = Math.sin(t * Math.PI);
            twinkle(ctx, sx, sy, size * .08 * Math.sin(t * Math.PI), '#ffffff');
        }
        ctx.globalAlpha = 1;
    }

    // A skyseed eaten by the title hero: its leaf wings flutter off and spin
    // away with a little leaf confetti and a sparkle (never a ring).
    function seedGobble(ctx, x, y, t) {
        const fade = 1 - t;
        ctx.save();
        ctx.globalAlpha = fade;
        for (const side of [-1, 1]) {
            ctx.save();
            ctx.translate(x + side * (6 + t * 26), y - 6 - t * 30 + t * t * 26);
            ctx.rotate(side * (.8 + t * 7));
            ctx.scale(side, .45 + .55 * Math.abs(Math.cos(t * 9)));
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.bezierCurveTo(6, -10, 17, -12, 21, -4);
            ctx.bezierCurveTo(16, 1, 7, 3, 0, 0);
            ink(ctx, side < 0 ? '#fff5b0' : '#ffeb8a', '#7a4a12', 1.6);
            ctx.restore();
        }
        for (let i = 0; i < 4; i++) {
            const a = -Math.PI / 2 + (i - 1.5) * .7;
            ctx.save();
            ctx.translate(x + Math.cos(a) * t * 34, y + Math.sin(a) * t * 30 + t * t * 18);
            ctx.rotate(i + t * 8);
            leafPath(ctx, 3.4);
            ink(ctx, ['#fff5b0', '#b9f23b', '#ffeb8a', '#b9f23b'][i], '#7a5a12', .9);
            ctx.restore();
        }
        twinkle(ctx, x + 2, y - 10 - t * 26, 7 * fade, '#ffffff');
        ctx.restore();
    }

    // Layout box of an element in its app's own (untransformed) frame, so the
    // sum still lines up when the whole app is turned a quarter on phones.
    function layoutBox(el) {
        let x = 0;
        let y = 0;
        for (let n = el; n; n = n.offsetParent) {
            x += n.offsetLeft || 0;
            y += n.offsetTop || 0;
        }
        return { x, y, w: el.offsetWidth || 0, h: el.offsetHeight || 0 };
    }

    // Right edge (css px, canvas frame) of the title menu buttons that reach
    // below `belowY`, read from the page a few times a second. 0 when there is
    // no menu in view.
    const menuProbe = { at: -Infinity, key: '', value: 0 };
    const MENU_IDS = ['play-button', 'settings-button', 'howto-button'];
    function titleMenuRight(canvas, belowY) {
        if (typeof document === 'undefined' || !canvas?.isConnected) return 0;
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const key = `${canvas.clientWidth}x${canvas.clientHeight}:${Math.round(belowY)}`;
        if (key === menuProbe.key && now - menuProbe.at < 300) return menuProbe.value;
        menuProbe.at = now;
        menuProbe.key = key;
        const base = layoutBox(canvas);
        let right = 0;
        for (const id of MENU_IDS) {
            const el = document.getElementById(id);
            if (!el || !el.offsetParent) continue;
            const box = layoutBox(el);
            if (box.w && box.y + box.h - base.y > belowY) right = Math.max(right, box.x + box.w - base.x);
        }
        menuProbe.value = right;
        return right;
    }

    // opts.heroLeft (css px): where the free space right of the menu starts.
    // Without it the scene finds the title menu on the page itself.
    function drawTitleScene(ctx, width, height, time, opts = {}) {
        // The title owns the caches while it shows: a pending warm-up for a
        // course would only evict its layers.
        if (warmJob) stopWarm();
        const world = titleWorld();
        const T = THEMES.fernfall;
        const reduced = A.isReducedMotion();
        // Landscape: fit the 450-unit-tall scene by height (never narrower than
        // ~560 world units). Portrait: zoom in to ~360 units wide so the scene
        // fills the lower ~58% of the screen and the hero stays big.
        const k = Math.max(Math.min(height / VIEW, width / 560), Math.min(width / 360, height * .58 / VIEW));
        const viewW = width / k;
        const sceneTop = Math.max(0, height - VIEW * k);
        const motion = titleMotion(time);
        // The hero runs clear of the menu: right of its buttons (his scarf
        // trails ~60 units behind him), further right on short landscape
        // screens, and never off the right edge.
        const heroTop = sceneTop + (352 - 125) * k;
        const freeLeft = Number.isFinite(opts?.heroLeft) ? opts.heroLeft : titleMenuRight(ctx.canvas, heroTop) + 18;
        let heroScreen = Math.max(viewW * .4, freeLeft > 18 ? freeLeft / k + 62 : 0);
        if (freeLeft > 18 && height < 500 && width > height) heroScreen = Math.max(heroScreen, viewW * .62);
        heroScreen = Math.min(heroScreen, viewW - 70);
        const camera = motion.distance;
        const heroX = camera + heroScreen;
        ctx.save();
        ctx.translate(0, sceneTop);
        ctx.scale(k, k);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const s = scaleOf(ctx);
        const sb = bucket(s);
        // The title ground has no gaps: nothing of the backdrop below its
        // lowest point in view is ever seen, so those rows are not copied.
        let floor = 0;
        for (let x = camera - 8; x < camera + viewW + 28; x += 20) floor = Math.max(floor, groundAt(world, x) ?? VIEW);
        background(ctx, T, viewW, camera, 0, courseFrame(world), time, s, false, { floor: floor + 1 });
        ctx.save();
        ctx.translate(-camera, 0);
        terrain(ctx, world, T, camera - 8, camera + viewW + 8, s, 1, VIEW + 40);
        // Skyseed trail the hero gobbles up.
        const step = 64;
        for (let i = Math.floor((camera - 40) / step); i * step < camera + viewW + 40; i++) {
            const x = i * step;
            const group = Math.floor(i / 7);
            if (random(group, 3) < .35) continue;
            const arc = random(group, 4) < .5;
            const local = i - group * 7;
            const y = (groundAt(world, x) ?? 352) - 40 - (arc ? Math.sin(local / 6 * Math.PI) * 60 : 0);
            const behind = heroX - x;
            if (behind > 0 && behind < 90) seedGobble(ctx, x, y, behind / 90);
            else if (behind <= 0) A.drawSeed(ctx, x, y, time * 4 + i * .5, sb);
        }
        const ground = groundAt(world, heroX) ?? 352;
        const g2 = groundAt(world, heroX + 6) ?? ground;
        const angle = Math.atan2(g2 - ground, 6);
        const o = {
            state: motion.state, face: 1, time, speed: motion.speed, vx: motion.speed, vy: 0, distance: motion.distance,
            rev: motion.state === 'rev' ? motion.phase : 0, angle: motion.state === 'dash' ? 0 : angle,
        };
        ctx.globalAlpha = .3;
        fillOval(ctx, heroX, ground + 1, 38, 7, '#12061c');
        ctx.globalAlpha = 1;
        R.drawHero(ctx, heroX, ground, { ...o, scale: 1.3 });
        ctx.restore();
        foreground(ctx, T, viewW, camera, time, heroScreen, ground - 40, s);
        ctx.restore();
        if (sceneTop > 0) tallSky(ctx, T, width, sceneTop, k, time);
        // Portrait: the logo sits just above the scene; landscape: at the top.
        const logoSize = Math.min(height * .25, width * .2);
        drawLogo(ctx, width, height, reduced ? 0 : time, sceneTop > height * .25 ? Math.max(height * .06, sceneTop + 130 * k - logoSize * 1.2) : height * .06);
    }

    // Portrait title: open sky above the scene with a sun, clouds and drifting skyseeds.
    function tallSky(ctx, T, width, sceneTop, k, time) {
        // Opaque down past the scene's own sun and top vines, then blend into the scene sky.
        const fade = sceneTop + 205 * k;
        const grad = ctx.createLinearGradient(0, 0, 0, fade);
        grad.addColorStop(0, '#156fd6');
        grad.addColorStop((sceneTop + 125 * k) / fade, T.sky[0][1]);
        grad.addColorStop(1, `${T.sky[0][1]}00`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, fade);
        ctx.save();
        ctx.translate(width * .76, sceneTop * .2);
        ctx.scale(k, k);
        paintSun(ctx, T, 0, 0);
        ctx.restore();
        ctx.save();
        ctx.scale(k, k);
        const w = width / k;
        for (let i = 0; i < 4; i++) {
            const x = ((random(i, 31) * (w + 300) + time * (10 + i * 4)) % (w + 300)) - 150;
            const y = (sceneTop / k) * (.12 + i * .2) + random(i, 32) * 30;
            cloudShape(ctx, x, y, 150 + random(i, 33) * 90, i + 60, '#ffffff', '#d6e9ff');
        }
        const sb = bucket(scaleOf(ctx));
        for (let i = 0; i < 5; i++) {
            const x = random(i, 41) * (w - 60) + 30 + Math.sin(time * .7 + i) * 14;
            const y = (sceneTop / k) * (.6 + random(i, 42) * .35) + Math.sin(time * 1.3 + i * 2) * 8;
            A.drawSeed(ctx, x, y, time * 4 + i, sb);
        }
        ctx.restore();
    }

    A.drawParticles = drawParticles;

    // Live cache sizes, for tests and memory checks.
    A.cacheStats = () => {
        let chunks = 0;
        let pixels = 0;
        for (const entry of chunkStore.values()) {
            for (const c of entry.map.values()) {
                if (!c) continue;
                chunks++;
                pixels += c.canvas.width * c.canvas.height;
            }
        }
        for (const canvas of [...layerStore.values(), ...skyStore.values()]) pixels += canvas.width * canvas.height;
        return { courses: chunkStore.size, chunks, layers: layerStore.size, skies: skyStore.size, sprites: A.spriteCount(), pixels };
    };

    Object.assign(Rumblejack, { burst, advanceParticles, drawRun, drawCard, drawTitleScene, releaseCaches, warmCaches });
})();
