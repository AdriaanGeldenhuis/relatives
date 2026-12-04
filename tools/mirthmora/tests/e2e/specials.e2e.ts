import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { BoardEngine } from '../../src/core/BoardEngine';
import type { ActionResult, BoardEvent, BoardSnapshot, LevelDefinition, Position } from '../../src/core/types';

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

const { levels } = JSON.parse(readFileSync(new URL('../../src/levels/campaign.json', import.meta.url), 'utf8')) as { levels: LevelDefinition[] };
const at = ([row, col]: [number, number]): Position => ({ row, col });

/** Plays swaps on the engine, as the page will, to know what each one must do. */
function replay(levelId: string, swaps: [number, number][][]): ActionResult[] {
  const engine = new BoardEngine(levels.find(level => level.id === levelId)!);
  return swaps.map(([from, to]) => engine.dispatch({ type: 'swap', from: at(from!), to: at(to!) }));
}

const cleared = (events: BoardEvent[]) => events.flatMap(event => event.type === 'clear' ? [event] : [])[0]!.tiles
  .map(({ at: { row, col } }) => `${row},${col}`).sort();
const area = (rows: number[], cols: number[]) => rows.flatMap(row => cols.map(col => `${row},${col}`)).sort();
const span = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

/** Every playable cell as the page shows it (gem colour and special), to compare with the engine's board. */
const shownBoard = (page: Page) => page.locator('.mm-board button[data-row][data-col]').evaluateAll(buttons => buttons
  .map(button => { const { row, col, piece, special } = (button as HTMLElement).dataset; return `${row},${col} ${piece} ${special}`; }).sort());
const engineBoard = (snapshot: BoardSnapshot) => snapshot.board.flatMap((line, row) => line.map((tile, col) =>
  `${row},${col} ${tile?.kind === 'gem' ? tile.color : tile?.kind ?? ''} ${tile?.kind === 'gem' ? tile.special ?? '' : ''}`)).sort();

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  return errors;
}

const seenTips = async (page: Page): Promise<string[]> => JSON.parse(await page.evaluate(key => localStorage.getItem(key), seenKey) ?? '[]') as string[];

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
  // Each still frame also shows what its special reaches, the Bomb's dashed 5 x 5 area included.
  const reach = await cards.evaluateAll(list => list.map(card => Math.max(0, ...[...card.querySelectorAll('.mm-streak, .mm-area, .mm-beam')]
    .map(node => getComputedStyle(node).display === 'none' ? 0 : Number(getComputedStyle(node).opacity)))));
  expect(reach.every(opacity => opacity > 0.5), JSON.stringify(reach)).toBe(true);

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

