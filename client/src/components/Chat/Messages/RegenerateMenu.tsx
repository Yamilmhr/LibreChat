import { useCallback, useContext, useId, useRef, useState } from 'react';
import { useRecoilValue } from 'recoil';
import * as Ariakit from '@ariakit/react';
import { Button, DropdownPopup } from '@librechat/client';
import { MessageAction } from '@librechat/chat/components';
import {
  Quote,
  ArrowUp,
  ListPlus,
  ListMinus,
  RefreshCw,
  ChevronDown,
  GraduationCap,
} from 'lucide-react';
import type { RegenerateMenuProps } from '@librechat/chat/react';
import type { FormEvent, KeyboardEvent } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { TranslationKeys } from '~/hooks';
import { ChatContext, useAddedChatContext } from '~/Providers';
import { ephemeralAgentByConvoId } from '~/store/agents';
import { useLocalize } from '~/hooks';

/** The paper search server. Asking for references without it would invite made-up ones, so the
 *  row that asks for them shows only while the conversation has it on. */
const SOURCES_SERVER = 'scholar';

const PRESETS: Array<{
  icon: LucideIcon;
  label: TranslationKeys;
  text: TranslationKeys;
  server?: string;
}> = [
  { icon: ListPlus, label: 'com_ui_refine_detailed', text: 'com_ui_refine_detailed_text' },
  { icon: ListMinus, label: 'com_ui_refine_concise', text: 'com_ui_refine_concise_text' },
  { icon: GraduationCap, label: 'com_ui_refine_academic', text: 'com_ui_refine_academic_text' },
  {
    icon: Quote,
    label: 'com_ui_refine_sources',
    text: 'com_ui_refine_sources_text',
    server: SOURCES_SERVER,
  },
];

/**
 * Asks for a different answer beside Regenerate. Only "Try again" runs the answer again; every
 * other choice is sent as the next message, so the answer it is about stays in the thread and the
 * turn is counted like any other.
 */
function Menu({ message, regenerate }: RegenerateMenuProps) {
  const localize = useLocalize();
  const menuId = useId();
  const chat = useContext(ChatContext);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { conversation: addedConvo } = useAddedChatContext() ?? {};
  const servers = useRecoilValue(ephemeralAgentByConvoId(message.conversationId ?? ''))?.mcp;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const ask = chat?.ask;

  /** What is staged in the message box is for another message, so none of it goes along. */
  const send = useCallback(
    (text: string) => {
      const sent = ask?.(
        { text },
        {
          addedConvo: addedConvo ?? undefined,
          overrideFiles: [],
          overrideQuotes: [],
          overrideManualSkills: [],
        },
      );
      if (sent === false) {
        return;
      }
      setDraft('');
      setOpen(false);
    },
    [ask, addedConvo],
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (text) {
      send(text);
    }
  };

  /** Enter that picks a word from an input method does not send. */
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) {
      event.preventDefault();
    }
  };

  const label = localize('com_ui_refine');
  return (
    <DropdownPopup
      portal
      focusLoop
      items={[]}
      unmountOnHide
      isOpen={open}
      menuId={menuId}
      setIsOpen={setOpen}
      autoFocusOnShow
      finalFocus={triggerRef}
      className="max-w-[14rem]"
      trigger={
        <Ariakit.MenuButton
          ref={triggerRef}
          render={
            <Button
              variant="message-hover"
              aria-label={label}
              data-testid="refine-response-button"
              data-hover-active={open || undefined}
            />
          }
        >
          <ChevronDown size="0.875rem" aria-hidden="true" />
        </Ariakit.MenuButton>
      }
    >
      <form onSubmit={submit} className="flex items-center gap-1 p-1">
        <Ariakit.CompositeItem
          render={
            <input
              type="text"
              dir="auto"
              value={draft}
              onKeyDown={onKeyDown}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={localize('com_ui_refine_placeholder')}
              aria-label={localize('com_ui_refine_placeholder')}
              className="bg-surface-secondary text-text-primary placeholder:text-text-secondary focus-visible:ring-focus-control h-8 min-w-0 flex-1 rounded-lg px-2 text-sm focus-visible:ring-2 focus-visible:outline-hidden"
            />
          }
        />
        <Button
          type="submit"
          size="icon-sm"
          shape="round"
          variant="submit"
          disabled={draft.trim() === ''}
          aria-label={localize('com_ui_refine_send')}
          className="shrink-0"
        >
          <ArrowUp className="size-4" aria-hidden="true" />
        </Button>
      </form>
      <MessageAction
        aria-label={localize('com_ui_refine_again')}
        onClick={() => {
          setOpen(false);
          regenerate();
        }}
      >
        <RefreshCw className="size-4" aria-hidden="true" />
      </MessageAction>
      {PRESETS.filter(({ server }) => server == null || servers?.includes(server)).map(
        ({ icon: Icon, label: name, text }) => (
          <MessageAction
            key={name}
            aria-label={localize(name)}
            onClick={() => send(localize(text))}
          >
            <Icon className="size-4" aria-hidden="true" />
          </MessageAction>
        ),
      )}
    </DropdownPopup>
  );
}

/** Nothing where no message can be sent: a surface that shows a thread without a chat behind it. */
export default function RegenerateMenu(props: RegenerateMenuProps) {
  const chat = useContext(ChatContext);
  return chat?.ask == null || chat.readOnly === true ? null : <Menu {...props} />;
}
