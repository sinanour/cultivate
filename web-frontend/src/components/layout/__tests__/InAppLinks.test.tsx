import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { createPortal } from 'react-dom';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import Link from '@cloudscape-design/components/link';
import { InAppLinks } from '../InAppLinks';

describe('InAppLinks', () => {
  const scrollTo = vi.fn();

  beforeEach(() => {
    scrollTo.mockClear();
    window.scrollTo = scrollTo;
  });

  function renderPage(links: React.ReactNode) {
    const router = createMemoryRouter(
      [
        {
          path: '/',
          element: <InAppLinks><Outlet /></InAppLinks>,
          children: [
            { index: true, element: links },
            { path: '*', element: <p>Other page</p> },
          ],
        },
      ],
      { initialEntries: ['/'] }
    );
    render(<RouterProvider router={router} />);
    scrollTo.mockClear();
    return router;
  }

  /** Clicks the link; returns whether the browser was left to follow it. */
  async function click(init: MouseEventInit = {}) {
    const link = screen.getByText('Target');
    const event = createEvent.click(link, { button: 0, ...init });
    // jsdom cannot load pages: stop it from trying, after reading what the app decided
    let leftToBrowser = false;
    const stop = (e: Event) => {
      leftToBrowser = !e.defaultPrevented;
      e.preventDefault();
    };
    window.addEventListener('click', stop);
    await act(async () => void fireEvent(link, event));
    window.removeEventListener('click', stop);
    return leftToBrowser;
  }

  it('follows a CloudScape link within the app and starts at the top', async () => {
    const router = renderPage(<Link href="/venues/1?tab=a">Target</Link>);
    expect(await click()).toBe(false);
    expect(router.state.location).toMatchObject({ pathname: '/venues/1', search: '?tab=a' });
    expect(screen.getByText('Other page')).toBeInTheDocument();
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('follows links in a portal', async () => {
    const router = renderPage(<>{createPortal(<Link href="/venues/1">Target</Link>, document.body)}</>);
    await click();
    expect(router.state.location.pathname).toBe('/venues/1');
  });

  it.each([
    ['another site', <Link href="https://example.com/a">Target</Link>, {}],
    ['a new tab', <Link href="/venues/1" external>Target</Link>, {}],
    ['an email address', <Link href="mailto:a@example.com">Target</Link>, {}],
    ['a download', <a href="/file.csv" download>Target</a>, {}],
    ['a command-click', <Link href="/venues/1">Target</Link>, { metaKey: true }],
    ['a control-click', <Link href="/venues/1">Target</Link>, { ctrlKey: true }],
  ])('leaves %s to the browser', async (_, link, init) => {
    const router = renderPage(link);
    expect(await click(init)).toBe(true);
    expect(router.state.location.pathname).toBe('/');
  });

  it('does not navigate when the link handles the click itself', async () => {
    const router = renderPage(<Link href="/venues/1" onFollow={(e) => e.preventDefault()}>Target</Link>);
    await click();
    expect(router.state.location.pathname).toBe('/');
  });

  it('keeps the scroll position when only the query changes, and on going back', async () => {
    const router = renderPage(<Link href="/venues/1">Target</Link>);
    await act(() => router.navigate('/?filter=a', { replace: true }));
    expect(scrollTo).not.toHaveBeenCalled();
    await click();
    scrollTo.mockClear();
    await act(() => router.navigate(-1));
    expect(screen.getByText('Target')).toBeInTheDocument();
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
