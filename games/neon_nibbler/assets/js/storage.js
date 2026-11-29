const NeonStorage = (() => {
    const PREFIX = 'neon_nibbler_';
    const LAST_PLAYER = PREFIX + 'last_player';
    const LEGACY_OWNER = PREFIX + 'legacy_owner';
    const memory = new Map();
    let playerId;

    function read(key) {
        if (memory.has(key)) return memory.get(key);
        try { return localStorage.getItem(key); } catch { return null; }
    }

    function write(key, value) {
        try {
            localStorage.setItem(key, value);
            memory.delete(key);
        } catch {
            memory.set(key, value);
        }
    }

    function parse(key, fallback) {
        try { return JSON.parse(read(key)) ?? fallback; } catch { return fallback; }
    }

    function profileKey(key) {
        return `${PREFIX}player_${playerId || 'offline'}_${key}`;
    }

    function init(accountId) {
        playerId = accountId || read(LAST_PLAYER);
        if (!accountId) return;
        write(LAST_PLAYER, accountId);
        if (read(LEGACY_OWNER)) return;

        // Legacy installations used one best and queue for the whole browser.
        saveBest(parse(PREFIX + 'best', {}));
        const legacyQueue = parse(PREFIX + 'queue', []);
        if (Array.isArray(legacyQueue)) {
            for (const record of legacyQueue) {
                if (record && Number.isFinite(record.score) && Number.isFinite(record.level_reached)) enqueue(record);
            }
        }
        write(LEGACY_OWNER, accountId);
    }

    function getPrefs() {
        const prefs = parse(PREFIX + 'prefs', {});
        return { sound: prefs.sound !== false, theme: prefs.theme === 'light' ? 'light' : 'dark' };
    }

    function savePrefs(prefs) {
        write(PREFIX + 'prefs', JSON.stringify(prefs));
    }

    function getBest() {
        const data = parse(profileKey('best'), {});
        return { score: Number(data.score) || 0, level: Number(data.level) || 0 };
    }

    function saveBest({ score = 0, level = 0 }) {
        const best = getBest();
        const updated = { score: Math.max(score, best.score), level: Math.max(level, best.level) };
        write(profileKey('best'), JSON.stringify(updated));
        return updated;
    }

    function enqueue(run) {
        const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}_${Math.random().toString(36).slice(2)}`;
        const key = profileKey('queue_' + id);
        write(key, JSON.stringify({ ...run, expected_user_id: playerId }));
        return key;
    }

    function queuedScores() {
        const keys = new Set(memory.keys());
        try {
            for (let i = 0; i < localStorage.length; i++) keys.add(localStorage.key(i));
        } catch {
            // Storage may be unavailable in a restricted browsing session.
        }
        const prefix = profileKey('queue_');
        return [...keys].filter(key => key?.startsWith(prefix)).map(key => [key, parse(key, null)]);
    }

    function removeQueuedScore(key) {
        memory.delete(key);
        try { localStorage.removeItem(key); } catch { /* In-memory scores were removed above. */ }
    }

    function getDeviceId() {
        const key = PREFIX + 'device';
        let id = read(key);
        if (!id) {
            id = `dev_${Date.now()}_${Math.random().toString(36).slice(2)}`;
            write(key, id);
        }
        return id;
    }

    return {
        init, getPrefs, savePrefs, getBest, saveBest, enqueue, queuedScores, removeQueuedScore, getDeviceId,
        hasPlayer: () => Boolean(playerId),
        hasQueuedScore: key => Boolean(read(key))
    };
})();
