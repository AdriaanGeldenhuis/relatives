import { detectMatches } from '../core/MatchDetector'
import { OBSTACLE_RULES } from '../core/rules'
import { BOOSTERS, DIRECTIONS, GEM_COLORS, OBSTACLES, SPECIALS } from '../core/types'
import type { Board, Direction, LevelDefinition, ObstacleKind, Position } from '../core/types'

const colors = GEM_COLORS
const specials = SPECIALS
const obstacles = OBSTACLES
const directions = DIRECTIONS
const boosters = BOOSTERS
const difficulties = ['tutorial', 'easy', 'medium', 'hard', 'expert']
const vectors: Record<Direction, [number, number]> = {
  down: [1, 0],
  up: [-1, 0],
  left: [0, -1],
  right: [0, 1],
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function label(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

function member<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
}

function uniqueList<T extends string>(value: unknown, allowed: readonly T[], minimum: number): value is T[] {
  return Array.isArray(value) && value.length >= minimum &&
    value.every(item => member(item, allowed)) && new Set(value).size === value.length
}

function isGrid(value: unknown, rows: number, cols: number): value is unknown[][] {
  return Array.isArray(value) && value.length === rows &&
    value.every(row => Array.isArray(row) && row.length === cols)
}

function coordKey(position: Position): string {
  return `${position.row}:${position.col}`
}

function reachableExit(
  origin: Position,
  exits: Set<string>,
  canEnter: (position: Position) => boolean,
  gravity: Direction[],
): boolean {
  const queue = [origin]
  const visited = new Set([coordKey(origin)])
  for (let current = 0; current < queue.length; current++) {
    const position = queue[current]!
    if (exits.has(coordKey(position))) return true
    for (const direction of gravity) {
      const [rowOffset, colOffset] = vectors[direction]
      const candidate = { row: position.row + rowOffset, col: position.col + colOffset }
      const key = coordKey(candidate)
      if (!canEnter(candidate) || visited.has(key)) continue
      visited.add(key)
      queue.push(candidate)
    }
  }
  return false
}

/** Reports location-specific authoring errors without constructing or mutating the engine. */
export function validateLevel(value: unknown): string[] {
  if (!object(value)) return ['Level must be a JSON object.']

  const errors: string[] = []
  const fail = (field: string, issue: string): void => {
    errors.push(`${field} — ${issue}`)
  }
  const { rows, cols } = value
  if (!integer(rows, 2, 20) || !integer(cols, 2, 20)) {
    return ['Board dimensions must each be a whole number from 2 to 20.']
  }

  for (const field of ['id', 'worldId', 'name']) {
    if (!label(value[field])) fail(field, 'Supply a name or identifier.')
  }
  if (!integer(value.seed, 0, 0xffffffff)) fail('seed', 'Use an unsigned 32-bit seed.')
  if (!integer(value.moves, 1, 200)) fail('moves', 'Use 1–200 moves.')
  if (!uniqueList(value.colors, colors, 3)) fail('colors', 'Choose at least three different gem colors.')
  const allowedColors = uniqueList(value.colors, colors, 3) ? value.colors : colors

  const thresholds = value.starThresholds
  if (!Array.isArray(thresholds) || thresholds.length !== 3 || !thresholds.every(
    score => integer(score, 0, 100_000_000),
  ) || thresholds[0] !== 0 || thresholds[1]! <= thresholds[0]! || thresholds[2]! <= thresholds[1]!) {
    fail('starThresholds', 'The first star is earned on a win. Use 0 followed by two increasing scores.')
  }
  if (value.difficulty !== undefined && !member(value.difficulty, difficulties)) {
    fail('difficulty', 'Choose tutorial, easy, medium, hard, or expert.')
  }
  if (value.boosters !== undefined && !uniqueList(value.boosters, boosters, 0)) {
    fail('boosters', 'Use known booster identifiers once each.')
  }
  if (value.rainbowBooster !== undefined && !member(value.rainbowBooster, ['place', 'activate'])) {
    fail('rainbowBooster', 'Choose place or activate.')
  }
  if (value.realmShift !== undefined && !uniqueList(value.realmShift, directions, 0)) {
    fail('realmShift', 'Use known directions once each.')
  }
  if (value.normalGravity !== undefined && !member(value.normalGravity, directions)) {
    fail('normalGravity', 'Choose down, up, left, or right.')
  }
  if (value.initialEnergy !== undefined && !integer(value.initialEnergy, 0, 100)) {
    fail('initialEnergy', 'Use 0–100 energy.')
  }
  const shiftDirections = uniqueList(value.realmShift, directions, 0) ? value.realmShift : []
  if (integer(value.initialEnergy, 1, 100) && shiftDirections.length === 0) {
    fail('initialEnergy', 'Precharged energy needs at least one allowed Realm Shift direction.')
  }

  const mask = isGrid(value.mask, rows, cols) && value.mask.every(
    row => row.every(cell => typeof cell === 'boolean'),
  ) ? value.mask : undefined
  if (value.mask !== undefined && mask === undefined) fail('mask', 'Use a board-sized grid of booleans.')
  if (mask && mask.flat().filter(Boolean).length < 3) fail('mask', 'Keep at least three playable cells.')

  const canEnter = (position: Position): boolean => (
    integer(position.row, 0, rows - 1) && integer(position.col, 0, cols - 1) &&
    (mask === undefined || mask[position.row]?.[position.col] === true)
  )
  const position = (value: unknown): value is Position => (
    object(value) && integer(value.row, 0, rows - 1) && integer(value.col, 0, cols - 1) &&
    canEnter({ row: value.row, col: value.col })
  )
  const positionList = (value: unknown, field: string): Position[] => {
    if (!Array.isArray(value)) {
      fail(field, 'Use a list of positions.')
      return []
    }
    const positions: Position[] = []
    const seen = new Set<string>()
    for (const [index, candidate] of value.entries()) {
      if (!position(candidate)) {
        fail(`${field}[${index}]`, 'Choose a playable cell within the board.')
        continue
      }
      const key = coordKey(candidate)
      if (seen.has(key)) fail(`${field}[${index}]`, 'This cell is already listed.')
      seen.add(key)
      positions.push(candidate)
    }
    return positions
  }
  const exits = value.exits === undefined ? [] : positionList(value.exits, 'exits')
  const spawnInlets: Partial<Record<Direction, Position[]>> = {}
  if (value.spawns !== undefined) {
    if (!object(value.spawns)) fail('spawns', 'Key spawn positions by gravity direction.')
    else for (const [direction, list] of Object.entries(value.spawns)) {
      if (!member(direction, directions)) fail(`spawns.${direction}`, 'Use a known gravity direction.')
      else spawnInlets[direction] = positionList(list, `spawns.${direction}`)
    }
  }
  const rescueIds = new Set<string>()
  const obstacleCounts = new Map<string, number>()
  const occupiedObstacles = new Set<string>()
  const obstaclesByCell = new Map<string, ObstacleKind>()
  if (value.obstacles !== undefined && !Array.isArray(value.obstacles)) {
    fail('obstacles', 'Use a list of obstacle placements.')
  }
  if (Array.isArray(value.obstacles)) for (const [index, candidate] of value.obstacles.entries()) {
    const field = `obstacles[${index}]`
    if (!object(candidate) || !position(candidate)) {
      fail(field, 'Choose a playable cell within the board.')
      continue
    }
    const key = coordKey(candidate)
    if (occupiedObstacles.has(key)) fail(field, 'This cell already has an obstacle.')
    occupiedObstacles.add(key)
    if (!member(candidate.kind, obstacles)) fail(field, 'Choose a known obstacle type.')
    else {
      obstaclesByCell.set(key, candidate.kind)
      obstacleCounts.set(candidate.kind, (obstacleCounts.get(candidate.kind) ?? 0) + 1)
    }
    if (candidate.hp !== undefined && !integer(candidate.hp, 1, 12)) fail(`${field}.hp`, 'Use 1–12 hit points.')
    if (candidate.rescueId !== undefined) {
      if (!label(candidate.rescueId) || rescueIds.has(candidate.rescueId)) {
        fail(`${field}.rescueId`, 'Give each creature a unique identifier.')
      } else rescueIds.add(candidate.rescueId)
    }
  }

  const canFlowThrough = (at: Position): boolean => {
    if (!canEnter(at)) return false
    const obstacle = obstaclesByCell.get(coordKey(at))
    return !obstacle || OBSTACLE_RULES[obstacle].passable
  }
  for (const direction of directions) {
    const [dr, dc] = vectors[direction]
    for (const [index, at] of (spawnInlets[direction] ?? []).entries()) {
      const above = { row: at.row - dr, col: at.col - dc }
      if (!canFlowThrough(at) || canFlowThrough(above)) {
        fail(`spawns.${direction}[${index}]`, 'Choose the upstream entrance to a gravity lane.')
      }
    }
  }

  const payloads = new Map<string, Position>()
  const authored: Board = Array.from({ length: rows }, () => Array(cols).fill(null))
  if (value.startingBoard !== undefined) {
    if (!isGrid(value.startingBoard, rows, cols)) fail('startingBoard', 'Use a board-sized grid.')
    else for (const [row, line] of value.startingBoard.entries()) {
      for (const [col, cell] of line.entries()) {
        if (cell === null) continue
        const field = `startingBoard[${row}][${col}]`
        if (!canEnter({ row, col })) fail(field, 'Only playable cells can hold a starting tile.')
        const obstacle = obstaclesByCell.get(coordKey({ row, col }))
        if (obstacle && !OBSTACLE_RULES[obstacle].sharesCell) fail(field, 'This obstacle occupies the whole cell.')
        if (member(cell, allowedColors)) {
          authored[row]![col] = { kind: 'gem', id: row * cols + col + 1, color: cell }
          continue
        }
        if (object(cell) && label(cell.objectId) && cell.color === undefined && cell.special === undefined) {
          if (payloads.has(cell.objectId)) fail(field, 'Give each delivery item a unique identifier.')
          payloads.set(cell.objectId, { row, col })
          continue
        }
        if (object(cell) && member(cell.color, allowedColors) && member(cell.special, specials)) {
          authored[row]![col] = { kind: 'gem', id: row * cols + col + 1, color: cell.color, special: cell.special }
          continue
        }
        fail(field, 'Use an allowed color, a special gem, a delivery item, or null.')
      }
    }
  }
  if (detectMatches(authored).cells.length) fail('startingBoard', 'Remove the authored starting match.')
  const gravity = new Set<Direction>([
    member(value.normalGravity, directions) ? value.normalGravity : 'down',
    ...shiftDirections,
  ])
  if (payloads.size && !exits.length) fail('exits', 'Place an exit for each delivery item to reach.')
  const exitKeys = new Set(exits.map(coordKey))
  if (exits.length) for (const [id, origin] of payloads) {
    if (!reachableExit(origin, exitKeys, canEnter, [...gravity])) {
      fail('exits', `${id} cannot reach an exit through playable cells with the allowed gravity directions.`)
    }
  }

  if (!Array.isArray(value.objectives) || value.objectives.length === 0) {
    fail('objectives', 'Add at least one objective.')
  } else for (const [index, goal] of value.objectives.entries()) {
    const field = `objectives[${index}]`
    if (!object(goal) || !integer(goal.target, 1, 100_000_000)) {
      fail(field, 'Supply a whole-number target greater than zero.')
      continue
    }
    switch (goal.kind) {
      case 'collect':
        if (!member(goal.color, allowedColors)) fail(field, 'Collect a color allowed by this level.')
        break
      case 'destroy': {
        if (goal.obstacle !== undefined && !member(goal.obstacle, obstacles)) {
          fail(field, 'Choose a known obstacle or omit the obstacle filter.')
          break
        }
        const total = typeof goal.obstacle === 'string'
          ? obstacleCounts.get(goal.obstacle) ?? 0
          : occupiedObstacles.size
        if (goal.target > total) fail(field, 'Place enough obstacles to reach the target.')
        break
      }
      case 'score':
        break
      case 'rescue':
      case 'deliver': {
        const ids = goal.kind === 'rescue' ? rescueIds : payloads
        const total = goal.objectId === undefined ? ids.size
          : label(goal.objectId) && ids.has(goal.objectId) ? 1 : 0
        if (goal.target > total) fail(field, `Place enough ${goal.kind === 'rescue' ? 'creatures' : 'delivery items'} to reach the target.`)
        if (goal.kind === 'deliver' && exits.length === 0) fail(field, 'Place a delivery exit.')
        break
      }
      case 'activate':
        if (goal.special !== undefined && !member(goal.special, [...specials, 'lightning'])) {
          fail(field, 'Choose a known special or omit the special filter.')
        }
        break
      default:
        fail(field, 'Choose a supported objective type.')
    }
  }
  if (value.tutorial !== undefined) {
    if (!object(value.tutorial) || !label(value.tutorial.title) || !label(value.tutorial.text)) {
      fail('tutorial', 'Provide a title and instruction.')
    } else if (value.tutorial.highlight !== undefined) {
      positionList(value.tutorial.highlight, 'tutorial.highlight')
    }
  }
  return errors
}

export function parseLevel(value: unknown): LevelDefinition {
  const errors = validateLevel(value)
  if (errors.length) throw new Error(errors.join('\n'))
  return value as LevelDefinition
}
