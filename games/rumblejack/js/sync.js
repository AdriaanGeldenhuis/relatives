'use strict';

// Rumblejack score upload: sends the device's queued runs to the family server
// whenever the page can reach it, and keeps them queued whenever it cannot.
//
// A pass reads the queue fresh (inside the 'rumblejack-scores' Web Lock when
// the browser has one, so two tabs never send the same runs at once), sends
// only runs recorded for the signed-in account, in batches of up to 20, and
// removes runs the server accepted or rejected. Everything else stays queued:
// 401/403 get one fresh token and one retry, 409, 429 (with Retry-After), 5xx
// and network failures leave the queue untouched. Nothing here ever throws to
// the caller; flush() always resolves with a status report.
(() => {
    const Rumblejack = (globalThis.Rumblejack ??= {});
    const API = '/games/rumblejack/api/';
    const SESSION_URL = `${API}session.php`;
    const SUBMIT_URL = `${API}submit_score.php`;
    const BATCH_SIZE = 20;
    const TIMEOUT_MS = 8000;
    const LOCK_NAME = 'rumblejack-scores';
    const DEFAULT_RETRY_MS = 60_000;
    const MAX_RETRY_MS = 3_600_000;
    const FIELDS = ['run_uuid', 'expected_user_id', 'stage_id', 'seeds', 'gems', 'time_ms', 'played_at', 'mode'];

    let session = null;
    let trustPage = true;
    let running = null;
    let again = false;
    let retryAt = 0;
    let retryTimer = 0;
    let started = false;
    let listener = null;
    let last = { status: 'idle', pending: 0, accepted: [], rejected: [], total: null };

    function storage() {
        return Rumblejack.storage;
    }

    function pendingCount() {
        try { return storage()?.pendingCount?.() ?? 0; } catch { return 0; }
    }

    function report(status, extra = {}) {
        last = { status, pending: pendingCount(), accepted: [], rejected: [], total: null, ...extra };
        try { listener?.(last); } catch { /* A broken listener must not stop uploads. */ }
        return last;
    }

    // The signed-in page carries its CSRF token and account id in the markup.
    function pageSession() {
        const doc = globalThis.document;
        const token = doc?.querySelector?.('meta[name="rumblejack-token"]')?.getAttribute?.('content') ?? '';
        const userId = Number(doc?.body?.dataset?.account || NaN);
        return token && Number.isSafeInteger(userId) && userId > 0 ? { userId, csrf: token } : null;
    }

    function deadline() {
        if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
            return { signal: AbortSignal.timeout(TIMEOUT_MS), done() {} };
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
        return { signal: controller.signal, done: () => clearTimeout(timer) };
    }

    async function request(url, init) {
        const timeout = deadline();
        try {
            return await fetch(url, { ...init, credentials: 'same-origin', cache: 'no-store', signal: timeout.signal });
        } finally {
            timeout.done();
        }
    }

    async function readJson(response) {
        try { return await response.json(); } catch { return null; }
    }

    // Resolves to { userId, csrf }, 'signed_out' (401) or null when unreachable.
    async function fetchSession() {
        let response;
        try {
            response = await request(SESSION_URL, { method: 'GET', headers: { Accept: 'application/json' } });
        } catch {
            return null;
        }
        if (response.status === 401) return 'signed_out';
        if (!response.ok) return null;
        const body = await readJson(response);
        const userId = Number(body?.user_id);
        if (body?.ok !== true || !Number.isSafeInteger(userId) || userId <= 0 || typeof body.csrf !== 'string' || !body.csrf) return null;
        return { userId, csrf: body.csrf };
    }

    function retryDelay(response) {
        const value = response.headers?.get?.('Retry-After')?.trim() ?? '';
        let delay = DEFAULT_RETRY_MS;
        if (/^\d+$/.test(value)) delay = Number(value) * 1000;
        else if (value && Number.isFinite(Date.parse(value))) delay = Date.parse(value) - Date.now();
        return Math.min(MAX_RETRY_MS, Math.max(1000, delay));
    }

    function waitForRetry(delay) {
        retryAt = Date.now() + delay;
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
            retryTimer = 0;
            void flush();
        }, delay);
        retryTimer?.unref?.();
    }

    function payload(run) {
        const out = {};
        for (const field of FIELDS) out[field] = run[field];
        return out;
    }

    function ids(list, allowed) {
        return Array.isArray(list) ? list.filter((id) => typeof id === 'string' && allowed.has(id)) : [];
    }

    function forgetSession() {
        session = null;
        trustPage = false;
    }

    async function pass() {
        const store = storage();
        if (!store?.player?.()) return report('idle');
        if (!store.queuedRuns().length) return report('idle');
        if (globalThis.navigator?.onLine === false) return report('offline');
        if (Date.now() < retryAt) return report('rate_limited');

        let refreshed = false;
        if (!session && trustPage) session = pageSession();
        if (!session) {
            const fresh = await fetchSession();
            if (fresh === 'signed_out') return report('signed_out');
            if (!fresh) return report('offline');
            session = fresh;
            refreshed = true;
        }

        const accepted = [];
        const rejected = [];
        let total = null;
        const done = (status) => report(status, { accepted, rejected, total });

        // Read the queue again: another tab may have sent some runs meanwhile.
        let waiting = store.queuedRuns().filter((run) => run.expected_user_id === session.userId);
        if (!waiting.length) return done(store.queuedRuns().length ? 'other_player' : 'idle');

        while (waiting.length) {
            const batch = waiting.slice(0, BATCH_SIZE);
            let response;
            try {
                response = await request(SUBMIT_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRF-Token': session.csrf },
                    body: JSON.stringify({ runs: batch.map(payload) }),
                });
            } catch {
                return done('offline');
            }

            if (response.status >= 200 && response.status < 300) {
                const body = await readJson(response);
                if (body?.ok !== true) return done('unavailable');
                const sent = new Set(batch.map((run) => run.run_uuid));
                const took = ids(body.accepted, sent);
                const refused = ids(body.rejected, sent);
                store.removeRuns([...took, ...refused]);
                accepted.push(...took);
                rejected.push(...refused);
                if (Number.isSafeInteger(body.total)) total = body.total;
                waiting = waiting.slice(batch.length);
                continue;
            }

            if (response.status === 401 || response.status === 403) {
                if (refreshed) {
                    forgetSession();
                    return done(response.status === 401 ? 'signed_out' : 'forbidden');
                }
                refreshed = true;
                const previous = session.userId;
                forgetSession();
                const fresh = await fetchSession();
                if (fresh === 'signed_out') return done('signed_out');
                if (!fresh) return done('offline');
                session = fresh;
                if (fresh.userId !== previous) return done('account_changed');
                continue;
            }

            if (response.status === 409) {
                forgetSession();
                return done('account_changed');
            }
            if (response.status === 429) {
                waitForRetry(retryDelay(response));
                return done('rate_limited');
            }
            return done('unavailable');
        }
        return done('synced');
    }

    function locked(task) {
        const locks = globalThis.navigator?.locks;
        if (typeof locks?.request === 'function') return locks.request(LOCK_NAME, task);
        return task();
    }

    // Runs one upload pass, or joins the pass in flight and runs one more after
    // it, so a run queued mid-pass is never left behind.
    function flush() {
        if (running) {
            again = true;
            return running;
        }
        running = (async () => {
            let state;
            const accepted = [];
            const rejected = [];
            let total = null;
            do {
                again = false;
                try {
                    state = await locked(pass);
                } catch {
                    state = report('unavailable');
                }
                accepted.push(...state.accepted);
                rejected.push(...state.rejected);
                total = state.total ?? total;
            } while (again);
            running = null;
            return { ...state, accepted, rejected, total };
        })();
        return running;
    }

    function start({ onChange } = {}) {
        if (typeof onChange === 'function') listener = onChange;
        if (!started) {
            started = true;
            const flushSoon = () => void flush();
            globalThis.addEventListener?.('online', flushSoon);
            globalThis.addEventListener?.('pageshow', flushSoon);
            globalThis.document?.addEventListener?.('visibilitychange', () => {
                if (globalThis.document.visibilityState === 'visible') flushSoon();
            });
        }
        return flush();
    }

    // Test hook: forget the session, listener and back-off between scenarios.
    function reset() {
        clearTimeout(retryTimer);
        session = null;
        trustPage = true;
        running = null;
        again = false;
        retryAt = 0;
        retryTimer = 0;
        listener = null;
        last = { status: 'idle', pending: 0, accepted: [], rejected: [], total: null };
    }

    const sync = { start, flush, state: () => ({ ...last }), reset, BATCH_SIZE };
    Rumblejack.sync = sync;
    if (typeof module !== 'undefined' && module.exports) module.exports = sync;
})();
