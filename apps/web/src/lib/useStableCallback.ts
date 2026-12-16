import { useCallback, useRef } from 'react';

/**
 * A callback whose identity never changes but which always runs the latest render's code. For handlers
 * passed to the map's cards: a handler that changed identity would re-render every card on each edit.
 */
export function useStableCallback<Args extends unknown[], Result>(callback: (...args: Args) => Result): (...args: Args) => Result {
  const latest = useRef(callback);
  latest.current = callback;
  return useCallback((...args: Args) => latest.current(...args), []);
}
