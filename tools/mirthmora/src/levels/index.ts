import type { LevelDefinition } from '../core/types'
import campaignPack from './campaign.json'
import frozenPack from './frozen.json'
import oceanPack from './ocean.json'
import replayPack from './replay.json'
import stormPack from './stormspire.json'
import worldPack from './world.json'
import { parseLevel, validateLevel } from './validation'

export { parseLevel, validateLevel }

export interface MasteryDefinition {
  kind: 'moves' | 'score' | 'shift' | 'combo'
  target: number
  text: string
}

export interface CampaignLevel extends LevelDefinition {
  worldId: WorldId
  number: number
  chapter: number
  gold: number
  mastery: MasteryDefinition
}

export interface DailyChallenge {
  id: string
  date: string
  name: string
  level: LevelDefinition
  reward: number
}

export interface ExpeditionRoute {
  id: string
  name: string
  tier: 'I' | 'II' | 'III'
  description: string
  levels: LevelDefinition[]
}

export interface LandmarkDefinition {
  id: string
  worldId: WorldId
  name: string
  description: string
  restoredDescription: string
  level: number
  cost: number
}

export type WorldId = 'enchanted-forest' | 'frozen-kingdom' | 'ocean-of-secrets' | 'stormspire-heights'

export interface ChapterDefinition {
  number: number
  name: string
  focus: string
  firstLevel: number
  lastLevel: number
}

export interface WorldDefinition {
  id: WorldId
  name: string
  version: number
  firstLevel: number
  lastLevel: number
  chapters: readonly ChapterDefinition[]
}

interface VariantDefinition {
  templateId: string
  seed: number
}

const dayLength = 86_400_000

export const contentVersion = 2
export const world = readWorld(worldPack, 'enchanted-forest')
export const FOREST_FINALE = world.lastLevel

const campaignPacks = [
  { world, landmarks: worldPack.landmarks, levels: campaignPack.levels },
  { world: readWorld(frozenPack, 'frozen-kingdom'), landmarks: frozenPack.landmarks, levels: frozenPack.levels },
  { world: readWorld(oceanPack, 'ocean-of-secrets'), landmarks: oceanPack.landmarks, levels: oceanPack.levels },
  { world: readWorld(stormPack, 'stormspire-heights'), landmarks: stormPack.landmarks, levels: stormPack.levels },
]

function readWorld(pack: Omit<WorldDefinition, 'id'> & { id: string }, id: WorldId): WorldDefinition {
  if (pack.id !== id) throw new Error(`Expected world ${id}, found ${pack.id}.`)
  const { name, version, firstLevel, lastLevel, chapters } = pack
  return { id, name, version, firstLevel, lastLevel, chapters }
}

export const worlds: readonly WorldDefinition[] = campaignPacks.map(pack => pack.world)

export function getWorld(id: string): WorldDefinition | undefined {
  return worlds.find(candidate => candidate.id === id)
}

export function getLevelContentVersion(level: Pick<LevelDefinition, 'worldId'>): number {
  return getWorld(level.worldId)?.version ?? contentVersion
}

export const landmarks: readonly LandmarkDefinition[] = campaignPacks.flatMap(({ world, landmarks }) => (
  landmarks.map(landmark => ({ ...landmark, worldId: world.id }))
))

export const campaignLevels: readonly CampaignLevel[] = campaignPacks.flatMap(({ world, levels }) => levels.map(level => {
  parseLevel(level)
  if (level.worldId !== world.id) throw new Error(`${level.id} belongs to ${world.id}.`)
  return level as CampaignLevel
}))

export function getCampaignLevel(number: number): CampaignLevel | undefined {
  return campaignLevels.find(level => level.number === number)
}

const templates = new Map(replayPack.templates.map(level => {
  const parsed = parseLevel(level)
  return [parsed.id, parsed]
}))

function variantLevel(variant: VariantDefinition, id: string): LevelDefinition {
  const template = templates.get(variant.templateId)
  if (!template) throw new Error(`Unknown level template ${variant.templateId}`)
  return { ...template, id, seed: variant.seed }
}

export function utcDateString(date = new Date()): string {
  return date.toISOString().slice(0, 10)
}

function dayIndex(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Use a UTC date in YYYY-MM-DD format.')
  const utc = new Date(`${date}T00:00:00.000Z`)
  if (!Number.isFinite(utc.getTime()) || utcDateString(utc) !== date) throw new Error('Choose a valid UTC date.')
  return utc.getTime() / dayLength
}

function wrap(index: number, length: number): number {
  return ((index % length) + length) % length
}

// Append a cycle with a new start date when publishing a fresh pool. Prior dates retain their seed.
const dailyCycles = replayPack.dailyCycles.map((cycle, index) => {
  if (!cycle.boards.length || !Number.isSafeInteger(cycle.version) || cycle.version < 1) {
    throw new Error(`Invalid daily cycle at index ${index}.`)
  }
  const starts = dayIndex(cycle.startsOn)
  const previous = replayPack.dailyCycles[index - 1]
  if (previous && (dayIndex(previous.startsOn) >= starts || previous.version >= cycle.version)) {
    throw new Error('Daily cycles must have strictly increasing versions and UTC start dates.')
  }
  return {
    version: cycle.version,
    starts,
    variants: cycle.boards.map(
      (variant, index) => variantLevel(variant, `garden-daily-v${cycle.version}-${index + 1}`),
    ),
  }
})
const firstCycle = dailyCycles[0]
if (firstCycle === undefined) throw new Error('Publish at least one daily cycle.')
const epoch = firstCycle.starts
const newestCycles = dailyCycles.slice().reverse()

export const dailyVariants: readonly LevelDefinition[] = dailyCycles.flatMap(cycle => cycle.variants)

export function dailyForDate(value: string | Date = new Date()): DailyChallenge {
  const date = typeof value === 'string' ? value : utcDateString(value)
  const day = dayIndex(date)
  const cycle = newestCycles.find(candidate => candidate.starts <= day) ?? firstCycle
  const index = wrap(day - cycle.starts, cycle.variants.length)
  const variant = cycle.variants[index]!
  return {
    id: date,
    date,
    name: variant.name,
    level: { ...variant, id: `daily-v${cycle.version}-${date}` },
    reward: 60,
  }
}

function parseTier(value: string): ExpeditionRoute['tier'] {
  if (value === 'I' || value === 'II' || value === 'III') return value
  throw new Error(`Unknown expedition tier ${value}`)
}

export const expeditions: readonly ExpeditionRoute[] = replayPack.expeditions.map(route => ({
  id: route.id,
  name: route.name,
  tier: parseTier(route.tier),
  description: route.description,
  levels: route.boards.map((variant, index) => variantLevel(variant, `${route.id}-${index + 1}`)),
}))

export function featuredExpedition(value: string | Date = new Date()): ExpeditionRoute {
  const date = typeof value === 'string' ? value : utcDateString(value)
  const week = Math.floor((dayIndex(date) - epoch) / 7)
  return expeditions[wrap(week, expeditions.length)]!
}

export const replayTemplateCount = templates.size
