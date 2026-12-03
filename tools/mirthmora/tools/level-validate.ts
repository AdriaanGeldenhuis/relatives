import { BoardEngine } from '../src/core/BoardEngine'
import { detectMatches } from '../src/core/MatchDetector'
import { samePosition } from '../src/core/rules'
import {
  campaignLevels, contentVersion, dailyVariants, expeditions, landmarks, replayTemplateCount,
  validateLevel, world,
} from '../src/levels'

const levels = [...campaignLevels, ...dailyVariants, ...expeditions.flatMap(route => route.levels)]
const errors: string[] = []
const names = new Set<string>()
const levelIds = new Set<string>()
const allVariants = new Set<number>()

for (const level of levels) {
  if (levelIds.has(level.id)) errors.push(`${level.id} is a duplicate board ID.`)
  levelIds.add(level.id)
  if (level.worldId !== world.id) errors.push(`${level.id} has an unknown world.`)
  errors.push(...validateLevel(level).map(error => `${level.id} — ${error}`))
  try {
    const engine = new BoardEngine(level)
    const attempt = engine.getSnapshot()
    if (detectMatches(attempt.board).cells.length) errors.push(`${level.id} has a starting match.`)
    const legal = engine.legalSwaps()
    if (!legal.length) errors.push(`${level.id} has zero opening moves.`)
    const [from, to] = level.tutorial?.highlight ?? []
    if (from && to && !legal.some(swap => (
      samePosition(swap.from, from) && samePosition(swap.to, to)
      || samePosition(swap.from, to) && samePosition(swap.to, from)
    ))) errors.push(`${level.id} has an invalid guided swap.`)
  } catch (error) {
    errors.push(`${level.id} — ${error instanceof Error ? error.message : error}`)
  }
}
for (const [index, level] of campaignLevels.entries()) {
  if (level.number !== index + 1) errors.push(`${level.id} has an invalid campaign position.`)
  if (level.gold < 20 || level.gold > 50 || !Number.isInteger(level.gold)) {
    errors.push(`${level.id} has Gold outside the intended range.`)
  }
  if (names.has(level.name)) errors.push(`${level.id} has a duplicate campaign name.`)
  names.add(level.name)
  if (!level.mastery.text.trim() || !Number.isSafeInteger(level.mastery.target) || level.mastery.target < 1) {
    errors.push(`${level.id} has an invalid mastery goal.`)
  }
}
for (const variant of [...dailyVariants, ...expeditions.flatMap(route => route.levels)]) {
  if (allVariants.has(variant.seed)) errors.push(`${variant.id} reuses a variant seed.`)
  allVariants.add(variant.seed)
}
const routeIds = new Set<string>()
for (const route of expeditions) {
  if (routeIds.has(route.id)) errors.push(`${route.id} is a duplicate route ID.`)
  routeIds.add(route.id)
  if (route.levels.length !== 3) errors.push(`${route.id} must contain three boards.`)
}
let cumulativeStars = 0
for (const landmark of landmarks) {
  cumulativeStars += landmark.cost
  if (cumulativeStars > landmark.level || landmark.level > campaignLevels.length) {
    errors.push(`${landmark.name} is unaffordable at its gate with one star per win.`)
  }
}
if (campaignLevels.length < 30) errors.push('The first world must have at least 30 levels.')
if (dailyVariants.length < 60) errors.push('The replay pool needs at least 60 daily variants.')
if (expeditions.length < 24 || replayTemplateCount < 12) {
  errors.push('Expeditions need at least 24 routes and 12 authored templates.')
}

if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
} else {
  console.log(`Content v${contentVersion} passed — ${campaignLevels.length} campaign levels, ${dailyVariants.length} daily variants, ${expeditions.length} three-board routes, and ${landmarks.length} milestones.`)
}