test('Lumi names each new special once, without moving the board, and remembers it after a reload', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('./');
  await play(page);
  const frame = page.locator('.board-frame');
  const levelOne = await frame.boundingBox();

  // Level 1's lesson move makes a Bomb. Lumi's lesson has the floor, so she names the Bomb there and no tip appears.
  await swipe(page, [4, 3], [3, 3]);
  await expect(page.locator('[data-lumi-message]')).toContainText('you made a Bomb! Swipe it to blast everything around it.');
  await expect(page.locator(tip)).toHaveCount(0);
  // The empty tip layer stays rendered, so its live region is in the accessibility tree before a tip arrives.
  await expect(page.locator('[data-special-tip]')).toHaveCSS('display', 'block');
  expect(await seenTips(page)).toContain('bomb');
  expect(await frame.boundingBox()).toEqual(levelOne);

  // Swiping the gem beside it pulls the Bomb over, fires it and wins level 1.
  await cell(page, 3, 2).tap();
  await cell(page, 3, 3).tap();
  await page.locator('[data-action="next-level"][data-value="2"]').click();
  await idle(page);
  const before = await frame.boundingBox();

  // Level 2's lesson teaches the Arrow. Its lesson move leaves two Arrows side by side, so Lumi's first tip is the combo.
  await swipe(page, [3, 4], [2, 4]);
  await expect(page.locator(tipText)).toHaveText('Swipe two specials together for a giant combo!');
  const layer = page.locator('[data-special-tip]');
  await expect(layer).toHaveAttribute('aria-live', 'polite');
  await expect(layer).toHaveCSS('pointer-events', 'none');
  await expect(layer).toHaveCSS('position', 'absolute');
  expect(await frame.boundingBox()).toEqual(before);
  expect(await seenTips(page)).toEqual(expect.arrayContaining(['bomb', 'lightning-row', 'lightning-column', 'combo']));

  // The tip never blocks the board: the cell under its bubble still takes the next swipe, which hides it.
  const bubble = (await page.locator('.special-tip__bubble').boundingBox())!;
  const under = (await cell(page, 5, 3).boundingBox())!;
  expect(under.y + under.height / 2).toBeGreaterThan(bubble.y);
  expect(under.y + under.height / 2).toBeLessThan(bubble.y + bubble.height);
  await swipe(page, [5, 3], [5, 4]);
  await expect(page.locator(tip)).toHaveCount(0);
  await expect(page.getByTestId('moves')).toHaveText('16');

  // After a reload the two Arrows still sit side by side, and a fresh start makes another Arrow: no tip either time.
  await page.reload();
  await play(page);
  await expect(page.locator('.mm-board button[data-special^="lightning"]')).toHaveCount(3);
  await page.waitForTimeout(1200);
  await expect(page.locator(tip)).toHaveCount(0);
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('button', { name: 'Restart level' }).click();
  await idle(page);
  await page.getByRole('button', { name: 'Skip demonstration' }).click();
  await swipe(page, [3, 4], [2, 4]);
  await expect(page.locator('.mm-board button[data-special="lightning-row"]')).toHaveCount(2);
  await expect(page.locator('[data-lumi-message]')).toHaveCount(0);
  await page.waitForTimeout(1200);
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

test('swiping a Bomb into a gem that makes no match fires it from its new cell for one move', async ({ page }) => {
  test.setTimeout(75_000);
  const errors = watchErrors(page);
  // Level 1's lesson move makes a Bomb at row 4, column 4; swiping it up into an Amethyst makes no match.
  const [, fired] = replay('forest-01', [[[4, 3], [3, 3]], [[3, 3], [2, 3]]]);
  expect(fired!.events.find(event => event.type === 'swap')).toMatchObject({ valid: true });
  expect(fired!.events.find(event => event.type === 'effect')).toMatchObject({ special: 'bomb', at: { row: 2, col: 3 } });
  expect(cleared(fired!.events)).toEqual(area(span(0, 4), span(1, 5)));

  await page.goto('./');
  await play(page);
  await swipe(page, [4, 3], [3, 3]);
  await expect(cell(page, 3, 3)).toHaveAttribute('data-special', 'bomb');
  await expect(page.getByTestId('moves')).toHaveText('13');
  await swipe(page, [3, 3], [2, 3]);
  await expect(page.getByTestId('moves')).toHaveText('12');
  await expect(page.locator('[data-input-note]')).toHaveText('');
  await expect(page.locator('.mm-board button[data-special="bomb"]')).toHaveCount(0);
  expect(await shownBoard(page)).toEqual(engineBoard(fired!.snapshot));
  await expect(page.locator('[data-objectives] .objective-card')).toContainText('Collect Ruby Hearts, 8 of 9');
  expect(errors).toEqual([]);
});

test('swiping an Arrow down clears its new row, spends one move and counts toward its goal', async ({ page }) => {
  test.setTimeout(75_000);
  const errors = watchErrors(page);
  // Level 2's lesson move makes a row Arrow at row 3, column 5; swiping it down into a Sapphire makes no match.
  const [, fired] = replay('forest-02', [[[3, 4], [2, 4]], [[2, 4], [3, 4]]]);
  expect(fired!.events.find(event => event.type === 'swap')).toMatchObject({ valid: true });
  expect(fired!.events.find(event => event.type === 'effect')).toMatchObject({ special: 'lightning-row', at: { row: 3, col: 4 } });
  expect(cleared(fired!.events)).toEqual(area([3], span(0, 7)));

  await page.goto('./');
  await play(page);
  await swipe(page, [4, 3], [3, 3]);
  // Swiping the gem beside the Bomb pulls the Bomb over and fires it, which wins level 1.
  await cell(page, 3, 2).tap();
  await cell(page, 3, 3).tap();
  await page.locator('[data-action="next-level"][data-value="2"]').click();
  await idle(page);
  await swipe(page, [3, 4], [2, 4]);
  await expect(cell(page, 2, 4)).toHaveAttribute('data-special', 'lightning-row');
  await expect(page.getByTestId('moves')).toHaveText('17');
  const goal = page.locator('[data-objectives] .objective-card').filter({ has: page.locator('.objective-orb[data-special="lightning"]') });
  await expect(goal).toContainText('Fire Arrows, 0 of 1');

  await swipe(page, [2, 4], [3, 4]);
  await expect(page.getByTestId('moves')).toHaveText('16');
  await expect(goal).toContainText('Fire Arrows, 1 of 1');
  await expect(page.locator('[data-input-note]')).toHaveText('');
  expect(await shownBoard(page)).toEqual(engineBoard(fired!.snapshot));
  expect(errors).toEqual([]);
});
