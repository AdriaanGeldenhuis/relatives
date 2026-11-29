const NeonRenderer = (() => {
    const ANGLES = { right: 0, down: Math.PI / 2, left: Math.PI, up: -Math.PI / 2 };
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let canvas, ctx, walls, maze;
    let size = 0;
    let left = 0;
    let top = 0;
    let width = 0;
    let height = 0;
    let scale = 1;

    function init(element, redraw) {
        canvas = element;
        ctx = canvas.getContext('2d');
        const observer = new ResizeObserver(() => {
            resize();
            redraw();
        });
        observer.observe(canvas);
    }

    function resize() {
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (!w || !h) return;
        scale = Math.min(devicePixelRatio || 1, 2);
        width = w;
        height = h;
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        clearEffects();
        if (maze) buildWalls();
    }

    function setMaze(grid) {
        maze = grid;
        resize();
    }

    function buildWalls() {
        const cols = maze[0].length;
        const rows = maze.length;
        const inset = Math.min(width, height) < 440 ? 8 : 14;
        size = Math.max(1, Math.min((width - inset * 2) / cols, (height - inset * 2) / rows));
        left = (width - size * cols) / 2;
        top = (height - size * rows) / 2;

        walls = document.createElement('canvas');
        walls.width = canvas.width;
        walls.height = canvas.height;
        const board = walls.getContext('2d');
        board.setTransform(scale, 0, 0, scale, 0, 0);

        const gradient = board.createLinearGradient(0, top, 0, top + size * rows);
        gradient.addColorStop(0, '#16142b');
        gradient.addColorStop(.54, '#0b101f');
        gradient.addColorStop(1, '#111328');
        board.fillStyle = gradient;
        board.fillRect(left, top, cols * size, rows * size);

        board.strokeStyle = '#9a8dff13';
        board.lineWidth = .7;
        board.beginPath();
        for (let col = 1; col < cols; col++) {
            board.moveTo(left + col * size, top);
            board.lineTo(left + col * size, top + rows * size);
        }
        for (let row = 1; row < rows; row++) {
            board.moveTo(left, top + row * size);
            board.lineTo(left + cols * size, top + row * size);
        }
        board.stroke();

        const face = board.createLinearGradient(left, top, left + size * cols, top + size * rows);
        face.addColorStop(0, '#262447');
        face.addColorStop(.5, '#1b2140');
        face.addColorStop(1, '#242340');
        board.fillStyle = face;
        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < cols; col++) {
                if (maze[row][col] === 0) board.fillRect(left + col * size, top + row * size, size + .3, size + .3);
            }
        }

        const depth = Math.max(1, size * .14);
        const edge = Math.max(.75, size * .056);
        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < cols; col++) {
                if (maze[row][col] !== 0) continue;
                const x = left + col * size;
                const y = top + row * size;
                if (maze[row - 1]?.[col]) drawEdge(board, x, y, size, depth, size, edge, '#554c86');
                if (maze[row][col - 1]) drawEdge(board, x, y, depth, size, edge, size, '#4c477a');
                if (maze[row + 1]?.[col]) drawEdge(board, x, y + size - depth, size, depth, size, edge, '#7768b3');
                if (maze[row][col + 1]) drawEdge(board, x + size - depth, y, depth, size, edge, size, '#5d5394');
            }
        }

        board.strokeStyle = '#55517c';
        board.lineWidth = 1;
        board.strokeRect(left + .5, top + .5, size * cols - 1, size * rows - 1);
        board.strokeStyle = '#a69ae2';
        board.lineWidth = 1.5;
        for (const signX of [1, -1]) {
            for (const signY of [1, -1]) {
                const x = left + (signX === 1 ? .5 : size * cols - .5);
                const y = top + (signY === 1 ? .5 : size * rows - .5);
                board.beginPath();
                board.moveTo(x + signX * size * .75, y);
                board.lineTo(x, y);
                board.lineTo(x, y + signY * size * .75);
                board.stroke();
            }
        }
    }

    function drawEdge(board, x, y, w, h, trimWidth, trimHeight, trim) {
        board.fillStyle = '#12172c';
        board.fillRect(x, y, w, h);
        board.fillStyle = trim;
        board.fillRect(x, y, trimWidth, trimHeight);
    }

    function screenPoint(at) {
        return { x: left + (at.col + .5) * size, y: top + (at.row + .5) * size };
    }

    function circle(x, y, radius, fill) {
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
    }

    function draw(pellets, player, sentinels, scene) {
        if (!walls || !width || !height) return;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(walls, 0, 0, width, height);
        drawPellets(pellets, scene.time);
        NeonParticles.draw(ctx);
        for (const sentinel of sentinels) drawSentinel(sentinel, scene.pulse);
        drawPlayer(player, scene);
    }

    function drawPellets(pellets, time) {
        ctx.fillStyle = '#ffdf9b';
        ctx.beginPath();
        const radius = Math.max(1.05, size * .066);
        const diamonds = [];
        for (let row = 0; row < pellets.length; row++) {
            for (let col = 0; col < pellets[row].length; col++) {
                const tile = pellets[row][col];
                if (tile === 0) continue;
                const { x, y } = screenPoint({ row, col });
                if (tile === 2) diamonds.push({ x, y });
                else {
                    ctx.moveTo(x + radius, y);
                    ctx.arc(x, y, radius, 0, Math.PI * 2);
                }
            }
        }
        ctx.fill();
        for (const { x, y } of diamonds) {
            const r = size * (reducedMotion.matches ? .32 : .3 + Math.sin(time / 250) * .035);
            circle(x, y, size * .47, '#bd86ff22');
            ctx.shadowColor = '#b47bff';
            ctx.shadowBlur = size * .45;
            ctx.fillStyle = '#d5b0ff';
            ctx.beginPath();
            ctx.moveTo(x, y - r);
            ctx.lineTo(x + r * .74, y);
            ctx.lineTo(x, y + r);
            ctx.lineTo(x - r * .74, y);
            ctx.closePath();
            ctx.fill();
            ctx.shadowBlur = 0;
            circle(x, y, Math.max(1, size * .06), '#ffffff');
        }
    }

    function drawPlayer(player, scene) {
        const { x, y } = screenPoint(player);
        const r = size * .36;
        const color = scene.hit ? '#ff6686' : scene.pulse ? '#cfa3ff' : '#d4ff59';
        if (scene.boosted && !scene.hit) {
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(ANGLES[player.direction] || 0);
            const trail = ctx.createLinearGradient(-size * 1.65, 0, 0, 0);
            trail.addColorStop(0, 'transparent');
            trail.addColorStop(1, color);
            ctx.fillStyle = trail;
            ctx.fillRect(-size * 1.65, -r * .36, size * 1.65, r * .72);
            ctx.restore();
        }

        const core = ctx.createRadialGradient(x - r * .33, y - r * .38, 0, x, y, r);
        core.addColorStop(0, '#ffffff');
        core.addColorStop(.42, color);
        core.addColorStop(1, scene.hit ? '#d43660' : scene.pulse ? '#8151d6' : '#82b715');
        ctx.shadowColor = color;
        ctx.shadowBlur = size * .52;
        circle(x, y, r, core);
        ctx.shadowBlur = 0;
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(.75, size * .038);
        ctx.beginPath();
        ctx.arc(x, y, r * 1.21, 0, Math.PI * 2);
        ctx.stroke();

        const angle = ANGLES[player.direction] || 0;
        const eyeX = x + Math.cos(angle) * r * .24;
        const eyeY = y + Math.sin(angle) * r * .24;
        ctx.fillStyle = '#16200d';
        ctx.beginPath();
        ctx.ellipse(eyeX, eyeY, r * .63, r * .34, 0, 0, Math.PI * 2);
        ctx.fill();
        circle(eyeX - r * .24, eyeY, Math.max(.8, r * .12), color);
        circle(eyeX + r * .24, eyeY, Math.max(.8, r * .12), color);
    }

    function drawSentinel(sentinel, pulse) {
        const { x, y } = screenPoint(sentinel);
        const r = size * .43;
        const color = pulse ? '#b49be2' : sentinel.color;
        ctx.globalAlpha = sentinel.waiting ? .55 : 1;
        ctx.shadowColor = color;
        ctx.shadowBlur = size * .44;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(x, y - r);
        ctx.lineTo(x + r, y - r * .17);
        ctx.lineTo(x + r * .68, y + r * .62);
        ctx.lineTo(x, y + r);
        ctx.lineTo(x - r * .68, y + r * .62);
        ctx.lineTo(x - r, y - r * .17);
        ctx.closePath();
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#231829';
        ctx.beginPath();
        ctx.moveTo(x - r * .65, y - r * .08);
        ctx.lineTo(x + r * .65, y - r * .08);
        ctx.lineTo(x + r * .42, y + r * .27);
        ctx.lineTo(x - r * .42, y + r * .27);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = pulse ? '#edddff' : '#fff6ef';
        if (pulse) {
            ctx.fillRect(x - r * .32, y + r * .04, r * .18, Math.max(1, r * .16));
            ctx.fillRect(x + r * .14, y + r * .04, r * .18, Math.max(1, r * .16));
        } else {
            ctx.fillRect(x - r * .33, y + r * .04, r * .66, Math.max(1, r * .16));
        }
        ctx.globalAlpha = 1;
    }

    function effect(type, at, color, count) {
        if (reducedMotion.matches || !size) return;
        const { x, y } = screenPoint(at);
        if (type === 'trail') NeonParticles.emitTrail(x, y, color);
        else if (type === 'collect') NeonParticles.emitCollect(x, y, color);
        else NeonParticles.emitBurst(x, y, color, count);
    }

    function scoreEffect(at, text) {
        const { x, y } = screenPoint(at);
        NeonUI.showScorePopup(x, y, text);
    }

    function clearEffects() {
        NeonParticles.clear();
        NeonUI.clearScoreEffects();
    }

    return { init, setMaze, draw, effect, scoreEffect, clearEffects, updateEffects: NeonParticles.update };
})();
