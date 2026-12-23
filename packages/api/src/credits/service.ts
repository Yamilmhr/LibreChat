import { tenantStorage, toPublicCreditOrder } from '@librechat/data-schemas';
import type {
  TCreditOrder,
  TCreditsConfig,
  TCreditPackage,
  TCreditGrantBody,
  TAdminCreditOrder,
  TCreditErrorCode,
  TCreditRequestBody,
} from 'librechat-data-provider';
import type {
  AppConfig,
  CreditOrderMethods,
  StoredCreditOrder,
  TransactionMethods,
} from '@librechat/data-schemas';
import type { PaymentEvent, PaymentProvider } from './provider';
import { toMinorUnits } from './provider';

export type CreditsResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: TCreditErrorCode } };

type BalanceConfig = AppConfig['balance'];

export interface CreditsDeps {
  db: CreditOrderMethods & {
    createTransaction: TransactionMethods['createTransaction'];
    findUser: (
      filter: { email: string },
      fields: string,
    ) => Promise<{ _id: { toString(): string } } | null>;
  };
  /** Card payments; without one, checkout answers `checkout_unavailable`. */
  provider?: PaymentProvider;
  /** The app config of the tenant an order belongs to, for deliveries that come without a session. */
  loadConfig?: (tenantId?: string) => Promise<AppConfig | undefined>;
  logger: {
    info: (message: string, meta?: object) => void;
    error: (message: string, meta?: object) => void;
  };
}

/** What every call is about: who asks, and the settings of their tenant. */
export interface CreditsCaller {
  user: { id: string; email?: string };
  credits: TCreditsConfig;
  balance: BalanceConfig;
}

export interface CheckoutUrls {
  successUrl: string;
  cancelUrl: string;
}

const LIST_LIMIT = 20;
const ADMIN_LIMIT = 100;
const MAX_NOTE = 500;
const MAX_EMAIL = 320;

const fail = <T>(code: TCreditErrorCode): CreditsResult<T> => ({ ok: false, error: { code } });
const done = <T>(value: T): CreditsResult<T> => ({ ok: true, value });

/** Strips control characters and trims; empty text is no text. */
function readText(value: unknown, max: number): string | undefined | null {
  if (value == null || value === '') {
    return undefined;
  }
  if (typeof value !== 'string') {
    return null;
  }
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
  if (text.length > max) {
    return null;
  }
  return text || undefined;
}

const within = <T>(tenantId: string | undefined, run: () => Promise<T>): Promise<T> =>
  tenantId === undefined ? run() : tenantStorage.run({ tenantId }, run);

export interface CreditsService {
  list: (caller: CreditsCaller) => Promise<TCreditOrder[]>;
  request: (caller: CreditsCaller, body: unknown) => Promise<CreditsResult<TCreditOrder>>;
  cancel: (caller: CreditsCaller, id: string) => Promise<CreditsResult<TCreditOrder>>;
  checkout: (
    caller: CreditsCaller,
    body: unknown,
    urls: CheckoutUrls,
  ) => Promise<CreditsResult<{ url: string }>>;
  adminList: (status?: 'pending') => Promise<TAdminCreditOrder[]>;
  approve: (caller: CreditsCaller, id: string) => Promise<CreditsResult<TCreditOrder>>;
  reject: (
    caller: CreditsCaller,
    id: string,
    body: unknown,
  ) => Promise<CreditsResult<TCreditOrder>>;
  grant: (caller: CreditsCaller, body: unknown) => Promise<CreditsResult<TCreditOrder>>;
  /** Acts on a verified delivery. `busy` asks the provider to deliver it again later. */
  pay: (event: PaymentEvent) => Promise<CreditsResult<'credited' | 'ignored'>>;
}

