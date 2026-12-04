import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { BoardEngine } from '../src/core/BoardEngine'
import { detectMatches } from '../src/core/MatchDetector'
import { positionKey, samePosition } from '../src/core/rules'
import { RULES_VERSION } from '../src/core/types'
import type { BoardSnapshot, Direction, GameAction, LevelDefinition, Position, Swap } from '../src/core/types'
import { campaignLevels, contentVersion, dailyVariants, expeditions } from '../src/levels'
import { trailBoards } from '../src/levels/trail'

type Strategy = 'random' | 'greedy' | 'lookahead'
type SwapAction = Extract<GameAction, { type: 'swap' }>
interface Plan {
  shift: Direction | null
  swap: Swap
}
interface Candidate {
  plan: Plan
  snapshot: BoardSnapshot
  score: number
  longestCascade: number
}
interface Run {
  snapshot: BoardSnapshot
  actions: GameAction[]
  resolutions: number
  longestCascade: number
  durationMs: number
  /** The board before the last move, and that move. */
  last?: { checkpoint: BoardSnapshot; plan: Plan }
}

const strategies: Strategy[] = ['random', 'greedy', 'lookahead']
const acceptedPhases = new Set(['WAITING_FOR_INPUT', 'VICTORY', 'DEFEAT'])
const directionOffsets: Record<Direction, [number, number]> = {
  down: [1, 0], up: [-1, 0], left: [0, -1], right: [0, 1],
}
const exitMaps = new WeakMap<LevelDefinition, Map<string, number>>()

function randomSource(seed: number): () => number {
  let value = seed >>> 0
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0
    return value / 0x1_0000_0000
  }
}

function distanceToExits(level: LevelDefinition): Map<string, number> {
  const existing = exitMaps.get(level)
  if (existing) return existing
  const exits = level.exits ?? []
  const queue = [...exits]
  const distances = new Map(exits.map(at => [positionKey(at), 0]))
  const vectors = [...new Set([level.normalGravity ?? 'down', ...(level.realmShift ?? [])])]
    .map(direction => directionOffsets[direction])
  for (let index = 0; index < queue.length; index++) {
    const at = queue[index]!
    const distance = distances.get(positionKey(at))!
    for (const [dr, dc] of vectors) {
      const before = { row: at.row - dr, col: at.col - dc }
      if (before.row < 0 || before.row >= level.rows || before.col < 0 || before.col >= level.cols) continue
      const key = positionKey(before)
      if (level.mask && !level.mask[before.row]?.[before.col] || distances.has(key)) continue
      distances.set(key, distance + 1)
      queue.push(before)
    }
  }
  exitMaps.set(level, distances)
  return distances
}

function scoreSnapshot(level: LevelDefinition, snapshot: BoardSnapshot): number {
  if (snapshot.phase === 'VICTORY') return 100_000 + snapshot.movesRemaining * 100 + snapshot.score / 50
  let value = (snapshot.phase === 'DEFEAT' ? -100_000 : 0) + snapshot.score * 0.008 + snapshot.energy * 0.15
  const targets = new Set(snapshot.objectives.filter(goal => goal.progress < goal.definition.target).map(goal => goal.definition.kind))
  for (const { definition, progress } of snapshot.objectives) {
    value += Math.min(1, progress / definition.target) * 500
  }
  const obstaclesMatter = targets.has('destroy') || targets.has('rescue')
  if (obstaclesMatter) {
    for (const obstacle of snapshot.obstacles) {
      value -= obstacle.hp * (obstacle.rescueId ? 17 : 9)
    }
  }
  const distance = targets.has('deliver') ? distanceToExits(level) : undefined
  for (const [row, line] of snapshot.board.entries()) {
    for (const [col, tile] of line.entries()) {
      if (tile?.kind === 'object' && distance) value -= (distance.get(positionKey({ row, col })) ?? 35) * 44
      if (tile?.kind === 'gem' && tile.special) value += tile.special === 'rainbow' ? 20 : 7
    }
  }
  return value
}

function shiftChoices(level: LevelDefinition, snapshot: BoardSnapshot, strategy: Strategy): (Direction | null)[] {
  if (snapshot.energy < 100) return [null]
  const deliveries = snapshot.objectives.some(
    goal => goal.definition.kind === 'deliver' && goal.progress < goal.definition.target,
  )
  if (strategy !== 'random' && !deliveries) return [null]
  return [null, ...(level.realmShift ?? []).filter(direction => direction !== (level.normalGravity ?? 'down'))]
}

