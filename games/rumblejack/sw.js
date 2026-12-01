'use strict';

// Rumblejack offline copy. VERSION must match $version in index.php: the
// page asks for exactly these ?v= URLs, and the cache name 'rumblejack-' +
// VERSION is how the page and the Family Arcade tell the game is saved.
const GAME = '/games/rumblejack/';
const VERSION = '2.2.0';
const CACHE = 'rumblejack-' + VERSION;
const OFFLINE_SHELL = GAME + '?offline=1';
const NAVIGATION_TIMEOUT_MS = 3500;
const SCRIPTS = ['levels', 'scoring', 'engine', 'renderer', 'audio', 'storage', 'sync', 'input', 'ui', 'game'];
const ASSETS = new Set([
    GAME + 'css/rumblejack.css?v=' + VERSION,
    ...SCRIPTS.map((name) => GAME + 'js/' + name + '.js?v=' + VERSION),
    GAME + 'img/cover.webp',
    GAME + 'img/icon-192.png',
    GAME + 'img/icon-512.png',
    GAME + 'manifest.json?v=' + VERSION,
    '/games/snake/assets/fonts/barlow-condensed-900-italic.woff2',
    '/games/snake/assets/fonts/space-grotesk.woff2',
    '/favicon.png',
]);

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const existed = await caches.has(CACHE);
        const cache = await caches.open(CACHE);
        const requests = [...ASSETS, OFFLINE_SHELL].map((url) => new Request(url, {
            cache: 'reload', credentials: 'same-origin', redirect: 'error',
        }));
        try {
            await cache.addAll(requests);
        } catch (error) {
            // Leave no half-made cache behind to pass for a saved game.
            if (!existed) await caches.delete(CACHE);
            throw error;
        }
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        for (const key of await caches.keys()) {
            if (key.startsWith('rumblejack-') && key !== CACHE) await caches.delete(key);
        }
        await self.clients.claim();
    })());
});

// The signed-in page whenever the server answers in time, else the saved
// offline shell: no connection, no answer within the timeout, or a server
// error (5xx, such as the 503 core/bootstrap.php sends while the database is
// down). Redirects (to sign in) and other answers pass through unchanged.
async function navigate(request) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), NAVIGATION_TIMEOUT_MS);
    let response = null;
    try {
        response = await fetch(request, { signal: controller.signal });
        if (response.status < 500) return response;
    } catch {
        // Offline or too slow: use the saved copy below.
    } finally {
        clearTimeout(timer);
    }
    const cache = await caches.open(CACHE);
    return (await cache.match(OFFLINE_SHELL)) || response || Response.error();
}

async function fromCache(request) {
    const cache = await caches.open(CACHE);
    return (await cache.match(request)) || fetch(request);
}

self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin) return;
    // Score and session calls always go to the network and are never cached.
    if (url.pathname.startsWith(GAME + 'api/')) return;

    if (request.mode === 'navigate' && (url.pathname === GAME || url.pathname === GAME + 'index.php')) {
        event.respondWith(navigate(request));
    } else if (ASSETS.has(url.pathname + url.search)) {
        event.respondWith(fromCache(request));
    }
});
