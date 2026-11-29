const NeonUI = (() => {
    const byId = id => document.getElementById(id);
    const screens = ['start', 'game', 'pause', 'results', 'level-complete'];
    const scoreText = score => String(score).padStart(5, '0');
    const levelText = level => String(level).padStart(2, '0');

    function showScreen(name, moveFocus = true) {
        byId('game-wrapper').dataset.screen = name;
        for (const screen of screens) {
            byId('screen-' + screen).hidden = screen !== name && !(screen === 'game' && name !== 'start');
        }
        byId('screen-game').inert = name !== 'game';
        byId('hud').hidden = name === 'start';
        byId('touch-controls').hidden = name !== 'game';
        byId('circuit-title').textContent = name === 'results' ? 'Last run' : 'Current run';
        byId('boost-meter').hidden = name === 'results';
        byId('arena-status').textContent = {
            start: 'Ready to play',
            game: 'Live run',
            pause: 'Paused',
            results: 'Run complete',
            'level-complete': 'Maze cleared'
        }[name];

        const pause = byId('btn-pause');
        pause.disabled = !['game', 'pause'].includes(name);
        pause.title = name === 'pause' ? 'Resume run' : 'Pause run';
        pause.setAttribute('aria-label', pause.title);
        if (!moveFocus) return;
        const target = { start: 'btn-play', game: 'game-canvas', pause: 'btn-resume', results: 'btn-retry' }[name];
        if (target) byId(target).focus({ preventScroll: true });
    }

    function updateScore(score) {
        byId('hud-score-value').textContent = scoreText(score);
    }

    function updateLevel(level, name) {
        byId('hud-level-value').textContent = levelText(level);
        byId('maze-name').textContent = name;
    }

    function updateLives(lives, maximum) {
        const meter = byId('hud-lives');
        const lights = Array.from({ length: maximum }, (_, index) => {
            const dot = document.createElement('i');
            if (index >= lives) dot.className = 'lost';
            return dot;
        });
        meter.replaceChildren(...lights);
        meter.setAttribute('aria-label', `${lives} ${lives === 1 ? 'life' : 'lives'} remaining`);
    }

    function updateProgress(collected, total) {
        const meter = byId('spark-meter');
        meter.max = total || 1;
        meter.value = collected;
        meter.setAttribute('aria-valuetext', total ? `${collected} of ${total} collected` : 'No active run');
        byId('spark-count').textContent = total ? `${collected} / ${total}` : '—';
    }

    function updateBoost(state) {
        const status = byId('boost-status');
        status.textContent = state;
        status.dataset.state = state;
        const button = byId('btn-boost');
        button.dataset.state = state;
        button.setAttribute('aria-disabled', String(state !== 'Ready'));
        byId('touch-boost-label').textContent = state;
    }

    function setMessage(message) {
        byId('playfield-message').hidden = message !== 'ready';
        byId('respawn-message').hidden = message !== 'respawn';
    }

    function showPulse(active) {
        byId('pulse-timer').hidden = !active;
        byId('screen-game').classList.toggle('pulse-mode', active);
    }

    function updatePulse(fraction) {
        byId('pulse-timer-bar').style.width = `${fraction * 100}%`;
    }

    function showScorePopup(x, y, text) {
        const popup = document.createElement('span');
        popup.className = 'score-popup';
        popup.textContent = text;
        popup.style.left = `${x}px`;
        popup.style.top = `${y}px`;
        byId('score-effects').append(popup);
        popup.addEventListener('animationend', () => popup.remove(), { once: true });
    }

    function clearScoreEffects() {
        byId('score-effects').replaceChildren();
    }

    function showBest(best) {
        byId('start-best-score').textContent = scoreText(best.score);
        byId('start-best-level').textContent = best.level ? levelText(best.level) : '—';
    }

    function showResults(result, newBest) {
        const seconds = Math.floor(result.duration / 1000);
        byId('results-title').textContent = result.allCleared ? 'All levels cleared' : 'Run complete';
        const score = byId('result-score');
        score.textContent = scoreText(result.score);
        score.setAttribute('aria-label', `Final score ${result.score}`);
        byId('result-level').textContent = levelText(result.level);
        byId('result-dots').textContent = String(result.dots);
        byId('result-time').textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
        byId('result-new-best').hidden = !newBest;
        setSyncStatus('Saving score…');
        showScreen('results');
    }

    function setSyncStatus(message) {
        byId('result-sync-status').textContent = message;
    }

    function showLevelComplete(level, bonus, timeBonus, next) {
        byId('level-cleared').textContent = `Level ${levelText(level)}`;
        byId('level-bonus-value').textContent = '+' + bonus;
        byId('time-bonus-value').textContent = '+' + timeBonus;
        byId('next-level-text').textContent = next ? `Next up · ${next}` : 'All levels cleared';
        showScreen('level-complete');
    }

    return {
        showScreen, updateScore, updateLevel, updateLives, updateProgress, updateBoost, setMessage,
        showPulse, updatePulse, showScorePopup, clearScoreEffects, showBest, showResults, setSyncStatus, showLevelComplete
    };
})();
