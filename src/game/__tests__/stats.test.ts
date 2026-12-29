import { describe, expect, it } from 'vitest';
import { essencePerKill, selectStats } from '../stats';
import { newGame } from './helpers';

const armed = (tap: number, level = 11) =>
  newGame((d) => {
    d.combat.level = level;
    d.equipped = { weapon: { id: 1, slot: 'weapon', rarity: 0, itemLevel: 1, affixes: { tap_flat: tap }, seen: true } };
  });

describe('reward rate', () => {
  it('strikes twice a second at base speed', () => {
    expect(selectStats(newGame()).autoAttackInterval).toBe(0.5);
  });

  it('counts whole hits: a one-hit kill still waits for the attack interval', () => {
    const s = selectStats(armed(1e9));
    expect(s.rewardRate).toBe(essencePerKill(11, s.essenceMultiplier) / s.autoAttackInterval);
  });

  it('charges a full second hit for the last sliver of health', () => {
    // Level 11 has about 1,889 HP; a 905 damage tap averages about 950 with crits.
    const s = selectStats(armed(904));
    expect(s.rewardRate).toBe(essencePerKill(11, s.essenceMultiplier) / (2 * s.autoAttackInterval));
  });

  it('stays finite for huge numbers', () => {
    expect(Number.isFinite(selectStats(armed(1e300, 1_000_000)).rewardRate)).toBe(true);
  });
});
