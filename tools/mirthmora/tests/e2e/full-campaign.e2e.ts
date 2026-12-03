import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type campaignFile from '../../src/levels/campaign.json';
import type worldFile from '../../src/levels/world.json';
import type replayFile from '../../tools/level-winning-replays.json';

const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T;
const { levels } = read<typeof campaignFile>('../../src/levels/campaign.json');
const { landmarks } = read<typeof worldFile>('../../src/levels/world.json');
const { replays } = read<typeof replayFile>('../../tools/level-winning-replays.json');

function action(page: Page, name: string, value?: string | number): Locator {
  return page.locator(`[data-action="${name}"]${value === undefined ? '' : `[data-value="${value}"]`}:visible`);
}

function cell(page: Page, position: { row: number; col: number }): Locator {
  return page.locator(`.mm-board button[data-row="${position.row}"][data-col="${position.col}"]`);
}

async function settled(page: Page, moves: number): Promise<void> {
  await expect(page.getByTestId('moves')).toHaveText(String(moves));
  await expect(page.locator('.mm-board [role="grid"]')).toHaveAttribute('aria-busy', 'false');
}

async function queueShift(page: Page, direction: string): Promise<void> {
  const preview = page.locator('.realm-energy');
  if (await preview.textContent() === direction.toUpperCase()) return;
  await action(page, 'realm').click();
  await action(page, 'shift-direction', direction).click();
  await expect(page.locator('#game-dialog[open]')).toBeHidden();
  await expect(preview).toHaveText(direction.toUpperCase());
}

test('every campaign board can be won offline and unlocks its milestone', async ({ page, context }) => {
  test.skip(process.env.MIRTHMORA_FULL_CAMPAIGN !== '1', 'Run with MIRTHMORA_FULL_CAMPAIGN=1 for the long browser campaign replay.');
  test.setTimeout(600_000);

  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 25_000 });
  await context.setOffline(true);
  await page.locator('[data-screen="home"] .story-actions [data-action="play"]').click();
  if (await action(page, 'start-level').isVisible()) await action(page, 'start-level').click();

  let totalGold = 500;
  let spendableStars = 0;
  for (const [index, replay] of replays.entries()) {
    const level = levels[index]!;
    expect(level.id).toBe(replay.levelId);
    await test.step(`Win ${level.name}`, async () => {
      await settled(page, level.moves);
      let movesRemaining = level.moves;
      for (const [actionIndex, move] of replay.actions.entries()) {
        if (move.type === 'queue-shift' && move.direction) {
          await queueShift(page, move.direction);
          continue;
        }
        if (move.type !== 'swap' || !move.from || !move.to) throw new Error('Expected a seeded swap.');
        await cell(page, move.from).tap();
        await cell(page, move.to).tap();
        movesRemaining--;
        if (actionIndex !== replay.actions.length - 1) await settled(page, movesRemaining);
      }
      await expect(page.locator('#dialog-title')).toHaveText('Level complete');
      await expect(page.getByTestId('score')).toHaveText(replay.score.toLocaleString('en-US'));
      await expect(page.getByTestId('moves')).toHaveText(String(replay.movesLeft));
      totalGold += level.gold;
      spendableStars += replay.score >= level.starThresholds[2]! ? 3 : replay.score >= level.starThresholds[1]! ? 2 : 1;
      await expect(page.locator('[data-wallet-gold]')).toHaveText(totalGold.toLocaleString('en-US'));
      await expect(page.locator('[data-wallet-stars]')).toHaveText(String(spendableStars));
    });

    const landmark = landmarks.find(site => site.level === level.number);
    if (landmark) {
      await test.step(`Restore ${landmark.name}`, async () => {
        await action(page, 'victory-restore', landmark.id).click();
        await action(page, 'restore').click();
        await expect(page.locator(`.world-marker[data-value="${landmark.id}"]`)).toHaveAttribute('data-restored', 'true');
        spendableStars -= landmark.cost;
        await expect(page.locator('[data-wallet-stars]')).toHaveText(String(spendableStars));
      });
      if (index < replays.length - 1) {
        await action(page, 'select-level', index + 2).click();
        await action(page, 'start-level').click();
      }
    } else if (index < replays.length - 1) {
      await action(page, 'next-level', index + 2).click();
    }
  }

  await expect(page.locator('.world-marker[data-restored="true"]')).toHaveCount(landmarks.length);
  await action(page, 'nav', 'expeditions').first().click();
  await expect(page.locator('[data-action="select-route"]:enabled')).toHaveCount(25);
  await expect(page.locator('[data-wallet-gold]')).toHaveText(totalGold.toLocaleString('en-US'));
  await page.reload();
  await page.locator('[data-screen="home"] .story-actions [data-action="nav"][data-value="map"]').click();
  await expect(page.locator('.world-marker[data-restored="true"]')).toHaveCount(landmarks.length);
  expect(pageErrors).toEqual([]);
});
