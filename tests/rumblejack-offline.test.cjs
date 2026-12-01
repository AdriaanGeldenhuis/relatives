'use strict';

// Rumblejack offline play: device storage, the score upload queue and the
// service worker's precache list. Run with: node --test tests/rumblejack-offline.test.cjs

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test, beforeEach } = require('node:test');

const ROOT = path.join(__dirname, '..');
const GAME = path.join(ROOT, 'games', 'rumblejack');
const CONTRACT_SCRIPTS = ['levels', 'scoring', 'engine', 'renderer', 'audio', 'storage', 'sync', 'input', 'ui', 'game'];
// Versions already served to players: the CDN and browsers keep every ?v= URL
// for a year, so new assets always need a version that was never used.
const SHIPPED_VERSIONS = ['2.0.0', '2.1.0'];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// --- fakes -------------------------------------------------------------------

class FakeStorage {
    constructor({ quota = Infinity } = {}) {
        this.map = new Map();
        this.quota = quota;
    }
    get length() { return this.map.size; }
    key(index) { return [...this.map.keys()][index] ?? null; }
    getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
    setItem(key, value) {
        const text = String(value);
        let used = 0;
        for (const [k, v] of this.map) if (k !== key) used += k.length + v.length;
        if (used + key.length + text.length > this.quota) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        this.map.set(key, text);
    }
    removeItem(key) { this.map.delete(key); }
}

function useLocalStorage(value) {
    Object.defineProperty(globalThis, 'localStorage', { value, configurable: true, writable: true });
    return value;
}

function blockLocalStorage() {
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        get() { throw new DOMException('Storage is disabled.', 'SecurityError'); },
    });
}

function useNavigator(value) {
    Object.defineProperty(globalThis, 'navigator', { value, configurable: true, writable: true });
}

function usePage({ token = '', account = '' } = {}) {
    globalThis.document = {
        visibilityState: 'visible',
        body: { dataset: { account } },
        addEventListener() {},
        querySelector(selector) {
            return selector === 'meta[name="rumblejack-token"]' ? { getAttribute: (name) => (name === 'content' ? token : null) } : null;
        },
    };
}

function json(status, body, headers = {}) {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

// Scripted fetch: each handler gets (url, init, body) and returns a Response.
function useFetch(handler) {
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
        const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
        const call = { url: String(url), method: init.method ?? 'GET', headers: init.headers ?? {}, init, body };
        calls.push(call);
        return handler(call, calls);
    };
    return calls;
}

const posts = (calls) => calls.filter((call) => call.url.endsWith('/api/submit_score.php'));
const sessionCalls = (calls) => calls.filter((call) => call.url.endsWith('/api/session.php'));

function acceptAll(call) {
    return json(200, { ok: true, accepted: call.body.runs.map((run) => run.run_uuid), rejected: [], total: 4200 });
}

// --- modules under test ------------------------------------------------------

useLocalStorage(new FakeStorage());
const storage = require('../games/rumblejack/js/storage.js');
const sync = require('../games/rumblejack/js/sync.js');

function run(overrides = {}) {
    return { stage_id: 'fernfall-1', seeds: 60, gems: 2, time_ms: 13_500, played_at: 1_700_000_000_000, mode: 'big', ...overrides };
}

function queueMany(count, overrides = {}) {
    const ids = [];
    for (let index = 0; index < count; index++) {
        const result = storage.queueRun(run({ played_at: 1_700_000_000_000 + index, ...overrides }));
        assert.equal(result.ok, true, `queueing run ${index}`);
        ids.push(result.uuid);
    }
    return ids;
}

beforeEach(() => {
    useLocalStorage(new FakeStorage());
    useNavigator({ onLine: true });
    usePage();
    storage.reset();
    sync.reset();
    useFetch(() => { throw new Error('unexpected fetch'); });
});

// --- storage: player and v1 migration ------------------------------------------

test('modules attach to globalThis.Rumblejack and export the same objects', () => {
    assert.equal(globalThis.Rumblejack.storage, storage);
    assert.equal(globalThis.Rumblejack.sync, sync);
});

