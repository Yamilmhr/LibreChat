import { ErrorTypes, SystemRoles } from 'librechat-data-provider';
import type { TAccountStatus } from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';

export type AccountState = { _id?: unknown; status?: TAccountStatus | null };

/**
 * Why an account an admin has not approved, or has suspended or rejected, may not be used; absent
 * for an account in good standing. Every path that turns credentials into a user asks this.
 */
export function accountRefusal(
  user: AccountState | null | undefined,
): ErrorTypes.ACCOUNT_PENDING | ErrorTypes.ACCOUNT_BLOCKED | undefined {
  const status = user?.status ?? 'active';
  if (status === 'active') {
    return undefined;
  }
  return status === 'pending' ? ErrorTypes.ACCOUNT_PENDING : ErrorTypes.ACCOUNT_BLOCKED;
}

/** The status someone's own sign-up starts with; none unless `registration.approval` holds it. */
export function initialStatus(
  config: Pick<AppConfig, 'registration'> | null | undefined,
  role: string | undefined,
): { status?: 'pending' } {
  return config?.registration?.approval === true && role !== SystemRoles.ADMIN
    ? { status: 'pending' }
    : {};
}
