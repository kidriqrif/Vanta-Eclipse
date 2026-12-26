import { expect, test, type Locator, type Page } from '@playwright/test';
import { ENEMIES } from '../src/data/definitions';
import { WORLD_TWO_FIRST_LEVEL } from '../src/game/state';
import { enemyHpFor } from '../src/game/stats';
import { GUIDE_ALL_SEEN, freshGame, openTab, patchState } from './helpers';

/**
 * Not a test: captures the Google Play phone screenshots into production/screenshots/, in store
 * order. Skipped unless CAPTURE=1:
 *
 *   CAPTURE=1 npx playwright test e2e/store-shots.spec.ts
 *
 * Each file is 1080x1920 (a 405x720 CSS viewport at 8/3 device pixels). Every shot starts from
 * the same seeded mid-game save. STORE_SHOTS_DIR writes somewhere else for a dry run. Look at
 * the pictures afterwards: only the fight shots check that damage numbers stay clear of the UI.
 */
const OUT = process.env.STORE_SHOTS_DIR || 'production/screenshots';

test.use({ viewport: { width: 405, height: 720 }, deviceScaleFactor: 1080 / 405, isMobile: true, hasTouch: true });
test.skip(!process.env.CAPTURE, 'set CAPTURE=1 to capture the store screenshots');
test.setTimeout(120_000);

/** A plausible mid-game save: two Eclipses in, Frozen Ruins open, a run in the sixties. */
function midGame(now: number) {
  const item = (id: number, slot: string, rarity: number, itemLevel: number, affixes: Record<string, number>, seen = true) =>
    ({ id, slot, rarity, itemLevel, affixes, seen });
  const card = (id: number, bossId: string, bossName: string, rarity: string, level: number, power: number, vigor: number, ago: number) =>
    ({ id, bossId, bossName, rarity, level, power, vigor, obtainedAt: now - ago });
  return {
    lifetimePeakLevel: 74,
    peakRunLevel: 68,
    eclipseCount: 2,
    unlockedWorlds: ['dark_forest', 'frozen_ruins'],
    // Essence just spent: enough for the next few upgrades, not for dozens of them.
    currencies: { essence: 4_860, void_crystals: 38, astral_shards: 120, void_scraps: 345 },
    upgrades: { void_claws: 34, eclipse_fangs: 6, dark_focus: 14, blood_moon: 6, essence_siphon: 15 },
    equipped: {
      weapon: item(101, 'weapon', 3, 62, { tap_flat: 96, crit_chance: 0.039, crit_damage: 0.31, boss: 0.18 }),
      helmet: item(102, 'helmet', 2, 58, { crit_damage: 0.29, essence: 0.16, crit_chance: 0.022 }),
      armor: item(103, 'armor', 1, 55, { essence: 0.12, boss: 0.14 }),
      boots: item(104, 'boots', 4, 66, { tap_pct: 0.21, crit_chance: 0.044, crit_damage: 0.38, essence: 0.19, boss: 0.2 }),
      gloves: item(105, 'gloves', 2, 64, { tap_pct: 0.16, crit_chance: 0.031, tap_flat: 88 }),
      ring: item(106, 'ring', 1, 60, { essence: 0.15, crit_chance: 0.028 }),
    },
    inventory: [
      item(120, 'weapon', 4, 70, { tap_flat: 182, tap_pct: 0.19, crit_chance: 0.047, crit_damage: 0.36, boss: 0.31 }, false),
      item(119, 'ring', 2, 68, { essence: 0.17, crit_damage: 0.24, tap_pct: 0.11 }, false),
      item(118, 'helmet', 3, 67, { tap_flat: 140, crit_chance: 0.04, essence: 0.2, boss: 0.33 }),
      item(117, 'gloves', 1, 66, { crit_damage: 0.22, essence: 0.09 }),
      item(116, 'boots', 0, 65, { tap_flat: 104 }),
      item(115, 'armor', 2, 63, { boss: 0.3, tap_pct: 0.14, crit_chance: 0.025 }),
      item(114, 'ring', 0, 61, { crit_chance: 0.021 }),
      // Older, mostly modest drops: what two Eclipses of play leave in the bag after salvaging.
      item(80, 'boots', 2, 61, { tap_pct: 0.12, essence: 0.1, crit_chance: 0.018 }),
      item(81, 'helmet', 0, 60, { tap_flat: 71 }),
      item(82, 'weapon', 1, 59, { tap_flat: 88, crit_damage: 0.14 }),
      item(83, 'ring', 3, 58, { essence: 0.18, crit_chance: 0.033, tap_pct: 0.12, boss: 0.2 }),
      item(84, 'gloves', 0, 57, { crit_chance: 0.015 }),
      item(85, 'armor', 1, 56, { boss: 0.12, essence: 0.08 }),
      item(86, 'weapon', 2, 55, { tap_flat: 92, tap_pct: 0.1, boss: 0.15 }),
      item(87, 'boots', 0, 54, { tap_flat: 60 }),
      item(88, 'helmet', 1, 53, { crit_damage: 0.18, essence: 0.07 }),
      item(89, 'ring', 0, 52, { essence: 0.06 }),
      item(90, 'gloves', 2, 51, { tap_pct: 0.11, crit_chance: 0.02, tap_flat: 64 }),
      item(91, 'armor', 0, 50, { boss: 0.09 }),
      item(92, 'weapon', 1, 49, { tap_flat: 70, crit_chance: 0.014 }),
    ],
    cards: [
      card(210, 'elder_frost_shade', 'Elder Comet Drifter', 'epic', 60, 1088, 23, 60_000),
      card(209, 'hollow_sovereign', 'Hollow Sovereign', 'legendary', 50, 1210, 31, 3_600_000),
      card(208, 'elder_shade_stalker', 'Elder Shade Stalker', 'rare', 30, 402, 17, 7_200_000),
      card(207, 'elder_thorn_fiend', 'Elder Thorn Fiend', 'uncommon', 40, 431, 13, 9_000_000),
      card(206, 'elder_gloom_wisp', 'Elder Gloom Wisp', 'common', 10, 79, 10, 12_000_000),
      card(205, 'elder_rime_fiend', 'Elder Rime Cluster', 'rare', 70, 945, 16, 15_000_000),
      card(204, 'elder_thorn_fiend', 'Elder Thorn Fiend', 'common', 20, 158, 9, 20_000_000),
      card(203, 'elder_shade_stalker', 'Elder Shade Stalker', 'uncommon', 30, 299, 14, 30_000_000),
    ],
    pets: {
      ember: { xp: 1_180, seen: true, absorbed: 0.18 },
      frostling: { xp: 470, seen: true, absorbed: 0.06 },
    },
    activePetId: 'ember',
    relicsAwakened: true,
    relics: [
      { id: 'essence_prism', seen: true },
      { id: 'hunters_sigil', seen: true },
      { id: 'twin_fang', seen: true },
    ],
    activeRelicId: 'essence_prism',
    skills: {
      abundance: 4,
      crystalline: 3,
      eternal_reflex: 1,
      void_edge: 2,
      deep_rest: 2,
      dominion: 1,
      ruin: 1,
      swift_hunt: 2,
      long_slumber: 1,
    },
    tutorialsSeen: { ...GUIDE_ALL_SEEN, 'world:frozen_ruins': true },
    nextId: 300,
  };
}

