import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const homePlay = '[data-screen="home"] .story-actions [data-action="play"]';
const tip = '[data-special-tip] .special-tip';
const tipText = '[data-special-tip] [data-special-tip-text]';
const seenKey = 'mirthmora.seenSpecialTips';

const cell = (page: Page, row: number, col: number) => page.locator(`.mm-board button[data-row="${row}"][data-col="${col}"]`);
const idle = (page: Page) => expect(page.locator('.mm-board [role="grid"]')).toHaveAttribute('aria-busy', 'false');

async function play(page: Page): Promise<void> {
  await page.locator(homePlay).click();
  await idle(page);
}

async function swipe(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  await cell(page, ...from).tap();
  await cell(page, ...to).tap();
  await idle(page);
}

const animationNames = (page: Page) => page.locator('[data-special-card] .mm-mini *').evaluateAll(nodes =>
  [...new Set(nodes.map(node => getComputedStyle(node).animationName))]);

test('How to Play shows one mini-board card per special and a still frame for reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('./');
  await play(page);
  await page.getByRole('button', { name: 'How to Play' }).click();
  const dialog = page.getByRole('dialog', { name: 'How to Play' });
  await expect(dialog).toBeVisible();
  const cards = dialog.locator('[data-special-card]');
  await expect(cards).toHaveCount(5);
  await expect(cards.locator('strong')).toHaveText(['Arrow', 'Bomb', 'Butterfly', 'Rainbow Orb', 'Mix two specials']);
  await expect(cards.first()).toContainText('4 in a line makes an Arrow.');
  await expect(cards.nth(4)).toContainText('Swipe two specials together for a giant combo!');
  await expect(dialog.getByText('Make a match', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Turn gravity', { exact: true })).toBeAttached();
  for (const board of await cards.locator('.mm-mini').all()) await expect(board).toHaveAttribute('aria-hidden', 'true');

  // The test browser asks for reduced motion, so every mini-board holds one still frame.
  await expect(dialog.locator('.play-guide--still')).toHaveCount(1);
  expect(await animationNames(page)).toEqual(['none']);

  // The narrow dialog scrolls down to the last card without any sideways overflow.
  const fits = await page.evaluate(() => {
    const box = document.querySelector('#game-dialog')!;
    return { scrolls: box.scrollHeight > box.clientHeight, sideways: box.scrollWidth > box.clientWidth, page: document.documentElement.scrollWidth > innerWidth };
  });
  expect(fits).toEqual({ scrolls: true, sideways: false, page: false });
  await cards.last().scrollIntoViewIfNeeded();
  await expect(cards.last()).toBeInViewport();
  await page.getByRole('button', { name: 'Back to the board' }).click();
  await expect(dialog).toBeHidden();
});

test.describe('with motion allowed', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('the How to Play mini-boards loop', async ({ page }) => {
    await page.goto('./');
    await play(page);
    await page.getByRole('button', { name: 'How to Play' }).click();
    const dialog = page.getByRole('dialog', { name: 'How to Play' });
    await expect(dialog.locator('[data-special-card]')).toHaveCount(5);
    await expect(dialog.locator('.play-guide--still')).toHaveCount(0);
    expect((await animationNames(page)).filter(name => name !== 'none').length).toBeGreaterThan(5);
  });
});

test('Lumi names a new special once, without moving the board, and remembers it after a reload', async ({ page }) => {
  test.setTimeout(75_000);
  await page.goto('./');
  await play(page);
  const frame = page.locator('.board-frame');
  const before = await frame.boundingBox();

  // Level 1's lesson move makes a Bomb. Lumi's lesson still has the floor, so the tip waits.
  await swipe(page, [4, 3], [3, 3]);
  await expect(page.locator('[data-lumi-message]')).toContainText('Those Ruby Hearts counted');
  await expect(page.locator(tip)).toHaveCount(0);

  await swipe(page, [5, 4], [6, 4]);
  await expect(page.locator(tipText)).toHaveText('A Bomb! Swipe it to blast everything around it.');
  const layer = page.locator('[data-special-tip]');
  await expect(layer).toHaveAttribute('aria-live', 'polite');
  await expect(layer).toHaveCSS('pointer-events', 'none');
  await expect(layer).toHaveCSS('position', 'absolute');
  expect(await frame.boundingBox()).toEqual(before);
  expect(JSON.parse(await page.evaluate(key => localStorage.getItem(key), seenKey) ?? '[]')).toContain('bomb');

  // The tip never blocks the board: the cell under it still takes the next swipe, which hides it.
  await swipe(page, [4, 1], [4, 2]);
  await expect(page.locator(tip)).toHaveCount(0);
  await expect(page.getByTestId('moves')).toHaveText('11');

  // After a reload the Bomb on the board, and a second Bomb made on a fresh start, get no tip.
  await page.reload();
  await play(page);
  await expect(page.locator('.mm-board button[data-special="bomb"]')).toHaveCount(1);
  await page.waitForTimeout(500);
  await expect(page.locator(tip)).toHaveCount(0);
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('button', { name: 'Restart level' }).click();
  await idle(page);
  await page.getByRole('button', { name: 'Skip demonstration' }).click();
  await swipe(page, [4, 3], [3, 3]);
  await expect(page.locator('.mm-board button[data-special="bomb"]')).toHaveCount(1);
  await expect(page.locator('[data-lumi-message]')).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(page.locator(tip)).toHaveCount(0);
});

test('level two teaches the Arrow and its goal chip shows the special', async ({ page }) => {
  test.setTimeout(75_000);
  await page.goto('./');
  await play(page);
  const lesson: [number, number][][] = [[[4, 3], [3, 3]], [[5, 4], [6, 4]], [[4, 1], [4, 2]]];
  for (const [from, to] of lesson) await swipe(page, from!, to!);
  await cell(page, 4, 3).tap();
  await cell(page, 5, 3).tap();
  await page.locator('[data-action="next-level"][data-value="2"]').click();
  await idle(page);
  await expect(page.locator('[data-lumi-message]')).toContainText('Four stars in a line make an Arrow! Swipe an Arrow to break its whole line.');
  const chip = page.locator('[data-objectives] .objective-card').filter({ has: page.locator('.objective-orb[data-special="lightning"]') });
  await expect(chip).toHaveCount(1);
  await expect(chip).toContainText('Fire Arrows, 0 of 1');
  await expect(chip.locator('.objective-orb svg')).toHaveCount(1);
});