test('v1 records migrate into the v2 save: seconds to ms, gem masks and the sound choice', () => {
    const local = globalThis.localStorage;
    local.setItem('relatives:rumblejack:v1:7', JSON.stringify([{ time: 12.5, gems: 5 }, { time: 20.2504, gems: 2 }, { time: 0, gems: 0 }]));
    local.setItem('relatives:rumblejack:v1:7:sound', 'off');

    assert.deepEqual(storage.init('7', 'Ada'), { id: '7', name: 'Ada' });
    assert.deepEqual(JSON.parse(local.getItem('relatives:rumblejack:last_player')), { id: '7', name: 'Ada' });

    const save = storage.load();
    assert.equal(save.version, 2);
    assert.deepEqual(save.stages['fernfall-1'], { timeMs: 12_500, gems: 5, bestScore: 0 });
    assert.deepEqual(save.stages['emberglass-1'], { timeMs: 20_250, gems: 2, bestScore: 0 });
    assert.equal(save.stages['cloudcap-1'], undefined, 'an uncleared v1 course stays empty');
    assert.equal(save.settings.sound, false);
    assert.equal(storage.getSound(), false);

    // v1 keys are never deleted.
    assert.ok(local.getItem('relatives:rumblejack:v1:7'));
    assert.equal(local.getItem('relatives:rumblejack:v1:7:sound'), 'off');
});

test('v1 migration is idempotent and never undoes newer v2 progress', () => {
    const local = globalThis.localStorage;
    local.setItem('relatives:rumblejack:v1:7', JSON.stringify([{ time: 15, gems: 1 }, { time: 0, gems: 0 }, { time: 0, gems: 0 }]));
    local.setItem('relatives:rumblejack:v1:7:sound', 'off');
    storage.init('7', 'Ada');
    const first = local.getItem('relatives:rumblejack:v2:7');

    assert.deepEqual(storage.migrateV1('7'), { ok: true, migrated: false });
    assert.equal(local.getItem('relatives:rumblejack:v2:7'), first, 'a second run leaves the save byte-identical');

    // Faster v2 times, extra gems and a later sound toggle all survive another import.
    storage.recordStage('fernfall-1', { timeMs: 11_000, gems: 4, score: 1500 });
    storage.setSound(true);
    storage.migrateV1('7');
    storage.reset();
    storage.init('7', 'Ada');
    const save = storage.load();
    assert.deepEqual(save.stages['fernfall-1'], { timeMs: 11_000, gems: 5, bestScore: 1500 });
    assert.equal(save.settings.sound, true);
});

test('the save keeps fields it does not know, so later milestones need no migration', () => {
    storage.init('7', 'Ada');
    const save = storage.load();
    save.seedBank = 42;
    save.outfits = ['scarf'];
    save.stages['fernfall-1'] = { timeMs: 9000, gems: 1, bestScore: 900, stickers: ['first-clear'] };
    assert.equal(storage.save(save).ok, true);

    const loaded = storage.load();
    assert.equal(loaded.seedBank, 42);
    assert.deepEqual(loaded.outfits, ['scarf']);
    assert.deepEqual(loaded.stages['fernfall-1'].stickers, ['first-clear']);
});

test('recordStage keeps the best time and score and unions the gems', () => {
    storage.init('7', 'Ada');
    let outcome = storage.recordStage('cloudcap-1', { timeMs: 20_000, gems: 1, score: 1200 });
    assert.equal(outcome.bestTime, true);
    assert.equal(outcome.bestScore, true);
    outcome = storage.recordStage('cloudcap-1', { timeMs: 21_000, gems: 4, score: 1100 });
    assert.equal(outcome.bestTime, false);
    assert.equal(outcome.bestScore, false);
    assert.deepEqual(storage.load().stages['cloudcap-1'], { timeMs: 20_000, gems: 5, bestScore: 1200 });
});

test('the offline shell plays as the last player, and without one queues nothing', () => {
    storage.init('7', 'Ada');
    storage.reset();
    assert.deepEqual(storage.init('', ''), { id: '7', name: 'Ada' });
    assert.equal(storage.queueRun(run()).ok, true);

    useLocalStorage(new FakeStorage());
    storage.reset();
    assert.equal(storage.init('', ''), null);
    assert.deepEqual(storage.queueRun(run()), { ok: false, error: 'no_player' });
    assert.equal(storage.pendingCount(), 0);
    // Progress still works for the visit.
    storage.recordStage('fernfall-1', { timeMs: 10_000, gems: 1 });
    assert.equal(storage.load().stages['fernfall-1'].timeMs, 10_000);
});

// --- storage: queue -------------------------------------------------------------

test('queued runs are stored one per key, listed and removed', () => {
    storage.init('7', 'Ada');
    const result = storage.queueRun(run({ score: 1337 }));
    assert.equal(result.ok, true);
    assert.match(result.uuid, UUID_V4);

    const key = `relatives:rumblejack:v2:7:queue:${result.uuid}`;
    const stored = JSON.parse(globalThis.localStorage.getItem(key));
    assert.equal(stored.expected_user_id, 7);
    assert.equal(stored.run_uuid, result.uuid);

    const listed = storage.queuedRuns();
    assert.equal(listed.length, 1);
    assert.deepEqual(listed[0], { ...run(), run_uuid: result.uuid, expected_user_id: 7, score: 1337 });
    assert.equal(storage.pendingCount(), 1);
    assert.equal(storage.hasQueued(result.uuid), true);

    assert.equal(storage.removeRuns([result.uuid]), 1);
    assert.equal(storage.pendingCount(), 0);
    assert.equal(globalThis.localStorage.getItem(key), null);
});

