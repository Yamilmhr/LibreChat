import { RecoilRoot } from 'recoil';
import { Provider, createStore } from 'jotai';
import { QueryKeys } from 'librechat-data-provider';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { paletteOpenAtom } from '../state';
import Palette from '../Palette';

const mockNavigate = jest.fn();
const mockSelectSpec = jest.fn();
const mockNewChat = jest.fn();
const mockConversations = jest.fn();
let mockSearchStatus = 'disabled';

jest.mock('~/hooks/useKeyboardShortcuts', () => ({
  isMac: false,
  useShortcutActions: () => [
    { id: 'newChat', labelKey: 'com_ui_new_chat', run: mockNewChat },
    { id: 'openSettings', labelKey: 'com_nav_settings', run: jest.fn() },
    { id: 'submitMessage', labelKey: 'com_shortcut_send_message', run: jest.fn() },
  ],
  resolveShortcutBindings: () =>
    new Map([['newChat', jest.requireActual('@librechat/chat').parseBinding('Control+Shift+O')]]),
}));

jest.mock('~/data-provider', () => ({
  useGetStartupConfig: () => ({
    data: {
      modelSpecs: {
        list: [
          {
            name: 'research',
            label: 'پژوهش',
            description: 'Research with real papers',
            mcpServers: ['scholar'],
            webSearch: true,
            conversation_starters: ['مرور ادبیات'],
          },
          {
            name: 'coder',
            label: { en: 'Coder', fa: 'برنامه‌نویس' },
            description: 'Programming help',
          },
        ],
      },
    },
  }),
  useGetEndpointsQuery: () => ({ data: {} }),
  useConversationsInfiniteQuery: (params: unknown) => mockConversations(params),
}));

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
  useDebounce: <T,>(value: T) => value,
  useNewConvo: () => ({ newConversation: jest.fn() }),
  useGetConversation: () => jest.fn(),
  useClockFormat: () => false,
}));

jest.mock('~/components/Chat/Menus/Endpoints/components/SpecIcon', () => () => null);
jest.mock('~/hooks/Conversations/useOpenConversationId', () => () => () => 'current-convo');
jest.mock('~/hooks/Conversations/useNavigateToConvo', () => () => ({
  navigateToConvo: mockNavigate,
}));
jest.mock('~/hooks/Nav/useSidebarReadiness', () => ({
  useSearchEnabledStatus: () => mockSearchStatus,
}));
jest.mock(
  '~/hooks/useLocalizedConfig',
  () =>
    () =>
    (value: unknown, fallback = '') =>
      typeof value === 'string'
        ? value
        : ((value as Record<string, string> | undefined)?.en ?? fallback),
);
jest.mock('~/hooks/Input/useSelectMention', () => () => ({ onSelectSpec: mockSelectSpec }));

const listing = (titles: string[], extra: object = {}) => ({
  data: {
    pages: [
      {
        conversations: titles.map((title, index) => ({ conversationId: `c${index}`, title })),
        nextCursor: null,
      },
    ],
  },
  isError: false,
  isFetching: false,
  ...extra,
});

function renderOpen() {
  const store = createStore();
  store.set(paletteOpenAtom, true);
  const client = new QueryClient();
  client.setQueryData([QueryKeys.messages, 'c1'], [{ text: 'First' }, { text: 'Last  words' }]);
  render(
    <RecoilRoot>
      <QueryClientProvider client={client}>
        <Provider store={store}>
          <Palette />
        </Provider>
      </QueryClientProvider>
    </RecoilRoot>,
  );
  return { store, client, input: screen.getByRole('combobox') };
}

const options = () => screen.getAllByRole('option').map((option) => option.textContent);

beforeEach(() => {
  jest.useFakeTimers();
  mockSearchStatus = 'disabled';
  mockConversations.mockReturnValue(listing(['مقاله‌ی فوتوولتائیک', 'Thesis outline']));
  [mockNavigate, mockSelectSpec, mockNewChat].forEach((mock) => mock.mockClear());
});

afterEach(() => {
  jest.useRealTimers();
});

