import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { BoardEngine } from '../../src/core/BoardEngine';
import type { ActionResult, BoardSnapshot, LevelDefinition } from '../../src/core/types';
import type replayFile from '../../tools/level-winning-replays.json';

/*
 * The finale (Phase 3): a win with moves left launches them as Arrows. These tests need the engine's finale event
 * (core/types.ts BoardEvent 'finale'); until the engine emits it they skip, saying so.
 */
const homePlay = '[data-screen="home"] .story-actions [data-action="play"]';
const { levels } = JSON.parse(readFileSync(new URL('../../src/levels/campaign.json', import.meta.url), 'utf8')) as { levels: LevelDefinition[] };
const { replays }: typeof replayFile = JSON.parse(readFileSync(new URL('../../tools/level-winning-replays.json', import.meta.url), 'utf8'));
const proof = replays.find(replay => replay.levelId === 'forest-01')!;
const level = levels.find(item => item.id === proof.levelId)!;

/** The winning replay on the engine, as the page will play it, and what its finale adds. */
function winOnEngine(): { results: ActionResult[]; end: BoardSnapshot; bonus: number; movesLeft: number } | undefined {
  const engine = new BoardEngine(level);
  const results = proof.actions.map(action => engine.dispatch({ type: 'swap', from: action.from!, to: action.to! }));
  const last = results.at(-1)!;
  const index = last.events.findIndex(event => event.type === 'finale');
  const finale = last.events[index];
  if (finale?.type !== 'finale') return undefined;
  const bonus = last.events.slice(index + 1).reduce((sum, event) => sum + ('progress' in event ? event.progress?.points ?? 0 : 0), 0);
  return { results, end: last.snapshot, bonus, movesLeft: finale.movesLeft };
}

const win = winOnEngine();
const format = (value: number) => value.toLocaleString('en-US');
const cell = (page: Page, row: number, col: number) => page.locator(`.mm-board button[data-row="${row}"][data-col="${col}"]`);
const idle = (page: Page) => expect(page.locator('.mm-board [role="grid"]')).toHaveAttribute('aria-busy', 'false');
const shownBoard = (page: Page) => page.locator('.mm-board button[data-row][data-col]').evaluateAll(buttons => buttons
  .map(button => { const { row, col, piece, special } = (button as HTMLElement).dataset; return `${row},${col} ${piece} ${special}`; }).sort());
const engineBoard = (snapshot: BoardSnapshot) => snapshot.board.flatMap((line, row) => line.map((tile, col) =>
  `${row},${col} ${tile?.kind === 'gem' ? tile.color : tile?.kind ?? ''} ${tile?.kind === 'gem' ? tile.special ?? '' : ''}`)).sort();

async function playToWin(page: Page): Promise<void> {
  expect(proof.actions.every(action => action.type === 'swap')).toBe(true);
  await page.goto('./');
  await page.locator(homePlay).click();
  await idle(page);
  for (const [index, action] of proof.actions.entries()) {
    await cell(page, action.from!.row, action.from!.col).tap();
    await cell(page, action.to!.row, action.to!.col).tap();
    if (index === proof.actions.length - 1) break;
    await expect(page.getByTestId('moves')).toHaveText(String(level.moves - index - 1));
    await idle(page);
  }
}

async function expectSummary(page: Page): Promise<string> {
  const dialog = page.getByRole('dialog', { name: 'Level complete' });
  await expect(dialog).toBeVisible();
  const bonus = dialog.locator('[data-finale-bonus]');
  await expect(bonus).toContainText(`Finale bonus +${format(win!.bonus)}`);
  await expect(bonus).toContainText(`${win!.movesLeft} ${win!.movesLeft === 1 ? 'move' : 'moves'} left`);
  await expect(dialog.locator('.victory-totals')).toContainText(`Score ${format(win!.end.score)}`);
  // The HUD settles on the final score, and on 0 moves: every move left was launched.
  await expect(page.getByTestId('score')).toHaveText(format(win!.end.score));
  await expect(page.getByTestId('moves')).toHaveText('0');
  await expect(page.locator('.finale-skip')).toHaveCount(0);
  return (await dialog.innerText()).replace(/\s+/g, ' ');
}

test.describe('the finale', () => {
  test.skip(!win, 'Needs the engine finale event (engine track, Phase 3): the winning replay of forest-01 emits no finale yet.');

  test.describe('with motion allowed', () => {
    test.use({ reducedMotion: 'no-preference' });

    test('a win with moves left shows Tap to skip; skipping gives the same board, score and summary', async ({ page }) => {
      test.setTimeout(60_000);
      expect(win!.movesLeft).toBeGreaterThan(0);
      expect(win!.end.phase).toBe('VICTORY');
      expect(win!.end.movesRemaining).toBe(win!.movesLeft);
      await playToWin(page);
      const skip = page.getByRole('button', { name: 'Tap to skip' });
      await expect(skip).toBeVisible();
      const counted = Number(await page.getByTestId('moves').textContent());
      expect(counted).toBeLessThanOrEqual(win!.movesLeft);
      await skip.click();
      await expect(skip).toHaveCount(0);
      await expectSummary(page);
      expect(await shownBoard(page)).toEqual(engineBoard(win!.end));
    });
  });

  test('with reduced motion the finale plays quickly to the same summary', async ({ page }) => {
    await playToWin(page);
    const summary = await expectSummary(page);
    expect(summary).toContain(`Finale bonus +${format(win!.bonus)}`);
    expect(await shownBoard(page)).toEqual(engineBoard(win!.end));
  });
});
