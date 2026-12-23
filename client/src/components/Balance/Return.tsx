import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useToastContext } from '@librechat/client';
import { QueryKeys } from 'librechat-data-provider';
import { useQueryClient } from '@tanstack/react-query';
import useLocalize from '~/hooks/useLocalize';

/** The provider's delivery can land after the person does, so the balance is read once more. */
const SECOND_READ_MS = 5_000;

/**
 * Where the payment page sends the person back (`?credits=paid` or `?credits=cancelled`): says
 * what happened, reads the balance again and drops the parameter. The credits themselves arrive
 * through the provider's delivery, not through this page.
 */
export default function CreditsReturn() {
  const localize = useLocalize();
  const queryClient = useQueryClient();
  const { showToast } = useToastContext();
  const [params, setParams] = useSearchParams();
  const outcome = params.get('credits');
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (outcome !== 'paid' && outcome !== 'cancelled') {
      return;
    }
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete('credits');
        return next;
      },
      { replace: true },
    );
    if (outcome === 'cancelled') {
      showToast({ status: 'info', message: localize('com_ui_credits_checkout_cancelled') });
      return;
    }
    showToast({ status: 'success', message: localize('com_ui_credits_paid') });
    const refresh = () => {
      queryClient.invalidateQueries([QueryKeys.balance]);
      queryClient.invalidateQueries([QueryKeys.creditOrders]);
    };
    refresh();
    clearTimeout(timer.current);
    timer.current = setTimeout(refresh, SECOND_READ_MS);
  }, [outcome, setParams, showToast, localize, queryClient]);

  return null;
}
