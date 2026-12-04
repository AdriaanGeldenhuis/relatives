/**
 * Difficulty parity harness: plays the same bots on every published board with two builds of the game and
 * compares them board by board. The base build is a checkout of the live commit (pass its tools/mirthmora folder
 * with --base); the new build is this tree. Each build uses its own engine, level data, hints and run rules.
 *
 *   npm run difficulty -- --base /path/to/base/tools/mirthmora [--catalog campaign] [--level id,id]
 *     [--workers 3] [--random 24] [--greedy 12] [--lookahead 10] [--out report.json] [--base-cache base.json]
 *     [--sweep 4] [--no-exhaustive] [--quiet]
 *
 * --sweep K plays the new build with K extra moves and reports, for every move count up to that, whether the
 * board would pass. A bot's moves never depend on the moves it has left (every run is identical up to its last
 * move), so a single long run answers "what if this board had M moves" for every smaller M exactly. That holds for
 * wins, moves left, the hint follower and moves mastery, not for scores: the finale turns every move left into points,
 * so the extra moves inflate the sweep's star and score-mastery verdicts. Check stars with a plain run at the new count.
 */
import { fork } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type {
  ActionResult, BoardSnapshot, Direction, GameAction, LevelDefinition, Position, Swap,
} from '../src/core/types'

type Strategy = 'random' | 'greedy' | 'lookahead'
type Side = 'base' | 'new'
type Catalog = 'campaign' | 'daily' | 'expeditions' | 'trail'
const strategies: Strategy[] = ['random', 'greedy', 'lookahead']
const catalogNames: Catalog[] = ['campaign', 'daily', 'expeditions', 'trail']

interface Engine {
  getSnapshot(): BoardSnapshot
  legalSwaps(): Swap[]
  dispatch(action: GameAction): ActionResult
}
type EngineClass = new (level: LevelDefinition, snapshot?: BoardSnapshot) => Engine
interface Mastery { kind: 'moves' | 'score' | 'shift' | 'combo'; target: number; text: string }
type Stats = Record<string, number | undefined>
interface Kit {
  Engine: EngineClass
  boards: Map<string, { catalog: Catalog; level: LevelDefinition & { mastery?: Mastery } }>
  bestHint(engine: Engine, level: LevelDefinition): Swap | undefined
  recordAction(before: BoardSnapshot, result: ActionResult, action: GameAction, stats?: Stats): Stats
  mastered(level: LevelDefinition, snapshot: BoardSnapshot, run: { statistics: Stats }): boolean
  levelRating(level: LevelDefinition, score: number): number
  validate(level: unknown): string[]
}

/** One bot game. `turns` is the moves it used; the game is a win when `won`. */
export interface RunRecord {
  strategy: Strategy | 'hint'
  salt: number
  won: boolean
  turns: number
  score: number
  stars: number
  mastered: boolean
  combos: number
  shifts: number
  rescues: number
}
export interface SideResult {
  id: string
  catalog: Catalog
  moves: number
  thresholds: [number, number, number]
  mastery?: Mastery
  runs: RunRecord[]
  /** Fewest swaps that win in an exhaustive search of 1 and 2 swaps (both directions, with Realm Shift), or 0. */
  exhaustive: number
  exhaustiveLine?: string
  ms: number
}

// ---------------------------------------------------------------- loading a build

const kits = new Map<string, Promise<Kit>>()

function loadKit(root: string): Promise<Kit> {
  let kit = kits.get(root)
  if (!kit) {
    kit = (async () => {
      const load = (path: string) => import(pathToFileURL(resolve(root, path)).href)
      const [engine, levels, trail, hints, runs] = await Promise.all([
        load('src/core/BoardEngine.ts'), load('src/levels/index.ts'), load('src/levels/trail.ts'),
        load('src/ui/hints.ts'), load('src/ui/runs.ts'),
      ])
      const boards: Kit['boards'] = new Map()
      const add = (catalog: Catalog, list: LevelDefinition[]) => {
        for (const level of list) boards.set(level.id, { catalog, level })
      }
      add('campaign', levels.campaignLevels)
      add('daily', levels.dailyVariants)
      add('expeditions', (levels.expeditions as { levels: LevelDefinition[] }[]).flatMap(route => route.levels))
      add('trail', (trail.trailBoards as { level: LevelDefinition }[]).map(board => board.level))
      return {
        Engine: engine.BoardEngine, boards, bestHint: hints.bestHint,
        recordAction: runs.recordAction, mastered: runs.mastered, levelRating: runs.levelRating,
        validate: levels.validateLevel,
      }
    })()
    kits.set(root, kit)
  }
  return kit
}

