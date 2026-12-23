import { memo } from 'react';
import { useLanguage } from '@librechat/client';
import type { NamedExoticComponent, ReactElement } from 'react';
import { getDayLabel } from './time';

/** A centred day label between two hairlines, opening the messages of a new calendar day. */
function DayDivider({ value }: { value?: string | null }): ReactElement | null {
  const language = useLanguage();
  const day = getDayLabel(value, language);
  if (!day) {
    return null;
  }
  return (
    <div
      role="separator"
      aria-label={day.label}
      data-testid="day-divider"
      className="mx-auto my-3 flex w-full max-w-3xl items-center gap-3 px-4"
    >
      <span className="border-border-light flex-1 border-t" aria-hidden="true" />
      <time dateTime={day.iso} className="text-text-secondary text-xs font-medium">
        {day.label}
      </time>
      <span className="border-border-light flex-1 border-t" aria-hidden="true" />
    </div>
  );
}

const MemoizedDayDivider: NamedExoticComponent<{ value?: string | null }> = memo(DayDivider);

export default MemoizedDayDivider;
