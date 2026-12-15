import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useApplyTheme } from '../useApplyTheme';
import type { ThemePreference } from '../../types';

/** A device whose light or dark setting the test can change */
function mockDevice(dark: boolean) {
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query === '(prefers-color-scheme: dark)' && dark,
        media: query,
        addEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
        removeEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
    }));
    return {
        set(nowDark: boolean) {
            dark = nowDark;
            act(() => listeners.forEach((listener) => listener({ matches: nowDark } as MediaQueryListEvent)));
        },
    };
}

const isDark = () => document.body.classList.contains('awsui-dark-mode');

describe('useApplyTheme', () => {
    beforeEach(() => document.body.classList.remove('awsui-dark-mode'));
    afterEach(() => document.body.classList.remove('awsui-dark-mode'));

    it.each<[ThemePreference | undefined, boolean, boolean]>([
        ['SYSTEM', false, false],
        ['SYSTEM', true, true],
        [undefined, true, true],
        ['LIGHT', true, false],
        ['DARK', false, true],
    ])('shows %s on a device in %s dark mode as dark: %s', (preference, deviceDark, expected) => {
        mockDevice(deviceDark);
        renderHook(() => useApplyTheme(preference));
        expect(isDark()).toBe(expected);
    });

    it('follows the device as its setting changes, unless a theme was chosen', () => {
        const device = mockDevice(false);
        const { rerender } = renderHook(({ preference }) => useApplyTheme(preference), {
            initialProps: { preference: 'SYSTEM' as ThemePreference },
        });
        device.set(true);
        expect(isDark()).toBe(true);

        rerender({ preference: 'LIGHT' });
        expect(isDark()).toBe(false);
        device.set(true);
        expect(isDark()).toBe(false);
    });
});
