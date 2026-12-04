import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type campaignFile from '../../src/levels/campaign.json';
import type frozenFile from '../../src/levels/frozen.json';
import type oceanFile from '../../src/levels/ocean.json';
import type stormFile from '../../src/levels/stormspire.json';
import type worldFile from '../../src/levels/world.json';
import type replayFile from '../../tools/level-winning-replays.json';

const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T;
const campaign = read<typeof campaignFile>('../../src/levels/campaign.json');
const forest = read<typeof worldFile>('../../src/levels/world.json');
const frozen = read<typeof frozenFile>('../../src/levels/frozen.json');
const ocean = read<typeof oceanFile>('../../src/levels/ocean.json');
const storm = read<typeof stormFile>('../../src/levels/stormspire.json');
const worlds = [forest, frozen, ocean, storm];
const levels = [...campaign.levels, ...frozen.levels, ...ocean.levels, ...storm.levels];
const landmarks = worlds.flatMap(world => world.landmarks);
const { replays } = read<typeof replayFile>('../../tools/level-winning-replays.json');

function action(page: Page, name: string, value?: string | number): Locator {
  return page.locator(`[data-action="${name}"]${value === undefined ? '' : `[data-value="${value}"]`}:visible`);
}

interface CellPosition { row: number; col: number }

async function activateSwap(page: Page, from: CellPosition, to: CellPosition): Promise<void> {
  await page.evaluate(({ from, to }) => {
    const cell = ({ row, col }: CellPosition) => document.querySelector<HTMLButtonElement>(
      `.mm-board button[data-row="${row}"][data-col="${col}"]`,
    );
    const first = cell(from);
    const second = cell(to);
    if (!first || !second) throw new Error(`Replay swap lies outside the current board: ${JSON.stringify({ from, to })}`);
    first.click();
    second.click();
  }, { from, to });
}

async function settled(page: Page, moves: number): Promise<void> {
  await expect(page.getByTestId('moves')).toHaveText(String(moves));
  await expect(page.locator('.mm-board [role="grid"]')).toHaveAttribute('aria-busy', 'false');
}

async function queueShift(page: Page, direction: string): Promise<void> {
  const preview = page.locator('.realm-energy');
  if (await preview.textContent() === `${direction} armed`) return;
  const guided = action(page, 'shift-direction', direction);
  if (await guided.isVisible()) await guided.click();
  else {
    await action(page, 'realm').click();
    await action(page, 'shift-direction', direction).click();
  }
  await expect(page.locator('#game-dialog[open]')).toBeHidden();
  await expect(preview).toHaveText(`${direction} armed`);
}

async function expectRestoredWorlds(page: Page): Promise<void> {
  for (const world of worlds) {
    await action(page, 'world', world.id).click();
    await expect(page.locator('.world-marker[data-restored="true"]')).toHaveCount(world.landmarks.length);
  }
}

test('every campaign board can be won offline and unlocks its milestone', async ({ page, context }) => {
  test.skip(process.env.MIRTHMORA_FULL_CAMPAIGN !== '1', 'Run with MIRTHMORA_FULL_CAMPAIGN=1 for the long browser campaign replay.');
  test.setTimeout(900_000);

  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  await page.goto('./');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 25_000 });
  await context.setOffline(true);
  await page.locator('[data-screen="home"] .story-actions [data-action="play"]').click();
  if (await action(page, 'start-level').isVisible()) await action(page, 'start-level').click();

  let totalGold = 500;
  let spendableStars = 0;
  for (const [index, replay] of replays.entries()) {
    const level = levels[index]!;
    const next = levels[index + 1];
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
        await activateSwap(page, move.from, move.to);
        movesRemaining--;
        if (actionIndex !== replay.actions.length - 1) await settled(page, movesRemaining);
      }
      await expect(page.locator('#dialog-title')).toHaveText('Level complete');
      await expect(page.getByTestId('score')).toHaveText(replay.score.toLocaleString('en-US'));
      // A won board's HUD shows 0 moves (the finale launches every move left); the replay's movesLeft stays in the snapshot.
      await expect(page.getByTestId('moves')).toHaveText('0');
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
        await page.getByRole('button', { name: 'Done', exact: true }).click();
        await expect(page.locator(`.world-marker[data-value="${landmark.id}"]`)).toHaveAttribute('data-restored', 'true');
        spendableStars -= landmark.cost;
        await expect(page.locator('[data-wallet-stars]')).toHaveText(String(spendableStars));
      });
      if (next) {
        if (next.worldId !== level.worldId) await action(page, 'world', next.worldId).click();
        await action(page, 'select-level', next.number).click();
        await action(page, 'start-level').click();
      }
    } else if (next) {
      await action(page, 'next-level', next.number).click();
    }
  }

  await expectRestoredWorlds(page);
  await action(page, 'nav', 'expeditions').first().click();
  await expect(page.locator('[data-action="select-route"]:enabled')).toHaveCount(25);
  await expect(page.locator('[data-wallet-gold]')).toHaveText(totalGold.toLocaleString('en-US'));
  await page.reload();
  await page.locator('[data-screen="home"] .story-actions [data-action="nav"][data-value="map"]').click();
  await expectRestoredWorlds(page);
  expect(pageErrors).toEqual([]);
});
