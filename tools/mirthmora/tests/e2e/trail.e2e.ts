import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const openTrail = '[data-screen="home"] [data-action="nav"][data-value="trail"]'
const board = '[data-screen="game"] .mm-board'

async function openSavedTrail(page: Page): Promise<void> {
  await page.locator(openTrail).click()
  await expect(page.getByRole('heading', { name: 'Endless Trail' })).toBeVisible()
}

async function match(page: Page, firstRow: number, secondRow: number): Promise<void> {
  await page.locator(`${board} button[data-row="${firstRow}"][data-col="1"]`).tap()
  await page.locator(`${board} button[data-row="${secondRow}"][data-col="1"]`).tap()
}

test('chooses a Trail board and resumes offline both within and between stages', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('./')
  await expect(page.locator('[data-screen="home"]')).toBeVisible()
  await expect(page.locator(openTrail)).toHaveCount(0)
  // Seed only the unlock. The Trail journey, board checkpoints, and result all go through the player UI.
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('mirthmora')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('player', 'readwrite')
      const store = tx.objectStore('player')
      const read = store.get('primary')
      read.onsuccess = () => store.put({ ...read.result, unlockedLevel: 11 }, 'primary')
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }))
  await page.reload()
  await openSavedTrail(page)
  await page.evaluate(() => {
    // Seed zero offers Wren Song, a compact two-move proof that exercises an in-progress checkpoint.
    Object.defineProperty(crypto, 'getRandomValues', { value: (values: Uint32Array) => {
      values[0] = 0
      return values
    } })
  })
  await page.getByRole('button', { name: 'Start Endless Trail' }).click()
  await expect(page.getByTestId('trail-stage')).toHaveText('Stage 1')
  await expect(page.getByTestId('trail-board')).toHaveCount(2)
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  const wrenSong = page.getByTestId('trail-board').filter({ has: page.getByRole('heading', { name: 'Wren Song' }) })
  await expect(wrenSong).toContainText('11 moves')
  await expect(wrenSong).toContainText('500')
  await wrenSong.locator('[data-action="trail-choose"]').click()
  await expect(page.locator(`${board} [role="grid"]`)).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('[data-action="booster"]')).toHaveCount(0)
  await match(page, 0, 1)
  await expect(page.getByTestId('moves')).toHaveText('10')
  await expect(page.getByTestId('score')).toHaveText('150')
  await expect(page.locator(`${board} [role="grid"]`)).toHaveAttribute('aria-busy', 'false')

  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
  await context.setOffline(true)
  await page.reload()
  await openSavedTrail(page)
  await expect(page.getByTestId('trail-board')).toHaveCount(1)
  await expect(page.getByTestId('trail-board')).toContainText('10 moves left')
  await page.getByRole('button', { name: 'Resume board' }).click()
  await expect(page.locator(`${board} [role="grid"]`)).toHaveAttribute('aria-busy', 'false')
  await expect(page.getByTestId('score')).toHaveText('150')
  await match(page, 2, 3)
  await expect(page.getByRole('heading', { name: 'Stage 1 cleared' })).toBeVisible()
  await page.getByRole('button', { name: 'Choose next board' }).click()
  await expect(page.getByTestId('trail-stage')).toHaveText('Stage 2')
  const nextChoices = await page.locator('[data-action="trail-choose"]').evaluateAll(options => options.map(choice => choice.getAttribute('data-value')))
  expect(nextChoices).toHaveLength(2)
  expect(nextChoices).not.toContain('trail-v1-wren-song')

  await page.reload()
  await openSavedTrail(page)
  await expect(page.getByTestId('trail-stage')).toHaveText('Stage 2')
  for (const [index, id] of nextChoices.entries()) {
    await expect(page.locator('[data-action="trail-choose"]').nth(index)).toHaveAttribute('data-value', id!)
  }
})
