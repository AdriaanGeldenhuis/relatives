const BlockAPI = (() => {
    const base = '/api/games/blockforge/';
    let syncing;

    async function request(path, payload) {
        const timeout = new AbortController();
        const timer = setTimeout(() => timeout.abort(), 6000);
        try {
            const response = await fetch(base + path, {
                method: payload ? 'POST' : 'GET',
                credentials: 'same-origin',
                headers: payload ? { 'Content-Type': 'application/json' } : undefined,
                body: payload ? JSON.stringify(payload) : undefined,
                signal: timeout.signal
            });
            const data = await response.json();
            if (!response.ok) throw Object.assign(new Error(data.error || 'BlockForge is temporarily unavailable.'), {
                status: response.status, code: data.code
            });
            return data;
        } finally {
            clearTimeout(timer);
        }
    }

    async function getDaily() {
        const cached = BlockStorage.cachedDaily();
        try {
            if (navigator.onLine === false) throw new Error('Offline');
            const daily = await request('daily.php');
            BlockStorage.cacheDaily(daily);
            return daily;
        } catch {
            if (cached) return cached;
            if (!globalThis.crypto?.subtle) throw new Error('Connect to load the daily puzzle.');
            const date = BlockStorage.today();
            const source = new TextEncoder().encode(`blockforge_daily_${date}_v1`);
            const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', source));
            const seed = Array.from(digest.slice(0, 8), byte => byte.toString(16).padStart(2, '0')).join('');
            return { date, seed, played: false, mode_rules: { time_limit_ms: 120000, pieces_limit: 200 } };
        }
    }

    async function getFamilyBoard() {
        try {
            if (navigator.onLine === false) throw new Error('Offline');
            const board = await request('family_board.php');
            BlockStorage.cacheFamily(board);
            return board;
        } catch (error) {
            const cached = BlockStorage.cachedFamily();
            if (cached && (!error.status || error.status >= 500)) return { ...cached, cached: true };
            throw new Error(error.status && error.status < 500 ? error.message : 'Connect to load your family’s board.');
        }
    }

    async function sendQueue() {
        const receipts = new Map();
        for (const [key, { type, payload }] of BlockStorage.queue()) {
            try {
                const response = await request(type === 'family' ? 'family_board.php' : 'submit_score.php', payload);
                BlockStorage.remove(key);
                if (type === 'family') BlockStorage.familyError('');
                receipts.set(key, response);
            } catch (error) {
                if (!error.status || error.status >= 500 || error.status === 401 || error.code === 'account_changed') break;
                BlockStorage.remove(key);
                if (type === 'family') BlockStorage.familyError(error.message);
                receipts.set(key, { error: error.message, code: error.code });
            }
        }
        return receipts;
    }

    function syncAll() {
        if (!BlockStorage.canSync() || navigator.onLine === false) return Promise.resolve(new Map());
        if (!syncing) {
            const lock = navigator.locks ? navigator.locks.request('blockforge-uploads', sendQueue) : sendQueue();
            syncing = lock.catch(() => new Map()).finally(() => { syncing = null; });
        }
        return syncing;
    }

    async function submit(type, payload) {
        const entry = BlockStorage.enqueue(type, payload);
        if (syncing) {
            const receipt = (await syncing).get(entry.key);
            if (receipt) return receipt;
        }
        return (await syncAll()).get(entry.key) || { key: entry.key, queued: BlockStorage.hasQueued(entry.key), stored: entry.stored };
    }

    function leaderboard(mode, range) {
        return request('leaderboard.php?' + new URLSearchParams({ mode, range }));
    }

    return { getDaily, getFamilyBoard, leaderboard, submit, syncAll };
})();
