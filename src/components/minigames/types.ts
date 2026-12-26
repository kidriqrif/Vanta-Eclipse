/**
 * The contract between the Arcade host and a minigame.
 *
 * A game never touches currency, tokens or saves. It plays, then calls `onFinish` exactly
 * once, as soon as the outcome is decided (`useFinishOnce` does this). The host latches on the
 * first call and ignores any later one, leaves the game up for `delayMs`, then pays out,
 * unmounts it (so every timer must be cleared in an effect cleanup) and shows the result banner.
 */
export interface MinigameResult {
  won: boolean;
  /** 0..1 quality of play (accuracy, speed, margin). Payout = live rate × reward seconds × performance. */
  performance: number;
  /** The game's record value, in its definition's `scoreUnit` and `lowerIsBetter` direction. */
  score: number;
  /** One short line for the result banner, e.g. "4 of 5 · avg 312ms". */
  detail: string;
}

export interface MinigameProps {
  /** Call it at once and pass the pause as `delayMs`: a QUIT during the pause then still pays. */
  onFinish: (result: MinigameResult, delayMs?: number) => void;
}

export const clamp01 = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
