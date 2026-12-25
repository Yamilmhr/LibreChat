import { RecoilRoot } from 'recoil';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { TMessage } from 'librechat-data-provider';
import type { MutableSnapshot } from 'recoil';
import { ephemeralAgentByConvoId } from '~/store/agents';
import RegenerateMenu from '../RegenerateMenu';
import { ChatContext } from '~/Providers';

jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));
jest.mock('~/Providers', () => {
  const { createContext } = jest.requireActual<typeof import('react')>('react');
  return { ChatContext: createContext({}), useAddedChatContext: () => ({ conversation: null }) };
});

const message = { messageId: 'reply-1', conversationId: 'convo-1', text: 'Hi' } as TMessage;
const ask = jest.fn();
const regenerate = jest.fn();
type Chat = React.ContextType<typeof ChatContext>;

const mount = (chat: object = { ask }, mcp: string[] = []) =>
  render(
    <RecoilRoot
      initializeState={({ set }: MutableSnapshot) =>
        set(ephemeralAgentByConvoId('convo-1'), { mcp })
      }
    >
      <ChatContext.Provider value={chat as Chat}>
        <RegenerateMenu message={message} regenerate={regenerate} />
      </ChatContext.Provider>
    </RecoilRoot>,
  );

const trigger = () => screen.getByRole('button', { name: 'com_ui_refine' });
const open = async () => {
  fireEvent.click(trigger());
  return screen.findByRole<HTMLInputElement>('textbox', { name: 'com_ui_refine_placeholder' });
};
const row = (name: string) => screen.getByRole('menuitem', { name });

describe('RegenerateMenu', () => {
  beforeEach(() => {
    ask.mockReset();
    regenerate.mockReset();
  });

  it('runs the answer again only for Try again', async () => {
    mount();
    await open();
    fireEvent.click(row('com_ui_refine_again'));
    expect(regenerate).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
  });

  it.each(['detailed', 'concise', 'academic'])(
    'sends %s as the next message, leaving the answer and the message box alone',
    async (name) => {
      mount();
      await open();
      fireEvent.click(row(`com_ui_refine_${name}`));
      expect(regenerate).not.toHaveBeenCalled();
      expect(ask).toHaveBeenCalledWith(
        { text: `com_ui_refine_${name}_text` },
        { overrideFiles: [], overrideQuotes: [], overrideManualSkills: [], addedConvo: undefined },
      );
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    },
  );

  it('sends what was typed, trimmed, and nothing when blank', async () => {
    mount();
    const input = await open();
    fireEvent.change(input, { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: 'com_ui_refine_send' })).toBeDisabled();
    fireEvent.submit(input);
    expect(ask).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: ' کوتاه‌تر ' } });
    fireEvent.submit(input);
    expect(ask.mock.calls[0][0]).toEqual({ text: 'کوتاه‌تر' });
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    'does not send on Enter that picks a word (%p)',
    async (init) => {
      mount();
      const input = await open();
      fireEvent.change(input, { target: { value: 'word' } });
      expect(fireEvent.keyDown(input, { key: 'Enter', ...init })).toBe(false);
      expect(fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 })).toBe(true);
    },
  );

  it('keeps the typed change when the message is refused', async () => {
    ask.mockReturnValue(false);
    mount();
    const input = await open();
    fireEvent.change(input, { target: { value: 'shorter' } });
    fireEvent.submit(input);
    expect(input).toHaveValue('shorter');
    expect(screen.getByRole('menu')).toBeVisible();
  });

  it('asks for sources only where the paper search is on', async () => {
    const { unmount } = mount();
    await open();
    expect(screen.queryByRole('menuitem', { name: 'com_ui_refine_sources' })).toBeNull();
    unmount();
    mount({ ask }, ['scholar']);
    await open();
    expect(row('com_ui_refine_sources')).toBeInTheDocument();
  });

  it('closes on Escape and gives focus back to its button', async () => {
    /** jsdom lays nothing out, and focus returns only to a button that has a box. */
    const rects = jest
      .spyOn(Element.prototype, 'getClientRects')
      .mockReturnValue([{ width: 10, height: 10 }] as unknown as DOMRectList);
    mount();
    const input = await open();
    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await waitFor(() => expect(trigger()).toHaveFocus());
    rects.mockRestore();
  });

  it('lets the typed text choose its own direction', async () => {
    mount();
    expect(await open()).toHaveAttribute('dir', 'auto');
  });

  it.each([{}, { ask, readOnly: true }])('is absent where nothing can be sent (%p)', (chat) => {
    const { container } = mount(chat);
    expect(container).toBeEmptyDOMElement();
  });
});
