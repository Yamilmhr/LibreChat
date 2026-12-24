import { useCallback, useMemo, useState } from 'react';
import filenamify from 'filenamify';
import { useRecoilValue } from 'recoil';
import { triggerDownload } from '@librechat/chat';
import { useToastContext } from '@librechat/client';
import type { WordOptions } from '~/utils/word/document';
import { importWithRecovery } from '~/lib/assets/lazy';
import { useGetStartupConfig } from '~/data-provider';
import useLocalize from '~/hooks/useLocalize';
import { useShareContext } from '~/Providers';
import store from '~/store';

/** The converter and its Word library load on first use, since most sessions never export. */
const loadWord = () => importWithRecovery(() => import('~/utils/word/document'));

/** Browsers write the half-space of a Persian word as `_` in a file name; a space reads better. */
const fileName = (name: string): string =>
  `${filenamify(name.replace(/\u200C/g, ' '), { replacement: '_' })}.docx`;

export type SaveWord = (
  name: string,
  options: Omit<WordOptions, 'fonts' | 'userId'>,
) => Promise<boolean>;

/**
 * Saves Markdown as a Word file. `enabled` follows the deployment's `interface.wordExport`; a
 * public share link reads no such setting, so nothing is offered there. `save` resolves to
 * whether the file reached the user, and has already reported a failure to them.
 */
export default function useWord(): { enabled: boolean; isSaving: boolean; save: SaveWord } {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const { isSharedConvo } = useShareContext();
  const userId = useRecoilValue(store.user)?.id;
  const { data } = useGetStartupConfig({ enabled: isSharedConvo !== true });
  const [isSaving, setIsSaving] = useState(false);
  const setting = isSharedConvo === true ? undefined : data?.interface?.wordExport;

  const save = useCallback<SaveWord>(
    async (name, options) => {
      setIsSaving(true);
      try {
        const { toWord } = await loadWord();
        const fonts = typeof setting === 'object' ? setting : undefined;
        const file = await toWord({ ...options, fonts, userId });
        triggerDownload(URL.createObjectURL(file), fileName(name));
        return true;
      } catch (error) {
        console.error('Word export failed:', error);
        showToast({ status: 'error', message: localize('com_ui_word_error') });
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [localize, setting, showToast, userId],
  );

  return useMemo(
    () => ({ enabled: setting != null && setting !== false, isSaving, save }),
    [isSaving, save, setting],
  );
}
