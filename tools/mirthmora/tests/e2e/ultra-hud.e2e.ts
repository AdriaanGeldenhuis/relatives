import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type replayFile from '../../tools/level-winning-replays.json';

const { replays }: typeof replayFile = JSON.parse(readFileSync(new URL('../../tools/level-winning-replays.json', import.meta.url), 'utf8'));

const homePlay = '[data-screen="home"] .story-actions [data-action="play"]';
const goal = '[data-objectives] .objective-card';
const hint = '[data-input-note]';

const cell = (page: Page, row: number, col: number) => page.locator(`.mm-board button[data-row="${row}"][data-col="${col}"]`);
const idle = (page: Page) => expect(page.locator('.mm-board [role="grid"]')).toHaveAttribute('aria-busy', 'false');

async function play(page: Page): Promise<void> {
  await page.locator(homePlay).click();
  await idle(page);
}

async function winIntro(page: Page, level: number): Promise<void> {
  const proof = replays.find(replay => replay.levelId === `forest-0${level}`);
  if (!proof) throw new Error(`Missing replay for level ${level}`);
  for (const [index, action] of proof.actions.entries()) {
    if (action.type !== 'swap' || !action.from || !action.to) throw new Error('Expected a tutorial swap.');
    await cell(page, action.from.row, action.from.col).tap();
    await cell(page, action.to.row, action.to.col).tap();
    if (index < proof.actions.length - 1) await idle(page);
  }
  await page.locator(`[data-action="next-level"][data-value="${level + 1}"]`).click();
  await idle(page);
}

test('Lumi demonstrates a match and the goal explains progress', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('./');
  await expect(page.getByText('Level 1 · A Spark in the Dark', { exact: true })).toBeVisible();
  await play(page);
  const progress = page.locator(`${goal} .progress-counter`);
  await expect(page.locator(goal)).toContainText('Collect Ruby Hearts');
  await expect(progress).toContainText('0 of 11');
  await expect(page.locator('[data-lumi-message]')).toContainText('Swipe this Ruby Heart up, or tap these two gems.');
  const target = cell(page, 4, 3);
  const box = await target.boundingBox();
  expect(box?.y ?? Infinity).toBeLessThan(568);
  await target.tap();
  await cell(page, 3, 3).tap();
  await idle(page);
  await expect(page.getByTestId('moves')).toHaveText('11');
  await expect(progress).not.toContainText('0 of 11');
  await expect(page.locator('[data-lumi-message]')).toContainText('Those Ruby Hearts counted');
});

test('hint and help explain a move and an invalid swap preserves the board', async ({ page }) => {
  await page.goto('./');
  await play(page);
  await page.getByRole('button', { name: 'Skip demonstration' }).click();
  await expect(page.locator('[data-lumi-message]')).toHaveCount(0);
  const original = await cell(page, 0, 0).getAttribute('aria-label');
  await cell(page, 0, 0).tap();
  await cell(page, 0, 1).tap();
  await expect(page.locator(hint)).toContainText('Match three of the same gem.');
  await expect(page.getByTestId('moves')).toHaveText('12');
  await expect(cell(page, 0, 0)).toHaveAttribute('aria-label', original!);

  await page.getByRole('button', { name: 'Hint', exact: true }).click();
  await expect(page.locator(hint)).toHaveText(/Move the .+ (up|down|left|right) to .+/);
  await expect(page.getByTestId('moves')).toHaveText('12');
  await expect(page.getByTestId('score')).toHaveText('0');
  await page.getByRole('button', { name: 'How to Play' }).click();
  await expect(page.getByRole('dialog', { name: 'How to Play' })).toBeVisible();
  await expect(page.getByText(/choose a direction/i)).toBeVisible();
  await page.getByRole('button', { name: 'Back to the board' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByTestId('moves')).toHaveText('12');
});

test('the first Shift asks the player to arm Right and reload resumes the lesson', async ({ page }) => {
  test.setTimeout(75_000);
  await page.goto('./');
  await play(page);
  await winIntro(page, 1);
  await winIntro(page, 2);
  const direction = page.locator('[data-fall-direction]');
  await expect(direction).toContainText('Current falls down');
  await expect(direction).toContainText('1 marked exit');
  await expect(page.locator(goal).first()).toContainText('Lantern Sprite');
  const arm = page.getByRole('button', { name: 'Arm Right' });
  await expect(arm).toBeVisible();
  await arm.click();
  await expect(direction).toContainText('Next match falls right');
  await expect(page.locator('[data-lumi-message]')).toContainText('The creature will slide right');
  await expect(page.getByTestId('moves')).toHaveText('13');

  await page.reload();
  await play(page);
  await expect(arm).toBeHidden();
  await expect(direction).toContainText('Next match falls right');
  await cell(page, 5, 7).tap();
  await cell(page, 4, 7).tap();
  await expect(page.getByRole('dialog', { name: 'Level complete' })).toBeVisible();
  await expect(page.locator(goal).first()).toHaveAttribute('data-complete', 'true');
});
