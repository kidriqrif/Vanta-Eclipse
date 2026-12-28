import { describe, expect, it } from 'vitest';
import { AFFIXES, ENEMIES, RARITIES, WORLDS } from '../../data/definitions';
import type { Item, ItemRarity } from '../../types/game';
import { eclipsePayout } from '../reducer';
import { deserialize, serialize } from '../save';
import type { GameState } from '../state';
import { bossEssence, enemyHpFor, essencePerKill, selectStats, worldForLevel } from '../stats';
import { harness, newGame, overpowered, T0 } from './helpers';

const at = (level: number) =>
  harness(newGame((d) => {
    overpowered(d);
    d.combat.level = level;
    d.peakRunLevel = level;
    d.lifetimePeakLevel = level;
    d.unlockedWorlds = ['dark_forest', 'frozen_ruins'];
    d.tutorialsSeen = { 'world:frozen_ruins': true };
  }));

/** The save as the game wrote it before the Dig existed. */
const beforeDig = (s: GameState) => {
  const { dig: _dig, ...rest } = JSON.parse(serialize(s, T0));
  return JSON.stringify(rest);
};

describe('the Molten Core', () => {
  it('runs from level 101 on; enemies toughen from level 51, and the first world is as it was', () => {
    expect([1, 50, 51, 100, 101, 151].map((l) => worldForLevel(l).id)).toEqual([
      'dark_forest', 'dark_forest', 'frozen_ruins', 'frozen_ruins', 'molten_core', 'molten_core',
    ]);
    expect(enemyHpFor(50, 'thorn_fiend', false)).toBe(Math.round(6 * 10 * 50 ** 1.6));
    expect(enemyHpFor(51, 'hollow_sentinel', false)).toBe(Math.round(6 * 10 * 51 ** 1.6 * 1.05 * ENEMIES.hollow_sentinel.hpMultiplier));
    expect(enemyHpFor(1_000_000, 'forge_tyrant', true)).toBeLessThan(Infinity);
  });

  it('starts quick, and never lets an enemy outlast the boss at the end of its ten levels', () => {
    expect(enemyHpFor(1, 'thorn_fiend', false)).toBe(7);
    for (let gate = 10; gate <= 200; gate += 10) {
      const world = worldForLevel(gate);
      const boss = enemyHpFor(gate, world.bossIds[(gate / 10 - 1) % world.bossIds.length], true);
      for (const id of world.enemyIds) expect(enemyHpFor(gate - 1, id, false)).toBeLessThan(boss);
    }
  });

  it('names only enemies that exist, and ends on its own world boss', () => {
    for (const w of WORLDS) for (const id of [...w.enemyIds, ...w.bossIds]) expect(ENEMIES[id], id).toBeDefined();
    const h = at(149);
    h.killEnemy();
    expect(h.state.combat.enemy).toMatchObject({ defId: 'forge_tyrant', level: 150, isBoss: true });
  });

  it('opens when the level-100 boss falls, once, and is still celebrated after a reload', () => {
    const h = at(99);
    h.killEnemy();
    h.killEnemy();
    expect(h.state.unlockedWorlds).toEqual(['dark_forest', 'frozen_ruins', 'molten_core']);
    expect(h.state.ui.worldUnlockModal).toBe('molten_core');

    const loaded = deserialize(serialize(h.state, T0), T0, () => 0.5)!.state;
    expect(loaded.unlockedWorlds).toContain('molten_core');
    expect(loaded.ui.worldUnlockModal).toBe('molten_core');
    h.dispatch({ type: 'CLOSE_WORLD_MODAL' });
    expect(deserialize(serialize(h.state, T0), T0, () => 0.5)!.state.ui.worldUnlockModal).toBeNull();
  });

  it('pays its own rate from the first kill, even in the tick that opened it', () => {
    const h = at(99);
    h.killEnemy();
    const before = selectStats(h.state);
    const essence = h.state.currencies.essence;
    h.state = { ...h.state, combat: { ...h.state.combat, autoAcc: before.autoAttackInterval * 2 } };
    h.dispatch({ type: 'TICK', dtMs: 1 });
    expect(h.state.combat.level).toBe(102);
    const after = selectStats(h.state).essenceMultiplier;
    expect(after).toBeGreaterThan(before.essenceMultiplier);
    expect(h.state.currencies.essence - essence).toBeCloseTo(bossEssence(100, before.essenceMultiplier) + essencePerKill(101, after), 0);
  });

  it('takes a run from before enemies toughened back to level 51, once, keeps its best level, and celebrates', () => {
    const old = at(160);
    old.state = { ...old.state, combat: { ...old.state.combat, mode: 'FARM_MODE' } };
    const { state } = deserialize(beforeDig(old.state), T0, () => 0.5)!;
    expect(state.combat).toMatchObject({ level: 51, mode: 'NORMAL', enemy: { level: 51 } });
    expect(eclipsePayout(state)).toBe(eclipsePayout(old.state));
    expect(state).toMatchObject({ peakRunLevel: 160, lifetimePeakLevel: 160, ui: { worldUnlockModal: 'molten_core' } });
    // With the Ruins still to celebrate too, one follows the other.
    const both = harness(deserialize(beforeDig({ ...old.state, tutorialsSeen: {} }), T0, () => 0.5)!.state);
    const shown = [0, 1, 2].map(() => {
      const world = both.state.ui.worldUnlockModal;
      both.dispatch({ type: 'CLOSE_WORLD_MODAL' });
      return world;
    });
    expect(shown).toEqual(['frozen_ruins', 'molten_core', null]);
    // The next climb past there loads where it was.
    const later = { ...state, combat: { ...state.combat, level: 135, mode: 'NORMAL' as const } };
    expect(deserialize(serialize(later, T0), T0, () => 0.5)!.state.combat.level).toBe(135);
  });
});

