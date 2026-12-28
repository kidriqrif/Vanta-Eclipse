import { MINIGAMES } from '../data/definitions';
import type { MinigameDefinition } from '../types/game';
import { TOKEN_CAP, TOKEN_REGEN_MS, type ArcadeSlice, type GameState } from './state';

/** Share of a game's scaled value a loss still pays — attempting is never punished. */
export const LOSS_FLOOR = 0.25;

/**
 * Brings a meter that refills one at a time (tokens, picks) up to date with wall-clock time. It
 * accrues while the app is closed; time beyond a full meter is discarded; a clock set backwards
 * grants nothing. Returns the new count and the new anchor.
 */
export function refill(count: number, anchor: number, now: number, cap: number, periodMs: number): [number, number] {
  // At or above the cap (rewards may overflow it) the meter is full: nothing accrues. Idling
  // at full never banks instant ones because spending from a full meter restarts the
  // anchor at the moment of the spend (see ARCADE_START in reducer.ts).
  if (count >= cap) return [count, anchor];
  if (now < anchor) return [count, now];
  const periods = Math.floor((now - anchor) / periodMs);
  const next = Math.min(cap, count + periods);
  return [next, next >= cap ? now : anchor + periods * periodMs];
}

/** Mutates a draft. */
export function applyTokenRegen(arcade: ArcadeSlice, now: number): void {
  [arcade.tokens, arcade.regenAnchor] = refill(arcade.tokens, arcade.regenAnchor, now, TOKEN_CAP, TOKEN_REGEN_MS);
}

/** Milliseconds until the next token, or 0 when the meter is full. */
export function msUntilNextToken(arcade: ArcadeSlice, now: number): number {
  if (arcade.tokens >= TOKEN_CAP) return 0;
  return Math.max(0, TOKEN_REGEN_MS - Math.max(0, now - arcade.regenAnchor));
}

export function minigameDef(id: string): MinigameDefinition | undefined {
  return MINIGAMES.find((m) => m.id === id);
}

/** Games unlock against the lifetime peak, so an Eclipse never re-locks one. */
export function isMinigameUnlocked(state: GameState, def: MinigameDefinition): boolean {
  return state.lifetimePeakLevel >= def.unlockLevel;
}

/** payout = rate × reward_seconds × performance, a loss pays LOSS_FLOOR of that, minimum 1. */
export function minigamePayout(rewardRate: number, def: MinigameDefinition, won: boolean, performance: number): number {
  const perf = Math.min(1, Math.max(0, Number.isFinite(performance) ? performance : 0));
  const value = rewardRate * def.rewardSeconds * perf * (won ? 1 : LOSS_FLOOR);
  return Math.max(1, Math.round(value));
}

export function isBetterScore(def: MinigameDefinition, score: number, best: number | undefined): boolean {
  if (!Number.isFinite(score)) return false;
  if (best === undefined) return true;
  return def.lowerIsBetter ? score < best : score > best;
}
