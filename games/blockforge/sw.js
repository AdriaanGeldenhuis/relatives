const GAME = '/games/blockforge/';
const VERSION = '2.0';
const CACHE = 'blockforge-foundry-' + VERSION;
const OFFLINE = GAME + '?offline=1';
const SCRIPTS = ['pieces', 'storage', 'audio', 'particles', 'engine', 'renderer', 'input', 'api', 'ui', 'sharecard', 'game'];
const ASSETS = new Set([
    GAME + 'assets/css/game.css?v=' + VERSION,
    ...SCRIPTS.map(name => GAME + 'assets/js/' + name + '.js?v=' + VERSION),
    GAME + 'assets/img/foundry-cover.webp',
    GAME + 'assets/img/forge-192.png',
    GAME + 'assets/img/forge-512.png',
    GAME + 'manifest.json?v=' + VERSION,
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
        await Promise.all(keys.filter(key => key.startsWith('blockforge-') && key !== CACHE).map(key => caches.delete(key)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', event => {
    const request = event.request;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin) return;
    if (request.mode === 'navigate' && [GAME, GAME + 'index.php'].includes(url.pathname)) {
        event.respondWith(fetch(request).catch(async () => (await (await caches.open(CACHE)).match(OFFLINE)) || Response.error()));
    } else if (ASSETS.has(url.pathname + url.search)) {
        event.respondWith((async () => (await (await caches.open(CACHE)).match(request)) || fetch(request))());
    }
});