// ---------------------------------------------------------------- the bots (as in tools/simulate.ts)

interface Plan { shift: Direction | null; swap: Swap }
interface Candidate { plan: Plan; snapshot: BoardSnapshot; result: ActionResult; score: number }

const directionOffsets: Record<Direction, [number, number]> = {
  down: [1, 0], up: [-1, 0], left: [0, -1], right: [0, 1],
}
const exitMaps = new WeakMap<LevelDefinition, Map<string, number>>()
const key = ({ row, col }: Position) => `${row}:${col}`
const same = (a: Position, b: Position) => a.row === b.row && a.col === b.col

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
  const distances = new Map(exits.map(at => [key(at), 0]))
  const vectors = [...new Set([level.normalGravity ?? 'down', ...(level.realmShift ?? [])])]
    .map(direction => directionOffsets[direction])
  for (let index = 0; index < queue.length; index++) {
    const at = queue[index]!
    const distance = distances.get(key(at))!
    for (const [dr, dc] of vectors) {
      const before = { row: at.row - dr, col: at.col - dc }
      if (before.row < 0 || before.row >= level.rows || before.col < 0 || before.col >= level.cols) continue
      if (level.mask && !level.mask[before.row]?.[before.col] || distances.has(key(before))) continue
      distances.set(key(before), distance + 1)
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
  if (targets.has('destroy') || targets.has('rescue')) {
    for (const obstacle of snapshot.obstacles) value -= obstacle.hp * (obstacle.rescueId ? 17 : 9)
  }
  const distance = targets.has('deliver') ? distanceToExits(level) : undefined
  for (const [row, line] of snapshot.board.entries()) {
    for (const [col, tile] of line.entries()) {
      if (tile?.kind === 'object' && distance) value -= (distance.get(key({ row, col })) ?? 35) * 44
      if (tile?.kind === 'gem' && tile.special) value += tile.special === 'rainbow' ? 20 : 7
    }
  }
  return value
}

function shiftChoices(level: LevelDefinition, snapshot: BoardSnapshot, strategy: Strategy): (Direction | null)[] {
  if (snapshot.energy < 100) return [null]
  const deliveries = snapshot.objectives.some(goal => goal.definition.kind === 'deliver' && goal.progress < goal.definition.target)
  if (strategy !== 'random' && !deliveries) return [null]
  return [null, ...(level.realmShift ?? []).filter(direction => direction !== (level.normalGravity ?? 'down'))]
}

function sameSwap(left: Swap, right: Swap): boolean {
  return same(left.from, right.from) && same(left.to, right.to) || same(left.from, right.to) && same(left.to, right.from)
}

function tutorialSwap(level: LevelDefinition, snapshot: BoardSnapshot, swaps: Swap[]): Swap | undefined {
  const [from, to] = level.tutorial?.highlight ?? []
  if (snapshot.turn || !from || !to) return undefined
  return swaps.some(swap => sameSwap(swap, { from, to })) ? { from, to } : undefined
}

function preview(kit: Kit, level: LevelDefinition, checkpoint: BoardSnapshot, plan: Plan): Candidate {
  const engine = new kit.Engine(level, checkpoint)
  if (plan.shift !== null && !engine.dispatch({ type: 'queue-shift', direction: plan.shift }).accepted) {
    throw new Error(`Unable to select ${plan.shift} on ${level.id}.`)
  }
  const result = engine.dispatch({ type: 'swap', ...plan.swap })
  if (!result.accepted) throw new Error(`${level.id} rejected a legal swap at turn ${checkpoint.turn + 1}: ${result.reason}.`)
  return { plan, snapshot: result.snapshot, result, score: scoreSnapshot(level, result.snapshot) }
}

function rankMoves(kit: Kit, level: LevelDefinition, checkpoint: BoardSnapshot, swaps: Swap[], strategy: Strategy, rand: () => number): Candidate[] {
  const shifts = shiftChoices(level, checkpoint, strategy)
  const guided = tutorialSwap(level, checkpoint, swaps)
  if (strategy === 'random') {
    const swap = guided ?? swaps[Math.floor(rand() * swaps.length)]!
    const shift = shifts[Math.floor(rand() * shifts.length)]!
    return [preview(kit, level, checkpoint, { shift, swap })]
  }
  return (guided ? [guided] : swaps).flatMap(swap => shifts.map(shift => {
    const candidate = preview(kit, level, checkpoint, { swap, shift })
    candidate.score += rand() * 3
    return candidate
  })).sort((a, b) => b.score - a.score)
}

function choose(kit: Kit, level: LevelDefinition, checkpoint: BoardSnapshot, swaps: Swap[], strategy: Strategy, rand: () => number): Candidate {
  const ranked = rankMoves(kit, level, checkpoint, swaps, strategy, rand)
  if (strategy !== 'lookahead' || ranked[0]!.snapshot.phase === 'VICTORY') return ranked[0]!
  return ranked.slice(0, 3).map(candidate => {
    if (candidate.snapshot.phase !== 'WAITING_FOR_INPUT') return candidate
    const next = new kit.Engine(level, candidate.snapshot).legalSwaps()
    const sampled = next.filter((_, index) => next.length <= 8 || index % Math.ceil(next.length / 8) === 0)
    const nextRank = rankMoves(kit, level, candidate.snapshot, sampled, 'greedy', rand)[0]
    return { ...candidate, score: nextRank ? candidate.score * 0.4 + nextRank.score * 0.6 : candidate.score }
  }).sort((a, b) => b.score - a.score)[0]!
}

function record(kit: Kit, level: LevelDefinition & { mastery?: Mastery }, strategy: RunRecord['strategy'], salt: number,
  snapshot: BoardSnapshot, stats: Stats): RunRecord {
  const won = snapshot.phase === 'VICTORY'
  return {
    strategy, salt, won, turns: snapshot.turn, score: snapshot.score,
    stars: won ? kit.levelRating(level, snapshot.score) : 0,
    mastered: won && Boolean(level.mastery) && kit.mastered(level, snapshot, { statistics: stats }),
    combos: stats.specialCombos ?? 0, shifts: stats.realmShifts ?? 0, rescues: stats.shiftRescues ?? 0,
  }
}

function playBot(kit: Kit, level: LevelDefinition, strategy: Strategy, salt: number): RunRecord {
  const rand = randomSource(level.seed ^ Math.imul(salt + 1, 0x9e3779b1))
  let snapshot = new kit.Engine(level).getSnapshot()
  let stats: Stats = {}
  while (snapshot.turn < level.moves && snapshot.phase === 'WAITING_FOR_INPUT') {
    const legal = new kit.Engine(level, snapshot).legalSwaps()
    if (!legal.length) throw new Error(`${level.id} is stuck at turn ${snapshot.turn}.`)
    const candidate = choose(kit, level, snapshot, legal, strategy, rand)
    stats = kit.recordAction(snapshot, candidate.result, { type: 'swap', ...candidate.plan.swap }, stats)
    snapshot = candidate.snapshot
  }
  return record(kit, level, strategy, salt, snapshot, stats)
}

function playHints(kit: Kit, level: LevelDefinition): RunRecord {
  const engine = new kit.Engine(level)
  let stats: Stats = {}
  while (engine.getSnapshot().phase === 'WAITING_FOR_INPUT') {
    const before = engine.getSnapshot()
    const hint = kit.bestHint(engine, level)
    if (!hint) throw new Error(`${level.id} has no hint at turn ${before.turn}.`)
    const action: GameAction = { type: 'swap', from: hint.from, to: hint.to }
    const result = engine.dispatch(action)
    if (!result.accepted) throw new Error(`${level.id} rejected its own hint at turn ${before.turn}.`)
    stats = kit.recordAction(before, result, action, stats)
  }
  return record(kit, level, 'hint', 0, engine.getSnapshot(), stats)
}

/** Every first move (both swipe directions, with and without an armed Realm Shift), then every second move. */
function exhaustive(kit: Kit, level: LevelDefinition): { length: number; line?: string } {
  const plans = (snapshot: BoardSnapshot): Plan[] => {
    const shifts: (Direction | null)[] = snapshot.energy >= 100
      ? [null, ...(level.realmShift ?? []).filter(direction => direction !== (level.normalGravity ?? 'down'))] : [null]
    return new kit.Engine(level, snapshot).legalSwaps().flatMap(({ from, to }) => [{ from, to }, { from: to, to: from }])
      .flatMap(swap => shifts.map(shift => ({ shift, swap })))
  }
  const step = (snapshot: BoardSnapshot, plan: Plan): BoardSnapshot | undefined => {
    const engine = new kit.Engine(level, snapshot)
    if (plan.shift && !engine.dispatch({ type: 'queue-shift', direction: plan.shift }).accepted) return
    const result = engine.dispatch({ type: 'swap', ...plan.swap })
    return result.accepted ? result.snapshot : undefined
  }
  const text = ({ shift, swap }: Plan) => `${shift ? `${shift}+` : ''}${swap.from.row},${swap.from.col}>${swap.to.row},${swap.to.col}`
  const start = new kit.Engine(level).getSnapshot()
  const firsts: [Plan, BoardSnapshot][] = []
  for (const plan of plans(start)) {
    const after = step(start, plan)
    if (!after) continue
    if (after.phase === 'VICTORY') return { length: 1, line: text(plan) }
    if (after.phase === 'WAITING_FOR_INPUT') firsts.push([plan, after])
  }
  if (level.moves < 2) return { length: 0 }
  for (const [first, after] of firsts) {
    for (const plan of plans(after)) {
      if (step(after, plan)?.phase === 'VICTORY') return { length: 2, line: `${text(first)} ${text(plan)}` }
    }
  }
  return { length: 0 }
}

/**
 * One board on one build. `override` replaces level fields (and `mastery`) before play, for tuning experiments;
 * `moves` plays the bots with that many moves instead (see --sweep) while the exhaustive search keeps the board's own.
 */
export interface Task {
  side: Side
  root: string
  id: string
  moves?: number
  override?: Partial<LevelDefinition> & { mastery?: Mastery }
  counts: Record<Strategy, number>
  exhaustive: boolean
}

async function runTask(task: Task): Promise<SideResult> {
  const started = performance.now()
  const kit = await loadKit(task.root)
  const board = kit.boards.get(task.id)
  if (!board) throw new Error(`${task.id} is missing from ${task.root}.`)
  const own = { ...board.level, ...task.override }
  // An experiment must still be a board the game would load.
  const invalid = task.override ? kit.validate(own) : []
  if (invalid.length) throw new Error(`The override for ${task.id} is not a valid level: ${invalid.join('; ')}`)
  const level = task.moves ? { ...own, moves: task.moves } : own
  const runs: RunRecord[] = []
  for (const strategy of strategies) {
    for (let salt = 0; salt < task.counts[strategy]; salt++) runs.push(playBot(kit, level, strategy, salt))
  }
  runs.push(playHints(kit, level))
  const search = task.exhaustive ? exhaustive(kit, own) : { length: -1 }
  return {
    id: task.id, catalog: board.catalog, moves: level.moves, thresholds: level.starThresholds,
    mastery: own.mastery, runs, exhaustive: search.length, exhaustiveLine: search.line,
    ms: Math.round(performance.now() - started),
  }
}

// ---------------------------------------------------------------- the parity rule

export interface SideSummary {
  moves: number
  wins: Record<Strategy, number>
  counts: Record<Strategy, number>
  pooledWins: number
  pooledRuns: number
  movesLeft: number | null
  shortest: number | null
  exhaustive: number
  hint: { won: boolean; movesLeft: number }
  star2: number | null
  star3: number | null
  starWins: Record<Strategy, { wins: number; two: number; three: number }>
  bestScore: number | null
  threeReachable: boolean
  masteryKind?: string
  mastered: number
  masteredBy: Record<Strategy, number>
  winnable: boolean
}

/** Summarises a side as if the board had `moves` moves (at most the moves it was played with). */
export function summarise(side: SideResult, moves = side.moves, thresholds = side.thresholds, mastery = side.mastery): SideSummary {
  const bots = side.runs.filter(run => run.strategy !== 'hint')
  const wins = (run: RunRecord) => run.won && run.turns <= moves
  const stars = (run: RunRecord) => run.score >= thresholds[2] ? 3 : run.score >= thresholds[1] ? 2 : 1
  const masters = (run: RunRecord) => {
    if (!wins(run) || !mastery) return false
    if (mastery.kind === 'moves') return moves - run.turns >= mastery.target
    if (mastery.kind === 'score') return run.score >= mastery.target
    if (mastery.kind === 'combo') return run.combos >= mastery.target
    return (mastery.text.toLowerCase().includes('rescue') ? run.rescues : run.shifts) >= mastery.target
  }
  const byStrategy = <T>(make: (runs: RunRecord[]) => T) => Object.fromEntries(strategies.map(strategy => [
    strategy, make(bots.filter(run => run.strategy === strategy)),
  ])) as Record<Strategy, T>
  const won = bots.filter(wins)
  const hint = side.runs.find(run => run.strategy === 'hint')!
  const verify = bots.filter(run => run.salt < 10 && (run.strategy === 'greedy' ? run.salt % 2 === 0 : run.strategy === 'lookahead' && run.salt % 2 === 1))
  return {
    moves,
    wins: byStrategy(runs => runs.filter(wins).length),
    counts: byStrategy(runs => runs.length),
    pooledWins: won.length,
    pooledRuns: bots.length,
    movesLeft: won.length ? won.reduce((sum, run) => sum + moves - run.turns, 0) / won.length : null,
    shortest: won.length ? Math.min(...won.map(run => run.turns)) : null,
    exhaustive: side.exhaustive,
    hint: { won: wins(hint), movesLeft: wins(hint) ? moves - hint.turns : 0 },
    star2: won.length ? won.filter(run => stars(run) >= 2).length / won.length : null,
    star3: won.length ? won.filter(run => stars(run) >= 3).length / won.length : null,
    starWins: byStrategy(runs => {
      const list = runs.filter(wins)
      return { wins: list.length, two: list.filter(run => stars(run) >= 2).length, three: list.filter(run => stars(run) >= 3).length }
    }),
    bestScore: won.length ? Math.max(...won.map(run => run.score)) : null,
    threeReachable: won.some(run => run.score >= thresholds[2]),
    masteryKind: mastery?.kind,
    mastered: bots.filter(masters).length,
    masteredBy: byStrategy(runs => runs.filter(masters).length),
    winnable: verify.some(wins),
  }
}

/** Parity failures (easier than base) and hardness failures (much harder than base). An empty list passes. */
export function compare(base: SideSummary, next: SideSummary): string[] {
  const failures: string[] = []
  for (const strategy of strategies) {
    if (next.wins[strategy] > base.wins[strategy] + 1) failures.push(`win:${strategy} ${base.wins[strategy]}->${next.wins[strategy]}`)
  }
  const rate = (summary: SideSummary) => summary.pooledWins / summary.pooledRuns
  if (rate(next) > rate(base) + 1e-9) failures.push(`win:pooled ${base.pooledWins}->${next.pooledWins}`)
  if (rate(next) < rate(base) - 0.10 - 1e-9) failures.push(`hard:pooled ${base.pooledWins}->${next.pooledWins}`)
  if (next.movesLeft !== null && next.movesLeft > (base.movesLeft ?? 0) + 0.5 + 1e-9) {
    failures.push(`left ${base.movesLeft?.toFixed(2) ?? '-'}->${next.movesLeft.toFixed(2)}`)
  }
  if (next.exhaustive > 0 && !(base.exhaustive > 0 && base.exhaustive <= next.exhaustive)) {
    failures.push(`quick:${next.exhaustive}swap (base ${base.exhaustive || 'none'})`)
  }
  if (next.hint.won && !base.hint.won) failures.push('hint:loss->win')
  if (next.hint.won && base.hint.won && next.hint.movesLeft > base.hint.movesLeft + 1) {
    failures.push(`hint:left ${base.hint.movesLeft}->${next.hint.movesLeft}`)
  }
  // Star shares of wins: per strategy and pooled, each with one run of slack.
  const share = (part: number, whole: number) => whole ? part / whole : 0
  for (const [label, pick] of [['2star', 'two'], ['3star', 'three']] as const) {
    for (const strategy of strategies) {
      const b = base.starWins[strategy]
      const n = next.starWins[strategy]
      if (n.wins && share(n[pick], n.wins) > share(b[pick], b.wins) + 1 / n.wins + 1e-9) {
        failures.push(`${label}:${strategy} ${b[pick]}/${b.wins}->${n[pick]}/${n.wins}`)
      }
    }
    const b = strategies.reduce((sum, strategy) => sum + base.starWins[strategy][pick], 0)
    const n = strategies.reduce((sum, strategy) => sum + next.starWins[strategy][pick], 0)
    if (next.pooledWins && share(n, next.pooledWins) > share(b, base.pooledWins) + 1 / next.pooledWins + 1e-9) {
      failures.push(`${label}:pooled ${b}/${base.pooledWins}->${n}/${next.pooledWins}`)
    }
  }
  if (next.masteryKind) {
    for (const strategy of strategies) {
      if (next.masteredBy[strategy] > base.masteredBy[strategy] + 1) {
        failures.push(`mastery:${strategy} ${base.masteredBy[strategy]}->${next.masteredBy[strategy]}`)
      }
    }
    if (next.mastered > base.mastered) failures.push(`mastery:pooled ${base.mastered}->${next.mastered}`)
  }
  if (!next.winnable) failures.push('hard:verify-content')
  if (base.threeReachable && !next.threeReachable) failures.push('hard:3star-unreachable')
  return failures
}

// ---------------------------------------------------------------- the command line

interface Options {
  base?: string
  root: string
  catalog?: Catalog
  levels?: string[]
  workers: number
  counts: Record<Strategy, number>
  out?: string
  baseCache?: string
  sweep: number
  exhaustive: boolean
  quiet: boolean
}

function options(args: string[]): Options {
  const value = (flag: string) => {
    const index = args.indexOf(flag)
    if (index === -1) return undefined
    const found = args[index + 1]
    if (!found || found.startsWith('--')) throw new Error(`${flag} requires a value.`)
    return found
  }
  const count = (flag: string, fallback: number) => {
    const raw = value(flag)
    const parsed = raw === undefined ? fallback : Number(raw)
    if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`${flag} requires a whole number.`)
    return parsed
  }
  const catalog = value('--catalog')
  if (catalog && !catalogNames.includes(catalog as Catalog)) throw new Error(`Choose a catalog: ${catalogNames.join(', ')}.`)
  const counts = { random: count('--random', 24), greedy: count('--greedy', 12), lookahead: count('--lookahead', 10) }
  return {
    base: value('--base') && resolve(value('--base')!),
    root: resolve(fileURLToPath(new URL('..', import.meta.url))),
    catalog: catalog as Catalog | undefined,
    levels: value('--level')?.split(','),
    workers: count('--workers', 3) || 1,
    counts,
    out: value('--out'),
    baseCache: value('--base-cache'),
    sweep: count('--sweep', 0),
    exhaustive: !args.includes('--no-exhaustive'),
    quiet: args.includes('--quiet'),
  }
}

