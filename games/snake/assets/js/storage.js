const SnakeStorage = (() => {
    const inMemory = new Map();
    const LAST_PLAYER = 'snake_last_player';
    const LEGACY_OWNER = 'snake_legacy_owner';
    let playerId = null;

    function read(key) {
        try {
            return localStorage.getItem(key) ?? inMemory.get(key) ?? null;
        } catch {
            return inMemory.get(key) ?? null;
        }
    }

    function write(key, value) {
        try {
            localStorage.setItem(key, value);
            inMemory.delete(key);
        } catch {
            inMemory.set(key, value);
        }
    }

    function parse(key, fallback) {
        try {
            return JSON.parse(read(key)) ?? fallback;
        } catch {
            return fallback;
        }
    }

    function profileKey(key) {
        return 'snake_player_' + (playerId || 'offline') + '_' + key;
    }

    function init(userId) {
        playerId = userId || read(LAST_PLAYER);
        if (!userId) return playerId;

        write(LAST_PLAYER, userId);
        if (!read(LEGACY_OWNER)) {
            // Older versions stored bests and pending runs without a player ID.
            saveBestScore('classic', Number(read('snake_best_score')) || 0);
            const legacyQueue = parse('snake_score_queue', []);
            if (Array.isArray(legacyQueue)) {
                legacyQueue.forEach(record => {
                    if (record?.device_id && record.run_started_at && record.run_ended_at) enqueue(record);
                });
            }
            write(LEGACY_OWNER, userId);
        }
        return playerId;
    }

    function getBestScore(mode) {
        return Number(read(profileKey('best_' + mode))) || 0;
    }

    function saveBestScore(mode, score) {
        if (score <= getBestScore(mode)) return false;

        write(profileKey('best_' + mode), String(score));
        return true;
    }

    function createScoreRecord(score, startTime, endTime) {
        let deviceId = read('snake_device_id');
        if (!deviceId) {
            deviceId = Array.from(crypto.getRandomValues(new Uint8Array(12)), value => value.toString(16).padStart(2, '0')).join('');
            write('snake_device_id', deviceId);
        }

        return {
            score,
            mode: 'classic',
            run_started_at: startTime.toISOString(),
            run_ended_at: endTime.toISOString(),
            device_id: deviceId,
            expected_user_id: playerId
        };
    }

    function queuePrefix() {
        return profileKey('queued_');
    }

    function enqueue(record) {
        const key = queuePrefix() + [record.run_started_at, record.run_ended_at, record.device_id, record.score].join('_');
        write(key, JSON.stringify({ ...record, expected_user_id: playerId }));
        return key;
    }

    function queuedScores() {
        const keys = new Set(inMemory.keys());
        try {
            for (let index = 0; index < localStorage.length; index++) {
                keys.add(localStorage.key(index));
            }
        } catch {
            // Runs queued during this visit can still sync.
        }
        return [...keys]
            .filter(key => key?.startsWith(queuePrefix()))
            .sort()
            .map(key => ({ key, record: parse(key, null) }))
            .filter(entry => entry.record);
    }

    function removeQueuedScore(key) {
        inMemory.delete(key);
        try {
            localStorage.removeItem(key);
        } catch {
            // In-memory fallback has already been cleared.
        }
    }

    function cacheLeaderboards(range, data) {
        write(profileKey('ranks_' + range), JSON.stringify({ data, time: Date.now() }));
    }

    function getCachedLeaderboards(range) {
        return parse(profileKey('ranks_' + range), null);
    }

    function getProfile(key, fallback) {
        return parse(profileKey(key), fallback);
    }

    function setProfile(key, value) {
        write(profileKey(key), JSON.stringify(value));
    }

    function getSnakeColors() {
        const colors = parse('snake_custom_colors', []);
        return Array.isArray(colors) ? colors.filter(color => /^#[0-9a-f]{6}$/i.test(color)).slice(0, 24) : [];
    }

    return {
        init, read, write, getBestScore, saveBestScore, createScoreRecord, enqueue, queuedScores, removeQueuedScore,
        cacheLeaderboards, getCachedLeaderboards, getSnakeColors, getProfile, setProfile
    };
})();
