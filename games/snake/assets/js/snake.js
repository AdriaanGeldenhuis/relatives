(() => {
    const { Run, MODES, CLASSIC_PACE, POINTS_PER_FRUIT, dailyDate, dailyRandom, swipeDirection } = SnakeEngine;
    const byId = id => document.getElementById(id);
    const arcade = byId('arcade');
    const canvas = byId('game-canvas');
    const playfield = byId('playfield');
    const focusButton = byId('focus-btn');
    const pad = byId('direction-pad');
    const sprintClock = byId('sprint-clock');
    const sprintTime = byId('sprint-time');
    const sprintMeter = byId('sprint-meter');
    const board = new SnakeRenderer.Board(canvas);
    const preview = new SnakeRenderer.Board(byId('skin-preview'), 12, 3);
    const dialog = byId('customize-dialog');
    const modeButtons = [...document.querySelectorAll('.mode-button')];
    const directionButtons = [...document.querySelectorAll('.direction')];
    const themeButtons = [...document.querySelectorAll('#theme-options button')];
    const scopeButtons = [...document.querySelectorAll('[data-scope]')];
    const rankRange = byId('rank-range');
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const playerId = SnakeStorage.init(document.body.dataset.userId);
    const fromOfflineShell = document.body.dataset.offlineShell === 'true';
    const keyDirections = {
        arrowup: 'up', w: 'up', arrowright: 'right', d: 'right',
        arrowdown: 'down', s: 'down', arrowleft: 'left', a: 'left'
    };
    const physicalDirections = { KeyW: 'up', KeyD: 'right', KeyS: 'down', KeyA: 'left' };
    const screens = { idle: 'start-screen', ready: 'ready-screen', paused: 'pause-screen', over: 'gameover-screen' };
    const arenaLabels = { idle: 'Ready', ready: 'Get ready', playing: 'In play', paused: 'Paused', over: 'Run ended' };
    const resultDetails = {
        wall: 'You hit a wall.', body: 'You ran into your tail.', win: 'You filled every tile.', time: 'You survived the full minute.'
    };
    const resultTitles = { win: 'Arena cleared', time: 'Sprint complete' };
    const modeDescriptions = {
        classic: 'Eat. Grow. Stay alive.',
        zen: 'Wrap the edges. Find your rhythm.',
        sprint: 'Chase a new daily best in 60 seconds.'
    };
    const syncLabels = {
        online: 'Online', offline: 'Offline', syncing: 'Syncing', pending: 'Sync pending',
        local: 'Local play', session: 'Sign in to sync'
    };
    const resultMessages = {
        synced: 'Ranked score synced.',
        queued: 'Saved on this device. Sync pending.',
        personal: 'Saved to your personal scores.'
    };
    const notes = {
        go: [[440, 0, .07], [660, .065, .09]],
        fruit: [[693, 0, .065], [1040, .055, .11]],
        over: [[210, 0, .11], [140, .08, .18]],
        win: [[523, 0, .1], [659, .09, .1], [784, .18, .1], [1047, .27, .23]]
    };
    const swatches = [
        ['Blue', '#2f80ed'], ['Coral', '#eb5757'], ['Sky', '#56ccf2'], ['Ocean', '#2d9cdb'], ['Jade', '#27ae60'],
        ['Gold', '#f2c94c'], ['Orange', '#f2994a'], ['Purple', '#9b51e0'], ['Lilac', '#bb6bd9'], ['Mint', '#6fcf97'],
        ['Emerald', '#219653'], ['Red', '#e74c3c'], ['Charcoal', '#333333'], ['Silver', '#bdbdbd'], ['White', '#ffffff'],
        ['Cyan', '#00c2ff'], ['Pink', '#ff00a8'], ['Neon green', '#00ff85'], ['Honey', '#ffd166'], ['Salmon', '#ff6b6b']
    ];

    let mode = 'classic';
    let run = new Run(mode);
    let state = 'idle';
    let animationFrame = 0;
    let readyUntil = 0;
    let lastFrame = 0;
    let moveElapsed = 0;
    let remaining = 0;
    let sprintDate = '';
    let progress = 1;
    let startedAt = null;
    let eaten = null;
    let pickup = null;
    let impact = null;
    let gesture = null;
    let padGesture = null;
    let scope = 'family';
    let rankData = null;
    let rankLoad = 0;
    let previousSyncStatus = null;
    let audio = null;
    let soundEnabled = SnakeStorage.read('snake_sound') !== 'off';
    let theme = SnakeStorage.read('snake_theme') || 'neon';
    let colors = SnakeStorage.getSnakeColors();
    let face = SnakeStorage.read('snake_custom_face') || '';
    let returnToResume = false;

    function scoreText(score) {
        return String(score).padStart(3, '0');
    }

    function announce(message) {
        byId('game-announcement').textContent = message;
    }

    function draw(time = performance.now()) {
        board.render(run, progress, time, { eaten, hit: impact, fruit: pickup ?? run.fruit, reduced: motion.matches });
    }

    function bestKey() {
        return mode === 'sprint' ? 'sprint_' + sprintDate : mode;
    }

    function updateStats() {
        const displayedScore = scoreText(run.score - (pickup ? POINTS_PER_FRUIT : 0));
        byId('current-score').textContent = displayedScore;
        byId('focus-score').textContent = displayedScore;
        byId('best-score').textContent = scoreText(SnakeStorage.getBestScore(bestKey()));
        byId('snake-length').textContent = String(run.segments.length - Number(Boolean(pickup))).padStart(2, '0');
        byId('snake-speed').textContent = (CLASSIC_PACE / run.delay).toFixed(2) + '×';
    }

    function updateClock() {
        if (mode !== 'sprint') return;

        const seconds = Math.ceil(remaining / 1000);
        const text = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
        if (sprintTime.textContent !== text) sprintTime.textContent = text;
        sprintClock.classList.toggle('is-low', seconds <= 10);
        sprintMeter.style.setProperty('--time-left', String(remaining / MODES.sprint.duration));
        sprintMeter.classList.toggle('is-low', seconds <= 10);
    }

    function setState(next) {
        state = next;
        arcade.dataset.state = next;
        byId('arena-label').textContent = arenaLabels[next];
        for (const [screen, id] of Object.entries(screens)) byId(id).hidden = next !== screen;

        const steering = next === 'playing' || next === 'ready';
        byId('pause-btn').disabled = !steering;
        sprintMeter.hidden = mode !== 'sprint' || next === 'idle';
        directionButtons.forEach(button => { button.disabled = !steering; });
        modeButtons.forEach(button => { button.disabled = next !== 'idle' && next !== 'over'; });
    }

    function resetRun() {
        sprintDate = mode === 'sprint' ? dailyDate() : '';
        run = new Run(mode, sprintDate ? dailyRandom(sprintDate) : Math.random);
        moveElapsed = 0;
        remaining = MODES[mode].duration ?? 0;
        progress = 1;
        eaten = pickup = impact = null;
        draw();
        updateStats();
        updateClock();
    }

    function chooseMode(next) {
        if (mode === next) return;

        mode = next;
        arcade.dataset.mode = mode;
        playfield.dataset.mode = mode;
        byId('cover-mode').textContent = mode === 'sprint' ? MODES[mode].title : MODES[mode].title + ' mode';
        byId('cover-description').textContent = modeDescriptions[mode];
        byId('best-label').textContent = mode === 'sprint' ? 'Daily best' : 'Personal best';
        sprintClock.hidden = mode !== 'sprint';
        modeButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mode === mode)));
        resetRun();
        setState('idle');
    }

    function toggleFocus(active = arcade.dataset.focus !== 'true') {
        arcade.dataset.focus = String(active);
        document.body.classList.toggle('focus-play', active);
        focusButton.setAttribute('aria-pressed', String(active));
        focusButton.querySelector('[data-enter-focus]').hidden = active;
        focusButton.querySelector('[data-exit-focus]').hidden = !active;
        focusButton.querySelector('.focus-label').textContent = active ? 'Exit focus' : 'Focus';
        focusButton.title = active ? 'Exit focus (F)' : 'Focus view (F)';
        if (state === 'playing' || state === 'ready') canvas.focus({ preventScroll: true });
        else focusButton.focus({ preventScroll: true });
    }

    function enableAudio() {
        if (!soundEnabled) return;
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;

        try {
            audio ??= new Audio();
            if (audio.state === 'suspended') audio.resume().catch(() => {});
        } catch {
            // Audio is optional on restricted WebViews.
        }
    }

    function playSound(cue) {
        if (!soundEnabled || audio?.state !== 'running') return;

        for (const [frequency, offset, duration] of notes[cue]) {
            const start = audio.currentTime + offset;
            const tone = audio.createOscillator();
            const gain = audio.createGain();
            tone.type = 'triangle';
            tone.frequency.value = frequency;
            gain.gain.setValueAtTime(.001, start);
            gain.gain.exponentialRampToValueAtTime(.062, start + .013);
            gain.gain.exponentialRampToValueAtTime(.001, start + duration);
            tone.connect(gain).connect(audio.destination);
            tone.start(start);
            tone.stop(start + duration);
        }
    }

    function updateSound() {
        const button = byId('sound-btn');
        button.setAttribute('aria-pressed', String(soundEnabled));
        button.querySelector('[data-sound-on]').hidden = !soundEnabled;
        button.querySelector('[data-sound-off]').hidden = soundEnabled;
    }

    function stopLoop() {
        cancelAnimationFrame(animationFrame);
        animationFrame = 0;
        gesture = padGesture = null;
        directionButtons.forEach(button => button.classList.remove('pressed'));
    }

    function ready(delay, label) {
        lastFrame = performance.now();
        readyUntil = lastFrame + delay;
        byId('ready-label').textContent = label;
        setState('ready');
        announce(label);
        canvas.focus({ preventScroll: true });
        animationFrame = requestAnimationFrame(loop);
    }

    function start() {
        enableAudio();
        stopLoop();
        resetRun();
        startedAt = new Date();
        ready(800, 'Get ready');
    }

    function pause(moveFocus = true) {
        if (state !== 'ready' && state !== 'playing') return;

        stopLoop();
        run.turns.length = 0;
        setState('paused');
        announce('Game paused.');
        if (moveFocus) byId('resume-btn').focus({ preventScroll: true });
    }

    function resume() {
        if (state !== 'paused') return;

        enableAudio();
        ready(550, 'Get ready');
    }

    function finish(outcome) {
        const finished = run;
        const endTime = new Date();
        const wasRanked = mode === 'classic';
        stopLoop();
        progress = 1;
        impact = run.collision;
        draw();
        setState('over');

        const newBest = SnakeStorage.saveBestScore(bestKey(), run.score);
        byId('record-label').hidden = !newBest;
        byId('result-title').textContent = resultTitles[outcome] ?? 'Run complete';
        byId('result-detail').textContent = resultDetails[outcome];
        byId('final-score').textContent = scoreText(run.score);
        byId('final-score').setAttribute('aria-label', 'Final score ' + run.score);
        byId('score-status').textContent = wasRanked ? 'Saving score…' : resultMessages.personal;
        updateStats();
        announce(resultDetails[outcome] + ' Final score ' + run.score + (newBest ? '. New personal best.' : '.'));
        byId('playagain-btn').focus({ preventScroll: true });
        playSound(outcome === 'win' || outcome === 'time' ? 'win' : 'over');

        if (wasRanked) {
            const record = SnakeStorage.createScoreRecord(run.score, startedAt, endTime);
            SnakeAPI.submitScoreWithFallback(record).then(status => {
                if (run === finished) byId('score-status').textContent = resultMessages[status];
            }).catch(() => {
                if (run === finished) byId('score-status').textContent = resultMessages.queued;
            });
        }
    }

    function showPickup(time) {
        if (!pickup) return;
        eaten = { ...pickup, time };
        pickup = null;
        updateStats();
        playSound('fruit');
    }

    function loop(time) {
        let elapsed = Math.max(0, time - lastFrame);
        lastFrame = time;

        if (state === 'ready' && time >= readyUntil) {
            elapsed = Math.min(elapsed, time - readyUntil);
            setState('playing');
            announce('Go.');
            playSound('go');
        }
        if (state === 'playing') {
            if (mode === 'sprint') {
                elapsed = Math.min(remaining, elapsed);
                remaining -= elapsed;
                updateClock();
            }

            moveElapsed += Math.min(100, elapsed);
            while (moveElapsed >= run.delay) {
                showPickup(time);
                moveElapsed -= run.delay;
                const fruit = run.fruit;
                const outcome = run.step();
                if (outcome === 'wall' || outcome === 'body' || outcome === 'win') {
                    finish(outcome);
                    return;
                }
                if (outcome === 'fruit') pickup = fruit;
            }
            if (mode === 'sprint' && remaining === 0) {
                showPickup(time);
                finish('time');
                return;
            }
            progress = Math.min(1, moveElapsed / run.delay);
            // Keep the fruit visible until the head reaches it on the animated step.
            if (motion.matches || theme === 'classic' || progress >= .62) showPickup(time);
        }

        draw(time);
        animationFrame = requestAnimationFrame(loop);
    }

    function turn(direction) {
        if ((state === 'playing' || state === 'ready') && run.turn(direction)) {
            const button = directionButtons.find(item => item.dataset.direction === direction);
            button.classList.add('pressed');
            setTimeout(() => button.classList.remove('pressed'), 90);
        }
    }

    function handleKey(event) {
        if (dialog.open || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.target.closest?.('select, input, textarea, [contenteditable]')) return;
        const key = event.key.toLowerCase();
        const interactive = event.target.closest?.('button, a');
        const direction = Object.hasOwn(keyDirections, key) ? keyDirections[key] : physicalDirections[event.code];

        if (direction && (state === 'playing' || state === 'ready')) {
            event.preventDefault();
            if (!event.repeat) turn(direction);
            return;
        }
        if (event.repeat || (interactive && (key === ' ' || key === 'enter'))) return;

        if (key === 'f') {
            event.preventDefault();
            toggleFocus();
        } else if (key === 'escape' && arcade.dataset.focus === 'true' && state !== 'ready' && state !== 'playing') {
            event.preventDefault();
            toggleFocus(false);
        } else if ((key === ' ' || key === 'enter') && (state === 'idle' || state === 'over')) {
            event.preventDefault();
            start();
        } else if (key === 'p' || key === 'escape' || key === ' ') {
            if (state === 'ready' || state === 'playing') {
                event.preventDefault();
                pause();
            } else if (state === 'paused' && key !== 'escape') {
                event.preventDefault();
                resume();
            }
        } else if (key === 'r' && (state === 'paused' || state === 'over')) {
            start();
        }
    }

    function setupSteering() {
        window.addEventListener('keydown', handleKey);
        for (const button of directionButtons) {
            button.addEventListener('pointerdown', event => {
                if (event.button !== 0) return;
                turn(button.dataset.direction);
                if (event.pointerType === 'touch' && event.isPrimary) {
                    padGesture = { id: event.pointerId, button };
                    pad.setPointerCapture?.(event.pointerId);
                }
            });
            button.addEventListener('click', event => {
                if (event.detail === 0) turn(button.dataset.direction);
            });
        }
        pad.addEventListener('pointermove', event => {
            if (padGesture?.id !== event.pointerId) return;
            const button = document.elementFromPoint(event.clientX, event.clientY)?.closest('.direction');
            if (!button || !pad.contains(button) || button === padGesture.button) return;

            turn(button.dataset.direction);
            padGesture.button = button;
        });
        for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
            pad.addEventListener(name, event => {
                if (padGesture?.id === event.pointerId) padGesture = null;
            });
        }
        canvas.addEventListener('pointerdown', event => {
            if (event.pointerType === 'mouse' || !event.isPrimary || !['playing', 'ready'].includes(state)) return;
            gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
            canvas.setPointerCapture(event.pointerId);
        });
        canvas.addEventListener('pointermove', event => {
            if (gesture?.id !== event.pointerId) return;

            const dx = event.clientX - gesture.x;
            const dy = event.clientY - gesture.y;
            const threshold = Math.max(10, Math.min(19, canvas.clientWidth * .032));
            const direction = swipeDirection(dx, dy, threshold);
            if (!direction) return;

            turn(direction);
            gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
        });
        for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
            canvas.addEventListener(name, event => {
                if (gesture?.id === event.pointerId) gesture = null;
            });
        }
    }

    function renderRanks() {
        const list = byId('rank-list');
        const message = byId('rank-message');
        const entries = rankData?.data[scope + '_' + rankRange.value + '_top'] || [];
        list.replaceChildren();
        list.hidden = entries.length === 0;
        list.tabIndex = entries.length > 4 ? 0 : -1;
        message.hidden = entries.length > 0 && !rankData.stale;
        message.classList.toggle('cached', entries.length > 0);

        if (!entries.length) {
            message.textContent = rankData
                ? 'No scores yet. Play Classic to set the first!'
                : SnakeAPI.isOnline() ? 'Scores are unavailable right now.' : 'Rankings are available online.';
            return;
        }
        if (rankData.stale) message.textContent = 'Last synced scores';

        entries.forEach((entry, index) => {
            const row = document.createElement('li');
            const rank = document.createElement('span');
            const name = document.createElement('span');
            const score = document.createElement('span');
            rank.className = 'rank-number';
            name.className = 'rank-name';
            score.className = 'rank-score';
            rank.textContent = String(index + 1);
            name.textContent = entry.display_name || 'Player';
            name.title = name.textContent;
            score.textContent = scoreText(entry.score);

            if (String(entry.user_id) === playerId) {
                row.classList.add('you');
                const label = document.createElement('span');
                label.className = 'rank-you';
                label.textContent = ' (you)';
                name.append(label);
            }
            row.append(rank, name, score);
            list.append(row);
        });
    }

    async function loadRanks(refresh = false) {
        const load = ++rankLoad;
        const range = rankRange.value;
        if (rankData?.data.range !== range) {
            rankData = null;
            byId('rank-list').hidden = true;
            const message = byId('rank-message');
            message.classList.remove('cached');
            message.hidden = false;
            message.textContent = 'Loading scores…';
        }

        const result = await SnakeAPI.getLeaderboards(range, refresh);
        if (load !== rankLoad) return;

        rankData = result;
        if (result) SnakeStorage.saveBestScore('classic', result.data.solo_personal_best);
        updateStats();
        renderRanks();
    }

    function updateSync(status) {
        byId('sync-indicator').dataset.status = status;
        byId('sync-label').textContent = syncLabels[status];
        if (status === 'online' && ['offline', 'syncing', 'pending'].includes(previousSyncStatus)) loadRanks(true);
        if (status === 'offline' && previousSyncStatus) loadRanks();
        previousSyncStatus = status;
    }

    function updateSkin() {
        playfield.dataset.theme = theme;
        byId('preview-wrap').dataset.theme = theme;
        themeButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.theme === theme)));
        board.setSkin(theme, colors, face);
        preview.setSkin(theme, colors, face);
        draw();
        if (dialog.open) drawPreview();
    }

    function drawPreview() {
        preview.resize();
        const segments = [{ x: 9, y: 1 }, { x: 8, y: 1 }, { x: 7, y: 1 }, { x: 6, y: 1 },
            { x: 5, y: 1 }, { x: 4, y: 1 }, { x: 3, y: 1 }, { x: 2, y: 1 }];
        preview.render({ mode: 'classic', segments, previous: segments, direction: 'right' });
    }

    function setupCustomization() {
        if (!Object.hasOwn(SnakeRenderer.THEMES, theme)) theme = 'neon';
        const faceSelect = byId('face-select');
        faceSelect.value = face;
        face = faceSelect.value;

        const colorOptions = byId('color-options');
        const legacy = colors.filter(color => !swatches.some(item => item[1] === color));
        const colorButtons = [...swatches, ...legacy.map(color => [color, color])].map(([label, color]) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.style.setProperty('--swatch', color);
            button.setAttribute('aria-label', label);
            button.title = label;
            button.dataset.color = color;
            button.addEventListener('click', () => {
                colors = colors.includes(color) ? colors.filter(value => value !== color) : [...colors, color].slice(0, 24);
                saveColors();
            });
            return button;
        });

        function updateColorButtons() {
            for (const button of colorButtons) {
                const index = colors.indexOf(button.dataset.color);
                button.setAttribute('aria-pressed', String(index >= 0));
                button.textContent = index >= 0 ? String(index + 1) : '';
            }
        }

        function saveColors() {
            SnakeStorage.write('snake_custom_colors', JSON.stringify(colors));
            updateColorButtons();
            updateSkin();
        }

        colorOptions.replaceChildren(...colorButtons);
        updateColorButtons();

        for (const button of themeButtons) {
            button.addEventListener('click', () => {
                theme = button.dataset.theme;
                SnakeStorage.write('snake_theme', theme);
                updateSkin();
            });
        }
        faceSelect.addEventListener('change', () => {
            face = faceSelect.value;
            SnakeStorage.write('snake_custom_face', face);
            updateSkin();
        });
        byId('reset-colors').addEventListener('click', () => {
            colors = [];
            saveColors();
        });

        function openCustomization() {
            returnToResume = state === 'ready' || state === 'playing';
            if (returnToResume) pause(false);
            dialog.showModal();
            drawPreview();
        }

        byId('customize-btn').addEventListener('click', openCustomization);
        dialog.addEventListener('close', () => {
            if (returnToResume) byId('resume-btn').focus({ preventScroll: true });
            if (location.hash === '#customize') history.replaceState(null, '', location.pathname + location.search);
        });
        updateSkin();
        if (location.hash === '#customize') openCustomization();
    }

    byId('start-btn').addEventListener('click', start);
    byId('playagain-btn').addEventListener('click', start);
    byId('restart-btn').addEventListener('click', start);
    byId('pause-btn').addEventListener('click', () => pause());
    byId('resume-btn').addEventListener('click', resume);
    focusButton.addEventListener('click', () => toggleFocus());
    function returnToMenu() {
        if (arcade.dataset.focus === 'true') toggleFocus(false);
        resetRun();
        setState('idle');
        byId('start-btn').focus({ preventScroll: true });
    }
    byId('quit-btn').addEventListener('click', returnToMenu);
    byId('result-menu-btn').addEventListener('click', returnToMenu);
    byId('sound-btn').addEventListener('click', () => {
        soundEnabled = !soundEnabled;
        SnakeStorage.write('snake_sound', soundEnabled ? 'on' : 'off');
        updateSound();
        if (soundEnabled) enableAudio();
    });
    modeButtons.forEach(button => button.addEventListener('click', () => chooseMode(button.dataset.mode)));
    scopeButtons.forEach(button => button.addEventListener('click', () => {
        scope = button.dataset.scope;
        scopeButtons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
        if (rankData) renderRanks();
    }));
    rankRange.addEventListener('change', () => loadRanks());
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) pause();
    });
    window.addEventListener('blur', () => pause());
    window.addEventListener('storage', event => {
        if (event.key?.startsWith('snake_player_' + playerId + '_best_')) updateStats();
    });

    function resize() {
        board.resize();
        draw();
        if (dialog.open) drawPreview();
    }
    if ('ResizeObserver' in window) new ResizeObserver(resize).observe(playfield);
    else window.addEventListener('resize', resize);

    setupSteering();
    setupCustomization();
    updateSound();
    updateStats();
    resize();
    SnakeAPI.init(playerId, fromOfflineShell, updateSync);
    loadRanks();

    if ('serviceWorker' in navigator && !fromOfflineShell) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('/games/snake/sw.js').catch(() => {});
        });
    }
})();
