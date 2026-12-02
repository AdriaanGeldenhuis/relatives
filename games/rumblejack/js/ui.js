'use strict';

// Rumblejack game shell: the full-screen menus and their flow (title,
// difficulty, world map, act title card, pause, results, settings, how to
// play), the screen wipe, focus handling, the in-game HUD and the results
// tally. game.js owns the run, the canvas, storage and audio; it passes a
// `host` object in and hears every screen change through host.onScreen.
//
// Screens are either a base (title, difficulty, map, intro, playing) or an
// overlay shown above one (pause, results, settings, howto). Moving between
// bases plays a whirlwind iris wipe (a quick fade with reduced motion).
(() => {
    const Rumblejack = (globalThis.Rumblejack ??= {});
    const OVERLAYS = new Set(['pause', 'results', 'settings', 'howto']);
    const SECTIONS = {
        title: 'screen-title', difficulty: 'screen-difficulty', map: 'screen-map', intro: 'screen-intro',
        pause: 'screen-pause', results: 'screen-results', settings: 'screen-settings', howto: 'screen-howto',
    };
    // Island centres on the 1000 x 620 map board, in world order.
    const ISLANDS = [[130, 408], [308, 186], [500, 412], [692, 186], [870, 408]];
    const ACT_CARD_MS = 1600;
    // Overlays that open on top of another screen and hand focus back to the
    // button that opened them when they close.
    const NESTED = new Set(['settings', 'howto']);
    const GO_MS = 950;
    const FOCUSABLE = 'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
    const KEY_ACTIONS = {
        ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
        Enter: 'confirm', NumpadEnter: 'confirm', Escape: 'back', Backspace: 'back',
    };
    const MENU_ALIASES = {
        up: 'up', down: 'down', left: 'left', right: 'right',
        confirm: 'confirm', accept: 'confirm', select: 'confirm', ok: 'confirm', a: 'confirm', jump: 'confirm',
        back: 'back', cancel: 'back', b: 'back', escape: 'back',
        pause: 'pause', start: 'pause', menu: 'pause',
    };

    function formatTime(seconds) {
        if (!Number.isFinite(seconds) || seconds <= 0) return '0:00.0';
        const tenths = Math.floor(seconds * 10);
        const minutes = Math.floor(tenths / 600);
        return `${minutes}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
    }

    // Every clear earns at least bronze; the rest follow the share of the
    // best possible score.
    function medalFor(score, max = Rumblejack.scoring?.MAX_RUN_SCORE || 2000) {
        if (!Number.isFinite(score) || score <= 0) return null;
        if (score >= max * .87) return 'gold';
        if (score >= max * .72) return 'silver';
        return 'bronze';
    }

    function random(index, offset = 0) {
        const value = Math.sin(index * 78.233 + offset * 41.37) * 43758.5453;
        return value - Math.floor(value);
    }

    function shade(hex, amount) {
        const match = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
        if (!match) return hex;
        const value = parseInt(match[1], 16);
        const channel = (shift) => {
            const c = (value >> shift) & 255;
            return Math.round(amount < 0 ? c * (1 + amount) : c + (255 - c) * amount);
        };
        return `#${[16, 8, 0].map((shift) => channel(shift).toString(16).padStart(2, '0')).join('')}`;
    }

    // A smooth closed blob through `points` wobbly points around an ellipse.
    function blob(cx, cy, rx, ry, seed, points = 11, wobble = .13) {
        const pts = [];
        for (let index = 0; index < points; index++) {
            const angle = index / points * Math.PI * 2;
            const r = 1 + (random(seed, index) - .5) * 2 * wobble;
            pts.push([cx + Math.cos(angle) * rx * r, cy + Math.sin(angle) * ry * r]);
        }
        const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const fmt = ([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`;
        let d = `M${fmt(mid(pts.at(-1), pts[0]))}`;
        for (let index = 0; index < pts.length; index++) d += `Q${fmt(pts[index])} ${fmt(mid(pts[index], pts[(index + 1) % pts.length]))}`;
        return `${d}Z`;
    }

    function decorations(kind, cx, cy, color, deep) {
        const parts = [];
        if (kind === 0) {
            parts.push(`<path d="M${cx + 46} ${cy - 30}h16l8 46h-30z" fill="#8fe3ff"/><path d="M${cx + 50} ${cy - 22}v34M${cx + 58} ${cy - 26}v40" stroke="#e9fbff" stroke-width="3"/>`);
            [[-58, -10, 1], [-28, -30, 1.2], [6, -18, .9]].forEach(([dx, dy, s]) => {
                const x = cx + dx;
                const y = cy + dy;
                parts.push(`<path d="M${x} ${y + 26}l3 -${30 * s}" stroke="#4a3328" stroke-width="5" stroke-linecap="round"/>`);
                parts.push(`<ellipse cx="${x + 3}" cy="${y - 6 * s}" rx="${22 * s}" ry="${11 * s}" fill="${deep}" stroke="#120a1d" stroke-width="3"/>`);
                parts.push(`<ellipse cx="${x + 1}" cy="${y - 9 * s}" rx="${13 * s}" ry="${6 * s}" fill="${shade(color, .25)}"/>`);
            });
        } else if (kind === 1) {
            parts.push(`<path d="M${cx - 40} ${cy + 20}q22 -40 44 0z" fill="#2a1530" stroke="#120a1d" stroke-width="3"/>`);
            [[-62, 4, 1], [34, -6, 1.3], [58, 10, .8], [-16, -22, .9]].forEach(([dx, dy, s]) => {
                const x = cx + dx;
                const y = cy + dy;
                parts.push(`<path d="M${x - 9 * s} ${y + 14}l4 -${30 * s} 7 -${10 * s} 7 ${12 * s} 2 ${28 * s}z" fill="#ffb3c8" stroke="#120a1d" stroke-width="3" stroke-linejoin="round"/>`);
                parts.push(`<path d="M${x + 2 * s} ${y - 26 * s}l7 ${12 * s} 2 ${28 * s}h-8z" fill="#c76b9a"/>`);
            });
        } else if (kind === 2) {
            parts.push(`<path d="M${cx - 58} ${cy + 18}l14 -46 28 -12 22 20 4 38z" fill="${deep}" stroke="#120a1d" stroke-width="3" stroke-linejoin="round"/>`);
            parts.push(`<path d="M${cx + 4} ${cy + 18}l10 -58 30 -14 26 26 -4 46z" fill="${shade(color, -.2)}" stroke="#120a1d" stroke-width="3" stroke-linejoin="round"/>`);
            parts.push(`<path d="M${cx + 14} ${cy - 40}l30 -14 26 26" fill="none" stroke="#e8f3ff" stroke-width="5" stroke-linecap="round"/>`);
            parts.push(`<path d="M${cx - 92} ${cy - 44}a14 14 0 0 1 24 -8a16 16 0 0 1 30 4a12 12 0 0 1 4 22h-54a12 12 0 0 1 -4 -18z" fill="#fff" stroke="#120a1d" stroke-width="3"/>`);
        } else if (kind === 3) {
            parts.push(`<path d="M${cx + 20} ${cy + 16}q-4 -34 8 -58" fill="none" stroke="#6b4a2c" stroke-width="7" stroke-linecap="round"/>`);
            parts.push(`<path d="M${cx + 28} ${cy - 42}q-30 -10 -44 8q20 -4 44 -8q-8 -26 -34 -26q22 8 34 26q14 -22 40 -16q-26 2 -40 16q32 0 40 22q-20 -16 -40 -22z" fill="#58c46a" stroke="#120a1d" stroke-width="3" stroke-linejoin="round"/>`);
            [[-50, 0], [-30, 10], [-64, 16]].forEach(([dx, dy]) => parts.push(`<path d="M${cx + dx} ${cy + dy + 18}q-8 -14 0 -26q8 -12 0 -24" fill="none" stroke="#1f8f6e" stroke-width="5" stroke-linecap="round"/>`));
        } else {
            parts.push(`<circle cx="${cx - 26}" cy="${cy}" r="24" fill="none" stroke="#3b2c4f" stroke-width="12" stroke-dasharray="9 7"/><circle cx="${cx - 26}" cy="${cy}" r="14" fill="#6a5687" stroke="#120a1d" stroke-width="3"/>`);
            parts.push(`<path d="M${cx + 2} ${cy - 56}a18 18 0 0 1 32 -10a20 20 0 0 1 36 10a14 14 0 0 1 -4 26h-62a14 14 0 0 1 -2 -26z" fill="#4b3e66" stroke="#120a1d" stroke-width="3"/>`);
            parts.push(`<path d="M${cx + 40} ${cy - 30}l-12 22h12l-8 22 22 -30h-12l8 -14z" fill="#ffe066" stroke="#120a1d" stroke-width="2.5" stroke-linejoin="round"/>`);
        }
        return parts.join('');
    }

    function create(host) {
        const app = host.app;
        const $ = (id) => document.getElementById(id);
        const sections = Object.fromEntries(Object.entries(SECTIONS).map(([name, id]) => [name, $(id)]));
        const hudRoot = $('hud');
        const touchRoot = $('touch-root');
        const wipeEl = $('wipe');
        const announcer = $('announcer');
        const goBanner = $('go-banner');
        let base = 'title';
        let overlay = null;
        let overlayReturn = null;
        let busy = Promise.resolve();
        let lastFocus = new Map();
        let introTimer = 0;
        let goTimer = 0;
        let lastKeyAt = -1e9;
        let worlds = [];
        let nodes = [];
        let selectedKey = '';
        let heroKey = '';
        let tally = null;

        const reduced = () => Boolean(host.reduced?.());
        const sound = (type) => { try { host.sound?.(type); } catch { /* Sound is optional. */ } };
        const focus = (element) => element?.focus?.({ preventScroll: true });
        const screen = () => overlay || base;
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

        function setText(element, value) {
            const text = String(value);
            if (element && element.textContent !== text) element.textContent = text;
        }

        function announce(text) {
            announcer.textContent = '';
            requestAnimationFrame(() => { announcer.textContent = text; });
        }

        // --- layers and focus ---------------------------------------------------

        function visible(element) {
            return element.getClientRects().length > 0 && !element.closest('[hidden], [inert]')
                && getComputedStyle(element).visibility !== 'hidden';
        }

        function activeLayer() {
            if (overlay) return sections[overlay];
            if (base === 'playing' || base === 'intro') return hudRoot;
            return sections[base];
        }

        function focusables(root = activeLayer()) {
            return root ? [...root.querySelectorAll(FOCUSABLE)].filter(visible) : [];
        }

        // A screen opens on its main action (Play, Resume, Next stage...), so a
        // reflex Enter or A press always does the expected thing. The only
        // remembered focus is the button that opened a nested overlay (Settings
        // from Pause, say), which gets focus back when the overlay closes, and
        // the map's selected stage.
        function focusScreen(name, preferred, previous) {
            const root = name === 'playing' ? null : sections[name];
            if (!root) {
                focus(host.canvas);
                return;
            }
            const remembered = NESTED.has(previous) || name === 'map' ? lastFocus.get(name) : null;
            const selectedNode = name === 'map' ? nodes.find((node) => node.key === selectedKey)?.button : null;
            const target = [preferred, remembered, selectedNode, root.querySelector('[data-autofocus]'), focusables(root)[0]]
                .find((element) => element && root.contains(element) && !element.disabled && visible(element));
            focus(target ?? root.querySelector('.panel[tabindex]') ?? root);
        }

        function syncLayers() {
            for (const [name, element] of Object.entries(sections)) {
                const shown = name === overlay || name === base;
                element.hidden = !shown;
                element.inert = shown && Boolean(overlay) && name !== overlay;
            }
            const inRun = base === 'intro' || base === 'playing';
            hudRoot.hidden = !inRun;
            hudRoot.inert = Boolean(overlay) || base === 'intro';
            touchRoot.inert = Boolean(overlay) || base !== 'playing';
            app.dataset.screen = screen();
            if (overlay) app.dataset.under = base;
            else delete app.dataset.under;
            host.canvas?.setAttribute('tabindex', base === 'playing' && !overlay ? '0' : '-1');
        }

        // Spatial focus movement for arrow keys and gamepad d-pads. Rects are
        // read in the app's own frame, which is turned on portrait phones.
        function center(element) {
            const rect = element.getBoundingClientRect();
            const x = rect.left + rect.width / 2;
            const y = rect.top + rect.height / 2;
            if (host.rotated?.()) return [y, window.innerWidth - x];
            return [x, y];
        }

        function moveFocus(direction) {
            // Corner links such as Home stay reachable with Tab but are left out
            // of arrow and d-pad moves, so a stray press never leaves the game.
            const items = focusables().filter((item) => !item.hasAttribute('data-nav-skip') || item === document.activeElement);
            if (!items.length) return false;
            const current = items.includes(document.activeElement) ? document.activeElement : null;
            if (!current) {
                const main = activeLayer()?.querySelector('[data-autofocus]');
                focus(main && items.includes(main) ? main : items[0]);
                return true;
            }
            const [cx, cy] = center(current);
            const [dx, dy] = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[direction];
            let best = null;
            let bestScore = Infinity;
            for (const item of items) {
                if (item === current) continue;
                const [x, y] = center(item);
                const along = (x - cx) * dx + (y - cy) * dy;
                if (along <= 4) continue;
                const across = Math.abs((x - cx) * dy) + Math.abs((y - cy) * dx);
                const score = along + across * 2.2;
                if (score < bestScore) {
                    bestScore = score;
                    best = item;
                }
            }
            if (best) {
                focus(best);
                sound('select');
                return true;
            }
            return false;
        }

        // A scrolling panel body fades out at the bottom while more is below.
        function scrollCue(body) {
            body.toggleAttribute('data-more', body.scrollHeight - body.clientHeight - body.scrollTop > 6);
        }

        function watchScroll(section) {
            const body = section?.querySelector('.panel-body');
            if (!body) return;
            scrollCue(body);
            requestAnimationFrame(() => scrollCue(body));
            setTimeout(() => scrollCue(body), 500);
        }

        app.querySelectorAll('.panel-body').forEach((body) => {
            body.addEventListener('scroll', () => scrollCue(body), { passive: true });
            if (typeof ResizeObserver === 'function') new ResizeObserver(() => scrollCue(body)).observe(body);
        });

        // --- transitions -------------------------------------------------------

        async function wipe(swap, colors = {}) {
            if (typeof wipeEl.animate !== 'function') {
                swap();
                return;
            }
            wipeEl.style.setProperty('--wipe-a', colors.a ?? '#dcf976');
            wipeEl.style.setProperty('--wipe-b', colors.b ?? '#2a1b3f');
            wipeEl.dataset.active = '';
            try {
                if (reduced()) {
                    wipeEl.style.clipPath = 'none';
                    wipeEl.style.background = '#161120';
                    await wipeEl.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, fill: 'forwards' }).finished;
                    swap();
                    await wipeEl.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }).finished;
                } else {
                    sound('whirl');
                    wipeEl.style.opacity = '1';
                    await wipeEl.animate([
                        { clipPath: 'circle(0% at 50% 50%)', transform: 'rotate(0deg)' },
                        { clipPath: 'circle(75% at 50% 50%)', transform: 'rotate(90deg)' },
                    ], { duration: 190, easing: 'cubic-bezier(.5,0,.9,.6)', fill: 'forwards' }).finished;
                    swap();
                    await new Promise((resolve) => requestAnimationFrame(resolve));
                    await wipeEl.animate([
                        { clipPath: 'circle(75% at 50% 50%)', transform: 'rotate(90deg)' },
                        { clipPath: 'circle(0% at 50% 50%)', transform: 'rotate(200deg)' },
                    ], { duration: 220, easing: 'cubic-bezier(.1,.4,.5,1)', fill: 'forwards' }).finished;
                }
            } catch {
                swap();
            } finally {
                wipeEl.getAnimations?.().forEach((animation) => animation.cancel());
                wipeEl.removeAttribute('style');
                delete wipeEl.dataset.active;
            }
        }

        async function closeOverlay() {
            if (!overlay) return;
            const element = sections[overlay];
            if (!reduced() && !element.hidden) {
                element.dataset.closing = '';
                await wait(140);
            }
            delete element.dataset.closing;
            overlay = null;
        }

        // Queues every screen change so quick taps never interleave two moves.
        function go(name, detail = {}) {
            busy = busy.then(() => change(name, detail)).catch((error) => {
                console.error(error);
            });
            return busy;
        }

        async function change(name, detail) {
            const previous = screen();
            if (name === previous && !detail.force) return;
            if (document.activeElement && app.contains(document.activeElement)) lastFocus.set(previous, document.activeElement);

            if (OVERLAYS.has(name)) {
                if (name === 'settings' || name === 'howto') overlayReturn = overlay && overlay !== name ? overlay : null;
                if (overlay) {
                    sections[overlay].hidden = true;
                    overlay = null;
                }
                if (name === 'settings') syncSettings();
                if (name === 'results') prepareResults(detail);
                overlay = name;
                syncLayers();
                host.onScreen?.(name, previous, detail);
                focusScreen(name, detail.focus, previous);
                if (name === 'results') void runTally();
                watchScroll(sections[name]);
                return;
            }

            const needsWipe = !detail.instant && base !== name && !(base === 'intro' && name === 'playing') && !(previous === 'pause' && name === 'playing');
            const arriving = base !== name;
            const swap = () => {
                overlay = null;
                overlayReturn = null;
                if (name !== 'map') clearMapTimers();
                base = name;
                if (name === 'map' && arriving) renderMap(detail.stageKey);
                if (name === 'intro') prepareIntro(detail.stage);
                syncLayers();
                host.onScreen?.(name, previous, detail);
            };
            if (overlay && !needsWipe) await closeOverlay();
            if (needsWipe) await wipe(swap, detail.colors ?? wipeColors(name, detail));
            else swap();

            if (name === 'intro') playIntro(detail.stage);
            else if (name === 'playing') {
                focus(host.canvas);
                if (previous === 'intro') showGo();
            } else focusScreen(name, detail.focus, previous);
        }

        function wipeColors(name, detail) {
            const color = detail.stage?.world?.color;
            if (color) return { a: color, b: shade(color, -.62) };
            if (name === 'map') return { a: '#79f0d8', b: '#1b3b6e' };
            return { a: '#dcf976', b: '#2a1b3f' };
        }

        function back() {
            const current = screen();
            if (current === 'settings' || current === 'howto') {
                const target = overlayReturn;
                overlayReturn = null;
                sound('back');
                return go(target ?? base, { stageKey: selectedKey });
            }
            if (current === 'pause') {
                sound('start');
                return go('playing');
            }
            if (current === 'results') {
                sound('back');
                return go('map', { stageKey: host.currentStage?.()?.key });
            }
            if (current === 'map' || current === 'difficulty') {
                sound('back');
                return go('title');
            }
            return busy;
        }

        // --- title ---------------------------------------------------------------

        function wake() {
            if (app.hasAttribute('data-awake')) return;
            app.setAttribute('data-awake', '');
            host.firstInteraction?.();
        }

        function play() {
            wake();
            host.autoFullscreen?.();
            if (host.hasModes?.() && !host.settings().difficulty) go('difficulty');
            else go('map');
        }

        // --- difficulty ------------------------------------------------------------

        const modeCards = [...sections.difficulty.querySelectorAll('[data-mode]')];

        function syncDifficulty() {
            const mode = host.settings().difficulty;
            modeCards.forEach((card) => card.setAttribute('aria-pressed', String(card.dataset.mode === mode)));
            // Until a choice is made the game plays as Big Devil, so Settings says so.
            sections.settings.querySelectorAll('[data-difficulty]').forEach((button) => {
                button.setAttribute('aria-pressed', String(button.dataset.difficulty === (mode ?? 'big')));
            });
        }

        function drawModeHeroes() {
            for (const card of modeCards) {
                const canvas = card.querySelector('canvas');
                const little = card.dataset.mode === 'little';
                if (host.drawHero?.(canvas, { state: little ? 'idle' : 'run', scale: little ? 1.5 : 1.9, face: 1 })) card.dataset.drawn = '';
            }
        }

        // --- world map ---------------------------------------------------------------

        // A stage named after its world is shown as the world plus its act, so
        // the world's name is not said twice.
        function worldLine(world, stage) {
            return !stage || stage.named ? `World ${world.index} · ${world.title}` : `World ${world.index}`;
        }

        function stageKey(world, stage) {
            return stage ? stage.key : `soon:${world.id}`;
        }

        function nodeOffsets(count) {
            if (count <= 1) return [[0, 0]];
            if (count === 2) return [[-52, 8], [52, -8]];
            return [[-58, 10], [0, -14], [58, 8]].slice(0, count).concat(Array.from({ length: Math.max(0, count - 3) }, (_, index) => [index * 30, 40]));
        }

        // `hidden` is a world index drawn as still locked (with its path dark)
        // so the unlock can play out on screen.
        function renderMapArt(hidden = -1) {
            const svg = $('map-art');
            const parts = ['<defs><radialGradient id="shallow" cx="50%" cy="50%" r="50%"><stop offset="55%" stop-color="#8ee6ff" stop-opacity=".55"/><stop offset="100%" stop-color="#8ee6ff" stop-opacity="0"/></radialGradient>'
                + '<pattern id="blueprint" width="16" height="16" patternUnits="userSpaceOnUse"><path d="M16 0H0V16" fill="none" stroke="#d6e6ff" stroke-opacity=".22" stroke-width="1.5"/></pattern></defs>'];
            for (let index = 0; index < 26; index++) {
                const x = 30 + random(index, 2) * 940;
                const y = 30 + random(index, 9) * 560;
                parts.push(`<path class="wave" d="M${x.toFixed(0)} ${y.toFixed(0)}q8 -7 16 0t16 0" style="animation-delay:-${(random(index, 4) * 4).toFixed(2)}s"/>`);
            }
            const centers = worlds.map((world, index) => ISLANDS[index] ?? [100 + index * 180, index % 2 ? 200 : 400]);
            const open = (world, index) => world.unlocked && index !== hidden;
            for (let index = 0; index + 1 < centers.length; index++) {
                const [x1, y1] = centers[index];
                const [x2, y2] = centers[index + 1];
                const next = worlds[index + 1];
                const state = next.soon ? 'dim' : open(next, index + 1) ? 'lit' : '';
                parts.push(`<path class="path ${state}" data-to="${index + 1}" d="M${x1} ${y1}C${x1 + 90} ${y1} ${x2 - 90} ${y2} ${x2} ${y2}"/>`);
            }
            worlds.forEach((world, index) => {
                const [cx, cy] = centers[index];
                const color = world.color;
                const deep = world.deep ?? shade(color, -.45);
                const nameY = cy < 300 ? cy - 162 : cy + 136;
                if (world.soon) {
                    // Still being built: a blueprint of the island with a sign.
                    parts.push('<g class="island soon">');
                    parts.push(`<path d="${blob(cx, cy + 9, 122, 73, index * 7 + 3)}" class="blueprint"/>`);
                    parts.push(`<path d="${blob(cx, cy + 9, 122, 73, index * 7 + 3)}" class="blueprint-grid"/>`);
                    parts.push(`<g class="ghost">${decorations(world.kind ?? index, cx, cy, color, deep)}</g>`);
                    parts.push(`<g class="soon-sign" transform="rotate(-6 ${cx + 70} ${cy + 56})"><path d="M${cx + 70} ${cy + 60}v34"/><rect x="${cx + 18}" y="${cy + 36}" width="104" height="34" rx="8"/><text x="${cx + 70}" y="${cy + 61}">SOON!</text></g>`);
                    parts.push(`<text class="island-name soon" x="${cx}" y="${nameY}">${escapeXml(world.title)}</text>`);
                    parts.push(`<circle cx="${cx - 114}" cy="${cy - 50}" r="21" fill="#2b4a7e" stroke="#d6e6ff" stroke-width="3" stroke-dasharray="6 5"/><text class="island-num" x="${cx - 114}" y="${cy - 42}" style="fill:#d6e6ff">${world.index}</text>`);
                    parts.push('</g>');
                    return;
                }
                parts.push(`<g class="island${open(world, index) ? '' : ' locked'}" data-world="${index}">`);
                parts.push(`<ellipse cx="${cx}" cy="${cy + 14}" rx="166" ry="114" fill="url(#shallow)"/>`);
                parts.push(`<path d="${blob(cx, cy + 18, 128, 78, index * 7 + 3)}" fill="#120a1d"/>`);
                parts.push(`<path d="${blob(cx, cy + 9, 122, 73, index * 7 + 3)}" fill="#f4d79a" stroke="#120a1d" stroke-width="4"/>`);
                parts.push(`<path d="${blob(cx, cy, 103, 59, index * 7 + 5, 10, .16)}" fill="${color}" stroke="#120a1d" stroke-width="4"/>`);
                parts.push(`<path d="${blob(cx - 10, cy + 12, 78, 33, index * 7 + 9, 9, .2)}" fill="${deep}" opacity=".38"/>`);
                parts.push(decorations(world.kind ?? index, cx, cy, color, deep));
                // Locked worlds keep their colours under a drifting cloud cover.
                parts.push(`<g class="fog"><g class="fog-drift"><ellipse cx="${cx - 58}" cy="${cy - 18}" rx="64" ry="30" opacity=".62"/><ellipse cx="${cx + 50}" cy="${cy + 6}" rx="74" ry="32" opacity=".55"/><ellipse cx="${cx - 6}" cy="${cy + 34}" rx="82" ry="26" opacity=".5"/></g></g>`);
                // Names sit on the open sea: below the low islands, and above the
                // high ones with room for the hero marker between name and island.
                parts.push(`<text class="island-name" x="${cx}" y="${nameY}">${escapeXml(world.title)}</text>`);
                parts.push(`<circle cx="${cx - 114}" cy="${cy - 50}" r="21" fill="${color}" stroke="#120a1d" stroke-width="4"/><text class="island-num" x="${cx - 114}" y="${cy - 42}">${world.index}</text>`);
                parts.push('</g>');
            });
            svg.innerHTML = parts.join('');
            return centers;
        }

        function escapeXml(text) {
            return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        }

        let mapTimers = [];

        function clearMapTimers() {
            mapTimers.forEach(clearTimeout);
            mapTimers = [];
            app.querySelectorAll('.map-stamp').forEach((stamp) => stamp.remove());
        }

        function later(ms, fn) {
            mapTimers.push(setTimeout(fn, ms));
        }

        // Stages that opened since the map was last seen. The first stage of
        // the game never counts as new.
        function freshStages() {
            const seen = host.mapSeen?.();
            if (!seen) return [];
            return worlds.flatMap((world) => world.stages).filter((stage) => stage.unlocked && !seen.has(stage.key) && stage !== worlds[0]?.stages[0]);
        }

        function renderMap(preferredKey) {
            clearMapTimers();
            worlds = host.worlds();
            const fresh = freshStages();
            if (fresh.length) host.markMapSeen?.(fresh.map((stage) => stage.key));
            const unlock = fresh[0] ?? null;
            const newWorld = Boolean(unlock && unlock.world.stages[0] === unlock);
            const animate = Boolean(unlock) && !reduced();
            const centers = renderMapArt(animate && newWorld ? worlds.indexOf(unlock.world) : -1);
            const holder = $('map-nodes');
            holder.replaceChildren();
            nodes = [];
            const template = $('node-template');
            worlds.forEach((world, worldIndex) => {
                const [cx, cy] = centers[worldIndex];
                const items = world.soon || !world.stages.length ? [null] : world.stages;
                const offsets = nodeOffsets(items.length);
                items.forEach((stage, index) => {
                    const button = template.content.firstElementChild.cloneNode(true);
                    const [ox, oy] = offsets[index] ?? [0, 0];
                    const x = cx + ox;
                    const y = cy - 6 + oy;
                    button.style.left = `${x / 10}%`;
                    button.style.top = `${y / 6.2}%`;
                    button.style.setProperty('--world-color', world.color);
                    const label = button.querySelector('.node-label');
                    const pips = button.querySelector('.node-pips');
                    const time = button.querySelector('.node-time');
                    if (!stage) {
                        button.dataset.locked = '';
                        button.dataset.soon = '';
                        button.setAttribute('aria-disabled', 'true');
                        button.setAttribute('aria-label', `World ${world.index}, ${world.title}: coming soon`);
                    } else {
                        setText(label, stage.isBoss ? 'B' : stage.act);
                        if (!stage.unlocked) {
                            button.dataset.locked = '';
                            button.setAttribute('aria-disabled', 'true');
                        }
                        if (animate && stage === unlock) button.dataset.fresh = '';
                        for (let gem = 0; gem < stage.gemTotal; gem++) {
                            const pip = document.createElement('span');
                            pip.className = 'pip';
                            pip.toggleAttribute('data-found', Boolean(stage.record.gems & (1 << gem)));
                            pips.append(pip);
                        }
                        if (stage.medal) button.dataset.medal = stage.medal;
                        setText(time, stage.record.timeMs ? formatTime(stage.record.timeMs / 1000) : '');
                        const status = !stage.unlocked ? 'locked' : stage.record.timeMs
                            ? `best time ${formatTime(stage.record.timeMs / 1000)}, ${stage.gemCount} of ${stage.gemTotal} wind gems${stage.medal ? `, ${stage.medal} medal` : ''}`
                            : 'not cleared yet';
                        const name = stage.named ? `${stage.title}, ` : '';
                        button.setAttribute('aria-label', `World ${world.index}, ${world.title}: ${name}${stage.actLabel}, ${status}`);
                    }
                    const key = stageKey(world, stage);
                    button.dataset.key = key;
                    button.addEventListener('click', () => {
                        if (selectedKey === key && stage?.unlocked) {
                            startStage(stage, button);
                            return;
                        }
                        select(key, true);
                    });
                    holder.append(button);
                    nodes.push({ key, world, stage, button, x, y });
                });
            });
            const totals = host.gemTotals?.();
            if (totals) setText($('total-gems'), `${totals.found} / ${totals.total}`);
            const fallback = nodes.find((node) => node.stage?.unlocked && !node.stage.record.timeMs)
                ?? [...nodes].reverse().find((node) => node.stage?.unlocked) ?? nodes[0];
            const chosen = (unlock && nodes.find((node) => node.stage === unlock))
                ?? nodes.find((node) => node.key === preferredKey && (node.stage?.unlocked || !node.stage)) ?? fallback;
            selectedKey = '';
            heroKey = '';
            if (!chosen) return;
            if (!unlock) {
                select(chosen.key, false, true);
                return;
            }
            // The unlock moment: the path lights up, the new stage pops open and
            // the hero hops across from the stage just cleared.
            const stages = worlds.flatMap((world) => world.stages);
            const from = nodes.find((node) => node.stage === stages[stages.indexOf(unlock) - 1]) ?? chosen;
            select(chosen.key, false, true, animate ? from.key : null);
            announce(`${newWorld ? 'New world' : 'New stage'} unlocked: ${newWorld ? unlock.world.title : `${unlock.title}, ${unlock.actLabel}`}!`);
            const stamp = () => {
                const label = document.createElement('span');
                label.className = 'map-stamp';
                label.setAttribute('aria-hidden', 'true');
                label.textContent = newWorld ? 'New world!' : 'New stage!';
                // Beside the node, on the open sea, clear of the hero marker:
                // to its right, or to its left near the board's right edge.
                const right = chosen.x < 640;
                label.style.left = `${(chosen.x + (right ? 64 : -64)) / 10}%`;
                label.style.top = `${Math.max(40, chosen.y - 64) / 6.2}%`;
                label.style.translate = right ? '0 -50%' : '-100% -50%';
                $('map-board').append(label);
                mapTimers.push(setTimeout(() => label.remove(), 2700));
            };
            if (!animate) {
                stamp();
                return;
            }
            later(450, () => {
                const index = worlds.indexOf(unlock.world);
                $('map-art').querySelector(`.path[data-to="${index}"]`)?.classList.add('lit', 'fresh');
                $('map-art').querySelector(`.island[data-world="${index}"]`)?.classList.remove('locked');
                sound('whirl');
            });
            later(1050, () => {
                delete chosen.button.dataset.fresh;
                chosen.button.dataset.unlocking = '';
                sound('gem');
                stamp();
            });
            later(1400, () => {
                const hero = $('map-hero');
                hero.dataset.hop = '';
                hero.style.left = `${chosen.x / 10}%`;
                hero.style.top = `${chosen.y / 6.2}%`;
                heroKey = chosen.key;
                sound('spring');
            });
            later(2300, () => {
                delete chosen.button.dataset.unlocking;
                delete $('map-hero').dataset.hop;
            });
        }

        function select(key, takeFocus, instant = false, standKey = null) {
            const node = nodes.find((item) => item.key === key);
            if (!node) return;
            const changed = selectedKey !== key;
            selectedKey = key;
            for (const item of nodes) {
                item.button.tabIndex = item === node ? 0 : -1;
                item.button.setAttribute('aria-current', String(item === node));
            }
            // The hero stands on the chosen stage when it can be played, else
            // stays where it was (or on the furthest open stage).
            const stand = nodes.find((item) => item.key === standKey)
                ?? (node.stage?.unlocked ? node
                    : nodes.find((item) => item.key === heroKey && item.stage?.unlocked)
                    ?? [...nodes].reverse().find((item) => item.stage?.unlocked) ?? node);
            heroKey = stand.key;
            const hero = $('map-hero');
            if (instant) hero.style.transition = 'none';
            hero.style.left = `${stand.x / 10}%`;
            hero.style.top = `${stand.y / 6.2}%`;
            if (instant) requestAnimationFrame(() => hero.style.removeProperty('transition'));
            renderStageCard(node, changed && !instant);
            if (changed && !instant) sound('select');
            if (takeFocus) focus(node.button);
        }

        function stepNode(delta) {
            const index = nodes.findIndex((node) => node.key === selectedKey);
            const next = nodes[Math.max(0, Math.min(nodes.length - 1, index + delta))];
            if (next) select(next.key, true);
        }

        function renderStageCard({ world, stage }, pop) {
            const card = $('stage-card');
            card.style.setProperty('--world', world.color);
            setText($('stage-world'), worldLine(world, stage));
            const name = $('stage-name');
            name.replaceChildren(document.createTextNode(stage ? stage.title : world.title));
            if (stage) {
                const act = document.createElement('small');
                act.textContent = stage.actLabel;
                name.append(' ', act);
            }
            const record = stage?.record ?? { timeMs: 0, score: 0, gems: 0 };
            setText($('stage-time'), record.timeMs ? formatTime(record.timeMs / 1000) : '—');
            setText($('stage-score'), record.score ? record.score.toLocaleString() : '—');
            const gemsCell = $('stage-gems');
            const pips = gemsCell.querySelector('.pips');
            pips.replaceChildren();
            const total = stage?.gemTotal ?? 3;
            for (let gem = 0; gem < total; gem++) {
                const pip = document.createElement('span');
                pip.className = 'pip';
                pip.toggleAttribute('data-found', Boolean(record.gems & (1 << gem)));
                pips.append(pip);
            }
            setText(gemsCell.querySelector('.gem-text'), `${stage?.gemCount ?? 0} / ${total}`);
            gemsCell.setAttribute('aria-label', `${stage?.gemCount ?? 0} of ${total}`);
            const playButton = $('stage-play');
            const lock = $('stage-lock');
            let note = '';
            if (!stage) note = `${world.title} is still being built. Coming soon!`;
            else if (!stage.unlocked) note = stage.lockText;
            else if (!record.timeMs) note = stage.teaser || '';
            else if (stage.medal) note = `${stage.medal[0].toUpperCase()}${stage.medal.slice(1)} medal earned!`;
            setText($('stage-note'), note);
            lock.hidden = Boolean(stage?.unlocked);
            playButton.disabled = !stage?.unlocked;
            setText($('stage-play-label'), !stage ? 'Coming soon' : !stage.unlocked ? 'Locked' : record.timeMs ? 'Play again' : 'Play');
            try {
                host.drawStageArt?.($('stage-art'), stage, world);
            } catch {
                // The card still works without its picture.
            }
            if (pop) {
                delete card.dataset.pop;
                void card.offsetWidth;
                card.dataset.pop = '';
            }
        }

        function startStage(stage, trigger) {
            if (!stage?.unlocked) return;
            if (trigger) lastFocus.set('map', trigger);
            host.markMapSeen?.([stage.key]);
            wake();
            go('intro', { stage });
        }

        // --- act title card ------------------------------------------------------------

        function prepareIntro(stage) {
            const section = sections.intro;
            section.style.setProperty('--world', stage.world.color);
            delete section.dataset.play;
            setText($('intro-world'), worldLine(stage.world, stage));
            setText($('intro-name'), stage.title);
            setText($('intro-act'), stage.actLabel);
            hud.reset(stage);
        }

        function playIntro(stage) {
            const section = sections.intro;
            void section.offsetWidth;
            section.dataset.play = '';
            announce(`${stage.title}, ${stage.actLabel}. Get ready!`);
            clearTimeout(introTimer);
            introTimer = setTimeout(() => {
                if (base === 'intro' && !overlay) go('playing', { from: 'intro' });
            }, ACT_CARD_MS);
        }

        function showGo() {
            clearTimeout(goTimer);
            goBanner.hidden = false;
            goBanner.style.animation = 'none';
            void goBanner.offsetWidth;
            goBanner.style.removeProperty('animation');
            announce('Go!');
            sound('checkpoint');
            goTimer = setTimeout(() => { goBanner.hidden = true; }, reduced() ? 600 : GO_MS);
        }

        // --- HUD ---------------------------------------------------------------------------

        const hud = (() => {
            const seedPill = $('hud-seeds');
            const seedStat = $('seed-stat');
            const gemRoot = $('gem-pips');
            const timeStat = $('time-stat');
            const routeFill = $('route-fill');
            const routeRunner = $('route-runner');
            const whirl = $('whirl-meter');
            const whirlFill = $('whirl-fill');
            const notice = $('notice');
            const hint = $('hint');
            const last = { seeds: -1, gems: -1, gemTotal: -1, time: '', progress: -1, wind: -1, ready: null, empty: false };
            let noticeTimer = 0;
            // Seeds knocked loose: the counter counts down to what is left and a
            // "-N" drops off the pill.
            const DROP_MS = 450;
            let drop = null;
            let dropTimer = 0;
            const dropChip = document.createElement('span');
            dropChip.className = 'seed-drop';
            dropChip.setAttribute('aria-hidden', 'true');
            dropChip.hidden = true;
            seedPill.append(dropChip);

            // The pill shakes and reddens for a moment, then settles back.
            let scatterTimer = 0;
            function shakePill() {
                restart(seedPill, 'data-scatter');
                clearTimeout(scatterTimer);
                scatterTimer = setTimeout(() => seedPill.removeAttribute('data-scatter'), 700);
            }

            function showSeeds(seeds) {
                if (!drop) {
                    setText(seedStat, seeds);
                    return;
                }
                const t = Math.min(1, (performance.now() - drop.start) / DROP_MS);
                const eased = 1 - (1 - t) ** 2;
                setText(seedStat, Math.round(drop.from + (seeds - drop.from) * eased));
                if (t >= 1) drop = null;
            }

            function restart(element, attribute) {
                element.removeAttribute(attribute);
                void element.offsetWidth;
                element.setAttribute(attribute, '');
            }

            function pips(total) {
                if (last.gemTotal === total) return;
                last.gemTotal = total;
                gemRoot.replaceChildren(...Array.from({ length: total }, () => {
                    const pip = document.createElement('span');
                    pip.className = 'pip';
                    pip.setAttribute('aria-hidden', 'true');
                    return pip;
                }));
                last.gems = -1;
            }

            return {
                reset(stage) {
                    last.seeds = -1;
                    last.gems = -1;
                    last.time = '';
                    last.progress = -1;
                    last.wind = -1;
                    pips(stage?.gemTotal ?? 3);
                    seedPill.removeAttribute('data-bump');
                    seedPill.removeAttribute('data-scatter');
                    clearTimeout(scatterTimer);
                    seedPill.removeAttribute('data-empty');
                    last.empty = false;
                    drop = null;
                    clearTimeout(dropTimer);
                    dropChip.hidden = true;
                    notice.hidden = true;
                    hint.hidden = true;
                },
                update({ seeds, empty = false, gems, gemTotal, time, progress, wind, ready }) {
                    if (seeds !== last.seeds) {
                        if (last.seeds >= 0 && seeds > last.seeds) {
                            drop = null;
                            restart(seedPill, 'data-bump');
                        }
                        if (last.seeds > 0 && seeds < last.seeds && !drop) shakePill();
                        last.seeds = seeds;
                    }
                    if (drop || seedStat.textContent !== String(seeds)) showSeeds(seeds);
                    if (Boolean(empty) !== last.empty) {
                        last.empty = Boolean(empty);
                        seedPill.toggleAttribute('data-empty', last.empty);
                    }
                    pips(gemTotal);
                    if (gems !== last.gems) {
                        last.gems = gems;
                        [...gemRoot.children].forEach((pip, index) => pip.toggleAttribute('data-found', index < gems));
                        gemRoot.setAttribute('aria-label', `${gems} of ${gemTotal} wind gems`);
                    }
                    const timeText = formatTime(time);
                    if (timeText !== last.time) {
                        last.time = timeText;
                        setText(timeStat, timeText);
                    }
                    const route = Math.round(Math.max(0, Math.min(1, progress)) * 400) / 400;
                    if (route !== last.progress) {
                        last.progress = route;
                        routeFill.style.transform = `scaleX(${route})`;
                        routeRunner.style.transform = `translateX(${route * 100}%)`;
                    }
                    const power = Math.round(Math.max(0, Math.min(1, wind)) * 100);
                    if (power !== last.wind) {
                        last.wind = power;
                        whirlFill.style.transform = `scaleX(${power / 100})`;
                        whirl.setAttribute('aria-valuenow', String(power));
                    }
                    if (ready !== last.ready) {
                        last.ready = ready;
                        whirl.dataset.ready = String(Boolean(ready));
                    }
                },
                // count seeds knocked loose, `left` still held.
                scatter(count = 0, left = null) {
                    shakePill();
                    if (!(count > 0)) return;
                    if (!reduced()) drop = { from: Number.isFinite(left) ? left + count : Number(seedStat.textContent) || count, start: performance.now() };
                    setText(dropChip, `\u2212${count}`);
                    dropChip.hidden = false;
                    restart(dropChip, 'data-show');
                    clearTimeout(dropTimer);
                    dropTimer = setTimeout(() => { dropChip.hidden = true; }, 1100);
                },
                notice(text, seconds = 1.2) {
                    setText(notice, text);
                    notice.hidden = false;
                    notice.style.animation = 'none';
                    void notice.offsetWidth;
                    notice.style.removeProperty('animation');
                    clearTimeout(noticeTimer);
                    noticeTimer = setTimeout(() => { notice.hidden = true; }, seconds * 1000);
                },
                hint(text) {
                    if (!text) {
                        hint.hidden = true;
                        return;
                    }
                    setText(hint, text);
                    hint.hidden = false;
                },
                clearMessages() {
                    clearTimeout(noticeTimer);
                    notice.hidden = true;
                    hint.hidden = true;
                },
            };
        })();

        // --- results -------------------------------------------------------------------

        const resultsPanel = $('results');
        const rows = Object.fromEntries([...resultsPanel.querySelectorAll('[data-row]')].map((row) => [row.dataset.row, row]));

        const resultHero = $('screen-results').querySelector('.result-hero');

        function prepareResults(data) {
            tally?.cancel();
            if (host.drawHero?.(resultHero.querySelector('canvas'), { state: 'idle', scale: 2.4, face: 1 })) resultHero.dataset.drawn = '';
            resultsPanel.style.setProperty('--world', data.stage?.world?.color ?? '#79f0d8');
            setText($('result-course'), data.kicker);
            setText($('result-title'), data.title);
            // maxSeeds is the stage's cap for full seed points; a haul past it
            // is still shown in full.
            setText($('result-seeds'), data.seeds >= data.maxSeeds ? `${data.seeds} · max!` : `${data.seeds} / ${data.maxSeeds}`);
            setText($('result-gems'), `${data.gems} / ${data.gemTotal}`);
            setText($('result-time'), formatTime(data.time));
            rows.clear.querySelector('.tally-detail').textContent = '';
            for (const row of Object.values(rows)) {
                row.removeAttribute('data-on');
                row.removeAttribute('data-slam');
                const strong = row.querySelector('strong');
                if (strong) strong.textContent = data.parts ? '0' : '';
            }
            rows.clear.hidden = !data.parts;
            rows.total.hidden = data.total === null;
            setText($('result-score'), '0');
            const medal = $('result-medal');
            medal.hidden = true;
            medal.dataset.medal = data.medal ?? '';
            setText(medal.querySelector('.medal-name'), data.medal ? `${data.medal} medal` : '');
            const best = $('result-best');
            best.hidden = true;
            setText(best, data.best.time && data.best.score ? 'New best!' : data.best.time ? 'New best time!' : 'New best score!');
            setResultSync(data.sync);
            setText($('result-announce'), '');
            const next = $('next-button');
            setText(next, data.next ? 'Next stage' : 'World map');
            next.dataset.target = data.next ? 'next' : 'map';
            $('courses-button').hidden = !data.next;
            tally = { data, cancel() {}, finish() {} };
        }

        function setResultSync(text) {
            const line = $('result-sync');
            setText(line, text ?? '');
            line.hidden = !text;
        }

        async function runTally() {
            const { data } = tally;
            let skipped = false;
            let cancelled = false;
            const steps = [];
            if (data.parts) {
                steps.push(['clear', data.parts.clear], ['seeds', data.parts.seeds], ['gems', data.parts.gems], ['time', data.parts.time]);
            } else {
                steps.push(['seeds', null], ['gems', null], ['time', null]);
            }
            const finish = () => {
                for (const [row, value] of steps) {
                    rows[row].dataset.on = '';
                    if (value !== null) rows[row].querySelector('strong').textContent = value.toLocaleString();
                }
                if (data.total !== null) {
                    rows.total.dataset.on = '';
                    setText($('result-score'), data.total.toLocaleString());
                }
            };
            let release = () => {};
            const skip = new Promise((resolve) => { release = resolve; });
            // Pauses end at once when the player skips (or leaves).
            const delay = (ms) => Promise.race([wait(ms), skip]);
            tally.cancel = () => {
                cancelled = true;
                release();
            };
            tally.finish = () => {
                skipped = true;
                release();
            };
            resultsPanel.dataset.counting = '';
            const count = (element, value, duration) => new Promise((resolve) => {
                const start = performance.now();
                let lastTick = 0;
                const step = (now) => {
                    if (cancelled) return resolve();
                    if (skipped) {
                        element.textContent = value.toLocaleString();
                        return resolve();
                    }
                    const t = skipped ? 1 : Math.min(1, (now - start) / duration);
                    const eased = 1 - (1 - t) ** 3;
                    element.textContent = Math.round(value * eased).toLocaleString();
                    if (now - lastTick > 75 && t < 1) {
                        lastTick = now;
                        sound('seed');
                    }
                    if (t < 1) requestAnimationFrame(step);
                    else resolve();
                };
                requestAnimationFrame(step);
            });
            const fast = reduced();
            await delay(fast ? 0 : 420);
            for (const [row, value] of steps) {
                if (cancelled) return;
                if (skipped) break;
                rows[row].dataset.on = '';
                if (value !== null && !fast) await count(rows[row].querySelector('strong'), value, Math.min(700, 260 + value * .6));
                else if (value !== null) rows[row].querySelector('strong').textContent = value.toLocaleString();
                if (!skipped && !fast) await delay(110);
            }
            if (cancelled) return;
            if (data.total !== null) {
                rows.total.dataset.on = '';
                if (!skipped && !fast) await count($('result-score'), data.total, 650);
                setText($('result-score'), data.total.toLocaleString());
                rows.total.dataset.slam = '';
                sound('boost');
            }
            finish();
            if (cancelled) return;
            delete resultsPanel.dataset.counting;
            const medal = $('result-medal');
            if (data.medal) {
                if (!skipped && !fast) await delay(180);
                medal.hidden = false;
                // Not the finish sting again: it would duck the results tune.
                sound('gem');
            }
            if (data.best.time || data.best.score) {
                if (!skipped && !fast) await delay(260);
                $('result-best').hidden = false;
                sound('checkpoint');
            }
            const summary = [
                data.title,
                data.total !== null ? `Score ${data.total.toLocaleString()}.` : '',
                `${data.seeds} skyseeds, ${data.gems} of ${data.gemTotal} wind gems, time ${formatTime(data.time)}.`,
                data.medal ? `${data.medal} medal.` : '',
                data.best.time || data.best.score ? $('result-best').textContent : '',
            ].filter(Boolean).join(' ');
            setText($('result-announce'), summary);
            if (screen() === 'results' && (!document.activeElement || !resultsPanel.contains(document.activeElement) || document.activeElement === resultsPanel)) focus($('next-button'));
        }

        function skipTally() {
            if (resultsPanel.hasAttribute('data-counting')) {
                tally?.finish();
                return true;
            }
            return false;
        }

        // --- settings ------------------------------------------------------------------------

        function syncSettings() {
            const values = host.settings();
            app.querySelectorAll('[data-setting]').forEach((button) => {
                const key = button.dataset.setting;
                const on = key === 'fullscreen' ? Boolean(host.fullscreen?.active()) : Boolean(values[key]);
                button.setAttribute('aria-pressed', String(on));
            });
            $('fullscreen-row').hidden = !host.fullscreen?.supported();
            syncDifficulty();
        }

        function toggleSetting(key) {
            if (key === 'fullscreen') {
                void Promise.resolve(host.fullscreen?.toggle()).finally(syncSettings);
                return;
            }
            const values = host.settings();
            host.setSetting(key, !values[key]);
            syncSettings();
        }

        // --- input -----------------------------------------------------------------------------

        function handleAction(action, event) {
            const current = screen();
            if (current === 'title') wake();
            if (current === 'results' && skipTally()) return true;
            if (action === 'pause') {
                if (current === 'playing') host.requestPause?.();
                else if (current === 'pause') {
                    sound('start');
                    go('playing');
                } else if (current === 'title') play();
                else return false;
                return true;
            }
            if (action === 'back') {
                if (current === 'playing') {
                    host.requestPause?.();
                    return true;
                }
                if (current === 'title' || current === 'intro') return false;
                back();
                return true;
            }
            if (current === 'playing' || current === 'intro') return false;
            if (action === 'confirm') {
                const target = document.activeElement;
                if (target && activeLayer()?.contains(target) && target.matches('button, a[href]')) {
                    if (!event) target.click();
                    return Boolean(!event);
                }
                if (current === 'title') {
                    play();
                    return true;
                }
                const fallback = activeLayer()?.querySelector('[data-autofocus]');
                if (fallback && !fallback.disabled) {
                    fallback.click();
                    return true;
                }
                return false;
            }
            if (current === 'map' && document.activeElement?.classList.contains('map-node')) {
                stepNode(action === 'left' || action === 'up' ? -1 : 1);
                return true;
            }
            return moveFocus(action);
        }

        document.addEventListener('keydown', (event) => {
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            lastKeyAt = performance.now();
            const current = screen();
            if (current === 'title') wake();
            if (current === 'results' && skipTally()) {
                event.preventDefault();
                return;
            }
            let action = KEY_ACTIONS[event.code] ?? KEY_ACTIONS[event.key];
            if (event.code === 'KeyP') action = 'pause';
            if (event.code === 'Escape' && (current === 'playing' || current === 'pause')) action = 'pause';
            if (!action) return;
            if (action === 'back' && event.code === 'Backspace' && event.target?.matches?.('input, textarea')) return;
            if (current === 'playing' && action !== 'pause') return;
            if (action === 'confirm' && event.target?.matches?.('button, a[href]')) return;
            if (event.repeat && (action === 'pause' || action === 'back')) {
                event.preventDefault();
                return;
            }
            if (handleAction(action, event)) event.preventDefault();
        });

        app.addEventListener('pointerdown', (event) => {
            if (screen() === 'title') wake();
            if (screen() === 'results' && skipTally()) event.preventDefault();
        });

        // "Tap to play": a tap anywhere on the title art starts, except on its
        // buttons, links and status chips.
        sections.title.addEventListener('click', (event) => {
            if (screen() !== 'title' || event.target.closest?.('button, a, .chip, .title-chips')) return;
            play();
        });

        // Menu actions from the input module (gamepads, and keys if it was asked
        // to send them). Keys are handled above, so a key action right after
        // a keydown is ignored rather than acted on twice.
        function menuAction(name, info) {
            const action = MENU_ALIASES[String(name ?? '').toLowerCase()];
            if (!action) return false;
            if (info?.device !== 'gamepad' && performance.now() - lastKeyAt < 150) return false;
            return handleAction(action, null);
        }

        // --- wiring --------------------------------------------------------------------------------

        $('play-button').addEventListener('click', play);
        $('settings-button').addEventListener('click', () => go('settings'));
        $('howto-button').addEventListener('click', () => go('howto'));
        $('stage-play').addEventListener('click', () => {
            const node = nodes.find((item) => item.key === selectedKey);
            if (node?.stage) startStage(node.stage, node.button);
        });
        $('pause-button').addEventListener('click', () => host.requestPause?.());
        $('resume-button').addEventListener('click', () => go('playing'));
        // A tap made while another finger is down (a thumb resting on ▶)
        // fires no click, so Pause and Resume would ignore it mid-run: those
        // two take such a tap as a click (and a real click that follows it,
        // where a browser does send one, is not counted twice).
        (() => {
            const MULTI_TAP = '#pause-button, #resume-button';
            const touches = new Map();
            let synthetic = null;
            const listen = (type, handler) => window.addEventListener(type, handler, { capture: true, passive: true });
            listen('pointerdown', (event) => {
                if (event.pointerType !== 'touch') return;
                for (const entry of touches.values()) entry.multi = true;
                touches.set(event.pointerId, { button: event.target?.closest?.(MULTI_TAP) ?? null, multi: touches.size > 0 });
            });
            listen('pointercancel', (event) => touches.delete(event.pointerId));
            listen('pointerup', (event) => {
                const entry = touches.get(event.pointerId);
                touches.delete(event.pointerId);
                const button = entry?.button;
                if (!button || !entry.multi || button.disabled || button.closest('[hidden], [inert]')) return;
                const under = document.elementFromPoint?.(event.clientX, event.clientY);
                if (!under || !button.contains(under)) return;
                synthetic = { button, at: performance.now() };
                button.click();
            });
            app.addEventListener('click', (event) => {
                if (!event.isTrusted || !synthetic) return;
                const recent = performance.now() - synthetic.at < 600 && synthetic.button.contains(event.target);
                synthetic = null;
                if (recent) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                }
            }, true);
        })();
        $('restart-button').addEventListener('click', () => {
            const stage = host.currentStage?.();
            if (stage) go('intro', { stage });
        });
        $('replay-button').addEventListener('click', () => {
            const stage = host.currentStage?.();
            if (stage) go('intro', { stage });
        });
        $('next-button').addEventListener('click', () => {
            if (skipTally()) return;
            const next = host.nextStage?.();
            if ($('next-button').dataset.target === 'next' && next) go('intro', { stage: next });
            else go('map', { stageKey: host.currentStage?.()?.key });
        });
        resultsPanel.addEventListener('click', (event) => {
            if (resultsPanel.hasAttribute('data-counting')) {
                event.stopPropagation();
                skipTally();
            }
        }, true);
        app.addEventListener('click', (event) => {
            const button = event.target.closest?.('[data-action], [data-setting], [data-mode], [data-difficulty]');
            if (!button || !app.contains(button)) return;
            if (button.dataset.action === 'back') back();
            else if (button.dataset.action === 'settings') go('settings');
            else if (button.dataset.action === 'map') go('map', { stageKey: host.currentStage?.()?.key });
            else if (button.dataset.setting) toggleSetting(button.dataset.setting);
            else if (button.dataset.difficulty) {
                host.setSetting('difficulty', button.dataset.difficulty);
                syncDifficulty();
            } else if (button.dataset.mode) {
                host.setSetting('difficulty', button.dataset.mode);
                syncDifficulty();
                go('map');
            }
        });
        // Menu sounds: a bright start for anything that sets off play, a soft
        // tick for everything else. Back buttons sound from back() itself.
        const STARTS = '#play-button, #stage-play, #next-button, #replay-button, #restart-button, #resume-button, .mode-card';
        app.addEventListener('click', (event) => {
            const button = event.target.closest?.('.btn, .toggle-chip, .switch, .segmented button, .mode-card, .corner-button, .round-button, .hud-button');
            if (!button || button.disabled || button.matches('[data-action="back"]')) return;
            sound(button.matches(STARTS) ? 'start' : 'select');
        });

        drawModeHeroes();
        syncSettings();
        syncLayers();
        app.toggleAttribute('data-ui-ready', true);

        return {
            go,
            back,
            get screen() { return screen(); },
            get base() { return base; },
            hud,
            announce,
            menuAction,
            setResultSync,
            syncSettings,
            refreshMap() { if (base === 'map') renderMap(selectedKey); },
            focusTitle() { focusScreen('title'); },
        };
    }

    const ui = { create, formatTime, medalFor, shade };
    Rumblejack.ui = ui;
    if (typeof module !== 'undefined' && module.exports) module.exports = ui;
})();