function tutorialSwap(level: LevelDefinition, snapshot: BoardSnapshot, swaps: Swap[]): Swap | undefined {
  const [from, to] = level.tutorial?.highlight ?? []
  if (snapshot.turn || !from || !to) return undefined
  const legal = swaps.some(swap => sameSwap(swap, { from, to }))
  return legal ? { from, to } : undefined
}

function sameSwap(left: Swap, right: Swap): boolean {
  return samePosition(left.from, right.from) && samePosition(left.to, right.to)
    || samePosition(left.from, right.to) && samePosition(left.to, right.from)
}

function preview(level: LevelDefinition, checkpoint: BoardSnapshot, plan: Plan): Candidate {
  const engine = new BoardEngine(level, checkpoint)
  if (plan.shift !== null) {
    const prepared = engine.dispatch({ type: 'queue-shift', direction: plan.shift })
    if (!prepared.accepted) throw new Error(`Unable to select ${plan.shift} on ${level.id}.`)
  }
  const resolution = engine.dispatch({ type: 'swap', ...plan.swap })
  if (!resolution.accepted) {
    throw new Error(`${level.id} rejected a legal swap at turn ${checkpoint.turn + 1}: ${resolution.reason}.`)
  }
  const lastCascade = resolution.events.reduce((max, event) => (
    event.type === 'clear' ? Math.max(max, event.cascade) : max
  ), 0)
  return {
    plan,
    snapshot: resolution.snapshot,
    score: scoreSnapshot(level, resolution.snapshot),
    longestCascade: lastCascade,
  }
}

function rankMoves(
  level: LevelDefinition,
  checkpoint: BoardSnapshot,
  swaps: Swap[],
  strategy: Strategy,
  rand: () => number,
): Candidate[] {
  const shifts = shiftChoices(level, checkpoint, strategy)
  const guided = tutorialSwap(level, checkpoint, swaps)
  if (strategy === 'random') {
    const swap = guided ?? swaps[Math.floor(rand() * swaps.length)]!
    const shift = shifts[Math.floor(rand() * shifts.length)]!
    return [preview(level, checkpoint, { shift, swap })]
  }
  return (guided ? [guided] : swaps).flatMap(swap => shifts.map(shift => {
    const candidate = preview(level, checkpoint, { swap, shift })
    candidate.score += rand() * 3
    return candidate
  })).sort((a, b) => b.score - a.score)
}

function choose(
  level: LevelDefinition,
  checkpoint: BoardSnapshot,
  swaps: Swap[],
  strategy: Strategy,
  rand: () => number,
): Candidate {
  const ranked = rankMoves(level, checkpoint, swaps, strategy, rand)
  if (strategy !== 'lookahead' || ranked[0]!.snapshot.phase === 'VICTORY') return ranked[0]!
  // A small beam searches beyond a superficially strong move without an unbounded planning cost.
  const beam = ranked.slice(0, 3)
  return beam.map(candidate => {
    if (candidate.snapshot.phase !== 'WAITING_FOR_INPUT') return candidate
    const next = new BoardEngine(level, candidate.snapshot).legalSwaps()
    const sampled = next.filter((_, index) => next.length <= 8 || index % Math.ceil(next.length / 8) === 0)
    const nextRank = rankMoves(level, candidate.snapshot, sampled, 'greedy', rand)[0]
    const value = nextRank ? candidate.score * 0.4 + nextRank.score * 0.6 : candidate.score
    return { ...candidate, score: value }
  }).sort((a, b) => b.score - a.score)[0]!
}

function digest(snapshot: BoardSnapshot): string {
  return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')
}

function assertStable(level: LevelDefinition, snapshot: BoardSnapshot, legal: Swap[]): void {
  if (!acceptedPhases.has(snapshot.phase) || detectMatches(snapshot.board).cells.length) {
    throw new Error(`${level.id} failed to stabilize at turn ${snapshot.turn}.`)
  }
  if (snapshot.phase === 'WAITING_FOR_INPUT' && legal.length === 0) {
    throw new Error(`${level.id} is stuck at turn ${snapshot.turn}.`)
  }
  const ids = snapshot.board.flat().filter(tile => tile !== null).map(tile => tile.id)
  if (new Set(ids).size !== ids.length) throw new Error(`${level.id} contains duplicate tile identifiers.`)
}

