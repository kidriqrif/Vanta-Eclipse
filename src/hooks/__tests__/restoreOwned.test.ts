import { afterEach, expect, it, vi } from 'vitest';
import { harness, newGame } from '../../game/__tests__/helpers';
import { billing, PENDING_MESSAGE, type PaidPurchase } from '../../services/billing';
import { restoreOwned } from '../useMonetization';

const paid = (productId: string, consumable = false): PaidPurchase => ({
  productId,
  transactionId: `tx-${productId}`,
  purchaseToken: `token-${productId}`,
  consumable,
  acknowledged: false,
});

/** Google Play holds these paid purchases; an Error means it cannot be reached. */
function play(holds: PaidPurchase[] | Error) {
  const reconcile = vi.spyOn(billing, 'reconcile');
  if (holds instanceof Error) reconcile.mockRejectedValue(holds);
  else reconcile.mockResolvedValue(holds);
  vi.spyOn(billing, 'finalize').mockResolvedValue();
  vi.stubGlobal('localStorage', { getItem: () => null });
  return harness(newGame());
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('says owned once the entitlement is really restored', async () => {
  const h = play([paid('remove_ads')]);
  expect(await restoreOwned(h.dispatch, 'remove_ads')).toEqual({ status: 'owned' });
  expect(h.state.shop.entitlements).toContain('remove_ads');
});

it('says owned when a sync on resume restored it first', async () => {
  const h = play([paid('remove_ads')]);
  h.dispatch({ type: 'PURCHASE_GRANTED', productId: 'remove_ads', transactionId: 'tx-remove_ads' });
  expect(await restoreOwned(h.dispatch, 'remove_ads')).toEqual({ status: 'owned' });
});

it('never says restored when Google Play cannot be reached', async () => {
  const h = play(new Error('offline'));
  expect((await restoreOwned(h.dispatch, 'remove_ads')).status).toBe('failed');
  expect(h.state.shop.entitlements).toEqual([]);
});

it('says pending when only another product was restored', async () => {
  const h = play([paid('starter_pack')]);
  expect(await restoreOwned(h.dispatch, 'remove_ads')).toEqual({ status: 'failed', message: PENDING_MESSAGE });
});

it('does not call a pack pending when a sync on resume added and consumed it first', async () => {
  const h = play([]);
  const res = await restoreOwned(h.dispatch, 'shards_small');
  expect(res).toMatchObject({ status: 'failed', message: expect.stringContaining('already added') });
});

it('restores a paid shard pack once, and never calls a pack already added restored', async () => {
  const h = play([paid('shards_small', true)]);
  expect((await restoreOwned(h.dispatch, 'shards_small')).status).toBe('owned');
  const shards = h.state.currencies.astral_shards;
  expect((await restoreOwned(h.dispatch, 'shards_small')).status).toBe('failed');
  expect(h.state.currencies.astral_shards).toBe(shards);
});