test('invalid runs are refused and corrupt queue records are ignored', () => {
    storage.init('7', 'Ada');
    assert.deepEqual(storage.queueRun(run({ time_ms: -5 })), { ok: false, error: 'invalid' });
    assert.deepEqual(storage.queueRun(run({ stage_id: '' })), { ok: false, error: 'invalid' });
    assert.deepEqual(storage.queueRun(run({ mode: 'huge' })), { ok: false, error: 'invalid' });
    globalThis.localStorage.setItem('relatives:rumblejack:v2:7:queue:not-a-run', '{oops');
    assert.equal(storage.pendingCount(), 0);
});

test('a run uuid falls back to crypto.getRandomValues in v4 format', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: { getRandomValues: (bytes) => { for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 37 + 11) & 255; return bytes; } },
    });
    try {
        const id = storage.uuid();
        assert.match(id, UUID_V4);
    } finally {
        Object.defineProperty(globalThis, 'crypto', original);
    }
    assert.match(storage.uuid(), UUID_V4);
});

test('the queue is capped at 100, dropping the weakest run of a stage first', () => {
    storage.init('7', 'Ada');
    // One lone cloudcap run with the lowest score, then 99 fernfall runs.
    const lone = storage.queueRun(run({ stage_id: 'cloudcap-1', score: 5, played_at: 1 }));
    const scores = [];
    for (let index = 0; index < 99; index++) {
        const score = 1000 + index;
        scores.push(storage.queueRun(run({ score, played_at: 100 + index })).uuid);
    }
    assert.equal(storage.pendingCount(), 100);

    const extra = storage.queueRun(run({ score: 1999, played_at: 999 }));
    assert.equal(extra.ok, true);
    assert.deepEqual(extra.dropped, [scores[0]], 'the lowest fernfall run goes, not the only cloudcap run');
    assert.equal(storage.pendingCount(), 100);
    assert.equal(storage.hasQueued(lone.uuid), true);
    assert.equal(storage.hasQueued(extra.uuid), true);
    assert.equal(storage.hasQueued(scores[0]), false);
});

test('a full queue never drops a stage best for a weaker incoming run of that stage', () => {
    storage.init('7', 'Ada');
    for (let index = 0; index < 99; index++) storage.queueRun(run({ score: 1701, played_at: 100 + index }));
    const best = storage.queueRun(run({ stage_id: 'cloudcap-1', score: 1125, played_at: 500 }));
    assert.equal(storage.pendingCount(), 100);

    const weak = storage.queueRun(run({ stage_id: 'cloudcap-1', score: 708, played_at: 600 }));
    assert.equal(weak.ok, false);
    assert.equal(weak.error, 'queue_full');
    assert.equal(weak.covered, true, 'a better cloudcap run is still waiting');
    assert.deepEqual(weak.dropped, []);
    assert.equal(storage.hasQueued(best.uuid), true, 'the cloudcap best stays');
    assert.equal(storage.hasQueued(weak.uuid), false);
    assert.equal(storage.pendingCount(), 100);

    // The same holds when the whole queue is one stage.
    storage.reset();
    useLocalStorage(new FakeStorage());
    storage.init('7', 'Ada');
    for (let index = 0; index < 100; index++) storage.queueRun(run({ score: 1982, played_at: 100 + index }));
    const repeat = storage.queueRun(run({ score: 622, played_at: 900 }));
    assert.deepEqual([repeat.ok, repeat.error, repeat.covered], [false, 'queue_full', true]);
    assert.equal(storage.hasQueued(repeat.uuid), false);
    assert.equal(storage.queuedRuns().every((queued) => queued.score === 1982), true);
});

test('a stronger incoming run replaces the weakest queued run of its stage', () => {
    storage.init('7', 'Ada');
    const weakest = storage.queueRun(run({ stage_id: 'cloudcap-1', score: 700, played_at: 1 })).uuid;
    storage.queueRun(run({ stage_id: 'cloudcap-1', score: 900, played_at: 2 }));
    for (let index = 0; index < 98; index++) storage.queueRun(run({ score: 1800, played_at: 100 + index }));
    assert.equal(storage.pendingCount(), 100);

    const strong = storage.queueRun(run({ stage_id: 'cloudcap-1', score: 1200, played_at: 999 }));
    assert.equal(strong.ok, true);
    assert.deepEqual(strong.dropped, [weakest]);
    assert.equal(storage.hasQueued(strong.uuid), true);
    assert.equal(storage.pendingCount(), 100);
});

