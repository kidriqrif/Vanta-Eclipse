import { Capacitor } from '@capacitor/core';
import type { Transaction } from '@capgo/native-purchases';
import { PRODUCTS } from '../data/definitions';
import type { ShopProductDefinition } from '../types/game';
import { BILLING_ENABLED } from '../config/monetization';

/** A purchase Google Play reports as paid, which the game must grant and then finalize. */
export interface PaidPurchase {
  productId: string;
  transactionId: string;
  purchaseToken: string;
  consumable: boolean;
  acknowledged: boolean;
}

export type PurchaseOutcome =
  | { status: 'purchased'; purchase: PaidPurchase }
  | { status: 'cancelled' }
  /** Google says this account already owns it; the caller restores it instead. */
  | { status: 'owned' }
  | { status: 'failed'; message: string }
  | { status: 'unavailable' };

export const PENDING_MESSAGE = 'Payment is pending. Your item arrives automatically once Google confirms it.';

/** Play's state for a payment that went through; anything else is still pending. */
const isPaid = (tx: Transaction) => tx.purchaseState === undefined || String(tx.purchaseState) === '1';

const toPaidPurchase = (def: ShopProductDefinition, tx: Transaction, purchaseToken: string): PaidPurchase => ({
  productId: def.id,
  transactionId: tx.transactionId || purchaseToken,
  purchaseToken,
  consumable: def.consumable,
  acknowledged: tx.isAcknowledged === true,
});

/**
 * Google Play Billing behind one switch (`BILLING_ENABLED` in src/config/monetization.ts).
 *
 * While the switch is off — or off-device — the store reports itself unavailable and the shop
 * shows "COMING SOON". Nothing is ever granted without Google confirming a purchase.
 *
 * Order of operations, so a crash can never lose or duplicate a purchase:
 *   1. Google confirms the purchase.
 *   2. The game grants it (idempotent per transaction id) and saves.
 *   3. Only then is it consumed (shard packs, once the save is written) or acknowledged (entitlements).
 * A purchase that cleared later (pending payment) or was never finalized shows up in
 * `reconcile()` on the next launch and goes through steps 2–3 then. Google refunds anything
 * left unacknowledged for three days.
 *
 * There is no server-side receipt validation (the game has no server).
 */
class BillingService {
  /** Localized prices straight from Google Play (e.g. "RM 12.90"), by our product id. Empty until Play answers. */
  private prices = new Map<string, string>();
  private loaded: Promise<void> | null = null;
  /** Set when start-up failed for a reason that may pass (offline); the next init() retries. */
  private failed = false;
  private listeners = new Set<() => void>();

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private notify() {
    this.listeners.forEach((l) => l());
  }

  isAvailable(): boolean {
    return this.prices.size > 0;
  }

  priceOf(id: string): string | undefined {
    return this.prices.get(id);
  }

  init(): Promise<void> {
    if (!this.loaded) {
      this.loaded = this.doInit().then(() => {
        if (this.failed) this.loaded = null;
      });
    }
    return this.loaded;
  }

  private async plugin() {
    return import('@capgo/native-purchases');
  }

  private async doInit() {
    if (!BILLING_ENABLED || !Capacitor.isNativePlatform()) return;
    this.failed = false;
    try {
      const { NativePurchases, PURCHASE_TYPE } = await this.plugin();
      const supported = await NativePurchases.isBillingSupported();
      if (!supported.isBillingSupported) {
        this.failed = true;
        return;
      }
      const { products } = await NativePurchases.getProducts({
        productIdentifiers: PRODUCTS.map((p) => p.storeId),
        productType: PURCHASE_TYPE.INAPP,
      });
      for (const sp of products) {
        const def = PRODUCTS.find((p) => p.storeId === sp.identifier);
        if (def) this.prices.set(def.id, sp.priceString);
      }
      this.failed = !this.isAvailable();
    } catch (err) {
      console.warn('Billing unavailable; it will be retried', err);
      this.failed = true;
    }
    this.notify();
  }

  async purchase(productId: string): Promise<PurchaseOutcome> {
    await this.init();
    const def = PRODUCTS.find((p) => p.id === productId);
    if (!def || !this.prices.has(productId)) return { status: 'unavailable' };
    try {
      const { NativePurchases, PURCHASE_TYPE } = await this.plugin();
      const tx = await NativePurchases.purchaseProduct({
        productIdentifier: def.storeId,
        productType: PURCHASE_TYPE.INAPP,
        isConsumable: false,
        autoAcknowledgePurchases: false,
      });
      if (!isPaid(tx)) return { status: 'failed', message: PENDING_MESSAGE };
      if (!tx.purchaseToken) return { status: 'failed', message: 'Google Play did not return a purchase token.' };
      return { status: 'purchased', purchase: toPaidPurchase(def, tx, tx.purchaseToken) };
    } catch (err) {
      // The plugin puts Play's response code in err.code (USER_CANCELED, ITEM_ALREADY_OWNED, ...).
      const message = err instanceof Error ? err.message : String(err);
      const code = (err as { code?: unknown } | null)?.code;
      if (code === 'USER_CANCELED' || /cancel/i.test(message)) return { status: 'cancelled' };
      if (code === 'ITEM_ALREADY_OWNED') return { status: 'owned' };
      if (/pending/i.test(message)) return { status: 'failed', message: PENDING_MESSAGE };
      return { status: 'failed', message };
    }
  }

  /**
   * Every paid purchase Google Play still holds for this account: entitlements, plus any
   * shard pack that was paid but not yet consumed. Throws when Play cannot be reached, so
   * "nothing to restore" is never shown for a network error.
   */
  async reconcile(): Promise<PaidPurchase[]> {
    await this.init();
    if (this.failed) throw new Error('Google Play could not be reached');
    if (!this.isAvailable()) return [];
    const { NativePurchases, PURCHASE_TYPE } = await this.plugin();
    const { purchases } = await NativePurchases.getPurchases({ productType: PURCHASE_TYPE.INAPP });
    const out: PaidPurchase[] = [];
    for (const p of purchases) {
      const def = PRODUCTS.find((d) => d.storeId === p.productIdentifier);
      if (def && p.purchaseToken && isPaid(p)) out.push(toPaidPurchase(def, p, p.purchaseToken));
    }
    return out;
  }

  /** Step 3: call only after the purchase has been granted, and a consumable only once that is saved. */
  async finalize(p: PaidPurchase): Promise<void> {
    try {
      const { NativePurchases } = await this.plugin();
      if (p.consumable) await NativePurchases.consumePurchase({ purchaseToken: p.purchaseToken });
      else if (!p.acknowledged) await NativePurchases.acknowledgePurchase({ purchaseToken: p.purchaseToken });
    } catch (err) {
      // Not fatal: the purchase stays un-finalized and reconcile() retries on the next launch.
      console.warn('Could not finalize purchase', err);
    }
  }
}

export const billing = new BillingService();
