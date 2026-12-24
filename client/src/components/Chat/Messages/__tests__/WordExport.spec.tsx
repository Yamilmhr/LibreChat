import { act, fireEvent, render, screen } from '@testing-library/react';
import type { TMessage } from 'librechat-data-provider';
import WordExport from '../WordExport';

const mockWord = { enabled: true, isSaving: false, save: jest.fn() };
const mockSearch = jest.fn();

jest.mock('~/hooks/Files/useWord', () => ({ __esModule: true, default: () => mockWord }));
jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));
jest.mock('@librechat/chat/components', () => ({
  MessageAction: ({ children, ...props }: React.ComponentPropsWithoutRef<'button'>) => (
    <button {...props}>{children}</button>
  ),
  useAttachments: () => ({ attachments: [], searchResults: mockSearch() }),
}));

const message = {
  messageId: 'reply-1',
  conversationId: 'convo-1',
  isCreatedByUser: false,
  text: '# مقاله من\n\nمتن',
} as TMessage;

describe('WordExport', () => {
  beforeEach(() => {
    mockWord.enabled = true;
    mockWord.isSaving = false;
    mockWord.save.mockReset().mockResolvedValue(true);
    mockSearch.mockReturnValue({});
  });

  it('is absent while the deployment has Word export off', () => {
    mockWord.enabled = false;
    const { container } = render(<WordExport message={message} onClose={jest.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('saves the answer under its first heading, then closes the menu', async () => {
    const onClose = jest.fn();
    render(<WordExport message={message} onClose={onClose} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'com_ui_word_download' }));
    });
    const [name, options] = mockWord.save.mock.calls[0];
    expect(name).toBe('مقاله من');
    expect(options.sections[0].texts[0].text).toContain('متن');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('takes the name of the document the answer holds when it has no heading itself', async () => {
    const text =
      'آماده است.\n\n:::artifact{identifier="a" type="text/markdown" title="Draft"}\nx\n:::';
    render(<WordExport message={{ ...message, text }} onClose={jest.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'com_ui_word_download' }));
    });
    expect(mockWord.save.mock.calls[0][0]).toBe('Draft');
  });

  it('numbers web citations and lists their sources', async () => {
    mockSearch.mockReturnValue({
      '0': { turn: 0, organic: [{ link: 'https://example.com/study', title: 'Study' }] },
    });
    render(
      <WordExport
        message={{ ...message, text: 'A claim \\ue202turn0search0.' }}
        onClose={jest.fn()}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'com_ui_word_download' }));
    });
    const [name, options] = mockWord.save.mock.calls[0];
    const text = options.sections[0].texts.map((part: { text: string }) => part.text).join('\n');
    expect(name).toBe('com_ui_response');
    expect(text).toContain('https://example.com/study');
    expect(text).not.toContain('turn0search0');
  });

  it('ignores a second press while the file is being prepared', async () => {
    mockWord.isSaving = true;
    render(<WordExport message={message} onClose={jest.fn()} />);
    const button = screen.getByRole('button', { name: 'com_ui_word_preparing' });
    expect(button).toHaveAttribute('aria-busy', 'true');
    await act(async () => {
      fireEvent.click(button);
    });
    expect(mockWord.save).not.toHaveBeenCalled();
  });
});
