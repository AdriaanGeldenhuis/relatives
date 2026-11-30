const BlockUI = (() => {
    const byId = id => document.getElementById(id);
    const modes = { solo: 'Solo Endless', daily: 'Daily Challenge', family: 'Family Board' };
    const number = new Intl.NumberFormat('en-ZA');
    let popupTimeout;

    function text(id, value) {
        const node = byId(id);
        const valueText = String(value);
        if (node.textContent !== valueText) node.textContent = valueText;
    }

    function duration(ms, countdown = false) {
        const secs = (countdown ? Math.ceil : Math.floor)(ms / 1000);
        return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    }

    function show(view, focus = true) {
        document.body.dataset.view = view;
        byId('lobby-header').inert = view === 'game';
        for (const name of ['menu', 'game', 'family']) byId('screen-' + name).hidden = name !== view;
        if (focus) byId({ menu: 'btn-solo', game: 'game-canvas', family: 'family-title' }[view]).focus({ preventScroll: true });
    }

    function startRun(mode) {
        clearTimeout(popupTimeout);
        byId('combo-popup').hidden = true;
        text('run-mode', modes[mode]);
        byId('timer-box').hidden = mode === 'solo';
        byId('pieces-box').hidden = mode !== 'family';
        byId('btn-restart').hidden = mode !== 'solo';
        text('btn-finish', mode === 'family' ? 'Finish turn' : 'End run');
        show('game');
    }

    function hud(state) {
        text('hud-score', state.score < 10000 ? String(state.score).padStart(4, '0') : number.format(state.score));
        text('hud-level', String(state.level).padStart(2, '0'));
        text('hud-lines', String(state.lines).padStart(2, '0'));
        byId('combo-box').hidden = state.combo < 1;
        if (state.combo > 0) text('hud-combo', '×' + (state.combo + 1));
        if (state.mode !== 'solo') text('hud-timer', duration(state.remainingMs, true));
        if (state.mode === 'family') text('hud-pieces', state.familyPiecesLimit - state.familyPiecesUsed);
    }

    function flash(count, combo, points) {
        const popup = byId('combo-popup');
        const clear = count === 4 ? 'Quad clear' : count + (count === 1 ? ' line' : ' lines');
        popup.textContent = `${combo > 0 ? '×' + (combo + 1) + ' combo' : clear} · +${number.format(points)}`;
        popup.hidden = false;
        clearTimeout(popupTimeout);
        popupTimeout = setTimeout(() => { popup.hidden = true; }, 680);
    }

    function results(result, newBest) {
        const title = result.mode === 'family' ? 'Turn complete' : result.reason === 'top' ? 'Stack topped out' : 'Run complete';
        text('results-title', title);
        text('results-score', number.format(result.score));
        text('results-lines', result.lines);
        text('results-level', result.level);
        text('results-combo', result.lines ? result.maxCombo + 1 : 0);
        text('results-duration', duration(result.duration));
        byId('result-record').hidden = !newBest;
        byId('btn-play-again').hidden = result.mode === 'daily';
        text('btn-play-again', result.mode === 'family' ? 'Family Board' : 'Play again');
        text('results-status', 'Saving…');
        byId('overlay-results').showModal();
    }

    function leaderboard(entries) {
        const list = byId('lb-list');
        list.replaceChildren();
        text('lb-status', entries.length ? '' : 'No scores for this selection yet.');
        for (const entry of entries) {
            const item = document.createElement('li');
            const row = document.createElement('div');
            row.className = 'rank-row';
            const name = document.createElement('span');
            const score = document.createElement('strong');
            name.textContent = entry.display_name;
            score.textContent = number.format(entry.score);
            row.append(name, score);
            item.append(row);
            list.append(item);
        }
    }

    function family(board, message, playable) {
        text('family-lines', board?.family_lines ?? '—');
        text('family-members', board ? `${board.members_played} / ${board.total_members}` : '—');
        text('family-status', message);
        byId('btn-family-play').disabled = !playable;
    }

    function menuMessage(message) {
        text('menu-message', message);
        byId('menu-message').hidden = !message;
    }

    return {
        show, startRun, hud, flash, results, leaderboard, family, menuMessage, text,
        record: score => text('best-score', number.format(score))
    };
})();
