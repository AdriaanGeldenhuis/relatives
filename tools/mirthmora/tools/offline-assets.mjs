import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

export const output = fileURLToPath(new URL('../dist/', import.meta.url))
export const serviceWorkerName = 'service-worker.js'
export const isOnDemandAsset = (name) => /^assets\/biomes-[\w-]+\.js$/.test(name)

async function walk(directory, prefix = '') {
  const results = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const name = `${prefix}${entry.name}`
    if (entry.isDirectory()) results.push(...await walk(join(directory, entry.name), `${name}/`))
    if (entry.isFile() && name !== serviceWorkerName && !name.endsWith('.map')) results.push(name)
  }
  return results
}

export async function scanOfflineAssets() {
  const names = (await walk(output)).sort()
  for (const required of ['index.html', 'mirthmora.webmanifest', 'icons/app-192.png', 'icons/app-512.png']) {
    if (!names.includes(required)) throw new Error(`Missing offline resource ${required}`)
  }

  const hash = createHash('sha256')
  const resources = []
  for (const name of names) {
    const bytes = await readFile(join(output, name))
    hash.update(name).update('\0').update(createHash('sha256').update(bytes).digest())
    resources.push({
      name,
      raw: bytes.length,
      compressed: Math.min(bytes.length, gzipSync(bytes, { level: 9 }).length),
    })
  }
  return { resources, version: hash.digest('hex').slice(0, 16) }
}