test('a full device reports quota but keeps the run in memory for this visit', () => {
    storage.init('7', 'Ada');
    const save = globalThis.localStorage.getItem('relatives:rumblejack:last_player');
    assert.ok(save);
    // Leave room for nothing more.
    globalThis.localStorage.quota = [...globalThis.localStorage.map].reduce((sum, [k, v]) => sum + k.length + v.length, 0);

    const result = storage.queueRun(run());
    assert.equal(result.ok, false);
    assert.equal(result.error, 'quota');
    assert.match(result.uuid, UUID_V4);
    assert.equal(globalThis.localStorage.getItem(`relatives:rumblejack:v2:7:queue:${result.uuid}`), null);
    assert.equal(storage.pendingCount(), 1, 'the run can still upload while the page is open');

    const saved = storage.recordStage('fernfall-1', { timeMs: 9_000, gems: 1 });
    assert.equal(saved.ok, false);
    assert.equal(saved.error, 'quota');
    assert.equal(storage.load().stages['fernfall-1'].timeMs, 9_000, 'progress survives in memory');
});

test('blocked localStorage falls back to memory without throwing', () => {
    blockLocalStorage();
    assert.deepEqual(storage.init('9', 'Cy'), { id: '9', name: 'Cy' });
    const queued = storage.queueRun(run());
    assert.equal(queued.ok, false);
    assert.equal(queued.error, 'unavailable');
    assert.equal(storage.pendingCount(), 1);
    storage.setSound(false);
    assert.equal(storage.getSound(), false);
    assert.equal(storage.removeRuns([queued.uuid]), 1);
    assert.equal(storage.pendingCount(), 0);
});

// --- sync -------------------------------------------------------------------------

test('2xx drops accepted and rejected runs and keeps the rest', async () => {
    usePage({ token: 'tok-1', account: '7' });
    storage.init('7', 'Ada');
    const [a, b, c] = queueMany(3, { score: 1500 });
    const calls = useFetch((call) => json(200, { ok: true, accepted: [a], rejected: [b], total: 1777 }));

    const report = await sync.flush();
    assert.equal(report.status, 'synced');
    assert.deepEqual(report.accepted, [a]);
    assert.deepEqual(report.rejected, [b]);
    assert.equal(report.total, 1777);
    assert.equal(report.pending, 1);
    assert.deepEqual(storage.queuedRuns().map((queued) => queued.run_uuid), [c]);

    const [post] = posts(calls);
    assert.equal(calls.length, 1, 'the page token is used without asking the session endpoint');
    assert.equal(post.url, '/games/rumblejack/api/submit_score.php');
    assert.equal(post.method, 'POST');
    assert.equal(post.headers['X-CSRF-Token'], 'tok-1');
    assert.equal(post.init.credentials, 'same-origin');
    assert.equal(post.init.cache, 'no-store');
    assert.ok(post.init.signal, 'requests carry a timeout signal');
    assert.equal(post.body.runs.length, 3);
    assert.deepEqual(Object.keys(post.body.runs[0]).sort(),
        ['expected_user_id', 'gems', 'mode', 'played_at', 'run_uuid', 'seeds', 'stage_id', 'time_ms']);
});

test('runs go up in batches of at most 20', async () => {
    usePage({ token: 'tok-1', account: '7' });
    storage.init('7', 'Ada');
    queueMany(45);
    const calls = useFetch(acceptAll);
    const changes = [];
    sync.start({ onChange: (state) => changes.push(state) });
    const report = await sync.flush();
    assert.deepEqual(posts(calls).map((call) => call.body.runs.length), [20, 20, 5]);
    assert.equal(report.accepted.length, 45);
    assert.equal(storage.pendingCount(), 0);
    assert.ok(changes.length >= 1 && changes.at(-1).pending === 0, 'onChange hears the new pending count');
});

test('503 keeps the queue', async () => {
    usePage({ token: 'tok-1', account: '7' });
    storage.init('7', 'Ada');
    queueMany(2);
    const calls = useFetch(() => json(503, { ok: false, error: 'unavailable' }));
    const report = await sync.flush();
    assert.equal(report.status, 'unavailable');
    assert.equal(posts(calls).length, 1);
    assert.equal(storage.pendingCount(), 2);
});

