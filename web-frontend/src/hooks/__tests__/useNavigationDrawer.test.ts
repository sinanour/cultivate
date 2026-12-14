import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useNavigationDrawer } from '../useNavigationDrawer';

describe('useNavigationDrawer', () => {
  const originalMatchMedia = window.matchMedia;
  let mobile: boolean;
  let listeners: Set<(event: MediaQueryListEvent) => void>;

  const notifyViewportChange = () =>
    act(() => listeners.forEach((listener) => listener({ matches: mobile } as MediaQueryListEvent)));

  beforeEach(() => {
    mobile = false;
    listeners = new Set();
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: mobile,
      media: query,
      addEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
    }));
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('is open by default on larger screens', () => {
    const { result } = renderHook(() => useNavigationDrawer());
    expect(result.current.navigationOpen).toBe(true);
  });

  it('stays closed after a page load until the user opens it again', () => {
    const first = renderHook(() => useNavigationDrawer());
    act(() => first.result.current.setNavigationOpen(false));
    expect(first.result.current.navigationOpen).toBe(false);
    first.unmount();

    const second = renderHook(() => useNavigationDrawer());
    expect(second.result.current.navigationOpen).toBe(false);
    act(() => second.result.current.setNavigationOpen(true));
    second.unmount();

    const third = renderHook(() => useNavigationDrawer());
    expect(third.result.current.navigationOpen).toBe(true);
  });

  it('starts closed on mobile and does not store changes made there', () => {
    mobile = true;
    const { result } = renderHook(() => useNavigationDrawer());
    expect(result.current.navigationOpen).toBe(false);
    act(() => result.current.setNavigationOpen(true));
    expect(result.current.navigationOpen).toBe(true);
    act(() => result.current.setNavigationOpen(false));
    expect(localStorage.getItem('navigationDrawerOpen')).toBeNull();
  });

  it.each([true, false])('restores the choice (open: %s) after the window is narrowed and widened', (open) => {
    const { result } = renderHook(() => useNavigationDrawer());
    act(() => result.current.setNavigationOpen(open));

    // CloudScape can report its automatic close before the hook has seen the viewport change
    mobile = true;
    act(() => result.current.setNavigationOpen(false));
    notifyViewportChange();
    expect(result.current.navigationOpen).toBe(false);

    mobile = false;
    notifyViewportChange();
    expect(result.current.navigationOpen).toBe(open);
  });
});
