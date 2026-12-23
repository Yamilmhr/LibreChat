/** Where an order stands. Only `pending` can still change, apart from the short `crediting`. */
export const CREDIT_ORDER_STATUSES = [
  'pending',
  'crediting',
  'credited',
  'rejected',
  'cancelled',
  'expired',
  'failed',
] as const;
export type TCreditOrderStatus = (typeof CREDIT_ORDER_STATUSES)[number];

/** A request waits for someone to approve it, a grant is credited at once, a checkout is paid. */
export type TCreditOrderKind = 'request' | 'grant' | 'checkout';

export interface TCreditPrice {
  /** In whole units of the currency, as `credits.packages` gives it. */
  amount: number;
  currency: string;
}

export interface TCreditOrder {
  id: string;
  kind: TCreditOrderKind;
  status: TCreditOrderStatus;
  credits: number;
  packageId?: string;
  price?: TCreditPrice;
  /** What the person wrote with a request. */
  note?: string;
  /** Why it was rejected, or what the grant was for. */
  reason?: string;
  createdAt: string;
  decidedAt?: string;
}

export interface TAdminCreditOrder extends TCreditOrder {
  user: { id: string; name?: string; email?: string };
}

export interface TCreditOrdersResponse {
  orders: TCreditOrder[];
}

export interface TAdminCreditOrdersResponse {
  orders: TAdminCreditOrder[];
}

export interface TCreditOrderResponse {
  order: TCreditOrder;
}

export interface TCreditRequestBody {
  packageId: string;
  note?: string;
}

export interface TCreditCheckoutBody {
  packageId: string;
}

export interface TCreditCheckoutResponse {
  /** The payment page to send the person to. */
  url: string;
}

export interface TCreditGrantBody {
  email: string;
  credits: number;
  reason?: string;
}

export interface TCreditRejectBody {
  reason?: string;
}

/** Stable codes of a refused credit call, for the UI to word. */
export type TCreditErrorCode =
  | 'disabled'
  | 'invalid'
  | 'unknown_package'
  | 'too_many_pending'
  | 'not_found'
  | 'not_pending'
  | 'busy'
  | 'no_user'
  | 'checkout_unavailable'
  | 'checkout_failed'
  | 'limited';
