import { useEffect, useRef } from 'react';
import type { MinigameProps, MinigameResult } from './types';

/**
 * Reports a decided result to the host exactly once. The host keeps the game up for `delayMs`,
 * so the final board stays readable.
 */
export function useFinishOnce(result: MinigameResult | null, onFinish: MinigameProps['onFinish'], delayMs: number): void {
  const sent = useRef(false);
  useEffect(() => {
    if (!result || sent.current) return;
    sent.current = true;
    onFinish(result, delayMs);
  }, [result, onFinish, delayMs]);
}
