import { QueryKeys, dataService } from 'librechat-data-provider';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query';
import type * as t from 'librechat-data-provider';

/** The person's latest credit requests, grants and checkouts. */
export function useCreditOrdersQuery(enabled = true): UseQueryResult<t.TCreditOrdersResponse> {
  return useQuery<t.TCreditOrdersResponse>([QueryKeys.creditOrders], dataService.getCreditOrders, {
    enabled,
    refetchOnWindowFocus: false,
  });
}

/** Orders for admins to review: the waiting ones, or the latest of every kind. */
export function useAdminCreditOrdersQuery(
  status: 'pending' | undefined,
  enabled = true,
): UseQueryResult<t.TAdminCreditOrdersResponse> {
  return useQuery<t.TAdminCreditOrdersResponse>(
    [QueryKeys.adminCreditOrders, status ?? 'all'],
    () => dataService.getAdminCreditOrders(status),
    { enabled, refetchOnWindowFocus: false },
  );
}

/** Every change can move a balance and an order, so all three are read again. */
function useRefresh(): () => void {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries([QueryKeys.creditOrders]);
    queryClient.invalidateQueries([QueryKeys.adminCreditOrders]);
    queryClient.invalidateQueries([QueryKeys.balance]);
  };
}

export function useRequestCreditsMutation(): UseMutationResult<
  t.TCreditOrderResponse,
  unknown,
  t.TCreditRequestBody
> {
  const refresh = useRefresh();
  return useMutation(dataService.requestCredits, { onSuccess: refresh });
}

export function useCancelCreditOrderMutation(): UseMutationResult<
  t.TCreditOrderResponse,
  unknown,
  string
> {
  const refresh = useRefresh();
  return useMutation(dataService.cancelCreditOrder, { onSuccess: refresh });
}

export function useCreditCheckoutMutation(): UseMutationResult<
  t.TCreditCheckoutResponse,
  unknown,
  t.TCreditCheckoutBody
> {
  return useMutation(dataService.startCreditCheckout);
}

export function useApproveCreditOrderMutation(): UseMutationResult<
  t.TCreditOrderResponse,
  unknown,
  string
> {
  const refresh = useRefresh();
  return useMutation(dataService.approveCreditOrder, { onSettled: refresh });
}

export function useRejectCreditOrderMutation(): UseMutationResult<
  t.TCreditOrderResponse,
  unknown,
  { id: string; reason?: string }
> {
  const refresh = useRefresh();
  return useMutation(({ id, reason }) => dataService.rejectCreditOrder(id, { reason }), {
    onSettled: refresh,
  });
}

export function useGrantCreditsMutation(): UseMutationResult<
  t.TCreditOrderResponse,
  unknown,
  t.TCreditGrantBody
> {
  const refresh = useRefresh();
  return useMutation(dataService.grantCredits, { onSuccess: refresh });
}
