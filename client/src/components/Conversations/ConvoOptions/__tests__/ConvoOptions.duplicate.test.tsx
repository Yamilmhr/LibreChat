import React from 'react';
import { ToastContext } from '@librechat/client';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TConversation } from 'librechat-data-provider';
import { act, render, screen, waitFor } from 'test/layout-test-utils';
import { ChatContext } from '~/Providers/ChatContext';
import ConvoOptions from '../ConvoOptions';

const mockDuplicate = jest.fn();
jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    dataService: {
      ...actual.dataService,
      duplicateConversation: (...args: unknown[]) => mockDuplicate(...args),
      getAIEndpoints: async () => ({}),
      getStartupConfig: async () => ({}),
    },
  };
});

const mockNavigate = jest.fn();
jest.mock('~/hooks/Conversations/useNavigateToConvo', () => ({
  __esModule: true,
  default: () => ({ navigateToConvo: mockNavigate }),
}));
let mockOpen = 'conversation-1';
jest.mock('~/hooks/Conversations/useOpenConversationId', () => ({
  __esModule: true,
  default: () => () => mockOpen,
}));

const copy = { conversationId: 'copy', title: 'An earlier chat' } as TConversation;
const showToast = jest.fn();
const toggleNav = jest.fn((after?: () => void) => after?.());

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const chat = { index: 0, conversation: null, setConversation: jest.fn() };
  render(
    <QueryClientProvider client={client}>
      <ToastContext.Provider value={{ showToast }}>
        <ChatContext.Provider value={chat as never}>
          <ConvoOptions
            conversationId="conversation-2"
            title="An earlier chat"
            retainView={jest.fn()}
            renameHandler={jest.fn()}
            toggleNav={toggleNav}
            isPopoverActive={true}
            setIsPopoverActive={jest.fn()}
            isActiveConvo={false}
          />
        </ChatContext.Provider>
      </ToastContext.Provider>
    </QueryClientProvider>,
  );
}

const item = () => screen.findByRole('menuitem', { name: 'Duplicate' });

describe('ConvoOptions duplicate', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOpen = 'conversation-1';
  });

  it('copies the chat once however often it is asked, then opens the copy', async () => {
    let finish: (value: object) => void = () => undefined;
    mockDuplicate.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    setup();
    await userEvent.click(await item());
    await waitFor(async () => expect(await item()).toHaveAttribute('aria-disabled', 'true'));
    await userEvent.click(await item(), { pointerEventsCheck: 0 });
    expect(mockDuplicate).toHaveBeenCalledTimes(1);
    expect(mockDuplicate).toHaveBeenCalledWith({ conversationId: 'conversation-2' });

    await act(async () => finish({ conversation: copy, messages: [] }));
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith(copy, { currentConvoId: 'conversation-1' }),
    );
    expect(toggleNav).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'success' }));
  });

  it('leaves a reader who has moved to another chat where they are', async () => {
    mockDuplicate.mockImplementation(async () => {
      mockOpen = 'conversation-9';
      return { conversation: copy, messages: [] };
    });
    setup();
    await userEvent.click(await item());
    await waitFor(() =>
      expect(showToast).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'success' })),
    );
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('says so when the copy fails, and can be asked again', async () => {
    mockDuplicate.mockRejectedValue(new Error('offline'));
    setup();
    await userEvent.click(await item());
    await waitFor(() =>
      expect(showToast).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'error' })),
    );
    expect(mockNavigate).not.toHaveBeenCalled();
    await waitFor(async () => expect(await item()).not.toHaveAttribute('aria-disabled', 'true'));
  });
});
