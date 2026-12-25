import { memo, useId, useRef, useMemo, useState, useEffect, useCallback } from 'react';
import { useRecoilValue } from 'recoil';
import { useAtom, useAtomValue } from 'jotai';
import { bindingDisplayString } from '@librechat/chat';
import { Bot, Search, Command, MessageSquare } from 'lucide-react';
import { cn, Button, OGDialog, OGDialogTitle, OGDialogContent } from '@librechat/client';
import type { TConversation, TEndpointsConfig } from 'librechat-data-provider';
import type { KeyboardEvent, ReactNode } from 'react';
import type { ShortcutActionId } from '~/hooks/useKeyboardShortcuts';
import type { TranslationKeys } from '~/hooks/useLocalize';
import type { Group, Item } from './types';
import {
  useGetStartupConfig,
  useGetEndpointsQuery,
  useConversationsInfiniteQuery,
} from '~/data-provider';
import { isMac, useShortcutActions, resolveShortcutBindings } from '~/hooks/useKeyboardShortcuts';
import { useNewConvo, useDebounce, useLocalize, useGetConversation } from '~/hooks';
import useOpenConversationId from '~/hooks/Conversations/useOpenConversationId';
import SpecIcon from '~/components/Chat/Menus/Endpoints/components/SpecIcon';
import useNavigateToConvo from '~/hooks/Conversations/useNavigateToConvo';
import { useSearchEnabledStatus } from '~/hooks/Nav/useSidebarReadiness';
import { leaveGuardAtom } from '~/components/Workspace/Page/guard';
import useSelectMention from '~/hooks/Input/useSelectMention';
import useLocalizedConfig from '~/hooks/useLocalizedConfig';
import { paletteOpenAtom } from './state';
import Preview from './Preview';
import { rank } from './match';
import Marked from './Marked';
import store from '~/store';

/** Actions that only make sense from the composer or while a reply runs. */
const HIDDEN: ReadonlySet<ShortcutActionId> = new Set([
  'openPalette',
  'submitMessage',
  'stopGenerating',
  'escalateSteer',
]);
/** Rows of each kind while all kinds show; a filter makes room for more of its own. */
const MAX_CHATS = 6;
const MAX_MODELS = 5;
const MAX_FILTERED = 25;

const FILTERS: ReadonlyArray<Group | null> = [null, 'chats', 'models', 'actions'];

const NO_ENDPOINTS = {} as TEndpointsConfig;

const ICONS: Record<Group, ReactNode> = {
  chats: <MessageSquare aria-hidden="true" className="size-4 shrink-0" />,
  models: <Bot aria-hidden="true" className="size-4 shrink-0" />,
  actions: <Command aria-hidden="true" className="size-4 shrink-0" />,
};

const GROUP_LABELS: Record<Group, TranslationKeys> = {
  chats: 'com_ui_chats',
  models: 'com_ui_palette_models',
  actions: 'com_ui_palette_actions',
};

/** Chats: the server's search when it has one, otherwise the recent list filtered here. */
function useChatItems(
  query: string,
  limit: number,
  close: (then: () => void) => void,
): {
  items: Item[];
  status: 'idle' | 'loading' | 'error';
} {
  const localize = useLocalize();
  const searchStatus = useSearchEnabledStatus();
  const remote = searchStatus === 'enabled' && query.length > 0;
  const listing = useConversationsInfiniteQuery(
    { search: remote ? query : undefined, sortBy: 'updatedAt', sortDirection: 'desc' },
    { keepPreviousData: true },
  );
  const { navigateToConvo } = useNavigateToConvo();
  const openConversationId = useOpenConversationId();
  const guard = useAtomValue(leaveGuardAtom);

  const items = useMemo(() => {
    const conversations = listing.data?.pages.flatMap((page) => page.conversations) ?? [];
    const untitled = localize('com_ui_untitled');
    const title = (conversation: { title?: string | null }) => conversation.title || untitled;
    const found = remote ? conversations : rank(conversations, query, title);
    return found.slice(0, limit).map<Item>((conversation) => ({
      id: `chat-${conversation.conversationId}`,
      group: 'chats',
      label: title(conversation),
      icon: ICONS.chats,
      conversation,
      run: () =>
        close(() => {
          const go = () =>
            navigateToConvo(conversation as TConversation, {
              currentConvoId: openConversationId(),
            });
          if (guard) {
            guard(go);
          } else {
            go();
          }
        }),
    }));
  }, [
    listing.data,
    remote,
    query,
    limit,
    localize,
    close,
    navigateToConvo,
    openConversationId,
    guard,
  ]);

  let status: 'idle' | 'loading' | 'error' = 'idle';
  if (listing.isError) {
    status = 'error';
  } else if (listing.isFetching && items.length === 0) {
    status = 'loading';
  }
  return { items, status };
}

