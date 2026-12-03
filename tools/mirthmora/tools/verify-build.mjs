import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { isOnDemandAsset, output, scanOfflineAssets, serviceWorkerName } from './offline-assets.mjs'

const { resources, version } = await scanOfflineAssets()
const worker = await readFile(join(output, serviceWorkerName))
if (!worker.includes(`+ "${version}"`)) throw new Error('Offline worker does not match the current build')

const budget = 8 * 1024 * 1024
const core = resources.filter((asset) => !isOnDemandAsset(asset.name))
const total = core.reduce((bytes, asset) => bytes + asset.compressed, gzipSync(worker, { level: 9 }).length)
const mib = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MiB`
console.log(`Launch offline payload: ${mib(total)} / ${mib(budget)} (${core.length} cached resources)`)

if (total > budget) {
  console.error('Largest compressed resources:')
  core.sort((a, b) => b.compressed - a.compressed).slice(0, 10)
    .forEach((resource) => console.error(`${mib(resource.compressed)}  ${resource.name}`))
  process.exitCode = 1
}
