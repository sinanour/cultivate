import { useLayoutEffect, type MouseEvent, type ReactNode } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';

/**
 * Makes the links inside it switch pages within the app instead of reloading it.
 *
 * Links only need an `href`. Those to other sites, those that open in a new tab, and clicks with a modifier key
 * keep their usual behavior, as do links that handle the click themselves. This also covers links in modals and
 * map popups, because React events pass through portals.
 */
export function InAppLinks({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const navigationType = useNavigationType();

  // Start new pages at the top, as a page load would. The browser restores the position on back and forward.
  useLayoutEffect(() => {
    if (navigationType !== 'POP') window.scrollTo(0, 0);
    // Only when the page changes: filters also navigate, to keep the URL up to date
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const handleClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
    if (!link || link.hasAttribute('download') || link.getAttribute('href')?.startsWith('#')) return;
    if ((link.target && link.target !== '_self') || link.origin !== window.location.origin) return;

    event.preventDefault();
    navigate(
      { pathname: link.pathname, search: link.search, hash: link.hash },
      { replace: link.href === window.location.href }
    );
  };

  return (
    // Not a control itself: it receives the clicks, including those by keyboard, of the links inside
    <div style={{ display: 'contents' }} onClick={handleClick}>
      {children}
    </div>
  );
}