export async function pool(tasks: Task[], workers: number, progress: (done: number) => void): Promise<SideResult[]> {
  const results: SideResult[] = new Array(tasks.length)
  let next = 0
  let done = 0
  const script = fileURLToPath(import.meta.url)
  await Promise.all(Array.from({ length: Math.min(workers, tasks.length) }, () => new Promise<void>((resolveWorker, reject) => {
    const child = fork(script, ['--worker'], { execArgv: process.execArgv, stdio: ['inherit', 'inherit', 'inherit', 'ipc'] })
    let current = -1
    const send = () => {
      if (next >= tasks.length) {
        child.send({ stop: true })
        return
      }
      current = next++
      child.send({ task: tasks[current] })
    }
    child.on('message', (message: { result?: SideResult; error?: string }) => {
      if (message.error) {
        reject(new Error(`${tasks[current]!.side} ${tasks[current]!.id}: ${message.error}`))
        child.kill()
        return
      }
      results[current] = message.result!
      progress(++done)
      send()
    })
    child.on('exit', code => code ? reject(new Error(`A worker stopped with code ${code}.`)) : resolveWorker())
    send()
  })))
  return results
}

const percent = (part: number, whole: number) => whole ? `${Math.round(100 * part / whole)}` : '-'
const fixed = (value: number | null, digits = 1) => value === null ? '-' : value.toFixed(digits)

