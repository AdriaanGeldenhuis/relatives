(() => {
    const byId = id => document.getElementById(id);
    const preferences = ['sound', 'haptics', 'controls', 'ghost'];
    const pauseOverlay = byId('overlay-pause');
    const resultsOverlay = byId('overlay-results');
    const settingsOverlay = byId('overlay-settings');
    const leaderboardOverlay = byId('overlay-leaderboard');
    const page = document.body.dataset;
    const legacyReady = BlockStorage.init(page.user, page.family);
    let settings = BlockStorage.getSettings();
    let run = null;
    let familyBoard = null;
    let navigation = 0;
    let familyRequest = 0;
    let leaderboardRequest = 0;
    let frame = null;
    let lastFrame;
    let dailyLoading = false;
    let pendingResult = null;

    BlockStorage.saveBest('solo', Number(page.best) || 0);
    BlockRenderer.init();
    applySettings();
    updateRecord();
    updateDailyHint();
    BlockInput.init({ perform, pause: togglePause, active: isActive, start: startSolo });

    byId('btn-solo').addEventListener('click', startSolo);
    byId('btn-daily').addEventListener('click', startDaily);
    byId('btn-family').addEventListener('click', openFamily);
    byId('btn-family-back').addEventListener('click', goMenu);
    byId('btn-family-refresh').addEventListener('click', refreshFamily);
    byId('btn-family-play').addEventListener('click', startFamily);
    byId('btn-resume').addEventListener('click', togglePause);
    byId('btn-restart').addEventListener('click', () => begin({ mode: 'solo', seed: soloSeed() }));
    byId('btn-finish').addEventListener('click', BlockEngine.finish);
    byId('btn-quit').addEventListener('click', goMenu);
    byId('btn-menu').addEventListener('click', goMenu);
    byId('btn-play-again').addEventListener('click', () => {
        if (run.mode === 'family') openFamily();
        else if (run.mode === 'solo') begin({ mode: 'solo', seed: soloSeed() });
    });
    byId('btn-share').addEventListener('click', () => {
        BlockShareCard.generate(BlockEngine.getResult());
        BlockShareCard.save();
    });
    pauseOverlay.addEventListener('cancel', event => { event.preventDefault(); togglePause(); });
    resultsOverlay.addEventListener('cancel', event => { event.preventDefault(); goMenu(); });
    byId('btn-settings').addEventListener('click', () => settingsOverlay.showModal());
    settingsOverlay.addEventListener('change', () => {
        settings = { theme: byId('setting-theme').value };
        for (const name of preferences) settings[name] = byId('setting-' + name).checked;
        BlockStorage.saveSettings(settings);
        applySettings();
    });
    byId('btn-leaderboard').addEventListener('click', () => {
        leaderboardOverlay.showModal();
        loadLeaderboard();
    });
    for (const group of ['tab', 'range']) {
        const buttons = [...document.querySelectorAll('[data-' + group + ']')];
        for (const button of buttons) button.addEventListener('click', () => {
            for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
            loadLeaderboard();
        });
    }

    function applySettings() {
        page.theme = settings.theme;
        page.buttons = String(settings.controls);
        byId('setting-theme').value = settings.theme;
        for (const name of preferences) byId('setting-' + name).checked = settings[name];
        BlockAudio.setEnabled(settings.sound);
        BlockRenderer.setTheme(settings.theme);
    }

    function audio() {
        if (!settings.sound) return;
        BlockAudio.init();
        BlockAudio.resume();
        BlockAudio.menuSelect();
    }

    function haptics(pattern) { if (settings.haptics) BlockInput.vibrate(pattern); }

    function soloSeed() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 9); }

    function startSolo() {
        if (page.view !== 'menu' || settingsOverlay.open || leaderboardOverlay.open) return false;
        begin({ mode: 'solo', seed: soloSeed() });
        return true;
    }

    async function startDaily() {
        if (dailyLoading) return;
        const active = navigation;
        dailyLoading = true;
        byId('btn-daily').disabled = true;
        BlockUI.menuMessage('Loading the daily challenge…');
        audio();
        try {
            const daily = await BlockAPI.getDaily();
            if (navigation !== active || page.view !== 'menu') return;
            if (daily.played || BlockStorage.dailyPlayed(daily.date)) {
                BlockStorage.markDailyPlayed(daily.date);
                updateDailyHint();
                BlockUI.menuMessage('You’ve already played today’s Daily Challenge.');
                return;
            }
            begin({ mode: 'daily', seed: daily.seed, date: daily.date, dailyRules: daily.mode_rules });
        } catch (error) {
            if (navigation === active) BlockUI.menuMessage(error.message);
        } finally {
            dailyLoading = false;
            byId('btn-daily').disabled = false;
        }
    }

    function updateDailyHint() {
        BlockUI.text('daily-hint', BlockStorage.dailyPlayed() ? 'Today’s challenge is complete.' : 'One timed run with the same pieces for everyone.');
    }

    function openFamily() {
        leaveRun();
        BlockUI.show('family');
        BlockRenderer.renderFamily(emptyGrid());
        refreshFamily();
    }

    function emptyGrid(rows = 20) { return Array.from({ length: rows }, () => Array(10).fill(null)); }

    async function refreshFamily() {
        const request = ++familyRequest;
        familyBoard = null;
        BlockUI.family(null, 'Loading the family stack…', false);
        try {
            await BlockAPI.syncAll();
            const board = await BlockAPI.getFamilyBoard();
            if (request !== familyRequest || page.view !== 'family') return;
            familyBoard = board;
            const pending = BlockStorage.hasFamilyTurn(board.date);
            const playable = !board.blocked && !board.your_turn_used && !pending;
            const hint = pending ? 'Your turn is saved and waiting to sync.' : board.your_turn_used ? 'You’ve used today’s turn.' :
                board.blocked ? 'The shared stack has topped out today.' : board.cached ? 'Cached board. Your turn will sync when you reconnect.' :
                    BlockStorage.getFamilyError() || 'Your turn is available.';
            BlockUI.family(board, hint, playable);
            BlockRenderer.renderFamily(board.grid);
        } catch (error) {
            if (page.view === 'family' && request === familyRequest) BlockUI.family(null, error.message, false);
        }
    }

    function startFamily() {
        if (!familyBoard || byId('btn-family-play').disabled) return;
        if (familyBoard.date !== BlockStorage.today()) { refreshFamily(); return; }
        BlockStorage.familyError('');
        begin({ mode: 'family', seed: soloSeed(), date: familyBoard.date, revision: familyBoard.revision,
            grid: emptyGrid(4).concat(familyBoard.grid) });
    }

    function leaveRun() {
        navigation++;
        pendingResult = null;
        stopLoop();
        BlockEngine.stop();
        BlockInput.release();
        BlockRenderer.reset();
        if (pauseOverlay.open) pauseOverlay.close();
        if (resultsOverlay.open) resultsOverlay.close();
    }

    function goMenu() {
        leaveRun();
        run = null;
        BlockUI.menuMessage('');
        BlockUI.show('menu');
        updateRecord();
        updateDailyHint();
    }

    function begin(options) {
        leaveRun();
        run = options;
        audio();
        BlockUI.menuMessage('');
        BlockUI.startRun(options.mode);
        BlockEngine.init(options);
        BlockEngine.start();
        render();
        if (isActive()) startLoop();
    }

    function isActive() { return page.view === 'game' && BlockEngine.isRunning() && !BlockEngine.isPaused(); }

    function render() {
        const state = BlockEngine.getState();
        state.showGhost = settings.ghost;
        BlockUI.hud(state);
        BlockRenderer.render(state);
    }

    function startLoop() {
        lastFrame = performance.now();
        frame = requestAnimationFrame(tick);
    }

    function tick(now) {
        frame = null;
        if (!isActive()) return;
        const dt = Math.max(0, (now - lastFrame) / 1000);
        lastFrame = now;
        BlockRenderer.advanceEffects(Math.min(dt, .1));
        BlockEngine.update(dt);
        if (isActive()) {
            render();
            frame = requestAnimationFrame(tick);
        }
    }

    function stopLoop() {
        cancelAnimationFrame(frame);
        frame = null;
    }

    const moves = { left: BlockEngine.moveLeft, right: BlockEngine.moveRight, down: BlockEngine.moveDown,
        rotate: BlockEngine.rotate, drop: BlockEngine.hardDrop };

    function perform(action) {
        if (!isActive()) return;
        const changed = moves[action]();
        if (changed && action === 'rotate') { BlockAudio.rotate(); haptics([7]); }
        else if (changed && action === 'down') BlockAudio.softDrop();
        else if (changed && action !== 'drop') BlockAudio.move();
        if (isActive()) render();
    }

    function togglePause() {
        if (page.view !== 'game' || !BlockEngine.isRunning() || resultsOverlay.open) return false;
        BlockInput.release();
        if (BlockEngine.isPaused()) {
            pauseOverlay.close();
            BlockEngine.resume();
            byId('game-canvas').focus({ preventScroll: true });
            startLoop();
        } else {
            BlockEngine.pause();
            stopLoop();
            pauseOverlay.showModal();
        }
        return true;
    }

    function updateRecord() { BlockUI.record(BlockStorage.bestScore('solo')); }

    BlockEngine.onLineClear = (rows, count, combo, points) => {
        BlockRenderer.clearLines(rows.map(row => row - 4), count);
        BlockUI.flash(count, combo, points);
        BlockAudio.lineClear(count);
        haptics(count >= 4 ? [35, 22, 35] : [20]);
    };
    BlockEngine.onLevelUp = () => BlockAudio.levelUp();
    BlockEngine.onLock = () => BlockAudio.lock();
    BlockEngine.onHardDrop = (piece, from, distance) => {
        BlockRenderer.impact(piece, from, distance);
        BlockAudio.hardDrop();
        haptics([20]);
    };
    BlockEngine.onGameOver = finish;

    async function finish(result) {
        stopLoop();
        BlockInput.release();
        if (pauseOverlay.open) pauseOverlay.close();
        render();
        if (result.reason === 'top') BlockAudio.gameOver();
        const end = navigation;
        const completed = run;
        const newBest = result.mode !== 'family' && BlockStorage.saveBest(result.mode, result.score);
        updateRecord();
        if (result.mode === 'daily') { BlockStorage.markDailyPlayed(completed.date); updateDailyHint(); }
        BlockUI.results(result, newBest);
        if (result.mode === 'family' && !result.familyActions.length) {
            BlockUI.text('results-status', 'You can take another turn. No pieces were placed.');
            return;
        }
        const receipt = result.mode === 'family'
            ? await BlockAPI.submit('family', { date: completed.date, revision: completed.revision,
                actions: result.familyActions, result: { score_delta: result.score, duration_ms: result.duration } })
            : await BlockAPI.submit('score', { mode: result.mode, score: result.score, lines_cleared: result.lines,
                level_reached: result.level, duration_ms: result.duration, seed: result.seed, date: completed.date });
        if (navigation !== end || !resultsOverlay.open) return;
        if (receipt.queued) pendingResult = { key: receipt.key, mode: result.mode };
        showReceipt(receipt, result.mode);
    }

    function showReceipt(receipt, mode) {
        const message = receipt.error || (receipt.queued ? (receipt.stored ? 'Saved on this device. Waiting to sync.' : 'Waiting to sync while this page stays open.') :
            mode === 'family' ? 'Turn saved to the shared stack.' : receipt.ranks?.solo ? `Saved · Day rank #${receipt.ranks.solo}` : 'Score saved.');
        BlockUI.text('results-status', message);
    }

    async function loadLeaderboard() {
        const request = ++leaderboardRequest;
        const mode = document.querySelector('[data-tab][aria-pressed="true"]').dataset.tab;
        const range = document.querySelector('[data-range][aria-pressed="true"]').dataset.range;
        byId('lb-list').replaceChildren();
        BlockUI.text('lb-status', 'Loading scores…');
        try {
            const result = await BlockAPI.leaderboard(mode, range);
            if (request === leaderboardRequest && leaderboardOverlay.open) BlockUI.leaderboard(result.entries);
        } catch (error) {
            if (request === leaderboardRequest && leaderboardOverlay.open) BlockUI.text('lb-status',
                navigator.onLine === false ? 'Connect to view the leaderboard.' : error.message || 'Scores are temporarily unavailable.');
        }
    }

    document.addEventListener('visibilitychange', () => { if (document.hidden && isActive()) togglePause(); });
    window.addEventListener('online', async () => {
        if (page.view === 'family') { refreshFamily(); return; }
        const receipts = await BlockAPI.syncAll();
        if (!pendingResult || !resultsOverlay.open) return;
        const receipt = receipts.get(pendingResult.key);
        if (receipt) {
            showReceipt(receipt, pendingResult.mode);
            pendingResult = null;
        }
    });
    legacyReady.then(BlockAPI.syncAll);
    if ('serviceWorker' in navigator && page.offline !== 'true') {
        navigator.serviceWorker.register('/games/blockforge/sw.js', { updateViaCache: 'none' }).catch(() => {});
    }
})();
