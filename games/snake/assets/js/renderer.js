const SnakeRenderer = (() => {
    const { COLUMNS, ROWS } = SnakeEngine;
    const TAU = Math.PI * 2;
    const BODY = .74;
    const SPRITE = 128;
    const THEMES = {
        neon: {
            head: '#d6ff63', body: ['#97de3f', '#84cf3b', '#8fd846'], outline: '#12300d', shine: '#f4ffd8',
            pupil: '#0e1a06', sclera: '#f7ffe9', tongue: '#ff4f7b', pattern: 'stripe', patternColor: '#efffc4',
            glow: '#b4ff3a', accent: '#cef65c', impact: '#ff825f', ambient: 'motes', fruitGlow: true,
            wall: { top: '#0f2a26', side: '#06120f', edge: '#38ffd2', glow: true, detail: 'circuit' }
        },
        realistic: {
            head: '#ebc681', body: ['#d6aa64', '#c99c57', '#ddb672'], outline: '#3b2818', shine: '#fff2c4',
            pupil: '#1d1309', sclera: '#fff7de', tongue: '#d4344c', pattern: 'diamond', patternColor: '#5c3a1c',
            accent: '#f6e08a', impact: '#ff6b4a', ambient: 'clouds',
            wall: { top: '#8a8c80', side: '#4d5048', edge: '#b7b9ab', detail: 'stone' }
        },
        casual: {
            head: '#c9cdff', body: ['#9ea3ff', '#8b90f6', '#a9adff'], outline: '#2c2f63', shine: '#f4f0ff',
            pupil: '#24265c', sclera: '#ffffff', tongue: '#ff6f91', pattern: 'dots', patternColor: '#ffffff',
            glow: '#a9adff', accent: '#ffd1ec', impact: '#ff8fa8', ambient: 'twinkle', fruitGlow: true,
            wall: { top: '#f29bcd', side: '#a7528c', edge: '#ffe0f2', detail: 'candy' }
        },
        classic: {
            head: '#223721', body: ['#2f4429'], outline: '#1d2c1b', shine: '#516742', pupil: '#c4d28d',
            sclera: '#223721', tongue: '#223721', pattern: 'none', accent: '#223721', impact: '#223721',
            ambient: null, block: true,
            wall: { top: '#2c3f27', side: '#1e2c1b', edge: '#3f5636', detail: 'pixel' }
        },
        ocean: {
            head: '#69e6d6', body: ['#34bccb', '#2aa7bd', '#3ec8d1'], outline: '#06313c', shine: '#e2fffb',
            pupil: '#04222b', sclera: '#f2fffd', tongue: '#ff6b81', pattern: 'bands', patternColor: '#0a4a5c',
            glow: '#5ff0e0', accent: '#8ff3ff', impact: '#ff8a6b', ambient: 'bubbles', fruitGlow: true,
            wall: { top: '#2f6371', side: '#123643', edge: '#8fd8de', detail: 'coral' }
        },
        lava: {
            head: '#4a3634', body: ['#2f2426', '#382b2c', '#33272a'], outline: '#0e0808', shine: '#ffb48a',
            pupil: '#ffcf4a', sclera: '#1a0f0f', tongue: '#ff5a2a', pattern: 'cracks', patternColor: '#ff7a1f',
            glow: '#ff5a1a', accent: '#ffb347', impact: '#ffd166', ambient: 'embers', fruitGlow: true,
            wall: { top: '#2b2020', side: '#120b0b', edge: '#ff7a2a', glow: true, detail: 'magma' }
        }
    };
    const JUICE = {
        apple: '#ff5a4f', orange: '#ffa53a', cherry: '#ff3b5c', grape: '#b07bff', berry: '#ff4d6d', lemon: '#ffe14d', golden: '#ffd23a'
    };
    const DIRECTIONS = { up: { x: 0, y: -1 }, right: { x: 1, y: 0 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 } };
    const PIXEL_FRUIT = ['..##...', '...#...', '.#####.', '#######', '#######', '.#####.', '..#.#..'];
    const PIXEL_STAR = ['...#...', '..###..', '#######', '.#####.', '.##.##.', '##...##', '.......'];

    function seeded(seed) {
        let value = 2166136261;
        for (const char of String(seed)) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
        return () => {
            value = (value + 0x6d2b79f5) | 0;
            let next = Math.imul(value ^ (value >>> 15), value | 1);
            next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
            return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
        };
    }

    function easeOutBack(t) {
        const c = 1.9;
        return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
    }

    function mix(a, b, amount) {
        const parse = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
        const [x, y] = [parse(a), parse(b)];
        return '#' + x.map((value, i) => Math.round(value + (y[i] - value) * amount).toString(16).padStart(2, '0')).join('');
    }

    function alpha(hex, value) {
        return hex.slice(0, 7) + Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, '0');
    }

    function shade(ctx, light, base, dark, x, y, radius) {
        const gradient = ctx.createRadialGradient(x, y, 1, x, y, radius);
        gradient.addColorStop(0, light);
        gradient.addColorStop(.55, base);
        gradient.addColorStop(1, dark);
        ctx.fillStyle = gradient;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = alpha(dark, .55);
        ctx.stroke();
    }

    function gloss(ctx, x, y, rx, ry, rotation = -.5) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rotation);
        const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(rx, ry));
        gradient.addColorStop(0, '#ffffffd0');
        gradient.addColorStop(1, '#ffffff00');
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
    }

    function leaf(ctx, x, y, angle, length) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(length * .45, -length * .42, length, 0);
        ctx.quadraticCurveTo(length * .45, length * .42, 0, 0);
        const gradient = ctx.createLinearGradient(0, -length * .3, 0, length * .3);
        gradient.addColorStop(0, '#9be36a');
        gradient.addColorStop(1, '#3d9030');
        ctx.fillStyle = gradient;
        ctx.fill();
        ctx.strokeStyle = '#2e6b24';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(length * .12, 0);
        ctx.lineTo(length * .82, 0);
        ctx.strokeStyle = '#d6ffb066';
        ctx.stroke();
        ctx.restore();
    }

    function stem(ctx, x1, y1, cx, cy, x2, y2, color = '#5b3a1e', width = 3.4) {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo(cx, cy, x2, y2);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.lineCap = 'round';
        ctx.stroke();
    }

    const FRUIT_ART = {
        apple(ctx) {
            ctx.beginPath();
            ctx.moveTo(0, -16);
            ctx.bezierCurveTo(10, -26, 30, -22, 30, -2);
            ctx.bezierCurveTo(30, 16, 18, 30, 8, 29);
            ctx.bezierCurveTo(4, 28, -4, 28, -8, 29);
            ctx.bezierCurveTo(-18, 30, -30, 16, -30, -2);
            ctx.bezierCurveTo(-30, -22, -10, -26, 0, -16);
            ctx.closePath();
            shade(ctx, '#ff9a8a', '#e3372d', '#7c1313', -10, -10, 42);
            stem(ctx, 0, -15, 1, -25, 5, -31);
            leaf(ctx, 4, -25, -.55, 17);
            gloss(ctx, -14, -7, 6, 10);
        },
        orange(ctx, random) {
            ctx.beginPath();
            ctx.arc(0, 2, 27, 0, TAU);
            shade(ctx, '#ffd892', '#ff9b25', '#b35406', -9, -7, 40);
            ctx.fillStyle = '#9a4a0626';
            for (let i = 0; i < 34; i++) {
                const angle = random() * TAU;
                const distance = Math.sqrt(random()) * 23;
                ctx.beginPath();
                ctx.arc(Math.cos(angle) * distance, 2 + Math.sin(angle) * distance, 1.1, 0, TAU);
                ctx.fill();
            }
            ctx.fillStyle = '#4f7a24';
            ctx.beginPath();
            ctx.arc(0, -24, 3.2, 0, TAU);
            ctx.fill();
            leaf(ctx, 2, -25, -.35, 15);
            gloss(ctx, -11, -8, 6, 9);
        },
        cherry(ctx) {
            stem(ctx, -12, 4, -8, -18, 3, -31, '#5d7a2a', 2.8);
            stem(ctx, 14, 9, 10, -16, 3, -31, '#5d7a2a', 2.8);
            leaf(ctx, 3, -30, -.2, 17);
            for (const [x, y] of [[-13, 12], [14, 16]]) {
                ctx.beginPath();
                ctx.arc(x, y, 15, 0, TAU);
                shade(ctx, '#ff7d8c', '#d4123a', '#62051a', x - 5, y - 5, 22);
                gloss(ctx, x - 6, y - 5, 3.5, 5.5);
            }
        },
        grape(ctx) {
            stem(ctx, 0, -18, 1, -26, 4, -32, '#5d7a2a', 3);
            leaf(ctx, 3, -27, -.6, 15);
            const berries = [[-15, -9], [0, -11], [15, -9], [-8, 5], [8, 5], [0, 19], [-17, 6], [17, 6]];
            for (const [x, y] of berries) {
                ctx.beginPath();
                ctx.arc(x, y, 10.5, 0, TAU);
                shade(ctx, '#d2a8ff', '#8a3ee0', '#38106b', x - 4, y - 4, 16);
                gloss(ctx, x - 3.5, y - 4, 2.4, 3.6);
            }
        },
        berry(ctx, random) {
            ctx.beginPath();
            ctx.moveTo(0, 30);
            ctx.bezierCurveTo(-14, 26, -28, 4, -26, -8);
            ctx.bezierCurveTo(-24, -20, -10, -21, 0, -17);
            ctx.bezierCurveTo(10, -21, 24, -20, 26, -8);
            ctx.bezierCurveTo(28, 4, 14, 26, 0, 30);
            ctx.closePath();
            shade(ctx, '#ff8c9a', '#e8243c', '#7a0a1b', -8, -8, 40);
            ctx.fillStyle = '#ffe28c';
            for (let row = 0; row < 4; row++) {
                for (let col = -2; col <= 2; col++) {
                    const x = col * 9 + (row % 2) * 4.5 - 2;
                    const y = -8 + row * 9;
                    if (Math.abs(x) > 22 - row * 4.5) continue;
                    ctx.beginPath();
                    ctx.ellipse(x + (random() - .5) * 2, y, 1.3, 2.2, x * .02, 0, TAU);
                    ctx.fill();
                }
            }
            ctx.fillStyle = '#4fbf3f';
            ctx.strokeStyle = '#2b7a22';
            ctx.lineWidth = 1.2;
            for (let i = 0; i < 5; i++) {
                const angle = -Math.PI / 2 + (i - 2) * .62;
                ctx.beginPath();
                ctx.moveTo(0, -17);
                ctx.lineTo(Math.cos(angle - .28) * 9, -17 + Math.sin(angle - .28) * 9);
                ctx.lineTo(Math.cos(angle) * 15, -17 + Math.sin(angle) * 15);
                ctx.lineTo(Math.cos(angle + .28) * 9, -17 + Math.sin(angle + .28) * 9);
                ctx.closePath();
                ctx.fill();
                ctx.stroke();
            }
            stem(ctx, 0, -18, 0, -24, 1, -29, '#3e8a2c', 3);
            gloss(ctx, -12, -4, 4.5, 7.5);
        },
        lemon(ctx) {
            ctx.save();
            ctx.rotate(-.35);
            ctx.beginPath();
            ctx.moveTo(-31, 0);
            ctx.bezierCurveTo(-28, -6, -24, -22, 0, -22);
            ctx.bezierCurveTo(24, -22, 28, -6, 31, 0);
            ctx.bezierCurveTo(28, 6, 24, 22, 0, 22);
            ctx.bezierCurveTo(-24, 22, -28, 6, -31, 0);
            ctx.closePath();
            shade(ctx, '#fffcc0', '#ffd93a', '#b88700', -8, -8, 38);
            ctx.restore();
            leaf(ctx, 9, -16, -.9, 14);
            gloss(ctx, -10, -7, 7, 4.5, -.35);
        },
        golden(ctx) {
            ctx.beginPath();
            for (let i = 0; i < 10; i++) {
                const radius = i % 2 ? 13.5 : 30;
                const angle = -Math.PI / 2 + i * Math.PI / 5;
                ctx.lineTo(Math.cos(angle) * radius, 2 + Math.sin(angle) * radius);
            }
            ctx.closePath();
            ctx.lineJoin = 'round';
            ctx.lineWidth = 7;
            ctx.strokeStyle = '#d99a00';
            ctx.stroke();
            const gradient = ctx.createRadialGradient(-6, -6, 1, 0, 2, 32);
            gradient.addColorStop(0, '#fffbe0');
            gradient.addColorStop(.5, '#ffd23a');
            gradient.addColorStop(1, '#c47f00');
            ctx.fillStyle = gradient;
            ctx.fill();
            ctx.lineWidth = 1.6;
            ctx.strokeStyle = '#8a5600';
            ctx.stroke();
            gloss(ctx, -7, -6, 5, 8);
        }
    };

    function pixelArt(ctx, bitmap, color) {
        const size = 74 / bitmap.length;
        ctx.fillStyle = color;
        bitmap.forEach((row, y) => [...row].forEach((tile, x) => {
            if (tile === '#') ctx.fillRect(-37 + x * size + .8, -37 + y * size + .8, size - 1.6, size - 1.6);
        }));
    }

    function makeFruit(kind, theme) {
        const sprite = document.createElement('canvas');
        sprite.width = sprite.height = SPRITE;
        const ctx = sprite.getContext('2d');
        ctx.translate(SPRITE / 2, SPRITE / 2);
        ctx.scale(SPRITE / 100, SPRITE / 100);
        if (theme.block) pixelArt(ctx, kind === 'golden' ? PIXEL_STAR : PIXEL_FRUIT, kind === 'golden' ? '#5a3a10' : theme.head);
        else FRUIT_ART[kind](ctx, seeded(kind));
        return sprite;
    }

    function roundRect(ctx, x, y, width, height, radius) {
        ctx.beginPath();
        ctx.moveTo(x + radius, y);
        ctx.arcTo(x + width, y, x + width, y + height, radius);
        ctx.arcTo(x + width, y + height, x, y + height, radius);
        ctx.arcTo(x, y + height, x, y, radius);
        ctx.arcTo(x, y, x + width, y, radius);
        ctx.closePath();
    }

    // Board painters draw in board units: one unit per grid cell.
    const PAINTERS = {
        neon(ctx, board, random) {
            const { columns: c, rows: r, pixel } = board;
            const base = ctx.createRadialGradient(c / 2, r / 2, 0, c / 2, r / 2, Math.max(c, r) * .72);
            base.addColorStop(0, '#133129');
            base.addColorStop(1, '#061110');
            ctx.fillStyle = base;
            ctx.fillRect(0, 0, c, r);
            ctx.fillStyle = '#ffffff05';
            for (let y = 0; y < r; y++) for (let x = (y % 2); x < c; x += 2) ctx.fillRect(x, y, 1, 1);
            ctx.strokeStyle = '#4fd8b21c';
            ctx.lineWidth = pixel * 1.2;
            ctx.beginPath();
            for (let x = 1; x < c; x++) { ctx.moveTo(x, 0); ctx.lineTo(x, r); }
            for (let y = 1; y < r; y++) { ctx.moveTo(0, y); ctx.lineTo(c, y); }
            ctx.stroke();
            ctx.fillStyle = '#9dffd833';
            const dot = pixel * 2.4;
            for (let y = 1; y < r; y++) for (let x = 1; x < c; x++) ctx.fillRect(x - dot / 2, y - dot / 2, dot, dot);
            for (let i = 0; i < 26; i++) {
                ctx.fillStyle = random() > .5 ? '#cef65c0c' : '#38ffd20a';
                ctx.fillRect(Math.floor(random() * c), Math.floor(random() * r), 1, 1);
            }
        },
        realistic(ctx, board, random) {
            const { columns: c, rows: r, up } = board;
            for (let y = 0; y < r; y++) {
                for (let x = 0; x < c; x++) {
                    const light = random() * 2.8;
                    ctx.fillStyle = `hsl(${95 + random() * 7} 38% ${27 + light}%)`;
                    ctx.fillRect(x, y, 1.02, 1.02);
                }
            }
            for (let i = 0; i < Math.round(c * r / 30); i++) {
                const x = random() * c;
                const y = random() * r;
                const radius = 1.5 + random() * 2.5;
                const patch = ctx.createRadialGradient(x, y, 0, x, y, radius);
                patch.addColorStop(0, random() > .5 ? '#9ed36a1c' : '#18350f22');
                patch.addColorStop(1, '#00000000');
                ctx.fillStyle = patch;
                ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
            }
            ctx.lineCap = 'round';
            for (let i = 0; i < c * r * 1.6; i++) {
                const x = random() * c;
                const y = random() * r;
                const length = .14 + random() * .18;
                const lean = (random() - .5) * .5;
                ctx.strokeStyle = random() > .45 ? '#78ad4a55' : '#22451855';
                ctx.lineWidth = .035;
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.lineTo(x + up.x * length + up.y * lean * length, y + up.y * length + up.x * lean * length);
                ctx.stroke();
            }
            const petals = ['#ffffff', '#ffe066', '#ffb3c7', '#c9b8ff'];
            for (let i = 0; i < Math.round(c * r / 22); i++) {
                const x = random() * c;
                const y = random() * r;
                ctx.fillStyle = petals[Math.floor(random() * petals.length)] + 'd0';
                for (let p = 0; p < 5; p++) {
                    const angle = p * TAU / 5;
                    ctx.beginPath();
                    ctx.arc(x + Math.cos(angle) * .07, y + Math.sin(angle) * .07, .055, 0, TAU);
                    ctx.fill();
                }
                ctx.fillStyle = '#f2b632';
                ctx.beginPath();
                ctx.arc(x, y, .04, 0, TAU);
                ctx.fill();
            }
            for (let i = 0; i < Math.round(c * r / 40); i++) {
                ctx.fillStyle = random() > .5 ? '#9b9a8f88' : '#7d7b7088';
                ctx.beginPath();
                ctx.ellipse(random() * c, random() * r, .07 + random() * .06, .05 + random() * .04, random() * 3, 0, TAU);
                ctx.fill();
            }
        },
        casual(ctx, board, random) {
            const { columns: c, rows: r } = board;
            const base = ctx.createRadialGradient(c / 2, r / 2, 0, c / 2, r / 2, Math.max(c, r) * .7);
            base.addColorStop(0, '#2f2a5a');
            base.addColorStop(1, '#17142e');
            ctx.fillStyle = base;
            ctx.fillRect(0, 0, c, r);
            for (let y = 0; y < r; y++) {
                for (let x = 0; x < c; x++) {
                    ctx.fillStyle = (x + y) % 2 ? '#ffffff08' : '#ffffff0f';
                    roundRect(ctx, x + .07, y + .07, .86, .86, .2);
                    ctx.fill();
                }
            }
            const sprinkles = ['#ff8fc7', '#ffd36e', '#8fe3ff', '#b9ff9c', '#c9a8ff'];
            ctx.lineCap = 'round';
            ctx.lineWidth = .07;
            for (let i = 0; i < Math.round(c * r / 8); i++) {
                const x = random() * c;
                const y = random() * r;
                const angle = random() * Math.PI;
                ctx.strokeStyle = sprinkles[Math.floor(random() * sprinkles.length)] + '55';
                ctx.beginPath();
                ctx.moveTo(x - Math.cos(angle) * .1, y - Math.sin(angle) * .1);
                ctx.lineTo(x + Math.cos(angle) * .1, y + Math.sin(angle) * .1);
                ctx.stroke();
            }
        },
        classic(ctx, board) {
            const { columns: c, rows: r } = board;
            const base = ctx.createRadialGradient(c * .4, r * .35, 0, c / 2, r / 2, Math.max(c, r) * .75);
            base.addColorStop(0, '#c6d18f');
            base.addColorStop(1, '#95a663');
            ctx.fillStyle = base;
            ctx.fillRect(0, 0, c, r);
            ctx.fillStyle = '#2a3d2412';
            for (let y = 0; y < r; y++) for (let x = 0; x < c; x++) ctx.fillRect(x + .08, y + .08, .84, .84);
        },
        ocean(ctx, board, random) {
            const { columns: c, rows: r } = board;
            const base = ctx.createRadialGradient(c / 2, r / 2, 0, c / 2, r / 2, Math.max(c, r) * .72);
            base.addColorStop(0, '#0f557a');
            base.addColorStop(1, '#051f34');
            ctx.fillStyle = base;
            ctx.fillRect(0, 0, c, r);
            ctx.lineWidth = .05;
            for (let i = 0; i < c * r / 6; i++) {
                const x = random() * c;
                const y = random() * r;
                const size = .4 + random() * .9;
                ctx.strokeStyle = random() > .5 ? '#8ae6ff12' : '#c4f6ff0d';
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.bezierCurveTo(x + size * .5, y - size * .4, x + size, y + size * .3, x + size * 1.4, y - size * .1);
                ctx.stroke();
            }
            ctx.strokeStyle = '#7fdcff10';
            ctx.lineWidth = board.pixel;
            ctx.beginPath();
            for (let x = 1; x < c; x++) { ctx.moveTo(x, 0); ctx.lineTo(x, r); }
            for (let y = 1; y < r; y++) { ctx.moveTo(0, y); ctx.lineTo(c, y); }
            ctx.stroke();
            for (let i = 0; i < c * r / 14; i++) {
                ctx.fillStyle = '#d8f7ff14';
                ctx.beginPath();
                ctx.arc(random() * c, random() * r, .03 + random() * .05, 0, TAU);
                ctx.fill();
            }
        },
        lava(ctx, board, random) {
            const { columns: c, rows: r } = board;
            const base = ctx.createRadialGradient(c / 2, r / 2, 0, c / 2, r / 2, Math.max(c, r) * .72);
            base.addColorStop(0, '#2a1715');
            base.addColorStop(1, '#0d0707');
            ctx.fillStyle = base;
            ctx.fillRect(0, 0, c, r);
            for (let y = 0; y < r; y += 2) {
                for (let x = (y / 2) % 2; x < c; x += 2) {
                    ctx.fillStyle = `rgba(${60 + random() * 20}, ${34 + random() * 10}, ${30 + random() * 8}, .32)`;
                    roundRect(ctx, x + .06, y + .06, 1.88, 1.88, .22);
                    ctx.fill();
                }
            }
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            for (let i = 0; i < Math.round(c * r / 34); i++) {
                let x = random() * c;
                let y = random() * r;
                const points = [[x, y]];
                const heading = random() * TAU;
                for (let step = 0; step < 3 + random() * 3; step++) {
                    const turn = heading + (random() - .5) * 1.6;
                    x += Math.cos(turn) * .7;
                    y += Math.sin(turn) * .7;
                    points.push([x, y]);
                }
                for (const [width, color] of [[.26, '#ff4d0018'], [.12, '#ff6a1a40'], [.04, '#ffb35caa']]) {
                    ctx.lineWidth = width;
                    ctx.strokeStyle = color;
                    ctx.beginPath();
                    points.forEach(([px, py], index) => index ? ctx.lineTo(px, py) : ctx.moveTo(px, py));
                    ctx.stroke();
                }
            }
        }
    };

    class Board {
        constructor(canvas, columns = COLUMNS, rows = ROWS) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.columns = columns;
            this.rows = rows;
            this.portrait = false;
            this.background = document.createElement('canvas');
            this.backgroundKey = '';
            this.wallSet = null;
            this.wallCells = [];
            this.fruitSprites = new Map();
            this.particles = [];
            this.texts = [];
            this.meals = [];
            this.ambient = [];
            this.lastTime = 0;
            this.shake = null;
            this.flash = null;
            this.seenFruit = null;
            this.fruitBorn = 0;
            this.seenBonus = null;
            this.bonusBorn = 0;
            this.blinkAt = 2400;
            this.tongueAt = 1600;
            this.burstDone = false;
            this.setOrientation(false);
            this.setSkin('neon', [], '');
        }

        setOrientation(portrait) {
            this.portrait = portrait;
            // Board-space vectors for screen down and screen right.
            this.down = portrait ? { x: -1, y: 0 } : { x: 0, y: 1 };
            this.right = portrait ? { x: 0, y: 1 } : { x: 1, y: 0 };
            this.up = { x: -this.down.x, y: -this.down.y };
            this.textAngle = portrait ? Math.PI / 2 : 0;
            this.shadowOffset = this.screenVector(.07, .14);
            this.lightOffset = this.screenVector(-.045, -.085);
            this.backgroundKey = '';
        }

        screenVector(x, y) {
            return { x: this.right.x * x + this.down.x * y, y: this.right.y * x + this.down.y * y };
        }

        resize() {
            const { width, height } = this.canvas.getBoundingClientRect();
            if (!width || !height) return;

            const density = Math.min(window.devicePixelRatio || 1, 2);
            const pixelsWide = Math.round(width * density);
            const pixelsHigh = Math.round(height * density);
            if (this.canvas.width !== pixelsWide) this.canvas.width = pixelsWide;
            if (this.canvas.height !== pixelsHigh) this.canvas.height = pixelsHigh;
        }

        setSkin(name, colors, face) {
            const previous = this.theme;
            this.themeName = Object.hasOwn(THEMES, name) ? name : 'neon';
            this.theme = THEMES[this.themeName];
            this.face = face;
            this.palette = colors.length ? colors : this.theme.body;
            this.headColor = colors[0] || this.theme.head;
            if (previous?.block !== this.theme.block) this.fruitSprites.clear();
            this.backgroundKey = '';
            this.ambient = [];
        }

        reset() {
            this.particles = [];
            this.texts = [];
            this.meals = [];
            this.shake = this.flash = null;
            this.burstDone = false;
        }

        get scale() {
            const { canvas, columns, rows, portrait } = this;
            return portrait
                ? { x: canvas.width / rows, y: canvas.height / columns }
                : { x: canvas.width / columns, y: canvas.height / rows };
        }

        boardTransform(ctx, offsetX = 0, offsetY = 0) {
            const { x, y } = this.scale;
            if (this.portrait) ctx.setTransform(0, -y, x, 0, offsetX, this.canvas.height + offsetY);
            else ctx.setTransform(x, 0, 0, y, offsetX, offsetY);
        }

        fruitSprite(kind) {
            const key = kind || 'apple';
            if (!this.fruitSprites.has(key)) this.fruitSprites.set(key, makeFruit(key, this.theme));
            return this.fruitSprites.get(key);
        }

        // ----- Background, walls and ambience -----

        paintBackground(run) {
            if (run?.walls !== this.wallSet) {
                this.wallSet = run?.walls ?? null;
                const cells = [...(this.wallSet ?? [])].sort((a, b) => a - b);
                const key = cells.join(',');
                if (key !== this.wallKey) {
                    this.wallKey = key;
                    this.wallCells = cells.map(cell => ({ x: cell % COLUMNS, y: Math.floor(cell / COLUMNS) }));
                    this.backgroundKey = '';
                }
            }

            const { canvas, background } = this;
            const key = [this.themeName, canvas.width, canvas.height, this.portrait, this.wallKey].join('|');
            if (key === this.backgroundKey || !canvas.width || !canvas.height) return;

            this.backgroundKey = key;
            background.width = canvas.width;
            background.height = canvas.height;
            const ctx = background.getContext('2d');
            this.pixel = 1 / Math.min(this.scale.x, this.scale.y);
            this.boardTransform(ctx);
            PAINTERS[this.themeName](ctx, this, seeded(this.themeName + this.columns));
            if (this.wallCells.length) this.paintWalls(ctx);

            ctx.setTransform(1, 0, 0, 1, 0, 0);
            const { width, height } = canvas;
            const vignette = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * .32,
                width / 2, height / 2, Math.hypot(width, height) * .58);
            vignette.addColorStop(0, '#00000000');
            vignette.addColorStop(1, this.theme.block ? '#2a3d2430' : this.themeName === 'lava' ? '#3a0a0070' : '#00000066');
            ctx.fillStyle = vignette;
            ctx.fillRect(0, 0, width, height);
        }

        paintWalls(ctx) {
            const style = this.theme.wall;
            const { down, up } = this;
            const lift = this.theme.block ? 0 : .16;
            const walls = new Set(this.wallCells.map(({ x, y }) => x + ',' + y));
            const isWall = (x, y) => walls.has(x + ',' + y);
            const cells = [...this.wallCells].sort((a, b) => (a.x * down.x + a.y * down.y) - (b.x * down.x + b.y * down.y));
            const random = seeded('walls' + this.themeName);
            const sides = [[0, -1], [1, 0], [0, 1], [-1, 0]];

            ctx.fillStyle = '#00000045';
            for (const { x, y } of cells) ctx.fillRect(x + this.shadowOffset.x * 1.6, y + this.shadowOffset.y * 1.6, 1, 1);

            for (const { x, y } of cells) {
                ctx.fillStyle = style.side;
                ctx.fillRect(x - .005, y - .005, 1.01, 1.01);
                const tx = x + up.x * lift;
                const ty = y + up.y * lift;
                ctx.fillStyle = style.top;
                ctx.fillRect(tx - .005, ty - .005, 1.01, 1.01);
                this.wallDetail(ctx, style.detail, tx, ty, random);

                for (const [dx, dy] of sides) {
                    if (isWall(x + dx, y + dy)) continue;
                    const facing = dx * up.x + dy * up.y;
                    const x1 = tx + (dx === 1 ? 1 : 0);
                    const y1 = ty + (dy === 1 ? 1 : 0);
                    const x2 = dx === 0 ? x1 + 1 : x1;
                    const y2 = dy === 0 ? y1 + 1 : y1;
                    if (style.glow) {
                        ctx.strokeStyle = alpha(style.edge, .22);
                        ctx.lineWidth = .2;
                        ctx.beginPath();
                        ctx.moveTo(x1, y1);
                        ctx.lineTo(x2, y2);
                        ctx.stroke();
                    }
                    ctx.strokeStyle = facing > 0 ? style.edge : facing < 0 ? '#00000055' : alpha(style.edge, style.glow ? .8 : .35);
                    ctx.lineWidth = style.glow ? .06 : .08;
                    ctx.beginPath();
                    ctx.moveTo(x1, y1);
                    ctx.lineTo(x2, y2);
                    ctx.stroke();
                }
            }
        }

        wallDetail(ctx, detail, x, y, random) {
            if (detail === 'circuit') {
                ctx.strokeStyle = '#38ffd226';
                ctx.lineWidth = .04;
                ctx.strokeRect(x + .22, y + .22, .56, .56);
                ctx.fillStyle = '#38ffd255';
                ctx.fillRect(x + .46, y + .46, .08, .08);
            } else if (detail === 'stone') {
                for (let i = 0; i < 4; i++) {
                    ctx.fillStyle = random() > .5 ? '#ffffff18' : '#00000020';
                    ctx.beginPath();
                    ctx.arc(x + .15 + random() * .7, y + .15 + random() * .7, .04 + random() * .06, 0, TAU);
                    ctx.fill();
                }
                if (random() > .55) {
                    ctx.fillStyle = '#6f9a3acc';
                    ctx.beginPath();
                    ctx.ellipse(x + .2 + random() * .6, y + .2 + random() * .6, .16, .09, random() * 3, 0, TAU);
                    ctx.fill();
                }
            } else if (detail === 'candy') {
                ctx.save();
                ctx.beginPath();
                ctx.rect(x, y, 1, 1);
                ctx.clip();
                ctx.strokeStyle = '#ffffff70';
                ctx.lineWidth = .16;
                for (let k = -1; k <= 1; k++) {
                    ctx.beginPath();
                    ctx.moveTo(x + k * .66 - .2, y + 1.2);
                    ctx.lineTo(x + k * .66 + 1.2, y - .2);
                    ctx.stroke();
                }
                ctx.restore();
            } else if (detail === 'pixel') {
                ctx.fillStyle = '#556d4a';
                ctx.fillRect(x + .2, y + .2, .6, .6);
                ctx.fillStyle = '#2c3f27';
                ctx.fillRect(x + .34, y + .34, .32, .32);
            } else if (detail === 'coral') {
                for (let i = 0; i < 3; i++) {
                    ctx.fillStyle = random() > .4 ? '#ff9f8a88' : '#ffe4a088';
                    ctx.beginPath();
                    ctx.arc(x + .15 + random() * .7, y + .15 + random() * .7, .05 + random() * .05, 0, TAU);
                    ctx.fill();
                }
            } else if (detail === 'magma') {
                ctx.strokeStyle = '#ff7a2a99';
                ctx.lineWidth = .05;
                ctx.beginPath();
                ctx.moveTo(x + random() * .3, y + random());
                ctx.lineTo(x + .35 + random() * .3, y + random());
                ctx.lineTo(x + .7 + random() * .3, y + random());
                ctx.stroke();
            }
        }

        drawAmbient(ctx, dt, time, reduced) {
            const kind = this.theme.ambient;
            if (!kind) return;
            const { width, height } = this.canvas;
            const unit = Math.min(this.scale.x, this.scale.y);
            const random = Math.random;
            if (!this.ambient.length) {
                const count = { motes: 18, clouds: 3, twinkle: 18, bubbles: 14, embers: 22 }[kind];
                for (let i = 0; i < count; i++) {
                    this.ambient.push({ x: random(), y: random(), speed: .3 + random() * .7, phase: random() * TAU, size: random() });
                }
            }
            const move = reduced ? 0 : dt / 1000;
            ctx.save();
            for (const item of this.ambient) {
                item.phase += move * (1 + item.speed);
                if (kind === 'motes') {
                    item.y -= move * .012 * item.speed;
                    item.x += Math.sin(item.phase * .5) * move * .004;
                    if (item.y < -.02) item.y = 1.02;
                    ctx.globalAlpha = .25 + Math.sin(item.phase) * .2;
                    ctx.fillStyle = item.size > .6 ? '#38ffd2' : '#cef65c';
                    const size = (1.2 + item.size * 1.8) * unit / 22;
                    ctx.fillRect(item.x * width, item.y * height, size, size);
                } else if (kind === 'clouds') {
                    item.x += move * .006 * item.speed;
                    if (item.x > 1.4) item.x = -.4;
                    const radius = (4 + item.size * 4) * unit;
                    const cloud = ctx.createRadialGradient(item.x * width, item.y * height, 0, item.x * width, item.y * height, radius);
                    cloud.addColorStop(0, '#0a1a0626');
                    cloud.addColorStop(1, '#0a1a0600');
                    ctx.globalAlpha = 1;
                    ctx.fillStyle = cloud;
                    ctx.fillRect(item.x * width - radius, item.y * height - radius, radius * 2, radius * 2);
                } else if (kind === 'twinkle') {
                    const glow = Math.max(0, Math.sin(item.phase * .8));
                    ctx.globalAlpha = glow * .55;
                    ctx.strokeStyle = item.size > .5 ? '#ffe3f4' : '#d8d2ff';
                    ctx.lineWidth = Math.max(1, unit / 26);
                    const size = (.12 + item.size * .16) * unit * (.6 + glow * .4);
                    const x = item.x * width;
                    const y = item.y * height;
                    ctx.beginPath();
                    ctx.moveTo(x - size, y); ctx.lineTo(x + size, y);
                    ctx.moveTo(x, y - size); ctx.lineTo(x, y + size);
                    ctx.stroke();
                } else if (kind === 'bubbles') {
                    item.y -= move * .05 * item.speed;
                    if (item.y < -.03) { item.y = 1.03; item.x = random(); }
                    const x = (item.x + Math.sin(item.phase) * .006) * width;
                    const radius = (.05 + item.size * .1) * unit;
                    ctx.globalAlpha = .45;
                    ctx.strokeStyle = '#bff4ff';
                    ctx.lineWidth = Math.max(1, unit / 30);
                    ctx.beginPath();
                    ctx.arc(x, item.y * height, radius, 0, TAU);
                    ctx.stroke();
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(x - radius * .45, item.y * height - radius * .5, radius * .3, radius * .3);
                } else if (kind === 'embers') {
                    item.y -= move * .045 * item.speed;
                    item.x += Math.sin(item.phase * .7) * move * .01;
                    if (item.y < -.02) { item.y = 1.02; item.x = random(); }
                    ctx.globalAlpha = .35 + Math.sin(item.phase * 3) * .25;
                    ctx.fillStyle = item.size > .5 ? '#ffb347' : '#ff5a1a';
                    const size = (1 + item.size * 2.2) * unit / 22;
                    ctx.fillRect(item.x * width, item.y * height, size, size);
                }
            }
            if (kind === 'motes' && !reduced) {
                // A slow scan line sweeps the neon arena.
                const sweep = (time / 7000) % 1;
                const y = sweep * (height + 120) - 60;
                const band = ctx.createLinearGradient(0, y - 60, 0, y + 60);
                band.addColorStop(0, '#38ffd200');
                band.addColorStop(.5, '#38ffd20d');
                band.addColorStop(1, '#38ffd200');
                ctx.globalAlpha = 1;
                ctx.fillStyle = band;
                ctx.fillRect(0, y - 60, width, 120);
            }
            ctx.restore();
        }

        // ----- Snake geometry -----

        snakePoints(run, t) {
            const { segments, previous } = run;
            const wraps = SnakeEngine.MODES[run.mode]?.wraps;
            const lerp = (from, to) => {
                let dx = to.x - from.x;
                let dy = to.y - from.y;
                if (wraps && Math.abs(dx) > 1) dx -= Math.sign(dx) * this.columns;
                if (wraps && Math.abs(dy) > 1) dy -= Math.sign(dy) * this.rows;
                return { x: from.x + dx * t, y: from.y + dy * t };
            };
            const raw = [lerp(previous[0] || segments[0], segments[0])];
            for (let i = 1; i < segments.length; i++) raw.push(segments[i]);
            raw.push(lerp(previous[previous.length - 1] || segments[segments.length - 1], segments[segments.length - 1]));

            // Unwrap so the body is one continuous line, then draw shifted copies across open edges.
            const points = [{ x: raw[0].x + .5, y: raw[0].y + .5 }];
            for (let i = 1; i < raw.length; i++) {
                let dx = raw[i].x - raw[i - 1].x;
                let dy = raw[i].y - raw[i - 1].y;
                if (Math.abs(dx) > 1.5) dx -= Math.sign(dx) * this.columns;
                if (Math.abs(dy) > 1.5) dy -= Math.sign(dy) * this.rows;
                const last = points[points.length - 1];
                points.push({ x: last.x + dx, y: last.y + dy });
            }
            return points;
        }

        geometry(points) {
            const pieces = [];
            let total = 0;
            for (let i = 0; i < points.length - 1; i++) {
                const a = points[i];
                const b = points[i + 1];
                const length = Math.hypot(b.x - a.x, b.y - a.y);
                if (length < 1e-4) continue;
                pieces.push({ a, b, start: total, length });
                total += length;
            }
            return { pieces, total };
        }

        pointAt(geometry, u) {
            const { pieces } = geometry;
            if (!pieces.length) return null;
            let piece = pieces[pieces.length - 1];
            for (const item of pieces) {
                if (u <= item.start + item.length) { piece = item; break; }
            }
            const f = Math.max(0, Math.min(1, (u - piece.start) / piece.length));
            return {
                x: piece.a.x + (piece.b.x - piece.a.x) * f,
                y: piece.a.y + (piece.b.y - piece.a.y) * f,
                angle: Math.atan2(piece.a.y - piece.b.y, piece.a.x - piece.b.x)
            };
        }

        // Splits the path at band boundaries and through the tapering tail.
        slices(geometry) {
            const { pieces, total } = geometry;
            const taper = Math.min(3.2, total * .6);
            const taperStart = total - taper;
            const slices = [];
            for (const piece of pieces) {
                const cuts = [piece.start, piece.start + piece.length];
                for (let u = Math.ceil(piece.start); u < piece.start + piece.length; u++) cuts.push(u);
                for (let u = taperStart; u < piece.start + piece.length; u += .2) if (u > piece.start) cuts.push(u);
                cuts.sort((a, b) => a - b);
                for (let i = 0; i < cuts.length - 1; i++) {
                    const u0 = cuts[i];
                    const u1 = cuts[i + 1];
                    if (u1 - u0 < 1e-4) continue;
                    const f0 = (u0 - piece.start) / piece.length;
                    const f1 = (u1 - piece.start) / piece.length;
                    const mid = (u0 + u1) / 2;
                    slices.push({
                        x0: piece.a.x + (piece.b.x - piece.a.x) * f0, y0: piece.a.y + (piece.b.y - piece.a.y) * f0,
                        x1: piece.a.x + (piece.b.x - piece.a.x) * f1, y1: piece.a.y + (piece.b.y - piece.a.y) * f1,
                        band: Math.floor(mid),
                        width: mid <= taperStart ? 1 : 1 - .58 * Math.pow(Math.min(1, (mid - taperStart) / taper), 1.4)
                    });
                }
            }
            return slices;
        }

        copies(points) {
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            for (const { x, y } of points) {
                minX = Math.min(minX, x); maxX = Math.max(maxX, x);
                minY = Math.min(minY, y); maxY = Math.max(maxY, y);
            }
            // Only copies that reach into the board, allowing for the body's half width.
            const margin = .45;
            const range = (low, high, size) => {
                const shifts = [];
                const first = Math.floor((-margin - high) / size) + 1;
                const last = Math.ceil((size + margin - low) / size) - 1;
                for (let k = first; k <= last; k++) shifts.push(k * size);
                return shifts;
            };
            const offsets = [];
            for (const dx of range(minX, maxX, this.columns)) for (const dy of range(minY, maxY, this.rows)) offsets.push({ x: dx, y: dy });
            return offsets;
        }

        strokeSlices(ctx, slices, offsets, widthFor, color, shift = { x: 0, y: 0 }) {
            const buckets = new Map();
            for (const slice of slices) {
                const width = Math.round(widthFor(slice) * 50) / 50;
                if (!buckets.has(width)) buckets.set(width, []);
                buckets.get(width).push(slice);
            }
            ctx.strokeStyle = color;
            for (const [width, group] of buckets) {
                ctx.lineWidth = width;
                ctx.beginPath();
                for (const offset of offsets) {
                    const ox = offset.x + shift.x;
                    const oy = offset.y + shift.y;
                    for (const slice of group) {
                        ctx.moveTo(slice.x0 + ox, slice.y0 + oy);
                        ctx.lineTo(slice.x1 + ox, slice.y1 + oy);
                    }
                }
                ctx.stroke();
            }
        }

        bandColor(band) {
            return this.palette[((band % this.palette.length) + this.palette.length) % this.palette.length];
        }

        drawSnake(run, t, time, effects) {
            const { ctx, theme } = this;
            if (theme.block) {
                this.drawBlockSnake(run, effects);
                return;
            }
            const points = this.snakePoints(run, t);
            const geometry = this.geometry(points);
            const slices = this.slices(geometry);
            const offsets = this.copies(points);
            const dead = effects.dead;
            const deadAge = dead ? time - effects.deadSince : 0;

            if (dead && !effects.reduced && deadAge > 420 && !this.burstDone) {
                this.burstDone = true;
                this.burstSnake(geometry, offsets);
            }
            const hideBody = dead && this.burstDone;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';

            if (!hideBody) {
                this.strokeSlices(ctx, slices, offsets, slice => BODY * slice.width, '#00000040', this.shadowOffset);
                if (theme.glow) {
                    ctx.globalAlpha = .16 + Math.sin(time / 260) * .04;
                    this.strokeSlices(ctx, slices, offsets, slice => BODY * 1.9 * slice.width, theme.glow);
                    ctx.globalAlpha = 1;
                }
                this.strokeSlices(ctx, slices, offsets, slice => BODY * slice.width + .1, theme.outline);

                // Bands from tail to head so each scale overlaps the one behind it.
                for (let i = slices.length - 1; i >= 0; i--) {
                    const slice = slices[i];
                    ctx.strokeStyle = this.bandColor(slice.band);
                    ctx.lineWidth = BODY * slice.width;
                    ctx.beginPath();
                    for (const offset of offsets) {
                        ctx.moveTo(slice.x0 + offset.x, slice.y0 + offset.y);
                        ctx.lineTo(slice.x1 + offset.x, slice.y1 + offset.y);
                    }
                    ctx.stroke();
                }
                this.drawMeals(run, geometry, offsets, t);
                this.drawPattern(geometry, offsets, time);
                ctx.globalAlpha = .32;
                this.strokeSlices(ctx, slices, offsets, slice => BODY * .3 * slice.width, theme.shine, this.lightOffset);
                ctx.globalAlpha = 1;

                if (dead && !effects.reduced && Math.floor(deadAge / 90) % 2 === 0) {
                    ctx.globalAlpha = .45;
                    this.strokeSlices(ctx, slices, offsets, slice => BODY * slice.width + .1, '#ffffff');
                    ctx.globalAlpha = 1;
                }
            }

            const head = points[0];
            const vector = DIRECTIONS[run.direction] || DIRECTIONS.right;
            const dirAngle = Math.atan2(vector.y, vector.x);
            let angle = dirAngle;
            if (points.length > 2 && t < .45 && !effects.reduced && !dead) {
                const previousAngle = Math.atan2(points[1].y - points[2].y, points[1].x - points[2].x);
                let delta = dirAngle - previousAngle;
                delta = Math.atan2(Math.sin(delta), Math.cos(delta));
                const blend = Math.min(1, t / .45);
                angle = previousAngle + delta * (1 - Math.pow(1 - blend, 3));
            }
            for (const offset of offsets) this.drawHead(head.x + offset.x, head.y + offset.y, angle, run, time, effects);
        }

        drawPattern(geometry, offsets, time) {
            const { ctx, theme } = this;
            const { total } = geometry;
            const limit = total - 1.1;
            if (limit <= 0 || theme.pattern === 'none') return;

            if (theme.pattern === 'stripe' || theme.pattern === 'cracks') {
                const color = theme.patternColor;
                const pulse = theme.pattern === 'cracks' ? .55 + Math.sin(time / 210) * .2 : .5;
                ctx.save();
                ctx.setLineDash(theme.pattern === 'cracks' ? [.22, .16, .08, .3] : [.44, .56]);
                ctx.lineDashOffset = 0;
                for (const [width, opacity] of [[BODY * .34, pulse * .3], [BODY * .13, pulse + .2]]) {
                    ctx.globalAlpha = Math.min(1, opacity);
                    ctx.strokeStyle = color;
                    ctx.lineWidth = width;
                    ctx.beginPath();
                    for (const offset of offsets) {
                        let started = false;
                        for (const piece of geometry.pieces) {
                            if (piece.start > limit) break;
                            const end = Math.min(1, (limit - piece.start) / piece.length);
                            if (!started) { ctx.moveTo(piece.a.x + offset.x, piece.a.y + offset.y); started = true; }
                            ctx.lineTo(piece.a.x + (piece.b.x - piece.a.x) * end + offset.x, piece.a.y + (piece.b.y - piece.a.y) * end + offset.y);
                        }
                    }
                    ctx.stroke();
                }
                ctx.restore();
                return;
            }

            ctx.save();
            for (let u = .55; u < limit; u += 1) {
                const point = this.pointAt(geometry, u);
                if (!point) break;
                const band = Math.floor(u);
                for (const offset of offsets) {
                    ctx.save();
                    ctx.translate(point.x + offset.x, point.y + offset.y);
                    ctx.rotate(point.angle);
                    if (theme.pattern === 'diamond') {
                        ctx.fillStyle = alpha(theme.patternColor, .6);
                        ctx.beginPath();
                        ctx.moveTo(-.22, 0); ctx.lineTo(0, -.2); ctx.lineTo(.22, 0); ctx.lineTo(0, .2);
                        ctx.closePath();
                        ctx.fill();
                        ctx.fillStyle = alpha(theme.shine, .45);
                        ctx.beginPath();
                        ctx.arc(0, 0, .06, 0, TAU);
                        ctx.fill();
                    } else if (theme.pattern === 'dots') {
                        ctx.fillStyle = alpha(theme.patternColor, .7);
                        ctx.beginPath();
                        ctx.arc(0, band % 2 ? .13 : -.13, .085, 0, TAU);
                        ctx.fill();
                    } else if (theme.pattern === 'bands') {
                        ctx.strokeStyle = alpha(theme.patternColor, .7);
                        ctx.lineWidth = .13;
                        ctx.lineCap = 'round';
                        ctx.beginPath();
                        ctx.moveTo(0, -.3);
                        ctx.lineTo(0, .3);
                        ctx.stroke();
                    }
                    ctx.restore();
                }
            }
            ctx.restore();
        }

        drawMeals(run, geometry, offsets, t) {
            if (!Number.isFinite(run.steps)) return;
            const { ctx } = this;
            this.meals = this.meals.filter(meal => run.steps >= meal.step && run.steps - meal.step < run.segments.length - 1);
            for (const meal of this.meals) {
                const index = run.steps - meal.step;
                const u = index === 0 ? 0 : index - 1 + t;
                const point = this.pointAt(geometry, Math.min(geometry.total, u));
                if (!point) continue;
                const grow = Math.min(1, (index + t) / .6);
                const radius = BODY / 2 * (1 + .3 * grow);
                for (const offset of offsets) {
                    ctx.beginPath();
                    ctx.arc(point.x + offset.x, point.y + offset.y, radius + .05, 0, TAU);
                    ctx.fillStyle = this.theme.outline;
                    ctx.fill();
                    ctx.beginPath();
                    ctx.arc(point.x + offset.x, point.y + offset.y, radius, 0, TAU);
                    ctx.fillStyle = this.bandColor(Math.floor(u));
                    ctx.fill();
                    ctx.beginPath();
                    ctx.arc(point.x + offset.x + this.lightOffset.x, point.y + offset.y + this.lightOffset.y, radius * .45, 0, TAU);
                    ctx.fillStyle = alpha(this.theme.shine, .3);
                    ctx.fill();
                }
            }
        }

        drawHead(x, y, angle, run, time, effects) {
            const { ctx, theme } = this;
            const dead = effects.dead;
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(angle);

            ctx.fillStyle = '#00000040';
            ctx.beginPath();
            const sx = this.shadowOffset.x * Math.cos(-angle) - this.shadowOffset.y * Math.sin(-angle);
            const sy = this.shadowOffset.x * Math.sin(-angle) + this.shadowOffset.y * Math.cos(-angle);
            ctx.ellipse(.05 + sx, sy, .5, .44, 0, 0, TAU);
            ctx.fill();

            if (theme.glow) {
                ctx.fillStyle = alpha(theme.glow, .16);
                ctx.beginPath();
                ctx.ellipse(.05, 0, .8, .72, 0, 0, TAU);
                ctx.fill();
            }
            ctx.fillStyle = theme.outline;
            ctx.beginPath();
            ctx.ellipse(.05, 0, .54, .47, 0, 0, TAU);
            ctx.fill();
            const lx = this.lightOffset.x * Math.cos(-angle) - this.lightOffset.y * Math.sin(-angle);
            const ly = this.lightOffset.x * Math.sin(-angle) + this.lightOffset.y * Math.cos(-angle);
            const fill = ctx.createRadialGradient(.05 + lx * 3, ly * 3, .05, .05, 0, .55);
            fill.addColorStop(0, mix(this.headColor, '#ffffff', .25));
            fill.addColorStop(.7, this.headColor);
            fill.addColorStop(1, mix(this.headColor, '#000000', .25));
            ctx.fillStyle = fill;
            ctx.beginPath();
            ctx.ellipse(.05, 0, .49, .42, 0, 0, TAU);
            ctx.fill();

            // Nostrils
            ctx.fillStyle = alpha(theme.outline, .7);
            for (const side of [-1, 1]) {
                ctx.beginPath();
                ctx.ellipse(.42, side * .1, .035, .025, 0, 0, TAU);
                ctx.fill();
            }

            const target = run.bonus || effects.fruit;
            const near = target && !dead ? Math.hypot(target.x + .5 - x, target.y + .5 - y) : 99;
            const ahead = target ? Math.cos(Math.atan2(target.y + .5 - y, target.x + .5 - x) - angle) : 0;
            const sinceMeal = time - (this.lastMeal ?? -1e9);
            let mouth = near < 2.6 && ahead > .6 ? 1 - near / 2.6 : 0;
            if (sinceMeal < 220) mouth = Math.max(0, 1 - sinceMeal / 110) * .9;
            if (mouth > .05 || dead) {
                ctx.fillStyle = '#3a0d14';
                ctx.beginPath();
                ctx.ellipse(.43, 0, .07 + mouth * .06, dead ? .07 : .06 + mouth * .14, 0, 0, TAU);
                ctx.fill();
            }

            if (!effects.reduced && !dead && time > this.tongueAt) {
                const flick = (time - this.tongueAt) / 300;
                if (flick >= 1) {
                    this.tongueAt = time + (near < 3.5 ? 500 : 1500 + Math.random() * 2200);
                } else {
                    const length = Math.sin(flick * Math.PI) * .38;
                    ctx.strokeStyle = theme.tongue;
                    ctx.lineWidth = .055;
                    ctx.lineCap = 'round';
                    ctx.beginPath();
                    ctx.moveTo(.46, 0);
                    ctx.lineTo(.46 + length, 0);
                    ctx.lineTo(.46 + length + .1, -.07);
                    ctx.moveTo(.46 + length, 0);
                    ctx.lineTo(.46 + length + .1, .07);
                    ctx.stroke();
                }
            }

            if (this.face && !theme.block) {
                ctx.restore();
                this.drawText(this.face, x, y, .6, null, '600 .62px system-ui, sans-serif');
                return;
            }

            let lookX = 0;
            let lookY = 0;
            if (target && !dead) {
                const world = Math.atan2(target.y + .5 - y, target.x + .5 - x) - angle;
                lookX = Math.cos(world) * .045;
                lookY = Math.sin(world) * .045;
            }
            if (!effects.reduced && time > this.blinkAt + 140) this.blinkAt = time + 2200 + Math.random() * 3200;
            const blinking = !effects.reduced && time > this.blinkAt && time < this.blinkAt + 140;

            for (const side of [-1, 1]) {
                const ex = .1;
                const ey = side * .22;
                if (dead) {
                    ctx.strokeStyle = theme.pupil === '#ffcf4a' ? '#ffcf4a' : '#1b0b0b';
                    ctx.lineWidth = .06;
                    ctx.lineCap = 'round';
                    ctx.beginPath();
                    ctx.moveTo(ex - .09, ey - .09); ctx.lineTo(ex + .09, ey + .09);
                    ctx.moveTo(ex + .09, ey - .09); ctx.lineTo(ex - .09, ey + .09);
                    ctx.stroke();
                    continue;
                }
                ctx.fillStyle = theme.outline;
                ctx.beginPath();
                ctx.ellipse(ex, ey, .165, blinking ? .05 : .165, 0, 0, TAU);
                ctx.fill();
                ctx.fillStyle = theme.sclera;
                ctx.beginPath();
                ctx.ellipse(ex, ey, .135, blinking ? .025 : .135, 0, 0, TAU);
                ctx.fill();
                if (blinking) continue;
                ctx.fillStyle = theme.pupil;
                ctx.beginPath();
                ctx.ellipse(ex + lookX + .02, ey + lookY, .07, .085, 0, 0, TAU);
                ctx.fill();
                ctx.fillStyle = '#ffffffe0';
                ctx.beginPath();
                ctx.arc(ex + lookX - .01, ey + lookY - .035, .028, 0, TAU);
                ctx.fill();
            }
            ctx.restore();
        }

        drawBlockSnake(run, effects) {
            const { ctx, theme } = this;
            const dead = effects.dead;
            run.segments.forEach((cell, index) => {
                ctx.fillStyle = index ? this.bandColor(index) : this.headColor;
                ctx.fillRect(cell.x + .06, cell.y + .06, .88, .88);
                ctx.fillStyle = '#ffffff14';
                ctx.fillRect(cell.x + .2, cell.y + .2, .6, .6);
            });
            const head = run.segments[0];
            const vector = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[run.direction] || [1, 0];
            ctx.fillStyle = dead ? '#9cac69' : theme.pupil;
            const across = [vector[1], vector[0]];
            for (const side of [-1, 1]) {
                const ex = head.x + .5 + vector[0] * .16 + across[0] * side * .2;
                const ey = head.y + .5 + vector[1] * .16 + across[1] * side * .2;
                ctx.fillRect(ex - .08, ey - .08, .16, .16);
            }
        }

        // ----- Fruit -----

        drawFruit(fruit, time, reduced) {
            const { ctx, theme } = this;
            if (fruit !== this.seenFruit) {
                this.seenFruit = fruit;
                this.fruitBorn = time;
            }
            const age = (time - this.fruitBorn) / 300;
            const pop = reduced || theme.block ? 1 : age >= 1 ? 1 : Math.max(0, easeOutBack(Math.min(1, age)));
            const bob = reduced || theme.block ? 0 : Math.sin(time / 320 + fruit.x) * .06;
            const cx = fruit.x + .5;
            const cy = fruit.y + .5;

            if (!theme.block) {
                ctx.fillStyle = '#00000038';
                ctx.beginPath();
                ctx.ellipse(cx + this.shadowOffset.x, cy + this.shadowOffset.y, .34 * pop * (1 - bob), .2 * pop * (1 - bob), Math.atan2(this.right.y, this.right.x), 0, TAU);
                ctx.fill();
            }
            if (theme.fruitGlow) {
                const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, .95);
                glow.addColorStop(0, alpha(JUICE[fruit.kind] || JUICE.apple, .32 + Math.sin(time / 300) * .06));
                glow.addColorStop(1, alpha(JUICE[fruit.kind] || JUICE.apple, 0));
                ctx.fillStyle = glow;
                ctx.fillRect(cx - 1, cy - 1, 2, 2);
            }
            const size = 1.85 * pop;
            this.drawUpright(this.fruitSprite(fruit.kind), cx + this.up.x * bob, cy + this.up.y * bob, size);
        }

        drawUpright(image, x, y, size) {
            const { ctx } = this;
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(this.textAngle);
            ctx.drawImage(image, -size / 2, -size / 2, size, size);
            ctx.restore();
        }

        drawBonus(bonus, progress, time, reduced) {
            const { ctx, theme } = this;
            if (bonus !== this.seenBonus) {
                this.seenBonus = bonus;
                this.bonusBorn = time;
            }
            const cx = bonus.x + .5;
            const cy = bonus.y + .5;
            const left = Math.max(0, (bonus.ttl - progress) / bonus.life);
            const age = (time - this.bonusBorn) / 380;
            const pop = reduced || theme.block ? 1 : age >= 1 ? 1 : Math.max(0, easeOutBack(Math.min(1, age)));
            const warning = left < .28 && Math.floor(time / 120) % 2 === 0;

            if (!theme.block && !reduced) {
                ctx.save();
                ctx.translate(cx, cy);
                ctx.rotate(time / 1400);
                ctx.fillStyle = '#ffe27a30';
                for (let i = 0; i < 8; i++) {
                    ctx.rotate(TAU / 8);
                    ctx.beginPath();
                    ctx.moveTo(0, 0);
                    ctx.lineTo(1.05 * pop, -.13);
                    ctx.lineTo(1.05 * pop, .13);
                    ctx.closePath();
                    ctx.fill();
                }
                ctx.restore();
            }
            ctx.lineCap = 'round';
            ctx.lineWidth = .08;
            ctx.strokeStyle = theme.block ? '#2a3d2440' : '#00000050';
            ctx.beginPath();
            ctx.arc(cx, cy, .66, 0, TAU);
            ctx.stroke();
            ctx.strokeStyle = theme.block ? '#2a3d24' : warning ? '#ff8a5c' : '#ffd23a';
            ctx.beginPath();
            const start = Math.atan2(this.up.y, this.up.x);
            ctx.arc(cx, cy, .66, start, start + TAU * left);
            ctx.stroke();
            if (warning && !reduced) return;

            const bob = reduced || theme.block ? 0 : Math.sin(time / 220) * .07;
            const pulse = reduced || theme.block ? 1 : 1 + Math.sin(time / 160) * .05;
            this.drawUpright(this.fruitSprite('golden'), cx + this.up.x * bob, cy + this.up.y * bob, 1.55 * pop * pulse);
            if (!reduced && !theme.block && Math.sin(time / 90) > .7) {
                this.spawn({ x: cx + (Math.random() - .5) * .9, y: cy + (Math.random() - .5) * .9, type: 'spark', color: '#fff3b0', size: .12, life: 420, vx: 0, vy: 0, gravity: -.2 });
            }
        }

        // ----- Effects -----

        spawn(particle) {
            if (this.particles.length > 420) this.particles.shift();
            this.particles.push({ age: 0, spin: 0, rotation: Math.random() * TAU, gravity: 0, drag: 1.8, ...particle });
        }

        burst(x, y, color, count, speed, options = {}) {
            for (let i = 0; i < count; i++) {
                const angle = Math.random() * TAU;
                const velocity = speed * (.35 + Math.random() * .65);
                this.spawn({
                    x, y, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity, color,
                    size: (options.size ?? .12) * (.6 + Math.random() * .7), life: (options.life ?? 600) * (.7 + Math.random() * .5),
                    type: options.type ?? 'dot', gravity: options.gravity ?? 2.2, spin: (Math.random() - .5) * 10
                });
            }
        }

        fruitEaten(fruit, time, points, step) {
            this.lastMeal = time;
            if (Number.isFinite(step)) this.meals.push({ x: fruit.x, y: fruit.y, step });
            const x = fruit.x + .5;
            const y = fruit.y + .5;
            if (this.theme.block) {
                this.burst(x, y, '#2a3d24', 8, 4, { type: 'chunk', size: .18, gravity: 0, life: 360 });
                this.addText('+' + points, x, y, '#223721', .62);
                return;
            }
            const juice = JUICE[fruit.kind] || JUICE.apple;
            this.burst(x, y, juice, 16, 5.2, { size: .13 });
            this.burst(x, y, '#ffffff', 5, 3.5, { type: 'spark', size: .16, gravity: 0, life: 450 });
            this.spawn({ x, y, type: 'ring', color: juice, size: .3, life: 420, vx: 0, vy: 0 });
            this.addText('+' + points, x, y, this.theme.accent, .62);
        }

        bonusEaten(bonus, time, points) {
            this.lastMeal = time;
            const x = bonus.x + .5;
            const y = bonus.y + .5;
            const gold = this.theme.block ? '#2a3d24' : '#ffd23a';
            this.burst(x, y, gold, this.theme.block ? 10 : 26, 6.5, { type: this.theme.block ? 'chunk' : 'spark', size: .2, gravity: .4, life: 760 });
            if (!this.theme.block) {
                this.burst(x, y, '#fff6cf', 10, 4, { size: .1 });
                this.spawn({ x, y, type: 'ring', color: gold, size: .4, life: 560, vx: 0, vy: 0 });
                this.spawn({ x, y, type: 'ring', color: '#ffffff', size: .2, life: 380, vx: 0, vy: 0 });
            }
            this.addText('+' + points, x, y, gold, .9);
            this.kick(5, 220);
        }

        bonusExpired(bonus) {
            const x = bonus.x + .5;
            const y = bonus.y + .5;
            this.burst(x, y, this.theme.block ? '#2a3d24' : '#ffe9a3', 10, 2.4, { size: .1, gravity: -.6, life: 520 });
        }

        burstSnake(geometry, offsets) {
            for (let u = .6; u < geometry.total; u += .5) {
                const point = this.pointAt(geometry, u);
                for (const offset of offsets) {
                    if (point) this.burst(point.x + offset.x, point.y + offset.y, this.bandColor(Math.floor(u)), 3, 4.5, { size: .2, life: 900, gravity: 3 });
                }
            }
        }

        crash(collision, time, reduced) {
            this.burstDone = false;
            if (reduced) return;
            this.kick(this.theme.block ? 3 : 9, 380);
            this.flash = { born: time, life: 220, color: this.theme.block ? '#2a3d24' : '#ffffff' };
            if (collision) {
                const x = Math.min(this.columns - .5, Math.max(.5, collision.x + .5));
                const y = Math.min(this.rows - .5, Math.max(.5, collision.y + .5));
                this.spawn({ x, y, type: 'ring', color: this.theme.impact, size: .35, life: 520, vx: 0, vy: 0 });
                this.burst(x, y, this.theme.impact, this.theme.block ? 6 : 14, 5, { type: this.theme.block ? 'chunk' : 'spark', size: .16, gravity: 0, life: 480 });
            }
        }

        celebrate(time, reduced) {
            if (reduced) return;
            const colors = this.theme.block ? ['#2a3d24'] : ['#ffd23a', '#ff6b8b', '#6ee7ff', '#b4ff3a', '#c9a8ff', '#ffffff'];
            for (let i = 0; i < 110; i++) {
                const across = Math.random() * (this.portrait ? this.rows : this.columns);
                const start = this.portrait ? { x: this.columns + .5, y: across } : { x: across, y: -.5 };
                this.spawn({
                    ...start, vx: this.down.x * (2 + Math.random() * 4) + (Math.random() - .5) * 2 * this.right.x,
                    vy: this.down.y * (2 + Math.random() * 4) + (Math.random() - .5) * 2 * this.right.y,
                    color: colors[i % colors.length], size: .2 + Math.random() * .12, life: 1600 + Math.random() * 1200,
                    type: this.theme.block ? 'chunk' : 'confetti', gravity: 1.2, drag: .6, spin: (Math.random() - .5) * 14
                });
            }
        }

        kick(amount, life) {
            this.shake = { born: this.lastTime, life, amount };
        }

        addText(text, x, y, color, size = .62) {
            this.texts.push({ text, x, y, color, size, age: 0, life: 760 });
        }

        callout(text, color) {
            this.texts.push({ text, x: this.columns / 2, y: this.rows / 2, color: color || this.theme.accent, size: 1.5, age: 0, life: 1100, banner: true });
        }

        drawText(text, x, y, size, color, font) {
            const { ctx } = this;
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(this.textAngle);
            ctx.font = font || `900 italic ${size}px "Barlow Condensed", Impact, "Arial Narrow", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            if (color) {
                ctx.lineWidth = size * .16;
                ctx.lineJoin = 'round';
                ctx.strokeStyle = this.theme.block ? '#c6d18f' : '#06100dcc';
                ctx.strokeText(text, 0, 0);
                ctx.fillStyle = color;
            } else {
                ctx.fillStyle = '#000000';
            }
            ctx.fillText(text, 0, 0);
            ctx.restore();
        }

        updateEffects(dt) {
            const seconds = dt / 1000;
            this.particles = this.particles.filter(particle => {
                particle.age += dt;
                if (particle.age >= particle.life) return false;
                const drag = Math.exp(-particle.drag * seconds);
                particle.vx = particle.vx * drag + this.down.x * particle.gravity * seconds * 3;
                particle.vy = particle.vy * drag + this.down.y * particle.gravity * seconds * 3;
                particle.x += particle.vx * seconds;
                particle.y += particle.vy * seconds;
                particle.rotation += particle.spin * seconds;
                return true;
            });
            this.texts = this.texts.filter(text => (text.age += dt) < text.life);
        }

        drawParticles() {
            const { ctx } = this;
            for (const particle of this.particles) {
                const life = particle.age / particle.life;
                ctx.globalAlpha = Math.max(0, 1 - life * life);
                ctx.fillStyle = particle.color;
                ctx.strokeStyle = particle.color;
                const size = particle.size;
                if (particle.type === 'ring') {
                    ctx.lineWidth = .07 * (1 - life);
                    ctx.beginPath();
                    ctx.arc(particle.x, particle.y, size + life * 1.1, 0, TAU);
                    ctx.stroke();
                } else if (particle.type === 'spark') {
                    ctx.save();
                    ctx.translate(particle.x, particle.y);
                    ctx.rotate(particle.rotation);
                    const s = size * (1 - life * .5);
                    ctx.beginPath();
                    ctx.moveTo(0, -s); ctx.lineTo(s * .28, 0); ctx.lineTo(0, s); ctx.lineTo(-s * .28, 0);
                    ctx.moveTo(-s, 0); ctx.lineTo(0, s * .28); ctx.lineTo(s, 0); ctx.lineTo(0, -s * .28);
                    ctx.fill();
                    ctx.restore();
                } else if (particle.type === 'confetti' || particle.type === 'chunk') {
                    ctx.save();
                    ctx.translate(particle.x, particle.y);
                    ctx.rotate(particle.rotation);
                    const squash = particle.type === 'confetti' ? Math.abs(Math.cos(particle.rotation * 1.7)) : 1;
                    ctx.fillRect(-size / 2, -size * .3 * squash, size, size * .6 * squash + (particle.type === 'chunk' ? size * .4 : 0));
                    ctx.restore();
                } else {
                    ctx.beginPath();
                    ctx.arc(particle.x, particle.y, size * (1 - life * .6), 0, TAU);
                    ctx.fill();
                }
            }
            ctx.globalAlpha = 1;

            for (const text of this.texts) {
                const life = text.age / text.life;
                if (text.banner) {
                    const pop = Math.min(1, text.age / 220);
                    const scale = easeOutBack(pop);
                    ctx.globalAlpha = life > .75 ? 1 - (life - .75) / .25 : 1;
                    this.drawText(text.text, text.x, text.y, text.size * Math.max(.2, scale), text.color);
                } else {
                    const rise = life * .9;
                    ctx.globalAlpha = 1 - Math.pow(life, 3);
                    const x = Math.max(.9, Math.min(this.columns - .9, text.x + this.up.x * rise));
                    const y = Math.max(.6, Math.min(this.rows - .6, text.y + this.up.y * rise));
                    this.drawText(text.text, x, y, text.size * (life < .15 ? .6 + life / .15 * .4 : 1), text.color);
                }
            }
            ctx.globalAlpha = 1;
        }

        // ----- Frame -----

        render(run, progress = 1, time = 0, effects = {}) {
            const { ctx, canvas } = this;
            if (!canvas.width || !canvas.height) return;
            const { reduced = false, fruit = run.fruit } = effects;
            const dt = Math.max(0, Math.min(50, time - this.lastTime || 0));
            this.lastTime = time;
            this.paintBackground(run);
            this.updateEffects(dt);

            ctx.setTransform(1, 0, 0, 1, 0, 0);
            let shakeX = 0;
            let shakeY = 0;
            if (this.shake && !reduced) {
                const life = (time - this.shake.born) / this.shake.life;
                if (life >= 1) this.shake = null;
                else {
                    const force = this.shake.amount * (1 - life) * Math.min(canvas.width, canvas.height) / 480;
                    shakeX = (Math.random() - .5) * 2 * force;
                    shakeY = (Math.random() - .5) * 2 * force;
                }
            }
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(this.background, shakeX, shakeY);
            this.drawAmbient(ctx, dt, time, reduced);

            this.boardTransform(ctx, shakeX, shakeY);
            const t = reduced || this.theme.block ? 1 : progress;
            if (run.bonus) this.drawBonus(run.bonus, t, time, reduced);
            if (fruit) this.drawFruit(fruit, time, reduced);
            if (run.segments?.length) this.drawSnake(run, t, time, { ...effects, fruit });
            this.drawParticles();

            if (this.flash) {
                const life = (time - this.flash.born) / this.flash.life;
                if (life >= 1) this.flash = null;
                else {
                    ctx.setTransform(1, 0, 0, 1, 0, 0);
                    ctx.globalAlpha = .35 * (1 - life);
                    ctx.fillStyle = this.flash.color;
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    ctx.globalAlpha = 1;
                }
            }
        }

        get busy() {
            return this.particles.length > 0 || this.texts.length > 0 || Boolean(this.shake || this.flash);
        }
    }

    return { Board, THEMES };
})();