test('401 refetches the token once and retries with it', async () => {
    usePage({ token: 'stale', account: '7' });
    storage.init('7', 'Ada');
    queueMany(2);
    const calls = useFetch((call) => {
        if (call.url.endsWith('/api/session.php')) return json(200, { ok: true, user_id: 7, name: 'Ada', csrf: 'fresh' });
        return call.headers['X-CSRF-Token'] === 'fresh' ? acceptAll(call) : json(401, { ok: false, error: 'signed_out' });
    });
    const report = await sync.flush();
    assert.equal(report.status, 'synced');
    assert.deepEqual(calls.map((call) => `${call.method} ${call.url.split('/').pop()} ${call.headers['X-CSRF-Token'] ?? ''}`.trim()),
        ['POST submit_score.php stale', 'GET session.php', 'POST submit_score.php fresh']);
    assert.equal(sessionCalls(calls)[0].init.credentials, 'same-origin');
    assert.equal(storage.pendingCount(), 0);
});

test('a second 401/403 after the refetch keeps the queue', async () => {
    usePage({ token: 'stale', account: '7' });
    storage.init('7', 'Ada');
    queueMany(2);
    const calls = useFetch((call) => (call.url.endsWith('/api/session.php')
        ? json(200, { ok: true, user_id: 7, name: 'Ada', csrf: 'fresh' })
        : json(403, { ok: false, error: 'csrf' })));
    const report = await sync.flush();
    assert.equal(report.status, 'forbidden');
    assert.equal(sessionCalls(calls).length, 1, 'the token is refetched only once');
    assert.equal(posts(calls).length, 2);
    assert.equal(storage.pendingCount(), 2);
});

test('a signed-out session keeps the queue', async () => {
    usePage({ token: 'stale', account: '7' });
    storage.init('7', 'Ada');
    queueMany(1);
    const calls = useFetch((call) => json(401, { ok: false, error: 'signed_out' }));
    const report = await sync.flush();
    assert.equal(report.status, 'signed_out');
    assert.equal(posts(calls).length, 1);
    assert.equal(sessionCalls(calls).length, 1);
    assert.equal(storage.pendingCount(), 1);
});

test('409 account_changed keeps the queue', async () => {
    usePage({ token: 'tok-1', account: '7' });
    storage.init('7', 'Ada');
    queueMany(2);
    useFetch(() => json(409, { ok: false, error: 'account_changed' }));
    const report = await sync.flush();
    assert.equal(report.status, 'account_changed');
    assert.equal(storage.pendingCount(), 2);
});

test('429 keeps the queue and waits for Retry-After before sending again', async () => {
    usePage({ token: 'tok-1', account: '7' });
    storage.init('7', 'Ada');
    queueMany(1);
    const calls = useFetch(() => json(429, { ok: false, error: 'rate_limited' }, { 'Retry-After': '30' }));
    assert.equal((await sync.flush()).status, 'rate_limited');
    assert.equal((await sync.flush()).status, 'rate_limited');
    assert.equal(posts(calls).length, 1, 'no request goes out during the Retry-After window');
    assert.equal(storage.pendingCount(), 1);
});

test('network failures keep the queue and flush never throws', async () => {
    usePage({ token: 'tok-1', account: '7' });
    storage.init('7', 'Ada');
    queueMany(2);
    useFetch(() => { throw new TypeError('Failed to fetch'); });
    const report = await sync.flush();
    assert.equal(report.status, 'offline');
    assert.equal(storage.pendingCount(), 2);

    useNavigator({ onLine: false });
    const calls = useFetch(acceptAll);
    assert.equal((await sync.flush()).status, 'offline');
    assert.equal(calls.length, 0, 'nothing is attempted while the browser says it is offline');
});

test('runs recorded for another account are never sent', async () => {
    // Queued while player 7 was signed in...
    storage.init('7', 'Ada');
    queueMany(3);
    // ...then the offline shell (no token, no account) finds player 8 signed in.
    storage.reset();
    storage.init('', '');
    usePage();
    const calls = useFetch((call) => {
        if (call.url.endsWith('/api/session.php')) return json(200, { ok: true, user_id: 8, name: 'Bo', csrf: 'tok-8' });
        return acceptAll(call);
    });
    const report = await sync.flush();
    assert.equal(report.status, 'other_player');
    assert.equal(sessionCalls(calls).length, 1);
    assert.equal(posts(calls).length, 0);
    assert.equal(storage.pendingCount(), 3);
});

test('the offline shell learns the token from the session endpoint', async () => {
    storage.init('7', 'Ada');
    queueMany(2);
    storage.reset();
    storage.init('', '');
    usePage();
    const calls = useFetch((call) => (call.url.endsWith('/api/session.php')
        ? json(200, { ok: true, user_id: 7, name: 'Ada', csrf: 'tok-7' })
        : acceptAll(call)));
    const report = await sync.flush();
    assert.equal(report.status, 'synced');
    assert.equal(posts(calls)[0].headers['X-CSRF-Token'], 'tok-7');
    assert.equal(storage.pendingCount(), 0);
});

