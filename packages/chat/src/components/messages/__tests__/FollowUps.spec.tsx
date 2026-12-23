/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen } from '@testing-library/react';
import type { TMessage } from 'librechat-data-provider';
import FollowUps, { findLatestReply } from '../FollowUps';
import { initEnglish } from '../../../__fixtures__/i18n';

beforeAll(initEnglish);

const message = (overrides: Partial<TMessage>): TMessage =>
  ({
    messageId: 'reply-1',
    parentMessageId: 'question-1',
    conversationId: 'convo-1',
    isCreatedByUser: false,
    text: 'Answer',
    ...overrides,
  }) as TMessage;

describe('FollowUps', () => {
  it('offers each suggestion as a button that sends it', () => {
    const onSelect = jest.fn();
    render(<FollowUps suggestions={['Why?', 'چرا؟']} onSelect={onSelect} />);

    const region = screen.getByRole('region', { name: 'Suggested follow-up questions' });
    expect(region).toHaveAttribute('aria-busy', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'چرا؟' }));

    expect(onSelect).toHaveBeenCalledWith('چرا؟');
    expect(screen.getAllByRole('button')).toHaveLength(2);
  });

  it('shows placeholder lines while loading, with no buttons', () => {
    render(<FollowUps loading onSelect={jest.fn()} />);

    const region = screen.getByRole('region', { name: 'Suggested follow-up questions' });
    expect(region).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders nothing for an empty or failed set', () => {
    const { container, rerender } = render(<FollowUps suggestions={[]} onSelect={jest.fn()} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<FollowUps onSelect={jest.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('sits in the message column, full width when the chat space is maximized', () => {
    const { rerender } = render(<FollowUps suggestions={['Why?']} onSelect={jest.fn()} />);
    expect(screen.getByTestId('follow-ups')).toHaveClass('md:max-w-3xl');

    rerender(<FollowUps suggestions={['Why?']} onSelect={jest.fn()} fullWidth />);
    expect(screen.getByTestId('follow-ups')).toHaveClass('max-w-full');
  });
});

describe('findLatestReply', () => {
  const question = message({
    messageId: 'question-1',
    parentMessageId: null,
    isCreatedByUser: true,
  });

  it('finds the finished reply the thread ends on', () => {
    const reply = message({});
    expect(findLatestReply([question, reply], 'reply-1')).toBe(reply);
  });

  it('offers nothing after a question, an error or an unfinished reply', () => {
    expect(findLatestReply([question], 'question-1')).toBeNull();
    expect(findLatestReply([question, message({ error: true })], 'reply-1')).toBeNull();
    expect(findLatestReply([question, message({ unfinished: true })], 'reply-1')).toBeNull();
  });

  it('offers nothing for a reply not yet saved or without a question', () => {
    expect(findLatestReply([message({ messageId: 'reply-1_' })], 'reply-1_')).toBeNull();
    expect(findLatestReply([message({ parentMessageId: null })], 'reply-1')).toBeNull();
  });

  it('offers nothing without messages or a latest id', () => {
    expect(findLatestReply(null, 'reply-1')).toBeNull();
    expect(findLatestReply([message({})], undefined)).toBeNull();
  });
});
