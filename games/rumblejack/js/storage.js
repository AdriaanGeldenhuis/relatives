'use strict';

// Rumblejack device storage: per-player saves, the offline score queue and the
// one-time import of the original v1 records.
//
// Keys (shared contract):
//   relatives:rumblejack:v2:<playerId>                  save object (JSON)
//   relatives:rumblejack:v2:<playerId>:queue:<run_uuid> one queued run each (JSON)
//   relatives:rumblejack:last_player                    {"id","name"} of the last signed-in player
//   relatives:rumblejack:v1:<accountId>[:sound]         legacy records, read but never deleted
//
// Every read and write survives a browser that blocks or fills localStorage:
// values that cannot be stored are kept in memory for the rest of the visit.
(() => {
    const Rumblejack = (globalThis.Rumblejack ??= {});
    const PREFIX = 'relatives:rumblejack:';
    const LAST_PLAYER = `${PREFIX}last_player`;
    const SAVE_VERSION = 2;
    const QUEUE_CAP = 100;
    const MAX_GEM_MASK = 0xffff;
    const LEGACY_STAGES = ['fernfall-1', 'emberglass-1', 'cloudcap-1'];
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const STAGE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
    const MODES = new Set(['big', 'little']);
    const memory = new Map();
    let current = null;

    // --- raw key/value access ----------------------------------------------

    function store() {
        try { return globalThis.localStorage ?? null; } catch { return null; }
    }

    function isQuotaError(error) {
        return error?.name === 'QuotaExceededError' || error?.name === 'NS_ERROR_DOM_QUOTA_REACHED'
            || error?.code === 22 || error?.code === 1014;
    }

    function read(key) {
        if (memory.has(key)) return memory.get(key);
        try { return store()?.getItem(key) ?? null; } catch { return null; }
    }

    // Returns 'device' when the value reached localStorage, otherwise keeps it in
    // memory and reports why: 'quota' (storage full) or 'unavailable'.
    function write(key, value) {
        const local = store();
        if (local) {
            try {
                local.setItem(key, value);
                memory.delete(key);
                return { stored: 'device' };
            } catch (error) {
                memory.set(key, value);
                return { stored: 'memory', error: isQuotaError(error) ? 'quota' : 'unavailable' };
            }
        }
        memory.set(key, value);
        return { stored: 'memory', error: 'unavailable' };
    }

    function remove(key) {
        memory.delete(key);
        try { store()?.removeItem(key); } catch { /* The in-memory copy is already gone. */ }
    }

    function parse(key) {
        const raw = read(key);
        if (raw === null) return null;
        try { return JSON.parse(raw); } catch { return null; }
    }

    function keysWithPrefix(prefix) {
        const keys = new Set([...memory.keys()].filter((key) => key.startsWith(prefix)));
        const local = store();
        try {
            for (let index = 0; local && index < local.length; index++) {
                const key = local.key(index);
                if (key?.startsWith(prefix)) keys.add(key);
            }
        } catch {
            // Storage may be blocked in a restricted browsing session.
        }
        return [...keys];
    }

    // --- value helpers -------------------------------------------------------

    function isObject(value) {
        return value !== null && typeof value === 'object' && !Array.isArray(value);
    }

    function wholeNumber(value, max = Number.MAX_SAFE_INTEGER) {
        return Number.isSafeInteger(value) && value >= 0 && value <= max;
    }

    function cleanId(value) {
        const id = String(value ?? '').trim();
        return /^[1-9][0-9]{0,18}$/.test(id) ? id : '';
    }

    function cleanName(value) {
        return typeof value === 'string' ? value.trim().slice(0, 80) : '';
    }

    function saveKey(playerId = current?.id) {
        return playerId ? `${PREFIX}v2:${playerId}` : '';
    }

    function queuePrefix(playerId = current?.id) {
        return playerId ? `${PREFIX}v2:${playerId}:queue:` : '';
    }

    // --- save object ---------------------------------------------------------

    function normalizeStage(entry) {
        const stage = isObject(entry) ? { ...entry } : {};
        stage.timeMs = wholeNumber(stage.timeMs) ? stage.timeMs : 0;
        stage.gems = wholeNumber(stage.gems, MAX_GEM_MASK) ? stage.gems : 0;
        stage.bestScore = wholeNumber(stage.bestScore) ? stage.bestScore : 0;
        return stage;
    }

    // Unknown top-level and per-stage fields are carried through untouched, so
    // later additions (seed bank, outfits, stickers, friends...) need no migration.
    function normalizeSave(raw) {
        const data = isObject(raw) ? raw : {};
        const stages = {};
        if (isObject(data.stages)) {
            for (const [id, entry] of Object.entries(data.stages)) {
                if (STAGE_ID.test(id)) stages[id] = normalizeStage(entry);
            }
        }
        const settings = isObject(data.settings) ? { ...data.settings } : {};
        settings.sound = settings.sound !== false;
        return { ...data, version: SAVE_VERSION, stages, settings };
    }

    function emptySave() {
        return normalizeSave({});
    }

    function load() {
        const key = saveKey();
        return normalizeSave(key ? parse(key) : memorySave());
    }

    function memorySave() {
        try { return JSON.parse(memory.get('guest') ?? 'null'); } catch { return null; }
    }

    // Without a known player, progress lives only in memory for this visit.
    function save(data) {
        const value = JSON.stringify(normalizeSave(data));
        const key = saveKey();
        if (!key) {
            memory.set('guest', value);
            return { ok: true, stored: 'memory' };
        }
        const result = write(key, value);
        return result.error ? { ok: false, error: result.error, stored: result.stored } : { ok: true, stored: result.stored };
    }

    // Merges one cleared run into the save and reports which bests it set.
    function recordStage(stageId, { timeMs = 0, gems = 0, score = null } = {}) {
        const data = load();
        const before = normalizeStage(data.stages[stageId]);
        const time = wholeNumber(timeMs) ? timeMs : 0;
        const points = wholeNumber(score) ? score : null;
        const after = { ...before };
        const bestTime = time > 0 && (before.timeMs === 0 || time < before.timeMs);
        const bestScore = points !== null && points > before.bestScore;
        if (bestTime) after.timeMs = time;
        if (bestScore) after.bestScore = points;
        after.gems = (before.gems | (wholeNumber(gems, MAX_GEM_MASK) ? gems : 0)) & MAX_GEM_MASK;
        data.stages[stageId] = after;
        const result = save(data);
        return { ...result, bestTime, bestScore, previous: before, stage: after };
    }

    function getSound() {
        return load().settings.sound;
    }

    function setSound(on) {
        const data = load();
        data.settings.sound = Boolean(on);
        return save(data);
    }

    // --- v1 import -----------------------------------------------------------

    // Copies the v1 best times (seconds -> ms) and gem bitmasks of the three
    // original courses into the v2 save. Times and gems merge as minimum and
    // union, so running it again changes nothing; the v1 sound choice is taken
    // only on the first import so a later v2 toggle is never overwritten.
    function migrateV1(accountId) {
        const id = cleanId(accountId);
        if (!id) return { ok: false, migrated: false };
        const legacyKey = `${PREFIX}v1:${id}`;
        const legacy = parse(legacyKey);
        const legacySound = read(`${legacyKey}:sound`);
        const key = saveKey(id);
        const data = normalizeSave(parse(key));
        const imports = isObject(data.imports) ? { ...data.imports } : {};
        let changed = false;

        if (Array.isArray(legacy)) {
            LEGACY_STAGES.forEach((stageId, index) => {
                const record = legacy[index];
                if (!isObject(record)) return;
                const seconds = Number(record.time);
                const timeMs = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0;
                const gems = Number.isInteger(record.gems) ? record.gems & 7 : 0;
                if (!timeMs && !gems) return;
                const stage = normalizeStage(data.stages[stageId]);
                const nextTime = timeMs && (!stage.timeMs || timeMs < stage.timeMs) ? timeMs : stage.timeMs;
                const nextGems = stage.gems | gems;
                if (nextTime !== stage.timeMs || nextGems !== stage.gems || !data.stages[stageId]) {
                    data.stages[stageId] = { ...stage, timeMs: nextTime, gems: nextGems };
                    changed = true;
                }
            });
        }
        if (!imports.v1Sound && (legacySound === 'on' || legacySound === 'off')) {
            data.settings.sound = legacySound === 'on';
            imports.v1Sound = true;
            changed = true;
        }
        if (Array.isArray(legacy) && !imports.v1) {
            imports.v1 = true;
            changed = true;
        }
        if (!changed) return { ok: true, migrated: false };
        data.imports = imports;
        const result = write(key, JSON.stringify(data));
        return { ok: !result.error, migrated: true, ...(result.error ? { error: result.error } : {}) };
    }

    // --- player --------------------------------------------------------------

    // Online the page names the signed-in account; the offline shell falls back
    // to the last player seen on this device. Without either, playing still
    // works but no runs are queued.
    function init(accountId, name) {
        const id = cleanId(accountId);
        if (id) {
            const last = parse(LAST_PLAYER);
            const label = cleanName(name) || (isObject(last) && cleanId(last.id) === id ? cleanName(last.name) : '');
            current = { id, name: label };
            write(LAST_PLAYER, JSON.stringify(current));
        } else {
            const last = parse(LAST_PLAYER);
            const lastId = isObject(last) ? cleanId(last.id) : '';
            current = lastId ? { id: lastId, name: cleanName(last.name) } : null;
        }
        if (current) migrateV1(current.id);
        return player();
    }

    function player() {
        return current ? { ...current } : null;
    }

    // --- run queue -----------------------------------------------------------

    function uuid() {
        const cryptoApi = globalThis.crypto;
        if (typeof cryptoApi?.randomUUID === 'function') {
            try { return cryptoApi.randomUUID(); } catch { /* Insecure contexts lack randomUUID. */ }
        }
        const bytes = new Uint8Array(16);
        if (typeof cryptoApi?.getRandomValues === 'function') cryptoApi.getRandomValues(bytes);
        else for (let index = 0; index < 16; index++) bytes[index] = Math.floor(Math.random() * 256);
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }

    function validRun(run) {
        return isObject(run)
            && typeof run.run_uuid === 'string' && UUID.test(run.run_uuid)
            && Number.isSafeInteger(run.expected_user_id) && run.expected_user_id > 0
            && typeof run.stage_id === 'string' && STAGE_ID.test(run.stage_id)
            && wholeNumber(run.seeds, 100000)
            && wholeNumber(run.gems, 16)
            && wholeNumber(run.time_ms) && run.time_ms > 0
            && wholeNumber(run.played_at) && run.played_at > 0
            && MODES.has(run.mode);
    }

    function runScore(run) {
        if (wholeNumber(run.score)) return run.score;
        try {
            const score = Rumblejack.scoring?.runScore?.(run.stage_id, run.seeds, run.gems, run.time_ms);
            if (Number.isFinite(score)) return score;
        } catch {
            // Fall through to the rough order below.
        }
        return run.seeds + run.gems * 100;
    }

    function queueEntries() {
        const prefix = queuePrefix();
        if (!prefix) return [];
        const entries = [];
        for (const key of keysWithPrefix(prefix)) {
            const run = parse(key);
            if (validRun(run) && key === prefix + run.run_uuid) entries.push({ key, run });
        }
        return entries.sort((a, b) => a.run.played_at - b.run.played_at || a.run.run_uuid.localeCompare(b.run.run_uuid));
    }

    // Keeps the queue at QUEUE_CAP by dropping the weakest run of a stage that
    // has another queued run, so each stage's best stays; only when every stage
    // is down to one run does the overall weakest go. A newly queued run is one
    // of the entries and competes like the rest, so a weaker repeat of a stage
    // can never push that stage's queued best out.
    function makeRoom(entries) {
        const dropped = [];
        while (entries.length > QUEUE_CAP) {
            const counts = new Map();
            for (const { run } of entries) counts.set(run.stage_id, (counts.get(run.stage_id) ?? 0) + 1);
            const pool = entries.filter(({ run }) => counts.get(run.stage_id) > 1);
            const candidates = pool.length ? pool : entries;
            let victim = candidates[0];
            for (const entry of candidates) {
                const diff = runScore(entry.run) - runScore(victim.run);
                if (diff < 0 || (diff === 0 && entry.run.played_at < victim.run.played_at)) victim = entry;
            }
            remove(victim.key);
            entries.splice(entries.indexOf(victim), 1);
            dropped.push(victim.run.run_uuid);
        }
        return dropped;
    }

    // Adds a cleared run to the upload queue. Returns { ok: true, uuid, run,
    // dropped } or { ok: false, error } where error is 'no_player', 'invalid',
    // 'quota', 'unavailable' or 'queue_full'. Runs that could not be stored on
    // the device are still held in memory, so they can upload if the family
    // server is reachable now. 'queue_full' means the queue was at its cap and
    // this run was the one to drop; `covered` is then true when a run of the
    // same stage scoring at least as much is still waiting, so the player's
    // adventure total loses nothing.
    function queueRun(input) {
        if (!current) return { ok: false, error: 'no_player' };
        const run = {
            run_uuid: typeof input?.run_uuid === 'string' && UUID.test(input.run_uuid) ? input.run_uuid : uuid(),
            expected_user_id: Number(current.id),
            stage_id: input?.stage_id,
            seeds: input?.seeds,
            gems: input?.gems,
            time_ms: input?.time_ms,
            played_at: input?.played_at ?? Date.now(),
            mode: input?.mode ?? 'big',
        };
        if (wholeNumber(input?.score)) run.score = input.score;
        if (!validRun(run)) return { ok: false, error: 'invalid' };

        const result = write(queuePrefix() + run.run_uuid, JSON.stringify(run));
        if (result.error) return { ok: false, error: result.error, uuid: run.run_uuid, run, dropped: [] };
        const entries = queueEntries();
        const dropped = makeRoom(entries);
        if (dropped.includes(run.run_uuid)) {
            const covered = entries.some((entry) => entry.run.stage_id === run.stage_id && runScore(entry.run) >= runScore(run));
            return { ok: false, error: 'queue_full', covered, uuid: run.run_uuid, run, dropped: dropped.filter((id) => id !== run.run_uuid) };
        }
        return { ok: true, uuid: run.run_uuid, run, dropped };
    }

    function queuedRuns() {
        return queueEntries().map(({ run }) => ({ ...run }));
    }

    function removeRuns(uuids) {
        const prefix = queuePrefix();
        if (!prefix || !uuids) return 0;
        let removed = 0;
        for (const id of new Set(uuids)) {
            if (typeof id !== 'string' || !UUID.test(id)) continue;
            const key = prefix + id;
            if (read(key) !== null) removed++;
            remove(key);
        }
        return removed;
    }

    function pendingCount() {
        return queueEntries().length;
    }

    function hasQueued(id) {
        const prefix = queuePrefix();
        return Boolean(prefix && typeof id === 'string' && read(prefix + id) !== null);
    }

    function isSaveKey(key) {
        return Boolean(current) && key === saveKey();
    }

    function isQueueKey(key) {
        return Boolean(current) && typeof key === 'string' && key.startsWith(queuePrefix());
    }

    // Test hook: forget the in-memory fallback and the current player.
    function reset() {
        memory.clear();
        current = null;
    }

    const storage = {
        QUEUE_CAP,
        LEGACY_STAGES,
        init, player, load, save, recordStage, migrateV1,
        queueRun, queuedRuns, removeRuns, pendingCount, hasQueued,
        getSound, setSound, uuid, saveKey, queuePrefix, isSaveKey, isQueueKey, emptySave, reset,
    };
    Rumblejack.storage = storage;
    if (typeof module !== 'undefined' && module.exports) module.exports = storage;
})();