test('uploads run inside the rumblejack-scores Web Lock when available', async () => {
    const locks = [];
    useNavigator({ onLine: true, locks: { request: async (name, task) => { locks.push(name); return task(); } } });
    usePage({ token: 'tok-1', account: '7' });
    storage.init('7', 'Ada');
    queueMany(1);
    useFetch(acceptAll);
    await sync.flush();
    assert.deepEqual(locks, ['rumblejack-scores']);
});

test('a run queued during a flush is sent by a follow-up pass', async () => {
    usePage({ token: 'tok-1', account: '7' });
    storage.init('7', 'Ada');
    queueMany(1);
    let late = null;
    const calls = useFetch((call) => {
        if (!late) {
            late = storage.queueRun(run({ played_at: 1_800_000_000_000 })).uuid;
            void sync.flush();
        }
        return acceptAll(call);
    });
    await sync.flush();
    assert.equal(posts(calls).length, 2);
    assert.equal(storage.hasQueued(late), false);
    assert.equal(storage.pendingCount(), 0);
});

// --- page, service worker and manifest stay in step -------------------------------

function phpScripts(source) {
    const list = source.match(/\$scripts\s*=\s*\[([^\]]*)\]/);
    assert.ok(list, 'index.php declares $scripts');
    return [...list[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
}

test('sw.js VERSION and precached scripts match index.php', () => {
    const index = fs.readFileSync(path.join(GAME, 'index.php'), 'utf8');
    const sw = fs.readFileSync(path.join(GAME, 'sw.js'), 'utf8');

    const pageVersion = index.match(/\$version\s*=\s*'([^']+)'/)?.[1];
    const swVersion = sw.match(/const VERSION\s*=\s*'([^']+)'/)?.[1];
    assert.equal(pageVersion, '2.2.0');
    for (const shipped of SHIPPED_VERSIONS) assert.notEqual(pageVersion, shipped, `${shipped} has already shipped`);
    assert.equal(swVersion, pageVersion);

    const pageScripts = phpScripts(index);
    const swScripts = [...(sw.match(/const SCRIPTS\s*=\s*\[([^\]]*)\]/)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((match) => match[1]);
    assert.deepEqual(pageScripts, CONTRACT_SCRIPTS);
    assert.deepEqual(swScripts, pageScripts);
    assert.match(index, /js\/<\?= \$script \?>\.js\?v=<\?= \$version \?>/, 'scripts load with ?v=$version');
    assert.match(index, /css\/rumblejack\.css\?v=<\?= \$version \?>/);
    assert.match(index, /manifest\.json\?v=<\?= \$version \?>/);
    assert.match(sw, /const CACHE = 'rumblejack-' \+ VERSION;/);
    assert.match(sw, /OFFLINE_SHELL = GAME \+ '\?offline=1'/);
});

// Runs sw.js in a sandbox and returns what its fetch handler answers for a
// page load whose network fetch is `network` (a function returning or throwing).
async function swNavigate(network, { shellCached = true } = {}) {
    const listeners = {};
    const shell = new Response('offline shell', { status: 200 });
    const sandbox = {
        self: {
            location: { origin: 'https://family.test' },
            addEventListener: (type, listener) => { listeners[type] = listener; },
        },
        caches: {
            open: async () => ({ match: async (url) => (shellCached && url === '/games/rumblejack/?offline=1' ? shell : undefined) }),
        },
        fetch: async () => network(),
        Response, Request, URL, AbortController, setTimeout, clearTimeout,
    };
    require('node:vm').runInNewContext(fs.readFileSync(path.join(GAME, 'sw.js'), 'utf8'), sandbox);
    let answer = null;
    listeners.fetch({
        request: { method: 'GET', mode: 'navigate', url: 'https://family.test/games/rumblejack/' },
        respondWith: (promise) => { answer = promise; },
    });
    assert.ok(answer, 'the page load is handled by the service worker');
    return { response: await answer, shell };
}

test('page loads fall back to the saved shell offline and on server errors only', async () => {
    const page = new Response('signed-in page', { status: 200 });
    assert.equal((await swNavigate(() => page)).response, page);

    for (const status of [404, 403]) {
        const answer = new Response('', { status });
        assert.equal((await swNavigate(() => answer)).response, answer, `${status} passes through`);
    }
    const redirect = { status: 0, type: 'opaqueredirect' };
    assert.equal((await swNavigate(() => redirect)).response, redirect, 'a sign-in redirect passes through');

    for (const status of [500, 502, 503]) {
        const { response, shell } = await swNavigate(() => new Response('down', { status }));
        assert.equal(response, shell, `${status} serves the offline shell`);
    }
    const offline = await swNavigate(() => { throw new TypeError('Failed to fetch'); });
    assert.equal(offline.response, offline.shell);

    const unsaved = new Response('down', { status: 503 });
    assert.equal((await swNavigate(() => unsaved, { shellCached: false })).response, unsaved, 'no saved copy: the error page shows');
});

