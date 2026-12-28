import { useRef, useState, useSyncExternalStore } from 'react';
import { PRODUCTS } from '../data/definitions';
import { isPurchaseSaved, localStorageAdapter } from '../game/save';
import { selectAdOffer, selectHasRemovedAds } from '../game/selectors';
import type { Action, ActionResult } from '../game/actions';
import { ads } from '../services/ads';
import { billing, PENDING_MESSAGE, type PaidPurchase, type PurchaseOutcome } from '../services/billing';
import { useDispatch, useGameState, useToday, shallowEqual } from './useGame';

type Dispatch = (a: Action) => ActionResult;

/**
 * Grants a paid purchase, then finalizes it. Play forgets a consumed pack, so one is consumed only
 * once the stored save holds it (not after a failed write, nor in a tab that lost the save); until
 * then Play keeps it for the next sync. An entitlement stays with Play, so it is acknowledged at
 * once: Google refunds what is left unacknowledged.
 */
async function grantPurchase(dispatch: Dispatch, p: PaidPurchase): Promise<boolean> {
  const { ok } = dispatch({ type: 'PURCHASE_GRANTED', productId: p.productId, transactionId: p.transactionId });
  if (!p.consumable || isPurchaseSaved(localStorageAdapter, p.transactionId)) await billing.finalize(p);
  return ok;
}

/**
 * Grants every paid purchase Google Play holds that the save has not seen yet. Safe to run any
 * number of times: grants are idempotent per transaction. Returns every paid purchase and whether
 * it was newly granted; throws if Play is unreachable.
 */
export async function syncPurchases(dispatch: Dispatch): Promise<{ purchase: PaidPurchase; granted: boolean }[]> {
  const out = [];
  for (const purchase of await billing.reconcile()) out.push({ purchase, granted: await grantPurchase(dispatch, purchase) });
  return out;
}

/** Play says this is already owned. Restores it, and answers 'owned' only if the player now has it. */
export async function restoreOwned(dispatch: Dispatch, productId: string): Promise<PurchaseOutcome> {
  let synced;
  try {
    synced = await syncPurchases(dispatch);
  } catch {
    return { status: 'failed', message: 'You already own this, but Google Play could not be reached to restore it. Please try again later.' };
  }
  const held = synced.filter((s) => s.purchase.productId === productId);
  if (PRODUCTS.find((p) => p.id === productId)?.consumable) {
    if (held.some((s) => s.granted)) return { status: 'owned' };
    // A sync on resume may have added and consumed it first, which looks the same as a pending payment.
    return { status: 'failed', message: 'Your earlier pack was already added or is waiting for Google. Check your shards, then try again.' };
  }
  // An entitlement on the list is in the save, even if a sync on resume granted it first.
  return held.length > 0 ? { status: 'owned' } : { status: 'failed', message: PENDING_MESSAGE };
}

const subscribeAds = (l: () => void) => ads.subscribe(l);
const subscribeBilling = (l: () => void) => billing.subscribe(l);

export interface AdOffer {
  /** Today's offers remaining (the cap applies with or without Remove Ads). */
  remaining: number;
  cap: number;
  /** True when Remove Ads makes the offer instant, with no video. */
  instant: boolean;
  /** False when this platform cannot show an ad right now (and Remove Ads is not owned). */
  canWatch: boolean;
  busy: boolean;
  /** Runs the offer. Resolves true when the reward was granted. */
  claim: () => Promise<boolean>;
}

/** One opt-in rewarded offer: video (or instant with Remove Ads) → reward → counted. */
export function useAdOffer(placementId: string): AdOffer {
  const dispatch = useDispatch();
  const today = useToday();
  const offer = useGameState((s) => selectAdOffer(s, placementId, today), shallowEqual);
  const instant = useGameState(selectHasRemovedAds);
  useSyncExternalStore(subscribeAds, () => ads.canOfferRewarded());
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const claim = async () => {
    if (busyRef.current || !offer.available) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      if (!instant && (await ads.showRewarded()) !== 'rewarded') return false;
      // The reward is granted even if the screen that offered it closed during the video.
      return dispatch({ type: 'AD_REWARD', placementId }).ok;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return {
    remaining: offer.remaining,
    cap: offer.cap,
    instant,
    canWatch: offer.available && (instant || ads.canOfferRewarded()),
    busy,
    claim,
  };
}

export interface StoreState {
  available: boolean;
  priceOf: (productId: string) => string | undefined;
  buy: (productId: string) => Promise<PurchaseOutcome>;
}

/** Play Billing for the shop. `available` is false while BILLING_ENABLED is off. */
export function useStore(): StoreState {
  const dispatch = useDispatch();
  const available = useSyncExternalStore(subscribeBilling, () => billing.isAvailable());
  const buy = async (productId: string): Promise<PurchaseOutcome> => {
    const outcome = await billing.purchase(productId);
    if (outcome.status === 'purchased') await grantPurchase(dispatch, outcome.purchase);
    // Already bought on this Google account (e.g. a reinstall): restore it instead.
    else if (outcome.status === 'owned') return restoreOwned(dispatch, productId);
    return outcome;
  };
  return { available, priceOf: (id) => billing.priceOf(id), buy };
}

/** Re-reads purchases from Google Play and counts those newly granted. Throws if Play is unreachable. */
export function useRestorePurchases(): () => Promise<number> {
  const dispatch = useDispatch();
  return async () => (await syncPurchases(dispatch)).filter((s) => s.granted).length;
}

export function useBannerHeight(): number {
  return useSyncExternalStore(subscribeAds, () => ads.getBannerHeight());
}

export function usePrivacyOptionsRequired(): boolean {
  return useSyncExternalStore(subscribeAds, () => ads.isPrivacyOptionsRequired());
}
