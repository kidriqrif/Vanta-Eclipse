import { AFFIXES, CARD_RARITIES, LOOT_TABLES, RARITY_AFFIX_MULT, SLOTS } from '../data/definitions';
import type { AffixDefinition, Card, Item, ItemRarity } from '../types/game';
import { pick, shuffled, weightedIndex, type Rng } from './rng';

type LootSource = keyof typeof LOOT_TABLES;

function rollAffix(rng: Rng, affix: AffixDefinition, level: number, mult: number): number {
  const coef = affix.minValue + rng() * (affix.maxValue - affix.minValue);
  return affix.isPercent ? Number((coef * mult).toFixed(3)) : Math.max(1, Math.round(level * coef * mult));
}

/**
 * One item. Rarity decides how many distinct affixes it carries (rarity + 1). Percent affixes
 * scale with rarity; flat ones also scale with the item level so they stay relevant.
 */
export function rollItem(
  rng: Rng,
  opts: { id: number; level: number; source: LootSource; slot?: string; seen?: boolean },
): Item {
  const rarity = weightedIndex(rng, LOOT_TABLES[opts.source]) as ItemRarity;
  const slot = opts.slot ?? pick(rng, SLOTS).id;
  const mult = RARITY_AFFIX_MULT[rarity];
  const affixes: Record<string, number> = {};
  for (const affix of shuffled(rng, AFFIXES).slice(0, rarity + 1)) {
    affixes[affix.stat] = rollAffix(rng, affix, opts.level, mult);
  }
  return { id: opts.id, slot, rarity, itemLevel: opts.level, affixes, seen: opts.seen ?? false };
}

/** The same item one rarity higher: every affix grows to the new tier and one more joins. */
export function temperItem(rng: Rng, item: Item): Item {
  const rarity = (item.rarity + 1) as ItemRarity;
  const mult = RARITY_AFFIX_MULT[rarity];
  const growth = mult / RARITY_AFFIX_MULT[item.rarity];
  const affixes: Record<string, number> = {};
  for (const affix of AFFIXES) {
    const v = item.affixes[affix.stat];
    if (v) affixes[affix.stat] = affix.isPercent ? Number((v * growth).toFixed(3)) : Math.max(v + 1, Math.round(v * growth));
  }
  const fresh = AFFIXES.filter((a) => !affixes[a.stat]);
  if (fresh.length > 0) {
    const affix = pick(rng, fresh);
    affixes[affix.stat] = rollAffix(rng, affix, item.itemLevel, mult);
  }
  return { ...item, rarity, affixes, seen: true };
}

export function rollCard(rng: Rng, opts: { id: number; level: number; bossId: string; bossName: string; now: number }): Card {
  const idx = weightedIndex(
    rng,
    CARD_RARITIES.map((r) => r.dropWeight),
  );
  const rarity = CARD_RARITIES[idx];
  const jitter = () => 0.85 + rng() * 0.3;
  return {
    id: opts.id,
    bossId: opts.bossId,
    bossName: opts.bossName,
    rarity: rarity.id,
    level: opts.level,
    power: Math.max(1, Math.round(opts.level * 8 * rarity.potency * jitter())),
    vigor: Math.max(1, Math.round(10 * rarity.potency * jitter())),
    obtainedAt: opts.now,
  };
}
