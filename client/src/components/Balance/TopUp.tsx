import { useCallback, useId, useMemo, useState } from 'react';
import { Button, Label, Radio, Skeleton, Textarea, useToastContext } from '@librechat/client';
import type { TCreditOrder, TCreditPackage } from 'librechat-data-provider';
import {
  useCreditOrdersQuery,
  useGetStartupConfig,
  useCreditCheckoutMutation,
  useRequestCreditsMutation,
  useCancelCreditOrderMutation,
} from '~/data-provider';
import {
  errorKey,
  formatDate,
  formatPrice,
  formatCredits,
  STATUS_TONES,
  STATUS_LABELS,
} from './labels';
import useBalanceDisplay from '~/hooks/useBalanceDisplay';
import useLocalize from '~/hooks/useLocalize';

const MAX_NOTE = 500;

/** Only a payment page of the provider, never a script or a relative address. */
function isPaymentPage(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

function usePackageLabel(): (item: TCreditPackage) => string {
  const localize = useLocalize();
  const { display, currency } = useBalanceDisplay();
  return useCallback(
    (item: TCreditPackage) => {
      const amount = localize(
        display === 'currency' ? 'com_ui_credits_package_value' : 'com_ui_credits_package',
        { 0: formatCredits(item.credits, display, currency) },
      );
      const name = item.label ?? amount;
      return item.price ? `${name} · ${formatPrice(item.price)}` : name;
    },
    [localize, display, currency],
  );
}

function OrderRow({ order }: { order: TCreditOrder }) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const { display, currency } = useBalanceDisplay();
  const cancel = useCancelCreditOrderMutation();
  const canCancel = order.kind === 'request' && order.status === 'pending';
  return (
    <li className="border-border-light flex items-start justify-between gap-3 border-b py-2 last:border-b-0">
      <div className="min-w-0 text-sm">
        <div className="text-text-primary tabular-nums">
          {formatCredits(order.credits, display, currency)}
          {order.price && (
            <span className="text-text-secondary"> · {formatPrice(order.price)}</span>
          )}
        </div>
        <div className="text-text-secondary text-xs">
          {formatDate(order.createdAt)} ·{' '}
          <span className={STATUS_TONES[order.status]}>
            {localize(STATUS_LABELS[order.status])}
          </span>
        </div>
        {order.status === 'rejected' && order.reason && (
          <p className="text-text-secondary mt-1 text-xs wrap-anywhere">{order.reason}</p>
        )}
      </div>
      {canCancel && (
        <Button
          size="sm"
          variant="outline"
          disabled={cancel.isLoading}
          onClick={() =>
            cancel.mutate(order.id, {
              onError: (error) =>
                showToast({ status: 'error', message: localize(errorKey(error)) }),
            })
          }
        >
          {localize('com_ui_cancel')}
        </Button>
      )}
    </li>
  );
}

function Orders() {
  const localize = useLocalize();
  const headingId = useId();
  const orders = useCreditOrdersQuery();
  if (orders.isLoading) {
    return (
      <div className="space-y-2" aria-busy="true" data-testid="credit-orders-loading">
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  }
  if (orders.isError) {
    return (
      <div role="alert" className="text-text-destructive flex items-center gap-3 text-sm">
        {localize('com_ui_credits_orders_error')}
        <Button size="sm" variant="outline" onClick={() => orders.refetch()}>
          {localize('com_ui_retry')}
        </Button>
      </div>
    );
  }
  const list = orders.data?.orders ?? [];
  return (
    <section aria-labelledby={headingId}>
      <h4 id={headingId} className="text-text-primary text-sm font-medium">
        {localize('com_ui_credits_orders')}
      </h4>
      {list.length === 0 ? (
        <p className="text-text-secondary text-sm">{localize('com_ui_credits_orders_empty')}</p>
      ) : (
        <ul>
          {list.map((order) => (
            <OrderRow key={order.id} order={order} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Asking for credits, or paying for them, and what became of earlier requests. */
export default function TopUp({
  go = (url: string) => window.location.assign(url),
}: {
  /** Opens the payment page; tests pass their own. */
  go?: (url: string) => void;
}) {
  const localize = useLocalize();
  const noteId = useId();
  const groupId = useId();
  const { showToast } = useToastContext();
  const { data: startup } = useGetStartupConfig();
  const offer = startup?.credits;
  const label = usePackageLabel();
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const [note, setNote] = useState('');
  const ask = useRequestCreditsMutation();
  const pay = useCreditCheckoutMutation();

  const packages = useMemo(() => offer?.packages ?? [], [offer?.packages]);
  const options = useMemo(
    () => packages.map((item) => ({ value: item.id, label: label(item) })),
    [packages, label],
  );
  if (!offer) {
    return null;
  }

  const choice = packages.find((item) => item.id === (selected ?? packages[0]?.id));
  const canPay = offer.checkout && choice?.price != null;
  const busy = ask.isLoading || pay.isLoading;
  const fail = (error: unknown) =>
    showToast({ status: 'error', message: localize(errorKey(error)) });

  const request = () => {
    if (!choice) {
      return;
    }
    ask.mutate(
      { packageId: choice.id, ...(note.trim() && { note: note.trim() }) },
      {
        onSuccess: () => {
          setNote('');
          showToast({ status: 'success', message: localize('com_ui_credits_requested') });
        },
        onError: fail,
      },
    );
  };

  const checkout = () => {
    if (!choice) {
      return;
    }
    pay.mutate(
      { packageId: choice.id },
      {
        onSuccess: ({ url }) => {
          if (!isPaymentPage(url)) {
            showToast({ status: 'error', message: localize('com_ui_credits_error_checkout') });
            return;
          }
          go(url);
        },
        onError: fail,
      },
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {offer.instructions && (
        <p className="text-text-secondary text-sm wrap-anywhere whitespace-pre-line">
          {offer.instructions}
        </p>
      )}
      {packages.length === 0 ? (
        <p className="text-text-secondary text-sm">{localize('com_ui_credits_no_packages')}</p>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <span id={groupId} className="text-text-primary text-sm font-medium">
              {localize('com_ui_credits_package_choose')}
            </span>
            <Radio
              options={options}
              value={choice?.id}
              onChange={setSelected}
              disabled={busy}
              wrap
              aria-labelledby={groupId}
            />
          </div>
          {offer.requests && (
            <div className="flex flex-col gap-1">
              <Label htmlFor={noteId}>{localize('com_ui_credits_note')}</Label>
              <Textarea
                id={noteId}
                value={note}
                maxLength={MAX_NOTE}
                rows={2}
                disabled={busy}
                placeholder={localize('com_ui_credits_note_placeholder')}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
          )}
          {(offer.requests || canPay) && (
            <div className="flex flex-wrap gap-2">
              {offer.requests && (
                <Button variant="outline" disabled={busy || !choice} onClick={request}>
                  {localize('com_ui_credits_request')}
                </Button>
              )}
              {canPay && (
                <Button disabled={busy} onClick={checkout}>
                  {localize('com_ui_credits_pay')}
                </Button>
              )}
            </div>
          )}
        </>
      )}
      <Orders />
    </div>
  );
}
