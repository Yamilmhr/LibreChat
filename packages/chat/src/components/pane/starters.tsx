import { Button, cn } from '@librechat/client';
import { Constants } from 'librechat-data-provider';
import type { CSSProperties, ReactElement } from 'react';

export type ChatStartersProps = {
  /** The suggested first messages; only the first `MAX_CONVO_STARTERS` are offered. */
  starters: string[];
  /** Sends the chosen suggestion. */
  onSelect: (text: string) => void;
};

/** Full rows from `sm` up, so no card is left alone on a line. */
const columns: Record<number, string> = {
  1: 'max-w-sm',
  3: 'sm:grid-cols-3',
};

/** The suggested first messages on the welcome screen, each one sent as it is when chosen. */
export default function ChatStarters({
  starters,
  onSelect,
}: ChatStartersProps): ReactElement | null {
  if (starters.length === 0) {
    return null;
  }

  const offered = starters.slice(0, Constants.MAX_CONVO_STARTERS);
  return (
    <div
      className={cn(
        'mx-auto mt-2 mb-8 grid w-full max-w-3xl gap-2 px-4',
        columns[offered.length] ?? 'sm:grid-cols-2',
      )}
    >
      {offered.map((text, index) => (
        <Button
          key={index}
          variant="starter"
          onClick={() => onSelect(text)}
          style={{ '--starter-delay': `${index * 75}ms` } as CSSProperties}
        >
          <span dir="auto" className="line-clamp-2 w-full break-words">
            {text}
          </span>
        </Button>
      ))}
    </div>
  );
}