/** Model specs, selected the way the model menu and favorites select them. */
function useModelItems(query: string, limit: number, close: (then: () => void) => void): Item[] {
  const { data: startupConfig } = useGetStartupConfig();
  const { data: endpointsConfig = NO_ENDPOINTS } = useGetEndpointsQuery();
  const getConversation = useGetConversation(0);
  const { newConversation } = useNewConvo();
  const localized = useLocalizedConfig();
  const modelSpecs = useMemo(
    () => startupConfig?.modelSpecs?.list ?? [],
    [startupConfig?.modelSpecs?.list],
  );
  const { onSelectSpec } = useSelectMention({
    modelSpecs,
    endpointsConfig,
    getConversation,
    newConversation,
    returnHandlers: true,
  });

  return useMemo(() => {
    const named = modelSpecs.map((spec) => ({
      spec,
      label: localized(spec.label, spec.name),
      hint: localized(spec.description) || undefined,
    }));
    return rank(named, query, (entry) => `${entry.label} ${entry.hint ?? ''}`)
      .slice(0, limit)
      .map<Item>(({ spec, label, hint }) => ({
        id: `model-${spec.name}`,
        group: 'models',
        label,
        hint,
        spec,
        icon: <SpecIcon currentSpec={spec} endpointsConfig={endpointsConfig} />,
        run: () => close(() => onSelectSpec?.(spec)),
      }));
  }, [modelSpecs, endpointsConfig, query, limit, close, onSelectSpec, localized]);
}

/** Every shortcut action, run by the same handler its key runs, with its key shown. */
function useActionItems(query: string, close: (then: () => void) => void): Item[] {
  const localize = useLocalize();
  const actions = useShortcutActions();
  const overrides = useRecoilValue(store.customShortcuts);
  const enabled = useRecoilValue(store.shortcutsEnabled);
  const bindings = useMemo(() => resolveShortcutBindings(overrides), [overrides]);

  return useMemo(() => {
    const visible = actions
      .filter((action) => !HIDDEN.has(action.id))
      .map((action) => ({ action, label: localize(action.labelKey as TranslationKeys) }));
    return rank(visible, query, (entry) => entry.label).map<Item>(({ action, label }) => {
      const binding = enabled ? (bindings.get(action.id) ?? null) : null;
      return {
        id: `action-${action.id}`,
        group: 'actions',
        label,
        icon: ICONS.actions,
        shortcut: binding ? bindingDisplayString(binding, isMac) : undefined,
        run: () => close(() => action.run()),
      };
    });
  }, [actions, localize, query, bindings, enabled, close]);
}

