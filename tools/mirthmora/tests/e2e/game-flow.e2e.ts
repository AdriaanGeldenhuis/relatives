import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { BoardEngine } from '../../src/core/BoardEngine';
import type { ActionResult, LevelDefinition, Position } from '../../src/core/types';

const homePlay = '[data-screen="home"] .story-actions [data-action="play"]';
const { levels } = JSON.parse(readFileSync(new URL('../../src/levels/campaign.json', import.meta.url), 'utf8')) as { levels: LevelDefinition[] };
const levelOne = levels.find(level => level.id === 'forest-01')!;
const hearts = levelOne.objectives[0]!.target;

type Swap = [[number, number], [number, number]];
const at = ([row, col]: [number, number]): Position => ({ row, col });
const cell = (page: Page, row: number, col: number) => page.locator(`.mm-board button[data-row="${row}"][data-col="${col}"]`);
const idle = (page: Page) => expect(page.locator('.mm-board [role="grid"]')).toHaveAttribute('aria-busy', 'false');

/** Plays swaps on the engine, as the page will, to know what each one does. */
function replay(swaps: readonly Swap[]): ActionResult[] {
  const engine = new BoardEngine(levelOne);
  return swaps.map(([from, to]) => engine.dispatch({ type: 'swap', from: at(from), to: at(to) }));
}
const maxCascade = (result: ActionResult) => Math.max(0, ...result.events.flatMap(event => event.type === 'clear' ? [event.cascade] : []));

async function play(page: Page): Promise<void> {
  await page.locator(homePlay).click();
  await idle(page);
}

async function playMoves(page: Page, swaps: readonly Swap[]): Promise<void> {
  for (const [index, [from, to]] of swaps.entries()) {
    await cell(page, ...from).tap();
    await cell(page, ...to).tap();
    if (index === swaps.length - 1) break;
    await expect(page.getByTestId('moves')).toHaveText(String(levelOne.moves - index - 1));
    await idle(page);
  }
}

test('a level starts with its goals in plain words, announced politely, without moving the board', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('./');
  await page.locator(homePlay).click();
  const intro = page.locator('.level-intro');
  await expect(intro).toBeVisible();
  await expect(intro).toHaveAttribute('aria-hidden', 'true');
  await expect(intro.locator('.level-intro__name')).toHaveText('A Spark in the Dark');
  const goal = intro.locator('.level-intro__goal');
  await expect(goal).toHaveText([`Collect ${hearts} Ruby Hearts`]);
  await expect(goal.locator('.objective-orb[data-gem="ruby"] svg')).toHaveCount(1);
  const announce = page.locator('[data-goal-announce]');
  await expect(announce).toHaveAttribute('aria-live', 'polite');
  await expect(announce).toHaveText(`Goals: Collect ${hearts} Ruby Hearts.`);

  // The card floats inside the board frame, its words fit a 320 px phone, and the board does not move when it leaves.
  const frame = page.locator('.board-frame');
  const during = (await frame.boundingBox())!;
  const card = (await intro.boundingBox())!;
  expect(card.x).toBeGreaterThanOrEqual(during.x);
  expect(card.x + card.width).toBeLessThanOrEqual(during.x + during.width);
  expect(card.y).toBeGreaterThanOrEqual(during.y);
  expect(card.y + card.height).toBeLessThanOrEqual(during.y + during.height);
  expect(await goal.evaluateAll(items => items.every(item => item.scrollWidth <= item.clientWidth))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await idle(page);
  await expect(intro).toHaveCount(0, { timeout: 6000 });
  expect(await frame.boundingBox()).toEqual(during);
  await expect(page.getByTestId('moves')).toHaveText(String(levelOne.moves));
});

test('a resumed level shows what is left of its goals', async ({ page }) => {
  const lesson: Swap[] = [[[4, 3], [3, 3]]];
  const [first] = replay(lesson);
  const left = hearts - first!.snapshot.objectives[0]!.progress;
  expect(left).toBeGreaterThan(1);
  await page.goto('./');
  await play(page);
  await playMoves(page, lesson);
  await expect(page.getByTestId('moves')).toHaveText(String(levelOne.moves - 1));
  await idle(page);
  await page.reload();
  await page.locator(homePlay).click();
  await expect(page.locator('.level-intro .level-intro__goal')).toHaveText([`Collect ${left} more Ruby Hearts`]);
  await expect(page.locator('[data-goal-announce]')).toHaveText(`Goals: Collect ${left} more Ruby Hearts.`);
});

