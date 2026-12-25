import { useMemo } from 'react';
import { Chip } from '@librechat/client';
import { QueryKeys } from 'librechat-data-provider';
import { useQueryClient } from '@tanstack/react-query';
import type { TMessage, TModelSpec } from 'librechat-data-provider';
import type { ReactNode } from 'react';
import type { TranslationKeys } from '~/hooks/useLocalize';
import type { Item } from './types';
import { useClockFormat, useLocalize } from '~/hooks';

const SNIPPET = 240;

const TOOLS: Array<[keyof TModelSpec, TranslationKeys]> = [
  ['webSearch', 'com_ui_web_search'],
  ['executeCode', 'com_ui_run_code'],
  ['fileSearch', 'com_ui_export_file_search'],
  ['artifacts', 'com_ui_artifacts'],
];

/** The start of the last message, where the chat was opened in this visit and is still held. */
function useSnippet(conversationId?: string | null): string {
  const client = useQueryClient();
  return useMemo(() => {
    const messages = conversationId
      ? client.getQueryData<TMessage[]>([QueryKeys.messages, conversationId])
      : undefined;
    const text = messages?.[messages.length - 1]?.text?.replace(/\s+/g, ' ').trim() ?? '';
    return text.length > SNIPPET ? `${text.slice(0, SNIPPET).trimEnd()}…` : text;
  }, [client, conversationId]);
}

function Labels({ values }: { values: string[] }) {
  return values.length === 0 ? null : (
    <div className="flex flex-wrap gap-1">
      {values.map((value) => (
        <Chip key={value} tone="surface">
          <span className="truncate">{value}</span>
        </Chip>
      ))}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-text-secondary text-xs font-medium">{title}</p>
      {children}
    </div>
  );
}

/**
 * What is known about the highlighted row, beside the list on wider screens. It shows only what
 * the app already holds, so moving through the list asks the server for nothing.
 */
export default function Preview({ item }: { item?: Item }) {
  const localize = useLocalize();
  const hour12 = useClockFormat();
  const { spec, conversation } = item ?? {};
  const snippet = useSnippet(conversation?.conversationId);
  const updated = conversation?.updatedAt ? new Date(conversation.updatedAt) : null;
  const starter = spec?.conversation_starters?.[0];
  const tools = spec
    ? [
        ...TOOLS.filter(([key]) => Boolean(spec[key])).map(([, label]) => localize(label)),
        ...(spec.mcpServers ?? []),
      ]
    : [];

  return (
    <aside
      aria-label={localize('com_ui_preview')}
      className="border-border-light hidden w-64 shrink-0 flex-col gap-3 overflow-y-auto border-s p-4 text-sm md:flex"
    >
      {item != null && (
        <>
          <span className="text-text-secondary">{item.icon}</span>
          <p dir="auto" className="text-text-primary font-medium wrap-anywhere">
            {item.label}
          </p>
          {item.hint ? (
            <p dir="auto" className="text-text-secondary text-xs">
              {item.hint}
            </p>
          ) : null}
          {updated != null && !Number.isNaN(updated.getTime()) && (
            <p className="text-text-secondary text-xs">
              {localize('com_ui_conversation_updated')}{' '}
              <time dateTime={updated.toISOString()}>
                {new Intl.DateTimeFormat(undefined, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  hour12,
                }).format(updated)}
              </time>
            </p>
          )}
          <Labels values={conversation?.tags ?? []} />
          {snippet && (
            <p dir="auto" className="text-text-secondary line-clamp-6 text-xs wrap-anywhere">
              {snippet}
            </p>
          )}
          {tools.length > 0 && (
            <Section title={localize('com_ui_tools')}>
              <Labels values={tools} />
            </Section>
          )}
          {starter && (
            <Section title={localize('com_ui_palette_example')}>
              <p dir="auto" className="text-text-primary text-xs">
                {starter}
              </p>
            </Section>
          )}
          {item.shortcut ? (
            <kbd
              dir="ltr"
              className="text-text-secondary border-border-light self-start rounded border px-1.5 py-0.5 font-sans text-xs"
            >
              {item.shortcut}
            </kbd>
          ) : null}
        </>
      )}
    </aside>
  );
}