function row(id: string, base: SideSummary, next: SideSummary, failures: string[]) {
  const wins = (summary: SideSummary) => strategies.map(strategy => summary.wins[strategy]).join('/')
  return {
    board: id,
    moves: `${base.moves}>${next.moves}`,
    'win% b>n': `${percent(base.pooledWins, base.pooledRuns)}>${percent(next.pooledWins, next.pooledRuns)}`,
    'r/g/l wins': `${wins(base)} > ${wins(next)}`,
    'left b>n': `${fixed(base.movesLeft)}>${fixed(next.movesLeft)}`,
    'short b>n': `${base.shortest ?? '-'}>${next.shortest ?? '-'}`,
    'exh b>n': `${base.exhaustive || '-'}>${next.exhaustive || '-'}`,
    'hint b>n': `${base.hint.won ? base.hint.movesLeft : 'L'}>${next.hint.won ? next.hint.movesLeft : 'L'}`,
    '2*% b>n': `${base.star2 === null ? '-' : Math.round(base.star2 * 100)}>${next.star2 === null ? '-' : Math.round(next.star2 * 100)}`,
    '3*% b>n': `${base.star3 === null ? '-' : Math.round(base.star3 * 100)}>${next.star3 === null ? '-' : Math.round(next.star3 * 100)}`,
    'mastery b>n': next.masteryKind ? `${next.masteryKind} ${base.mastered}>${next.mastered}` : '',
    verdict: failures.length ? failures.join(' ') : 'pass',
  }
}

