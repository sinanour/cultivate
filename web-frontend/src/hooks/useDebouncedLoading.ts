import { useState, useEffect } from 'react';

/**
 * Custom hook that debounces a loading state to prevent flicker from quick requests.
 * The loading indicator will only appear if the loading state persists for at least the specified delay.
 * 
 * @param isLoading - The actual loading state from the query
 * @param delay - Delay in milliseconds before showing loading indicator (default: 500ms)
 * @returns Debounced loading state
 */
export function useDebouncedLoading(isLoading: boolean, delay: number = 500): boolean {
  const [debouncedLoading, setDebouncedLoading] = useState(false);

  useEffect(() => {
    if (!isLoading) return;

    // Show the loading indicator only once loading has lasted for the delay
    const timer = setTimeout(() => {
      setDebouncedLoading(true);
    }, delay);

    // When loading completes (or the delay changes), cancel the timer and reset for the next load
    return () => {
      clearTimeout(timer);
      setDebouncedLoading(false);
    };
  }, [isLoading, delay]);

  // Hidden as soon as loading completes, without waiting for the reset above to render
  return isLoading && debouncedLoading;
}
