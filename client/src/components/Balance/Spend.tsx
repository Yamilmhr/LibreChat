import { useId, useMemo, useState } from 'react';
import { useRecoilValue } from 'recoil';
import { SPEND_DAYS } from 'librechat-data-provider';
import { Button, Heatmap, Progress, Radio, Skeleton } from '@librechat/client';
import type { TSpendResponse } from 'librechat-data-provider';
import useBalanceDisplay from '~/hooks/useBalanceDisplay';
import { useSpendQuery } from '~/data-provider';
import useLocalize from '~/hooks/useLocalize';
import { formatCredits } from './labels';
import { cn } from '~/utils';
import store from '~/store';

type Days = (typeof SPEND_DAYS)[number];

/** Models named one by one; the rest are added up in a last row. */
const MAX_MODELS = 6;

/** The language the app is in, or the browser's where the setting follows it. */
function useLocale(): string | undefined {
  const lang = useRecoilValue(store.lang);
  return lang === 'auto' ? undefined : lang;
}

function Details({ data }: { data: TSpendResponse }) {
  const localize = useLocalize();
  const locale = useLocale();
  const { display, currency } = useBalanceDisplay();
  const { total, models, heatmap } = data;

  const labels = useMemo(() => {
    const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long' });
    const hour = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' });
    return {
      label: localize('com_ui_spend_when'),
      /** 2023-01-01 was a Sunday, so day n of that week is weekday n. */
      days: Array.from({ length: 7 }, (_, day) => weekday.format(new Date(2023, 0, 1 + day))),
      hour: (value: number) => hour.format(new Date(2023, 0, 1, value)),
      tick: (value: number) => String(value).padStart(2, '0'),
      cell: (day: string, time: string, amount: string) =>
        localize('com_ui_spend_cell', { day, time, amount }),
      less: localize('com_insights_less'),
      more: localize('com_insights_more'),
    };
  }, [locale, localize]);

  const rows = useMemo(() => {
    const named = models.slice(0, MAX_MODELS).map(({ model, credits }) => ({
      key: `model-${model ?? ''}`,
      name: model ?? localize('com_ui_unknown'),
      credits,
    }));
    const rest = models.slice(MAX_MODELS).reduce((sum, { credits }) => sum + credits, 0);
    return rest > 0
      ? [...named, { key: 'rest', name: localize('com_ui_spend_other'), credits: rest }]
      : named;
  }, [models, localize]);

  const share = (credits: number) =>
    new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(
      credits / total,
    );
  /** Where the deployment shows balances as a share, amounts stay out of here too. */
  const amount = (credits: number) =>
    display === 'percent' ? share(credits) : formatCredits(credits, display, currency);

  if (total <= 0) {
    return (
      <p className="text-text-secondary py-6 text-center text-sm">
        {localize(models.length > 0 ? 'com_ui_spend_free' : 'com_insights_empty_period')}
      </p>
    );
  }
  return (
    <>
      {display !== 'percent' && (
        <p className="text-text-primary text-sm">
          <bdi className="text-lg font-semibold tabular-nums">{amount(total)}</bdi>{' '}
          <span className="text-text-secondary">{localize('com_ui_spend_total')}</span>
        </p>
      )}
      <ul aria-label={localize('com_ui_spend_models')} className="flex flex-col gap-3">
        {rows.map(({ key, name, credits }) => (
          <li key={key} className="flex flex-col gap-1.5 text-sm">
            <span className="flex items-baseline justify-between gap-3">
              <bdi className="text-text-primary min-w-0 truncate">{name}</bdi>
              <span className="text-text-secondary shrink-0 text-xs tabular-nums">
                {display !== 'percent' && <bdi>{amount(credits)}</bdi>}
                {display !== 'percent' && ' · '}
                <bdi>{share(credits)}</bdi>
              </span>
            </span>
            <Progress aria-hidden="true" className="h-1.5" value={(credits / total) * 100} />
          </li>
        ))}
      </ul>
      <Heatmap compact values={heatmap} labels={labels} format={amount} />
    </>
  );
}

/** Where the signed-in user's credits went: by model, and by the hour of the week. */
export default function Spend() {
  const localize = useLocalize();
  const headingId = useId();
  const [days, setDays] = useState<Days>(30);
  const { data, isError, isPreviousData, refetch } = useSpendQuery(days);
  const locale = useLocale();
  const options = useMemo(() => {
    const format = new Intl.NumberFormat(locale, {
      style: 'unit',
      unit: 'day',
      unitDisplay: 'long',
    });
    return SPEND_DAYS.map((value) => ({ value: String(value), label: format.format(value) }));
  }, [locale]);

  let body = (
    <div aria-busy="true" className="flex flex-col gap-3" data-testid="spend-loading">
      <Skeleton className="h-6 w-1/3" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
  if (isError) {
    body = (
      <div role="alert" className="text-text-destructive flex items-center gap-3 text-sm">
        {localize('com_ui_spend_error')}
        <Button size="sm" variant="outline" onClick={() => refetch()}>
          {localize('com_ui_retry')}
        </Button>
      </div>
    );
  } else if (data) {
    body = (
      <div
        aria-busy={isPreviousData}
        className={cn('flex flex-col gap-4', isPreviousData && 'opacity-60')}
      >
        <Details data={data} />
      </div>
    );
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={headingId} className="text-text-primary text-sm font-medium">
          {localize('com_ui_settings_label_spend')}
        </h4>
        <Radio
          options={options}
          value={String(days)}
          onChange={(value) => setDays(SPEND_DAYS.find((item) => String(item) === value) ?? 30)}
          aria-labelledby={headingId}
        />
      </div>
      {body}
    </section>
  );
}
