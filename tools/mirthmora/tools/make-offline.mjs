import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { isOnDemandAsset, output, scanOfflineAssets, serviceWorkerName } from './offline-assets.mjs'

const relatives = process.env.MIRTHMORA_RELATIVES === '1'
const { resources, version } = await scanOfflineAssets()
const entry = relatives ? './' : 'index.html'
const assetUrl = ({ name }) => name === 'index.html' ? entry : name.split('/').map(encodeURIComponent).join('/')
const urls = resources.filter(({ name }) => !isOnDemandAsset(name)).map(assetUrl)
const onDemand = resources.filter(({ name }) => isOnDemandAsset(name)).map(assetUrl)

const worker = `
const SCOPE = new URL(self.registration.scope)
const CACHE_PREFIX = 'mirthmora-offline:' + SCOPE.pathname + ':'
const CURRENT_CACHE = CACHE_PREFIX + ${JSON.stringify(version)}
const PRECACHE = ${JSON.stringify(urls)}.map((name) => new URL(name, SCOPE).href)
const KNOWN_ASSETS = new Set(PRECACHE)
const ON_DEMAND = new Set(${JSON.stringify(onDemand)}.map((name) => new URL(name, SCOPE).href))
const INDEX = new URL(${JSON.stringify(entry)}, SCOPE).href
const RELATIVES = ${relatives}

self.addEventListener('install', (event) => {
  const install = async () => {
    const hadCache = await caches.has(CURRENT_CACHE)
    const cache = await caches.open(CURRENT_CACHE)
    try {
      await cache.addAll(PRECACHE.map((href) => new Request(href, { cache: 'reload', redirect: 'error' })))
    } catch (error) {
      if (!hadCache) await caches.delete(CURRENT_CACHE)
      throw error
    }
  }
  event.waitUntil(install())
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'MIRTHMORA_ACTIVATE') event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  const activate = async () => {
    const older = (await caches.keys()).filter((key) => key.startsWith(CACHE_PREFIX) && key !== CURRENT_CACHE)
    await Promise.all(older.slice(0, -1).map((key) => caches.delete(key)))
    await self.clients.claim()
  }
  event.waitUntil(activate())
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return

  const isNavigation = request.mode === 'navigate'
  if (RELATIVES && isNavigation && url.pathname !== SCOPE.pathname && url.pathname !== new URL('index.php', SCOPE).pathname) return
  if (!isNavigation && !KNOWN_ASSETS.has(url.href) && !url.pathname.startsWith(new URL('assets/', SCOPE).pathname)) return

  const respond = async () => {
    const cache = await caches.open(CURRENT_CACHE)
    // Honor the Relatives sign-in route online. The offline shell is identical for every account.
    if (isNavigation && RELATIVES) {
      try { return await fetch(request) }
      catch (error) {
        const offline = await cache.match(INDEX, { ignoreVary: true })
        if (offline) return offline
        throw error
      }
    }
    // Hosts may emit Vary: Origin for the same immutable assets.
    if (isNavigation) return await cache.match(INDEX, { ignoreVary: true }) || fetch(request)
    const hit = await cache.match(request, { ignoreVary: true })
    if (hit) return hit
    if (!KNOWN_ASSETS.has(url.href)) {
      const older = (await caches.keys()).filter((key) => key.startsWith(CACHE_PREFIX) && key !== CURRENT_CACHE)
      for (const key of older.reverse()) {
        const archived = await caches.match(request, { cacheName: key, ignoreVary: true })
        if (archived) return archived
      }
    }
    const response = await fetch(request)
    if (response.ok && ON_DEMAND.has(url.href)) {
      try { await cache.put(request, response.clone()) }
      catch (error) { console.warn('The optional scenery could not be cached.', error) }
    }
    return response
  }
  event.respondWith(respond())
})
`

await writeFile(join(output, serviceWorkerName), worker.trimStart())
console.log(`Precached ${urls.length} resources (${version}).`)
