import { expect, test } from '@playwright/test';
import { SOUND_IDS } from '../src/game/actions';
import { SKIP_GUIDE, arena, dispatch, freshGame, getState, humanTaps, openTab, patchState, waitForStore, watchErrors } from './helpers';

test.describe('core loop', () => {
  test('a new game taps, earns, climbs, and every tab opens cleanly', async ({ page }) => {
    const errors = watchErrors(page);
    await freshGame(page);
    // The guide has its own test (e2e/onboarding.spec.ts); here no tip may cover the tabs.
    await patchState(page, `${SKIP_GUIDE} return s;`);

    await humanTaps(page, 40);
    const s = await getState(page);
    expect(s.currencies.essence).toBeGreaterThan(0);
    expect(s.combat.level).toBeGreaterThan(1);
    expect(s.ui.tapGuard.lockedUntil).toBe(0);

    for (const label of [/upgrades/i, /armor/i, /arcade/i, /codex/i, /cards/i, /beast/i, /relics/i, /eclipse/i, /bazaar/i]) {
      await openTab(page, label);
      await page.waitForTimeout(150);
    }
    expect(errors).toEqual([]);
  });

  test('boss gate: retreat farms below the gate, challenge re-fights it', async ({ page }) => {
    const errors = watchErrors(page);
    await freshGame(page);
    // A one-hit player parked in the level-10 boss fight. The boss has far too much health to
    // fall to auto-attack (on from level 5, two hits a second) while the test retreats.
    await patchState(
      page,
      `s.upgrades.void_claws = 1000000; s.peakRunLevel = 10; s.lifetimePeakLevel = 10; s.combat = { mode: 'BOSS_FIGHT', level: 10, enemy: { ...s.combat.enemy, level: 10, isBoss: true, hp: 1e12, maxHp: 1e12 }, bossTimeLeft: 60, autoAcc: 0 }; ${SKIP_GUIDE} return s;`,
    );
    // RETREAT is a two-tap confirm because it sits inside the tap field.
    await page.getByRole('button', { name: /retreat/i }).click();
    await page.getByRole('button', { name: /confirm retreat/i }).click();
    await expect.poll(async () => (await getState(page)).combat).toMatchObject({ mode: 'FARM_MODE', level: 9 });
    await page.getByRole('button', { name: /challenge boss/i }).click();
    // The refought boss has ordinary health, so the one-hit auto-attack fells it within half a
    // second and the run moves on to level 11 (it may climb further while the test reads state).
    await expect.poll(async () => (await getState(page)).combat.level).toBeGreaterThanOrEqual(11);
    const s = await getState(page);
    expect(s.cards.length).toBeGreaterThanOrEqual(1);
    expect(s.inventory.length).toBeGreaterThanOrEqual(1);
    expect(errors).toEqual([]);
  });

  test('a metronome autoclicker is locked out; human tapping is not', async ({ page }) => {
    const errors = watchErrors(page);
    await freshGame(page);
    await patchState(page, `${SKIP_GUIDE} s.combat.enemy = { ...s.combat.enemy, hp: 1e12, maxHp: 1e12 }; return s;`);
    await humanTaps(page, 30, 7);
    await expect(page.getByText(/tapping paused/i)).toHaveCount(0);

    const box = (await arena(page).boundingBox())!;
    for (let i = 0; i < 30; i++) {
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(40); // the guard needs 20 taps in 4 s, also on a busy machine
    }
    await expect(page.getByText(/tapping paused/i).first()).toBeVisible();
    const before = (await getState(page)).quests.counters.taps;
    await page.touchscreen.tap(box.x + 40, box.y + 120);
    expect((await getState(page)).quests.counters.taps).toBe(before);
    expect(errors).toEqual([]);
  });
});

