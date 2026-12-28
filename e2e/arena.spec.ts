import { expect, test, type Page } from '@playwright/test';
import { SKIP_GUIDE, arena, dispatch, freshGame, getState, openTab, patchState, waitForStore, watchErrors } from './helpers';

/** The enemy's transform and a button's box over half a second, sampled every other frame. */
const watch = (page: Page) =>
  page.evaluate(async () => {
    const sprite = document.querySelector<HTMLElement>('[data-testid="combat-arena"] .sprite')!;
    const button = document.querySelector<HTMLElement>('[data-testid="combat-arena"] button')!;
    const seen = { sprite: new Set<string>(), button: new Set<string>() };
    for (let i = 0; i < 15; i++) {
      seen.sprite.add(sprite.style.transform);
      seen.button.add(JSON.stringify(button.getBoundingClientRect()));
      await new Promise((r) => setTimeout(r, 33));
    }
    return { sprite: seen.sprite.size, button: seen.button.size };
  });

test('the arena is never still, but its buttons are', async ({ page }) => {
  const errors = watchErrors(page);
  await freshGame(page);
  await patchState(page, `${SKIP_GUIDE} s.combat.enemy = { ...s.combat.enemy, hp: 1e12, maxHp: 1e12 }; return s;`);
  const idle = await watch(page);
  expect(idle.sprite).toBeGreaterThan(5);
  expect(idle.button).toBe(1);

  // A hit turns the enemy white, and it goes back to its own colours.
  const white = await page.evaluate(async () => {
    const sprite = document.querySelector('[data-testid="combat-arena"] .sprite')!;
    let flashes = 0;
    new MutationObserver(() => { if (sprite.classList.contains('sprite-white')) flashes++; }).observe(sprite, { attributeFilter: ['class'] });
    (window as unknown as { __vanta: { dispatch(a: unknown): unknown } }).__vanta.dispatch({ type: 'TAP', x: 80, y: 120, touch: true });
    await new Promise((r) => setTimeout(r, 400));
    return { flashes, now: sprite.classList.contains('sprite-white') };
  });
  expect(white).toEqual({ flashes: 1, now: false });

  // Behind a minigame the loop stops, and it starts again afterwards.
  await patchState(page, `s.peakRunLevel = s.lifetimePeakLevel = 30; s.arcade.tokens = 5; return s;`);
  await openTab(page, /arcade/i);
  await page.getByTestId('minigame-card-memory_match').getByRole('button', { name: /play/i }).click();
  await expect(page.getByTestId('minigame-host')).toBeVisible();
  expect((await watch(page)).sprite).toBe(1);
  await page.getByRole('button', { name: /quit/i }).click();
  await page.getByRole('button', { name: /forfeit/i }).click();
  await expect(page.getByTestId('minigame-host')).toHaveCount(0);
  expect((await watch(page)).sprite).toBeGreaterThan(5);
  expect(errors).toEqual([]);
});

test('switching reduced motion on stops a panel ripple already running', async ({ page }) => {
  await freshGame(page);
  await waitForStore(page);
  await patchState(page, SKIP_GUIDE);
  // Slowed down inside the page, so the ripple cannot end by itself before the switch.
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const a = animate.apply(this, args);
      a.playbackRate = 0.001;
      return a;
    };
  });
  const running = () => page.evaluate(() => [...document.querySelectorAll('[data-spring]')].flatMap((el) => el.getAnimations().filter((a) => !(a instanceof CSSAnimation || a instanceof CSSTransition))).length);
  const box = (await page.locator('[data-spring]').first().boundingBox())!;
  await page.mouse.click(box.x + 4, box.y + 4);
  expect(await running()).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(running).toBe(0);
});

test('with reduced motion the arena stands still and taps still land', async ({ page }) => {
  const errors = watchErrors(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await freshGame(page);
  await waitForStore(page);
  await patchState(page, `${SKIP_GUIDE} s.combat.enemy = { ...s.combat.enemy, hp: 1e12, maxHp: 1e12 }; return s;`);
  await dispatch(page, { type: 'TAP', x: 80, y: 120, touch: true });
  expect((await getState(page)).quests.counters.taps).toBe(1);
  await expect(arena(page).locator('.anim-damage')).toHaveCount(1);
  expect(await watch(page)).toEqual({ sprite: 1, button: 1 });
  expect(errors).toEqual([]);
});
