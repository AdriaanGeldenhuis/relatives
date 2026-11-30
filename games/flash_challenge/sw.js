const GAME = '/games/flash_challenge/';
const VERSION = '2.0.0';
const CACHE = 'flash-challenge-' + VERSION;
const OFFLINE = GAME + '?offline=1';
const ASSETS = new Set([
    ...['css/flash.css', 'js/model.js', 'js/practice.js', 'js/voice.js', 'js/share.js', 'js/flash.js']
        .map(file => GAME + 'assets/' + file + '?v=' + VERSION),
    GAME + 'manifest.json?v=' + VERSION,
    GAME + 'assets/img/flash-192.png',
    GAME + 'assets/img/flash-512.png',
    '/games/assets/flash-stage.webp',
    '/games/snake/assets/fonts/barlow-condensed-900-italic.woff2',
    '/games/snake/assets/fonts/space-grotesk.woff2'
]);

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        await cache.addAll([...ASSETS, OFFLINE].map(path => new Request(path, {
            cache: 'reload', credentials: 'same-origin', redirect: 'error'
        })));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(keys.filter(key => key.startsWith('flash-') && key !== CACHE).map(key => caches.delete(key)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', event => {
    const { request } = event;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin) return;
    if (request.mode === 'navigate' && (url.pathname === GAME || url.pathname === GAME + 'index.php')) {
        event.respondWith(fetch(request).catch(async () => (await (await caches.open(CACHE)).match(OFFLINE)) || Response.error()));
    } else if (ASSETS.has(url.pathname + url.search)) {
        event.respondWith((async () => (await (await caches.open(CACHE)).match(request)) || fetch(request))());
    }
});
