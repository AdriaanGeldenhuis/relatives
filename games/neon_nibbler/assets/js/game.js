(() => {
    const byId = id => document.getElementById(id);
    const page = document.body.dataset;
    const help = byId('help-dialog');
    const playView = byId('play-view');
    const touchScreen = matchMedia('(pointer: coarse)');
    let visit = 0;
    let resultKey = null;
    let gameFullscreen = false;

    NeonStorage.init(page.accountId);
    const prefs = NeonStorage.getPrefs();
    const best = NeonStorage.saveBest({ score: Number(page.bestScore), level: Number(page.bestLevel) });
    NeonUI.showBest(best);
    applyPreferences();

    NeonEngine.init(byId('game-canvas'), finishRun);
    NeonInput.init({ steer: NeonEngine.steer, boost: NeonEngine.boost, pause: togglePause, start: startRun });

    byId('btn-play').addEventListener('click', startRun);
    byId('btn-resume').addEventListener('click', togglePause);
    byId('btn-quit').addEventListener('click', () => {
        NeonEngine.end();
        if (playView.hidden) leaveFullscreen();
    });
    byId('btn-retry').addEventListener('click', startRun);
    byId('btn-home').addEventListener('click', () => {
        visit++;
        resultKey = null;
        NeonAudio.menuSelect();
        NeonEngine.home();
        leaveFullscreen();
    });

    byId('btn-help').addEventListener('click', () => {
        NeonEngine.pause(false);
        help.showModal();
    });
    byId('btn-theme-toggle').addEventListener('click', () => {
        prefs.theme = prefs.theme === 'light' ? 'dark' : 'light';
        savePreferences();
    });
    byId('btn-sound-toggle').addEventListener('click', () => {
        prefs.sound = !prefs.sound;
        savePreferences();
        if (prefs.sound) enableAudio();
    });

    function applyPreferences() {
        const light = prefs.theme === 'light';
        document.documentElement.dataset.theme = prefs.theme;
        byId('btn-theme-toggle').setAttribute('aria-pressed', String(light));
        byId('btn-theme-toggle').textContent = light ? 'Light' : 'Dark';
        byId('btn-sound-toggle').setAttribute('aria-pressed', String(prefs.sound));
        byId('sound-label').textContent = prefs.sound ? 'Sound on' : 'Sound off';
        NeonAudio.setEnabled(prefs.sound);
    }

    function savePreferences() {
        NeonStorage.savePrefs(prefs);
        applyPreferences();
    }

    function enableAudio() {
        if (!prefs.sound) return;
        NeonAudio.init();
        NeonAudio.resume();
        NeonAudio.menuSelect();
    }

    function startRun() {
        if (!['idle', 'results'].includes(NeonEngine.getState())) return false;
        visit++;
        resultKey = null;
        enableAudio();
        NeonEngine.begin();
        enterFullscreen();
        return true;
    }

    async function enterFullscreen() {
        if (!touchScreen.matches || !document.fullscreenEnabled || document.fullscreenElement || !playView.requestFullscreen) return;
        try {
            await playView.requestFullscreen({ navigationUI: 'hide' });
            if (playView.hidden) leaveFullscreen();
            else await screen.orientation?.lock?.('landscape');
        } catch {
            // The play layout can turn itself when the browser cannot lock orientation.
        }
    }

    function leaveFullscreen() {
        if (document.fullscreenElement === playView) document.exitFullscreen().catch(() => {});
    }

    document.addEventListener('fullscreenchange', () => {
        if (document.fullscreenElement === playView) {
            gameFullscreen = true;
        } else if (gameFullscreen) {
            gameFullscreen = false;
            try { screen.orientation?.unlock?.(); } catch { /* The browser already released the lock. */ }
            if (!playView.hidden) NeonEngine.pause();
        }
    });

    function togglePause() {
        if (NeonEngine.getState() === 'paused') return NeonEngine.resume();
        return NeonEngine.pause();
    }

    async function finishRun(result) {
        const finishedVisit = visit;
        const newBest = result.score > NeonStorage.getBest().score;
        NeonUI.showBest(NeonStorage.saveBest(result));
        NeonUI.showResults(result, newBest);
        const key = await NeonAPI.submitScore(result);
        if (visit !== finishedVisit) return;
        resultKey = key;
        updateSyncStatus();
    }

    function updateSyncStatus() {
        if (!resultKey) return;
        NeonUI.setSyncStatus(NeonStorage.hasQueuedScore(resultKey) ? 'Saved on this device' : 'Score synced');
    }

    async function syncScores() {
        await NeonAPI.syncQueue();
        updateSyncStatus();
    }

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) NeonEngine.pause(false);
    });
    window.addEventListener('online', syncScores);
    window.addEventListener('pageshow', syncScores);
    if (!('serviceWorker' in navigator) || page.offline === 'true') return;
    navigator.serviceWorker.register('/games/neon_nibbler/sw.js', { updateViaCache: 'none' }).catch(() => {});
})();
