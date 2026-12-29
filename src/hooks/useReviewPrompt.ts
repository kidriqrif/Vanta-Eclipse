import { useEffect } from 'react';
import { REVIEW_TAP_QUIET_MS, isReviewDue } from '../game/review';
import { review } from '../services/review';
import { useGameStore } from './useGame';

/** How often an open, idle game checks whether now is a good moment to ask for a review. */
const REVIEW_CHECK_MS = 15_000;

/**
 * Asks Play for an in-app review when the game is calm and the player has come far enough.
 * The reducer owns the cooldown and the cap; this only polls and hands over. The first check
 * comes one interval after launch, so opening the game never starts with a request.
 */
export function useReviewPrompt(): void {
  const store = useGameStore();
  useEffect(() => {
    if (!review.isNative) return;
    // Taps anywhere count; the game state only knows the ones in the arena.
    let lastTap = -Infinity;
    const onTap = (e: PointerEvent) => (lastTap = e.timeStamp);
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      if (performance.now() - lastTap < REVIEW_TAP_QUIET_MS) return;
      // Dialogs a tab opens itself (gear, companions) are not in the game state.
      if (document.querySelector('[aria-modal="true"]')) return;
      if (!isReviewDue(store.getState(), Date.now())) return;
      const res = store.dispatch({ type: 'REVIEW_PROMPTED' });
      if (res.ok) void review.request();
    };
    const id = window.setInterval(check, REVIEW_CHECK_MS);
    window.addEventListener('pointerdown', onTap, true);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('pointerdown', onTap, true);
    };
  }, [store]);
}