export function createCreditsService({
  db,
  provider,
  loadConfig,
  logger,
}: CreditsDeps): CreditsService {
  function findPackage(config: TCreditsConfig, body: unknown): TCreditPackage | null {
    const id = (body as Partial<TCreditRequestBody> | null)?.packageId;
    return typeof id === 'string' ? (config.packages.find((item) => item.id === id) ?? null) : null;
  }

  /**
   * Credits a pending order exactly once: the claim lets one caller through, and a failed credit
   * puts the order back so it can be tried again. An order left in `crediting` stopped between
   * the balance update and the last step; it was credited, and is not credited a second time.
   */
  async function settle(
    id: string,
    { by, context, balance }: { by?: string; context: string; balance: BalanceConfig },
  ): Promise<CreditsResult<TCreditOrder>> {
    if (!balance?.enabled) {
      return fail('disabled');
    }
    const claimed = await db.changeCreditOrder(id, { from: ['pending'], to: 'crediting' });
    if (!claimed) {
      const current = await db.getCreditOrder(id);
      if (!current) {
        return fail('not_found');
      }
      return fail(current.status === 'crediting' ? 'busy' : 'not_pending');
    }
    try {
      const result = await db.createTransaction({
        user: claimed.user,
        tokenType: 'credits',
        context,
        rawAmount: claimed.credits,
        balance,
      });
      if (result?.balance == null) {
        throw new Error('The balance was not updated');
      }
    } catch (error) {
      await db.changeCreditOrder(id, { from: ['crediting'], to: 'pending' });
      throw error;
    }
    const credited = await db.changeCreditOrder(id, {
      from: ['crediting'],
      to: 'credited',
      decidedBy: by,
    });
    if (!credited) {
      throw new Error('A credited order could not be closed');
    }
    logger.info('[credits] Credited an order', {
      orderId: id,
      kind: claimed.kind,
      credits: claimed.credits,
    });
    return done(toPublicCreditOrder(credited));
  }

  const view = (order: StoredCreditOrder | null): CreditsResult<TCreditOrder> =>
    order ? done(toPublicCreditOrder(order)) : fail('not_pending');

  return {
    async list({ user }) {
      const orders = await db.listCreditOrders({ user: user.id, limit: LIST_LIMIT });
      return orders.map(toPublicCreditOrder);
    },

    async request({ user, credits }, body) {
      if (!credits.requests.enabled) {
        return fail('disabled');
      }
      const item = findPackage(credits, body);
      if (!item) {
        return fail('unknown_package');
      }
      const note = readText((body as Partial<TCreditRequestBody>).note, MAX_NOTE);
      if (note === null) {
        return fail('invalid');
      }
      const pending = await db.countCreditOrders({
        user: user.id,
        kind: 'request',
        status: 'pending',
      });
      if (pending >= credits.requests.maxPending) {
        return fail('too_many_pending');
      }
      const order = await db.createCreditOrder({
        user: user.id,
        kind: 'request',
        status: 'pending',
        credits: item.credits,
        packageId: item.id,
        ...(item.price && { price: item.price }),
        ...(note && { note }),
      });
      return done(toPublicCreditOrder(order));
    },

    async cancel({ user }, id) {
      const order = await db.getCreditOrder(id, user.id);
      if (!order || order.kind !== 'request') {
        return fail('not_found');
      }
      return view(
        await db.changeCreditOrder(id, { from: ['pending'], to: 'cancelled', user: user.id }),
      );
    },

    async checkout({ user, credits, balance }, body, urls) {
      if (!provider || !credits.stripe.enabled || !balance?.enabled) {
        return fail('checkout_unavailable');
      }
      const item = findPackage(credits, body);
      if (!item) {
        return fail('unknown_package');
      }
      if (!item.price) {
        return fail('checkout_unavailable');
      }
      const order = await db.createCreditOrder({
        user: user.id,
        kind: 'checkout',
        status: 'pending',
        credits: item.credits,
        packageId: item.id,
        price: item.price,
        provider: provider.id,
      });
      try {
        const checkout = await provider.createCheckout({
          orderId: order.id,
          label: item.label ?? `${item.credits.toLocaleString('en-US')} credits`,
          amount: toMinorUnits(item.price.amount, item.price.currency),
          currency: item.price.currency,
          email: user.email,
          ...urls,
          expiresAt: new Date(Date.now() + credits.stripe.expiresMinutes * 60_000),
        });
        await db.changeCreditOrder(order.id, {
          from: ['pending'],
          to: 'pending',
          ref: checkout.ref,
        });
        return done({ url: checkout.url });
      } catch (error) {
        logger.error('[credits] Checkout could not be started', {
          orderId: order.id,
          provider: provider.id,
          name: error instanceof Error ? error.name : typeof error,
        });
        await db.changeCreditOrder(order.id, { from: ['pending'], to: 'failed' });
        return fail('checkout_failed');
      }
    },

    adminList(status) {
      return db.listAdminCreditOrders({ status, limit: ADMIN_LIMIT });
    },

    async approve({ user, balance }, id) {
      const order = await db.getCreditOrder(id);
      if (!order) {
        return fail('not_found');
      }
      /** A checkout is credited by its payment, never by hand. */
      if (order.kind !== 'request') {
        return fail('not_pending');
      }
      return settle(id, { by: user.id, context: 'admin', balance });
    },

    async reject({ user }, id, body) {
      const reason = readText((body as { reason?: unknown } | null)?.reason, MAX_NOTE);
      if (reason === null) {
        return fail('invalid');
      }
      const order = await db.getCreditOrder(id);
      if (!order || order.kind !== 'request') {
        return fail('not_found');
      }
      return view(
        await db.changeCreditOrder(id, {
          from: ['pending'],
          to: 'rejected',
          decidedBy: user.id,
          ...(reason && { reason }),
        }),
      );
    },

    async grant({ user, balance }, body) {
      const input = (body ?? {}) as Partial<TCreditGrantBody>;
      const email = readText(input.email, MAX_EMAIL)?.toLowerCase();
      const reason = readText(input.reason, MAX_NOTE);
      const amount = input.credits;
      if (
        !email ||
        reason === null ||
        typeof amount !== 'number' ||
        !Number.isSafeInteger(amount) ||
        amount <= 0
      ) {
        return fail('invalid');
      }
      if (!balance?.enabled) {
        return fail('disabled');
      }
      const target = await db.findUser({ email }, '_id');
      if (!target) {
        return fail('no_user');
      }
      const order = await db.createCreditOrder({
        user: target._id.toString(),
        kind: 'grant',
        status: 'pending',
        credits: amount,
        decidedBy: user.id,
        ...(reason && { reason }),
      });
      return settle(order.id, { by: user.id, context: 'admin', balance });
    },

    async pay(event) {
      if (event.type === 'ignored' || !provider) {
        return done('ignored');
      }
      const order = await db.getCreditOrderForPayment(event.orderId);
      if (
        !order ||
        order.kind !== 'checkout' ||
        order.provider !== provider.id ||
        (order.ref != null && order.ref !== event.ref)
      ) {
        logger.error('[credits] A payment names no checkout of ours', { orderId: event.orderId });
        return done('ignored');
      }
      return within(order.tenantId, async () => {
        if (event.type === 'expired') {
          await db.changeCreditOrder(order.id, { from: ['pending'], to: 'expired' });
          return done('ignored');
        }
        const expected = order.price
          ? toMinorUnits(order.price.amount, order.price.currency)
          : undefined;
        if (event.amount !== expected || event.currency !== order.price?.currency) {
          /** Not credited: someone has to look at a payment that does not match its order. */
          logger.error('[credits] A payment does not match its order', { orderId: order.id });
          await db.changeCreditOrder(order.id, { from: ['pending'], to: 'failed' });
          return done('ignored');
        }
        const config = await loadConfig?.(order.tenantId);
        const result = await settle(order.id, {
          context: 'purchase',
          balance: config?.balance,
        });
        if (result.ok) {
          return done('credited');
        }
        /** Delivered twice, or already credited: nothing more to do. */
        if (result.error.code === 'not_pending') {
          return done('ignored');
        }
        return fail(result.error.code);
      });
    },
  };
}
