import { QueryKeys, dataService } from 'librechat-data-provider';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query';
import type * as t from 'librechat-data-provider';

/** Accounts for admins to manage. The last page stays in view while the next one loads. */
export function useAccountsQuery(
  params: t.TAdminAccountsParams,
  enabled = true,
): UseQueryResult<t.TAdminAccountsResponse> {
  return useQuery<t.TAdminAccountsResponse>(
    [QueryKeys.adminAccounts, params],
    () => dataService.getAdminAccounts(params),
    { enabled, keepPreviousData: true, refetchOnWindowFocus: false },
  );
}

export function useAccountStatusMutation(): UseMutationResult<
  t.TAdminAccountResponse,
  unknown,
  { id: string } & t.TAccountStatusBody
> {
  const queryClient = useQueryClient();
  return useMutation(({ id, status }) => dataService.setAccountStatus(id, { status }), {
    onSettled: () => queryClient.invalidateQueries([QueryKeys.adminAccounts]),
  });
}

export function useAccountCreditsMutation(): UseMutationResult<
  t.TAdminAccountResponse,
  unknown,
  { id: string } & t.TAccountCreditsBody
> {
  const queryClient = useQueryClient();
  return useMutation(({ id, credits }) => dataService.setAccountCredits(id, { credits }), {
    onSettled: () => {
      queryClient.invalidateQueries([QueryKeys.adminAccounts]);
      /** It may be the admin's own balance. */
      queryClient.invalidateQueries([QueryKeys.balance]);
    },
  });
}
