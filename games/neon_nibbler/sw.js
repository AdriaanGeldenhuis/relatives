const GAME = '/games/neon_nibbler/';
const VERSION = '2.1';
const CACHE = 'neon-nibbler-cabinet-' + VERSION;
const OFFLINE_SHELL = GAME + '?offline=1';
const SCRIPTS = ['levels', 'particles', 'audio', 'input', 'storage', 'api', 'ui', 'renderer', 'engine', 'game'];
const ASSETS = new Set([
    GAME + 'assets/css/game.css?v=' + VERSION,
    ...SCRIPTS.map(name => GAME + 'assets/js/' + name + '.js?v=' + VERSION),
    GAME + 'assets/img/maze-cover.webp',
    GAME + 'assets/img/nibbler-192.png',
    GAME + 'assets/img/nibbler-512.png',
    GAME + 'manifest.json?v=' + VERSION,
    '/games/snake/assets/fonts/barlow-condensed-900-italic.woff2',
    '/games/snake/assets/fonts/space-grotesk.woff2'
]);

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        const requests = [...ASSETS, OFFLINE_SHELL].map(url => new Request(url, {
            cache: 'reload', credentials: 'same-origin', redirect: 'error'
        }));
        await cache.addAll(requests);
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        for (const key of await caches.keys()) {
            if (key.startsWith('neon-nibbler-') && key !== CACHE) await caches.delete(key);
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
    if (ASSETS.has(url.pathname + url.search)) {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE);
            return (await cache.match(request)) || fetch(request);
        })());
    }
});
