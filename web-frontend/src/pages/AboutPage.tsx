import { useState } from 'react';
import ContentLayout from '@cloudscape-design/components/content-layout';
import Header from '@cloudscape-design/components/header';
import SpaceBetween from '@cloudscape-design/components/space-between';
import Container from '@cloudscape-design/components/container';
import Box from '@cloudscape-design/components/box';
import Link from '@cloudscape-design/components/link';
import { LOGO_PATH } from '../components/common/logoPath';
import { CONTENT_FADE_MS, LOGO_DRAW_MS, LOGO_MOVE_MS, useLogoIntro } from '../hooks/useLogoIntro';
import { useMediaQuery } from '../hooks/useMediaQuery';
import styles from './AboutPage.mobile.module.css';

const LOGO_ALT = 'Cultivate App Icon';

/** The logo's circles, drawn progressively when this mounts, in the place and size of the logo image */
function DrawnCircles({ paused = false, onDrawn }: { paused?: boolean; onDrawn?: () => void }) {
  return (
    <svg className={styles.aboutIconImage} viewBox="0 0 100 100" role="img" aria-label={LOGO_ALT}>
      <path
        className={paused ? undefined : styles.aboutDrawnStroke}
        style={{ animationDuration: `${LOGO_DRAW_MS}ms` }}
        onAnimationEnd={onDrawn}
        d={LOGO_PATH}
        pathLength={1}
        fill="none"
        stroke="#D4AF37"
        strokeWidth="4"
      />
    </svg>
  );
}

export default function AboutPage() {
  const { pageRef, slotRef, placement, phase } = useLogoIntro();
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  // Counts clicks on the logo while it is being redrawn, so that each one starts over; 0 when it is not
  const [redraw, setRedraw] = useState(0);
  const contentHidden = phase === 'waiting' || phase === 'drawing' || phase === 'moving';

  return (
    <div ref={pageRef} className={styles.aboutPage}>
      {/* Only transparent while hidden, so that screen readers need not wait for the animation */}
      <div
        className={contentHidden ? styles.aboutContentHidden : undefined}
        style={{ transition: phase === 'revealing' ? `opacity ${CONTENT_FADE_MS}ms ease-in` : undefined }}
        data-testid="about-content"
      >
        <ContentLayout
          header={
            <Header variant="h1">
              About Cultivate
            </Header>
          }
        >
          <div style={{ 
            display: 'flex', 
            flexDirection: 'column', 
            minHeight: 'calc(100vh - 200px)',
            justifyContent: 'space-between'
          }}>
            <SpaceBetween size="l">
              {/* App Icon and Description */}
              <Container>
                <div className={styles.aboutIconContainer}>
                  <div ref={slotRef} className={styles.aboutIcon}>
                    {redraw > 0 ? (
                      <DrawnCircles key={redraw} onDrawn={() => setRedraw(0)} />
                    ) : (
                      <img src="/icon-no-bg.svg" alt={LOGO_ALT} className={styles.aboutIconImage} />
                    )}
                    {phase === 'done' && !reducedMotion && (
                      <button
                        type="button"
                        className={styles.aboutIconButton}
                        aria-label="Replay logo animation"
                        onClick={() => setRedraw((count) => count + 1)}
                      />
                    )}
                  </div>
                  <Box variant="p" fontSize="body-m" className={styles.aboutDescription}>
                    The Cultivate logo incorporates themes of concentric circles as well as expanding 
                    nuclei. The fact that the circles are not perfectly concentric is a reflection of the 
                    organic nature of this growth. Careful examination of the three circles will reveal
                    a representation of a person raising their arms in supplication of the Blessed Beauty.
                  </Box>
                </div>
              </Container>

              {/* Universal House of Justice Excerpt */}
              <SpaceBetween size="m">
                <Box variant="p" fontSize="body-m" color="text-body-secondary">
                  <em>
                    "The Formative Age is that critical period in the Faith's development in which 
                    the friends increasingly come to appreciate the mission with which Bahá'u'lláh 
                    has entrusted them, deepen their understanding of the meaning and implications 
                    of His revealed Word, and systematically <strong>cultivate</strong> capacity—their own and that 
                    of others—in order to put into practice His teachings for the betterment of the world."
                  </em>
                </Box>
                <Box variant="p" fontSize="body-s" color="text-body-secondary" textAlign="right">
                  — The Universal House of Justice
                </Box>
              </SpaceBetween>

              {/* Disclaimer */}
              <Box variant="p" fontSize="body-m">
                This software is an individual initiative to help communities more systematically 
                track their growth, and has not been officially sponsored by any Bahá'í Institution.
              </Box>
            </SpaceBetween>

            {/* Link to Official Website - Sticks to bottom when space available */}
            <div style={{ marginTop: '20px' }}>
              <Box variant="p" fontSize="body-m" textAlign="center">
                Learn more about the Bahá'í Faith at{' '}
                <Link href="https://www.bahai.org" external>
                  www.bahai.org
                </Link>
              </Box>
            </div>
          </div>
        </ContentLayout>
      </div>

      {/* The circles alone are drawn large in the center. They then shrink into place over the logo on the page as the
          background fades in, and that logo takes over. */}
      {phase !== 'done' && (
        <div
          className={`${styles.aboutIcon} ${styles.aboutIntroLogo}`}
          style={{
            visibility: phase === 'waiting' ? 'hidden' : undefined,
            transform: `translate(${placement.x}px, ${placement.y}px) scale(${placement.scale})`,
            backgroundColor: phase === 'waiting' || phase === 'drawing' ? 'transparent' : undefined,
            transition:
              phase === 'moving'
                ? `transform ${LOGO_MOVE_MS}ms ease-out, background-color ${LOGO_MOVE_MS}ms ease-out`
                : undefined,
          }}
          aria-hidden="true"
          data-testid="about-intro-logo"
        >
          <DrawnCircles paused={phase === 'waiting'} />
        </div>
      )}
    </div>
  );
}
