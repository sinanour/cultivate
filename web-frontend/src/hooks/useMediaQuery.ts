import { useState, useEffect } from 'react';

const queryMatches = (query: string): boolean =>
    typeof window !== 'undefined' ? window.matchMedia(query).matches : false;

/**
 * Custom hook to detect media query matches
 * @param query - CSS media query string (e.g., '(max-width: 767px)')
 * @returns boolean indicating if the media query matches
 */
export function useMediaQuery(query: string): boolean {
    const [matches, setMatches] = useState<boolean>(() => queryMatches(query));
    const [currentQuery, setCurrentQuery] = useState(query);

    // A new query is re-evaluated while rendering, rather than in an effect after a render with the stale value
    if (query !== currentQuery) {
        setCurrentQuery(query);
        setMatches(queryMatches(query));
    }

    useEffect(() => {
        if (typeof window === 'undefined') {
            return;
        }

        const mediaQuery = window.matchMedia(query);
        const handleChange = (event: MediaQueryListEvent) => {
            setMatches(event.matches);
        };

        // Older Safari only has the deprecated addListener/removeListener
        if (mediaQuery.addEventListener) {
            mediaQuery.addEventListener('change', handleChange);
            return () => mediaQuery.removeEventListener('change', handleChange);
        }
        mediaQuery.addListener(handleChange);
        return () => mediaQuery.removeListener(handleChange);
    }, [query]);

    return matches;
}
