import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type replayFile from '../../tools/level-winning-replays.json'
import type campaignFile from '../../src/levels/campaign.json'
import { DAILY_REWARD_GOLD } from '../../src/storage/config'

const play = '[data-screen="home"] .story-actions [data-action="play"]'
const game = '[data-screen="game"]'
const start = '[data-action="start-level"]'
const firstLevel = '[data-action="select-level"][data-value="1"]'
const worldMap = '[data-screen="home"] .story-actions [data-action="nav"][data-value="map"]'

const proofs: typeof replayFile = JSON.parse(readFileSync(new URL('../../tools/level-winning-replays.json', import.meta.url), 'utf8'))
const campaign: typeof campaignFile = JSON.parse(readFileSync(new URL('../../src/levels/campaign.json', import.meta.url), 'utf8'))
const firstProof = proofs.replays.find(({ levelId }) => levelId === 'forest-01')!
const firstDefinition = campaign.levels.find(({ id }) => id === firstProof.levelId)!
const firstStars = firstProof.score >= firstDefinition.starThresholds[2]! ? 3
  : firstProof.score >= firstDefinition.starThresholds[1]! ? 2 : 1
// Level 1's move count, before and after its lesson swipe.
const fullMoves = String(firstDefinition.moves)
const afterLesson = String(firstDefinition.moves - 1)

function tile(page: Page, row: number, col: number): Locator {
  return page.locator(`.mm-board button[data-row="${row}"][data-col="${col}"]`)
}

async function waitForIdleBoard(page: Page) {
  await expect(page.locator('.mm-board [role="grid"]')).toHaveAttribute('aria-busy', 'false')
}

async function openFirstBoard(page: Page) {
  await expect(page.locator(play)).toBeVisible()
  await page.locator(play).click()
  await expect(page.locator(`${game}, ${start}, ${firstLevel}`).first()).toBeVisible()
  if (await page.locator(firstLevel).isVisible()) await page.locator(firstLevel).click()
  if (await page.locator(start).isVisible()) await page.locator(start).click()
  await expect(page.locator(game)).toBeVisible()
  await waitForIdleBoard(page)
}

async function winFirstBoard(page: Page) {
  for (const [index, action] of firstProof.actions.entries()) {
    if (action.type !== 'swap' || !action.from || !action.to) throw new Error('Expected a swap-only first replay')
    await tile(page, action.from.row, action.from.col).tap()
    await tile(page, action.to.row, action.to.col).tap()
    if (index === firstProof.actions.length - 1) break
    await expect(page.getByTestId('moves')).toHaveText(String(firstDefinition.moves - index - 1))
    await waitForIdleBoard(page)
  }
  await expect(page.locator('#game-dialog[open]')).toBeVisible()
  await expect(page.getByTestId('score')).toHaveText(firstProof.score.toLocaleString('en-US'))
}

async function tapFirstMatch(page: Page) {
  await tile(page, 4, 3).tap()
  await tile(page, 3, 3).tap()
  await expect(page.getByTestId('moves')).toContainText(afterLesson)
  await waitForIdleBoard(page)
}

test('tap reverses an invalid swap and a legal swipe spends one move', async ({ page, context }) => {
  await page.goto('./')
  await openFirstBoard(page)
  await expect(page.getByTestId('moves')).toContainText(fullMoves)
  const original = await tile(page, 0, 0).getAttribute('aria-label')
  await tile(page, 0, 0).tap()
  await tile(page, 0, 1).tap()
  await waitForIdleBoard(page)
  await expect(page.getByTestId('moves')).toContainText(fullMoves)
  if (original !== null) await expect(tile(page, 0, 0)).toHaveAttribute('aria-label', original)

  const source = await tile(page, 4, 3).boundingBox()
  const destination = await tile(page, 3, 3).boundingBox()
  if (!source || !destination) throw new Error('Tutorial cells are outside the viewport')
  const center = ({ x, y, width, height }: typeof source) => ({ x: x + width / 2, y: y + height / 2 })
  const touch = await context.newCDPSession(page)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [center(source)] })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [center(destination)] })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(page.getByTestId('moves')).toContainText(afterLesson)
  await waitForIdleBoard(page)
  await expect(page.getByTestId('score')).toHaveText(/[1-9]/)
})

