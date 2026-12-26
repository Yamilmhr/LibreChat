/** Whether an account may be used. Records without a status, which predate it, are `active`. */
export const ACCOUNT_STATUSES = ['active', 'pending', 'suspended', 'rejected'] as const;
export type TAccountStatus = (typeof ACCOUNT_STATUSES)[number];

/** A new account becomes `pending` by signing up only, so an admin sets one of the others. */
export type TAccountDecision = Exclude<TAccountStatus, 'pending'>;

export interface TAdminAccount {
  id: string;
  name?: string;
  email: string;
  avatar?: string;
  role: string;
  provider: string;
  status: TAccountStatus;
  createdAt?: string;
  /** The latest chat or renewed session. Absent when neither is on record. */
  lastSeenAt?: string;
  /** Browsers and devices that are signed in. */
  sessions: number;
  /** Credits left. Absent when the account has no balance record. */
  credits?: number;
  /** Credits spent in the last 30 days. */
  spent: number;
}

export interface TAdminAccountsParams {
  status?: TAccountStatus;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface TAdminAccountsResponse {
  accounts: TAdminAccount[];
  /** Accounts that match the filter, on every page. */
  total: number;
  /** Accounts of the whole deployment by status. */
  counts: Record<TAccountStatus, number>;
}

export interface TAdminAccountResponse {
  account: TAdminAccount;
}

export interface TAccountStatusBody {
  status: TAccountDecision;
}

export interface TAccountCreditsBody {
  credits: number;
}

/** Stable codes of a refused account change, for the UI to word. */
export type TAccountErrorCode = 'invalid' | 'not_found' | 'self' | 'forbidden' | 'balance_disabled';
