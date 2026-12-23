import { useId, useState } from 'react';
import { Button, Input, Label, Skeleton, useToastContext } from '@librechat/client';
import type { TAdminCreditOrder } from 'librechat-data-provider';
import type { FormEvent } from 'react';
import {
  useGrantCreditsMutation,
  useAdminCreditOrdersQuery,
  useRejectCreditOrderMutation,
  useApproveCreditOrderMutation,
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

const MAX_REASON = 500;

function Row({ order }: { order: TAdminCreditOrder }) {
  const localize = useLocalize();
  const reasonId = useId();
  const { showToast } = useToastContext();
  const { display, currency } = useBalanceDisplay();
  const approve = useApproveCreditOrderMutation();
  const reject = useRejectCreditOrderMutation();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const busy = approve.isLoading || reject.isLoading;
  const fail = (error: unknown) =>
    showToast({ status: 'error', message: localize(errorKey(error)) });
  const who = order.user.name ?? order.user.email ?? order.user.id;
  const open = order.kind === 'request' && order.status === 'pending';

  return (
    <li className="border-border-light flex flex-col gap-2 border-b py-3 last:border-b-0">
      <div className="flex flex-wrap items-start justify-between gap-2 text-sm">
        <div className="min-w-0">
          <div className="text-text-primary font-medium wrap-anywhere">{who}</div>
          {order.user.email && order.user.name && (
            <div className="text-text-secondary text-xs wrap-anywhere">{order.user.email}</div>
          )}
        </div>
        <div className="text-end">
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
        </div>
      </div>
      {(order.note ?? order.reason) && (
        <p className="text-text-secondary text-xs wrap-anywhere whitespace-pre-line">
          {order.note ?? order.reason}
        </p>
      )}
      {open && !rejecting && (
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              approve.mutate(order.id, {
                onSuccess: () =>
                  showToast({ status: 'success', message: localize('com_ui_credits_approved') }),
                onError: fail,
              })
            }
          >
            {localize('com_ui_credits_approve')}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setRejecting(true)}>
            {localize('com_ui_credits_reject')}
          </Button>
        </div>
      )}
      {open && rejecting && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            reject.mutate(
              { id: order.id, ...(reason.trim() && { reason: reason.trim() }) },
              { onSuccess: () => setRejecting(false), onError: fail },
            );
          }}
        >
          <Label htmlFor={reasonId}>{localize('com_ui_credits_reject_reason')}</Label>
          <Input
            id={reasonId}
            value={reason}
            maxLength={MAX_REASON}
            disabled={busy}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="flex gap-2">
            <Button size="sm" type="submit" variant="destructive" disabled={busy}>
              {localize('com_ui_credits_reject')}
            </Button>
            <Button
              size="sm"
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setRejecting(false)}
            >
              {localize('com_ui_cancel')}
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}

function Grant() {
  const localize = useLocalize();
  const ids = { email: useId(), credits: useId(), reason: useId() };
  const { showToast } = useToastContext();
  const grant = useGrantCreditsMutation();
  const [email, setEmail] = useState('');
  const [credits, setCredits] = useState('');
  const [reason, setReason] = useState('');
  const amount = Number(credits);
  const valid = email.trim() !== '' && Number.isSafeInteger(amount) && amount > 0;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) {
      return;
    }
    grant.mutate(
      { email: email.trim(), credits: amount, ...(reason.trim() && { reason: reason.trim() }) },
      {
        onSuccess: () => {
          setEmail('');
          setCredits('');
          setReason('');
          showToast({ status: 'success', message: localize('com_ui_credits_granted') });
        },
        onError: (error) => showToast({ status: 'error', message: localize(errorKey(error)) }),
      },
    );
  };

  return (
    <form className="flex flex-col gap-2" onSubmit={submit}>
      <h4 className="text-text-primary text-sm font-medium">{localize('com_ui_credits_grant')}</h4>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={ids.email}>{localize('com_ui_email')}</Label>
          <Input
            id={ids.email}
            type="email"
            autoComplete="off"
            value={email}
            disabled={grant.isLoading}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={ids.credits}>{localize('com_ui_credits_amount')}</Label>
          <Input
            id={ids.credits}
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={credits}
            disabled={grant.isLoading}
            onChange={(event) => setCredits(event.target.value)}
          />
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={ids.reason}>{localize('com_ui_credits_grant_reason')}</Label>
        <Input
          id={ids.reason}
          value={reason}
          maxLength={MAX_REASON}
          disabled={grant.isLoading}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <div>
        <Button type="submit" disabled={!valid || grant.isLoading}>
          {localize('com_ui_credits_grant_submit')}
        </Button>
      </div>
    </form>
  );
}

/** For people who may manage users: waiting requests to approve or reject, and direct grants. */
export default function Review() {
  const localize = useLocalize();
  const headingId = useId();
  const [all, setAll] = useState(false);
  const orders = useAdminCreditOrdersQuery(all ? undefined : 'pending');
  const list = orders.data?.orders ?? [];

  return (
    <div className="flex flex-col gap-6">
      <section
        aria-labelledby={headingId}
        aria-busy={orders.isLoading}
        className="flex flex-col gap-2"
      >
        <div className="flex items-center justify-between gap-2">
          <h4 id={headingId} className="text-text-primary text-sm font-medium">
            {localize(all ? 'com_ui_credits_review_all' : 'com_ui_credits_review_pending')}
          </h4>
          <Button size="sm" variant="outline" onClick={() => setAll((value) => !value)}>
            {localize(
              all ? 'com_ui_credits_review_show_pending' : 'com_ui_credits_review_show_all',
            )}
          </Button>
        </div>
        {orders.isLoading && (
          <div className="space-y-2" data-testid="credit-review-loading">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        )}
        {orders.isError && (
          <div role="alert" className="text-text-destructive flex items-center gap-3 text-sm">
            {localize('com_ui_credits_orders_error')}
            <Button size="sm" variant="outline" onClick={() => orders.refetch()}>
              {localize('com_ui_retry')}
            </Button>
          </div>
        )}
        {orders.isSuccess && list.length === 0 && (
          <p className="text-text-secondary text-sm">{localize('com_ui_credits_review_empty')}</p>
        )}
        {list.length > 0 && (
          <ul>
            {list.map((order) => (
              <Row key={order.id} order={order} />
            ))}
          </ul>
        )}
      </section>
      <Grant />
    </div>
  );
}