test.describe('saves and offline', () => {
  test('an old v1 save migrates, and offline earnings can be doubled once', async ({ page }) => {
    const errors = watchErrors(page);
    // Seed before the app's first load (once), exactly as an old install would have it.
    await page.addInitScript(() => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.clear();
      localStorage.setItem(
        'vanta_eclipse_save_v1',
        JSON.stringify({
          timestamp: Date.now() - 2 * 3600 * 1000,
          currencies: { essence: 500, void_crystals: 3, astral_shards: 0 },
          enemyLevel: 22,
          peakRunLevel: 22,
          lifetimePeakLevel: 22,
          upgradeLevels: { void_claws: 10 },
          tokens: 2,
          purchasedProducts: ['remove_ads'],
          settings: { sfxVolume: 0.5, bgmVolume: 0.5, sfxMuted: true, bgmMuted: true, hapticsEnabled: true, damageNumbers: true, screenShake: true },
        }),
      );
      localStorage.setItem('vanta_eclipse_tutorials', JSON.stringify({ welcome: true, forge: true, bosses: true, auto: true, arcade: true }));
    });
    await page.goto('/');
    await waitForStore(page);
    const s = await getState(page);
    expect(s.combat.level).toBe(22);
    expect(s.shop.entitlements).toEqual([]);
    expect(s.ui.pendingOffline?.amount).toBeGreaterThan(0);
    const granted = s.currencies.essence;
    expect(granted).toBeGreaterThan(500);

    await page.getByRole('button', { name: /double/i }).click();
    await expect.poll(async () => (await getState(page)).ui.pendingOffline?.doubled).toBe(true);
    const after = (await getState(page)).currencies.essence;
    expect(after - granted).toBe(s.ui.pendingOffline!.amount);

    await page.reload();
    await waitForStore(page);
    expect((await getState(page)).currencies.essence).toBeGreaterThanOrEqual(after);
    expect(errors).toEqual([]);
  });
});

test.describe('shop honesty', () => {
  test('paid items never grant anything while billing is off', async ({ page }) => {
    const errors = watchErrors(page);
    await freshGame(page);
    await patchState(page, `${SKIP_GUIDE} return s;`);
    await openTab(page, /bazaar/i);
    await expect(page.getByText(/coming soon/i).first()).toBeVisible();
    const buttons = page.getByRole('button', { name: /coming soon/i });
    const n = await buttons.count();
    for (let i = 0; i < n; i++) await buttons.nth(i).click({ force: true }).catch(() => undefined);
    const s = await getState(page);
    expect(s.shop.entitlements).toEqual([]);
    expect(s.currencies.astral_shards).toBe(0);
    await expect(page.getByRole('button', { name: /no ads/i })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('a bonus offer respects its daily cap', async ({ page }) => {
    await freshGame(page);
    for (let i = 0; i < 6; i++) await dispatch(page, { type: 'AD_REWARD', placementId: 'arcade_token' });
    expect((await getState(page)).shop.adWatches.arcade_token.count).toBe(3);
  });
});

test.describe('web build', () => {
  test('a second tab takes over the save; the first stops instead of overwriting it', async ({ page, context }) => {
    await freshGame(page);
    await patchState(page, `s.currencies.essence = 111; return s;`);
    const second = await context.newPage();
    await second.goto('/');
    await waitForStore(second);
    await expect(page.getByText(/open in another tab/i)).toBeVisible();
    // The old tab can no longer write: progress made in the new tab survives.
    await patchState(second, `s.currencies.essence = 999999; return s;`);
    await second.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await second.reload();
    await waitForStore(second);
    expect((await getState(second)).currencies.essence).toBeGreaterThanOrEqual(999999);
  });
});

test('a failed save is told once a minigame no longer covers the message', async ({ page }) => {
  await freshGame(page);
  await patchState(page, `${SKIP_GUIDE} s.lifetimePeakLevel = 60;`);
  const toast = page.getByText(/could not save/i);
  await openTab(page, /arcade/i);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new Error('full');
    };
  });
  await page.getByRole('button', { name: /play/i }).first().click();
  const quit = page.getByRole('button', { name: /quit/i });
  await expect(quit).toBeVisible();
  await page.waitForTimeout(6000); // longer than the autosave's 5 s
  await expect(toast).toHaveCount(0);
  await quit.click();
  await page.getByRole('button', { name: /forfeit/i }).click();
  await expect(toast).toBeVisible({ timeout: 8000 });
});

