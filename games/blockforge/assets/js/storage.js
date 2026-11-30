const BlockStorage = (() => {
    const memory = new Map();
    const defaults = { theme: 'neon-dark', sound: true, haptics: true, controls: true, ghost: true };
    let profile;

    function get(key) {
        if (memory.has(key)) return memory.get(key);
        try { return localStorage.getItem(key); } catch { return null; }
    }

    function set(key, value) {
        try {
            localStorage.setItem(key, value);
            memory.delete(key);
            return true;
        } catch {
            memory.set(key, value);
            return false;
        }
    }

    function remove(key) {
        memory.delete(key);
        try { localStorage.removeItem(key); } catch { /* The in-memory entry was removed above. */ }
    }

    function parse(key, fallback = null) {
        try { return JSON.parse(get(key)) ?? fallback; } catch { return fallback; }
    }

    function key(name) {
        return `bf_player_${profile.user || 'local'}_${name}`;
    }

    function today() {
        return new Date().toISOString().slice(0, 10);
    }

    function init(user, family) {
        profile = user ? { user, family } : parse('bf_last_profile', { user: '', family: '' });
        if (!user) return Promise.resolve();
        set('bf_last_profile', JSON.stringify(profile));
        if (!get('bf_legacy_owner')) {
            set('bf_legacy_owner', user);
            const best = parse('bf_best', {});
            for (const mode of ['solo', 'daily', 'family']) saveBest(mode, Number(best[mode]) || 0);
            const played = get('bf_daily_played');
            if (played) markDailyPlayed(played);
        }
        if (get('bf_legacy_owner') === user && !get('bf_imported_queue')) return importLegacyQueue();
        return Promise.resolve();
    }

    function getSettings() {
        const saved = parse('bf_settings', {});
        return { ...defaults, ...saved };
    }

    function saveSettings(settings) {
        set('bf_settings', JSON.stringify(settings));
    }

    function bestScore(mode) { return Number(get(key('best_' + mode))) || 0; }

    function saveBest(mode, score) {
        if (score <= bestScore(mode)) return false;
        set(key('best_' + mode), String(score));
        return true;
    }

    function markDailyPlayed(date) { set(key('daily_played'), date); }
    function dailyPlayed(date = today()) { return get(key('daily_played')) === date; }
    function cacheDaily(data) { set(key('daily'), JSON.stringify(data)); }
    function cacheFamily(data) { set(key('family_' + profile.family), JSON.stringify(data)); }
    function dated(name) {
        const item = parse(key(name));
        return item?.date === today() ? item : null;
    }
    function cachedDaily() { return dated('daily'); }
    function cachedFamily() { return dated('family_' + profile.family); }
    function familyError(message) { set(key(`family_error_${profile.family}_${today()}`), message); }
    function getFamilyError() { return get(key(`family_error_${profile.family}_${today()}`)); }

    function deviceId() {
        let id = get('bf_device_id');
        if (!id) {
            id = 'bf_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 11);
            set('bf_device_id', id);
        }
        return id;
    }

    function enqueue(type, data, id = globalThis.crypto?.randomUUID?.() ?? Date.now() + '_' + Math.random().toString(36).slice(2)) {
        const storageKey = key('queue_' + type + '_' + id);
        const payload = { ...data, expected_user_id: profile.user || null, device_id: data.device_id || deviceId() };
        if (type === 'family') {
            payload.turn_id = id;
            payload.expected_family_id = profile.family || null;
        } else payload.submission_id = id;
        return { key: storageKey, stored: set(storageKey, JSON.stringify({ type, payload })) };
    }

    function queue() {
        const keys = new Set(memory.keys());
        try {
            for (let i = 0; i < localStorage.length; i++) keys.add(localStorage.key(i));
        } catch { /* A restricted browser can still play. */ }
        return [...keys].filter(entry => entry?.startsWith(key('queue_'))).map(entry => [entry, parse(entry)]).filter(([, data]) => data);
    }

    function hasFamilyTurn(date) {
        return queue().some(([, data]) => data.type === 'family' && data.payload.date === date && data.payload.expected_family_id === profile.family);
    }

    function importLegacyQueue() {
        if (!globalThis.indexedDB) return Promise.resolve();
        return new Promise(resolve => {
            let request;
            try { request = indexedDB.open('blockforge_db'); } catch { resolve(); return; }
            request.onerror = request.onblocked = () => resolve();
            request.onsuccess = () => {
                const db = request.result;
                const stores = ['scores', 'familyMoves'].filter(name => db.objectStoreNames.contains(name));
                if (!stores.length) { set('bf_imported_queue', '1'); db.close(); resolve(); return; }
                const tx = db.transaction(stores, 'readonly');
                let imported = true;
                for (const store of stores) {
                    const rows = tx.objectStore(store).getAll();
                    rows.onsuccess = () => {
                        for (const row of rows.result) {
                            if (row.synced) continue;
                            const id = `legacy_${store}_${row.id}`;
                            if (store === 'scores' && Number.isInteger(row.score)) {
                                const { mode, score, lines_cleared, level_reached, duration_ms, seed, device_id } = row;
                                imported = enqueue('score', { mode, score, lines_cleared, level_reached, duration_ms, seed, device_id }, id).stored && imported;
                            } else if (store === 'familyMoves' && row.date === today() && row.actions?.length) {
                                const result = row.result || { score_delta: row.score_delta };
                                imported = enqueue('family', { date: row.date, actions: row.actions, result }, id).stored && imported;
                            }
                        }
                    };
                }
                tx.oncomplete = () => { if (imported) set('bf_imported_queue', '1'); db.close(); resolve(); };
                tx.onerror = tx.onabort = () => { db.close(); resolve(); };
            };
        });
    }

    return {
        init, today, getSettings, saveSettings, bestScore, saveBest, markDailyPlayed, dailyPlayed,
        cacheDaily, cachedDaily, cacheFamily, cachedFamily, familyError, getFamilyError,
        enqueue, queue, remove, hasFamilyTurn,
        canSync: () => Boolean(profile.user), hasQueued: key => Boolean(get(key))
    };
})();
