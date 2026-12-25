import type { TConversation, TModelSpec } from 'librechat-data-provider';
import type { ReactNode } from 'react';

export type Group = 'chats' | 'models' | 'actions';

export type Item = {
  id: string;
  group: Group;
  label: string;
  icon: ReactNode;
  hint?: string;
  shortcut?: string;
  /** What the row stands for, as the list already holds it, for the preview. */
  spec?: TModelSpec;
  conversation?: Pick<TConversation, 'conversationId' | 'updatedAt' | 'tags'>;
  run: () => void;
};
