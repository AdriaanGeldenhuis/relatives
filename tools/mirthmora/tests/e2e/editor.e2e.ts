import { expect, test } from '@playwright/test';
import { createServer } from 'vite';

test('the developer editor validates, exports, imports and playtests a board', async ({ page }) => {
  const server = await createServer({
    configFile: false,
    optimizeDeps: { include: ['phaser', 'three', '@capacitor/core', '@capacitor/haptics'] },
    server: { host: '127.0.0.1', port: 0, hmr: false },
  });
  try {
    await server.listen();
    const address = server.httpServer?.address();
    if (!address || typeof address === 'string') throw new Error('Unable to start the editor test server');
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
    await page.getByRole('button', { name: 'Level editor', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Level editor' })).toBeVisible();

    const validate = page.getByRole('button', { name: 'Validate', exact: true });
    await page.getByLabel('Move limit').fill('0');
    await validate.click();
    await expect(page.locator('[data-editor-status]')).toContainText('Use 1–200 moves');

    await page.getByLabel('Move limit').fill('19');
    await page.getByRole('button', { name: 'Row 1, column 1, seeded gem', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Playable cell', exact: true }).uncheck();
    await page.getByRole('button', { name: 'Export JSON', exact: true }).click();

    const input = page.getByRole('textbox', { name: 'Level JSON' });
    const json = await input.inputValue();
    expect(JSON.parse(json)).toMatchObject({
      moves: 19,
      mask: expect.arrayContaining([[false, true, true, true, true, true, true, true]]),
    });

    await input.fill('{');
    await page.getByRole('button', { name: 'Import JSON', exact: true }).click();
    await expect(page.locator('[data-editor-status]')).toContainText('Unable to import');

    await input.fill(json);
    await page.getByRole('button', { name: 'Import JSON', exact: true }).click();
    await expect(page.locator('[data-editor-status]')).toContainText('Level imported');
    await page.getByRole('button', { name: 'Playtest', exact: true }).click();
    await expect(page.locator('[data-board-ready="true"]')).toBeVisible();
    await expect(page.locator('.mm-board [role="grid"] button')).toHaveCount(63);
  } finally {
    await server.close();
  }
});
