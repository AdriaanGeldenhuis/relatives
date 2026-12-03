import { expect, test, type Page } from '@playwright/test';

const grid = (page: Page) => page.getByRole('grid', { name: 'MIRTHMORA puzzle board' });
const cell = (page: Page, row: number, col: number) => grid(page).locator(`button[data-row="${row}"][data-col="${col}"]`);

async function openAdventure(page: Page) {
  await page.goto('./');
  await page.locator('[data-action="play"]').click();
  await expect(grid(page)).toHaveAttribute('aria-busy', 'false');
}

async function openingMatch(page: Page) {
  await cell(page, 4, 3).tap();
  await cell(page, 3, 3).tap();
}

test('turn playback updates the goals while the save is pending and holds input until it commits', async ({ page }) => {
  await openAdventure(page);
  await page.evaluate(() => {
    const prototype = IDBTransaction.prototype;
    const complete = Object.getOwnPropertyDescriptor(prototype, 'oncomplete')!;
    Object.defineProperty(prototype, 'oncomplete', {
      ...complete,
      set(this: IDBTransaction, callback: (event: Event) => void) {
        Object.defineProperty(prototype, 'oncomplete', complete);
        complete.set!.call(this, (event: Event) => {
          document.body.addEventListener('release-test-save', () => callback.call(this, event), { once: true });
          document.body.dataset.testSaveHeld = 'true';
        });
      },
    });
  });

  await openingMatch(page);
  await expect(page.locator('body')).toHaveAttribute('data-test-save-held', 'true');
  await expect(page.getByTestId('moves')).toHaveText('13');
  await expect(page.getByTestId('score')).not.toHaveText('0');
  await expect(page.getByTestId('objectives')).not.toContainText('0 of');
  await expect(grid(page)).toHaveAttribute('aria-busy', 'true');
  await page.evaluate(() => document.body.dispatchEvent(new Event('release-test-save')));
  await expect(grid(page)).toHaveAttribute('aria-busy', 'false');
});

test('a failed save restores the checkpoint and permits a retry', async ({ page }) => {
  await openAdventure(page);
  const original = await cell(page, 4, 3).getAttribute('aria-label');
  if (!original) throw new Error('The tutorial gem has no accessible label.');
  await page.evaluate(() => {
    const prototype = IDBObjectStore.prototype;
    const put = prototype.put;
    prototype.put = function (value: unknown, key?: IDBValidKey) {
      if (key === 'primary') {
        prototype.put = put;
        throw new DOMException('Test save was interrupted.', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
  });

  await openingMatch(page);
  await expect(page.getByText('Test save was interrupted.', { exact: true })).toBeVisible();
  await expect(grid(page)).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByTestId('moves')).toHaveText('14');
  await expect(page.getByTestId('score')).toHaveText('0');
  await expect(cell(page, 4, 3)).toHaveAttribute('aria-label', original);

  await openingMatch(page);
  await expect(page.getByTestId('moves')).toHaveText('13');
  await expect(grid(page)).toHaveAttribute('aria-busy', 'false');
});

test('the Relatives route installs a scoped worker and resumes a turn offline', async ({ page, context }) => {
  test.skip(process.env.MIRTHMORA_RELATIVES !== '1', 'Run with MIRTHMORA_RELATIVES=1 to verify the production route.');
  await openAdventure(page);
  await expect(page).toHaveURL(/\/games\/mirthmora\/$/);
  await openingMatch(page);
  await expect(grid(page)).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByTestId('moves')).toHaveText('13');
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  const registration = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(new URL(registration).pathname).toBe('/games/mirthmora/');
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('link', { name: 'Family Arcade' })).toHaveAttribute('href', '/games/');
  await page.locator('[data-action="play"]').click();
  await expect(page.getByTestId('moves')).toHaveText('13');
});
