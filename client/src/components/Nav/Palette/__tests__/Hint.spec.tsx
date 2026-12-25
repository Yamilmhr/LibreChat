import { Provider, createStore } from 'jotai';
import { fireEvent, render, screen } from '@testing-library/react';
import { paletteOpenAtom } from '../state';
import Hint from '../Hint';

let mockKeys = 'Ctrl+K';
jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));
jest.mock('~/hooks/useKeyboardShortcuts', () => ({
  useShortcutDisplay: () => mockKeys,
  useShortcutAriaKey: () => 'Control+K',
}));

const mount = (wide?: boolean) => {
  const store = createStore();
  render(
    <Provider store={store}>
      <Hint wide={wide} />
    </Provider>,
  );
  return store;
};

describe('Hint', () => {
  beforeEach(() => {
    mockKeys = 'Ctrl+K';
  });

  it('shows the keys left to right and opens the palette', () => {
    const store = mount();
    expect(screen.getByText('Ctrl+K')).toHaveAttribute('dir', 'ltr');
    fireEvent.click(screen.getByRole('button', { name: 'com_ui_palette' }));
    expect(store.get(paletteOpenAtom)).toBe(true);
  });

  it('keeps only the button where the shortcut is off', () => {
    mockKeys = '';
    mount(true);
    expect(screen.getByRole('button', { name: 'com_ui_palette' })).toBeInTheDocument();
    expect(document.querySelector('kbd')).toBeNull();
  });

  it('shows nothing beside the search field without keys to show', () => {
    mockKeys = '';
    mount();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
