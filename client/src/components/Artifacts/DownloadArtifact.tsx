import { useCallback, useId, useMemo, useRef, useState } from 'react';
import * as Ariakit from '@ariakit/react';
import { Download, CircleCheckBig } from 'lucide';
import { FileDown, FileText, LoaderCircle } from 'lucide-react';
import { Button, DropdownPopup, MorphIcon, TooltipAnchor } from '@librechat/client';
import type { Artifact, MenuItemProps } from '~/common';
import { getArtifactDownloadFilename, TOOL_ARTIFACT_TYPES } from '~/utils/artifacts';
import useArtifactDownload from '~/hooks/Artifacts/useArtifactDownload';
import { useArtifactCode } from '~/Providers/EditorContext';
import useWord from '~/hooks/Files/useWord';
import { useLocalize } from '~/hooks';

type Props = {
  artifact: Artifact;
  /** Fullscreen re-roots the panel, so a menu portalled to the body would be out of sight. */
  portalElement?: HTMLElement | null;
};

const isDocument = (type?: string): boolean =>
  type === TOOL_ARTIFACT_TYPES.MARKDOWN || type === TOOL_ARTIFACT_TYPES.PLAIN_TEXT;

/** A written document, saved as Word or as the text it was written in. */
function DocumentDownload({
  artifact,
  portalElement,
  word,
}: Props & { word: ReturnType<typeof useWord> }) {
  const id = useId();
  const localize = useLocalize();
  const [isOpen, setIsOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const edited = useArtifactCode(artifact.id);
  const { isDownloaded, handleDownload } = useArtifactDownload(artifact);
  const { isSaving, save } = word;

  const handleWord = useCallback(() => {
    const text = edited ?? artifact.content ?? '';
    const name = getArtifactDownloadFilename(artifact, 'document.md', text);
    void save(name.replace(/\.(?:md|markdown|txt)$/i, ''), {
      sections: [{ texts: [{ text }] }],
      latex: true,
    });
  }, [artifact, edited, save]);

  const items = useMemo<MenuItemProps[]>(
    () => [
      {
        label: localize('com_ui_download_word'),
        icon: <FileText className="text-text-secondary size-4" aria-hidden="true" />,
        disabled: isSaving,
        onClick: handleWord,
      },
      {
        label: localize(
          artifact.type === TOOL_ARTIFACT_TYPES.MARKDOWN
            ? 'com_ui_download_markdown'
            : 'com_ui_download_plain_text',
        ),
        icon: <FileDown className="text-text-secondary size-4" aria-hidden="true" />,
        onClick: handleDownload,
      },
    ],
    [artifact.type, handleDownload, handleWord, isSaving, localize],
  );
  const label = localize('com_ui_download_artifact');
  const status = isSaving ? localize('com_ui_word_preparing') : '';

  return (
    <>
      <DropdownPopup
        portal
        focusLoop
        unmountOnHide
        items={items}
        menuId={`${id}-download`}
        isOpen={isOpen}
        setIsOpen={setIsOpen}
        finalFocus={trigger}
        portalElement={portalElement}
        trigger={
          <TooltipAnchor
            portalElement={portalElement}
            description={status || label}
            render={
              <Ariakit.MenuButton
                ref={trigger}
                render={<Button size="icon" variant="ghost" className="h-9 w-9" />}
                aria-label={label}
                aria-busy={isSaving || undefined}
              >
                {isSaving ? (
                  <LoaderCircle
                    className="size-4 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                ) : (
                  <MorphIcon icon={isDownloaded ? CircleCheckBig : Download} size={16} />
                )}
              </Ariakit.MenuButton>
            }
          />
        }
      />
      <span className="sr-only" role="status">
        {status}
      </span>
    </>
  );
}

function FileDownload({ artifact }: Props) {
  const localize = useLocalize();
  const { isDownloaded, handleDownload } = useArtifactDownload(artifact);

  return (
    <Button
      size="icon"
      variant="ghost"
      className="h-9 w-9"
      onClick={handleDownload}
      aria-label={localize('com_ui_download_artifact')}
    >
      <MorphIcon icon={isDownloaded ? CircleCheckBig : Download} size={16} />
    </Button>
  );
}

const DownloadArtifact = ({ artifact, portalElement }: Props) => {
  const word = useWord();
  return word.enabled && isDocument(artifact.type) ? (
    <DocumentDownload artifact={artifact} portalElement={portalElement} word={word} />
  ) : (
    <FileDownload artifact={artifact} />
  );
};

export default DownloadArtifact;
