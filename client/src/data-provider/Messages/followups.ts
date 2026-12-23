import { useQuery } from '@tanstack/react-query';
import { QueryKeys, dataService } from 'librechat-data-provider';
import type { UseQueryResult } from '@tanstack/react-query';
import type * as t from 'librechat-data-provider';
import { isNotFoundError } from '~/utils/errors';

/**
 * The suggested next questions for one reply. A reply's set never changes, so it is fetched
 * once and kept for the session. A miss is retried once after a short wait, in case the reply
 * was still being saved when the thread finished; other failures are not retried.
 */
export function useFollowUpsQuery(
  request: t.TFollowUpsRequest,
  enabled: boolean,
): UseQueryResult<t.TFollowUpsResponse> {
  return useQuery<t.TFollowUpsResponse>(
    [QueryKeys.followUps, request.conversationId, request.messageId],
    () => dataService.generateFollowUps(request),
    {
      enabled,
      staleTime: Infinity,
      cacheTime: 30 * 60 * 1000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: (count, error) => count < 1 && isNotFoundError(error),
      retryDelay: 1500,
    },
  );
}