describe('tempering', () => {
  const item = (rarity: ItemRarity): Item => ({ id: 7, slot: 'ring', rarity, itemLevel: 100, affixes: { tap_flat: 4, boss: 0.2 }, seen: true });
  const owner = (rarity: ItemRarity, peak = 101) =>
    harness(newGame((d) => { d.lifetimePeakLevel = peak; d.currencies.void_scraps = 5000; d.inventory = [item(rarity)]; }));

  it('raises a stored item one rarity: every stat grows, one joins, and the cost is paid', () => {
    const h = owner(1);
    expect(h.dispatch({ type: 'TEMPER_ITEM', itemId: 7 }).ok).toBe(true);
    const [after] = h.state.inventory;
    expect(after).toMatchObject({ id: 7, rarity: 2, itemLevel: 100 });
    expect(after.affixes.tap_flat).toBeGreaterThan(4);
    expect(after.affixes.boss).toBeGreaterThan(0.2);
    expect(Object.keys(after.affixes)).toHaveLength(3);
    expect(h.state.currencies.void_scraps).toBe(5000 - RARITIES[1].temperCost);
  });

  it('works on worn gear and after an Eclipse, which resets the level but not the best level', () => {
    const h = owner(0);
    h.dispatch({ type: 'EQUIP_ITEM', itemId: 7 });
    h.state = { ...h.state, peakRunLevel: 60 };
    expect(h.dispatch({ type: 'PERFORM_ECLIPSE' }).ok).toBe(true);
    expect(h.dispatch({ type: 'TEMPER_ITEM', itemId: 7 }).ok).toBe(true);
    expect(h.state.equipped.ring.rarity).toBe(1);
    expect(h.state.inventory).toHaveLength(0);
  });

  it('refuses before the Molten Core, on a Mythic, without scraps, and on a missing item', () => {
    expect(owner(0, 100).dispatch({ type: 'TEMPER_ITEM', itemId: 7 })).toMatchObject({ ok: false, reason: 'locked' });
    expect(owner(4).dispatch({ type: 'TEMPER_ITEM', itemId: 7 })).toMatchObject({ ok: false, reason: 'max' });
    expect(owner(0).dispatch({ type: 'TEMPER_ITEM', itemId: 8 })).toMatchObject({ ok: false, reason: 'missing' });
    const poor = owner(0);
    poor.state = { ...poor.state, currencies: { ...poor.state.currencies, void_scraps: 1 } };
    expect(poor.dispatch({ type: 'TEMPER_ITEM', itemId: 7 })).toMatchObject({ ok: false, reason: 'not_enough' });
    expect(poor.state.inventory[0].rarity).toBe(0);
  });

  it('never pays: salvaging the better item returns less than the temper cost', () => {
    for (let r = 0; r < 4; r++) expect(RARITIES[r + 1].salvageYield - RARITIES[r].salvageYield).toBeLessThan(RARITIES[r].temperCost);
    expect(AFFIXES.length).toBeGreaterThanOrEqual(RARITIES.length);
  });
});