test.describe('small screen', () => {
  test.use({ viewport: { width: 360, height: 640 } });

  test('the gear dialog and every MORE row fit inside a 360x640 screen', async ({ page }) => {
    await freshGame(page);
    // The tallest item dialog: a Mythic with its five stats, compared against another one.
    await patchState(
      page,
      `${SKIP_GUIDE} const affixes = { tap_flat: 6, tap_pct: 0.2, crit_chance: 0.04, crit_damage: 0.3, essence: 0.2 };
       const item = (id) => ({ id, slot: 'weapon', rarity: 4, itemLevel: 60, affixes, seen: true });
       s.equipped.weapon = item(901); s.inventory = [item(902)];`,
    );

    // ratio 1: all of it on screen without scrolling. Nothing here may click these first.
    await openTab(page, /armor/i);
    await page.getByRole('button', { name: /^mythic weapon, item level/i }).click();
    const dialog = page.getByRole('dialog');
    for (const name of [/equip/i, /salvage/i]) {
      await expect.soft(dialog.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
    }
    await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();

    // Taller still once the Molten Core is reached: a stored Legendary can also be tempered.
    await patchState(page, 's.lifetimePeakLevel = 101; s.currencies.void_scraps = 1000; const { tap_pct, ...four } = s.inventory[0].affixes; s.inventory[0].rarity = 3; s.inventory[0].affixes = four;');
    await openTab(page, /armor/i);
    await page.getByRole('button', { name: /^legendary weapon, item level/i }).click();
    for (const name of [/^equip/i, /salvage/i, /temper to mythic/i]) {
      await expect.soft(dialog.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
    }
    await dialog.getByRole('button', { name: /temper to mythic/i }).click();
    await dialog.getByRole('button', { name: /tap again/i }).click();
    await expect(dialog.getByText('▸')).toHaveCount(5);
    expect((await getState(page)).inventory[0].rarity).toBe(4);
    await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();

    await page.getByRole('navigation').getByRole('button', { name: /more tabs/i }).click();
    const rows = page.getByRole('group', { name: /more tabs/i }).getByRole('button');
    await expect(rows).toHaveCount(6);
    for (const row of await rows.all()) await expect.soft(row).toBeInViewport({ ratio: 1 });
  });
});

test('every sound decodes, and the music is music: once, half of the track was static', async ({ page }) => {
  await page.goto('/');
  const files = [...SOUND_IDS.map((id) => `/audio/sfx/${id}.ogg`), '/audio/music/ambient_void.ogg'];
  const roughness = await page.evaluate(async (urls) => {
    const ctx = new OfflineAudioContext(1, 1, 44100);
    return Promise.all(
      urls.map(async (url) => {
        const all = (await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer())).getChannelData(0);
        // The last second: steps between samples against their level. Noise is near 1, the track near 0.01.
        const s = all.slice(-44100);
        let steps = 0;
        let level = 0;
        for (let i = 1; i < s.length; i++) {
          steps += Math.abs(s[i] - s[i - 1]);
          level += Math.abs(s[i]);
        }
        return steps / level;
      }),
    );
  }, files);
  expect(roughness.every(Number.isFinite)).toBe(true);
  expect(roughness.at(-1)).toBeLessThan(0.1);
});

test('a crash shows the error screen, which copies the save and restarts the game', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await freshGame(page);
  await patchState(page, `${SKIP_GUIDE} s.currencies.essence = 777;`);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('vanta_eclipse_save_v1') ?? ''), { timeout: 10_000 }).toContain('"essence":777');

  await patchState(page, 's.combat.enemy = null;').catch(() => undefined);
  await expect(page.getByRole('heading', { name: /something went wrong/i })).toBeVisible();
  await page.getByRole('button', { name: /copy save/i }).click();
  await expect(page.getByText(/save copied/i)).toBeVisible();
  expect(JSON.parse(await page.evaluate(() => navigator.clipboard.readText())).currencies.essence).toBeGreaterThanOrEqual(777);

  await page.getByRole('button', { name: /restart/i }).click();
  await waitForStore(page);
  await expect(page.getByRole('navigation')).toBeVisible();
  expect((await getState(page)).currencies.essence).toBeGreaterThanOrEqual(777);
});
