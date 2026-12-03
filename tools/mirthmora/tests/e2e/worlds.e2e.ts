import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createPlayerProfile } from '../../src/storage/schema';

const mapButton = '[data-screen="home"] .story-actions [data-action="nav"][data-value="map"]';
const frozen = '[data-action="world"][data-value="frozen-kingdom"]';
const ocean = '[data-action="world"][data-value="ocean-of-secrets"]';

async function moveProfileTo(page: Page, unlockedLevel: number) {
  const profile = createPlayerProfile();
  profile.unlockedLevel = unlockedLevel;
  profile.stars = profile.lifetimeStars = 30;
  profile.settings.quality = 'low';
  await page.evaluate(profile => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('mirthmora', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('player', 'readwrite');
      transaction.objectStore('player').put(profile, 'primary');
      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onabort = () => {
        db.close();
        reject(transaction.error);
      };
    };
  }), profile);
  await page.reload();
  await page.locator(mapButton).click();
}

test('worlds unlock in campaign order and landmark artwork works offline', async ({ page, context }) => {
  await page.goto('./');
  await page.locator(mapButton).click();
  await expect(page.locator(frozen)).toBeDisabled();
  await expect(page.locator(ocean)).toBeDisabled();
  await moveProfileTo(page, 31);
  await expect(page.locator(frozen)).toBeEnabled();
  await expect(page.locator(ocean)).toBeDisabled();
  await expect(page.locator('.adventure-page')).toHaveAttribute('data-world', 'frozen-kingdom');
  await expect(page.locator('.world-map')).toHaveAttribute('style', /frozen\.webp/);

  await moveProfileTo(page, 76);
  await expect(page.locator(ocean)).toBeEnabled();
  await expect(page.locator('.world-map')).toHaveAttribute('style', /ocean\.webp/);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, { timeout: 25_000 });
  await context.setOffline(true);
  await page.locator('[data-action="landmark"][data-value="pearl-garden"]').click();
  const dormant = page.getByRole('img', { name: 'Pearl Garden before restoration' });
  await expect(dormant).toBeVisible();
  await expect.poll(() => dormant.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await page.locator('[data-action="restore"]').click();
  const restored = page.getByRole('img', { name: 'Pearl Garden after restoration' });
  await expect(restored).toBeVisible();
  await expect.poll(() => restored.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator('.world-map-caption')).toHaveText('1 / 3 landmarks restored');
  await expect(page.locator('[data-wallet-stars]')).toHaveText('27');
});
