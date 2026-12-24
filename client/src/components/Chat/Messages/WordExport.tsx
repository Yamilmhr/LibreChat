import { useCallback } from 'react';
import { FileText, LoaderCircle } from 'lucide-react';
import { MessageAction, useAttachments } from '@librechat/chat/components';
import { buildClipboardContent, getMessageClipboardSource } from '@librechat/chat';
import type { MessageExportProps } from '@librechat/chat/react';
import { getMarkdownTitle } from '~/utils/artifacts';
import useWord from '~/hooks/Files/useWord';
import { useLocalize } from '~/hooks';

const ARTIFACT_TITLE = /^:::artifact\{[^}\n]*\btitle="([^"\n]+)"/m;

/** The overflow-menu row that saves one answer as a Word file. */
export default function WordExport({ message, onClose }: MessageExportProps) {
  const localize = useLocalize();
  const { enabled, isSaving, save } = useWord();
  const { searchResults } = useAttachments({
    messageId: message.messageId,
    attachments: message.attachments,
  });

  const handleClick = useCallback(async () => {
    if (isSaving) {
      return;
    }
    const texts = buildClipboardContent({
      ...getMessageClipboardSource(message),
      searchResults,
      resources: true,
    });
    const text = texts.map((part) => part.text).join('\n\n');
    const title = getMarkdownTitle(text) || ARTIFACT_TITLE.exec(text)?.[1];
    await save(title || localize('com_ui_response'), {
      sections: [{ texts }],
      variant: 'full',
      latex: true,
    });
    onClose();
  }, [isSaving, localize, message, onClose, save, searchResults]);

  if (!enabled) {
    return null;
  }

  return (
    <MessageAction
      aria-label={localize(isSaving ? 'com_ui_word_preparing' : 'com_ui_word_download')}
      aria-busy={isSaving || undefined}
      data-testid="word-export-button"
      onClick={handleClick}
    >
      {isSaving ? (
        <LoaderCircle
          className="size-4.75 animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
      ) : (
        <FileText className="size-4.75" aria-hidden="true" />
      )}
    </MessageAction>
  );
}
