const BlockRenderer = (() => {
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const surfaces = new Map();
    const tiles = new Map();
    const backgrounds = {
        'neon-dark': ['#202b39', '#0c1019', '#92afd51d'],
        'neon-light': ['#d4dce1', '#a9b3bf', '#2c3a5e18'],
        synthwave: ['#302145', '#170e29', '#c9a6ff24']
    };
    let game, family, previews, view;
    let lastState, familyGrid;
    let theme = 'neon-dark';
    let flashes = [];
    let trails = [];
    let previewKey = '';

    function init() {
        game = document.getElementById('game-canvas');
        family = document.getElementById('family-canvas');
        previews = [1, 2, 3].map(index => document.getElementById('next-canvas-' + index));
        const observer = new ResizeObserver(entries => {
            for (const { target } of entries) surfaces.delete(target);
            tiles.clear();
            rebuild();
        });
        for (const canvas of [game, family, ...previews]) observer.observe(canvas);
    }

    function rebuild() {
        view = prepare(game);
        previewKey = '';
        if (lastState && view) render(lastState);
        if (familyGrid) renderFamily(familyGrid);
    }

    function setTheme(value) {
        theme = backgrounds[value] ? value : 'neon-dark';
        rebuild();
    }

    function prepare(canvas) {
        if (surfaces.has(canvas)) return surfaces.get(canvas);
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (!width || !height) return null;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const size = Math.min(width / BlockEngine.COLS, height / BlockEngine.ROWS);
        const surface = { ctx, width, height, dpr, size, x: (width - size * BlockEngine.COLS) / 2, y: (height - size * BlockEngine.ROWS) / 2 };
        surfaces.set(canvas, surface);
        return surface;
    }

    function mix(hex, tint, opacity) {
        const value = parseInt(hex.slice(1), 16);
        const target = tint === 'white' ? 255 : 0;
        const channel = offset => Math.round(((value >> offset) & 255) * (1 - opacity) + target * opacity);
        return `rgb(${channel(16)},${channel(8)},${channel(0)})`;
    }

    function polygon(ctx, fill, points) {
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.moveTo(...points[0]);
        for (const point of points.slice(1)) ctx.lineTo(...point);
        ctx.closePath();
        ctx.fill();
    }

    function tile(size, color, dpr) {
        const key = `${size}:${color}:${dpr}`;
        if (tiles.has(key)) return tiles.get(key);
        const sprite = document.createElement('canvas');
        sprite.width = sprite.height = Math.ceil(size * dpr);
        const ctx = sprite.getContext('2d');
        ctx.scale(sprite.width / size, sprite.height / size);
        const gap = Math.max(.55, size * .037);
        const near = gap;
        const far = size - gap;
        const bevel = size * .18;
        const inner = size * .085;
        const faceRight = far - bevel;
        const faceTop = near + bevel;
        const faceBottom = far - inner;
        const faceLeft = near + inner;

        polygon(ctx, mix(color, 'black', .45), [[near, faceTop], [near + bevel, near], [far - inner, near],
            [far, near + inner], [far, far - bevel], [faceRight, far], [near + inner, far], [near, far - inner]]);
        const top = ctx.createLinearGradient(0, near, size, faceTop);
        top.addColorStop(0, mix(color, 'white', .58));
        top.addColorStop(1, mix(color, 'white', .23));
        polygon(ctx, top, [[near, faceTop], [near + bevel, near], [far - inner, near], [far, near + inner], [faceRight, faceTop]]);
        polygon(ctx, mix(color, 'black', .41), [[faceRight, faceTop], [far, near + inner], [far, far - bevel], [faceRight, far]]);
        const face = ctx.createLinearGradient(faceLeft, faceTop, faceRight, faceBottom);
        face.addColorStop(0, mix(color, 'white', .12));
        face.addColorStop(.48, color);
        face.addColorStop(1, mix(color, 'black', .25));
        polygon(ctx, face, [[near, faceTop], [faceRight, faceTop], [faceRight, far], [faceLeft, far], [near, faceBottom]]);
        ctx.strokeStyle = mix(color, 'white', .68);
        ctx.lineWidth = Math.max(.6, size * .035);
        ctx.beginPath();
        ctx.moveTo(faceLeft, faceTop + ctx.lineWidth * .3);
        ctx.lineTo(faceRight, faceTop + ctx.lineWidth * .3);
        ctx.stroke();
        ctx.fillStyle = '#ffffff24';
        ctx.fillRect(faceLeft + inner * .55, faceTop + inner * 1.2, inner * .86, Math.max(1, size * .046));
        if (tiles.size > 92) tiles.clear();
        tiles.set(key, sprite);
        return sprite;
    }

    function colorFor(cell) {
        if (typeof cell === 'string' && BlockPieces.PIECE_NAMES.includes(cell)) return BlockPieces.getColor(cell);
        if (cell?.color && /^#[a-f0-9]{6}$/i.test(cell.color)) return cell.color;
        return '#9ba6ba';
    }

    function drawBlock(surface, col, row, color, ghost = false) {
        const { ctx, size, x, y, dpr } = surface;
        const px = x + col * size;
        const py = y + row * size;
        if (ghost) {
            const inset = size * .14;
            ctx.globalAlpha = .28;
            ctx.fillStyle = color;
            ctx.fillRect(px + inset, py + inset, size - inset * 2, size - inset * 2);
            ctx.globalAlpha = .66;
            ctx.strokeStyle = color;
            ctx.lineWidth = Math.max(1, size * .05);
            ctx.strokeRect(px + inset, py + inset, size - inset * 2, size - inset * 2);
            ctx.globalAlpha = 1;
        } else {
            ctx.drawImage(tile(size, color, dpr), px, py, size, size);
        }
    }

    function floor(surface) {
        const { ctx, width, height, size, x, y } = surface;
        const [light, dark, lines] = backgrounds[theme];
        const gradient = ctx.createLinearGradient(0, 0, width, height);
        gradient.addColorStop(0, light);
        gradient.addColorStop(1, dark);
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, width, height);
        ctx.strokeStyle = lines;
        ctx.lineWidth = .8;
        ctx.beginPath();
        for (let col = 1; col < BlockEngine.COLS; col++) {
            const left = x + col * size;
            ctx.moveTo(left, 0);
            ctx.lineTo(left, height);
        }
        for (let row = 1; row < BlockEngine.ROWS; row++) {
            const top = y + row * size;
            ctx.moveTo(0, top);
            ctx.lineTo(width, top);
        }
        ctx.stroke();
        const rim = ctx.createLinearGradient(0, 0, width, 0);
        rim.addColorStop(0, '#0008');
        rim.addColorStop(.08, 'transparent');
        rim.addColorStop(.92, 'transparent');
        rim.addColorStop(1, '#0009');
        ctx.fillStyle = rim;
        ctx.fillRect(0, 0, width, height);
    }

    function drawStack(surface, grid) {
        for (let row = 0; row < grid.length; row++) {
            for (let col = 0; col < grid[row].length; col++) {
                if (grid[row][col]) drawBlock(surface, col, row, colorFor(grid[row][col]));
            }
        }
    }

    function drawPiece(surface, piece, ghost) {
        const shape = BlockPieces.getShape(piece.name, piece.rotation);
        const color = BlockPieces.getColor(piece.name);
        for (let row = 0; row < shape.length; row++) {
            for (let col = 0; col < shape[row].length; col++) {
                if (shape[row][col] && piece.y + row >= 0) drawBlock(surface, piece.x + col, piece.y + row, color, ghost);
            }
        }
    }

    function renderPreviews(names) {
        const key = names.join('');
        if (key === previewKey) return;
        previewKey = key;
        previews.forEach((canvas, index) => {
            const base = prepare(canvas);
            const name = names[index];
            const item = canvas.parentElement;
            item.hidden = !name;
            if (!name) return;
            item.setAttribute('aria-label', `Piece ${index + 1}: ${name}`);
            const surface = base || prepare(canvas);
            if (!surface) return;
            const shape = BlockPieces.getShape(name, 0);
            const filledRows = shape.map((row, r) => row.some(Boolean) ? r : -1).filter(r => r !== -1);
            const columns = shape[0].map((_, c) => shape.some(row => row[c]) ? c : -1).filter(c => c !== -1);
            const rows = filledRows.at(-1) - filledRows[0] + 1;
            const cols = columns.at(-1) - columns[0] + 1;
            const size = Math.min(surface.width / 5.1, surface.height / 3.15);
            surface.ctx.clearRect(0, 0, surface.width, surface.height);
            drawPiece({ ...surface, size, x: (surface.width - size * cols) / 2 - columns[0] * size,
                y: (surface.height - size * rows) / 2 - filledRows[0] * size }, { name, y: 0, x: 0, rotation: 0 }, false);
        });
    }

    function render(state) {
        lastState = state;
        view = prepare(game);
        if (!view) return;
        floor(view);
        drawStack(view, state.grid);
        drawEffects(view);
        if (state.ghostPiece && state.showGhost && state.ghostPiece.y !== state.currentPiece?.y) drawPiece(view, state.ghostPiece, true);
        if (state.currentPiece) drawPiece(view, state.currentPiece, false);
        BlockParticles.render(view.ctx);
        renderPreviews(state.nextPieces);
    }

    function renderFamily(grid) {
        familyGrid = grid;
        const surface = prepare(family);
        if (!surface) return;
        floor(surface);
        drawStack(surface, grid);
    }

    function drawEffects(surface) {
        const { ctx, x, y, size } = surface;
        for (const trail of trails) {
            const start = Math.max(0, trail.from) * size + y;
            const end = (trail.to + 1) * size + y;
            ctx.globalAlpha = trail.life * .56;
            const gradient = ctx.createLinearGradient(0, start, 0, end);
            gradient.addColorStop(0, 'transparent');
            gradient.addColorStop(1, trail.color);
            ctx.fillStyle = gradient;
            ctx.fillRect(x + (trail.col + .24) * size, start, size * .52, end - start);
        }
        for (const beam of flashes) {
            ctx.globalAlpha = beam.life * .86;
            const top = y + (beam.row + .5) * size;
            const spread = size * (.12 + (1 - beam.life) * .62);
            const gradient = ctx.createLinearGradient(0, top - spread, 0, top + spread);
            gradient.addColorStop(0, 'transparent');
            gradient.addColorStop(.5, '#fff0cc');
            gradient.addColorStop(1, 'transparent');
            ctx.fillStyle = gradient;
            ctx.fillRect(x, top - spread, BlockEngine.COLS * size, spread * 2);
        }
        ctx.globalAlpha = 1;
    }

    function advanceEffects(dt) {
        trails = trails.filter(trail => (trail.life -= dt * 5) > 0);
        flashes = flashes.filter(beam => (beam.life -= dt * 3.2) > 0);
        BlockParticles.update(dt);
    }

    function clearLines(rows, count) {
        if (!view || reducedMotion.matches) return;
        const { size, x, y } = view;
        for (const row of rows) {
            flashes.push({ row, life: 1 });
            BlockParticles.lineClearBurst(row, BlockEngine.COLS, size, x, y, count === 4 ? '#fff2ad' : '#ffad6b');
        }
    }

    function impact(piece, from, distance) {
        if (!view || reducedMotion.matches || distance <= 0) return;
        const { size, x, y } = view;
        const shape = BlockPieces.getShape(piece.name, piece.rotation);
        const color = BlockPieces.getColor(piece.name);
        for (let c = 0; c < shape[0].length; c++) {
            const row = shape.findLastIndex(line => line[c]);
            if (row < 0 || piece.y + row < 4) continue;
            const col = piece.x + c;
            const to = piece.y + row - 4;
            trails.push({ col, from: from + row - 4, to, color, life: 1 });
            BlockParticles.hardDropTrail(x + (col + .5) * size, y + (to + .8) * size, color);
        }
    }

    function reset() {
        lastState = null;
        trails = [];
        flashes = [];
        previewKey = '';
        BlockParticles.clear();
    }

    return { init, setTheme, render, renderFamily, advanceEffects, clearLines, impact, reset };
})();