test('every precached file exists and the fonts match the stylesheet', () => {
    const sw = fs.readFileSync(path.join(GAME, 'sw.js'), 'utf8');
    const css = fs.readFileSync(path.join(GAME, 'css', 'rumblejack.css'), 'utf8');
    const fonts = [...css.matchAll(/url\('([^']+\.woff2)'\)/g)].map((match) => match[1]);
    assert.equal(fonts.length, 2);
    for (const font of fonts) assert.ok(sw.includes(`'${font}'`), `sw.js precaches ${font}`);

    const files = [
        ...CONTRACT_SCRIPTS.map((name) => `js/${name}.js`),
        'css/rumblejack.css', 'img/cover.webp', 'img/icon-192.png', 'img/icon-512.png', 'manifest.json',
    ];
    for (const file of files) {
        assert.ok(sw.includes(`'${file.split('/').pop().replace(/\.js$/, '')}'`) || sw.includes(file), `sw.js lists ${file}`);
        assert.ok(fs.existsSync(path.join(GAME, file)), `${file} exists`);
    }
    for (const font of fonts) assert.ok(fs.existsSync(path.join(ROOT, font)), `${font} exists`);
});

// Every file the shell asks for (page links, stylesheet images and fonts, and
// the title art game.js loads) must be in the offline copy, or the game looks
// broken on a trip.
test('the offline copy holds every file the page, stylesheet and title screen request', () => {
    const index = fs.readFileSync(path.join(GAME, 'index.php'), 'utf8');
    const css = fs.readFileSync(path.join(GAME, 'css', 'rumblejack.css'), 'utf8');
    const game = fs.readFileSync(path.join(GAME, 'js', 'game.js'), 'utf8');
    const sw = fs.readFileSync(path.join(GAME, 'sw.js'), 'utf8');
    const wanted = new Set();
    for (const [, url] of index.matchAll(/(?:href|src)="([^"]+)"/g)) {
        const resolved = url.replace('<?= $game ?>', '/games/rumblejack/');
        // Versioned files are checked above; the home links are pages, not files.
        if (resolved.includes('<?=') || /\?v=/.test(resolved) || !/\.[a-z0-9]+$/.test(resolved)) continue;
        wanted.add(resolved);
    }
    for (const [, url] of css.matchAll(/url\('(\/[^']+)'\)/g)) wanted.add(url);
    for (const [, url] of game.matchAll(/'(\/games\/rumblejack\/img\/[^']+)'/g)) wanted.add(url);
    assert.ok(wanted.has('/games/rumblejack/img/cover.webp'), 'the title art is requested');
    assert.ok(wanted.has('/favicon.png'));
    for (const url of wanted) {
        const listed = url.startsWith('/games/rumblejack/')
            ? sw.includes(`GAME + '${url.slice('/games/rumblejack/'.length)}'`)
            : sw.includes(`'${url}'`);
        assert.ok(listed, `sw.js precaches ${url}`);
        assert.ok(fs.existsSync(path.join(ROOT, url)), `${url} exists`);
    }
});

test('the shell markup carries one stage canvas, the HUD, the screens and the touch root', () => {
    const index = fs.readFileSync(path.join(GAME, 'index.php'), 'utf8');
    assert.equal((index.match(/<canvas id="stage"/g) ?? []).length, 1);
    for (const id of ['hud', 'touch-root', 'screen-title', 'screen-difficulty', 'screen-map', 'screen-intro',
        'screen-pause', 'screen-results', 'screen-settings', 'screen-howto', 'wipe', 'result-announce', 'node-template']) {
        assert.match(index, new RegExp(`id="${id}"`), `index.php has #${id}`);
    }
    // The status lines the offline work relies on keep their ids.
    for (const id of ['player-line', 'player-name', 'offline-chip', 'pending-line', 'result-sync', 'play-button']) {
        assert.match(index, new RegExp(`id="${id}"`), `index.php keeps #${id}`);
    }
    // Every overlay is a labelled modal dialog inside the turned app, not a
    // <dialog> in the top layer (which would not turn with the game).
    assert.doesNotMatch(index, /<dialog/);
    for (const id of ['screen-pause', 'screen-results', 'screen-settings', 'screen-howto']) {
        const tag = index.match(new RegExp(`<section id="${id}"[^>]*>`))?.[0] ?? '';
        assert.match(tag, /role="dialog"/, `${id} is a dialog`);
        assert.match(tag, /aria-modal="true"/, `${id} is modal`);
        assert.match(tag, /aria-labelledby="[^"]+"/, `${id} is labelled`);
    }
});

test('the manifest and page markup follow the contract', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(GAME, 'manifest.json'), 'utf8'));
    assert.equal(manifest.name, 'Rumblejack');
    assert.equal(manifest.id, '/games/rumblejack/');
    assert.equal(manifest.start_url, '/games/rumblejack/');
    assert.equal(manifest.scope, '/games/rumblejack/');
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.orientation, 'landscape');
    for (const icon of manifest.icons) {
        const file = path.join(GAME, icon.src);
        assert.ok(fs.existsSync(file), `${icon.src} exists`);
        const png = fs.readFileSync(file);
        const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
        assert.equal(`${width}x${height}`, icon.sizes, `${icon.src} is ${icon.sizes}`);
    }

    const index = fs.readFileSync(path.join(GAME, 'index.php'), 'utf8');
    assert.match(index, /<meta name="rumblejack-token" content="/);
    const body = index.match(/^<body .*$/m)?.[0] ?? '';
    for (const attribute of ['data-account', 'data-player-name', 'data-offline', 'data-version']) {
        assert.ok(body.includes(` ${attribute}="`), `body carries ${attribute}`);
    }
    assert.match(index, /\$user\['name'\]/);
    assert.match(index, /\$user\['csrf_token'\]/);
});

