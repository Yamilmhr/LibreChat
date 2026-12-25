import type { TConversation } from 'librechat-data-provider';
import type { RefObject } from 'react';
import ExportModal from '~/components/Nav/ExportConversation/ExportModal';
import { useGetConvoIdQuery } from '~/data-provider';

/**
 * Exports a chat from its row, without opening it. The row carries only what the list shows, so
 * the full record is read once the dialog is asked for: the file then says the same as one
 * exported from the open chat.
 */
export default function ExportItem({
  conversationId,
  title,
  isActive,
  onClose,
  triggerRef,
}: {
  conversationId: string;
  title: string | null;
  isActive: boolean;
  onClose: () => void;
  triggerRef: RefObject<HTMLButtonElement>;
}) {
  const { data } = useGetConvoIdQuery(conversationId);
  const conversation = data ?? ({ conversationId, title } as TConversation);

  return (
    /* React hands a portalled dialog's events to the row and the list around it, which would open
       the chat on a click and take the arrow keys typed into the file name. */
    <div
      role="presentation"
      className="contents"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <ExportModal
        open={true}
        onOpenChange={onClose}
        conversation={conversation}
        triggerRef={triggerRef}
        screenshot={isActive}
      />
    </div>
  );
}
