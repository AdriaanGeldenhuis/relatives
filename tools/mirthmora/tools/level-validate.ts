import { BoardEngine } from '../src/core/BoardEngine'
import { detectMatches } from '../src/core/MatchDetector'
import { samePosition } from '../src/core/rules'
import {
  campaignLevels, contentVersion, dailyVariants, expeditions, getWorld, landmarks,
  replayTemplateCount, validateLevel, worlds,
} from '../src/levels'
import { trailBoards } from '../src/levels/trail'

const trailLevels = trailBoards.map(board => board.level)
const replayLevels = [...dailyVariants, ...expeditions.flatMap(route => route.levels), ...trailLevels]
const levels = [...campaignLevels, ...replayLevels]
const errors: string[] = []
const names = new Set<string>()
const levelIds = new Set<string>()
const allVariants = new Set<number>()

for (const level of levels) {
  if (levelIds.has(level.id)) errors.push(`${level.id} is a duplicate board ID.`)
  levelIds.add(level.id)
  if (!getWorld(level.worldId)) errors.push(`${level.id} has an unknown world.`)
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
    // The Phase 3 finale must settle on every board, or a win with moves left would silently lose it.
    const goalsMet = { ...attempt, objectives: attempt.objectives.map(goal => ({ ...goal, progress: goal.definition.target })) }
    const won = legal[0] && new BoardEngine(level, goalsMet).dispatch({ type: 'swap', ...legal[0] })
    if (won && (won.snapshot.phase !== 'VICTORY' || level.moves > 1 && !won.events.some(event => event.type === 'finale'))) {
      errors.push(`${level.id} has a finale that does not settle.`)
    }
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
for (const variant of replayLevels) {
  if (allVariants.has(variant.seed)) errors.push(`${variant.id} reuses a variant seed.`)
  allVariants.add(variant.seed)
}
const routeIds = new Set<string>()
for (const route of expeditions) {
  if (routeIds.has(route.id)) errors.push(`${route.id} is a duplicate route ID.`)
  routeIds.add(route.id)
  if (route.levels.length !== 3) errors.push(`${route.id} must contain three boards.`)
}
const worldIds = new Set<string>()
const chapterNames = new Set<string>()
let nextLevel = 1
for (const world of worlds) {
  if (worldIds.has(world.id)) errors.push(`${world.id} is a duplicate world ID.`)
  worldIds.add(world.id)
  if (!world.name.trim() || !Number.isSafeInteger(world.version) || world.version < 1 || world.version > contentVersion) {
    errors.push(`${world.id} has invalid world metadata.`)
  }
  if (world.firstLevel !== nextLevel || world.lastLevel !== world.firstLevel + 29 || world.chapters.length !== 6) {
    errors.push(`${world.name} must contain six consecutive chapters of five levels.`)
  }
  for (const [index, chapter] of world.chapters.entries()) {
    const from = world.firstLevel + index * 5
    if (chapter.number !== index + 1 || chapter.firstLevel !== from || chapter.lastLevel !== from + 4
      || !chapter.name.trim() || !chapter.focus.trim() || chapterNames.has(chapter.name)) {
      errors.push(`${world.name} has invalid or duplicate chapter metadata at position ${index + 1}.`)
    }
    chapterNames.add(chapter.name)
    const boards = campaignLevels.slice(chapter.firstLevel - 1, chapter.lastLevel)
    if (boards.length !== 5 || boards.some(level => level.worldId !== world.id || level.chapter !== chapter.number)) {
      errors.push(`${world.name} is missing campaign boards for chapter ${chapter.number}.`)
    }
  }
  const sites = landmarks.filter(site => site.worldId === world.id)
  const firstGate = world.firstLevel + (world.firstLevel === 1 ? 2 : 4)
  const secondGate = world.firstLevel + (world.firstLevel === 1 ? 9 : 14)
  const gates = [firstGate, secondGate, world.lastLevel]
  const costs = [3, 7, 15]
  if (sites.length !== gates.length || sites.some((site, index) => site.level !== gates[index] || site.cost !== costs[index])) {
    errors.push(`${world.name} must have three restorations at its campaign milestones.`)
  }
  nextLevel = world.lastLevel + 1
}
if (nextLevel !== campaignLevels.length + 1) errors.push('The world catalog does not cover the entire campaign.')

let cumulativeStars = 0
const landmarkIds = new Set<string>()
for (const landmark of landmarks) {
  cumulativeStars += landmark.cost
  if (landmarkIds.has(landmark.id) || ![landmark.id, landmark.name, landmark.description, landmark.restoredDescription].every(value => value.trim())) {
    errors.push(`${landmark.name} has invalid or duplicate restoration metadata.`)
  }
  landmarkIds.add(landmark.id)
  if (cumulativeStars > landmark.level || landmark.level > campaignLevels.length) {
    errors.push(`${landmark.name} is unaffordable at its gate with one star per win.`)
  }
}
if (dailyVariants.length < 60) errors.push('The replay pool needs at least 60 daily variants.')
if (expeditions.length < 24 || replayTemplateCount < 12) {
  errors.push('Expeditions need at least 24 routes and 12 authored templates.')
}
for (const tier of [1, 2, 3]) {
  const boards = trailBoards.filter(board => board.tier === tier)
  const requiredTrials = [0, 2, 4][tier - 1]!
  if (boards.filter(board => !board.trial).length < 12 || boards.filter(board => board.trial).length < requiredTrials) {
    errors.push(`Endless Trail tier ${tier} needs at least twelve boards and ${requiredTrials} trials.`)
  }
}

if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
} else {
  console.log(`Content v${contentVersion} passed — ${campaignLevels.length} campaign levels across ${worlds.length} worlds, ${dailyVariants.length} daily variants, ${expeditions.length} three-board routes, ${trailLevels.length} Trail boards, and ${landmarks.length} milestones.`)
}