function PaletteBody({ onClose }: { onClose: () => void }) {
  const localize = useLocalize();
  const listId = useId();
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const [filter, setFilter] = useState<Group | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const query = useDebounce(text.trim(), 200);
  const typed = text.trim();

  /** Closes first, then acts once the dialog has handed focus back. */
  const close = useCallback(
    (then: () => void) => {
      onClose();
      window.setTimeout(then, 0);
    },
    [onClose],
  );

  const chats = useChatItems(query, filter ? MAX_FILTERED : MAX_CHATS, close);
  const models = useModelItems(typed, filter ? MAX_FILTERED : MAX_MODELS, close);
  const actions = useActionItems(typed, close);

  const groups = useMemo(() => {
    const ordered: Array<[Group, Item[]]> = typed
      ? [
          ['actions', actions],
          ['models', models],
          ['chats', chats.items],
        ]
      : [
          ['chats', chats.items],
          ['models', models],
          ['actions', actions],
        ];
    return ordered.filter(
      ([group, items]) =>
        (filter == null || filter === group) &&
        (items.length > 0 || (group === 'chats' && chats.status !== 'idle')),
    );
  }, [typed, filter, actions, models, chats.items, chats.status]);

  const items = useMemo(() => groups.flatMap(([, list]) => list), [groups]);

  useEffect(() => {
    setActive(0);
  }, [typed, query, filter]);

  const current = items[Math.min(active, items.length - 1)];
  const optionId = (item: Item) => `${listId}-${item.id}`;

  useEffect(() => {
    if (current == null) {
      return;
    }
    document.getElementById(optionId(current))?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      return;
    }
    /** The dialog leaves Escape to an expanded combobox, and this list closes only with it. */
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (items.length === 0) {
      return;
    }
    const moves: Record<string, () => number> = {
      ArrowDown: () => (active + 1) % items.length,
      ArrowUp: () => (active - 1 + items.length) % items.length,
      Home: () => 0,
      End: () => items.length - 1,
    };
    const move = moves[event.key];
    if (move != null && (event.key.startsWith('Arrow') || event.ctrlKey)) {
      event.preventDefault();
      setActive(move());
      return;
    }
    if (event.key === 'Enter' && current != null) {
      event.preventDefault();
      current.run();
    }
  };

  return (
    <>
      <div className="border-border-light flex items-center gap-2 border-b px-4">
        <Search aria-hidden="true" className="text-text-secondary size-4 shrink-0" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={current ? optionId(current) : undefined}
          aria-label={localize('com_ui_palette')}
          placeholder={localize('com_ui_palette_placeholder')}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          className="lc-field text-text-primary placeholder:text-text-secondary h-12 w-full min-w-0 bg-transparent text-sm focus-visible:outline-hidden"
        />
      </div>
      {/* Tab reaches the filters; choosing one goes back to typing, where the arrows move. */}
      <div
        role="group"
        aria-label={localize('com_ui_filter')}
        className="border-border-light flex flex-wrap gap-1 border-b px-3 py-2"
      >
        {FILTERS.map((group) => (
          <Button
            key={group ?? 'all'}
            size="sm"
            variant="chip-toggle"
            aria-pressed={filter === group}
            onClick={() => {
              setFilter(group);
              inputRef.current?.focus();
            }}
          >
            {localize(group ? GROUP_LABELS[group] : 'com_ui_all_proper')}
          </Button>
        ))}
      </div>
      <div className="flex max-h-[min(60vh,28rem)] min-h-0">
        <div
          id={listId}
          role="listbox"
          aria-label={localize('com_ui_palette')}
          className="min-w-0 flex-1 overflow-y-auto p-2"
        >
          {groups.length === 0 ? (
            <p role="status" className="text-text-secondary px-3 py-6 text-center text-sm">
              {localize('com_ui_nothing_found')}
            </p>
          ) : null}
          {groups.map(([group, list]) => {
            const headingId = `${listId}-${group}`;
            return (
              <div key={group} role="group" aria-labelledby={headingId} className="pb-1">
                <div
                  id={headingId}
                  role="presentation"
                  className="text-text-secondary px-3 pt-2 pb-1 text-xs font-medium"
                >
                  {localize(GROUP_LABELS[group])}
                </div>
                {group === 'chats' && list.length === 0 ? (
                  <p role="status" className="text-text-secondary px-3 py-1.5 text-sm">
                    {chats.status === 'error'
                      ? localize('com_ui_palette_chats_failed')
                      : localize('com_ui_palette_searching')}
                  </p>
                ) : null}
                {list.map((item) => {
                  const selected = item === current;
                  return (
                    <div
                      key={item.id}
                      id={optionId(item)}
                      role="option"
                      aria-selected={selected}
                      tabIndex={-1}
                      onMouseMove={() => setActive(items.indexOf(item))}
                      onClick={item.run}
                      className={cn(
                        'text-text-primary flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm',
                        selected && 'bg-surface-hover',
                      )}
                    >
                      <span className="text-text-secondary">{item.icon}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">
                          <Marked text={item.label} query={typed} />
                        </span>
                        {item.hint ? (
                          <span className="text-text-secondary block truncate text-xs">
                            <Marked text={item.hint} query={typed} />
                          </span>
                        ) : null}
                      </span>
                      {item.shortcut ? (
                        <kbd
                          dir="ltr"
                          className="text-text-secondary border-border-light shrink-0 rounded border px-1.5 py-0.5 font-sans text-xs"
                        >
                          {item.shortcut}
                        </kbd>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
        <Preview item={current} />
      </div>
    </>
  );
}

/**
 * One place to reach chats, models and every shortcut action by typing (⌘K / Ctrl+K). The
 * body mounts only while open, so its queries and handlers cost nothing the rest of the time.
 */
function Palette() {
  const localize = useLocalize();
  const [open, setOpen] = useAtom(paletteOpenAtom);
  const onClose = useCallback(() => setOpen(false), [setOpen]);
  const openerRef = useRef<HTMLElement | null>(null);
  return (
    <OGDialog open={open} onOpenChange={setOpen}>
      <OGDialogContent
        showCloseButton={false}
        onOpenAutoFocus={() => {
          const opener = document.activeElement;
          openerRef.current = opener instanceof HTMLElement ? opener : null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          /** Back to where it was opened from, unless the chosen row has moved focus itself. */
          if (document.activeElement === document.body && openerRef.current?.isConnected) {
            openerRef.current.focus({ preventScroll: true });
          }
        }}
        className="top-[15vh] w-11/12 max-w-xl translate-y-0 gap-0 overflow-hidden p-0 md:max-w-3xl"
      >
        <OGDialogTitle className="sr-only">{localize('com_ui_palette')}</OGDialogTitle>
        <PaletteBody onClose={onClose} />
      </OGDialogContent>
    </OGDialog>
  );
}

export default memo(Palette);
