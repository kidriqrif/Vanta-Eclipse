import { refill } from './arcade';
import { shuffled, type Rng } from './rng';
import { PICK_CAP, PICK_REGEN_MS, type DigFind, type DigSlice } from './state';

/** The Dig: a side game for the waits. Picks refill by the clock; each layer hides one stairway down. */

export const DIG_COLS = 6;
export const DIG_ROWS = 5;
export const DIG_TILES = DIG_COLS * DIG_ROWS;

/** What a layer holds besides stone. */
const LAYER: Record<Exclude<DigFind, 'stone'>, number> = { stairs: 1, scraps: 7, essence: 5, picks: 2, chest: 1 };

/** Picks in one cache. */
export const CACHE_PICKS = 3;
/** Essence in one vein, in seconds of the current income. */
export const VEIN_SECONDS = 15;

export function rollLayer(rng: Rng): DigSlice['tiles'] {
  const finds = Object.entries(LAYER).flatMap(([find, n]) => Array<DigFind>(n).fill(find as DigFind));
  while (finds.length < DIG_TILES) finds.push('stone');
  return shuffled(rng, finds).map((find) => ({ find, dug: false }));
}

/** Scraps in one heap: more the deeper it lies, up to a point, so digging helps the forge but never replaces fighting. */
export const heapScraps = (depth: number) => Math.min(10, 2 + Math.floor(depth / 5));

/** Steps from a tile to the stairs, along rows and columns. This is the number a dug tile shows. */
export function stepsToStairs(tiles: DigSlice['tiles'], index: number): number {
  const stairs = tiles.findIndex((t) => t.find === 'stairs');
  return Math.abs((index % DIG_COLS) - (stairs % DIG_COLS)) + Math.abs(Math.floor(index / DIG_COLS) - Math.floor(stairs / DIG_COLS));
}

/** Mutates a draft. */
export function applyPickRegen(dig: DigSlice, now: number): void {
  [dig.picks, dig.regenAnchor] = refill(dig.picks, dig.regenAnchor, now, PICK_CAP, PICK_REGEN_MS);
}