// The page-wide button reset must lose to every component rule, including
// the zero-specificity :where() rules js/input.js uses for the touch controls
// (a plain `button {}` reset once painted pressed arrows cream on cream).
test('the base button reset has zero specificity', () => {
    const css = fs.readFileSync(path.join(GAME, 'css', 'rumblejack.css'), 'utf8');
    // Bare button rules may only set things no component styles (tap highlight).
    const plain = [...css.matchAll(/^button[^{]*\{([^}]*)\}/gm)].filter((match) => /(?:^|[;\s])(?:font|color|background)\s*:/.test(match[1]));
    assert.deepEqual(plain.map((match) => match[0]), [], 'no bare button rule sets font, colour or background');
    assert.match(css, /:where\(button\)\s*\{[^}]*font:\s*inherit/);
    // The game styles the touch buttons itself, keeping their glyph and label colours.
    assert.match(css, /\.rj-touch-button\[data-pressed='true'\]\s*\{[^}]*color:/);
});

// Menus never promise moves or modes the engine does not have: game.js hides
// [data-needs] parts unless the engine reports the feature.
test('menu parts that depend on engine features are marked', () => {
    const index = fs.readFileSync(path.join(GAME, 'index.php'), 'utf8');
    const game = fs.readFileSync(path.join(GAME, 'js', 'game.js'), 'utf8');
    assert.match(index, /<div class="setting-row" data-needs="modes">/, 'the difficulty row needs engine modes');
    assert.match(index, /<tr data-needs="rev">/, 'the Rev-Whirl controls row needs rev');
    assert.match(index, /class="howto-card"[^>]*data-needs="rev"/);
    assert.match(index, /class="howto-card"[^>]*data-needs="loops"/);
    assert.match(game, /querySelectorAll\('\[data-needs\]'\)/);
    assert.match(game, /hasModes:/);
});

// Arrow keys and d-pads never land on the corner link that leaves the game,
// and the framed overlays keep their actions outside the scrolling body.
test('the shell keeps exits off directional navigation and actions in view', () => {
    const index = fs.readFileSync(path.join(GAME, 'index.php'), 'utf8');
    assert.match(index, /<a class="corner-button home-link" href="<\?= \$homeLink \?>" data-nav-skip>/);
    for (const id of ['screen-settings', 'screen-howto']) {
        // Up to the next top-level screen comment (sections nest, so not </section>).
        const start = index.indexOf(`<section id="${id}"`);
        const section = index.slice(start, index.indexOf('\n        <', index.indexOf('\n        </section>', start) + 1));
        assert.match(section, /class="panel panel-framed/, `${id} uses a framed panel`);
        const body = section.indexOf('class="panel-body');
        const foot = section.indexOf('class="panel-foot');
        assert.ok(body > 0 && foot > body, `${id} has a scrolling body followed by a footer`);
        assert.match(section.slice(foot), /data-action="back"/, `${id} keeps its close action in the footer`);
    }
    assert.match(index.slice(index.indexOf('<section id="screen-settings"')), /class="panel-foot">\s*<a class="btn[^"]*home-button"/, 'Back to Home sits in the settings footer');
});
