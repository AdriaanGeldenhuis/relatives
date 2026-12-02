'use strict';

// Rumblejack sprites: the hero and every course object, drawn procedurally in a
// chunky outlined cartoon style (dark outline, flat colour, one shade, rim light).
// Expensive static parts are rendered once per device scale into offscreen canvases.
(() => {
    const R = globalThis.Rumblejack;
    const TAU = Math.PI * 2;
    const OUT = 2.6;
    // Rim pass: while > 0, outlined shapes draw fatter in one flat colour and
    // interior details are skipped, giving the hero a cheap backlit silhouette.
    let EXTRA = 0;
    // Reduced motion: follows the OS setting unless the game sets it.
    let reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    function setReducedMotion(on) {
        reducedMotion = Boolean(on);
    }

    // ---------------------------------------------------------------- helpers
    function random(index, offset = 0) {
        const value = Math.sin(index * 78.233 + offset * 41.37) * 43758.5453;
        return value - Math.floor(value);
    }
    const clamp = (value, low, high) => (value < low ? low : value > high ? high : value);
    const lerp = (a, b, t) => a + (b - a) * t;
    const smooth = (t) => t * t * (3 - 2 * t);

    function makeCanvas(width, height) {
        width = Math.max(1, Math.ceil(width));
        height = Math.max(1, Math.ceil(height));
        if (typeof document !== 'undefined') {
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            return canvas;
        }
        return new OffscreenCanvas(width, height);
    }

    function scaleOf(ctx) {
        const m = ctx.getTransform();
        return Math.hypot(m.a, m.b) || 1;
    }

    // Quantise device scale so caches survive tiny resizes.
    function bucket(scale) {
        return clamp(Math.round(scale * 4) / 4, .25, 3);
    }

    const store = new Map();
    // A cached sprite: w x h world units, drawn with its origin at (ox, oy).
    function sprite(key, scale, width, height, ox, oy, draw) {
        const id = `${key}@${scale}`;
        let entry = store.get(id);
        if (entry) return entry;
        const canvas = makeCanvas(width * scale, height * scale);
        const g = canvas.getContext('2d');
        g.scale(scale, scale);
        g.translate(ox, oy);
        g.lineCap = 'round';
        g.lineJoin = 'round';
        draw(g);
        entry = { canvas, ox, oy, w: canvas.width / scale, h: canvas.height / scale };
        store.set(id, entry);
        if (store.size > 420) store.delete(store.keys().next().value);
        return entry;
    }

    // Drops cached sprites (they rebuild on demand). With `keep`, entries whose
    // key starts with one of those prefixes survive.
    function releaseSprites(keep = []) {
        for (const id of [...store.keys()]) {
            if (!keep.some((prefix) => id.startsWith(prefix))) store.delete(id);
        }
    }

    function blit(ctx, entry, x, y, k = 1) {
        ctx.drawImage(entry.canvas, x - entry.ox * k, y - entry.oy * k, entry.w * k, entry.h * k);
    }

    function oval(ctx, x, y, rx, ry, rotation = 0) {
        ctx.beginPath();
        ctx.ellipse(x, y, Math.max(.01, rx), Math.max(.01, ry), rotation, 0, TAU);
    }

    function ink(ctx, fill, outline, width = OUT) {
        ctx.lineWidth = (width + EXTRA) * 2;
        ctx.strokeStyle = outline;
        ctx.stroke();
        ctx.fillStyle = fill;
        ctx.fill();
    }

    function fillOval(ctx, x, y, rx, ry, fill, rotation = 0) {
        if (EXTRA) return;
        oval(ctx, x, y, rx, ry, rotation);
        ctx.fillStyle = fill;
        ctx.fill();
    }

    function inkOval(ctx, x, y, rx, ry, fill, outline, rotation = 0, width = OUT) {
        oval(ctx, x, y, rx, ry, rotation);
        ink(ctx, fill, outline, width);
    }

    function polyPath(ctx, points) {
        ctx.beginPath();
        ctx.moveTo(points[0][0], points[0][1]);
        for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
        ctx.closePath();
    }

    function stroke(ctx, points, color, width) {
        if (EXTRA) return;
        ctx.beginPath();
        ctx.moveTo(points[0][0], points[0][1]);
        for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
    }

    // Four-point twinkle star.
    function twinkle(ctx, x, y, size, color) {
        if (EXTRA) return;
        ctx.beginPath();
        ctx.moveTo(x, y - size);
        ctx.quadraticCurveTo(x, y, x + size, y);
        ctx.quadraticCurveTo(x, y, x, y + size);
        ctx.quadraticCurveTo(x, y, x - size, y);
        ctx.quadraticCurveTo(x, y, x, y - size);
        ctx.fillStyle = color;
        ctx.fill();
    }

    function starPath(ctx, x, y, outer, inner, points = 5, rotation = -Math.PI / 2) {
        ctx.beginPath();
        for (let i = 0; i < points * 2; i++) {
            const r = i % 2 ? inner : outer;
            const a = rotation + i * Math.PI / points;
            if (i) ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
            else ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
        }
        ctx.closePath();
    }

    function glowSprite(scale, color, radius) {
        return sprite(`glow${color}${radius}`, Math.min(scale, 1.5), radius * 2, radius * 2, radius, radius, (g) => {
            const grad = g.createRadialGradient(0, 0, 0, 0, 0, radius);
            grad.addColorStop(0, `${color}cc`);
            grad.addColorStop(.35, `${color}66`);
            grad.addColorStop(1, `${color}00`);
            g.fillStyle = grad;
            g.fillRect(-radius, -radius, radius * 2, radius * 2);
        });
    }

    // ------------------------------------------------------------------- hero
    const HERO = {
        outline: '#1c0d21', fur: '#40254a', furShade: '#2c1734', furLight: '#7d5a92',
        cream: '#ffe9c9', creamShade: '#efc29b', pink: '#ff90ab', pinkShade: '#de5f84',
        white: '#fffaf1', iris: '#f5a623', irisDark: '#b8600f', pupil: '#1a0c14',
        nose: '#1d1022', noseLight: '#a487b6', mouth: '#7a1430', tongue: '#ff6d8d', tooth: '#ffffff',
        scarf: '#b9f23b', scarfShade: '#73b21c', scarfLight: '#efffa0',
        cuff: '#ffac2f', cuffShade: '#d4741a', pad: '#f7a6ba', claw: '#fff1dc', dust: '#f6e2c1',
    };
    const FLASH = Object.fromEntries(Object.keys(HERO).map((key) => [key, key === 'outline' ? '#ff3d6e' : '#fff6fa']));
    FLASH.pupil = '#ff3d6e';
    FLASH.mouth = '#ff3d6e';

    function limb(ctx, a, b, c, width, color, C) {
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        if (c) ctx.quadraticCurveTo(2 * b[0] - (a[0] + c[0]) / 2, 2 * b[1] - (a[1] + c[1]) / 2, c[0], c[1]);
        else ctx.lineTo(b[0], b[1]);
        ctx.lineWidth = width + (OUT + EXTRA) * 2;
        ctx.strokeStyle = C.outline;
        ctx.stroke();
        if (EXTRA) return;
        ctx.lineWidth = width;
        ctx.strokeStyle = color;
        ctx.stroke();
    }

    function kneeFor(hip, foot, bend) {
        const mx = (hip[0] + foot[0]) / 2;
        const my = (hip[1] + foot[1]) / 2;
        const dx = foot[0] - hip[0];
        const dy = foot[1] - hip[1];
        const length = Math.hypot(dx, dy) || 1;
        const slack = Math.max(0, 20 - length) * .55 + bend;
        // Knees bend forward (+x): pick the perpendicular that points forward.
        let nx = -dy / length;
        let ny = dx / length;
        if (nx < 0) { nx = -nx; ny = -ny; }
        return [mx + nx * slack, my + ny * slack];
    }

    // Two-bone leg: the knee always bends forward (+x).
    function ikKnee(hip, foot, thigh, shin) {
        const dx = foot[0] - hip[0];
        const dy = foot[1] - hip[1];
        const d = clamp(Math.hypot(dx, dy) || 1, Math.abs(thigh - shin) + .5, thigh + shin - .01);
        const base = Math.atan2(dy, dx);
        const a = Math.acos(clamp((thigh * thigh + d * d - shin * shin) / (2 * thigh * d), -1, 1));
        const k1 = [hip[0] + Math.cos(base + a) * thigh, hip[1] + Math.sin(base + a) * thigh];
        const k2 = [hip[0] + Math.cos(base - a) * thigh, hip[1] + Math.sin(base - a) * thigh];
        return k1[0] >= k2[0] ? k1 : k2;
    }

    function drawLeg(ctx, leg, color, C, near) {
        const knee = leg.knee || kneeFor(leg.hip, leg.foot, leg.bend || 2);
        limb(ctx, leg.hip, knee, leg.foot, leg.width || 12, color, C);
        if (near && leg.knee && !EXTRA) {
            // Rim light down the back of the thigh so the leg reads against the body.
            ctx.beginPath();
            ctx.moveTo(leg.hip[0] - 3.2, leg.hip[1] - 1);
            ctx.quadraticCurveTo(knee[0] - 4, knee[1] - 3.5, knee[0] - .5, knee[1] - 4.2);
            ctx.strokeStyle = C.furLight;
            ctx.lineWidth = 2.6;
            ctx.stroke();
        }
        // A swinging foot at sprint speed stretches into a short smear.
        const smear = (leg.smear || 0) * (leg.swing || 0);
        ctx.save();
        ctx.translate(leg.foot[0], leg.foot[1]);
        ctx.rotate((leg.rot || 0) * (1 - smear * .4));
        inkOval(ctx, 4.5 - smear * 3, -3.2, 9 + smear * 4, 5.4 - smear * .8, color, C.outline);
        // Pink sole flashes when the foot kicks back (like the key art).
        if ((leg.rot || 0) > .55) {
            fillOval(ctx, 5, -.3, 6.2, 2.7, C.pad);
            fillOval(ctx, 11.2, -2.2, 1.8, 1.5, C.pad);
        }
        stroke(ctx, [[11.5, -4.5], [13.6, -3.6]], C.claw, 1.4);
        stroke(ctx, [[11.8, -1.6], [13.8, -.9]], C.claw, 1.4);
        ctx.restore();
    }

    // Tapered speed lines trailing behind each foot at sprint speed.
    function footLines(ctx, legs, amount) {
        if (EXTRA || amount <= 0) return;
        ctx.fillStyle = '#ffffff';
        for (const leg of legs) {
            const len = (12 + 22 * (leg.swing || 0)) * amount;
            if (len < 4) continue;
            const [fx, fy] = leg.foot;
            for (let i = 0; i < 3; i++) {
                const y = fy - 7 + i * 4.6;
                const x = fx - 6 - i * 2;
                const l = len * (1 - Math.abs(i - 1) * .3);
                ctx.globalAlpha = .75 - Math.abs(i - 1) * .2;
                ctx.beginPath();
                ctx.moveTo(x, y - 1.5);
                ctx.lineTo(x - l, y);
                ctx.lineTo(x, y + 1.5);
                ctx.closePath();
                ctx.fill();
            }
        }
        ctx.globalAlpha = 1;
    }

    function drawArm(ctx, arm, color, C, part = 'all') {
        const { shoulder, hand } = arm;
        const elbow = arm.elbow || [(shoulder[0] + hand[0]) / 2 - 2, (shoulder[1] + hand[1]) / 2 + 3];
        if (part !== 'hand') limb(ctx, shoulder, elbow, hand, 8.4, color, C);
        if (part === 'arm') return;
        // Orange cuff near the wrist, then the paw.
        const dx = hand[0] - elbow[0];
        const dy = hand[1] - elbow[1];
        const length = Math.hypot(dx, dy) || 1;
        const ux = dx / length;
        const uy = dy / length;
        if (EXTRA) {
            inkOval(ctx, hand[0], hand[1], 6, 5.8, color, C.outline);
            return;
        }
        ctx.save();
        ctx.translate(hand[0] - ux * 7.4, hand[1] - uy * 7.4);
        ctx.rotate(Math.atan2(dy, dx));
        ctx.beginPath();
        ctx.roundRect(-3.4, -6, 6.8, 12, 2.6);
        ink(ctx, C.cuff, C.outline, 1.9);
        stroke(ctx, [[1.6, -4.4], [1.6, 4.4]], C.cuffShade, 1.6);
        ctx.restore();
        inkOval(ctx, hand[0], hand[1], 6, 5.8, color, C.outline);
        // Little claws on the leading edge of the paw.
        for (const k of [-.45, .1, .65]) {
            const a = Math.atan2(uy, ux) + k;
            stroke(ctx, [[hand[0] + Math.cos(a) * 4.4, hand[1] + Math.sin(a) * 4.4], [hand[0] + Math.cos(a) * 7, hand[1] + Math.sin(a) * 7]], C.claw, 1.3);
        }
    }

    function ribbon(ctx, x, y, angle, length, width, wave, phase, C, shade) {
        // A fluttering scarf tail from (x, y) pointing along `angle`.
        const steps = 7;
        const dx = Math.cos(angle);
        const dy = Math.sin(angle);
        const left = [];
        const right = [];
        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const sway = Math.sin(phase - t * 3.4) * wave * t;
            const px = x + dx * length * t - dy * sway;
            const py = y + dy * length * t + dx * sway;
            const w = width * (1 - t * .45) / 2;
            left.push([px - dy * w, py + dx * w]);
            right.push([px + dy * w, py - dx * w]);
        }
        const tip = left.at(-1);
        const tipR = right.at(-1);
        const notch = [(tip[0] + tipR[0]) / 2 - dx * 3, (tip[1] + tipR[1]) / 2 - dy * 3];
        polyPath(ctx, [...left, notch, ...right.reverse()]);
        ink(ctx, shade ? C.scarfShade : C.scarf, C.outline, 2.1);
    }

    function drawTail(ctx, P, C) {
        ctx.save();
        ctx.translate(-12, -24);
        ctx.rotate(P.tail ?? .35);
        ctx.beginPath();
        ctx.moveTo(4, -8);
        ctx.bezierCurveTo(-6, -14, -19, -15, -26, -10);
        ctx.bezierCurveTo(-32, -6, -31, 2, -25, 3.5);
        ctx.bezierCurveTo(-16, 5, -6, 8, 4, 7);
        ctx.closePath();
        ink(ctx, C.fur, C.outline);
        if (EXTRA) {
            ctx.restore();
            return;
        }
        ctx.save();
        ctx.clip();
        fillOval(ctx, -12, 6.5, 17, 4.6, C.cream, -.06);
        fillOval(ctx, -29, 1, 5, 4, C.cream);
        ctx.restore();
        stroke(ctx, [[-4, -9.5], [-16, -11]], C.furLight, 2);
        ctx.restore();
    }

    function drawEar(ctx, x, y, rotation, size, C) {
        // Big rounded-leaf devil ear with a pink inside.
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rotation);
        ctx.scale(size, size);
        ctx.beginPath();
        ctx.moveTo(-10, 2);
        ctx.bezierCurveTo(-15.5, -6, -12.5, -20, -.5, -21.5);
        ctx.bezierCurveTo(11, -20, 14.5, -6.5, 10, 2);
        ctx.closePath();
        ink(ctx, C.fur, C.outline, OUT / size);
        if (!EXTRA) {
            ctx.beginPath();
            ctx.moveTo(-6, 0);
            ctx.bezierCurveTo(-9.8, -5.5, -7.5, -15, 0, -16.5);
            ctx.bezierCurveTo(7, -15, 9.4, -5.5, 6, 0);
            ctx.closePath();
            ctx.fillStyle = C.pink;
            ctx.fill();
            fillOval(ctx, 1.8, -5.5, 3.4, 5.6, C.pinkShade);
            stroke(ctx, [[-8.4, -8], [-5, -16]], C.furLight, 1.6 / size);
        }
        ctx.restore();
    }

    function drawEye(ctx, x, y, rx, ry, P, C, inner = 1) {
        const mood = P.eyes || 'open';
        ctx.lineCap = 'round';
        if (mood === 'happy') {
            ctx.beginPath();
            ctx.moveTo(x - rx, y + 1.5);
            ctx.quadraticCurveTo(x, y - ry * 1.2, x + rx, y + 1.5);
            ctx.strokeStyle = C.outline;
            ctx.lineWidth = 2.8;
            ctx.stroke();
            return;
        }
        if (mood === 'closed' || P.blink) {
            ctx.beginPath();
            ctx.moveTo(x - rx, y);
            ctx.quadraticCurveTo(x, y + ry * .55, x + rx, y);
            ctx.strokeStyle = C.outline;
            ctx.lineWidth = 2.6;
            ctx.stroke();
            return;
        }
        if (mood === 'x') {
            stroke(ctx, [[x - rx * .8, y - ry * .6], [x + rx * .8, y + ry * .6]], C.outline, 2.6);
            stroke(ctx, [[x + rx * .8, y - ry * .6], [x - rx * .8, y + ry * .6]], C.outline, 2.6);
            return;
        }
        const wide = mood === 'wide' ? 1.12 : 1;
        inkOval(ctx, x, y, rx * wide, ry * wide, C.white, C.outline, 0, 1.6);
        ctx.save();
        ctx.clip();
        const lx = x + (P.lookX || 0) * rx * .32 + rx * .12;
        const ly = y + (P.lookY || 0) * ry * .28 + ry * .08;
        const iris = mood === 'wide' ? .52 : .72;
        fillOval(ctx, lx, ly, rx * iris, ry * iris, C.iris);
        fillOval(ctx, lx, ly + ry * iris * .35, rx * iris * .9, ry * iris * .55, C.irisDark);
        fillOval(ctx, lx, ly, rx * iris * .52, ry * iris * .56, C.pupil);
        fillOval(ctx, lx + rx * .22, ly - ry * .32, rx * .26, ry * .22, C.white);
        // Upper lid: a slanted fur lid gives open eyes the key art's keen,
        // determined almond shape (the inner corner sits lower).
        const keen = clamp(P.brow || 0, 0, 1);
        const lid = mood === 'narrow' ? .42 : mood === 'half' ? .52 : mood === 'open' ? .07 + .11 * keen : 0;
        if (lid) {
            const tilt = mood === 'open' ? .02 + .1 * keen : 0;
            const at = (side) => y - ry + ry * 2 * (lid + tilt * side * inner);
            ctx.beginPath();
            ctx.moveTo(x - rx * 1.3, y - ry * 1.3);
            ctx.lineTo(x + rx * 1.3, y - ry * 1.3);
            ctx.lineTo(x + rx * 1.3, at(1.2));
            ctx.lineTo(x - rx * 1.3, at(-1.2));
            ctx.closePath();
            ctx.fillStyle = C.fur;
            ctx.fill();
            stroke(ctx, [[x - rx * 1.1, at(-1.1)], [x + rx * 1.1, at(1.1)]], C.outline, mood === 'open' ? 2.4 : 2);
        }
        ctx.restore();
    }

    function drawMouth(ctx, P, C) {
        const kind = P.mouth || 'smile';
        if (kind === 'smile' || kind === 'flat' || kind === 'wavy') {
            ctx.beginPath();
            if (kind === 'smile') {
                ctx.moveTo(13.5, -48.5);
                ctx.quadraticCurveTo(24, -41.5, 34, -48.5);
            } else if (kind === 'flat') {
                ctx.moveTo(16, -46.5);
                ctx.quadraticCurveTo(24, -45.5, 32.5, -47.5);
            } else {
                ctx.moveTo(15, -46);
                for (let i = 1; i <= 5; i++) ctx.lineTo(15 + i * 3.6, -46 + (i % 2 ? -2.6 : 0));
            }
            ctx.strokeStyle = C.outline;
            ctx.lineWidth = 2.4;
            ctx.stroke();
            // Little cheek dimple.
            if (kind === 'smile') stroke(ctx, [[12.4, -50.2], [13.8, -47.4]], C.outline, 1.6);
            return;
        }
        if (kind === 'o' || kind === 'yawn') {
            const big = kind === 'yawn';
            inkOval(ctx, 25, big ? -43.5 : -45.5, big ? 7.4 : 4, big ? 8.6 : 4.8, C.mouth, C.outline, 0, 1.6);
            ctx.save();
            ctx.clip();
            fillOval(ctx, 25, big ? -37.5 : -42.2, big ? 5.6 : 3, big ? 4 : 2.2, C.tongue);
            ctx.restore();
            return;
        }
        if (kind === 'teeth') {
            ctx.beginPath();
            ctx.moveTo(12.5, -50);
            ctx.quadraticCurveTo(24, -45, 35, -50.5);
            ctx.quadraticCurveTo(33, -41.5, 24, -41);
            ctx.quadraticCurveTo(14.5, -42, 12.5, -50);
            ink(ctx, C.tooth, C.outline, 1.6);
            stroke(ctx, [[14, -46.6], [33.4, -47.2]], C.outline, 1.3);
            for (const tx of [18.5, 23.5, 28.5]) stroke(ctx, [[tx, -47.6], [tx, -42.6]], C.outline, 1.1);
            return;
        }
        // 'grin' and 'big': a wide open devil grin with two little fangs.
        const big = kind === 'big';
        const x0 = big ? 10.5 : 12;
        const x1 = big ? 37 : 35;
        const y0 = big ? -51 : -50;
        const low = big ? -32.5 : -37.5;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(24, big ? -45 : -45.5, x1, y0 - .5);
        ctx.quadraticCurveTo(x1 - 2, low - 1, 23.5, low);
        ctx.quadraticCurveTo(x0 + 2, low + 1.5, x0, y0);
        ink(ctx, C.mouth, C.outline, 1.8);
        if (EXTRA) return;
        ctx.save();
        ctx.clip();
        fillOval(ctx, 24, low + 2.4, big ? 8.5 : 6.4, big ? 5.6 : 4, C.tongue);
        fillOval(ctx, 22, low + 1.2, big ? 3 : 2.2, big ? 1.6 : 1.1, '#ffb3c4');
        ctx.fillStyle = C.tooth;
        polyPath(ctx, [[x0 + 3.4, y0 - 1], [x0 + 5.4, y0 + 5.6], [x0 + 7.4, y0]]);
        ctx.fill();
        polyPath(ctx, [[x1 - 7.6, y0 - .5], [x1 - 5.6, y0 + 5.4], [x1 - 3.6, y0 - 1.2]]);
        ctx.fill();
        ctx.restore();
    }

    function drawHead(ctx, P, C) {
        ctx.save();
        ctx.translate(4, -46);
        ctx.rotate(P.headRot || 0);
        ctx.translate(-4, 46);
        const earRot = P.earRot || 0;
        // Back ear, set wide on the skull.
        drawEar(ctx, -8, -69.5, P.earBack ?? -.72 - earRot * 1.05, 1.02, C);
        // Broad, slightly flat-topped skull.
        ctx.beginPath();
        ctx.ellipse(5, -61.5, 22.5, 17.6, -.06, 0, TAU);
        ink(ctx, C.fur, C.outline);
        if (!EXTRA) {
            ctx.save();
            ctx.clip();
            fillOval(ctx, -4, -47, 22, 8, C.furShade, -.15);
            ctx.restore();
            ctx.beginPath();
            ctx.ellipse(5, -61.5, 19, 14.4, -.06, -2.55, -1.2);
            ctx.strokeStyle = C.furLight;
            ctx.lineWidth = 2.4;
            ctx.stroke();
        }
        // Cream cheek ruff sweeping back past the skull in fluffy tufts.
        ctx.beginPath();
        ctx.moveTo(12, -55);
        ctx.quadraticCurveTo(2, -60, -7, -59);
        ctx.quadraticCurveTo(-13, -60, -19.5, -61.5);
        ctx.quadraticCurveTo(-15, -57, -14, -55.5);
        ctx.quadraticCurveTo(-18, -54, -21, -51);
        ctx.quadraticCurveTo(-15, -49.5, -13, -48.5);
        ctx.quadraticCurveTo(-14.5, -46, -16, -43.5);
        ctx.quadraticCurveTo(-6, -45, 3, -45.5);
        ctx.quadraticCurveTo(10, -46, 13, -49);
        ctx.closePath();
        ink(ctx, C.cream, C.outline);
        if (!EXTRA) {
            fillOval(ctx, -4, -48.4, 9, 2.4, C.creamShade, -.1);
            stroke(ctx, [[-3, -55], [-11, -53.5]], C.creamShade, 1.5);
        }
        // Front ear.
        drawEar(ctx, P.earFrontX ?? 13, P.earFrontY ?? -76, P.earFront ?? .28 - earRot * .92, 1.1, C);
        // Broad muzzle, big nose, whiskers.
        inkOval(ctx, 23, -52, 14.6, 10.6, C.cream, C.outline, -.1);
        if (!EXTRA) {
            fillOval(ctx, 21, -45.5, 11, 3.6, C.creamShade, -.1);
            fillOval(ctx, 19, -57.5, 6, 2.2, '#fff6e6', -.2);
        }
        drawMouth(ctx, P, C);
        inkOval(ctx, 36, -57.4, 7.2, 5.4, C.nose, C.outline, .22, 1.5);
        if (!EXTRA) {
            fillOval(ctx, 34.4, -59.4, 2.8, 1.5, C.noseLight, .2);
            fillOval(ctx, 39, -55.4, 1.4, 1, '#3a2442', .2);
            for (const [wx, wy] of [[27.5, -54], [30.5, -52.6], [28.6, -51]]) fillOval(ctx, wx, wy, .95, .95, C.outline);
            stroke(ctx, [[31.5, -53.2], [44, -55.6]], C.outline, 1.1);
            stroke(ctx, [[31.5, -51.4], [44, -49.8]], C.outline, 1.1);
            // Eyes and brows.
            drawEye(ctx, 5.5, -65.8, 5.3, 7.4, P, C, 1);
            drawEye(ctx, 17.4, -66.4, 6.6, 8.4, P, C, -1);
            const brow = P.brow || 0;
            const lift = P.browLift || 0;
            stroke(ctx, [[.5, -75 - lift + brow * 1.5], [9.2, -76.2 - lift - brow * 2]], C.outline, 3);
            stroke(ctx, [[12.4, -77.4 - lift - brow * 2.2], [23.4, -75.8 - lift + brow * 2.6]], C.outline, 3.2);
        }
        ctx.restore();
    }

    function drawScarfBand(ctx, C) {
        ctx.beginPath();
        ctx.moveTo(-12, -48.5);
        ctx.quadraticCurveTo(2, -40, 16.5, -46.5);
        ctx.lineWidth = 8.4 + (OUT + EXTRA) * 2;
        ctx.strokeStyle = C.outline;
        ctx.stroke();
        if (EXTRA) return;
        ctx.lineWidth = 8.4;
        ctx.strokeStyle = C.scarf;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-9, -46);
        ctx.quadraticCurveTo(2, -40.5, 14, -45);
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = C.scarfShade;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-8, -51);
        ctx.quadraticCurveTo(2, -45.5, 12, -49.5);
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = C.scarfLight;
        ctx.stroke();
        inkOval(ctx, -12, -47.5, 5, 4.6, C.scarf, C.outline, 0, 2.1);
        fillOval(ctx, -13, -46.2, 2.4, 2, C.scarfShade);
    }

    function drawTorso(ctx, C) {
        oval(ctx, 0, -33, 17.6, 18.6);
        ink(ctx, C.fur, C.outline);
        if (EXTRA) return;
        ctx.save();
        ctx.clip();
        fillOval(ctx, -7, -22, 16, 11, C.furShade, -.3);
        // Cream chest blaze.
        ctx.beginPath();
        ctx.moveTo(-3, -49);
        ctx.quadraticCurveTo(16, -52, 19, -36);
        ctx.quadraticCurveTo(18, -22, 10, -16);
        ctx.lineTo(7.5, -20);
        ctx.lineTo(4, -15.5);
        ctx.lineTo(2, -20.5);
        ctx.quadraticCurveTo(-3, -32, -3, -49);
        ctx.fillStyle = C.cream;
        ctx.fill();
        fillOval(ctx, 8, -19, 10, 4.5, C.creamShade, -.3);
        fillOval(ctx, 0, -36, 3, 8, C.creamShade, .1);
        ctx.restore();
        ctx.beginPath();
        ctx.ellipse(0, -33, 15, 16, 0, -2.6, -1.4);
        ctx.strokeStyle = C.furLight;
        ctx.lineWidth = 2.2;
        ctx.stroke();
    }

    function drawFigure(ctx, P, C, time, scale = 2) {
        ctx.save();
        ctx.scale(P.sx || 1, P.sy || 1);
        ctx.translate(P.dx || 0, P.bob || 0);
        // Upper body leans around the hips.
        const upper = () => {
            ctx.translate(0, -18);
            ctx.rotate(P.lean || 0);
            ctx.translate(0, 18);
        };
        ctx.save();
        upper();
        drawTail(ctx, P, C);
        if (P.arms) drawArm(ctx, P.arms[0], C.furShade, C);
        ctx.restore();
        if (P.legs) drawLeg(ctx, P.legs[0], C.furShade, C, false);
        ctx.save();
        upper();
        const scarf = P.scarf || { angle: Math.PI + .25, length: 24, wave: 4 };
        ribbon(ctx, -13, -47, scarf.angle + .24, scarf.length * .84, 9, scarf.wave, time * 13 + 1.7, C, true);
        drawTorso(ctx, C);
        ctx.restore();
        if (P.smear && P.legs) footLines(ctx, P.legs, P.smear);
        if (P.legs) drawLeg(ctx, P.legs[1], C.fur, C, true);
        ctx.save();
        upper();
        ribbon(ctx, -13, -48, scarf.angle, scarf.length, 10, scarf.wave, time * 13, C, false);
        if (P.arms && P.raised) drawArm(ctx, P.arms[1], C.fur, C, 'arm');
        drawScarfBand(ctx, C);
        drawHead(ctx, P, C);
        if (P.arms) drawArm(ctx, P.arms[1], C.fur, C, P.raised ? 'hand' : 'all');
        if (P.arms && P.raised) drawArm(ctx, P.arms[0], C.furShade, C, 'hand');
        ctx.restore();
        ctx.restore();
    }

    // Pre-rendered curled-up ball.
    function ballSprite(scale, tint) {
        return sprite(`ball${tint || ''}`, scale, 64, 64, 32, 32, (g) => {
            const C = HERO;
            const r = 21;
            g.beginPath();
            const bumps = 13;
            for (let i = 0; i < bumps; i++) {
                const a0 = i / bumps * TAU;
                const a1 = (i + 1) / bumps * TAU;
                const am = (a0 + a1) / 2;
                if (!i) g.moveTo(Math.cos(a0) * r, Math.sin(a0) * r);
                g.quadraticCurveTo(Math.cos(am) * (r + 5.5), Math.sin(am) * (r + 5.5), Math.cos(a1) * r, Math.sin(a1) * r);
            }
            g.closePath();
            if (tint) {
                g.fillStyle = tint;
                g.fill();
                return;
            }
            ink(g, C.fur, C.outline);
            g.save();
            g.clip();
            fillOval(g, 6, 8, 20, 17, C.furShade);
            g.restore();
            // Curled cream blaze spiral.
            g.beginPath();
            for (let i = 0; i <= 26; i++) {
                const t = i / 26;
                const a = t * TAU * 1.25;
                const rr = 2 + t * 13;
                if (i) g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
                else g.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
            }
            g.lineWidth = 7.4;
            g.strokeStyle = C.outline;
            g.stroke();
            g.lineWidth = 4.6;
            g.strokeStyle = C.cream;
            g.stroke();
            // Ear tip and scarf peeking around the curl.
            inkOval(g, -14, -12, 6.6, 7, C.fur, C.outline, -.7);
            fillOval(g, -13.5, -12.5, 3.6, 4.2, C.pink, -.7);
            g.beginPath();
            g.arc(0, 0, 17.2, .55, 1.55);
            g.lineWidth = 6.4 + OUT * 2;
            g.strokeStyle = C.outline;
            g.stroke();
            g.lineWidth = 6.4;
            g.strokeStyle = C.scarf;
            g.stroke();
            inkOval(g, 15.5, 8, 5.2, 5.6, C.fur, C.outline);
            fillOval(g, 15.5, 8.6, 2.4, 2.8, C.pad);
            for (let i = 0; i < 5; i++) {
                const a = 3.6 + i * .5;
                stroke(g, [[Math.cos(a) * 15, Math.sin(a) * 15], [Math.cos(a + .2) * 19, Math.sin(a + .2) * 19]], C.furLight, 1.6);
            }
        });
    }

    function drawBall(ctx, scale, spin, C, flash) {
        ctx.save();
        ctx.rotate(spin);
        if (flash) {
            const s = ballSprite(scale, '#fff4f8');
            blit(ctx, s, 0, 0);
        } else blit(ctx, ballSprite(scale), 0, 0);
        ctx.restore();
        // Fixed lighting over the spinning texture.
        ctx.beginPath();
        ctx.arc(0, 0, 18.5, 3.5, 4.6);
        ctx.strokeStyle = 'rgba(214,180,240,.55)';
        ctx.lineWidth = 3.2;
        ctx.stroke();
    }

    function motionArcs(ctx, radius, spin, alpha) {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.lineCap = 'round';
        for (let i = 0; i < 3; i++) {
            const a = spin + i * TAU / 3;
            ctx.beginPath();
            ctx.arc(0, 0, radius, a - 1, a);
            ctx.strokeStyle = i === 1 ? '#c5ff6a' : '#ffffff';
            ctx.lineWidth = 3 - i * .5;
            ctx.stroke();
        }
        ctx.restore();
    }

    // Run-cycle length in world units per radian: grows with speed so the
    // stride stays readable (about 4 steps a second) even at 1300 px/s.
    const stepLength = (speed) => 13 + Math.abs(speed) * .028;

    // Catmull-Rom through keyframes `pts` at knots `at` (0..1), for v in [0, 1].
    function pathAt(pts, at, v) {
        let i = 0;
        while (i < at.length - 2 && v > at[i + 1]) i++;
        const t = clamp((v - at[i]) / (at[i + 1] - at[i]), 0, 1);
        const p0 = pts[Math.max(0, i - 1)];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[Math.min(pts.length - 1, i + 2)];
        const t2 = t * t;
        const t3 = t2 * t;
        const out = [];
        for (let k = 0; k < p1.length; k++) {
            out.push(.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t3));
        }
        return out;
    }

    // Swing path of a running foot after toe-off, as [x, y, rot] relative to the
    // hip column: push off, heel kick up behind, knee drive, reach, strike.
    const SWING_AT = [0, .14, .4, .66, .87, 1];
    const THIGH = 14.5;
    const SHIN = 14.5;

    // Run cycle from a jog to a full-tilt sprint (s = 1 from ~750 px/s): a low
    // forward lean, a long extended stride with a high heel kick and knee
    // drive, pumping arms, ears pinned back and the scarf streaming behind.
    function poseRun(phase, speed, time) {
        const k = clamp(speed / 520, 0, 1);
        const s = smooth(clamp((speed - 430) / 320, 0, 1));
        const turbo = clamp((speed - 950) / 400, 0, 1);
        const reach = 9 + 11 * k + 5 * s;
        const back = 8 + 10 * k + 6 * s;
        const kick = 12 + 8 * k + 12 * s;
        const stance = lerp(.5, .26, s);
        const swing = [
            [-back, 0, .25], [-back - 5, -6 * k, .8], [-back + 4, -kick, 1.35],
            [reach * .35, -kick * .78, .55], [reach + 2, -7 * k, -.12], [reach, 0, -.18],
        ];
        const leg = (u, hipX) => {
            u = ((u % 1) + 1) % 1;
            let x;
            let y;
            let rot;
            let air = 0;
            if (u < stance) {
                const t = u / stance;
                x = lerp(reach, -back, t);
                y = 0;
                rot = lerp(-.18, .25, t);
            } else {
                const v = (u - stance) / (1 - stance);
                [x, y, rot] = pathAt(swing, SWING_AT, v);
                air = Math.sin(v * Math.PI);
            }
            const hip = [hipX, -19];
            const foot = [hipX + x, Math.min(0, y)];
            return { hip, foot, rot, knee: ikKnee(hip, foot, THIGH, SHIN), swing: air, smear: turbo, width: 11.5 };
        };
        const u = phase / TAU;
        const front = leg(u, 4.5);
        const rear = leg(u + .5, -3.5);
        // Hips dip on each footfall and rise through the flight between them.
        const half = ((u % .5) + .5) % .5;
        const bob = half < stance ? Math.sin(half / stance * Math.PI) * (1 + .8 * s) : -Math.sin((half - stance) / (.5 - stance) * Math.PI) * (2 + 4 * s);
        // Arms pump opposite the legs; the near fist drives up toward the chin.
        const w = Math.cos(u * TAU);
        const pump = (f, from, to) => lerp2(from, to, (1 + f) / 2);
        const amp = .35 + .65 * k;
        const nearF = -w * amp;
        const farF = w * amp;
        const lean = .08 + .2 * k + .26 * s + Math.sin(u * TAU * 2) * .02;
        return {
            bob,
            sx: 1 + .04 * s + .03 * turbo,
            sy: 1 - .03 * s - .02 * turbo,
            lean,
            smear: turbo,
            legs: [rear, front],
            arms: [
                { shoulder: [-6, -41], elbow: pump(farF, [-17, -33], [5, -30]), hand: pump(farF, [-29, -38], [14, -37]) },
                { shoulder: [8, -41], elbow: pump(nearF, [-4, -30], [19, -29]), hand: pump(nearF, [-18, -30], [28, -36]), fist: true },
            ],
            // Tail flies back and up like a flag (never level with the legs).
            tail: .3 - .15 * k - .3 * s + Math.sin(u * TAU * 2) * .1,
            headRot: -.06 * k - .26 * s + Math.sin(u * TAU * 2) * .025,
            earRot: .1 + .4 * k,
            // Pinned back along the skull at a sprint.
            earBack: lerp(-.72 - (.1 + .4 * k) * 1.05, -1.32, s),
            earFront: lerp(.28 - (.1 + .4 * k) * .92, -1.2, s),
            earFrontX: lerp(13, 8, s),
            earFrontY: lerp(-76, -74, s),
            eyes: 'open', lookX: 1 + .3 * s, brow: .3 + .25 * k + .3 * s,
            mouth: turbo > .4 ? 'big' : k > .55 ? 'grin' : 'smile',
            scarf: { angle: Math.PI - lean * s + .25 * (1 - s) + .12 + Math.sin(time * 9) * .05 * s, length: 22 + 8 * k + 12 * s + 8 * turbo, wave: 3 + 2 * k + 3 * s + 2 * turbo },
            blink: s < .3 && blinkAt(time),
            stride: reach,
        };
    }

    // Dust puffs kicked up at the last few footfalls (strikes at phase = n * PI).
    function strikeDust(ctx, C, phase, speed, stride) {
        if (EXTRA || speed < 420) return;
        const rate = speed / stepLength(speed);
        const since = ((phase % Math.PI) + Math.PI) % Math.PI;
        ctx.save();
        for (let j = 0; j < 3; j++) {
            const age = (since + j * Math.PI) / rate;
            if (age > .26) break;
            const t = age / .26;
            ctx.globalAlpha = (1 - t) * .85;
            const x = stride - 4 - age * Math.min(speed, 900) * .35;
            inkOval(ctx, x, -3 - t * 9, 3.5 + t * 7, 3 + t * 5.5, C.dust, '#c9a37f', 0, .9);
        }
        ctx.restore();
    }

    function blinkAt(time) {
        const t = (time + .37) % 3.1;
        return t < .12;
    }

    function poseIdle(time, idleTime) {
        const breath = Math.sin(time * 2.4);
        const pose = {
            bob: 0, sy: 1 + breath * .018, sx: 1 - breath * .012, lean: .02,
            legs: [
                { hip: [-5, -19], foot: [-8, 0], rot: 0, bend: 1.5 },
                { hip: [5, -19], foot: [9, 0], rot: 0, bend: 1.5 },
            ],
            arms: [
                { shoulder: [-6, -41], elbow: [-11, -33], hand: [-11, -25] },
                { shoulder: [9, -41], elbow: [17, -34], hand: [20, -27 + breath * .6] },
            ],
            tail: .45 + Math.sin(time * 1.7) * .1,
            headRot: Math.sin(time * .9) * .03,
            earRot: 0, eyes: 'open', brow: 0, mouth: 'smile',
            blink: blinkAt(time),
            scarf: { angle: Math.PI * .62 + Math.sin(time * 1.6) * .1, length: 18, wave: 2 },
        };
        // Look around every few seconds.
        const look = Math.floor(time / 2.3) % 4;
        pose.lookX = [1, -1.2, .4, 1][look];
        pose.lookY = [0, 0, -1, .2][look];
        if (look === 1) pose.headRot = -.06;
        if (idleTime > 4) {
            const cycle = (idleTime - 4) % 7;
            if (cycle > 5.2) {
                // Big yawn and stretch.
                const y = Math.sin((cycle - 5.2) / 1.8 * Math.PI);
                pose.eyes = 'closed';
                pose.mouth = 'yawn';
                pose.headRot = -.18 * y;
                pose.lean = -.08 * y;
                pose.arms[0] = { shoulder: [-6, -41], elbow: lerp2([-11, -33], [-18, -55], y), hand: lerp2([-11, -25], [-23, -72], y) };
                pose.arms[1] = { shoulder: [9, -41], elbow: lerp2([17, -34], [26, -55], y), hand: lerp2([20, -27], [31, -74], y) };
                pose.sy *= 1 + .05 * y;
                pose.raised = y > .2;
            } else {
                // Impatient foot tap, hands on hips.
                const tap = Math.max(0, Math.sin(idleTime * 11));
                pose.legs[1].rot = -.5 * tap;
                pose.arms[0] = { shoulder: [-6, -41], elbow: [-19, -37], hand: [-12, -28] };
                pose.arms[1] = { shoulder: [8, -41], elbow: [20, -36], hand: [13, -28] };
                pose.eyes = 'half';
                pose.lookX = -1.1;
                pose.lookY = .3;
                pose.mouth = 'flat';
                pose.brow = -.3;
                pose.headRot = .07;
                pose.tail = .45 + tap * .2;
            }
        }
        return pose;
    }

    function lerp2(a, b, t) {
        return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
    }

    function poseSkid(time) {
        const shake = Math.sin(time * 60) * .6;
        return {
            bob: 2 + shake * .5, lean: -.34,
            legs: [
                { hip: [-5, -18], foot: [-7, 0], rot: .05, bend: 6 },
                { hip: [5, -18], foot: [22, 0], rot: -.45, bend: 0 },
            ],
            arms: [
                { shoulder: [-6, -41], elbow: [-17, -45], hand: [-27, -50] },
                { shoulder: [8, -41], elbow: [-8, -50], hand: [-21, -60] },
            ],
            raised: true,
            tail: .95,
            headRot: .12,
            earRot: -.45, eyes: 'wide', lookX: 1, brow: -.6, browLift: 2, mouth: 'teeth',
            scarf: { angle: -.35, length: 26, wave: 4 },
            dust: true,
        };
    }

    function poseAir(vy, time) {
        if (vy < -80) {
            // Springing upward: arms up in a V, legs together.
            return {
                bob: -2, lean: 0, sy: 1.05, sx: .96,
                legs: [
                    { hip: [-4, -19], foot: [-3, 3], rot: .55, bend: 1 },
                    { hip: [5, -19], foot: [5, 5], rot: .7, bend: 1 },
                ],
                arms: [
                    { shoulder: [-6, -41], elbow: [-22, -56], hand: [-33, -76] },
                    { shoulder: [8, -41], elbow: [28, -56], hand: [38, -78], fist: true },
                ],
                tail: -.45, headRot: -.06, earRot: .5, raised: true, launch: true,
                eyes: 'open', lookX: .8, lookY: -1, brow: .2, mouth: 'big',
                scarf: { angle: Math.PI / 2 + .55, length: 26, wave: 4 },
            };
        }
        const flail = Math.sin(time * 19);
        if (vy < 520) {
            // Gliding down: arms out, legs tucked, still grinning.
            const flap = Math.sin(time * 9);
            return {
                bob: -2, lean: .06,
                legs: [
                    { hip: [-4, -19], foot: [-11, -3], rot: .5, bend: 5 },
                    { hip: [5, -19], foot: [11, -5], rot: .2, bend: 5 },
                ],
                arms: [
                    { shoulder: [-6, -41], elbow: [-17, -46], hand: [-27, -50 + flap * 3] },
                    { shoulder: [8, -41], elbow: [25, -45], hand: [33, -53 - flap * 3] },
                ],
                raised: true,
                tail: .5 + flap * .1, headRot: 0, earRot: -.3,
                eyes: 'open', lookX: .8, lookY: .8, brow: .1, mouth: 'grin',
                scarf: { angle: -Math.PI / 2 - .7, length: 26, wave: 5 },
            };
        }
        return {
            bob: 0, lean: -.05,
            legs: [
                { hip: [-4, -19], foot: [-8, 2 + flail * 2], rot: .3, bend: 3 },
                { hip: [5, -19], foot: [10, 1 - flail * 2], rot: .2, bend: 3 },
            ],
            arms: [
                { shoulder: [-6, -41], elbow: [-19, -50], hand: [-25 + flail * 3, -64 - flail * 3] },
                { shoulder: [8, -41], elbow: [27, -50], hand: [34 - flail * 3, -66 + flail * 3] },
            ],
            tail: .9 + flail * .15, headRot: .04, earRot: -.55, raised: true,
            eyes: 'wide', lookY: 1, brow: -.5, browLift: 2, mouth: 'o',
            scarf: { angle: -Math.PI / 2 - .5, length: 26, wave: 6 },
        };
    }

    function poseVictory(time) {
        const hop = Math.abs(Math.sin(time * 6.5));
        const pump = Math.sin(time * 13);
        return {
            bob: -hop * 10, lean: -.05, sy: 1 + hop * .04, sx: 1 - hop * .03,
            legs: [
                { hip: [-5, -19], foot: [-7, hop * 2], rot: hop * .4, bend: 2 },
                { hip: [5, -19], foot: [9, hop * 2], rot: hop * .3, bend: 2 },
            ],
            arms: [
                { shoulder: [-6, -41], elbow: [-18, -50], hand: [-24, -66 - Math.max(0, -pump) * 6], fist: true },
                { shoulder: [8, -41], elbow: [26, -52], hand: [33, -68 - Math.max(0, pump) * 6], fist: true },
            ],
            tail: .75 + Math.sin(time * 16) * .25, headRot: -.06, earRot: -.2, raised: true,
            eyes: Math.floor(time / 1.4) % 2 ? 'happy' : 'open', lookX: .3, lookY: -.3, brow: -.2, browLift: 2,
            mouth: 'big',
            scarf: { angle: Math.PI + .5 + Math.sin(time * 4) * .2, length: 28, wave: 6 },
        };
    }

    function poseHurt(time) {
        return {
            bob: -6, lean: 0,
            legs: [
                { hip: [-5, -19], foot: [-15, -5], rot: .8, bend: 1 },
                { hip: [5, -19], foot: [15, -8], rot: -.4, bend: 1 },
            ],
            arms: [
                { shoulder: [-6, -41], elbow: [-17, -48], hand: [-24, -57] },
                { shoulder: [8, -41], elbow: [19, -47], hand: [27, -55] },
            ],
            tail: -.3, headRot: .1, earRot: -.7,
            eyes: 'x', brow: -.5, browLift: 3, mouth: 'wavy',
            scarf: { angle: -Math.PI / 2 + Math.sin(time * 20) * .4, length: 24, wave: 6 },
        };
    }

    function shadowDust(ctx, C, time, front) {
        ctx.save();
        for (let i = 0; i < 4; i++) {
            const t = (time * 4 + i / 4) % 1;
            ctx.globalAlpha = (1 - t) * .85;
            inkOval(ctx, front + 6 - t * 26, -5 - t * 12, 4 + t * 7, 3.5 + t * 6, C.dust, '#c9a37f', 0, 1);
        }
        ctx.restore();
    }

    // Colour ramp for the Rev-Whirl charge: cool cyan, lime, gold, hot orange.
    const HEAT = [[95, 240, 255], [201, 255, 92], [255, 225, 77], [255, 138, 61], [255, 79, 106]];
    function heat(t) {
        const u = clamp(t, 0, 1) * (HEAT.length - 1);
        const i = Math.min(HEAT.length - 2, Math.floor(u));
        const f = u - i;
        const c = HEAT[i].map((v, k) => Math.round(v + (HEAT[i + 1][k] - v) * f));
        return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
    }

    // Charge gauge over the revving ball: pips in an arc light up one by one,
    // cool to hot, and pulse once it is full.
    const REV_PIPS = 7;
    function revGauge(ctx, rev, time, full) {
        const lit = rev * REV_PIPS;
        const pulse = full && !reducedMotion ? 1 + .12 * Math.max(0, Math.sin(time * 14)) : 1;
        for (let i = 0; i < REV_PIPS; i++) {
            const a = Math.PI * (1.1 + .8 * i / (REV_PIPS - 1));
            const r = 44;
            const x = Math.cos(a) * r;
            const y = -22 + Math.sin(a) * r * .9;
            const on = clamp(lit - i, 0, 1);
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(a + Math.PI / 2);
            const k = on >= 1 ? pulse : 1;
            ctx.scale(k, k);
            ctx.beginPath();
            ctx.roundRect(-3.4, -5.5, 6.8, 11, 3.2);
            ink(ctx, '#3a2448', '#1c0d21', 1.5);
            if (on > 0) {
                ctx.beginPath();
                ctx.roundRect(-3.4, 5.5 - 11 * on, 6.8, 11 * on, 3.2);
                ctx.fillStyle = heat(full ? 1 : (i + 1) / REV_PIPS);
                ctx.fill();
                if (on >= 1) fillOval(ctx, -1, -2.4, 1.3, 1.8, '#ffffff');
            }
            ctx.restore();
        }
    }

    // full: seconds since the charge reached 1.0 (negative while it is not).
    function drawRev(ctx, scale, rev, time, C, full = -1) {
        const spin = time * (26 + rev * 40);
        const count = 4 + Math.round(rev * 8);
        const jitter = reducedMotion ? 0 : Math.sin(time * 90) * rev * 1.6;
        const orbit = 25 + rev * 15;
        const hot = heat(rev);
        const puffs = [];
        for (let i = 0; i < count; i++) {
            const a = time * 9 + i * TAU / count;
            puffs.push({ a, x: Math.cos(a) * orbit, y: -6 + Math.sin(a) * (6 + rev * 4), r: (6 + rev * 7) * (.75 + .25 * Math.sin(time * 7 + i)) });
        }
        ctx.save();
        ctx.globalAlpha = .25 + rev * .45;
        fillOval(ctx, 0, -1, 26 + rev * 20, 5 + rev * 2.4, hot);
        ctx.globalAlpha = .8;
        for (const p of puffs) if (Math.sin(p.a) < 0) fillOval(ctx, p.x, p.y, p.r, p.r * .8, C.dust);
        ctx.restore();
        ctx.save();
        ctx.translate(jitter, -20 + rev * 2);
        // Squashes lower and wider as the charge builds.
        ctx.scale(1.06 + rev * .12, .93 - rev * .1);
        drawBall(ctx, scale, spin, C);
        motionArcs(ctx, 27, spin, .7);
        ctx.restore();
        ctx.save();
        ctx.globalAlpha = .9;
        for (const p of puffs) if (Math.sin(p.a) >= 0) fillOval(ctx, p.x, p.y, p.r, p.r * .8, C.dust);
        const sparks = 2 + Math.round(rev * 8);
        for (let i = 0; i < sparks; i++) {
            const a = -time * 13 + i * TAU / sparks;
            const r = 30 + rev * 12 + Math.sin(time * 20 + i) * 3;
            twinkle(ctx, Math.cos(a) * r, -21 + Math.sin(a) * r * .7, 3 + rev * 3.5, i % 2 ? heat(rev * .75) : hot);
        }
        ctx.restore();
        if (!EXTRA) {
            const isFull = rev >= .999;
            revGauge(ctx, rev, time, isFull);
            if (isFull && full >= 0 && full < .3 && !reducedMotion) {
                // One-off "ping" the moment the charge tops out.
                const t = full / .3;
                ctx.save();
                ctx.globalAlpha = 1 - t;
                starPath(ctx, 0, -60, 10 + t * 16, 4 + t * 6, 8, t);
                ctx.fillStyle = '#fff6b0';
                ctx.fill();
                ctx.restore();
            }
        }
    }

    function drawWhirl(ctx, scale, time, C, speed) {
        const spin = time * 38;
        ctx.save();
        ctx.translate(0, -26);
        // Whirlwind trailing behind.
        ctx.lineCap = 'round';
        const colors = ['#7ff6e0', '#ffffff', '#c9ff5c'];
        for (let k = 0; k < 3; k++) {
            ctx.beginPath();
            for (let i = 0; i <= 14; i++) {
                const x = -8 - i * 8.5;
                const amp = 7 + i * 1.6;
                const y = Math.sin(i * .62 - time * 34 + k * 2.1) * amp;
                if (i) ctx.lineTo(x, y);
                else ctx.moveTo(x, y);
            }
            ctx.globalAlpha = .7 - k * .15;
            ctx.strokeStyle = colors[k];
            ctx.lineWidth = 5 - k;
            ctx.stroke();
        }
        for (let i = 0; i < 4; i++) {
            const x = -6 - i * 24;
            ctx.globalAlpha = .55 - i * .1;
            ctx.beginPath();
            ctx.ellipse(x, 0, 8 + i * 2, 27 - i * 3, 0, time * 30 + i, time * 30 + i + 4.4);
            ctx.strokeStyle = i % 2 ? '#ffffff' : '#7ff6e0';
            ctx.lineWidth = 3;
            ctx.stroke();
        }
        ctx.globalAlpha = .9;
        for (let i = 0; i < 4; i++) {
            const y = -18 + i * 12 + Math.sin(time * 20 + i) * 2;
            stroke(ctx, [[-34 - i * 9, y], [-80 - i * 12 - (speed || 0) * .02, y]], '#ffffff', 1.8);
        }
        ctx.globalAlpha = 1;
        ctx.scale(1.18, .9);
        drawBall(ctx, scale, spin, C);
        motionArcs(ctx, 27, spin, .85);
        ctx.restore();
    }

    function scarfFromBall(ctx, vx, vy, time, C, face) {
        // Local space is mirrored by `face`; trail opposite to motion.
        const lx = vx * face;
        const angle = Math.hypot(lx, vy) > 40 ? Math.atan2(-vy, -lx) : Math.PI + .5;
        const ox = Math.cos(angle) * 16;
        const oy = -26 + Math.sin(angle) * 16;
        ribbon(ctx, ox, oy, angle + .25, 22, 6.4, 4, time * 15 + 1.7, C, true);
        ribbon(ctx, ox, oy, angle - .05, 28, 7.6, 5, time * 15, C, false);
    }

    function dizzy(ctx, time) {
        for (let i = 0; i < 3; i++) {
            const a = time * 7 + i * TAU / 3;
            starPath(ctx, Math.cos(a) * 20, -88 + Math.sin(a) * 6, 4.6, 2, 5);
            ctx.fillStyle = '#ffe14d';
            ctx.fill();
            ctx.lineWidth = 1.4;
            ctx.strokeStyle = '#5a2a1a';
            ctx.stroke();
        }
    }

    function deriveState(p) {
        if (p.state) return p.state;
        if (p.whirl > 0) return 'dash';
        if (p.floor === null) return 'ball';
        return Math.abs(p.vx || 0) > 18 ? 'run' : 'idle';
    }

    function rimPalette(color) {
        return Object.fromEntries(Object.keys(HERO).map((key) => [key, color]));
    }
    const rimPalettes = new Map();

    // Draws the hero with origin at the feet. `o` carries animation inputs.
    // With `rimColor` it draws only a fattened flat silhouette (the backlight pass).
    function heroBody(ctx, o, scale, rimColor) {
        const state = o.state || 'idle';
        const time = o.time || 0;
        const speed = o.speed ?? Math.abs(o.vx || 0);
        // hurtTime counts down from ~0.75 s: flash white only for the first instant.
        const flash = !rimColor && !reducedMotion && state === 'hurt' && (o.hurtTime ?? 0) > .45 && Math.floor(time * 20) % 2 === 0;
        let C = flash ? FLASH : HERO;
        if (rimColor) {
            C = rimPalettes.get(rimColor);
            if (!C) rimPalettes.set(rimColor, C = rimPalette(rimColor));
        }
        const face = o.face < 0 ? -1 : 1;
        const sq = o.squash || 0;
        ctx.save();
        // Ground slope / loop rotation for grounded states.
        if (o.angle) ctx.rotate(o.angle);
        ctx.scale(face, 1);
        // Take-off stretch (sq < 0) and landing squash (sq > 0).
        if (sq) ctx.scale(1 + sq * .32, 1 - sq * .3);
        const ballish = state === 'ball' || (state === 'loop' && o.ball);
        if (rimColor && (ballish || state === 'rev' || state === 'dash')) {
            // Backlight for the spinning ball: a tinted, slightly larger ball.
            const tint = ballSprite(scale, rimColor);
            ctx.translate(0, state === 'rev' ? -20 : -26);
            ctx.scale(ballish ? 1.17 : state === 'dash' ? 1.36 : 1.3, state === 'dash' ? 1.06 : 1.13);
            blit(ctx, tint, 0, 0);
        } else if (ballish) {
            const spin = (o.distance ?? time * 500) / 21 + time * 4;
            scarfFromBall(ctx, o.vx || 0, o.vy || 0, time, C, face);
            ctx.save();
            ctx.translate(0, -26);
            drawBall(ctx, scale, spin, C, flash);
            motionArcs(ctx, 28, spin, .75);
            ctx.restore();
        } else if (state === 'rev') {
            drawRev(ctx, scale, clamp(o.rev || 0, 0, 1), time, C, o.revFull ?? -1);
        } else if (state === 'dash') {
            drawWhirl(ctx, scale, time, C, speed);
        } else {
            let pose;
            let phase = 0;
            if (state === 'run' || state === 'loop') {
                phase = o.phase ?? (o.distance ?? time * speed) / stepLength(speed);
                pose = poseRun(phase, speed, time);
            } else if (state === 'skid') pose = poseSkid(time);
            else if (state === 'fall' || state === 'jump') pose = poseAir(state === 'jump' ? Math.min(-100, o.vy || -100) : Math.max(0, o.vy || 0), time);
            else if (state === 'hurt') pose = poseHurt(time);
            else if (state === 'victory') pose = poseVictory(time);
            else pose = poseIdle(time, o.idleTime || 0);
            if (state === 'hurt') {
                ctx.translate(0, -40);
                ctx.rotate(-(.75 - (o.hurtTime ?? 0)) * (reducedMotion ? 3 : 10));
                ctx.translate(0, 40);
            }
            if (pose.launch) {
                // Lean into the launch direction and stretch along it.
                const lx = (o.vx || 0) * face;
                const vy = Math.min(-100, o.vy || -100);
                const tilt = clamp(Math.atan2(lx, -vy) * .7, -.5, .5);
                ctx.translate(0, -40);
                ctx.rotate(tilt);
                ctx.scale(.95, 1.06);
                ctx.translate(0, 40);
            }
            if (pose.stride && !rimColor) strikeDust(ctx, C, phase, speed, pose.stride);
            drawFigure(ctx, pose, C, time, scale);
            if (pose.dust && !rimColor) shadowDust(ctx, C, time, 26);
        }
        ctx.restore();
        if (state === 'hurt' && !rimColor) {
            ctx.save();
            dizzy(ctx, time);
            ctx.restore();
        }
    }

    // Speed after-images for the spinning ball: tinted ball blits trailing behind.
    const GHOST_TINT = '#5ff0dc';

    function drawGhosts(ctx, o, scale) {
        const vx = o.vx || 0;
        const vy = o.vy || 0;
        const alpha = ctx.globalAlpha;
        const tint = ballSprite(bucket(scale), GHOST_TINT);
        const spin = (o.distance ?? (o.time || 0) * 500) / 21;
        for (let i = 3; i >= 1; i--) {
            ctx.save();
            ctx.globalAlpha = alpha * (.5 - i * .12);
            ctx.translate(-vx * .024 * i, -vy * .024 * i);
            if (o.angle) ctx.rotate(o.angle);
            ctx.translate(0, -26);
            ctx.rotate(spin - i * .4);
            if (o.state === 'dash') ctx.scale(1.18, .9);
            blit(ctx, tint, 0, 0);
            ctx.restore();
        }
        ctx.globalAlpha = alpha;
    }

    // opts: { state, face, time, scale, rev, angle, speed, vx, vy, distance, phase,
    //         squash, shield, idleTime, hurtTime, ball, rim (backlight colour), ghosts }
    function drawHero(ctx, x, y, opts = {}) {
        const o = { ...opts };
        o.state ||= 'idle';
        const k = o.scale || 1;
        ctx.save();
        ctx.translate(x, y);
        if (k !== 1) ctx.scale(k, k);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const scale = scaleOf(ctx);
        if (o.shield > 0) {
            // Post-hit invulnerability: a quick blink, or a slow pulse with reduced motion.
            const t = o.time || 0;
            if (reducedMotion) ctx.globalAlpha *= .55 + .25 * Math.sin(t * 5);
            else if (Math.floor(t * 18) % 2) ctx.globalAlpha *= .35;
        }
        const ballish = o.state === 'ball' || o.state === 'dash' || (o.state === 'loop' && o.ball);
        if (ballish && !reducedMotion && (o.speed ?? Math.abs(o.vx || 0)) > 1000 && o.ghosts !== false) drawGhosts(ctx, o, scale);
        const sb = bucket(scale);
        if (o.rim) {
            EXTRA = o.rimWidth ?? 2.4;
            try {
                heroBody(ctx, o, sb, o.rim);
            } finally {
                EXTRA = 0;
            }
        }
        heroBody(ctx, o, sb);
        ctx.restore();
    }

    // --------------------------------------------------------- course objects
    function seedFrame(scale, frame, frames) {
        return sprite(`seed${frame}`, scale, 58, 58, 29, 31, (g) => {
            const flap = Math.sin(frame / frames * TAU);
            const glow = g.createRadialGradient(0, 0, 2, 0, 0, 27);
            glow.addColorStop(0, 'rgba(255,226,110,.75)');
            glow.addColorStop(.45, 'rgba(255,196,64,.28)');
            glow.addColorStop(1, 'rgba(255,190,60,0)');
            g.fillStyle = glow;
            g.fillRect(-29, -31, 58, 58);
            // Leaf wings.
            for (const side of [-1, 1]) {
                g.save();
                g.translate(side * 2, -6);
                g.rotate(side * (.75 + flap * .45));
                g.scale(1, .75 + flap * .25);
                g.beginPath();
                g.moveTo(0, 0);
                g.bezierCurveTo(side * 6, -10, side * 17, -12, side * 21, -4);
                g.bezierCurveTo(side * 16, 1, side * 7, 3, 0, 0);
                g.lineWidth = 3.4;
                g.strokeStyle = '#7a4a12';
                g.stroke();
                g.fillStyle = side < 0 ? '#fff5b0' : '#ffeb8a';
                g.fill();
                g.beginPath();
                g.moveTo(1 * side, -1);
                g.quadraticCurveTo(side * 10, -6, side * 19, -4);
                g.strokeStyle = '#e6b84a';
                g.lineWidth = 1.2;
                g.stroke();
                g.restore();
            }
            // Seed body.
            oval(g, 0, 1, 8.4, 10.2, .18);
            ink(g, '#ffc531', '#6b3410', 2.2);
            g.save();
            g.clip();
            fillOval(g, 4, 6, 8, 8, '#f08a12');
            g.restore();
            fillOval(g, -3, -3.5, 2.6, 4, '#fff8c8', .3);
            g.beginPath();
            g.moveTo(1, -9);
            g.quadraticCurveTo(3, -14, 7, -15);
            g.strokeStyle = '#6b3410';
            g.lineWidth = 2;
            g.stroke();
        });
    }

    function drawSeed(ctx, x, y, phase, scale) {
        const frames = 10;
        const frame = ((Math.floor(phase * 2.4) % frames) + frames) % frames;
        blit(ctx, seedFrame(scale, frame, frames), x, y + Math.sin(phase) * 3);
        const tw = Math.sin(phase * 1.3 + x);
        if (tw > .86) twinkle(ctx, x + 9, y - 12 + Math.sin(phase) * 3, 2 + (tw - .86) * 40, '#ffffff');
    }

    function drawGem(ctx, x, y, phase, scale) {
        y += Math.sin(phase * 1.8) * 4;
        blit(ctx, glowSprite(scale, '#6cffe6', 34), x, y);
        const w = 13 * Math.max(.2, Math.abs(Math.cos(phase * 1.3)));
        const facing = Math.cos(phase * 1.3) > 0;
        polyPath(ctx, [[x, y - 19], [x + w, y - 6], [x + w * .7, y + 7], [x, y + 18], [x - w * .7, y + 7], [x - w, y - 6]]);
        ink(ctx, '#3fe6d0', '#0b3f52', 2.2);
        polyPath(ctx, [[x, y - 19], [x + w, y - 6], [x + w * .7, y + 7], [x, y + 18]]);
        ctx.fillStyle = facing ? '#19a7b8' : '#8affef';
        ctx.fill();
        polyPath(ctx, [[x - w, y - 6], [x + w, y - 6], [x + w * .5, y - 11], [x - w * .5, y - 11]]);
        ctx.fillStyle = '#c9fff6';
        ctx.fill();
        fillOval(ctx, x - w * .35, y - 2, 1.8, 4.5, '#ffffff', .4);
        const gx = x + 20 * Math.cos(phase * 2.2);
        const gy = y + 16 * Math.sin(phase * 2.2);
        twinkle(ctx, gx, gy, 4.5, '#ffffff');
    }

    function drawSpring(ctx, x, y, time, hit) {
        // A bouncy vine coil with a spotted bloom cap. `hit` counts up from 0 after use.
        let squash = 0;
        if (hit !== undefined && hit < .6) squash = Math.sin(hit * 22) * Math.exp(-hit * 6) * (hit < .05 ? -1 : 1);
        const idle = Math.sin(time * 3 + x) * 1.2;
        const top = y - 26 - idle + squash * 12;
        ctx.save();
        fillOval(ctx, x, y + 1, 26, 5, 'rgba(20,10,30,.28)');
        ctx.beginPath();
        ctx.roundRect(x - 19, y - 9, 38, 11, 5);
        ink(ctx, '#7a4a2a', '#2a1218', 2.2);
        stroke(ctx, [[x - 14, y - 6], [x + 14, y - 6]], '#a8703f', 2);
        // Coil.
        const pts = [];
        const turns = 7;
        for (let i = 0; i <= turns; i++) {
            const t = i / turns;
            pts.push([x + (i % 2 ? 10 : -10), lerp(y - 8, top + 4, t)]);
        }
        stroke(ctx, pts, '#1f3a14', 7);
        stroke(ctx, pts, '#59c23a', 4);
        stroke(ctx, pts, '#b8f56a', 1.4);
        // Cap.
        const wide = 1 + Math.max(0, -squash) * .25;
        ctx.beginPath();
        ctx.moveTo(x - 23 * wide, top + 2);
        ctx.quadraticCurveTo(x - 22 * wide, top - 15, x, top - 16);
        ctx.quadraticCurveTo(x + 22 * wide, top - 15, x + 23 * wide, top + 2);
        ctx.quadraticCurveTo(x, top + 7, x - 23 * wide, top + 2);
        ink(ctx, '#ff4f9a', '#3a0a2a', 2.4);
        fillOval(ctx, x - 9, top - 7, 4.2, 3.2, '#fff2d6');
        fillOval(ctx, x + 6, top - 10, 3.2, 2.6, '#fff2d6');
        fillOval(ctx, x + 14, top - 3, 2.6, 2.2, '#fff2d6');
        ctx.beginPath();
        ctx.moveTo(x - 17, top - 6);
        ctx.quadraticCurveTo(x - 11, top - 13, x - 2, top - 14);
        ctx.strokeStyle = '#ffb3d6';
        ctx.lineWidth = 2;
        ctx.stroke();
        stroke(ctx, [[x - 21 * wide, top + 2], [x + 21 * wide, top + 2]], '#c2ff4f', 3);
        ctx.restore();
        // Arrow hint.
        const pulse = (time * 1.6) % 1;
        ctx.globalAlpha = (1 - pulse) * .8;
        polyPath(ctx, [[x, top - 30 - pulse * 10], [x + 7, top - 22 - pulse * 10], [x - 7, top - 22 - pulse * 10]]);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.globalAlpha = 1;
    }

    function drawGust(ctx, groundAt, course, x, time) {
        const pts = [];
        for (let i = 0; i <= 4; i++) {
            const px = x + i * 17.5;
            pts.push([px, (groundAt(course, px) ?? 360) - 2]);
        }
        stroke(ctx, pts, '#13283a', 12);
        stroke(ctx, pts, '#2fd6c0', 7);
        stroke(ctx, pts, '#c8fff3', 2);
        // Rising wind ribbons.
        ctx.save();
        ctx.lineCap = 'round';
        for (let i = 0; i < 3; i++) {
            const t = (time * 1.5 + i / 3) % 1;
            const px = x + 12 + i * 23;
            const py = pts[Math.min(4, Math.round((px - x) / 17.5))][1];
            ctx.globalAlpha = Math.sin(t * Math.PI) * .75;
            ctx.beginPath();
            ctx.moveTo(px, py - 4);
            ctx.bezierCurveTo(px + 8, py - 14 - t * 20, px - 6, py - 26 - t * 26, px + 10, py - 36 - t * 34);
            ctx.strokeStyle = i === 1 ? '#c9ff5c' : '#8affea';
            ctx.lineWidth = 3;
            ctx.stroke();
        }
        ctx.restore();
        // Chevrons racing forward.
        for (let i = 0; i < 3; i++) {
            const cx = x + 13 + i * 22;
            const cy = (groundAt(course, cx) ?? 360) - 13;
            const lit = Math.floor(time * 9) % 3 === i;
            stroke(ctx, [[cx - 5, cy - 7], [cx + 4, cy], [cx - 5, cy + 7]], '#0d2236', 6.5);
            stroke(ctx, [[cx - 5, cy - 7], [cx + 4, cy], [cx - 5, cy + 7]], lit ? '#ffffff' : '#6dffd8', 3.4);
        }
    }

    function drawCheckpoint(ctx, x, y, active, time, recent) {
        ctx.save();
        fillOval(ctx, x, y + 1, 18, 4, 'rgba(20,10,30,.3)');
        ctx.beginPath();
        ctx.roundRect(x - 12, y - 8, 24, 10, 4);
        ink(ctx, '#8a7a9a', '#22152c', 2.2);
        ctx.beginPath();
        ctx.roundRect(x - 3.5, y - 72, 7, 66, 3);
        ink(ctx, '#b07a4a', '#2a1418', 2.2);
        stroke(ctx, [[x - 1, y - 68], [x - 1, y - 10]], '#e0a874', 1.6);
        const cy = y - 74;
        if (active) blit(ctx, glowSprite(1, '#e0ff70', 34), x, cy);
        const spin = active ? time * 7 + (recent !== undefined ? Math.exp(-recent * 2) * 30 : 0) : Math.sin(time * 1.3 + x) * .3;
        const colors = active ? ['#ffde3d', '#ff5fa2', '#5ff0e0', '#b6f23b'] : ['#d6c6e8', '#a991c4', '#d6c6e8', '#a991c4'];
        ctx.translate(x, cy);
        ctx.rotate(spin);
        for (let i = 0; i < 4; i++) {
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(0, -21);
            ctx.quadraticCurveTo(13, -18, 10, -4);
            ctx.closePath();
            ink(ctx, colors[i], '#22152c', 2);
            ctx.rotate(Math.PI / 2);
        }
        inkOval(ctx, 0, 0, 4.2, 4.2, '#fff2c8', '#22152c', 0, 1.6);
        ctx.restore();
    }

    // The finish windmill at `x`; its bunting runs forward to a striped finish
    // pole at x + poleAt (the line itself), so the hero celebrates past the pole,
    // clear of the mill. poleY is the ground under the pole.
    function drawMill(ctx, x, y, time, finished, scale, poleAt = 146, poleY = y) {
        const phase = finished ? time * 7 : time * .7;
        ctx.save();
        fillOval(ctx, x, y + 2, 90, 11, 'rgba(20,10,30,.3)');
        // Bunting from the mill to the finish pole.
        const px = x + poleAt;
        const top = poleY - 100;
        const sx = x + 40;
        const sy = y - 118;
        const cx = (sx + px) / 2;
        const cy = Math.max(sy, top) + 40;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(cx, cy, px, top + 8);
        ctx.strokeStyle = '#2a1418';
        ctx.lineWidth = 2;
        ctx.stroke();
        const flags = ['#ff5fa2', '#ffde3d', '#5ff0e0', '#b6f23b', '#ff8a3d'];
        const count = Math.max(4, Math.round(Math.abs(px - sx) / 18));
        for (let i = 0; i < count; i++) {
            const t = (i + .5) / count;
            const fx = (1 - t) * (1 - t) * sx + 2 * (1 - t) * t * cx + t * t * px;
            const fy = (1 - t) * (1 - t) * sy + 2 * (1 - t) * t * cy + t * t * (top + 8);
            const wave = Math.sin(time * 6 + i) * 2;
            polyPath(ctx, [[fx - 6, fy], [fx + 6, fy], [fx + wave, fy + 15]]);
            ink(ctx, flags[i % flags.length], '#2a1418', 1.4);
        }
        // Finish pole: candy-striped, with a pennant on top.
        ctx.beginPath();
        ctx.roundRect(px - 3.5, top, 7, poleY - top, 3);
        ink(ctx, '#fff4e0', '#2a1418', 2);
        for (let k = 0; k < 6; k++) stroke(ctx, [[px - 2.6, top + 10 + k * 16], [px + 2.6, top + 4 + k * 16]], '#ff5f8a', 3);
        const flap = Math.sin(time * 7) * 3;
        polyPath(ctx, [[px + 3, top - 2], [px + 30, top + 6 + flap], [px + 3, top + 16]]);
        ink(ctx, finished ? '#b6f23b' : '#ffde3d', '#2a1418', 1.6);
        // Tower.
        ctx.beginPath();
        ctx.moveTo(x - 50, y);
        ctx.lineTo(x - 34, y - 128);
        ctx.lineTo(x + 34, y - 128);
        ctx.lineTo(x + 50, y);
        ctx.closePath();
        ink(ctx, '#fff1d6', '#2a1418', 3);
        polyPath(ctx, [[x + 14, y - 128], [x + 34, y - 128], [x + 50, y], [x + 24, y]]);
        ctx.fillStyle = '#f0c9a8';
        ctx.fill();
        for (let i = 1; i < 5; i++) stroke(ctx, [[x - 50 + i * 3.4, y - i * 26], [x + 50 - i * 3.4, y - i * 26]], '#e2b48e', 2);
        // Stone base.
        ctx.beginPath();
        ctx.roundRect(x - 56, y - 22, 112, 24, 6);
        ink(ctx, '#9c8aa8', '#2a1418', 2.6);
        for (let i = 0; i < 6; i++) stroke(ctx, [[x - 46 + i * 18, y - 20], [x - 46 + i * 18, y - 2]], '#7a688a', 2);
        // Roof.
        ctx.beginPath();
        ctx.moveTo(x - 46, y - 122);
        ctx.quadraticCurveTo(x - 20, y - 176, x, y - 182);
        ctx.quadraticCurveTo(x + 20, y - 176, x + 46, y - 122);
        ctx.closePath();
        ink(ctx, '#ff4f7a', '#2a1418', 3);
        ctx.beginPath();
        ctx.moveTo(x - 34, y - 130);
        ctx.quadraticCurveTo(x - 16, y - 166, x - 2, y - 174);
        ctx.strokeStyle = '#ffa0b8';
        ctx.lineWidth = 3;
        ctx.stroke();
        // Door and window.
        ctx.beginPath();
        ctx.roundRect(x - 13, y - 46, 26, 46, [13, 13, 0, 0]);
        ink(ctx, '#6a3a5a', '#2a1418', 2.4);
        ctx.beginPath();
        ctx.roundRect(x - 8, y - 40, 16, 40, [8, 8, 0, 0]);
        ctx.fillStyle = finished ? '#fff07a' : '#ffd27a';
        ctx.fill();
        inkOval(ctx, x, y - 84, 10, 10, finished ? '#fff07a' : '#ffd27a', '#2a1418', 0, 2.4);
        stroke(ctx, [[x - 10, y - 84], [x + 10, y - 84]], '#2a1418', 2);
        stroke(ctx, [[x, y - 94], [x, y - 74]], '#2a1418', 2);
        // Sails.
        ctx.translate(x, y - 128);
        if (finished) blit(ctx, glowSprite(scale, '#fff07a', 70), 0, 0);
        ctx.rotate(phase);
        const sail = ['#ff5fa2', '#ffde3d', '#5ff0e0', '#b6f23b'];
        for (let i = 0; i < 4; i++) {
            ctx.beginPath();
            ctx.roundRect(-3, -98, 6, 98, 3);
            ink(ctx, '#8a5a3a', '#2a1418', 2);
            ctx.beginPath();
            ctx.moveTo(4, -94);
            ctx.lineTo(26, -90);
            ctx.lineTo(24, -26);
            ctx.lineTo(4, -22);
            ctx.closePath();
            ink(ctx, '#fff8e6', '#2a1418', 2);
            ctx.beginPath();
            ctx.moveTo(4, -94);
            ctx.lineTo(26, -90);
            ctx.lineTo(25.4, -72);
            ctx.lineTo(4, -74);
            ctx.closePath();
            ctx.fillStyle = sail[i];
            ctx.fill();
            for (let j = 0; j < 3; j++) stroke(ctx, [[5, -56 + j * 14], [24.5, -56 + j * 14 + .5]], '#d8c2a8', 1.6);
            ctx.rotate(Math.PI / 2);
        }
        inkOval(ctx, 0, 0, 9, 9, '#ffcf4a', '#2a1418', 0, 2.4);
        fillOval(ctx, -2, -2, 3, 3, '#fff6c8');
        ctx.restore();
    }

    function puffSprite(scale) {
        return sprite('puff', scale, 80, 74, 40, 44, (g) => {
            // Thorns.
            for (let i = 0; i < 11; i++) {
                const a = -Math.PI / 2 + (i - 5) * .52;
                const bx = Math.cos(a) * 18;
                const by = Math.sin(a) * 15;
                g.save();
                g.translate(bx, by);
                g.rotate(a + Math.PI / 2);
                polyPath(g, [[-5.5, 2], [0, -13], [5.5, 2]]);
                ink(g, '#5a1f5a', '#1f0a1f', 2);
                stroke(g, [[-1.5, -1], [0, -9]], '#9a4a9a', 1.4);
                g.restore();
            }
            oval(g, 0, 0, 22, 18.5);
            ink(g, '#d64f92', '#2a0a24', 2.6);
            g.save();
            g.clip();
            fillOval(g, 6, 9, 22, 12, '#a6346e');
            g.restore();
            g.beginPath();
            g.ellipse(0, 0, 18, 15, 0, 3.6, 4.7);
            g.strokeStyle = '#ff9ac6';
            g.lineWidth = 2.6;
            g.stroke();
            fillOval(g, -14, 6, 4.4, 2.6, '#ff8ab4');
            fillOval(g, 14, 6, 4.4, 2.6, '#ff8ab4');
            // Pouty mouth.
            g.beginPath();
            g.moveTo(-5, 9.5);
            g.quadraticCurveTo(0, 5.5, 5, 9.5);
            g.strokeStyle = '#2a0a24';
            g.lineWidth = 2.2;
            g.stroke();
        });
    }

    function drawPuff(ctx, x, y, time, scale, lookX = 0) {
        const bob = Math.abs(Math.sin(time * 7 + x * .1));
        const squash = 1 + (1 - bob) * .08;
        fillOval(ctx, x, y + 1, 22 - bob * 4, 4, 'rgba(20,10,30,.32)');
        const cy = y - 20 - bob * 6;
        // Little feet.
        inkOval(ctx, x - 9, y - 3 - bob * 3, 6, 3.6, '#5a1f5a', '#1f0a1f', 0, 1.8);
        inkOval(ctx, x + 9, y - 3 - bob * 3, 6, 3.6, '#5a1f5a', '#1f0a1f', 0, 1.8);
        ctx.save();
        ctx.translate(x, cy);
        ctx.scale(squash, 2 - squash);
        blit(ctx, puffSprite(scale), 0, 0);
        // Grumpy eyes looking at the hero.
        const lx = clamp(lookX, -1, 1) * 1.6;
        for (const side of [-1, 1]) {
            inkOval(ctx, side * 7, -2, 5, 5.8, '#fffaf0', '#2a0a24', 0, 1.4);
            fillOval(ctx, side * 7 + lx, -1, 2.4, 3, '#2a0a24');
            stroke(ctx, [[side * 12, -10], [side * 3, -6.5]], '#2a0a24', 3);
        }
        ctx.restore();
    }

    // Bluster-bots: wind-up tin toys with a blower horn for a face. 'bot' walks
    // on two stubby legs; 'hopper' bounces on a pogo coil. Drawn facing +x.
    const BOT = {
        // Warm tin colours that stand out against forest green, cave violet and sky blue.
        bot: { body: '#ff5d4a', shade: '#c8382e', light: '#ffc2b4', horn: '#ffd23f', hornDark: '#c48a12', outline: '#2a0e14', key: '#5ff0e0', keyDark: '#1f9ac8' },
        hopper: { body: '#ff9a1f', shade: '#c8620e', light: '#ffe0a8', horn: '#5ff0e0', hornDark: '#1f9ac8', outline: '#2a1208', key: '#ff5d8a', keyDark: '#b8285a' },
    };

    function botBodySprite(scale, kind) {
        const K = BOT[kind] || BOT.bot;
        return sprite(`botbody-${kind}`, scale, 84, 72, 40, 58, (g) => {
            // Body: a rounded tin can with a riveted belly band.
            g.beginPath();
            g.roundRect(-19, -46, 38, 36, 15);
            ink(g, K.body, K.outline, 2.6);
            g.save();
            g.clip();
            fillOval(g, -6, -10, 26, 12, K.shade);
            g.fillStyle = K.shade;
            g.fillRect(-20, -25, 40, 6);
            g.restore();
            g.beginPath();
            g.roundRect(-19, -46, 38, 36, 15);
            g.lineWidth = 2;
            g.strokeStyle = K.outline;
            g.stroke();
            stroke(g, [[-13, -40], [-4, -43.5]], K.light, 3);
            for (const rx of [-12, -4, 4, 12]) fillOval(g, rx, -22, 1.5, 1.5, K.light);
            // Blower horn for a face.
            polyPath(g, [[15, -36], [30, -43], [32, -41], [32, -21], [30, -19], [15, -26]]);
            ink(g, K.horn, K.outline, 2.2);
            inkOval(g, 31, -31, 3.6, 10.5, K.hornDark, K.outline, 0, 1.6);
            fillOval(g, 31.6, -31, 1.6, 6.5, '#40160a');
            stroke(g, [[17, -34], [28, -39]], '#fff2c8', 1.6);
            // Antenna stalk.
            stroke(g, [[-2, -46], [-4, -55]], K.outline, 3.2);
        });
    }

    function botFace(ctx, K, time, angry) {
        // Grumpy visor eyes above the horn.
        for (const [ex, er] of [[4, 5.2], [14, 4.4]]) {
            inkOval(ctx, ex, -36, er, er * 1.08, '#fffaf0', K.outline, 0, 1.4);
            fillOval(ctx, ex + 1.6, -35.4, er * .48, er * .56, K.outline);
        }
        stroke(ctx, [[-1, -44.5], [8.5, angry ? -41 : -42.5]], K.outline, 2.6);
        stroke(ctx, [[10.5, -42], [19, angry ? -44.5 : -43]], K.outline, 2.4);
        // Blinking antenna bulb.
        const on = Math.sin(time * 5) > 0;
        inkOval(ctx, -4, -57, 3.6, 3.6, on ? '#ff4f6a' : '#ffb3c0', K.outline, 0, 1.4);
    }

    function windKey(ctx, K, time) {
        // A wind-up key on the back, turning.
        stroke(ctx, [[-19, -31], [-26, -31]], K.outline, 4.4);
        stroke(ctx, [[-19, -31], [-26, -31]], K.keyDark, 2);
        const turn = Math.cos(time * 6);
        ctx.save();
        ctx.translate(-29, -31);
        ctx.scale(1, Math.max(.12, Math.abs(turn)));
        for (const side of [-1, 1]) inkOval(ctx, -1, side * 6, 4.4, 5.6, turn > 0 ? K.key : K.keyDark, K.outline, 0, 1.6);
        ctx.restore();
    }

    function blowLines(ctx, time) {
        ctx.save();
        ctx.lineCap = 'round';
        for (let i = 0; i < 3; i++) {
            const t = (time * 2.4 + i / 3) % 1;
            ctx.globalAlpha = Math.sin(t * Math.PI) * .8;
            ctx.beginPath();
            ctx.arc(34 + t * 18, -31, 5 + t * 6, -.7, .7);
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2.2;
            ctx.stroke();
        }
        ctx.restore();
    }

    function drawBot(ctx, x, y, time, scale, face = -1, lookX = 0) {
        const K = BOT.bot;
        // Legs step with distance walked, so a bot turning round stands still.
        const phase = x * .16;
        const step = Math.sin(phase);
        const bob = Math.abs(Math.cos(phase)) * 2.2;
        fillOval(ctx, x, y + 1, 21, 4, 'rgba(20,10,30,.32)');
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(face < 0 ? -1 : 1, 1);
        for (const [hx, s] of [[-7, step], [8, -step]]) {
            const fy = -Math.max(0, s) * 5;
            stroke(ctx, [[hx, -12], [hx + s * 4, fy - 4]], K.outline, 7);
            stroke(ctx, [[hx, -12], [hx + s * 4, fy - 4]], '#7a8aa0', 3.6);
            inkOval(ctx, hx + s * 4 + 2, fy - 2.6, 7, 3.6, K.horn, K.outline, 0, 1.8);
        }
        ctx.translate(0, -bob);
        windKey(ctx, K, time);
        blit(ctx, botBodySprite(scale, 'bot'), 0, 0);
        botFace(ctx, K, time, lookX * (face < 0 ? -1 : 1) > 0);
        blowLines(ctx, time);
        ctx.restore();
    }

    function drawHopper(ctx, x, y, time, scale, face = -1, lift = 0) {
        const K = BOT.hopper;
        const ground = y + lift;
        // Shadow stays on the ground and shrinks as the hopper rises.
        const k = clamp(1 - lift / 180, .35, 1);
        fillOval(ctx, x, ground + 1, 20 * k, 4 * k, 'rgba(20,10,30,.3)');
        // Coil: squashed on the ground, stretched while in the air.
        const coil = lift > 1 ? 16 + Math.min(lift, 60) * .14 : 9;
        const squash = lift > 1 ? 1 : 1.08;
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(face < 0 ? -1 : 1, 1);
        const pts = [];
        for (let i = 0; i <= 6; i++) pts.push([i % 2 ? 6 : -6, -3 - coil * i / 6]);
        stroke(ctx, pts, K.outline, 6.4);
        stroke(ctx, pts, '#d8dde8', 3.2);
        inkOval(ctx, 0, -1.5, 10, 3.6, K.horn, K.outline, 0, 1.8);
        ctx.translate(0, -coil + 10);
        ctx.scale(squash, 2 - squash);
        windKey(ctx, K, time);
        blit(ctx, botBodySprite(scale, 'hopper'), 0, 0);
        botFace(ctx, K, time, true);
        if (lift > 1) blowLines(ctx, time);
        ctx.restore();
    }

    function drawEnemy(ctx, pos, time, scale, heroX) {
        const lookX = (heroX - pos.x) / 60;
        if (pos.kind === 'bot') drawBot(ctx, pos.x, pos.y, time, scale, pos.face ?? -1, lookX);
        else if (pos.kind === 'hopper') drawHopper(ctx, pos.x, pos.y, time, scale, pos.face ?? -1, pos.lift || 0);
        else drawPuff(ctx, pos.x, pos.y, time, scale, lookX);
    }

    // Little Devil safety net over a pit: two striped posts and a springy rope
    // net that dips where the hero lands. `hit` is { x, age } of the last bounce.
    function drawNet(ctx, net, time, hit) {
        const { x, w, y } = net;
        const x1 = x + w;
        let dipX = x + w / 2;
        let dip = 5 + Math.sin(time * 2 + x) * 1.2;
        if (hit && hit.age < 1.2 && hit.x >= x - 30 && hit.x <= x1 + 30) {
            dipX = clamp(hit.x, x + 20, x1 - 20);
            dip += 24 * Math.exp(-hit.age * 4) * Math.cos(hit.age * 16);
        }
        const sag = (px) => {
            const t = (px - x) / w;
            const d = px < dipX ? (px - x) / (dipX - x) : (x1 - px) / (x1 - dipX);
            return y + 4 * t * (1 - t) * 6 + clamp(d, 0, 1) * dip;
        };
        // Mesh between the top rope and a lower rope.
        const n = Math.max(4, Math.round(w / 22));
        ctx.save();
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (let i = 0; i <= n; i++) {
            const px = x + w * i / n;
            const qx = x + w * Math.min(n, i + 1) / n;
            const rx = x + w * Math.max(0, i - 1) / n;
            ctx.moveTo(px, sag(px));
            ctx.lineTo((px + qx) / 2, sag((px + qx) / 2) + 15);
            ctx.moveTo(px, sag(px));
            ctx.lineTo((px + rx) / 2, sag((px + rx) / 2) + 15);
        }
        ctx.strokeStyle = '#2a1418';
        ctx.lineWidth = 4.2;
        ctx.stroke();
        ctx.strokeStyle = '#fff4dc';
        ctx.lineWidth = 2;
        ctx.stroke();
        for (const [dy, width, color] of [[15, 3.4, '#ff8a3d'], [0, 5, '#ffe14d']]) {
            ctx.beginPath();
            for (let i = 0; i <= 24; i++) {
                const px = x + w * i / 24;
                if (i) ctx.lineTo(px, sag(px) + dy);
                else ctx.moveTo(px, sag(px) + dy);
            }
            ctx.strokeStyle = '#2a1418';
            ctx.lineWidth = width + 3.6;
            ctx.stroke();
            ctx.strokeStyle = color;
            ctx.lineWidth = width;
            ctx.stroke();
        }
        ctx.restore();
        // Striped posts with ball caps.
        for (const px of [x, x1]) {
            ctx.beginPath();
            ctx.roundRect(px - 5, y - 16, 10, 140, 4);
            ink(ctx, '#ffffff', '#2a1418', 2.2);
            ctx.save();
            ctx.clip();
            ctx.fillStyle = '#ff5f7a';
            for (let k = 0; k < 7; k++) ctx.fillRect(px - 6, y - 10 + k * 20, 12, 9);
            ctx.restore();
            inkOval(ctx, px, y - 18, 7, 7, '#ffe14d', '#2a1418', 0, 2);
            fillOval(ctx, px - 2, y - 20.5, 2.4, 2, '#fff8c8');
        }
    }

    function drawLoose(ctx, seed, time, scale) {
        if (seed.age < .6 && Math.floor(seed.age * 20) % 2) return;
        if (seed.age > 2 && Math.floor(seed.age * 12) % 2) return;
        drawSeed(ctx, seed.x, seed.y, time * 5 + seed.x * .1, scale);
    }

    // Loops: a big wooden ring wrapped in leafy vines.
    function loopColors(theme) {
        if (theme === 'emberglass') return { wood: '#6a3fa8', woodDark: '#3e1f6e', plank: '#8f62d0', leaf: '#ffb042', leafDark: '#e0661e', outline: '#16052c' };
        if (theme === 'cloudcap') return { wood: '#ff9ccc', woodDark: '#d65a98', plank: '#ffc2e0', leaf: '#7df0a8', leafDark: '#2fb58a', outline: '#5a1a4a' };
        return { wood: '#c07a3e', woodDark: '#7a4220', plank: '#e09a58', leaf: '#5cd65c', leafDark: '#2a8f3a', outline: '#2a1418' };
    }

    function drawLoopBack(ctx, loop, theme) {
        const L = loopColors(theme);
        const { x, y, r } = loop;
        const cy = y - r;
        ctx.save();
        // Supports.
        for (const side of [-1, 1]) {
            ctx.beginPath();
            ctx.moveTo(x + side * r * .62, cy + r * .5);
            ctx.lineTo(x + side * (r + 22), y + 4);
            ctx.lineTo(x + side * (r + 6), y + 4);
            ctx.lineTo(x + side * r * .48, cy + r * .62);
            ctx.closePath();
            ink(ctx, L.woodDark, L.outline, 2.4);
        }
        // Inner shade.
        ctx.globalAlpha = .22;
        fillOval(ctx, x, cy, r - 2, r - 2, L.outline);
        ctx.globalAlpha = 1;
        // Track ring.
        ctx.beginPath();
        ctx.arc(x, cy, r + 9, 0, TAU);
        ctx.lineWidth = 22;
        ctx.strokeStyle = L.outline;
        ctx.stroke();
        ctx.lineWidth = 16.5;
        ctx.strokeStyle = L.wood;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, cy, r + 3, 0, TAU);
        ctx.lineWidth = 4;
        ctx.strokeStyle = L.plank;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, cy, r + 15, 0, TAU);
        ctx.lineWidth = 3;
        ctx.strokeStyle = L.woodDark;
        ctx.stroke();
        for (let i = 0; i < 36; i++) {
            const a = i / 36 * TAU;
            stroke(ctx, [[x + Math.cos(a) * (r + 1), cy + Math.sin(a) * (r + 1)], [x + Math.cos(a) * (r + 17), cy + Math.sin(a) * (r + 17)]], L.woodDark, 1.6);
        }
        // Vines.
        ctx.beginPath();
        for (let i = 0; i <= 90; i++) {
            const a = i / 90 * TAU;
            const rr = r + 19 + Math.sin(a * 7) * 4;
            if (i) ctx.lineTo(x + Math.cos(a) * rr, cy + Math.sin(a) * rr);
            else ctx.moveTo(x + Math.cos(a) * rr, cy + Math.sin(a) * rr);
        }
        ctx.lineWidth = 3;
        ctx.strokeStyle = L.leafDark;
        ctx.stroke();
        for (let i = 0; i < 22; i++) {
            const a = i / 22 * TAU + .1;
            const rr = r + 21 + Math.sin(a * 7) * 4;
            inkOval(ctx, x + Math.cos(a) * rr, cy + Math.sin(a) * rr, 6.5, 3.6, i % 3 ? L.leaf : L.leafDark, L.outline, a + .8, 1.4);
        }
        ctx.restore();
    }

    function drawLoopFront(ctx, loop, theme) {
        const L = loopColors(theme);
        const { x, y, r } = loop;
        const cy = y - r;
        ctx.save();
        // A front rail across the lower part of the ring so the hero passes behind it.
        ctx.beginPath();
        ctx.arc(x, cy, r + 4, .42, Math.PI - .42);
        ctx.lineWidth = 12;
        ctx.strokeStyle = L.outline;
        ctx.stroke();
        ctx.lineWidth = 7;
        ctx.strokeStyle = L.plank;
        ctx.stroke();
        for (let i = 0; i < 7; i++) {
            const a = .55 + i * .34;
            inkOval(ctx, x + Math.cos(a) * (r + 8), cy + Math.sin(a) * (r + 8), 7, 3.8, i % 2 ? L.leaf : L.leafDark, L.outline, a + .9, 1.4);
        }
        ctx.restore();
    }

    const RAMP = {
        fernfall: { wood: '#c9843f', woodDark: '#7a4220', plank: '#f2b36a', outline: '#2a1418', arrow: '#ffe14d' },
        emberglass: { wood: '#8a5a3a', woodDark: '#4a2a1a', plank: '#c08a5a', outline: '#16052c', arrow: '#ffd25a' },
        cloudcap: { wood: '#c9843f', woodDark: '#7a4220', plank: '#f6c27a', outline: '#5a1446', arrow: '#ffe14d' },
    };

    function drawRamp(ctx, ramp, groundY, theme) {
        const L = RAMP[theme] || RAMP.fernfall;
        const { x, w, h } = ramp;
        const g0 = groundY(x) ?? 360;
        const g1 = groundY(x + w) ?? g0;
        const tipY = g1 - h;
        ctx.save();
        // Supports.
        for (let i = 1; i <= 3; i++) {
            const px = x + w * (i / 3.4);
            const top = g0 + (tipY - g0) * (i / 3.4);
            const bottom = groundY(px) ?? g0;
            ctx.beginPath();
            ctx.roundRect(px - 4, top, 8, bottom - top + 2, 3);
            ink(ctx, L.woodDark, L.outline, 2);
        }
        // Wedge body.
        ctx.beginPath();
        ctx.moveTo(x - 4, g0 + 2);
        ctx.lineTo(x + w, tipY);
        ctx.lineTo(x + w + 6, tipY + 8);
        ctx.lineTo(x + w + 4, g1 + 2);
        ctx.closePath();
        ink(ctx, L.wood, L.outline, 2.4);
        ctx.save();
        ctx.clip();
        for (let i = 1; i < 6; i++) {
            const t = i / 6;
            stroke(ctx, [[x + w * t, g0 + (tipY - g0) * t], [x + w * t, Math.max(g0, g1) + 4]], L.woodDark, 2);
        }
        ctx.restore();
        // Top log.
        stroke(ctx, [[x - 4, g0 - 1], [x + w + 2, tipY - 3]], L.outline, 13);
        stroke(ctx, [[x - 4, g0 - 1], [x + w + 2, tipY - 3]], L.plank, 8);
        stroke(ctx, [[x, g0 - 4], [x + w, tipY - 6]], '#ffffff88', 2);
        inkOval(ctx, x + w + 3, tipY - 2, 6.5, 6.5, L.plank, L.outline, 0, 2);
        fillOval(ctx, x + w + 3, tipY - 2, 3, 3, L.woodDark);
        // Arrows.
        const n = Math.max(1, Math.floor(w / 50));
        for (let i = 0; i < n; i++) {
            const t = .4 + .5 * (n === 1 ? .5 : i / (n - 1));
            const ax = x + w * t;
            const surface = g0 + (tipY - g0) * t;
            const ay = surface + Math.min(17, (lerp(g0, g1, t) - surface) * .55);
            const angle = Math.atan2(tipY - g0, w);
            ctx.save();
            ctx.translate(ax, ay);
            ctx.rotate(angle);
            ctx.scale(.85, .85);
            polyPath(ctx, [[-8, -6], [2, -6], [2, -11], [12, 0], [2, 11], [2, 6], [-8, 6]]);
            ink(ctx, L.arrow, L.outline, 1.8);
            ctx.restore();
        }
        ctx.restore();
    }

    R.art = {
        TAU, OUT, random, clamp, lerp, makeCanvas, scaleOf, bucket, sprite, blit, oval, ink, fillOval, inkOval,
        polyPath, stroke, twinkle, starPath, glowSprite, HERO, deriveState, heroBody, stepLength,
        drawSeed, drawGem, drawSpring, drawGust, drawCheckpoint, drawMill, drawPuff, drawLoose,
        drawLoopBack, drawLoopFront, drawRamp, loopColors, ballSprite,
        drawBot, drawHopper, drawEnemy, drawNet, releaseSprites, spriteCount: () => store.size,
    };
    R.drawHero = drawHero;
    R.setReducedMotion = setReducedMotion;
    R.art.isReducedMotion = () => reducedMotion;
})();
