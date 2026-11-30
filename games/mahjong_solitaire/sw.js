const GAME = '/games/mahjong_solitaire/';
const VERSION = '2.0';
const CACHE = 'mahjong-porcelain-' + VERSION;
const OFFLINE = GAME + '?offline=1';
const SCRIPTS = ['layouts', 'engine', 'audio', 'glyphs', 'renderer', 'game'];
const ASSETS = new Set([
    GAME + 'assets/css/game.css?v=' + VERSION,
    ...SCRIPTS.map(name => GAME + 'assets/js/' + name + '.js?v=' + VERSION),
    GAME + 'assets/img/porcelain-cover.webp',
    GAME + 'assets/img/memory-192.png',
    GAME + 'assets/img/memory-512.png',
    GAME + 'manifest.json?v=' + VERSION,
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
        await Promise.all(keys.filter(key => key.startsWith('mahjong-') && key !== CACHE).map(key => caches.delete(key)));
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
            return (await cache.match(OFFLINE)) || Response.error();
        }));
    } else if (ASSETS.has(url.pathname + url.search)) {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE);
            return (await cache.match(request)) || fetch(request);
        })());
    }
});