/** Lifetime counters, the chain quests done so far, today's daily progress and the Arcade. */
const QUEST_PATCH = `
  s.quests.counters = { kills: 4820, boss_wins: 31, upgrades_bought: 412, items_dropped: 58, taps: 18650,
    eclipses: 2, minigame_played: 19, minigame_wins: 13, salvage: 24, forge: 6, cards_absorbed: 7, essence_earned: 2400000 };
  s.quests.claimed = ['q_first_blood','q_first_boss','q_first_power','q_the_climb','q_arcade','q_spoils','q_eclipse',
    'q_companion','q_relic','a_kills_1k'];
  s.quests.daily.counters = { daily_kills: 64, daily_boss_wins: 1, daily_taps: 96, daily_minigame_played: 2,
    daily_minigame_wins: 1, daily_items_dropped: 1, daily_salvage: 3, daily_forge: 0, daily_upgrades_bought: 5,
    daily_cards_absorbed: 0, daily_essence_earned: 7400 };
  s.arcade.tokens = 4;
  s.arcade.regenAnchor = Date.now() - 11 * 60 * 1000;
  s.arcade.records = { void_reflex: 286, memory_match: 9, connect_four: 13, battleship: 24, lights_out: 7,
    sequence_echo: 9, rune_sweeper: 71 };
`;

/** The mid-game save, its quests and its Arcade, as a state patch. */
const savePatch = () => `Object.assign(s, ${JSON.stringify(midGame(Date.now()))}); ${QUEST_PATCH}`;

/**
 * A fresh game with the mid-game save on top. Damage numbers (the real Settings toggle) are off,
 * so a half-faded auto-attack number never sits on the enemy; only the fight shots turn them on.
 * `window.__roll` pins Math.random: 0 makes a tap crit, 0.999 keeps a shuffle in order.
 */
async function seed(page: Page) {
  await page.addInitScript(() => {
    const random = Math.random;
    Math.random = () => (window as unknown as { __roll?: number }).__roll ?? random();
  });
  await freshGame(page);
  await patchState(page, `${savePatch()} s.settings.damageNumbers = false;`);
}

