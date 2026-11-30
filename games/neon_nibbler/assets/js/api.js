const NeonAPI = (() => {
    let syncing;

    async function sendScores() {
        for (const [key, record] of NeonStorage.queuedScores()) {
            if (!record) continue;
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 7000);
            try {
                const response = await fetch('/api/games/neon/submit_score.php', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'same-origin',
                    body: JSON.stringify(record),
                    signal: controller.signal
                });
                if (response.status === 400) continue;
                if (!response.ok || !(await response.json()).ok) break;
                NeonStorage.removeQueuedScore(key);
            } catch {
                break;
            } finally {
                clearTimeout(timer);
            }
        }
    }

    function syncQueue() {
        if (!NeonStorage.hasPlayer() || navigator.onLine === false) return Promise.resolve();
        if (!syncing) {
            const request = navigator.locks ? navigator.locks.request('neon-nibbler-scores', sendScores) : sendScores();
            syncing = request.catch(() => {}).finally(() => { syncing = null; });
        }
        return syncing;
    }

    async function submitScore(run) {
        const key = NeonStorage.enqueue({
            score: run.score,
            level_reached: run.level,
            dots_collected: run.dots,
            duration_ms: run.duration,
            device_id: NeonStorage.getDeviceId()
        });
        // A sync already in flight may have taken its queue snapshot before this run ended.
        if (syncing) await syncing;
        await syncQueue();
        return key;
    }

    return { syncQueue, submitScore };
})();
