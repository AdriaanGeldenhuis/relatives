import type { LevelDefinition } from '../core/types'
import campaignPack from './campaign.json'
import replayPack from './replay.json'
import worldPack from './world.json'
import { parseLevel, validateLevel } from './validation'

export { parseLevel, validateLevel }

export interface MasteryDefinition {
  kind: 'moves' | 'score' | 'shift' | 'combo'
  target: number
  text: string
}

export interface CampaignLevel extends LevelDefinition {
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
  name: string
  description: string
  restoredDescription: string
  level: number
  cost: number
}

interface VariantDefinition {
  templateId: string
  seed: number
}

const dayLength = 86_400_000

export const contentVersion = campaignPack.version
export const world = {
  id: worldPack.id,
  name: worldPack.name,
  version: worldPack.version,
}
export const landmarks: readonly LandmarkDefinition[] = worldPack.landmarks

export const campaignLevels: readonly CampaignLevel[] = campaignPack.levels.map(level => {
  parseLevel(level)
  return level as CampaignLevel
})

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
