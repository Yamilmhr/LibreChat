import { useId, useRef, useState } from 'react';
import { SystemRoles } from 'librechat-data-provider';
import { Avatar, Button, Input, Label, useToastContext } from '@librechat/client';
import type { TAccountDecision, TAdminAccount, TUser } from 'librechat-data-provider';
import type { ReactNode } from 'react';
import type { TranslationKeys } from '~/hooks/useLocalize';
import { useAccountCreditsMutation, useAccountStatusMutation } from '~/data-provider';
import { formatCredits, formatDate } from '~/components/Balance/labels';
import useBalanceDisplay from '~/hooks/useBalanceDisplay';
import { formatTimeAgo } from '~/utils/relative';
import useLocalize from '~/hooks/useLocalize';
import { STATUSES, errorKey } from './labels';
import { cn } from '~/utils';

const DONE: Record<TAccountDecision, TranslationKeys> = {
  active: 'com_ui_accounts_done_active',
  suspended: 'com_ui_accounts_done_suspended',
  rejected: 'com_ui_accounts_done_rejected',
};

/** Moves the keyboard into a form that replaced the button that opened it. */
const focus = (node: HTMLElement | null) => node?.focus();

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-text-secondary text-xs">{label}</dt>
      <dd className="text-text-primary truncate text-sm tabular-nums">{children}</dd>
    </div>
  );
}

/** One account: who it is, whether it may be used, what it spends, and what an admin can do. */
export default function Account({
  account,
  self,
  balance,
}: {
  account: TAdminAccount;
  /** The admin's own account, which they cannot close. */
  self: boolean;
  /** Accounts have credits on this deployment. */
  balance: boolean;
}) {
  const localize = useLocalize();
  const creditsId = useId();
  const { showToast } = useToastContext();
  const { display, currency } = useBalanceDisplay();
  const change = useAccountStatusMutation();
  const limit = useAccountCreditsMutation();
  const [mode, setMode] = useState<'suspend' | 'credits' | null>(null);
  const [credits, setCredits] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const busy = change.isLoading || limit.isLoading;
  const { label, tone, Icon } = STATUSES[account.status];
  const amount = Number(credits);
  const valid = credits.trim() !== '' && Number.isSafeInteger(amount) && amount >= 0;
  const who = account.name ?? account.email;
  const admit = localize(
    account.status === 'suspended' ? 'com_ui_accounts_reactivate' : 'com_ui_approve',
  );

  const fail = (error: unknown) =>
    showToast({ status: 'error', message: localize(errorKey(error)) });
  const close = () => {
    setMode(null);
    /** The form is gone after this render, and focus would go to the page with it. */
    requestAnimationFrame(() => triggerRef.current?.focus());
  };
  const decide = (status: TAccountDecision) =>
    change.mutate(
      { id: account.id, status },
      {
        onSuccess: () => {
          setMode(null);
          showToast({ status: 'success', message: localize(DONE[status], { 0: who }) });
        },
        onError: fail,
      },
    );

  return (
    <li className="border-border-light flex flex-col gap-3 border-b py-4 first:pt-0 last:border-b-0">
      <div className="flex items-start gap-3">
        <Avatar user={account as Partial<TUser> as TUser} size={36} alt="" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2">
            <span className="text-text-primary text-sm font-medium wrap-anywhere">{who}</span>
            {account.role === SystemRoles.ADMIN && (
              <span className="text-text-secondary text-xs">{localize('com_ui_admin')}</span>
            )}
            {self && (
              <span className="text-text-secondary text-xs">{localize('com_ui_accounts_you')}</span>
            )}
          </div>
          {account.name && (
            <div dir="ltr" className="text-text-secondary text-xs wrap-anywhere rtl:text-right">
              {account.email}
            </div>
          )}
        </div>
        <span className={cn('inline-flex shrink-0 items-center gap-1 text-xs', tone)}>
          <Icon className="size-3.5 shrink-0" aria-hidden="true" />
          {localize(label)}
        </span>
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Fact label={localize('com_ui_accounts_last_seen')}>
          {account.lastSeenAt
            ? formatTimeAgo(new Date(account.lastSeenAt), Date.now())
            : localize('com_ui_accounts_unseen')}
        </Fact>
        {balance && (
          <>
            <Fact label={localize('com_ui_accounts_credits_left')}>
              {account.credits == null
                ? '–'
                : formatCredits(Math.max(0, account.credits), display, currency)}
            </Fact>
            <Fact label={localize('com_ui_accounts_spent')}>
              {formatCredits(account.spent, display, currency)}
            </Fact>
          </>
        )}
        <Fact label={localize('com_ui_accounts_joined')}>
          {account.createdAt ? formatDate(account.createdAt) : '–'}
        </Fact>
      </dl>

      {mode === null && (
        <div className="flex flex-wrap gap-2">
          {account.status !== 'active' && (
            <Button
              size="sm"
              disabled={busy}
              aria-label={`${admit}: ${who}`}
              onClick={() => decide('active')}
            >
              {admit}
            </Button>
          )}
          {account.status === 'pending' && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              aria-label={`${localize('com_ui_reject')}: ${who}`}
              onClick={() => decide('rejected')}
            >
              {localize('com_ui_reject')}
            </Button>
          )}
          {balance && (
            <Button
              ref={triggerRef}
              size="sm"
              variant="outline"
              disabled={busy}
              aria-label={`${localize('com_ui_accounts_set_credits')}: ${who}`}
              onClick={() => {
                setCredits(String(Math.max(0, Math.round(account.credits ?? 0))));
                setMode('credits');
              }}
            >
              {localize('com_ui_accounts_set_credits')}
            </Button>
          )}
          {account.status === 'active' && !self && (
            <Button
              ref={balance ? undefined : triggerRef}
              size="sm"
              variant="outline"
              disabled={busy}
              aria-label={`${localize('com_ui_accounts_suspend')}: ${who}`}
              onClick={() => setMode('suspend')}
            >
              {localize('com_ui_accounts_suspend')}
            </Button>
          )}
        </div>
      )}

      {mode === 'suspend' && (
        <div role="alertdialog" aria-label={who} className="flex flex-col gap-2">
          <p className="text-text-primary text-sm">{localize('com_ui_accounts_suspend_confirm')}</p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => decide('suspended')}
            >
              {localize('com_ui_accounts_suspend')}
            </Button>
            <Button size="sm" variant="outline" ref={focus} disabled={busy} onClick={close}>
              {localize('com_ui_cancel')}
            </Button>
          </div>
        </div>
      )}

      {mode === 'credits' && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid) {
              return;
            }
            limit.mutate(
              { id: account.id, credits: amount },
              {
                onSuccess: () => {
                  close();
                  showToast({
                    status: 'success',
                    message: localize('com_ui_accounts_done_credits', { 0: who }),
                  });
                },
                onError: fail,
              },
            );
          }}
        >
          <Label htmlFor={creditsId}>{localize('com_ui_accounts_credits_label')}</Label>
          <Input
            id={creditsId}
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            ref={focus}
            value={credits}
            disabled={busy}
            aria-describedby={`${creditsId}-hint`}
            onChange={(event) => setCredits(event.target.value)}
          />
          <p id={`${creditsId}-hint`} className="text-text-secondary text-xs">
            {localize('com_ui_accounts_credits_hint')}
          </p>
          <div className="flex gap-2">
            <Button size="sm" type="submit" disabled={!valid || busy}>
              {localize('com_ui_save')}
            </Button>
            <Button size="sm" type="button" variant="outline" disabled={busy} onClick={close}>
              {localize('com_ui_cancel')}
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}