test('keyboard can swap a pair and resume gameplay after a pause', async ({ page }) => {
  await page.goto('./')
  await openFirstBoard(page)
  await tile(page, 4, 3).focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowUp')
  await expect(tile(page, 3, 3)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('moves')).toContainText(afterLesson)
  await waitForIdleBoard(page)

  await page.locator('[data-action="pause"]').click()
  await expect(page.locator('[data-action="resume"]')).toBeVisible()
  await page.locator('[data-action="resume"]').click()
  await waitForIdleBoard(page)
  await expect(page.getByTestId('moves')).toContainText(afterLesson)
})

test('an offline reload resumes the committed board and HUD', async ({ page, context }) => {
  await page.goto('./')
  await openFirstBoard(page)
  await tapFirstMatch(page)
  const score = await page.getByTestId('score').innerText()
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, { timeout: 25_000 })

  await context.setOffline(true)
  await page.reload()
  await openFirstBoard(page)
  await expect(page.getByTestId('moves')).toContainText(afterLesson)
  await expect(page.getByTestId('score')).toHaveText(score)
})

test('the home and playable board fit a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('./')
  await expect(page.locator(play)).toBeVisible()
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  await expect.poll(fits).toBe(true)
  await openFirstBoard(page)
  await expect.poll(fits).toBe(true)
  await expect(tile(page, 7, 7)).toBeVisible()
})

test('the first win unlocks level two and a replay leaves awarded Gold and Stars intact', async ({ page }) => {
  test.setTimeout(75_000)
  await page.goto('./')
  await openFirstBoard(page)
  await winFirstBoard(page)
  const gold = 500 + firstDefinition.gold
  await expect(page.locator('[data-wallet-gold]')).toHaveText(String(gold))
  await expect(page.locator('[data-wallet-stars]')).toHaveText(String(firstStars))

  await page.reload()
  await page.locator(worldMap).click()
  await expect(page.locator('[data-action="select-level"][data-value="2"]')).toBeEnabled()
  await page.locator(firstLevel).click()
  await page.locator(start).click()
  await expect(page.locator(game)).toBeVisible()
  await waitForIdleBoard(page)
  await winFirstBoard(page)
  await expect(page.locator('[data-wallet-gold]')).toHaveText(String(gold))
  await expect(page.locator('[data-wallet-stars]')).toHaveText(String(firstStars))
})

test('settings persist and a daily gift remains claimed after reload', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-05T13:00:00Z'))
  await page.goto('./')
  await page.locator('[data-action="settings"]').click()
  await expect(page.locator('[data-screen="settings"]')).toBeVisible()
  await page.getByLabel('Music', { exact: true }).uncheck()
  await page.reload()
  await page.locator('[data-action="settings"]').click()
  await expect(page.getByLabel('Music', { exact: true })).not.toBeChecked()
  await page.locator('[data-action="settings-back"]').click()

  const dailyNav = page.locator('[data-action="nav"][data-value="daily"]:visible')
  const gift = page.locator('[data-action="daily-gift"]')
  await dailyNav.click()
  await gift.click()
  await expect(page.locator('[data-wallet-gold]')).toHaveText(String(500 + DAILY_REWARD_GOLD))
  await page.reload()
  await dailyNav.click()
  await expect(gift).toBeDisabled()
  await expect(page.locator('[data-wallet-gold]')).toHaveText(String(500 + DAILY_REWARD_GOLD))
})

test.describe('animated gameplay', () => {
  test.use({ reducedMotion: 'no-preference' })

  test('a second swap is ignored while the first animates', async ({ page }) => {
    await page.goto('./')
    await openFirstBoard(page)
    await tile(page, 4, 3).tap()
    await tile(page, 3, 3).tap()
    await expect(page.locator('.mm-board [role="grid"]')).toHaveAttribute('aria-busy', 'true')
    await tile(page, 5, 4).dispatchEvent('click')
    await tile(page, 6, 4).dispatchEvent('click')
    await waitForIdleBoard(page)
    await expect(page.getByTestId('moves')).toHaveText(afterLesson)
  })
})
