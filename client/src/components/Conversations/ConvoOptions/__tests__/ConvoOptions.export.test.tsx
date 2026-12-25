import React from 'react';
import { ToastContext } from '@librechat/client';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TConversation } from 'librechat-data-provider';
import { render, screen, waitFor } from 'test/layout-test-utils';
import { ChatContext } from '~/Providers/ChatContext';
import ConvoOptions from '../ConvoOptions';

const mockGetConversation = jest.fn();
const mockExport = jest.fn();
jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    dataService: {
      ...actual.dataService,
      getConversationById: (...args: unknown[]) => mockGetConversation(...args),
      getAIEndpoints: async () => ({}),
      getStartupConfig: async () => ({}),
    },
  };
});
jest.mock('~/hooks/Conversations/useExportConversation', () => ({
  __esModule: true,
  default: ({ conversation }: { conversation: TConversation }) => ({
    exportConversation: () => mockExport(conversation),
    isExporting: false,
  }),
}));

const record = {
  conversationId: 'conversation-2',
  title: 'An earlier chat',
  endpoint: 'agents',
  promptPrefix: 'Only in the full record',
} as TConversation;

function setup(isActiveConvo = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onRow = jest.fn();
  const chat = { index: 0, conversation: null, setConversation: jest.fn() };
  render(
    <QueryClientProvider client={client}>
      <ToastContext.Provider value={{ showToast: jest.fn() }}>
        <ChatContext.Provider value={chat as never}>
          <div role="presentation" onClick={onRow} onKeyDown={onRow}>
            <ConvoOptions
              conversationId="conversation-2"
              title="An earlier chat"
              retainView={jest.fn()}
              renameHandler={jest.fn()}
              isPopoverActive={true}
              setIsPopoverActive={jest.fn()}
              isActiveConvo={isActiveConvo}
            />
          </div>
        </ChatContext.Provider>
      </ToastContext.Provider>
    </QueryClientProvider>,
  );
  return onRow;
}

const openDialog = async () => {
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Export' }));
  return screen.findByRole('dialog', { name: 'Export conversation' });
};

describe('ConvoOptions export', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetConversation.mockResolvedValue(record);
  });

  it('reads the full record only once the dialog opens, and exports that', async () => {
    setup();
    await screen.findByRole('menuitem', { name: 'Export' });
    expect(mockGetConversation).not.toHaveBeenCalled();
    await openDialog();
    await waitFor(() => expect(mockGetConversation).toHaveBeenCalledTimes(1));
    await waitFor(async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Export' }));
      expect(mockExport).toHaveBeenLastCalledWith(expect.objectContaining(record));
    });
  });

  it('keeps clicks and typing in the dialog from reaching the row', async () => {
    const onRow = setup();
    await openDialog();
    onRow.mockClear();
    await userEvent.type(screen.getByRole('textbox'), 'a b');
    expect(onRow).not.toHaveBeenCalled();
  });
});
