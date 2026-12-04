import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { BoardEngine } from '../core/BoardEngine'
import { RULES_VERSION } from '../core/types'
import type { GameAction } from '../core/types'
import winningReplays from '../../tools/level-winning-replays.json'
import {
  campaignLevels, contentVersion, dailyForDate, expeditions, featuredExpedition, getCampaignLevel,
  getLevelContentVersion, landmarks, validateLevel, worlds,
} from './index'

describe('published level packs', () => {
  it('preserves all 120 campaign victories as seeded action replays', () => {
    expect(winningReplays.contentVersion).toBe(contentVersion)
    expect(winningReplays.rulesVersion).toBe(RULES_VERSION)
    expect(winningReplays.replays).toHaveLength(campaignLevels.length)
    for (const level of campaignLevels) {
      const replay = winningReplays.replays.find(candidate => candidate.levelId === level.id)
      expect(replay, level.id).toBeDefined()
      expect(replay!.seed).toBe(level.seed)
      const engine = new BoardEngine(level)
      for (const action of replay!.actions as GameAction[]) {
        expect(action.type === 'swap' || action.type === 'queue-shift').toBe(true)
        expect(engine.dispatch(action).accepted, level.id).toBe(true)
      }
      const snapshot = engine.getSnapshot()
      expect(snapshot.phase, level.id).toBe('VICTORY')
      expect(snapshot.movesRemaining, level.id).toBe(replay!.movesLeft)
      const hash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')
      expect(hash, level.id).toBe(replay!.hash)
      expect(snapshot.score, level.id).toBe(replay!.score)
      // The Phase 3 finale only adds score after the win: without it the same actions win with the same moves left.
      const plain = new BoardEngine(level, undefined, { finale: false })
      for (const action of replay!.actions as GameAction[]) plain.dispatch(action)
      const before = plain.getSnapshot()
      expect(before.phase, level.id).toBe('VICTORY')
      expect([before.movesRemaining, before.turn, before.objectives], level.id)
        .toEqual([snapshot.movesRemaining, snapshot.turn, snapshot.objectives])
      if (replay!.movesLeft > 0) expect(snapshot.score, level.id).toBeGreaterThan(before.score)
      else expect(snapshot.score, level.id).toBe(before.score)
    }
  })

  it('retains the Forest save version and adds three complete versioned worlds', () => {
    expect(worlds.map(world => [world.id, world.firstLevel, world.lastLevel, world.chapters.length])).toEqual([
      ['enchanted-forest', 1, 30, 6], ['frozen-kingdom', 31, 60, 6], ['ocean-of-secrets', 61, 90, 6], ['stormspire-heights', 91, 120, 6],
    ])
    expect(getLevelContentVersion(getCampaignLevel(30)!)).toBe(1)
    expect(getLevelContentVersion(dailyForDate('2026-01-01').level)).toBe(1)
    expect(getLevelContentVersion(expeditions[0]!.levels[0]!)).toBe(1)
    expect(getLevelContentVersion(getCampaignLevel(31)!)).toBe(2)
    expect(getLevelContentVersion(getCampaignLevel(90)!)).toBe(2)
    expect(getLevelContentVersion(getCampaignLevel(120)!)).toBe(2)
    expect(landmarks.map(site => [site.level, site.cost])).toEqual([
      [3, 3], [10, 7], [30, 15], [35, 3], [45, 7], [60, 15], [65, 3], [75, 7], [90, 15], [95, 3], [105, 7], [120, 15],
    ])
  })

  it('shows a crack before clearing thick ice and lets the first ocean current reach its marked exit', () => {
    const frost = getCampaignLevel(31)!
    const firstFrost = new BoardEngine(frost)
    const [from, to] = frost.tutorial!.highlight!
    const cracked = firstFrost.dispatch({ type: 'swap', from: from!, to: to! })
    expect(cracked.accepted).toBe(true)
    expect(cracked.snapshot.obstacles.map(obstacle => obstacle.hp)).toEqual([1, 1])
    expect(cracked.snapshot.objectives[0]!.progress).toBe(0)

    const ocean = getCampaignLevel(61)!
    const [currentFrom, currentTo] = ocean.tutorial!.highlight!
    const delivered = new BoardEngine(ocean).dispatch({ type: 'swap', from: currentFrom!, to: currentTo! })
    expect(ocean.normalGravity).toBe('right')
    expect(delivered.accepted).toBe(true)
    expect(delivered.events).toContainEqual(expect.objectContaining({ type: 'deliver', at: ocean.exits![0] }))
    expect(delivered.snapshot.objectives[0]!.progress).toBe(1)
  })

  it('teaches the Arrow, the Bomb, the first combo and the Butterfly with legal lesson moves', () => {
    const lesson = (number: number) => {
      const level = getCampaignLevel(number)!
      const engine = new BoardEngine(level)
      const [from, to] = level.tutorial!.highlight!
      const result = engine.dispatch({ type: 'swap', from: from!, to: to! })
      expect(result.accepted, level.id).toBe(true)
      const made = result.events.flatMap(event => event.type === 'create' && event.tile.special ? [{ special: event.tile.special, at: event.at }] : [])
      const effects = result.events.flatMap(event => event.type === 'effect' ? [event] : [])
      return { level, engine, result, made, effects }
    }
    const specialsBefore = (number: number) => new BoardEngine(getCampaignLevel(number)!).getSnapshot().board
      .flat().filter(tile => tile?.kind === 'gem' && tile.special).length

    // Level 1: four Ruby Hearts in a row make an Arrow, and swiping that Arrow fires it.
    const arrow = lesson(1)
    expect(arrow.level.tutorial!.text).toMatch(/Arrow/)
    expect(specialsBefore(1)).toBe(0)
    expect(arrow.made).toEqual([{ special: 'lightning-row', at: { row: 3, col: 3 } }])
    expect(arrow.result.snapshot.objectives[0]!.progress).toBeGreaterThan(0)
    const fired = arrow.engine.dispatch({ type: 'swap', from: { row: 3, col: 3 }, to: { row: 4, col: 3 } })
    expect(fired.accepted).toBe(true)
    expect(fired.events).toContainEqual(expect.objectContaining({ type: 'effect', special: 'lightning-row', at: { row: 4, col: 3 } }))

    // Level 2: Golden Stars in an L or T shape make a Bomb, which its goal asks the player to set off.
    const bomb = lesson(2)
    expect(bomb.level.tutorial!.text).toMatch(/Bomb/)
    expect(specialsBefore(2)).toBe(0)
    expect(bomb.made.map(item => item.special)).toEqual(['bomb'])
    expect(bomb.level.objectives).toContainEqual(expect.objectContaining({ kind: 'activate', special: 'bomb' }))

    // Level 4 holds the first combo: its lesson swipes the Bomb into the Arrow and breaks the ice in their path.
    for (const number of [1, 2, 3]) expect(lesson(number).effects.filter(effect => effect.combo), `level ${number}`).toEqual([])
    const combo = lesson(4)
    expect(combo.level.tutorial!.text).toMatch(/combo/)
    expect(combo.effects[0]!.combo).toBeDefined()
    expect(combo.result.snapshot.obstacles.filter(obstacle => obstacle.kind === 'ice')).toEqual([])

    // Level 5: a square of four Emerald Leaves makes a Butterfly.
    const butterfly = lesson(5)
    expect(butterfly.level.tutorial!.text).toMatch(/Butterfly/)
    expect(butterfly.made.map(item => item.special)).toEqual(['butterfly'])
  })

  it('assigns one repeatable board per UTC daily date and rotates 60 variants', () => {
    const variants = Array.from({ length: 60 }, (_, days) => dailyForDate(
      new Date(Date.UTC(2026, 0, days + 1)),
    ))
    expect(new Set(variants.map(daily => daily.level.seed)).size).toBe(60)
    const first = dailyForDate('2026-01-01')
    const sameUtcDate = dailyForDate(new Date('2025-12-31T23:41:00-01:00'))
    expect(sameUtcDate).toEqual(first)
    expect(first.level.seed).toBe(dailyForDate('2026-03-02').level.seed)
    expect(() => dailyForDate('2026-02-30')).toThrow('valid UTC date')
  })

  it('publishes non-expiring three-board expedition routes', () => {
    expect(expeditions).toHaveLength(24)
    expect(new Set(expeditions.map(route => route.id)).size).toBe(24)
    expect(expeditions.every(route => route.levels.length === 3)).toBe(true)
    expect(featuredExpedition('2026-01-01')).toBe(expeditions[0])
    expect(featuredExpedition('2026-01-08')).toBe(expeditions[1])
  })
})

describe('authoring validation', () => {
  it('reports a mismatched grid, invalid objective, and an unreachable exit', () => {
    const [first, , third] = campaignLevels
    expect(validateLevel({ ...first, mask: [[false]], objectives: [{ kind: 'collect', color: 'pink', target: 7 }] }))
      .toEqual(expect.arrayContaining([
        expect.stringContaining('mask'),
        expect.stringContaining('Collect a color'),
      ]))
    const errors = validateLevel({ ...third, exits: [{ row: 0, col: 0 }] })
    expect(errors).toContainEqual(expect.stringContaining('cannot reach an exit'))
  })

  it('rejects locked intra-lane spawn cells and authored starting matches', () => {
    const first = campaignLevels[0]!
    const board = first.startingBoard!.map(line => [...line])
    board[0]!.splice(0, 3, 'ruby', 'ruby', 'ruby')
    const errors = validateLevel({ ...first, startingBoard: board, spawns: { down: [{ row: 1, col: 0 }] } })
    expect(errors).toEqual(expect.arrayContaining([
      expect.stringContaining('upstream entrance'),
      expect.stringContaining('authored starting match'),
    ]))
  })
})
