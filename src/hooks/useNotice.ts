import { useEffect, useState } from 'react';

/** A message that clears itself after `ms`. It is an object, so showing the same text again restarts the clock. */
export function useNotice<T extends object>(ms: number) {
  const [notice, setNotice] = useState<T | null>(null);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), ms);
    return () => clearTimeout(t);
  }, [notice, ms]);
  return [notice, setNotice] as const;
}
