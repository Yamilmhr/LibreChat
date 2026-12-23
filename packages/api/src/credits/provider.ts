/** Currencies whose smallest unit is the whole unit (Stripe's list). */
const ZERO_DECIMAL = new Set([
  'bif',
  'clp',
  'djf',
  'gnf',
  'jpy',
  'kmf',
  'krw',
  'mga',
  'pyg',
  'rwf',
  'ugx',
  'vnd',
  'vuv',
  'xaf',
  'xof',
  'xpf',
]);

/** A price in whole units, such as 4.99 euros, in the currency's smallest unit: 499 cents. */
export function toMinorUnits(amount: number, currency: string): number {
  return ZERO_DECIMAL.has(currency.toLowerCase()) ? Math.round(amount) : Math.round(amount * 100);
}

export interface CheckoutInput {
  /** Comes back with every event about the checkout. */
  orderId: string;
  /** What the payment page names, such as "5,000,000 credits". */
  label: string;
  /** In the currency's smallest unit. */
  amount: number;
  currency: string;
  /** Prefills the payment page; never stored by us. */
  email?: string;
  successUrl: string;
  cancelUrl: string;
  expiresAt: Date;
}

export interface Checkout {
  /** The provider's id of the checkout, kept on the order. */
  ref: string;
  /** The payment page. */
  url: string;
}

/** What a verified delivery from the provider says happened. */
export type PaymentEvent =
  | { type: 'paid'; orderId: string; ref: string; amount: number; currency: string }
  | { type: 'expired'; orderId: string; ref: string }
  | { type: 'ignored' };

/**
 * A way of paying online. Stripe is one; another is a second implementation, not a branch. The
 * caller supplies it, configured, so the service never reads keys itself.
 */
export interface PaymentProvider {
  id: string;
  createCheckout: (input: CheckoutInput, signal?: AbortSignal) => Promise<Checkout>;
  /**
   * Checks that a delivery came from the provider and reads it. Null when the signature does not
   * hold: such a body is never trusted.
   */
  readEvent: (
    body: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ) => PaymentEvent | null;
}
