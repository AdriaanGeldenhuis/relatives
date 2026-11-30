const SnakeRenderer = (() => {
    const { COLUMNS, ROWS, POINTS_PER_FRUIT } = SnakeEngine;
    const THEMES = {
        neon: {
            head: '#d3ff5a', body: ['#93dc3c', '#73c139', '#82d34a'], outline: '#183611',
            eyes: '#182607', shine: '#f4ffdb', fruit: '#ff7346', leaf: '#bcf551', glow: true
        },
        realistic: {
            head: '#f8d58e', body: ['#d7ae69', '#c69d5d', '#deb87a'], outline: '#3a2719',
            eyes: '#372018', shine: '#fff0bb', fruit: '#ff6258', leaf: '#dcf186', glow: false
        },
        casual: {
            head: '#c5caff', body: ['#999bff', '#8388f3', '#a1a5ff'], outline: '#313567',
            eyes: '#2c2e67', shine: '#f2edff', fruit: '#ff917e', leaf: '#d2f4aa', glow: true
        },
        classic: {
            head: '#223721', body: ['#34462c'], outline: '#283828',
            eyes: '#c4d28d', shine: '#516742', fruit: '#6e251d', leaf: '#243820', glow: false, block: true
        }
    };
    const ANGLE = { right: 0, down: Math.PI / 2, left: Math.PI, up: -Math.PI / 2 };
    const SPRITE_SIZE = 64;

    function roundedBox(ctx, x, y, width, height, radius) {
        ctx.beginPath();
        ctx.moveTo(x + radius, y);
        ctx.arcTo(x + width, y, x + width, y + height, radius);
        ctx.arcTo(x + width, y + height, x, y + height, radius);
        ctx.arcTo(x, y + height, x, y, radius);
        ctx.arcTo(x, y, x + width, y, radius);
        ctx.closePath();
        ctx.fill();
    }

    function makeSegment(color, theme, head) {
        const sprite = document.createElement('canvas');
        sprite.width = sprite.height = SPRITE_SIZE;
        const ctx = sprite.getContext('2d');
        const radius = theme.block ? 2 : (head ? 16 : 12);

        ctx.fillStyle = theme.outline;
        roundedBox(ctx, 1, 1, 62, 62, radius);
        ctx.fillStyle = color;
        roundedBox(ctx, 3, 3, 58, 56, radius);

        const light = ctx.createLinearGradient(0, 3, 0, 59);
        light.addColorStop(0, '#ffffff6a');
        light.addColorStop(.42, '#ffffff00');
        light.addColorStop(1, '#00000059');
        ctx.fillStyle = light;
        roundedBox(ctx, 3, 3, 58, 56, radius);

        if (!theme.block) {
            ctx.globalAlpha = .55;
            ctx.fillStyle = theme.shine;
            roundedBox(ctx, 13, 8, 31, 3, 1.5);
        }

        return sprite;
    }

    function makeFruit(theme) {
        const sprite = document.createElement('canvas');
        sprite.width = sprite.height = 96;
        const ctx = sprite.getContext('2d');
        ctx.translate(48, 48);

        if (theme.glow) {
            const glow = ctx.createRadialGradient(0, 3, 4, 0, 3, 42);
            glow.addColorStop(0, theme.fruit + '75');
            glow.addColorStop(1, theme.fruit + '00');
            ctx.fillStyle = glow;
            ctx.fillRect(-48, -48, 96, 96);
        }

        ctx.fillStyle = theme.fruit;
        ctx.beginPath();
        ctx.moveTo(0, -15);
        ctx.lineTo(10, -17);
        ctx.lineTo(20, -7);
        ctx.lineTo(16, 10);
        ctx.lineTo(7, 18);
        ctx.lineTo(-7, 18);
        ctx.lineTo(-16, 10);
        ctx.lineTo(-20, -7);
        ctx.lineTo(-10, -17);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#00000036';
        ctx.beginPath();
        ctx.moveTo(0, -15);
        ctx.lineTo(20, -7);
        ctx.lineTo(16, 10);
        ctx.lineTo(7, 18);
        ctx.lineTo(-4, 4);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#ffffff9e';
        ctx.beginPath();
        ctx.moveTo(-15, -6);
        ctx.lineTo(-9, -12);
        ctx.lineTo(-2, -11);
        ctx.lineTo(-9, -5);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = theme.leaf;
        ctx.beginPath();
        ctx.moveTo(0, -16);
        ctx.quadraticCurveTo(2, -29, 15, -30);
        ctx.quadraticCurveTo(13, -20, 0, -16);
        ctx.fill();
        return sprite;
    }

    function interpolate(previous, current, size, t, wraps) {
        let delta = current - previous;
        if (wraps && Math.abs(delta) > 1) delta -= Math.sign(delta) * size;
        return previous + delta * t + .5;
    }

    class Board {
        constructor(canvas, columns = COLUMNS, rows = ROWS) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.columns = columns;
            this.rows = rows;
            this.setSkin('neon', [], '');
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
            this.theme = THEMES[name];
            this.face = face;
            this.customPattern = colors.length > 0;
            const palette = colors.length ? colors : this.theme.body;
            this.body = palette.map(color => makeSegment(color, this.theme, false));
            this.head = makeSegment(colors[0] || this.theme.head, this.theme, true);
            this.fruit = makeFruit(this.theme);
            this.sprintFruit = makeFruit({ ...this.theme, fruit: this.theme.block ? '#783914' : '#ffb74f' });
        }

        render(run, progress = 1, time = 0, effects = {}) {
            const { ctx, canvas, columns, rows } = this;
            const { reduced = false, eaten, hit, fruit = run.fruit } = effects;
            const sprint = run.mode === 'sprint';
            ctx.setTransform(canvas.width / columns, 0, 0, canvas.height / rows, 0, 0);
            ctx.clearRect(0, 0, columns, rows);

            if (fruit) {
                const pulse = reduced ? 1 : 1 + Math.sin(time / 180) * .075;
                const size = 1.9 * pulse;
                ctx.drawImage(sprint ? this.sprintFruit : this.fruit, fruit.x + .5 - size / 2, fruit.y + .5 - size / 2, size, size);
            }

            const wraps = SnakeEngine.MODES[run.mode].wraps;
            const t = reduced || this.theme.block ? 1 : progress;
            for (let index = run.segments.length - 1; index >= 0; index--) {
                const point = run.segments[index];
                const previous = run.previous[index] || point;
                const x = interpolate(previous.x, point.x, columns, t, wraps);
                const y = interpolate(previous.y, point.y, rows, t, wraps);
                this.drawSegment(x, y, index, run.direction);

                // Draw the portion emerging at the opposite edge while wrapping.
                if (wraps && x < .5) this.drawSegment(x + columns, y, index, run.direction);
                if (wraps && x > columns - .5) this.drawSegment(x - columns, y, index, run.direction);
                if (wraps && y < .5) this.drawSegment(x, y + rows, index, run.direction);
                if (wraps && y > rows - .5) this.drawSegment(x, y - rows, index, run.direction);
            }

            if (!reduced && eaten) this.drawPoints(eaten, time, sprint && !this.theme.block ? '#ffc982' : this.theme.leaf);
            if (hit) this.drawImpact(hit);
        }

        drawSegment(x, y, index, direction) {
            const { ctx } = this;
            if (index !== 0) {
                const sprite = this.body[(this.customPattern ? index : index - 1) % this.body.length];
                ctx.drawImage(sprite, x - .47, y - .47, .94, .94);
                return;
            }

            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(ANGLE[direction]);
            ctx.drawImage(this.head, -.49, -.49, .98, .98);
            if (!this.face) {
                ctx.fillStyle = this.theme.eyes;
                roundedBox(ctx, .12, -.26, .14, .17, .05);
                roundedBox(ctx, .12, .09, .14, .17, .05);
            }
            ctx.restore();

            if (this.face) {
                ctx.font = '.63px system-ui, sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(this.face, x, y + .01);
            }
        }

        drawPoints({ x, y, time: started }, time, color) {
            const age = Math.max(0, time - started) / 540;
            if (age >= 1) return;

            const { ctx, columns } = this;
            const radius = .3 + age * 1.25;
            ctx.save();
            ctx.globalAlpha = 1 - age;
            ctx.strokeStyle = color;
            ctx.lineWidth = .06;
            ctx.beginPath();
            ctx.arc(x + .5, y + .5, .28 + age * .91, 0, 2 * Math.PI);
            ctx.stroke();

            ctx.font = 'bold .58px monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = color;
            for (let index = 0; index < 8; index++) {
                const angle = (index + .5) * Math.PI / 4;
                const size = (1 - age) * (index % 2 ? .17 : .1);
                ctx.fillRect(x + .5 + Math.cos(angle) * radius - size / 2,
                    y + .5 + Math.sin(angle) * radius - size / 2, size, size);
            }
            const textY = y < 1 ? y + 1 + age * .7 : y - age * .8;
            ctx.fillText('+' + POINTS_PER_FRUIT, Math.max(.9, Math.min(columns - .9, x + .5)), textY);
            ctx.restore();
        }

        drawImpact({ x, y }) {
            const { ctx, columns, rows } = this;
            const cx = Math.min(columns - .5, Math.max(.5, x + .5));
            const cy = Math.min(rows - .5, Math.max(.5, y + .5));

            ctx.strokeStyle = '#ff825f';
            ctx.lineWidth = .11;
            ctx.beginPath();
            ctx.arc(cx, cy, .43, 0, 2 * Math.PI);
            ctx.stroke();
        }
    }

    return { Board, THEMES };
})();
