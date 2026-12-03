import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { BoardEngine } from '../core/BoardEngine'
import { RULES_VERSION } from '../core/types'
import type { GameAction } from '../core/types'
import winningReplays from '../../tools/level-winning-replays.json'
import { campaignLevels, contentVersion, dailyForDate, expeditions, featuredExpedition, validateLevel } from './index'

describe('published level packs', () => {
  it('preserves all 30 campaign victories as seeded action replays', () => {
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
    }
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
