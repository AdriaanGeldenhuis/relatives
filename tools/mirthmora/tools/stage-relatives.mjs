import { copyFile, cp, mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { output } from './offline-assets.mjs'

const target = process.argv[2]
if (!target) throw new Error('Provide the destination for the Relatives game assets.')
const destination = resolve(target)
const index = resolve(output, 'index.html')
const html = await readFile(index, 'utf8')
if (!html.includes('src="/games/mirthmora/assets/')) {
  throw new Error('Build with MIRTHMORA_RELATIVES=1 before staging.')
}

await mkdir(destination, { recursive: true, mode: 0o755 })
await cp(output, destination, { recursive: true, filter: (path) => path !== index })
await copyFile(index, resolve(destination, '.shell.html'))