describe('Palette', () => {
  it('opens on recent chats, then models, then commands, hiding composer-only commands', () => {
    renderOpen();

    const groups = within(screen.getByRole('listbox'))
      .getAllByRole('group')
      .map((group) => group.getAttribute('aria-labelledby'));
    expect(groups).toHaveLength(3);
    expect(options()[0]).toContain('مقاله‌ی فوتوولتائیک');
    expect(screen.getByRole('group', { name: 'com_ui_chats' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'com_ui_palette_models' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Coder/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /com_ui_new_chat/ })).toHaveTextContent(
      'Ctrl+Shift+O',
    );
    expect(screen.queryByRole('option', { name: /com_shortcut_send_message/ })).toBeNull();
  });

  it('runs the chosen command after the palette closes', () => {
    const { store, input } = renderOpen();

    fireEvent.change(input, { target: { value: 'new' } });
    expect(options()[0]).toContain('com_ui_new_chat');
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(store.get(paletteOpenAtom)).toBe(false);
    expect(mockNewChat).not.toHaveBeenCalled();
    act(() => {
      jest.runAllTimers();
    });
    expect(mockNewChat).toHaveBeenCalledTimes(1);
  });

  it('moves the active option with the arrow keys and wraps around', () => {
    const { input } = renderOpen();
    const all = screen.getAllByRole('option');

    expect(all[0]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(all[1]).toHaveAttribute('aria-selected', 'true');
    expect(input).toHaveAttribute('aria-activedescendant', all[1].id);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(all[all.length - 1]).toHaveAttribute('aria-selected', 'true');
  });

  it('filters recent chats here when the server has no search, Arabic letters included', () => {
    const { input } = renderOpen();

    fireEvent.change(input, { target: { value: 'مقالهي' } });

    expect(screen.getByRole('option', { name: /مقاله‌ی فوتوولتائیک/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Thesis/ })).toBeNull();
    expect(mockConversations).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: undefined }),
    );
  });

  it('asks the server when it can search, and opens the chosen chat', () => {
    mockSearchStatus = 'enabled';
    const { input } = renderOpen();
    mockConversations.mockReturnValue(listing(['Matched on the server']));

    fireEvent.change(input, { target: { value: 'solar' } });
    expect(mockConversations).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'solar', sortBy: 'updatedAt' }),
    );
    fireEvent.click(screen.getByRole('option', { name: /Matched on the server/ }));
    act(() => {
      jest.runAllTimers();
    });

    expect(mockNavigate).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'c0' }), {
      currentConvoId: 'current-convo',
    });
  });

  it('selects a model spec by its label or description', () => {
    const { input } = renderOpen();

    fireEvent.change(input, { target: { value: 'papers' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    act(() => {
      jest.runAllTimers();
    });

    expect(mockSelectSpec).toHaveBeenCalledWith(expect.objectContaining({ name: 'research' }));
  });

  it('says so when chats are being searched or could not be searched', () => {
    mockConversations.mockReturnValue({ data: undefined, isError: false, isFetching: true });
    const { input } = renderOpen();
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(screen.getByText('com_ui_palette_searching')).toBeInTheDocument();

    mockConversations.mockReturnValue({ data: undefined, isError: true, isFetching: false });
    fireEvent.change(input, { target: { value: 'zzzz' } });
    expect(screen.getByText('com_ui_palette_chats_failed')).toBeInTheDocument();
  });

  it('shows nothing found for a query nothing answers', () => {
    const { input } = renderOpen();

    fireEvent.change(input, { target: { value: 'qqqqqq' } });

    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByRole('status')).toHaveTextContent('com_ui_nothing_found');
  });

  it('shows one kind of result at a time, and goes back to typing', () => {
    const { input } = renderOpen();
    const filters = within(screen.getByRole('group', { name: 'com_ui_filter' }));

    fireEvent.click(filters.getByRole('button', { name: 'com_ui_palette_models' }));
    expect(input).toHaveFocus();
    expect(filters.getByRole('button', { name: 'com_ui_palette_models' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(options()).toHaveLength(2);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { name: /Coder/ })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(filters.getByRole('button', { name: 'com_ui_all_proper' }));
    expect(screen.getAllByRole('option').length).toBeGreaterThan(2);
  });

  it('marks what matched', () => {
    const { input } = renderOpen();
    fireEvent.change(input, { target: { value: 'مقالهي' } });
    const row = screen.getByRole('option', { name: /مقاله‌ی فوتوولتائیک/ });
    expect(row.querySelector('mark')).toHaveTextContent('مقاله‌ی');
  });

  it('previews the highlighted row from what is already held', () => {
    const { client, input } = renderOpen();
    const fetching = jest.spyOn(client, 'fetchQuery');
    const preview = within(screen.getByRole('complementary', { name: 'com_ui_preview' }));

    expect(preview.getByText('مقاله‌ی فوتوولتائیک')).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(preview.getByText('Last words')).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(preview.getByText('scholar')).toBeInTheDocument();
    expect(preview.getByText('com_ui_web_search')).toBeInTheDocument();
    expect(preview.getByText('مرور ادبیات')).toBeInTheDocument();
    expect(fetching).not.toHaveBeenCalled();
    expect(client.isFetching()).toBe(0);
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    'does not run a row on Enter that picks a word (%p)',
    (init) => {
      const { store, input } = renderOpen();
      fireEvent.keyDown(input, { key: 'Enter', ...init });
      expect(store.get(paletteOpenAtom)).toBe(true);
    },
  );

  it('closes on Escape, with results and without', () => {
    const { store, input } = renderOpen();
    fireEvent.change(input, { target: { value: 'qqqqqq' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(store.get(paletteOpenAtom)).toBe(false);
    act(() => store.set(paletteOpenAtom, true));
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(store.get(paletteOpenAtom)).toBe(false);
  });

  it('gives focus back to where it was opened from', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const { store, input } = renderOpen();
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: 'Escape' });
    act(() => {
      jest.runAllTimers();
    });
    expect(store.get(paletteOpenAtom)).toBe(false);
    expect(opener).toHaveFocus();
    opener.remove();
  });
});
