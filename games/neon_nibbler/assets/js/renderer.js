const NeonRenderer = (() => {
    const ANGLES = { right: 0, down: Math.PI / 2, left: Math.PI, up: -Math.PI / 2 };
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let canvas, ctx, walls, maze;
    let tileWidth, tileHeight, size, left, top, width, height, scale;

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
        if (!canvas.clientWidth || !canvas.clientHeight) return;
        scale = Math.min(devicePixelRatio || 1, 2);
        width = canvas.clientWidth;
        height = canvas.clientHeight;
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
        const inset = Math.max(4, Math.min(13, height * .016));
        const fitWidth = (width - inset * 2) / cols;
        const fitHeight = (height - inset * 2) / rows;
        // A small projection stretch fills different landscape displays without distorting the actors.
        tileWidth = Math.max(1, Math.min(fitWidth, fitHeight * 1.28));
        tileHeight = Math.max(1, Math.min(fitHeight, fitWidth * 1.25));
        size = Math.min(tileWidth, tileHeight);
        const rise = size * .29;
        const shift = rise * .32;
        const boardWidth = cols * tileWidth;
        const boardHeight = rows * tileHeight;
        left = (width - boardWidth + shift) / 2;
        top = (height - boardHeight + rise) / 2;

        walls = document.createElement('canvas');
        walls.width = canvas.width;
        walls.height = canvas.height;
        const board = walls.getContext('2d');
        board.setTransform(scale, 0, 0, scale, 0, 0);
        drawFloor(board, cols, rows, boardWidth, boardHeight);

        const roof = board.createLinearGradient(left, top, left + boardWidth, top + boardHeight);
        roof.addColorStop(0, '#283c68');
        roof.addColorStop(.45, '#232e53');
        roof.addColorStop(1, '#282344');
        const trim = board.createLinearGradient(left, top, left + boardWidth, top + boardHeight);
        trim.addColorStop(0, '#7d9fd5');
        trim.addColorStop(.54, '#7475c5');
        trim.addColorStop(1, '#9a73ce');
        const faceShade = board.createLinearGradient(left, top, left + boardWidth, top + boardHeight);
        faceShade.addColorStop(0, '#1a2652');
        faceShade.addColorStop(1, '#211543');

        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < cols; col++) {
                if (maze[row][col] !== 0) continue;
                const x = left + col * tileWidth;
                const y = top + row * tileHeight;
                const bottom = y + tileHeight;
                const right = x + tileWidth;
                if (maze[row + 1]?.[col] !== 0) {
                    board.fillStyle = '#030513bb';
                    board.fillRect(x, bottom, tileWidth, rise * .43);
                    polygon(board, faceShade, [x - shift, bottom - rise], [right - shift, bottom - rise], [right, bottom], [x, bottom]);
                }
                if (maze[row][col + 1] !== 0) {
                    board.fillStyle = '#030513a8';
                    board.fillRect(right, y, shift + 1, tileHeight);
                    polygon(board, '#1e2447', [right - shift, y - rise], [right, y], [right, bottom], [right - shift, bottom - rise]);
                }
            }
        }

        board.fillStyle = roof;
        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < cols; col++) {
                if (maze[row][col] !== 0) continue;
                const x = left + col * tileWidth - shift;
                const y = top + row * tileHeight - rise;
                board.fillRect(x, y, tileWidth + .22, tileHeight + .22);
            }
        }

        board.strokeStyle = trim;
        board.lineWidth = Math.max(1, size * .053);
        board.beginPath();
        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < cols; col++) {
                if (maze[row][col] !== 0) continue;
                const x = left + col * tileWidth - shift;
                const y = top + row * tileHeight - rise;
                const right = x + tileWidth;
                const bottom = y + tileHeight;
                if (maze[row - 1]?.[col] !== 0) line(board, x, y, right, y);
                if (maze[row + 1]?.[col] !== 0) line(board, x, bottom, right, bottom);
                if (maze[row][col - 1] !== 0) line(board, x, y, x, bottom);
                if (maze[row][col + 1] !== 0) line(board, right, y, right, bottom);
            }
        }
        board.shadowColor = '#896cff95';
        board.shadowBlur = size * .14;
        board.stroke();
        board.shadowBlur = 0;

        // Fine joints and recessed connectors give large wall sections some surface detail.
        board.strokeStyle = '#a2b6ff13';
        board.lineWidth = .75;
        board.beginPath();
        for (let row = 1; row < rows - 1; row++) {
            for (let col = 1; col < cols - 1; col++) {
                if (maze[row][col] !== 0) continue;
                const x = left + col * tileWidth - shift;
                const y = top + row * tileHeight - rise;
                if (maze[row][col + 1] === 0) line(board, x + tileWidth, y + tileHeight * .16, x + tileWidth, y + tileHeight * .84);
                if (maze[row + 1][col] === 0) line(board, x + tileWidth * .16, y + tileHeight, x + tileWidth * .84, y + tileHeight);
                if ((col + row * 3) % 7 === 0 && maze[row][col + 1] === 0) {
                    board.rect(x + tileWidth * .25, y + tileHeight * .27, tileWidth * .5, tileHeight * .46);
                }
            }
        }
        board.stroke();
    }

    function drawFloor(board, cols, rows, boardWidth, boardHeight) {
        const floor = board.createRadialGradient(left + boardWidth * .52, top + boardHeight * .45, 0,
            left + boardWidth * .52, top + boardHeight * .45, boardWidth * .67);
        floor.addColorStop(0, '#142036');
        floor.addColorStop(1, '#080c1a');
        board.fillStyle = floor;
        board.fillRect(left, top, boardWidth, boardHeight);
        board.strokeStyle = '#8d9ef017';
        board.lineWidth = .7;
        board.beginPath();
        for (let col = 1; col < cols; col++) {
            const x = left + col * tileWidth;
            line(board, x, top, x, top + boardHeight);
        }
        for (let row = 1; row < rows; row++) {
            const y = top + row * tileHeight;
            line(board, left, y, left + boardWidth, y);
        }
        board.stroke();
    }

    function line(surface, fromX, fromY, toX, toY) {
        surface.moveTo(fromX, fromY);
        surface.lineTo(toX, toY);
    }

    function polygon(surface, fill, first, ...points) {
        surface.fillStyle = fill;
        surface.beginPath();
        surface.moveTo(...first);
        for (const point of points) surface.lineTo(...point);
        surface.closePath();
        surface.fill();
    }

    function screenPoint(at) {
        return { x: left + (at.col + .5) * tileWidth, y: top + (at.row + .5) * tileHeight };
    }

    function ellipse(x, y, rx, ry, fill) {
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
    }

    function circle(x, y, radius, fill) {
        ellipse(x, y, radius, radius, fill);
    }

    function draw(pellets, player, sentinels, scene) {
        if (!walls) return;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(walls, 0, 0, width, height);
        drawPellets(pellets, scene.time);
        NeonParticles.draw(ctx);
        for (const sentinel of sentinels) drawSentinel(sentinel, scene);
        drawPlayer(player, scene);
    }

    function drawPellets(pellets, time) {
        ctx.fillStyle = '#ffda83';
        ctx.shadowColor = '#ffce72b0';
        ctx.shadowBlur = Math.min(6, size * .15);
        ctx.beginPath();
        const radius = Math.max(1.35, size * .09);
        const crystals = [];
        for (let row = 0; row < pellets.length; row++) {
            for (let col = 0; col < pellets[row].length; col++) {
                const tile = pellets[row][col];
                if (!tile) continue;
                const { x, y } = screenPoint({ row, col });
                if (tile === 2) crystals.push({ x, y });
                else {
                    ctx.moveTo(x + radius, y);
                    ctx.arc(x, y, radius, 0, Math.PI * 2);
                }
            }
        }
        ctx.fill();
        ctx.shadowBlur = 0;
        for (const { x, y } of crystals) drawCrystal(x, y, time);
    }

    function drawCrystal(x, floorY, time) {
        const motion = reducedMotion.matches ? 0 : Math.sin(time / 250) * size * .045;
        const y = floorY - size * .09 + motion;
        const r = size * .36;
        ellipse(x, floorY + size * .27, r * 1.06, r * .31, '#b07eff47');
        ctx.shadowColor = '#c386ff';
        ctx.shadowBlur = size * .43;
        const top = [x, y - r];
        const right = [x + r * .68, y];
        const bottom = [x, y + r];
        const left = [x - r * .68, y];
        const center = [x - r * .07, y - r * .13];
        polygon(ctx, '#c18dfd', top, right, bottom, left);
        ctx.shadowBlur = 0;
        polygon(ctx, '#f1dcff', top, center, left);
        polygon(ctx, '#9d5ff5', right, bottom, center);
        polygon(ctx, '#d1a2ff', left, bottom, center);
    }

    function drawPlayer(player, scene) {
        const { x, y: floorY } = screenPoint(player);
        const y = floorY - (scene.hit ? 0 : size * .10);
        const r = size * .42;
        const color = scene.hit ? '#ff6686' : scene.pulse ? '#d7adff' : '#d9ff68';
        ellipse(x + size * .04, floorY + size * .28, r * 1.17, r * .28, '#020409d9');
        ellipse(x, floorY + size * .25, r * 1.07, r * .19, scene.pulse ? '#bf83f56b' : '#b5f25f55');
        if (scene.boosted && !scene.hit) drawBoostTrail(x, y, player.direction, r, color);

        const core = ctx.createRadialGradient(x - r * .38, y - r * .45, r * .05, x, y, r);
        core.addColorStop(0, '#faffed');
        core.addColorStop(.37, color);
        core.addColorStop(.72, scene.hit ? '#d9395a' : scene.pulse ? '#9a55dc' : '#91ce20');
        core.addColorStop(1, scene.hit ? '#5d173b' : scene.pulse ? '#492c81' : '#456513');
        ctx.shadowColor = color;
        ctx.shadowBlur = size * .54;
        circle(x, y, r, core);
        ctx.shadowBlur = 0;

        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1, size * .034);
        ctx.beginPath();
        ctx.arc(x, y, r * (scene.ready ? 1.36 : 1.07), 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = '#f8ffdbdc';
        ctx.beginPath();
        ctx.arc(x, y, r * .79, Math.PI * 1.14, Math.PI * 1.59);
        ctx.stroke();

        const angle = ANGLES[player.direction] || 0;
        const eyeX = x + Math.cos(angle) * r * .18;
        const eyeY = y + r * .08 + Math.sin(angle) * r * .18;
        ellipse(eyeX, eyeY, r * .69, r * .37, '#0f141c');
        circle(eyeX - r * .27, eyeY - r * .02, Math.max(.85, r * .14), color);
        circle(eyeX + r * .27, eyeY - r * .02, Math.max(.85, r * .14), color);
    }

    function drawBoostTrail(x, y, direction, radius, color) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(ANGLES[direction] || 0);
        const length = size * 1.8;
        const glow = ctx.createLinearGradient(-length, 0, 0, 0);
        glow.addColorStop(0, 'transparent');
        glow.addColorStop(1, color);
        polygon(ctx, glow, [-length, 0], [-radius * .3, -radius * .50], [0, 0], [-radius * .3, radius * .50]);
        ctx.restore();
    }

    function drawSentinel(sentinel, scene) {
        const { x, y: floorY } = screenPoint(sentinel);
        const float = reducedMotion.matches ? 0 : Math.sin(scene.time / 175 + sentinel.col) * size * .035;
        const y = floorY - size * .12 + float;
        const r = size * .44;
        const color = scene.pulse ? '#ac91e9' : sentinel.color;
        ctx.globalAlpha = sentinel.waiting ? .63 : 1;
        ellipse(x, floorY + size * .28, r, r * .29, '#020407da');
        const peak = [x, y - r];
        const right = [x + r, y - r * .16];
        const chin = [x, y + r * .82];
        const left = [x - r, y - r * .16];
        const ridge = [x + r * .17, y - r * .03];

        ctx.shadowColor = color;
        ctx.shadowBlur = size * .44;
        polygon(ctx, color, peak, right, chin, left);
        ctx.shadowBlur = 0;
        polygon(ctx, '#ffffff65', peak, ridge, left);
        polygon(ctx, '#0609218c', ridge, right, chin);
        polygon(ctx, '#120c2574', left, ridge, chin);
        polygon(ctx, '#171323', [x - r * .63, y - r * .13], [x + r * .67, y - r * .13],
            [x + r * .44, y + r * .27], [x - r * .42, y + r * .27]);
        if (scene.pulse) {
            circle(x - r * .24, y + r * .06, Math.max(.65, r * .11), '#f5eaff');
            circle(x + r * .24, y + r * .06, Math.max(.65, r * .11), '#f5eaff');
        } else {
            ctx.shadowColor = '#ffffff';
            ctx.shadowBlur = r * .4;
            ctx.fillStyle = '#fff8f0';
            ctx.fillRect(x - r * .34, y + r * .018, r * .73, Math.max(1, r * .15));
            ctx.shadowBlur = 0;
        }
        ctx.globalAlpha = 1;
    }

    function effect(type, at, color, count) {
        if (reducedMotion.matches || !size) return;
        const { x, y } = screenPoint(at);
        if (type === 'trail') NeonParticles.emitTrail(x, y - size * .10, color);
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
