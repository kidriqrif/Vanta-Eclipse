import { ADS, COSMETICS } from '../data/definitions';
import { adWatchesToday } from './reducer';
import type { GameState } from './state';

export const selectHasRemovedAds = (s: GameState) => s.shop.entitlements.includes('remove_ads');

export function selectActiveCosmetic(s: GameState) {
  return COSMETICS.find((c) => c.id === s.shop.activeCosmeticId) ?? COSMETICS[0];
}

/** Whether an ad offer can still be claimed today, and how many are left. */
export function selectAdOffer(s: GameState, placementId: string, today: string) {
  const def = ADS.find((a) => a.id === placementId);
  if (!def) return { available: false, remaining: 0, cap: 0 };
  const used = adWatchesToday(s, placementId, today);
  return { available: used < def.dailyCap, remaining: Math.max(0, def.dailyCap - used), cap: def.dailyCap };
}