/**
 * Puts the fight at `level` against `defId`. A Dark Forest level is the next run, earlier in its
 * climb: its peak is that level and the Frozen Ruins are not open again yet, as after any Eclipse.
 */
async function setFight(page: Page, level: number, defId: string, { boss = false, hpFrac = 1, combo = 0 } = {}) {
  const maxHp = enemyHpFor(level, defId, boss);
  const laterRun = level < WORLD_TWO_FIRST_LEVEL ? `s.peakRunLevel = ${level}; s.unlockedWorlds = ['dark_forest'];` : '';
  await patchState(
    page,
    `s.combat = { ...s.combat, mode: '${boss ? 'BOSS_FIGHT' : 'NORMAL'}', level: ${level}, autoAcc: 0, bossTimeLeft: 29.6,
       enemy: { defId: '${defId}', level: ${level}, maxHp: ${maxHp}, hp: ${Math.round(maxHp * hpFrac)}, isBoss: ${boss} } };
     s.ui.combo = { count: ${combo}, lastAt: Date.now() };
     ${laterRun}`,
  );
}

async function shot(page: Page, name: string) {
  await expect(page.locator('.anim-toast')).toHaveCount(0);
  const png = await page.screenshot({ path: `${OUT}/${name}.png`, animations: 'allow' });
  // Play asks for 24-bit PNGs: byte 25 is the colour type, and 2 is RGB without alpha.
  expect(png[25]).toBe(2);
}

/**
 * A constructed fight frame: the game clock held so auto-attack never lands, two crits beside the
 * target frame, and every animation paused just after the second.
 */
async function fightShot(
  page: Page,
  name: string,
  fight: { level: number; enemy: string; boss?: boolean; combo: number },
  taps: [[number, number], [number, number]],
) {
  await page.evaluate(() => {
    // The provider ticks through this same store object.
    const game = window as unknown as { __vanta: { dispatch(a: { type: string }): unknown }; __roll: number };
    const dispatch = game.__vanta.dispatch;
    game.__vanta.dispatch = (a) => (a.type === 'TICK' ? { ok: true } : dispatch(a));
    game.__roll = 0;
  });
  // Seeded again now the clock is held: what auto-attack earned or dropped since is not shown.
  await patchState(page, `${savePatch()} s.settings.damageNumbers = true;`);
  for (const [i, [x, y]] of taps.entries()) {
    await setFight(page, fight.level, fight.enemy, { boss: fight.boss, combo: fight.combo + i });
    await page.waitForTimeout(200);
    await page.touchscreen.tap(x, y);
  }
  await page.evaluate(async () => {
    await new Promise((done) => setTimeout(done, 80));
    for (const anim of document.getAnimations()) {
      // The shake is finished so the arena lines up with the header, and tap ripples too, since on
      // a phone the finger covers the spot. Transitions (the HP bar) land on the value shown. The
      // sprite's hit flash is caught late: back to its own colours but still jolted.
      const id = (anim as CSSAnimation).animationName;
      if (anim instanceof CSSTransition || id === 'screenShake' || id === 'tapRipple') anim.finish();
      else {
        if (/(Hit|Crit)Shake$/.test(id)) anim.currentTime = Number(anim.effect!.getTiming().duration) * 0.7;
        anim.pause();
      }
    }
  });
  await expect(page.getByTestId('combat-arena').getByText(/^CRIT [\d.]+K$/)).toHaveCount(2);
  expect(await page.evaluate(covered, ENEMIES[fight.enemy].displayName)).toEqual([]);
  await shot(page, name);
}

/**
 * What the visible damage numbers cover, which must be nothing: each other, the arena's fixed
 * parts and the core of the sprite (the middle 30% of its image; a tendril behind one is fine).
 */
