import { HoverCardContent, HoverCardPortal } from '@librechat/client';
import useDirection, { inlineSide } from '~/hooks/Nav/useDirection';
import { useClockFormat, useLocalize } from '~/hooks';

/** The whole title of a chat whose row cuts it short, and when the chat last changed. Everything
 *  in it is already in the list, so showing it asks the server for nothing. */
export default function TitleCard({
  title,
  updatedAt,
  clearance,
}: {
  title: string;
  updatedAt?: string;
  /** Room to leave between the row's link and the card, for the controls that follow the link. */
  clearance: number;
}) {
  const localize = useLocalize();
  const hour12 = useClockFormat();
  const side = inlineSide(useDirection(), 'end');
  const date = updatedAt ? new Date(updatedAt) : null;

  return (
    <HoverCardPortal>
      <HoverCardContent
        size="flush"
        side={side}
        align="start"
        sideOffset={clearance + 6}
        collisionPadding={8}
      >
        <div className="p-3">
          <p dir="auto" className="text-sm font-medium wrap-anywhere">
            {title}
          </p>
          {date != null && !Number.isNaN(date.getTime()) && (
            <p className="text-text-secondary mt-1 text-xs">
              {localize('com_ui_conversation_updated')}{' '}
              <time dateTime={date.toISOString()}>
                {new Intl.DateTimeFormat(undefined, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  hour12,
                }).format(date)}
              </time>
            </p>
          )}
        </div>
      </HoverCardContent>
    </HoverCardPortal>
  );
}
