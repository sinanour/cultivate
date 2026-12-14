import { useCallback, useState } from 'react';
import { useMediaQuery } from './useMediaQuery';
import { BREAKPOINTS } from '../utils/responsive';

const STORAGE_KEY = 'navigationDrawerOpen';

function readStoredOpen(): boolean {
  try {
    // Open unless the user has closed it
    return localStorage.getItem(STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

/**
 * Open/closed state of the left navigation drawer.
 *
 * On larger screens the user's choice is kept in localStorage, so it survives the full page loads that
 * in-page links trigger. On mobile the drawer covers the page, so it always starts closed and its state
 * is never stored.
 */
export function useNavigationDrawer() {
  const isMobile = useMediaQuery(BREAKPOINTS.mobile);
  const [desktopOpen, setDesktopOpen] = useState(readStoredOpen);
  const [mobileOpen, setMobileOpen] = useState(false);

  // Start closed each time the window becomes narrow
  const [wasMobile, setWasMobile] = useState(isMobile);
  if (isMobile !== wasMobile) {
    setWasMobile(isMobile);
    setMobileOpen(false);
  }

  const setNavigationOpen = useCallback((open: boolean) => {
    // Ask the browser rather than use isMobile, which can be a render behind: CloudScape closes the
    // drawer itself when the window becomes narrow, and that must not be stored as the user's choice
    if (window.matchMedia(BREAKPOINTS.mobile).matches) {
      setMobileOpen(open);
      return;
    }
    setDesktopOpen(open);
    try {
      localStorage.setItem(STORAGE_KEY, String(open));
    } catch (error) {
      console.error('Failed to save navigation drawer state to localStorage:', error);
    }
  }, []);

  return { isMobile, navigationOpen: isMobile ? mobileOpen : desktopOpen, setNavigationOpen };
}
