import { useEffect } from 'react';
import { applyMode, Mode } from '@cloudscape-design/global-styles';
import type { ThemePreference } from '../types';
import { useMediaQuery } from './useMediaQuery';

/**
 * Shows the whole page in the user's theme, following the device's light or dark setting, even as it changes, while
 * the preference is SYSTEM. The script in index.html applies the same rule before the app loads: keep them in step.
 */
export function useApplyTheme(preference: ThemePreference = 'SYSTEM') {
    const deviceIsDark = useMediaQuery('(prefers-color-scheme: dark)');
    const dark = preference === 'DARK' || (preference === 'SYSTEM' && deviceIsDark);

    useEffect(() => {
        // On <body>, Cloudscape's default: it sets the light colours there, so the class must be on <body> or below it
        applyMode(dark ? Mode.Dark : Mode.Light);
    }, [dark]);
}