function actionList(plan: Plan): GameAction[] {
  const swap: SwapAction = { type: 'swap', ...plan.swap }
  return plan.shift ? [{ type: 'queue-shift', direction: plan.shift }, swap] : [swap]
}

function play(level: LevelDefinition, strategy: Strategy, salt: number, maximumTurns = level.moves): Run {
  const started = performance.now()
  const rand = randomSource(level.seed ^ Math.imul(salt + 1, 0x9e3779b1))
  const actions: GameAction[] = []
  let snapshot = new BoardEngine(level).getSnapshot()
  let longestCascade = 0
  let resolutions = 0
  let last: Run['last']
  while (resolutions < maximumTurns && snapshot.phase === 'WAITING_FOR_INPUT') {
    const legal = new BoardEngine(level, snapshot).legalSwaps()
    assertStable(level, snapshot, legal)
    const candidate = choose(level, snapshot, legal, strategy, rand)
    last = { checkpoint: snapshot, plan: candidate.plan }
    snapshot = candidate.snapshot
    actions.push(...actionList(candidate.plan))
    resolutions++
    longestCascade = Math.max(longestCascade, candidate.longestCascade)
  }
  assertStable(level, snapshot, new BoardEngine(level, snapshot).legalSwaps())
  return { snapshot, actions, resolutions, longestCascade, durationMs: performance.now() - started, last }
}

function assertReplay(level: LevelDefinition, run: Run): string {
  const replay = new BoardEngine(level)
  for (const action of run.actions) {
    if (!replay.dispatch(action).accepted) throw new Error(`Replay rejected an action on ${level.id}.`)
  }
  const hash = digest(run.snapshot)
  if (digest(replay.getSnapshot()) !== hash) throw new Error(`Seed replay hash mismatch on ${level.id}.`)
  return hash
}

