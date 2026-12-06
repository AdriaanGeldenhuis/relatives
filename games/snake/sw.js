const GAME = '/games/snake/';
const VERSION = '5.0';
const CACHE = 'snake-arcade-' + VERSION;
const OFFLINE_SHELL = GAME + '?offline=1';
const ASSETS = [
    'assets/css/snake.css?v=' + VERSION,
    'assets/js/storage.js?v=' + VERSION,
    'assets/js/api.js?v=' + VERSION,
    'assets/js/audio.js?v=' + VERSION,
    'assets/js/progress.js?v=' + VERSION,
    'assets/js/engine.js?v=' + VERSION,
    'assets/js/renderer.js?v=' + VERSION,
    'assets/js/snake.js?v=' + VERSION,
    'assets/fonts/barlow-condensed-900-italic.woff2',
    'assets/fonts/space-grotesk.woff2',
    'assets/img/snake-cabinet-v1.webp',
    'assets/img/snake-192.png',
    'assets/img/snake-512.png',
    'manifest.json?v=' + VERSION
].map(path => GAME + path);

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        const requests = [...ASSETS, OFFLINE_SHELL].map(path => new Request(path, {
            cache: 'reload',
            credentials: 'same-origin',
            redirect: 'error'
        }));
        await cache.addAll(requests);
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        for (const name of await caches.keys()) {
            if (name.startsWith('snake-') && name !== CACHE) await caches.delete(name);
        }
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', event => {
    const request = event.request;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin) return;

    if (request.mode === 'navigate' && [GAME, GAME + 'index.php'].includes(url.pathname)) {
        event.respondWith(fetch(request).catch(async () => {
            const cache = await caches.open(CACHE);
            return (await cache.match(OFFLINE_SHELL)) || Response.error();
        }));
        return;
    }

    if (ASSETS.includes(url.pathname + url.search)) {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE);
            return (await cache.match(request)) || fetch(request);
        })());
    }
});
