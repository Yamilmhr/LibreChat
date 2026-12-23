import { useCallback } from 'react';
import { useAtomValue } from 'jotai';
import { FollowUps } from '@librechat/chat/components';
import { revealedQueuedTurnFamily } from '@librechat/chat/react';
import type { FollowUpsSlotProps } from '@librechat/chat/react';
import { useFollowUpsQuery, useGetStartupConfig } from '~/data-provider';
import useSubmitMessage from '~/hooks/Messages/useSubmitMessage';
import { useShareContext } from '~/Providers/ShareContext';

/** Fetches and offers the suggestions; mounted only where a chosen one can be sent. */
function Suggestions({
  conversationId,
  messageId,
  parentMessageId,
  fullWidth,
}: FollowUpsSlotProps) {
  const pending = useAtomValue(revealedQueuedTurnFamily(conversationId)) != null;
  const { data, isInitialLoading } = useFollowUpsQuery(
    { conversationId, messageId, parentMessageId },
    !pending,
  );
  const { submitMessage } = useSubmitMessage();
  const onSelect = useCallback((text: string) => submitMessage({ text }), [submitMessage]);
  if (pending) {
    return null;
  }
  return (
    <FollowUps
      suggestions={data?.suggestions}
      loading={isInitialLoading}
      onSelect={onSelect}
      fullWidth={fullWidth}
    />
  );
}

/**
 * Suggested next questions under the latest reply, when the deployment turns them on
 * (`followUps.enabled`). A shared link offers none: its reader cannot send a message.
 */
export default function AppFollowUps(props: FollowUpsSlotProps) {
  const { isSharedConvo } = useShareContext();
  const { data: startupConfig } = useGetStartupConfig();
  if (isSharedConvo === true || startupConfig?.followUpsEnabled !== true) {
    return null;
  }
  return <Suggestions key={props.messageId} {...props} />;
}
