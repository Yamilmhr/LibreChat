import { render, screen } from '@testing-library/react';
import WelcomeBackdrop from '../Backdrop';
import '../Glow';

const PROPERTY = '--theme-welcome-backdrop';

afterEach(() => document.documentElement.style.removeProperty(PROPERTY));

it('paints for a theme that asks for it, out of the way of pointers and screen readers', () => {
  document.documentElement.style.setProperty(PROPERTY, 'glow');
  render(<WelcomeBackdrop />);
  const glow = screen.getByTestId('welcome-glow');
  expect(glow).toHaveAttribute('aria-hidden', 'true');
  expect(glow).toHaveClass('pointer-events-none', 'high-contrast:hidden');
});

it('paints nothing for a theme that does not', () => {
  const { container } = render(<WelcomeBackdrop />);
  expect(container).toBeEmptyDOMElement();
});
