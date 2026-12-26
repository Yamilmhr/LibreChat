import { useMemo } from 'react';
import type { TModelSpec } from 'librechat-data-provider';
import type { TranslationKeys } from './useLocalize';
import { useLocalize } from '~/hooks';

const TOOLS: Array<[keyof TModelSpec, TranslationKeys]> = [
  ['webSearch', 'com_ui_web_search'],
  ['executeCode', 'com_ui_run_code'],
  ['fileSearch', 'com_ui_export_file_search'],
  ['artifacts', 'com_ui_artifacts'],
];

/** The names of the tools a model spec starts with, built-in ones first. */
export default function useSpecTools(spec?: TModelSpec): string[] {
  const localize = useLocalize();
  return useMemo(
    () =>
      spec
        ? [
            ...TOOLS.filter(([key]) => Boolean(spec[key])).map(([, label]) => localize(label)),
            ...(spec.mcpServers ?? []),
          ]
        : [],
    [spec, localize],
  );
}