function options(args: string[]) {
  const valueAfter = (flag: string): string | undefined => {
    const index = args.indexOf(flag)
    if (index === -1) return undefined
    const value = args[index + 1]
    if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value.`)
    return value
  }
  const rawRuns = valueAfter('--runs')
  const runs = rawRuns === undefined ? 10_000 : Number(rawRuns)
  if (!Number.isSafeInteger(runs) || runs < 1) throw new Error('--runs requires a positive integer.')
  return {
    runs,
    replays: valueAfter('--replays'),
    verifyContent: args.includes('--verify-content'),
    proofOnly: args.includes('--proof-only'),
    levelFilter: valueAfter('--level'),
    catalog: valueAfter('--catalog'),
    finaleReport: valueAfter('--finale-report'),
    salts: Number(valueAfter('--salts') ?? 8),
  }
}

function verifyContent(levels: readonly LevelDefinition[], savePath?: string) {
  const replays: { levelId: string; seed: number; actions: GameAction[]; hash: string; movesLeft: number; score: number }[] = []
  const failures: string[] = []
  const started = performance.now()
  let totalWon = 0
  for (const level of levels) {
    let win: Run | undefined
    let best: Run | undefined
    for (let attempt = 0; attempt < 10 && !win; attempt++) {
      const strategy: Strategy = attempt % 2 ? 'lookahead' : 'greedy'
      const run = play(level, strategy, attempt)
      if (run.snapshot.phase === 'VICTORY') win = run
      if (!best || scoreSnapshot(level, run.snapshot) > scoreSnapshot(level, best.snapshot)) best = run
    }
    if (!win) {
      const progress = best?.snapshot.objectives.map(({ definition, progress }) => (
        `${definition.kind} ${progress}/${definition.target}`
      )).join(', ')
      failures.push(`${level.id} (${level.name}) — ${progress ?? 'no run'}`)
      continue
    }
    totalWon++
    const hash = assertReplay(level, win)
    if (campaignLevels.some(campaign => campaign.id === level.id)) {
      replays.push({ levelId: level.id, seed: level.seed, actions: win.actions, hash,
        movesLeft: win.snapshot.movesRemaining, score: win.snapshot.score })
    }
  }
  console.log(`Booster-free winning replays: ${totalWon}/${levels.length} boards in ${Math.round(performance.now() - started)} ms.`)
  if (failures.length) {
    console.error(failures.join('\n'))
    process.exitCode = 1
  }
  if (savePath && !failures.length) {
    writeFileSync(savePath, JSON.stringify({ contentVersion, rulesVersion: RULES_VERSION, replays }, null, 2) + '\n')
    console.log(`Wrote ${replays.length} campaign replays to ${savePath}.`)
  }
}

const stars = (level: LevelDefinition, score: number) => (
  score >= level.starThresholds[2] ? 3 : score >= level.starThresholds[1] ? 2 : 1
)

function percentile(values: readonly number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? 0
}

/** The winning move again without the finale: the same win, moves left and objectives, and the score before it. */
function withoutFinale(level: LevelDefinition, run: Run): BoardSnapshot {
  const { checkpoint, plan } = run.last!
  const engine = new BoardEngine(level, checkpoint, { finale: false })
  for (const action of actionList(plan)) engine.dispatch(action)
  const plain = engine.getSnapshot()
  const same = (snapshot: BoardSnapshot) => JSON.stringify([snapshot.phase, snapshot.movesRemaining, snapshot.turn, snapshot.objectives])
  if (same(plain) !== same(run.snapshot)) throw new Error(`The finale changed the outcome of ${level.id}.`)
  return plain
}

/**
 * Score the Phase 3 finale adds to winning bot runs: every strategy with salts 0..n-1 on each board. A board's
 * star outcome changes when its median winning score before and after the finale earns different stars under
 * its current starThresholds; `runsWithStarChange` counts single runs. Campaign score-mastery goals are checked too.
 */
function finaleReport(catalog: Record<string, readonly LevelDefinition[]>, salts: number, savePath: string): void {
  const started = performance.now()
  const boards: Record<string, unknown>[] = []
  const summary: Record<string, unknown>[] = []
  for (const [name, levels] of Object.entries(catalog)) {
    const pooled: number[] = []
    const strategyExtras = Object.fromEntries(strategies.map(strategy => [strategy, [] as number[]])) as Record<Strategy, number[]>
    let changedBoards = 0
    let boardsWithChangedRun = 0
    let masteryChanged = 0
    for (const level of levels) {
      const extras: number[] = []
      const before: number[] = []
      const after: number[] = []
      const movesLeft: number[] = []
      const spread = { before: [0, 0, 0], after: [0, 0, 0] }
      let runs = 0
      let runsWithStarChange = 0
      for (const strategy of strategies) {
        for (let salt = 0; salt < salts; salt++) {
          const run = play(level, strategy, salt)
          runs++
          if (run.snapshot.phase !== 'VICTORY') continue
          const plain = withoutFinale(level, run)
          const extra = run.snapshot.score - plain.score
          extras.push(extra)
          strategyExtras[strategy].push(extra)
          before.push(plain.score)
          after.push(run.snapshot.score)
          movesLeft.push(run.snapshot.movesRemaining)
          spread.before[stars(level, plain.score) - 1]!++
          spread.after[stars(level, run.snapshot.score) - 1]!++
          if (stars(level, plain.score) !== stars(level, run.snapshot.score)) runsWithStarChange++
        }
      }
      pooled.push(...extras)
      const medianBefore = percentile(before, 0.5)
      const medianAfter = percentile(after, 0.5)
      const starsBefore = extras.length ? stars(level, medianBefore) : 0
      const starsAfter = extras.length ? stars(level, medianAfter) : 0
      if (starsBefore !== starsAfter) changedBoards++
      if (runsWithStarChange) boardsWithChangedRun++
      const mastery = 'mastery' in level ? level.mastery as { kind: string; target: number } : undefined
      const scoreMastery = mastery?.kind === 'score' ? {
        target: mastery.target,
        winsBefore: before.filter(score => score >= mastery.target).length,
        winsAfter: after.filter(score => score >= mastery.target).length,
      } : undefined
      if (scoreMastery && scoreMastery.winsBefore !== scoreMastery.winsAfter) masteryChanged++
      boards.push({
        catalog: name, levelId: level.id, starThresholds: level.starThresholds, runs, wins: extras.length,
        extra: { median: percentile(extras, 0.5), p90: percentile(extras, 0.9), min: percentile(extras, 0), max: percentile(extras, 1) },
        medianMovesLeft: percentile(movesLeft, 0.5),
        score: { medianBefore, medianAfter, p90Before: percentile(before, 0.9), p90After: percentile(after, 0.9) },
        stars: { atMedianBefore: starsBefore, atMedianAfter: starsAfter, runsWithStarChange, oneTwoThreeBefore: spread.before, oneTwoThreeAfter: spread.after },
        ...scoreMastery ? { scoreMastery } : {},
      })
    }
    const perBoard = boards.filter(board => board.catalog === name) as { extra: { median: number; p90: number } }[]
    summary.push({
      catalog: name, boards: levels.length, winningRuns: pooled.length,
      extraMedian: percentile(pooled, 0.5), extraP90: percentile(pooled, 0.9),
      boardMedianOfMedians: percentile(perBoard.map(board => board.extra.median), 0.5),
      boardMedianOfP90: percentile(perBoard.map(board => board.extra.p90), 0.5),
      starOutcomeChangedBoards: changedBoards, boardsWithAnyRunStarChange: boardsWithChangedRun,
      ...name === 'campaign' ? { scoreMasteryChangedBoards: masteryChanged } : {},
      ...Object.fromEntries(strategies.map(strategy => [`${strategy}ExtraMedian`, percentile(strategyExtras[strategy], 0.5)])),
    })
  }
  console.table(summary)
  writeFileSync(savePath, JSON.stringify({ rulesVersion: RULES_VERSION, contentVersion, strategies, salts, summary, boards }, null, 2) + '\n')
  console.log(`Wrote the finale score report for ${boards.length} boards to ${savePath} in ${Math.round(performance.now() - started)} ms.`)
}

function stress(levels: readonly LevelDefinition[], limit: number): void {
  const totals = Object.fromEntries(strategies.map(strategy => [
    strategy,
    { runs: 0, wins: 0, resolutions: 0, elapsedMs: 0, fastestWinRemaining: 0 },
  ])) as Record<Strategy, { runs: number; wins: number; resolutions: number; elapsedMs: number; fastestWinRemaining: number }>
  let resolutions = 0
  let longestCascade = 0
  for (let index = 0; resolutions < limit; index++) {
    const strategy = strategies[index % strategies.length]!
    const level = levels[Math.floor(index / strategies.length) % levels.length]!
    const run = play(level, strategy, Math.floor(index / (levels.length * strategies.length)), limit - resolutions)
    assertReplay(level, run)
    const total = totals[strategy]
    total.runs++
    total.resolutions += run.resolutions
    total.elapsedMs += run.durationMs
    if (run.snapshot.phase === 'VICTORY') {
      total.wins++
      total.fastestWinRemaining = Math.max(total.fastestWinRemaining, run.snapshot.movesRemaining)
    }
    resolutions += run.resolutions
    longestCascade = Math.max(longestCascade, run.longestCascade)
  }
  console.table(totals)
  console.log(`Verified ${resolutions} deterministic seeded resolutions. Longest cascade: ${longestCascade}.`)
}

const args = options(process.argv.slice(2))
const catalogs = {
  campaign: campaignLevels,
  daily: dailyVariants,
  expeditions: expeditions.flatMap(route => route.levels),
  trail: trailBoards.map(board => board.level),
}
if (args.catalog && !Object.hasOwn(catalogs, args.catalog)) {
  throw new Error(`Unknown catalog: ${args.catalog}. Choose ${Object.keys(catalogs).join(', ')}.`)
}
const fullCatalog = args.catalog ? catalogs[args.catalog as keyof typeof catalogs] : Object.values(catalogs).flat()
const filter = (levels: readonly LevelDefinition[]): readonly LevelDefinition[] => (
  args.levelFilter ? levels.filter(level => level.id === args.levelFilter) : levels
)
const stressLevels = filter(fullCatalog)
if (!stressLevels.length) throw new Error(`Unknown level: ${args.levelFilter}`)
if (args.finaleReport) {
  if (!Number.isSafeInteger(args.salts) || args.salts < 1) throw new Error('--salts requires a positive integer.')
  const selected = args.catalog ? { [args.catalog]: catalogs[args.catalog as keyof typeof catalogs] } : catalogs
  finaleReport(Object.fromEntries(Object.entries(selected).map(([name, levels]) => [name, filter(levels)])), args.salts, args.finaleReport)
} else if (args.verifyContent || args.proofOnly || args.replays) {
  verifyContent(args.verifyContent || args.levelFilter || args.catalog ? stressLevels : campaignLevels, args.replays)
}
if (!args.proofOnly && !args.finaleReport) stress(stressLevels, args.runs)
