import { registerWelcomeBackdrop } from './Backdrop';

/** A still, faint pool of the theme's submit color. The high-contrast modes keep the plain surface. */
export default function Glow() {
  return (
    <div
      aria-hidden="true"
      data-testid="welcome-glow"
      className="from-surface-submit/10 dark:from-surface-submit/20 high-contrast:hidden pointer-events-none absolute inset-0 bg-radial to-transparent to-70%"
    />
  );
}

registerWelcomeBackdrop('glow', Glow);
