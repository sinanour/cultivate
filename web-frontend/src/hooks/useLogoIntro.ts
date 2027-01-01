import { useEffect, useRef, useState } from 'react';
import { useMediaQuery } from './useMediaQuery';

// Durations in milliseconds. Drawing takes as long as it does in the login animation.
export const LOGO_DRAW_MS = 2000;
export const LOGO_MOVE_MS = 900;
export const CONTENT_FADE_MS = 700;

// The circles' share of the space beside the navigation while they are drawn, and the most of its height they may take
const DRAWN_WIDTH_SHARE = 0.5;
const MAX_HEIGHT_SHARE = 0.8;
// The outer circle's diameter, with its stroke, as a share of the logo's box (see LOGO_PATH)
const CIRCLES_SHARE = 0.76;

export type LogoIntroPhase = 'waiting' | 'drawing' | 'moving' | 'revealing' | 'done';

/** Where the animated logo is, from the page's top left corner, and its size relative to its final size */
interface LogoPlacement {
  x: number;
  y: number;
  scale: number;
}

const UNPLACED: LogoPlacement = { x: 0, y: 0, scale: 1 };

/**
 * Runs a page's logo introduction each time the page mounts: the logo is drawn large in the center of the space below
 * the page bars and beside the navigation, shrinks into its place on the page, and then the rest of the page fades in.
 *
 * Attach pageRef to the positioned element that holds the page and the animated logo, and slotRef to the logo's final
 * place. The animated logo sits at the page's top left corner, transformed by placement from its own top left corner.
 * Skipped for users who prefer reduced motion.
 */
export function useLogoIntro() {
  const pageRef = useRef<HTMLDivElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<LogoIntroPhase>('waiting');
  const [placement, setPlacement] = useState(UNPLACED);
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

  useEffect(() => {
    if (reducedMotion) return;

    const timers: ReturnType<typeof setTimeout>[] = [];

    // Measure on the next frame, once navigation has scrolled the window to the top
    const frame = requestAnimationFrame(() => {
      setPlacement(centerPlacement(pageRef.current, slotRef.current));
      setPhase('drawing');
      timers.push(
        setTimeout(() => {
          // Measured now rather than at the start, in case the layout has changed since
          setPlacement(slotPlacement(pageRef.current, slotRef.current));
          setPhase('moving');
        }, LOGO_DRAW_MS),
        setTimeout(() => setPhase('revealing'), LOGO_DRAW_MS + LOGO_MOVE_MS),
        setTimeout(() => setPhase('done'), LOGO_DRAW_MS + LOGO_MOVE_MS + CONTENT_FADE_MS),
      );
    });

    return () => {
      cancelAnimationFrame(frame);
      timers.forEach(clearTimeout);
    };
  }, [reducedMotion]);

  return { pageRef, slotRef, placement, phase: reducedMotion ? ('done' as const) : phase };
}

/** The logo's final place, at its final size */
function slotPlacement(page: HTMLElement | null, slot: HTMLElement | null): LogoPlacement {
  if (!page || !slot) return UNPLACED;
  const pageRect = page.getBoundingClientRect();
  const slotRect = slot.getBoundingClientRect();
  return { x: slotRect.left - pageRect.left, y: slotRect.top - pageRect.top, scale: 1 };
}

/** Enlarged, in the center of the visible space that the top bars and side navigation leave */
function centerPlacement(page: HTMLElement | null, slot: HTMLElement | null): LogoPlacement {
  if (!page || !slot?.offsetWidth) return UNPLACED;
  const pageRect = page.getBoundingClientRect();
  const bars = Array.from(document.querySelectorAll('[data-page-bar]'));
  const top = Math.max(0, ...bars.map((bar) => bar.getBoundingClientRect().bottom));
  const circlesSize = Math.min(pageRect.width * DRAWN_WIDTH_SHARE, (window.innerHeight - top) * MAX_HEIGHT_SHARE);
  const scale = circlesSize / (slot.offsetWidth * CIRCLES_SHARE);
  return {
    // The page spans the width beside the navigation
    x: (pageRect.width - slot.offsetWidth * scale) / 2,
    y: (top + window.innerHeight - slot.offsetHeight * scale) / 2 - pageRect.top,
    scale,
  };
}
