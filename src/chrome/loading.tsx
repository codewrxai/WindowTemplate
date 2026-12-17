import platformLogo from '../assets/platform-logo.svg';

/** The game platform's name, shown on the splash and Home. */
export const PLATFORM_NAME: string = 'Generic';

/**
 * The placeholder shown while the /play route's code downloads (the `Suspense` fallback): the platform mark on the splash
 * background. Static markup, no motion.
 */
export function DefaultGamePreloader() {
  return (
    <div style={{ position: 'fixed', inset: 0, backgroundColor: '#0e1117', display: 'grid', placeItems: 'center', zIndex: 10001 }}>
      <div style={{ position: 'absolute', right: '18px', bottom: '12px', fontFamily: 'system-ui, sans-serif', fontSize: '12px', color: '#e8edf5', opacity: 0.6, letterSpacing: '1.6px', textTransform: 'uppercase' }}>
        {PLATFORM_NAME}
      </div>
      <img src={platformLogo} alt={`${PLATFORM_NAME} logo`} style={{ position: 'absolute', width: '132px' }} />
    </div>
  );
}

export { platformLogo };
