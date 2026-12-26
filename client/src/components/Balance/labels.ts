import { formatBalanceAmount } from '@librechat/chat';
import { Ban, Clock, Loader, CircleX, TimerOff, CircleCheck, TriangleAlert } from 'lucide-react';
import type { TCreditErrorCode, TCreditOrderStatus, TCreditPrice } from 'librechat-data-provider';
import type { LucideIcon } from 'lucide-react';
import type { TranslationKeys } from '~/hooks/useLocalize';
import type { CurrencyConfig } from '~/utils';
import { getResponseErrorCode } from '~/utils/errors';

export const STATUS_LABELS: Record<TCreditOrderStatus, TranslationKeys> = {
  pending: 'com_ui_credit_status_pending',
  crediting: 'com_ui_credit_status_crediting',
  credited: 'com_ui_credit_status_credited',
  rejected: 'com_ui_credit_status_rejected',
  cancelled: 'com_ui_credit_status_cancelled',
  expired: 'com_ui_credit_status_expired',
  failed: 'com_ui_credit_status_failed',
};

export const STATUS_TONES: Record<TCreditOrderStatus, string> = {
  pending: 'text-status-warning',
  crediting: 'text-status-info',
  credited: 'text-status-success',
  rejected: 'text-text-destructive',
  cancelled: 'text-text-tertiary',
  expired: 'text-text-tertiary',
  failed: 'text-text-destructive',
};

export const STATUS_ICONS: Record<TCreditOrderStatus, LucideIcon> = {
  pending: Clock,
  crediting: Loader,
  credited: CircleCheck,
  rejected: CircleX,
  cancelled: Ban,
  expired: TimerOff,
  failed: TriangleAlert,
};

const ERRORS: Partial<Record<TCreditErrorCode, TranslationKeys>> = {
  too_many_pending: 'com_ui_credits_error_pending_limit',
  checkout_failed: 'com_ui_credits_error_checkout',
  checkout_unavailable: 'com_ui_credits_error_checkout',
  limited: 'com_ui_credits_error_limited',
  no_user: 'com_ui_credits_error_no_user',
  not_pending: 'com_ui_credits_error_changed',
  busy: 'com_ui_credits_error_changed',
  invalid: 'com_ui_credits_error_invalid',
};

/** The copy for a refused credit call; anything unknown gets the general message. */
export function errorKey(error: unknown): TranslationKeys {
  const code = getResponseErrorCode<TCreditErrorCode>(error);
  return (code && ERRORS[code]) || 'com_ui_credits_error';
}

export function formatPrice(price: TCreditPrice): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: price.currency.toUpperCase(),
    }).format(price.amount);
  } catch {
    return `${price.amount} ${price.currency.toUpperCase()}`;
  }
}

/** An amount of credits the way the balance shows it: credits, or what they buy. */
export function formatCredits(
  credits: number,
  display: 'credits' | 'currency' | 'percent',
  currency?: CurrencyConfig,
): string {
  return formatBalanceAmount(credits, display === 'currency' ? 'currency' : 'credits', currency, {
    compact: true,
  });
}

export function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value));
}
