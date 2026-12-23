import { memo } from 'react';
import { CornerDownRight } from 'lucide-react';
import { cn, useLocalize } from '@librechat/client';
import type { NamedExoticComponent, ReactElement } from 'react';
import type { TMessage } from 'librechat-data-provider';
import { getMessageRowWidthClass } from './width';
import { NAV_CLEARANCE } from '../parts/rows';

/** Widths of the placeholder lines, so loading looks like text rather than a block. */
const PLACEHOLDERS = ['w-3/5', 'w-2/5', 'w-1/2'];

/**
 * The reply suggestions follow: the message the thread ends on, when it is a finished
 * assistant reply to a question. `null` for anything else (a question, an error, a reply still
 * being written or not yet saved).
 */
export function findLatestReply(
  messages: TMessage[] | null | undefined,
  latestMessageId: string | null | undefined,
): TMessage | null {
  if (!messages?.length || !latestMessageId) {
    return null;
  }
  let latest: TMessage | undefined;
  for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index].messageId === latestMessageId) {
      latest = messages[index];
      break;
    }
  }
  if (
    latest == null ||
    latest.isCreatedByUser ||
    latest.error === true ||
    latest.unfinished === true ||
    !latest.parentMessageId ||
    latest.messageId.endsWith('_')
  ) {
    return null;
  }
  return latest;
}

export type FollowUpsProps = {
  suggestions?: string[];
  /** Shows placeholder lines while the suggestions are written. */
  loading?: boolean;
  /** Sends the chosen question as the next message. */
  onSelect: (text: string) => void;
  fullWidth?: boolean;
};

/**
 * Questions the reader might ask next, under the latest reply. Each one sends itself when
 * chosen. Nothing renders when there is nothing to offer: suggestions are an aid, so a failed
 * or empty set leaves the thread as it was rather than showing an error.
 */
function FollowUps({
  suggestions,
  loading = false,
  onSelect,
  fullWidth = false,
}: FollowUpsProps): ReactElement | null {
  const localize = useLocalize();
  if (!loading && !suggestions?.length) {
    return null;
  }
  const label = localize('com_ui_follow_ups');
  return (
    <section
      aria-label={label}
      aria-busy={loading}
      data-testid="follow-ups"
      className={cn('mx-auto min-w-0 px-4 pt-1 pb-3', getMessageRowWidthClass({ fullWidth }))}
    >
      <h2 className="sr-only">{label}</h2>
      {loading ? (
        <div className={cn('flex flex-col gap-2 py-1', NAV_CLEARANCE.pad)} aria-hidden="true">
          {PLACEHOLDERS.map((width) => (
            <div
              key={width}
              className={cn('bg-surface-tertiary h-4 rounded motion-safe:animate-pulse', width)}
            />
          ))}
        </div>
      ) : (
        <ul className={cn('flex flex-col items-start gap-0.5', NAV_CLEARANCE.pad)}>
          {suggestions?.map((text) => (
            <li key={text} className="max-w-full">
              <button
                type="button"
                onClick={() => onSelect(text)}
                className="text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:ring-focus-control flex max-w-full items-start gap-2 rounded-lg px-2 py-1.5 text-start text-sm transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none motion-reduce:transition-none"
              >
                <CornerDownRight
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 opacity-60 rtl:-scale-x-100"
                />
                <span className="min-w-0 break-words">{text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const MemoizedFollowUps: NamedExoticComponent<FollowUpsProps> = memo(FollowUps);

export default MemoizedFollowUps;
