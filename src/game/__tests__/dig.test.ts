import { describe, expect, it } from 'vitest';
import { CACHE_PICKS, DIG_TILES, heapScraps, rollLayer, stepsToStairs } from '../dig';
import { seededRng } from '../rng';
import { deserialize, serialize } from '../save';
import { PICK_CAP, PICK_REGEN_MS, type DigFind } from '../state';
import { T0, harness, newGame } from './helpers';

const digger = (edit?: Parameters<typeof newGame>[0]) => harness(newGame((d) => { d.lifetimePeakLevel = 20; edit?.(d); }));
/** A layer with `find` first, the stairs last and stone between. */
const layer = (find: DigFind) =>
  Array.from({ length: DIG_TILES }, (_, i) => ({ find: i === 0 ? find : i === DIG_TILES - 1 ? ('stairs' as const) : ('stone' as const), dug: false }));

describe('the Dig', () => {
  it('rolls whole layers with exactly one stairway, and counts steps to it', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const tiles = rollLayer(seededRng(seed));
      expect(tiles).toHaveLength(DIG_TILES);
      expect(tiles.filter((t) => t.find === 'stairs')).toHaveLength(1);
      expect(stepsToStairs(tiles, tiles.findIndex((t) => t.find === 'stairs'))).toBe(0);
    }
    expect(stepsToStairs(layer('stone'), 0)).toBe(5 + 4);
  });

  it('pays each find once and spends one pick a tile', () => {
    for (const find of ['scraps', 'essence', 'picks', 'chest', 'stone'] as const) {
      const h = digger((d) => { d.dig.tiles = layer(find); d.dig.depth = 12; });
      const before = h.state;
      expect(h.dispatch({ type: 'DIG_TILE', index: 0 })).toMatchObject({ ok: true, find });
      expect(h.state.dig.picks).toBe(PICK_CAP - 1 + (find === 'picks' ? CACHE_PICKS : 0));
      expect(h.state.currencies.void_scraps - before.currencies.void_scraps).toBe(find === 'scraps' ? heapScraps(12) : 0);
      expect(h.state.currencies.essence > before.currencies.essence).toBe(find === 'essence');
      expect(h.state.inventory.length - before.inventory.length).toBe(find === 'chest' ? 1 : 0);
      expect(h.dispatch({ type: 'DIG_TILE', index: 0 })).toMatchObject({ ok: false, reason: 'dug' });
    }
  });

  it('goes down only by the stairs, to a fresh layer', () => {
    const h = digger((d) => { d.dig.tiles = layer('stone'); });
    expect(h.dispatch({ type: 'DIG_DESCEND' }).ok).toBe(false);
    h.dispatch({ type: 'DIG_TILE', index: DIG_TILES - 1 });
    expect(h.dispatch({ type: 'DIG_DESCEND' })).toMatchObject({ ok: true, value: 2 });
    expect(h.state.dig).toMatchObject({ depth: 2, tiles: [] });
    expect(h.dispatch({ type: 'DIG_DESCEND' }).ok).toBe(false);
  });

  it('runs out of picks and refills by the clock, also while away, up to the cap', () => {
    const h = digger((d) => { d.dig.picks = 1; });
    h.dispatch({ type: 'DIG_TILE', index: 0 });
    h.state = { ...h.state, dig: { ...h.state.dig, picks: 0 } };
    expect(h.dispatch({ type: 'DIG_TILE', index: 1 })).toMatchObject({ ok: false, reason: 'no_picks' });
    h.advance(PICK_REGEN_MS * 2.5);
    h.dispatch({ type: 'TICK', dtMs: 100 });
    expect(h.state.dig.picks).toBe(2);
    h.advance(PICK_REGEN_MS * 500);
    h.dispatch({ type: 'TICK', dtMs: 100 });
    expect(h.state.dig.picks).toBe(PICK_CAP);
    // Time spent full is not banked.
    h.dispatch({ type: 'DIG_TILE', index: h.state.dig.tiles.findIndex((t) => !t.dug && t.find !== 'picks') });
    h.dispatch({ type: 'TICK', dtMs: 100 });
    expect(h.state.dig.picks).toBe(PICK_CAP - 1);
  });

  it('pays its achievements once, at depth 25 and 250', () => {
    for (const [id, depth, crystals] of [['a_dig_25', 25, 10], ['a_dig_250', 250, 40]] as const) {
      const h = digger((d) => { d.dig.depth = depth - 1; d.dig.tiles = layer('stone').map((t) => ({ ...t, dug: true })); });
      expect(h.dispatch({ type: 'CLAIM_QUEST', id }).ok).toBe(false);
      h.dispatch({ type: 'DIG_DESCEND' });
      const before = h.state.currencies.void_crystals;
      expect(h.dispatch({ type: 'CLAIM_QUEST', id }).ok).toBe(true);
      expect(h.dispatch({ type: 'CLAIM_QUEST', id }).ok).toBe(false);
      expect(h.state.currencies.void_crystals - before).toBe(crystals);
    }
  });

  it('stays shut before its level and refuses tiles that do not exist', () => {
    expect(harness(newGame()).dispatch({ type: 'DIG_TILE', index: 0 })).toMatchObject({ ok: false, reason: 'locked' });
    for (const index of [-1, DIG_TILES, 0.5, NaN]) expect(digger().dispatch({ type: 'DIG_TILE', index }).ok).toBe(false);
  });

  it('is kept by an Eclipse and by a save, and a damaged layer is rolled again', () => {
    const h = digger((d) => { d.peakRunLevel = 60; d.lifetimePeakLevel = 60; d.dig.depth = 9; d.dig.tiles = layer('scraps'); });
    h.dispatch({ type: 'DIG_TILE', index: 3 });
    const { dig } = h.state;
    expect(h.dispatch({ type: 'PERFORM_ECLIPSE' }).ok).toBe(true);
    expect(h.state.dig).toEqual(dig);
    const raw = JSON.parse(serialize(h.state, T0));
    expect(deserialize(JSON.stringify(raw), T0, () => 0.5)!.state.dig).toEqual(dig);
    raw.dig = { depth: -4, picks: 'x', regenAnchor: 1e99, tiles: raw.dig.tiles.map((t: object) => ({ ...t, find: 'stone' })) };
    expect(deserialize(JSON.stringify(raw), T0, () => 0.5)!.state.dig).toEqual({ depth: 1, picks: PICK_CAP, regenAnchor: T0, tiles: [] });
  });
});