test('a cascade shows the combo meter at the top of the board frame without moving the board, then it fades', async ({ page }) => {
  const swap: Swap = [[0, 4], [1, 4]];
  const [result] = replay([swap]);
  expect(maxCascade(result!)).toBe(2);
  expect(result!.snapshot.phase).toBe('WAITING_FOR_INPUT');

  await page.goto('./');
  await play(page);
  const frame = page.locator('.board-frame');
  const host = page.locator('#board-host');
  const before = { frame: await frame.boundingBox(), host: await host.boundingBox() };
  await playMoves(page, [swap]);
  const meter = page.locator('.board-frame > .combo-meter');
  await expect(meter).toBeVisible();
  await expect(meter).toHaveAttribute('aria-hidden', 'true');
  await expect(meter).toHaveAttribute('data-heat', '2');
  await expect(meter.locator('.combo-meter__count')).toHaveText('2');
  await expect(meter).toContainText('×2');
  await expect(meter).toHaveCSS('position', 'absolute');
  await expect(meter).toHaveCSS('pointer-events', 'none');
  const box = (await meter.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(before.frame!.y);
  expect(box.y + box.height).toBeLessThan(before.frame!.y + before.frame!.height / 4);
  expect({ frame: await frame.boundingBox(), host: await host.boundingBox() }).toEqual(before);
  await expect(page.locator('.cascade-banner')).toHaveCount(0);

  // It stays about a second after the move has played, then leaves.
  await idle(page);
  await expect(page.getByTestId('moves')).toHaveText(String(levelOne.moves - 1));
  await expect(meter).toHaveCount(0, { timeout: 4000 });
  expect({ frame: await frame.boundingBox(), host: await host.boundingBox() }).toEqual(before);
});

/* Level 1 played into DEFEAT. Every swap makes a match (so it spends a move) without winning. Found with the engine and checked below. */
const nearMiss: Swap[] = [
  [[3, 6], [3, 7]], [[2, 0], [3, 0]], [[3, 5], [3, 6]], [[5, 6], [5, 7]], [[2, 0], [2, 1]], [[2, 3], [3, 3]],
  [[0, 5], [1, 5]], [[4, 3], [4, 4]], [[4, 3], [4, 4]], [[1, 1], [1, 2]], [[2, 1], [3, 1]], [[0, 6], [1, 6]],
];
const farOff: Swap[] = [
  [[0, 4], [0, 5]], [[3, 3], [3, 4]], [[3, 6], [3, 7]], [[0, 3], [1, 3]], [[2, 0], [2, 1]], [[3, 0], [4, 0]],
  [[2, 0], [3, 0]], [[1, 1], [1, 2]], [[5, 4], [6, 4]], [[3, 2], [4, 2]], [[6, 0], [6, 1]], [[6, 3], [7, 3]],
];

function heartsLeft(swaps: readonly Swap[]): number {
  const results = replay(swaps);
  expect(results.every(result => result.accepted)).toBe(true);
  const end = results.at(-1)!.snapshot;
  expect(end.phase).toBe('DEFEAT');
  return hearts - end.objectives[0]!.progress;
}

test('a near miss names what is left and leads with the +5 moves offer at its usual price', async ({ page }) => {
  test.setTimeout(90_000);
  expect(heartsLeft(nearMiss)).toBe(2);
  await page.goto('./');
  await play(page);
  await playMoves(page, nearMiss);
  const dialog = page.getByRole('dialog', { name: 'Out of moves' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-defeat-message]')).toHaveText('So close! Only 2 Ruby Hearts to go!');
  await expect(dialog.locator('.goals-left li')).toHaveText(['2']);
  const actions = dialog.locator('.dialog-actions .btn');
  await expect(actions).toHaveText(['+5 moves · 150 Gold', 'Retry', 'Exit']);
  await expect(actions.first()).toHaveClass(/btn--gold/);
  await expect(actions.first()).toHaveClass(/btn--large/);
  await expect(actions.nth(1)).not.toHaveClass(/btn--gold/);

  // The offer is unchanged: 150 Gold for 5 more moves.
  await expect(page.locator('[data-wallet-gold]')).toHaveText('500');
  await actions.first().click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('moves')).toHaveText('5');
  await expect(page.locator('[data-wallet-gold]')).toHaveText('350');
});

test('a defeat far from the goal names what is left calmly and leads with Retry', async ({ page }) => {
  test.setTimeout(90_000);
  expect(heartsLeft(farOff)).toBe(5);
  await page.goto('./');
  await play(page);
  await playMoves(page, farOff);
  const dialog = page.getByRole('dialog', { name: 'Out of moves' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-defeat-message]')).toHaveText('Still to go: 5 Ruby Hearts. Give the puzzle another try with a different approach.');
  const actions = dialog.locator('.dialog-actions .btn');
  await expect(actions).toHaveText(['Retry', '+5 moves · 150 Gold', 'Exit']);
  await expect(actions.first()).toHaveClass(/btn--gold/);
  await expect(actions.nth(1)).not.toHaveClass(/btn--gold/);
  await actions.first().click();
  await idle(page);
  await expect(page.getByTestId('moves')).toHaveText(String(levelOne.moves));
});
