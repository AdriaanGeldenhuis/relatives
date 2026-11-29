const SnakeAPI = (() => {
    const BASE = '/api/games/snake';
    const CACHE_TIME = 60_000;
    let playerId = null;
    let offlineShell = false;
    let sessionMismatch = false;
    let syncTask = null;
    let reportStatus = () => {};

    function isOnline() {
        return navigator.onLine && !offlineShell;
    }

    async function request(path, options = {}) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 7000);
        try {
            const response = await fetch(BASE + '/' + path, {
                credentials: 'same-origin',
                cache: 'no-store',
                signal: controller.signal,
                ...options
            });
            if (!response.ok) {
                const error = new Error('Snake API returned ' + response.status);
                error.status = response.status;
                throw error;
            }
            return await response.json();
        } finally {
            clearTimeout(timeout);
        }
    }

    function updateStatus() {
        if (!isOnline()) reportStatus('offline');
        else if (sessionMismatch) reportStatus('session');
        else if (!playerId) reportStatus('local');
        else if (syncTask) reportStatus('syncing');
        else if (SnakeStorage.queuedScores().length) reportStatus('pending');
        else reportStatus('online');
    }

    async function getLeaderboards(range, refresh = false) {
        if (!playerId) return null;

        const cached = SnakeStorage.getCachedLeaderboards(range);
        if (!refresh && isOnline() && !sessionMismatch && cached && Date.now() - cached.time < CACHE_TIME) {
            return { data: cached.data, stale: false };
        }

        if (isOnline()) {
            try {
                const data = await request('leaderboard.php?range=' + range + '&v=4');
                if (String(data.user_id) !== playerId) {
                    sessionMismatch = true;
                    updateStatus();
                    return null;
                }
                sessionMismatch = false;
                SnakeStorage.cacheLeaderboards(range, data);
                updateStatus();
                return { data, stale: false };
            } catch (error) {
                if (error.status === 401) {
                    sessionMismatch = true;
                    updateStatus();
                    return null;
                }
            }
        }
        if (!cached || offlineShell || sessionMismatch) return null;

        return { data: cached.data, stale: true };
    }

    async function flushQueue() {
        const outcomes = new Map();
        for (const { key, record } of SnakeStorage.queuedScores()) {
            if (!isOnline()) break;

            try {
                const response = await request('submit_score.php', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(record)
                });
                SnakeStorage.removeQueuedScore(key);
                outcomes.set(key, response.flagged ? 'personal' : 'synced');
            } catch (error) {
                if (error.status === 400) {
                    SnakeStorage.removeQueuedScore(key);
                    outcomes.set(key, 'personal');
                    continue;
                }
                sessionMismatch = error.status === 401 || error.status === 409;
                return { outcomes, completed: false };
            }
        }
        return { outcomes, completed: true };
    }

    function syncQueue() {
        if (syncTask) return syncTask;
        if (!playerId || !isOnline() || sessionMismatch) return null;

        // Coordinate with any other open Snake tab when Web Locks is available.
        const task = navigator.locks
            ? navigator.locks.request('snake-score-sync-' + playerId, flushQueue)
            : flushQueue();
        syncTask = task.finally(() => {
            syncTask = null;
            updateStatus();
        });
        updateStatus();
        return syncTask;
    }

    async function submitScoreWithFallback(record) {
        if (!playerId) return 'personal';

        const key = SnakeStorage.enqueue(record);
        const result = await syncQueue();
        if (result?.outcomes.has(key)) return result.outcomes.get(key);
        if (!SnakeStorage.queuedScores().some(entry => entry.key === key)) return 'synced';
        if (!result?.completed || !isOnline()) return 'queued';

        // A run can finish while a sync is already working through its snapshot.
        const next = await syncQueue();
        return next?.outcomes.get(key) ??
            (SnakeStorage.queuedScores().some(entry => entry.key === key) ? 'queued' : 'synced');
    }

    function init(account, fromOfflineShell, callback) {
        playerId = account;
        offlineShell = fromOfflineShell;
        reportStatus = callback;
        window.addEventListener('online', () => {
            offlineShell = false;
            sessionMismatch = false;
            updateStatus();
            if (SnakeStorage.queuedScores().length) syncQueue();
        });
        window.addEventListener('offline', updateStatus);
        updateStatus();
        if (isOnline() && SnakeStorage.queuedScores().length) syncQueue();
    }

    return { init, isOnline, getLeaderboards, submitScoreWithFallback };
})();