async function main(): Promise<void> {
  const args = options(process.argv.slice(2))
  const kit = await loadKit(args.root)
  const ids = [...kit.boards.entries()]
    .filter(([id, board]) => (!args.catalog || board.catalog === args.catalog) && (!args.levels || args.levels.includes(id)))
    .map(([id]) => id)
  if (!ids.length) throw new Error('No boards match.')
  const config = { counts: args.counts, exhaustive: args.exhaustive }
  type Cache = { config: typeof config; base: string; results: Record<string, SideResult> }
  let cache: Cache | undefined
  if (args.baseCache && existsSync(args.baseCache)) {
    cache = JSON.parse(readFileSync(args.baseCache, 'utf8')) as Cache
    // A cache serves the base it was made from; with no --base given, it stands in for that base.
    if (JSON.stringify(cache.config) !== JSON.stringify(config) || (args.base && cache.base !== args.base)) cache = undefined
  }
  if (!args.base && !cache) throw new Error('Give --base <checkout> or a matching --base-cache: there is nothing to compare against.')
  const tasks: Task[] = []
  for (const id of ids) {
    if (args.base && !cache?.results[id]) tasks.push({ side: 'base', root: args.base, id, counts: args.counts, exhaustive: args.exhaustive })
    const moves = args.sweep ? kit.boards.get(id)!.level.moves + args.sweep : undefined
    tasks.push({ side: 'new', root: args.root, id, moves, counts: args.counts, exhaustive: args.exhaustive })
  }
  const started = performance.now()
  const results = await pool(tasks, args.workers, done => {
    if (!args.quiet) process.stderr.write(`\r${done}/${tasks.length} board runs`)
  })
  if (!args.quiet) process.stderr.write(`\n`)
  const baseResults: Record<string, SideResult> = { ...cache?.results }
  const newResults: Record<string, SideResult> = {}
  results.forEach((result, index) => {
    const task = tasks[index]!
    ;(task.side === 'base' ? baseResults : newResults)[task.id] = result
  })
  if (args.baseCache && args.base) {
    const stored = existsSync(args.baseCache) && cache ? cache.results : {}
    writeFileSync(args.baseCache, JSON.stringify({ config, base: args.base, results: { ...stored, ...baseResults } }))
  }

  const report: Record<string, unknown>[] = []
  let failing = 0
  for (const catalog of catalogNames) {
    const rows = []
    const totals = { base: 0, next: 0, runs: 0, pass: 0, boards: 0 }
    for (const id of ids.filter(candidate => kit.boards.get(candidate)!.catalog === catalog)) {
      const fresh = newResults[id]!
      const level = kit.boards.get(id)!.level
      const next = summarise(fresh, level.moves, level.starThresholds, fresh.mastery)
      const base = baseResults[id] ? summarise(baseResults[id]) : undefined
      const failures = base ? compare(base, next) : []
      const sweep = base && args.sweep ? Array.from({ length: level.moves + args.sweep }, (_, index) => index + 1)
        .map(moves => ({ moves, failures: compare(base, summarise(fresh, moves)) })) : undefined
      if (failures.length) failing++
      if (base) {
        totals.base += base.pooledWins
        totals.next += next.pooledWins
        totals.runs += base.pooledRuns
        totals.pass += Number(!failures.length)
        totals.boards++
        rows.push(row(id, base, next, failures))
      }
      report.push({ id, catalog, failures, base, next, sweep: sweep?.filter(entry => entry.moves >= Math.max(2, level.moves - 8)),
        line: { base: baseResults[id]?.exhaustiveLine, next: fresh.exhaustiveLine } })
      if (sweep && !args.quiet) {
        const passing = sweep.filter(entry => !entry.failures.length).map(entry => entry.moves)
        console.log(`${id}: moves now ${level.moves}; passing move counts: ${passing.join(',') || 'none'}`)
        for (const entry of sweep.filter(candidate => candidate.moves >= Math.max(2, level.moves - 6))) {
          console.log(`  ${entry.moves}: ${entry.failures.join(' ') || 'pass'}`)
        }
      }
    }
    if (rows.length && !args.quiet) {
      console.log(`\n${catalog}: ${totals.pass}/${totals.boards} boards pass; pooled bot wins ${percent(totals.base, totals.runs)}% base, ${percent(totals.next, totals.runs)}% new`)
      console.table(rows)
    }
  }
  console.log(`${ids.length - failing}/${ids.length} boards pass parity (${Math.round((performance.now() - started) / 1000)} s).`)
  if (args.out) writeFileSync(args.out, JSON.stringify({ config, base: args.base, boards: report, newResults, baseResults: Object.fromEntries(ids.map(id => [id, baseResults[id]])) }) + '\n')
  if (failing) process.exitCode = 1
}

if (process.argv.includes('--worker')) {
  process.on('message', (message: { task?: Task; stop?: boolean }) => {
    if (message.stop || !message.task) {
      process.disconnect()
      return
    }
    runTask(message.task).then(
      result => process.send!({ result }),
      (error: unknown) => process.send!({ error: error instanceof Error ? error.stack ?? error.message : String(error) }),
    )
  })
} else if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main()
}
