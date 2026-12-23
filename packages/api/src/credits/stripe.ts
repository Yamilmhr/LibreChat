import { createHmac, timingSafeEqual } from 'crypto';
import type { Checkout, CheckoutInput, PaymentEvent, PaymentProvider } from './provider';

const API = 'https://api.stripe.com/v1';
/** How old a signed delivery may be, the same five minutes Stripe's libraries allow. */
const TOLERANCE_SECONDS = 300;
const TIMEOUT_MS = 20_000;

export interface StripeOptions {
  secretKey: string;
  webhookSecret: string;
  /** Only the call this provider makes, so a test can stand in for it. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => number;
}

/** Thrown when Stripe refuses a call; carries the status only, never the answer's text. */
export class StripeError extends Error {
  constructor(readonly status: number) {
    super(`Stripe answered ${status}`);
    this.name = 'StripeError';
  }
}

function form(input: CheckoutInput): URLSearchParams {
  const params = new URLSearchParams({
    mode: 'payment',
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    client_reference_id: input.orderId,
    'metadata[orderId]': input.orderId,
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': input.currency,
    'line_items[0][price_data][unit_amount]': String(input.amount),
    'line_items[0][price_data][product_data][name]': input.label,
    expires_at: String(Math.floor(input.expiresAt.getTime() / 1000)),
  });
  if (input.email) {
    params.set('customer_email', input.email);
  }
  return params;
}

/** The `t=` and `v1=` parts of a `Stripe-Signature` header. */
function parseSignature(header: string): { timestamp: number; signatures: string[] } | null {
  let timestamp = NaN;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [key, value] = part.split('=', 2).map((item) => item.trim());
    if (key === 't') {
      timestamp = Number(value);
    } else if (key === 'v1' && value) {
      signatures.push(value);
    }
  }
  return Number.isFinite(timestamp) && signatures.length > 0 ? { timestamp, signatures } : null;
}

function equal(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

interface Session {
  id?: unknown;
  payment_status?: unknown;
  amount_total?: unknown;
  currency?: unknown;
  client_reference_id?: unknown;
  metadata?: { orderId?: unknown } | null;
}

function readSession(type: string, session: Session): PaymentEvent {
  const ref = typeof session.id === 'string' ? session.id : '';
  const orderId = [session.metadata?.orderId, session.client_reference_id].find(
    (value): value is string => typeof value === 'string' && value !== '',
  );
  if (!ref || !orderId) {
    return { type: 'ignored' };
  }
  const paid =
    (type === 'checkout.session.completed' && session.payment_status === 'paid') ||
    type === 'checkout.session.async_payment_succeeded';
  if (paid) {
    return {
      type: 'paid',
      orderId,
      ref,
      amount: typeof session.amount_total === 'number' ? session.amount_total : NaN,
      currency: typeof session.currency === 'string' ? session.currency.toLowerCase() : '',
    };
  }
  if (type === 'checkout.session.expired' || type === 'checkout.session.async_payment_failed') {
    return { type: 'expired', orderId, ref };
  }
  /** Completed but not yet paid (a bank transfer): the async event follows. */
  return { type: 'ignored' };
}

/** Card payments through Stripe Checkout, with the keys the caller read from its environment. */
export function createStripeProvider({
  secretKey,
  webhookSecret,
  fetch: request = fetch,
  now = Date.now,
}: StripeOptions): PaymentProvider {
  return {
    id: 'stripe',

    async createCheckout(input, signal): Promise<Checkout> {
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      const response = await request(`${API}/checkout/sessions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          /** A retried start of the same order makes no second session. */
          'Idempotency-Key': `checkout-${input.orderId}`,
        },
        body: form(input).toString(),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok) {
        throw new StripeError(response.status);
      }
      const session = (await response.json()) as { id?: unknown; url?: unknown };
      if (typeof session.id !== 'string' || typeof session.url !== 'string') {
        throw new StripeError(response.status);
      }
      return { ref: session.id, url: session.url };
    },

    readEvent(body, headers) {
      const header = headers['stripe-signature'];
      const signed = parseSignature(Array.isArray(header) ? (header[0] ?? '') : (header ?? ''));
      if (!signed || Math.abs(now() / 1000 - signed.timestamp) > TOLERANCE_SECONDS) {
        return null;
      }
      const expected = createHmac('sha256', webhookSecret)
        .update(`${signed.timestamp}.`)
        .update(body)
        .digest('hex');
      if (!signed.signatures.some((signature) => equal(signature, expected))) {
        return null;
      }
      let event: { type?: unknown; data?: { object?: Session } };
      try {
        event = JSON.parse(body.toString('utf8'));
      } catch {
        return null;
      }
      if (typeof event.type !== 'string' || !event.type.startsWith('checkout.session.')) {
        return { type: 'ignored' };
      }
      return readSession(event.type, event.data?.object ?? {});
    },
  };
}

/**
 * Stripe from `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, or nothing when either is missing.
 * Keys stay in the environment because `librechat.yaml` is not a secret store.
 */
export function createStripeFromEnv(
  env: Record<string, string | undefined>,
): PaymentProvider | undefined {
  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim();
  return secretKey && webhookSecret
    ? createStripeProvider({ secretKey, webhookSecret })
    : undefined;
}
