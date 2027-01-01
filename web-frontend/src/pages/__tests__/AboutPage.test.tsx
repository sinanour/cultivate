import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import AboutPage from '../AboutPage';
import { CONTENT_FADE_MS, LOGO_DRAW_MS, LOGO_MOVE_MS } from '../../hooks/useLogoIntro';
import styles from '../AboutPage.mobile.module.css';

describe('AboutPage', () => {
  it('should render the Cultivate app icon', () => {
    render(<AboutPage />);
    const icon = screen.getByAltText('Cultivate App Icon');
    expect(icon).toBeInTheDocument();
    expect(icon).toHaveAttribute('src', '/icon-no-bg.svg');
  });

  it('should display the Universal House of Justice excerpt', () => {
    render(<AboutPage />);
    const excerpt = screen.getByText(/The Formative Age is that critical period/i);
    expect(excerpt).toBeInTheDocument();
  });

  it('should display attribution to the Universal House of Justice', () => {
    render(<AboutPage />);
    const attribution = screen.getByText(/— The Universal House of Justice/i);
    expect(attribution).toBeInTheDocument();
  });

  it('should display the disclaimer about individual initiative', () => {
    render(<AboutPage />);
    const disclaimer = screen.getByText(/This software is an individual initiative/i);
    expect(disclaimer).toBeInTheDocument();
    expect(disclaimer).toHaveTextContent(/has not been officially sponsored by any Bahá'í Institution/i);
  });

  it('should provide a link to the official Bahá\'í website', () => {
    render(<AboutPage />);
    const link = screen.getByRole('link', { name: /www\.bahai\.org/i });
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute('href', 'https://www.bahai.org');
  });

  it('should display the About Cultivate header', () => {
    render(<AboutPage />);
    const header = screen.getByText('About Cultivate');
    expect(header).toBeInTheDocument();
  });

  it('should display the logo description', () => {
    render(<AboutPage />);
    const description = screen.getByText(/The Cultivate logo incorporates themes of concentric circles/i);
    expect(description).toBeInTheDocument();
    expect(description).toHaveTextContent(/representation of a person raising their arms in supplication of the Blessed Beauty/i);
  });
});

describe('AboutPage logo introduction', () => {
  const FRAME_MS = 20;
  const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should draw the logo, move it into place, and only then reveal the content', () => {
    vi.useFakeTimers();
    render(<AboutPage />);
    const logo = screen.getByTestId('about-intro-logo');
    const content = screen.getByTestId('about-content');

    advance(FRAME_MS);
    expect(logo).toBeVisible();
    expect(logo.style.transition).toBe('');
    expect(logo.style.backgroundColor).toBe('transparent');
    expect(content).toHaveClass(styles.aboutContentHidden);

    advance(LOGO_DRAW_MS);
    expect(logo.style.transition).toMatch(/transform .*ease-out, background-color .*ease-out/);
    expect(logo.style.backgroundColor).toBe('');
    expect(logo.style.transform).toContain('scale(1)');
    expect(content).toHaveClass(styles.aboutContentHidden);

    advance(LOGO_MOVE_MS);
    expect(content).not.toHaveClass(styles.aboutContentHidden);

    advance(CONTENT_FADE_MS);
    expect(screen.queryByTestId('about-intro-logo')).not.toBeInTheDocument();
  });

  it('should redraw the circles in place each time the finished logo is clicked', () => {
    vi.useFakeTimers();
    render(<AboutPage />);
    expect(screen.queryByRole('button', { name: 'Replay logo animation' })).not.toBeInTheDocument();
    advance(FRAME_MS + LOGO_DRAW_MS + LOGO_MOVE_MS + CONTENT_FADE_MS);

    const button = screen.getByRole('button', { name: 'Replay logo animation' });
    fireEvent.click(button);
    const firstDrawing = screen.getByLabelText('Cultivate App Icon');
    expect(firstDrawing.querySelector('path')).toHaveClass(styles.aboutDrawnStroke);

    // A click while it is being drawn starts over
    fireEvent.click(button);
    expect(screen.getByLabelText('Cultivate App Icon')).not.toBe(firstDrawing);
    expect(screen.getByTestId('about-content')).not.toHaveClass(styles.aboutContentHidden);
  });

  it('should play again on each visit', () => {
    vi.useFakeTimers();
    const { unmount } = render(<AboutPage />);
    advance(FRAME_MS + LOGO_DRAW_MS + LOGO_MOVE_MS + CONTENT_FADE_MS);
    unmount();

    render(<AboutPage />);
    expect(screen.getByTestId('about-intro-logo')).toBeInTheDocument();
  });

  it('should show the page at once when the user prefers reduced motion', () => {
    const matchMedia = vi.mocked(window.matchMedia);
    const original = matchMedia.getMockImplementation()!;
    matchMedia.mockImplementation((query) => ({ ...original(query), matches: query.includes('reduced-motion') }));
    try {
      render(<AboutPage />);
      expect(screen.queryByTestId('about-intro-logo')).not.toBeInTheDocument();
      expect(screen.getByTestId('about-content')).not.toHaveClass(styles.aboutContentHidden);
      expect(screen.queryByRole('button', { name: 'Replay logo animation' })).not.toBeInTheDocument();
    } finally {
      matchMedia.mockImplementation(original);
    }
  });
});
