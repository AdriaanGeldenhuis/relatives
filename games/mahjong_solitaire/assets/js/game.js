(() => {
    const byId = id => document.getElementById(id);
    const page = document.body.dataset;
    const help = byId('overlay-help');
    const settingsDialog = byId('overlay-settings');
    const paused = byId('overlay-pause');
    const results = byId('overlay-results');
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const defaults = { theme: 'jade', sound: true, showTimer: true, highlightFree: true, timed: true };
    const local = new Map();
    const settings = { ...defaults, ...read('mahjong_settings', {}) };
    const account = page.account || read('mahjong_last_account', 'local');
    if (page.account) write('mahjong_last_account', page.account);
    const bestKey = `mahjong_bests_${account}`;
    let round;
    let finishedRound;
    let interval;
    let lastLayout = 'simple';

    MahjongRenderer.init(pick);
    applySettings();
    renderMenu();
    byId('btn-help').addEventListener('click', () => help.showModal());
    byId('btn-settings').addEventListener('click', () => settingsDialog.showModal());
    settingsDialog.addEventListener('change', () => {
        settings.theme = byId('setting-theme').value;
        settings.sound = byId('setting-sound').checked;
        settings.showTimer = byId('setting-timer').checked;
        settings.highlightFree = byId('setting-highlight').checked;
        saveSettings();
    });
    for (const button of document.querySelectorAll('[data-layout]')) {
        button.addEventListener('click', () => start(button.dataset.layout));
    }
    for (const button of document.querySelectorAll('[data-timed]')) {
        button.addEventListener('click', () => {
            settings.timed = button.dataset.timed === 'true';
            saveSettings();
            renderMenu();
        });
    }
    byId('btn-hint').addEventListener('click', hint);
    byId('btn-undo').addEventListener('click', undo);
    byId('btn-shuffle').addEventListener('click', shuffle);
    byId('btn-pause').addEventListener('click', togglePause);
    byId('btn-resume').addEventListener('click', togglePause);
    byId('btn-restart').addEventListener('click', restart);
    byId('btn-quit').addEventListener('click', goMenu);
    byId('btn-play-again').addEventListener('click', restart);
    byId('btn-menu').addEventListener('click', goMenu);
    byId('btn-next-level').addEventListener('click', () => start(round.layout.key, round.layout.currentLevel + 1));
    paused.addEventListener('cancel', event => { event.preventDefault(); togglePause(); });
    results.addEventListener('cancel', event => { event.preventDefault(); goMenu(); });

    document.addEventListener('keydown', event => {
        if (!round || page.view !== 'game' || results.open || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
        const key = event.key.toLowerCase();
        if (key === 'escape' || key === 'p') {
            event.preventDefault();
            togglePause();
        } else if (!paused.open && ['h', 'u', 's'].includes(key)) {
            event.preventDefault();
            if (key === 'h') hint();
            else if (key === 'u') undo();
            else shuffle();
        }
    });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden && round && page.view === 'game' && (round.phase === 'running' || round.phase === 'stuck')) togglePause();
    });

    function read(key, fallback) {
        if (local.has(key)) return local.get(key);
        try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
    }

    function write(key, value) {
        local.set(key, value);
        try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* The current session can still play. */ }
    }

    function text(id, value) {
        const node = byId(id);
        if (node.textContent !== String(value)) node.textContent = value;
    }

    function time(ms, countdown = false) {
        const seconds = (countdown ? Math.ceil : Math.floor)(Math.max(0, ms) / 1000);
        return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }

    function applySettings() {
        if (!['jade', 'bamboo', 'night'].includes(settings.theme)) settings.theme = 'jade';
        page.theme = settings.theme;
        byId('setting-theme').value = settings.theme;
        byId('setting-sound').checked = settings.sound;
        byId('setting-timer').checked = settings.showTimer;
        byId('setting-highlight').checked = settings.highlightFree;
        MahjongAudio.setEnabled(settings.sound);
    }

    function saveSettings() {
        applySettings();
        write('mahjong_settings', settings);
    }

    function recordId(layout, timed) { return `${layout.key}-${layout.currentLevel}-${timed ? 'timed' : 'untimed'}`; }

    function renderMenu() {
        const records = read(bestKey, {});
        for (const toggle of document.querySelectorAll('[data-timed]')) toggle.setAttribute('aria-pressed', String((toggle.dataset.timed === 'true') === settings.timed));
        for (const button of document.querySelectorAll('[data-layout]')) {
            const layout = MahjongLayouts.getLayout(button.dataset.layout);
            button.querySelector('[data-detail]').textContent = `${layout.positions.length} tiles · ${settings.timed ? time(layout.limit) : 'Untimed'}`;
            const record = records[recordId(layout, settings.timed)];
            const detail = button.querySelector('[data-record]');
            detail.hidden = !record;
            if (record) detail.textContent = `Best · ${record.moves} moves in ${time(record.elapsed)}`;
        }
    }

    function start(key, level = 1) {
        clearInterval(interval);
        if (settings.sound) { MahjongAudio.init(); MahjongAudio.play('select'); }
        closeRoundDialogs();
        lastLayout = key;
        round = new MahjongEngine.Round(key, level, settings.timed);
        page.view = 'game';
        byId('screen-menu').hidden = true;
        byId('lobby-header').inert = true;
        byId('screen-game').hidden = false;
        text('round-title', `${round.layout.name} · Level ${round.layout.currentLevel} of ${round.layout.maxLevels}`);
        text('time-label', round.timed ? 'Time left' : 'Elapsed');
        MahjongRenderer.build(round);
        draw('Select two matching free tiles.', true);
        interval = setInterval(() => {
            if (!round || page.view !== 'game') return;
            round.tick(performance.now());
            drawClock();
            finishIfNeeded();
        }, 130);
    }

    function closeRoundDialogs() {
        if (paused.open) paused.close();
        if (results.open) results.close();
    }

    function restart() { if (round) start(round.layout.key, round.layout.currentLevel); }

    function goMenu() {
        clearInterval(interval);
        round = null;
        MahjongRenderer.clearEffects();
        closeRoundDialogs();
        page.view = 'menu';
        byId('screen-game').hidden = true;
        byId('lobby-header').inert = false;
        byId('screen-menu').hidden = false;
        renderMenu();
        document.querySelector(`[data-layout='${lastLayout}']`)?.focus({ preventScroll: true });
    }

    function drawClock() {
        const box = byId('timer-box');
        box.hidden = !settings.showTimer;
        const ms = round.timed ? round.layout.limit - round.elapsed : round.elapsed;
        box.dataset.low = round.timed && ms <= 30000;
        text('hud-timer', time(ms, round.timed));
    }

    function draw(message, focus = false) {
        const cleared = (round.total - round.remaining.size) / 2;
        const total = round.total / 2;
        const meter = byId('pair-meter');
        meter.max = total;
        meter.value = cleared;
        text('hud-pairs', `${cleared} / ${total}`);
        text('hud-moves', round.moves);
        text('hud-available', round.matches);
        const stuck = round.phase === 'stuck';
        byId('board-message').dataset.stuck = stuck;
        if (stuck) text('board-message', round.shuffles > 0 ? 'No free pairs. Undo a match or shuffle the stack.' : 'No free pairs. Undo a match to continue.');
        else if (message) text('board-message', message);
        byId('empty-message').hidden = round.phase !== 'won';
        byId('btn-hint').disabled = !round.canPlay() || !round.matches || round.hints <= 0;
        byId('btn-undo').disabled = !(round.phase === 'running' || stuck) || !round.history.length;
        byId('btn-shuffle').disabled = (!round.canPlay() && !stuck) || round.shuffles <= 0;
        byId('btn-pause').disabled = !round.canPlay() && !stuck;
        count('hint', round.hints, 'Hint');
        count('shuffle', round.shuffles, 'Shuffle');
        drawClock();
        MahjongRenderer.update(settings.highlightFree, focus);
        finishIfNeeded();
    }

    function count(id, remaining, label) {
        const unlimited = remaining === Infinity;
        text(id + '-count', unlimited ? '∞' : remaining);
        byId('btn-' + id).setAttribute('aria-label', `${label}, ${unlimited ? 'unlimited uses' : remaining + ' remaining'}`);
    }

    function pick(id) {
        if (!round) return;
        const response = round.pick(id, performance.now());
        if (!response) { finishIfNeeded(); return; }
        const { type, ids } = response;
        if (type === 'match') {
            MahjongAudio.play('match');
            MahjongRenderer.vanish(ids);
            draw(round.phase === 'won' ? 'All pairs cleared.' : round.streak >= 3 ? `${round.streak} pairs in a row.` : 'Pair matched.');
        } else if (type === 'blocked' || type === 'mismatch') {
            MahjongAudio.play('error');
            MahjongRenderer.feedback(ids);
            draw(type === 'blocked' ? 'Pick a tile with an uncovered top and an open side.' : 'Those symbols don’t match.');
        } else {
            MahjongAudio.play('select');
            draw(type === 'deselected' ? 'Select two matching free tiles.' : `Selected ${round.byId.get(id).symbol}. Find its match.`);
        }
    }

    function hint() {
        if (!round) return;
        if (round.hint(performance.now())) {
            MahjongAudio.play('select');
            draw('The highlighted tiles form a free pair.');
        } else finishIfNeeded();
    }

    function undo() {
        if (!round) return;
        if (round.undo(performance.now())) {
            MahjongRenderer.clearEffects();
            MahjongAudio.play('select');
            draw('Last pair restored.');
        } else finishIfNeeded();
    }

    function shuffle() {
        if (!round) return;
        const action = round.shuffle(performance.now());
        if (!action) { finishIfNeeded(); return; }
        MahjongRenderer.clearEffects();
        if (action.restacked) MahjongRenderer.build(round);
        MahjongAudio.play('shuffle');
        draw(action.restacked ? 'Remaining tiles laid out in fresh rows.' : 'Remaining tiles shuffled into a solvable deal.');
    }

    function togglePause() {
        if (!round || page.view !== 'game') return;
        if (round.phase === 'paused') {
            round.resume(performance.now());
            paused.close();
            draw(null, true);
        } else if (round.pause(performance.now())) {
            drawClock();
            paused.showModal();
        } else finishIfNeeded();
    }

    function finishIfNeeded() {
        if (!round || round === finishedRound || !['won', 'expired'].includes(round.phase)) return;
        const done = round;
        finishedRound = done;
        clearInterval(interval);
        byId('btn-pause').disabled = true;
        byId('btn-hint').disabled = true;
        byId('btn-undo').disabled = true;
        byId('btn-shuffle').disabled = true;
        const won = done.phase === 'won';
        if (won) MahjongAudio.play('win');
        setTimeout(() => { if (round === done && page.view === 'game') showResults(done, won); }, won && !reducedMotion.matches ? 285 : 0);
    }

    function showResults(done, won) {
        const { layout } = done;
        const next = won && layout.currentLevel < layout.maxLevels;
        byId('result-mark').dataset.won = won;
        text('result-round', `${layout.name} · ${done.timed ? 'Timed' : 'Untimed'} · Level ${layout.currentLevel}`);
        text('results-title', won ? 'Board cleared' : 'Time’s up');
        text('results-time', time(done.elapsed));
        text('results-moves', done.moves);
        text('results-accuracy', `${done.moves ? Math.round(done.attemptsMatched / done.moves * 100) : 0}%`);
        byId('result-record').hidden = !won || !saveRecord(done);
        text('results-message', won ? (next ? `Level ${layout.currentLevel + 1} is ready.` : 'All three levels complete.') : 'Try the level again or choose an untimed round.');
        byId('btn-next-level').hidden = !next;
        byId('btn-play-again').className = `button ${next ? 'secondary' : 'primary'}`;
        results.showModal();
        byId(next ? 'btn-next-level' : 'btn-play-again').focus({ preventScroll: true });
    }

    function saveRecord(done) {
        const records = read(bestKey, {});
        const key = recordId(done.layout, done.timed);
        const best = records[key];
        const score = { moves: done.moves, elapsed: Math.round(done.elapsed), assists: done.assists };
        const improved = !best || score.moves < best.moves || (score.moves === best.moves &&
            (score.assists < best.assists || (score.assists === best.assists && score.elapsed < best.elapsed)));
        if (improved) write(bestKey, { ...records, [key]: score });
        return improved;
    }

    if ('serviceWorker' in navigator && page.offline !== 'true') {
        navigator.serviceWorker.register('/games/mahjong_solitaire/sw.js', { updateViaCache: 'none' }).catch(() => {});
    }
})();
