import { createHmac } from 'crypto';
import { createStripeFromEnv, createStripeProvider, StripeError } from '../stripe';
import { toMinorUnits } from '../provider';

const secret = 'whsec_test';
const now = 1_750_000_000_000;

function signed(payload: object, { at = now / 1000, key = secret } = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  const signature = createHmac('sha256', key).update(`${at}.${body.toString()}`).digest('hex');
  return { body, headers: { 'stripe-signature': `t=${at},v1=${signature}` } };
}

const session = (overrides: object = {}) => ({
  id: 'cs_1',
  payment_status: 'paid',
  amount_total: 499,
  currency: 'EUR',
  client_reference_id: 'order-1',
  metadata: { orderId: 'order-1' },
  ...overrides,
});

const provider = (fetch?: (url: string, init: RequestInit) => Promise<Response>) =>
  createStripeProvider({ secretKey: 'sk_test', webhookSecret: secret, now: () => now, fetch });

describe('Stripe deliveries', () => {
  it('reads a paid checkout from a correctly signed delivery', () => {
    const { body, headers } = signed({
      type: 'checkout.session.completed',
      data: { object: session() },
    });
    expect(provider().readEvent(body, headers)).toEqual({
      type: 'paid',
      orderId: 'order-1',
      ref: 'cs_1',
      amount: 499,
      currency: 'eur',
    });
  });

  it('trusts nothing with a wrong key, a changed body, an old timestamp or no header', () => {
    const event = { type: 'checkout.session.completed', data: { object: session() } };
    const wrong = signed(event, { key: 'whsec_other' });
    expect(provider().readEvent(wrong.body, wrong.headers)).toBeNull();

    const changed = signed(event);
    const tampered = Buffer.from(changed.body.toString().replace('499', '1'));
    expect(provider().readEvent(tampered, changed.headers)).toBeNull();

    const old = signed(event, { at: now / 1000 - 301 });
    expect(provider().readEvent(old.body, old.headers)).toBeNull();

    expect(provider().readEvent(changed.body, {})).toBeNull();
  });

  it('waits for a bank payment, expires abandoned checkouts and ignores other events', () => {
    const read = (type: string, object = session()) => {
      const { body, headers } = signed({ type, data: { object } });
      return provider().readEvent(body, headers);
    };
    expect(read('checkout.session.completed', session({ payment_status: 'unpaid' }))).toEqual({
      type: 'ignored',
    });
    expect(read('checkout.session.async_payment_succeeded')).toMatchObject({ type: 'paid' });
    expect(read('checkout.session.expired')).toEqual({
      type: 'expired',
      orderId: 'order-1',
      ref: 'cs_1',
    });
    expect(read('invoice.paid')).toEqual({ type: 'ignored' });
    expect(
      read('checkout.session.completed', session({ metadata: null, client_reference_id: null })),
    ).toEqual({ type: 'ignored' });
  });
});

describe('Stripe checkout', () => {
  const input = {
    orderId: 'order-1',
    label: 'Semester',
    amount: 499,
    currency: 'eur',
    email: 'sara@example.com',
    successUrl: 'https://chat/ok',
    cancelUrl: 'https://chat/no',
    expiresAt: new Date(now + 3_600_000),
  };

  it('creates a session with the price, the order and an idempotency key', async () => {
    const fetch = jest.fn(
      async () =>
        new Response(JSON.stringify({ id: 'cs_1', url: 'https://checkout.stripe.com/c/1' })),
    );
    await expect(provider(fetch).createCheckout(input)).resolves.toEqual({
      ref: 'cs_1',
      url: 'https://checkout.stripe.com/c/1',
    });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer sk_test',
      'Idempotency-Key': 'checkout-order-1',
    });
    const form = new URLSearchParams(String(init.body));
    expect(form.get('line_items[0][price_data][unit_amount]')).toBe('499');
    expect(form.get('line_items[0][price_data][currency]')).toBe('eur');
    expect(form.get('metadata[orderId]')).toBe('order-1');
    expect(form.get('customer_email')).toBe('sara@example.com');
    expect(form.get('expires_at')).toBe(String((now + 3_600_000) / 1000));
  });

  it('throws only the status when Stripe refuses', async () => {
    const fetch = jest.fn(
      async () => new Response('{"error":{"message":"secret detail"}}', { status: 402 }),
    );
    const error = await provider(fetch)
      .createCheckout(input)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StripeError);
    expect((error as Error).message).toBe('Stripe answered 402');
  });
});

describe('setup', () => {
  it('needs both keys', () => {
    expect(createStripeFromEnv({ STRIPE_SECRET_KEY: 'sk' })).toBeUndefined();
    expect(createStripeFromEnv({ STRIPE_SECRET_KEY: 'sk', STRIPE_WEBHOOK_SECRET: 'wh' })?.id).toBe(
      'stripe',
    );
  });

  it('converts whole units to the smallest one', () => {
    expect(toMinorUnits(4.99, 'eur')).toBe(499);
    expect(toMinorUnits(19.999, 'usd')).toBe(2000);
    expect(toMinorUnits(500, 'JPY')).toBe(500);
  });
});
