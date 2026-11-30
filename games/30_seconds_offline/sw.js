const GAME = '/games/30_seconds_offline/';
const VERSION = '2.0.0';
const PREFIX = 'thirty-seconds-offline-';
const CACHE = PREFIX + VERSION;
const OFFLINE = GAME + '?offline=1';
const VIEW = GAME + 'view.php';
const NAVIGATIONS = new Set(['', 'index.php', 'lobby.php', 'turn.php', 'scoreboard.php', 'results.php'].map(route => GAME + route));
const ASSETS = new Set([
    ...['css/offline.css', 'js/state.js', 'js/audio.js', 'js/speech.js', 'js/sharecard.js', 'js/app.js', 'vendor/qrcode.js']
        .map(file => GAME + 'assets/' + file + '?v=' + VERSION),
    GAME + 'assets/img/buzzer-party.webp',
    GAME + 'assets/img/party-192.png',
    GAME + 'assets/img/party-512.png',
    GAME + 'prompts/prompts.json?v=' + VERSION,
    GAME + 'manifest.json?v=' + VERSION,
    '/games/snake/assets/fonts/barlow-condensed-900-italic.woff2',
    '/games/snake/assets/fonts/space-grotesk.woff2'
]);

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        // The party shell has no signed-in identity or saved scores in its HTML.
        await cache.addAll([...ASSETS, OFFLINE, VIEW].map(path => new Request(path, {
            cache: 'reload', credentials: 'same-origin', redirect: 'error'
        })));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', event => {
    const { request } = event;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin) return;
    if (request.mode === 'navigate' && (NAVIGATIONS.has(url.pathname) || url.pathname === VIEW)) {
        const fallback = url.pathname === VIEW ? VIEW : OFFLINE;
        event.respondWith(fetch(request).catch(async () => (await (await caches.open(CACHE)).match(fallback)) || Response.error()));
    } else if (ASSETS.has(url.pathname + url.search)) {
        event.respondWith((async () => (await (await caches.open(CACHE)).match(request)) || fetch(request))());
    }
});
