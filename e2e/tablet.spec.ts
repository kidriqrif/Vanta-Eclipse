import { expect, test } from '@playwright/test';
import { SKIP_GUIDE, arena, freshGame, openTab, patchState, watchErrors } from './helpers';

const UPRIGHT = { width: 823, height: 1316 };

for (const sideways of [{ width: 1316, height: 823 }, { width: 960, height: 600 }]) {
  test(`a ${sideways.width}x${sideways.height} tablet turns: tabs beside the arena, and back below it`, async ({ page }) => {
    const errors = watchErrors(page);
    const deck = page.getByRole('region', { name: 'Tabs' });
    const boxes = async () => ({ fight: (await arena(page).boundingBox())!, tabs: (await deck.boundingBox())! });
    await page.setViewportSize(UPRIGHT);
    await freshGame(page);
    await patchState(page, `${SKIP_GUIDE} return s;`);
    await openTab(page, /armor/i);

    await page.setViewportSize(sideways);
    const wide = await boxes();
    expect(wide.tabs.x).toBeGreaterThanOrEqual(wide.fight.x + wide.fight.width);
    expect(wide.tabs.height).toBe(sideways.height);
    await expect(page.getByRole('navigation')).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('heading', { name: /armor/i }).first()).toBeVisible();
    await openTab(page, /codex/i);

    await page.setViewportSize(UPRIGHT);
    const tall = await boxes();
    expect(tall.tabs.y).toBeGreaterThanOrEqual(tall.fight.y + tall.fight.height);
    await expect(page.getByRole('heading', { name: /codex/i }).first()).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test('a phone on its side keeps the single column', async ({ page }) => {
  await page.setViewportSize({ width: 915, height: 412 });
  await freshGame(page);
  const tabs = (await page.getByRole('region', { name: 'Tabs' }).boundingBox())!;
  const fight = (await arena(page).boundingBox())!;
  expect(tabs.y).toBeGreaterThanOrEqual(fight.y + fight.height);
});
