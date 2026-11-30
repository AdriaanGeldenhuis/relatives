const MahjongRenderer = (() => {
    const FACE_WIDTH = 70;
    const TILE_HEIGHT = 84;
    const STEP_X = 73;
    const STEP_Y = 79;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const buttons = new Map();
    const faces = new WeakMap();
    let table, stack, round, bounds, focusedId;

    function init(pick) {
        table = document.getElementById('board-table');
        stack = document.getElementById('tile-stack');
        new ResizeObserver(fit).observe(table);
        stack.addEventListener('click', event => {
            const tile = event.target.closest('.tile[data-id]');
            if (tile) pick(Number(tile.dataset.id));
        });
        stack.addEventListener('focusin', event => {
            if (!event.target.matches('.tile[data-id]')) return;
            const id = Number(event.target.dataset.id);
            if (!round?.available.has(id)) return;
            if (buttons.has(focusedId)) buttons.get(focusedId).tabIndex = -1;
            focusedId = id;
            event.target.tabIndex = 0;
        });
        stack.addEventListener('keydown', navigate);
    }

    function project(tile) {
        return { x: tile.x * STEP_X + tile.z * 4, y: tile.y * STEP_Y - tile.z * 10 };
    }

    function createButton(tile) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'tile';
        button.dataset.id = tile.id;
        const face = document.createElement('span');
        face.className = 'tile-face';
        face.setAttribute('aria-hidden', 'true');
        const image = document.createElement('img');
        image.alt = '';
        image.draggable = false;
        const dot = document.createElement('span');
        dot.className = 'tile-dot';
        face.append(image, dot);
        button.append(face);
        faces.set(button, image);
        return button;
    }

    function build(state) {
        round = state;
        focusedId = round.available.values().next().value;
        const tiles = [...round.tiles].sort((a, b) => a.z - b.z || a.y - b.y || a.x - b.x);
        const projected = tiles.map(tile => ({ tile, ...project(tile) }));
        const minX = Math.min(...projected.map(tile => tile.x));
        const minY = Math.min(...projected.map(tile => tile.y));
        bounds = {
            width: Math.max(...projected.map(tile => tile.x)) - minX + FACE_WIDTH,
            height: Math.max(...projected.map(tile => tile.y)) - minY + TILE_HEIGHT
        };
        const fragment = document.createDocumentFragment();
        buttons.clear();
        for (const { tile, x, y } of projected) {
            const button = createButton(tile);
            button.style.left = x - minX + 'px';
            button.style.top = y - minY + 'px';
            buttons.set(tile.id, button);
            fragment.append(button);
        }
        stack.replaceChildren(fragment);
        stack.style.width = bounds.width + 'px';
        stack.style.height = bounds.height + 'px';
        fit();
    }

    function fit() {
        if (!bounds || !table.clientWidth || !table.clientHeight) return;
        const pad = Math.min(23, Math.max(7, Math.min(table.clientWidth, table.clientHeight) * .032));
        const scale = Math.max(.05, Math.min(1.72, (table.clientWidth - pad * 2) / bounds.width,
            (table.clientHeight - pad * 2) / bounds.height));
        const x = (table.clientWidth - bounds.width * scale) / 2;
        const y = (table.clientHeight - bounds.height * scale) / 2;
        stack.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    }

    function update(highlight, focus = false) {
        const active = document.activeElement;
        const oldId = stack.contains(active) && active.matches('.tile[data-id]') ? Number(active.dataset.id) : null;
        let nextFocus = focusedId;
        if (round.available.has(oldId)) nextFocus = oldId;
        if (!round.available.has(nextFocus)) nextFocus = nearest(round.byId.get(oldId)) ?? round.available.values().next().value;
        focusedId = nextFocus;
        stack.dataset.highlight = highlight;
        for (const [id, button] of buttons) {
            const tile = round.byId.get(id);
            const open = round.available.has(id);
            button.hidden = !round.remaining.has(id);
            button.tabIndex = open && id === focusedId ? 0 : -1;
            if (button.hidden) continue;
            if (button.dataset.symbol !== tile.symbol) {
                button.dataset.symbol = tile.symbol;
                faces.get(button).src = MahjongGlyphs.image(tile.symbol);
            }
            button.dataset.free = open;
            button.dataset.hinted = round.hinted.includes(id);
            button.setAttribute('aria-pressed', String(round.selected === id));
            button.setAttribute('aria-label', `${tile.symbol}, tile ${id + 1}, ${open ? 'free' : 'blocked'}`);
        }
        if (focus || (oldId !== null && !round.remaining.has(oldId))) focusTile();
    }

    function nearest(tile, axis, sign) {
        if (!tile) return undefined;
        const origin = project(tile);
        let chosen, best = Infinity;
        for (const id of round.available) {
            if (id === tile.id) continue;
            const next = project(round.byId.get(id));
            const x = next.x - origin.x;
            const y = next.y - origin.y;
            const forward = axis === 'x' ? x : y;
            if (axis && forward * sign <= 2) continue;
            const side = axis === 'x' ? y : x;
            const score = axis ? Math.abs(forward) + Math.abs(side) * 2.2 : Math.hypot(x, y);
            if (score < best) { best = score; chosen = id; }
        }
        return chosen;
    }

    function navigate(event) {
        if (!round || !event.target.matches('.tile[data-id]')) return;
        const directions = { ArrowLeft: ['x', -1], ArrowRight: ['x', 1], ArrowUp: ['y', -1], ArrowDown: ['y', 1] };
        const direction = directions[event.key];
        if (!direction) return;
        event.preventDefault();
        const tile = round.byId.get(Number(event.target.dataset.id));
        const next = nearest(tile, ...direction);
        if (next !== undefined) buttons.get(next).focus({ preventScroll: true });
    }

    function feedback(ids) {
        for (const id of ids) {
            const button = buttons.get(id);
            if (!button || button.hidden) continue;
            button.classList.remove('feedback');
            void button.offsetWidth;
            button.classList.add('feedback');
            button.addEventListener('animationend', () => button.classList.remove('feedback'), { once: true });
        }
    }

    function vanish(ids) {
        if (reducedMotion.matches) return;
        for (const id of ids) {
            const button = buttons.get(id);
            const tile = button.cloneNode(true);
            delete tile.dataset.id;
            tile.className = 'tile tile-effect';
            tile.tabIndex = -1;
            tile.setAttribute('aria-hidden', 'true');
            stack.append(tile);
            const fading = tile.animate([{ opacity: 1, transform: 'scale(1)' },
                { opacity: 0, transform: 'translateY(-12px) scale(.79)' }], { duration: 240, easing: 'ease-out', fill: 'both' });
            fading.finished.then(() => tile.remove(), () => tile.remove());
            const x = parseFloat(button.style.left) + FACE_WIDTH / 2;
            const y = parseFloat(button.style.top) + TILE_HEIGHT / 2;
            for (let i = 0; i < 7; i++) {
                const petal = document.createElement('i');
                petal.className = 'match-glint';
                petal.setAttribute('aria-hidden', 'true');
                petal.style.left = x + 'px';
                petal.style.top = y + 'px';
                stack.append(petal);
                const angle = i * Math.PI * 2 / 7;
                const distance = i % 2 ? 46 : 32;
                petal.animate([{ opacity: .95, transform: 'translate(0px, 0px)' },
                    { opacity: 0, transform: `translate(${Math.cos(angle) * distance}px, ${Math.sin(angle) * distance}px) scale(.4)` }],
                { duration: 370, easing: 'ease-out', fill: 'both' }).finished.then(() => petal.remove(), () => petal.remove());
            }
        }
    }

    function clearEffects() {
        for (const element of stack.querySelectorAll('.tile-effect, .match-glint')) element.remove();
    }

    function focusTile() { buttons.get(focusedId)?.focus({ preventScroll: true }); }

    return { init, build, update, feedback, vanish, clearEffects, focusTile };
})();