function covered(name: string) {
  const arena = document.querySelector('[data-testid="combat-arena"]')!;
  const spans = [...arena.querySelectorAll('span')];
  const chips = [...arena.querySelectorAll('span.h-6')]; // companion, relic, combo and crit
  const corners = [...arena.querySelectorAll('span.w-4.h-4')]; // the target frame
  const track = arena.querySelector('[aria-label^="Stage "]');
  const plate = spans.find((el) => el.textContent === name);
  const hpRow = spans.find((el) => /^(boss )?hp$/i.test(el.textContent ?? ''))?.parentElement;
  const sprite = arena.querySelector(`img[alt="${name}"]`)?.getBoundingClientRect();
  if (!track || !plate || !hpRow || !sprite || chips.length !== 4 || corners.length !== 4) {
    return ['the arena no longer has the parts this check expects'];
  }
  type Box = { left: number; right: number; top: number; bottom: number };
  const apart = (a: Box, b: Box) => a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top;
  const fixed = [track, plate, hpRow, ...chips, ...corners].map((el) => el.getBoundingClientRect());
  const core = {
    left: sprite.left + sprite.width * 0.35,
    right: sprite.right - sprite.width * 0.35,
    top: sprite.top + sprite.height * 0.35,
    bottom: sprite.bottom - sprite.height * 0.35,
  };
  const numbers = [...arena.querySelectorAll('.anim-damage')].filter((n) => Number(getComputedStyle(n).opacity) > 0.04);
  const boxes = numbers.map((n) => n.getBoundingClientRect());
  return numbers.flatMap((n, i) => {
    const r = boxes[i];
    // Against the sprite only the glyphs count: the line box less its leading.
    const lead = Math.max(0, (r.height - parseFloat(getComputedStyle(n).fontSize)) / 2);
    const glyphs = { left: r.left, right: r.right, top: r.top + lead, bottom: r.bottom - lead };
    const clear = apart(glyphs, core) && fixed.every((o) => apart(r, o)) && boxes.every((b, j) => i === j || apart(r, b));
    return clear ? [] : [`${n.textContent} covers the sprite, the UI or another number`];
  });
}

/** Scrolls the panel's own scroller so `target` sits `gap` CSS px below its top edge. */
async function scrollPanelTo(target: Locator, gap: number) {
  await target.evaluate((el, g) => {
    const scroller = el.closest('.overflow-y-auto')!;
    scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - g;
  }, gap);
}

/**
 * A secondary screen with the climb ticking along above it. The fight is set last, just before
 * the shot, so auto-attack has not yet worn the enemy down; `prepare` does anything inside.
 */
function panel(name: string, tab: RegExp, level: number, enemy: string, hpFrac: number, prepare?: (page: Page) => Promise<void>) {
  test(name, async ({ page }) => {
    await seed(page);
    await openTab(page, tab);
    await prepare?.(page);
    await setFight(page, level, enemy, { hpFrac });
    await page.waitForTimeout(350);
    await shot(page, name);
  });
}

// In store order.

// Home: the climb mid-fight, with the hit jolt, a combo and two crits on screen.
test('01-combat', async ({ page }) => {
  await seed(page);
  await page.waitForTimeout(300);
  await fightShot(page, '01-combat', { level: 66, enemy: 'hollow_sentinel', combo: 17 }, [[84, 196], [330, 205]]);
});

// A gate boss with its 30-second timer running, over the cards every boss drops.
test('02-boss', async ({ page }) => {
  await seed(page);
  await openTab(page, /cards/i);
  // The cards themselves, not the rules above them (06 shows the companion they feed).
  await scrollPanelTo(page.getByText('Elder Comet Drifter').locator('xpath=ancestor::div[contains(@class, "border-l-4")][1]'), 4);
  await page.waitForTimeout(300);
  // Level 70 is the Frozen Ruins' second gate: the Elder Rime Cluster.
  await fightShot(page, '02-boss', { level: 70, enemy: 'elder_rime_fiend', boss: true, combo: 22 }, [[330, 196], [75, 200]]);
});

// The bag: a new Mythic and a new Epic on top of the 5-column grid, under the six equipped slots.
// Every arena shows a different enemy; three are the next run, back in the Dark Forest.
panel('03-armor', /armor/i, 44, 'thorn_fiend', 0.6);
panel('04-arcade', /arcade/i, 64, 'frost_shade', 0.77);

// Memory Match mid-run: three pairs found, a fourth card turned.
test('05-memory', async ({ page }) => {
  await seed(page);
  await openTab(page, /arcade/i);
  await page.evaluate(() => void ((window as unknown as { __roll: number }).__roll = 0.999));
  await page.getByTestId('minigame-card-memory_match').getByRole('button', { name: /play/i }).click();
  // Unshuffled, card i pairs with card i + 6: three misses, three pairs, then one more card. A
  // click waits by itself while a miss is showing.
  for (const i of [0, 1, 3, 9, 2, 4, 0, 6, 4, 8, 5, 11, 4]) {
    await page.getByTestId('minigame-host').getByRole('button', { name: new RegExp(`^Card ${i + 1},`) }).click();
  }
  await page.waitForTimeout(350);
  await shot(page, '05-memory');
});

panel('06-beast', /beast/i, 47, 'shade_stalker', 0.64);
// In the Frozen Ruins: the panel shows what this run's peak would pay. Scrolled to the Ascendant
// Powers tree, not the reset summary above it.
panel('07-eclipse', /eclipse/i, 67, 'rime_fiend', 0.55, (page) =>
  scrollPanelTo(page.getByRole('heading', { name: /ascendant powers/i }), 8),
);
panel('08-relics', /relics/i, 42, 'gloom_wisp', 0.71);
