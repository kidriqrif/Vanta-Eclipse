import { nextGuideStep } from './guide';
import { REVIEW_COOLDOWN_MS, REVIEW_MAX_ASKS, REVIEW_MIN_LIFETIME_LEVEL, type GameState } from './state';

/** The Eclipse flash runs for about this long; a review prompt waits for it to finish. */
export const REVIEW_ECLIPSE_QUIET_MS = 2600;
/** No prompt this soon after a tap, so a tapping finger never lands on Play's card. */
export const REVIEW_TAP_QUIET_MS = 5000;

/**
 * Whether now is a good moment to ask for a Play Store review. The player must have climbed far
 * enough, the last ask must be at least the cooldown ago, and the ask cap must not be reached.
 * It also has to be a calm moment: no boss fight or farm hold, no dialog, minigame or guide tip,
 * no Eclipse flash and no tapping. Whether Play actually shows its card is Google's call, and a no is silent.
 */
export function isReviewDue(s: GameState, now: number): boolean {
  if (s.lifetimePeakLevel < REVIEW_MIN_LIFETIME_LEVEL) return false;
  if (s.review.asked >= REVIEW_MAX_ASKS) return false;
  if (s.review.asked > 0 && now - s.review.lastAskedAt < REVIEW_COOLDOWN_MS) return false;
  if (s.combat.mode !== 'NORMAL') return false;
  if (s.ui.pendingOffline !== null || s.ui.worldUnlockModal !== null || s.ui.activeRun !== null) return false;
  if (s.ui.guideOpen) return false;
  if (s.ui.eclipseAt > 0 && now - s.ui.eclipseAt < REVIEW_ECLIPSE_QUIET_MS) return false;
  // A lockout clears the tap history, and an autoclicker is usually still tapping through it.
  if (now < s.ui.tapGuard.lockedUntil + REVIEW_TAP_QUIET_MS) return false;
  const lastTap = s.ui.tapGuard.times[s.ui.tapGuard.times.length - 1];
  if (lastTap !== undefined && now - lastTap < REVIEW_TAP_QUIET_MS) return false;
  if (nextGuideStep(s) !== null) return false;
  return true;
}
