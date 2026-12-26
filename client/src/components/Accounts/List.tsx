import { useId, useState } from 'react';
import { Users } from 'lucide-react';
import { ACCOUNT_STATUSES } from 'librechat-data-provider';
import { Button, Dropdown, EmptyState, FilterInput, Skeleton } from '@librechat/client';
import type { TAccountStatus } from 'librechat-data-provider';
import { useAccountsQuery, useGetStartupConfig } from '~/data-provider';
import { useAuthContext } from '~/hooks/AuthContext';
import useDebounce from '~/hooks/Input/useDebounce';
import useLocalize from '~/hooks/useLocalize';
import { STATUSES } from './labels';
import Account from './Account';

const PAGE = 20;
const SEARCH_DELAY = 300;

/** Every account for people who may manage users: waiting sign-ups to decide on, and the rest. */
export default function List() {
  const localize = useLocalize();
  const inputId = useId();
  const { user } = useAuthContext();
  const { data: startup } = useGetStartupConfig();
  const [picked, setPicked] = useState<TAccountStatus | 'all' | null>(null);
  const [text, setText] = useState('');
  const [offset, setOffset] = useState(0);
  const search = useDebounce(text.trim(), SEARCH_DELAY);
  const filter = picked ?? 'all';
  const accounts = useAccountsQuery({
    ...(filter !== 'all' && { status: filter }),
    ...(search && { search }),
    limit: PAGE,
    offset,
  });
  const { data } = accounts;
  const total = data?.total ?? 0;
  const all = data ? Object.values(data.counts).reduce((sum, count) => sum + count, 0) : undefined;
  const count = (value: number | undefined) => (value == null ? '' : ` (${value})`);

  return (
    <div className="flex flex-col gap-4" aria-busy={accounts.isFetching}>
      {!!data?.counts.pending && filter !== 'pending' && (
        <div className="border-status-warning-border bg-status-warning-subtle flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
          <p className="text-text-primary text-sm">
            {localize('com_ui_accounts_waiting', { count: data.counts.pending })}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setPicked('pending');
              setOffset(0);
            }}
          >
            {localize('com_ui_accounts_review')}
          </Button>
        </div>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <FilterInput
          inputId={inputId}
          label={localize('com_ui_accounts_search')}
          surface="dialog"
          size="default"
          containerClassName="flex-1"
          maxLength={200}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setOffset(0);
          }}
        />
        <Dropdown
          value={filter}
          ariaLabel={localize('com_ui_accounts_filter')}
          testId="accounts-filter"
          options={[
            { value: 'all', label: localize('com_ui_accounts_all') + count(all) },
            ...ACCOUNT_STATUSES.map((status) => ({
              value: status,
              label: localize(STATUSES[status].label) + count(data?.counts[status]),
            })),
          ]}
          onChange={(value) => {
            setPicked(ACCOUNT_STATUSES.find((status) => status === value) ?? 'all');
            setOffset(0);
          }}
        />
      </div>

      {accounts.isLoading && (
        <div className="space-y-3" data-testid="accounts-loading">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      )}
      {accounts.isError && (
        <div role="alert" className="text-text-destructive flex items-center gap-3 text-sm">
          {localize('com_ui_accounts_load_error')}
          <Button size="sm" variant="outline" onClick={() => accounts.refetch()}>
            {localize('com_ui_retry')}
          </Button>
        </div>
      )}
      {accounts.isSuccess && data != null && data.accounts.length === 0 && (
        <EmptyState icon={Users} description={localize('com_ui_accounts_empty')} />
      )}
      {!accounts.isError && data != null && data.accounts.length > 0 && (
        <ul>
          {data.accounts.map((account) => (
            <Account
              key={account.id}
              account={account}
              self={account.id === user?.id}
              balance={startup?.balance?.enabled === true}
            />
          ))}
        </ul>
      )}
      {(offset > 0 || total > PAGE) && (
        <div className="flex items-center justify-between gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={offset === 0 || accounts.isFetching}
            onClick={() => setOffset(Math.max(0, offset - PAGE))}
          >
            {localize('com_ui_accounts_newer')}
          </Button>
          <span className="text-text-secondary text-xs tabular-nums">
            {localize('com_ui_accounts_range', {
              0: Math.min(offset + 1, total),
              1: Math.min(offset + PAGE, total),
              2: total,
            })}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={offset + PAGE >= total || accounts.isFetching}
            onClick={() => setOffset(offset + PAGE)}
          >
            {localize('com_ui_accounts_older')}
          </Button>
        </div>
      )}
    </div>
  );
}
