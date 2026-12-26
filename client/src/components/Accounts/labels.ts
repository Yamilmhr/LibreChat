import { Ban, Clock, CircleX, CircleCheck } from 'lucide-react';
import type { TAccountErrorCode, TAccountStatus } from 'librechat-data-provider';
import type { LucideIcon } from 'lucide-react';
import type { TranslationKeys } from '~/hooks/useLocalize';
import { getResponseErrorCode } from '~/utils/errors';

export const STATUSES: Record<
  TAccountStatus,
  { label: TranslationKeys; tone: string; Icon: LucideIcon }
> = {
  active: { label: 'com_ui_accounts_active', tone: 'text-status-success', Icon: CircleCheck },
  pending: { label: 'com_ui_accounts_pending', tone: 'text-status-warning', Icon: Clock },
  suspended: { label: 'com_ui_accounts_suspended', tone: 'text-text-destructive', Icon: Ban },
  rejected: { label: 'com_ui_accounts_rejected', tone: 'text-text-tertiary', Icon: CircleX },
};

const ERRORS: Partial<Record<TAccountErrorCode, TranslationKeys>> = {
  self: 'com_ui_accounts_error_self',
  forbidden: 'com_ui_accounts_error_forbidden',
  not_found: 'com_ui_accounts_error_missing',
  invalid: 'com_ui_accounts_error_credits',
};

/** The copy for a refused change; anything unknown gets the general message. */
export function errorKey(error: unknown): TranslationKeys {
  const code = getResponseErrorCode<TAccountErrorCode>(error);
  return (code && ERRORS[code]) || 'com_ui_accounts_error';
}
