import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { creditsConfigSchema } from 'librechat-data-provider';
import { createModels, createMethods } from '@librechat/data-schemas';
import type { AppConfig } from '@librechat/data-schemas';
import type { CreditsCaller, CreditsDeps } from '../service';
import type { PaymentProvider } from '../provider';
import { createCreditsService } from '../service';

let mongo: MongoMemoryServer;
let models: ReturnType<typeof createModels>;
let methods: ReturnType<typeof createMethods>;
let owner: string;
let admin: string;

const credits = creditsConfigSchema.parse({
  enabled: true,
  packages: [
    { id: 'starter', credits: 5_000_000, price: { amount: 4.99, currency: 'EUR' } },
    { id: 'free', credits: 1_000_000 },
  ],
  requests: { maxPending: 2 },
  stripe: { enabled: true },
});
const balance = { enabled: true } as AppConfig['balance'];

const logger = { info: jest.fn(), error: jest.fn() };

function fakeProvider(): jest.Mocked<PaymentProvider> {
  return {
    id: 'stripe',
    createCheckout: jest.fn(async ({ orderId }) => ({
      ref: `cs_${orderId}`,
      url: `https://checkout.example/${orderId}`,
    })),
    readEvent: jest.fn(),
  };
}

function setup(overrides: Partial<CreditsDeps> = {}) {
  const provider = fakeProvider();
  const service = createCreditsService({
    db: methods,
    provider,
    loadConfig: async () => ({ balance }) as AppConfig,
    logger,
    ...overrides,
  });
  return { service, provider };
}

const as = (id: string, email?: string): CreditsCaller => ({
  user: { id, ...(email && { email }) },
  credits,
  balance,
});

const tokens = async (user: string) =>
  (await models.Balance.findOne({ user }).lean())?.tokenCredits ?? 0;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create({ instance: { args: ['--nounixsocket'] } });
  await mongoose.connect(mongo.getUri());
  models = createModels(mongoose);
  await models.CreditOrder.syncIndexes();
  methods = createMethods(mongoose);
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
}, 60_000);

beforeEach(async () => {
  jest.clearAllMocks();
  await Promise.all([
    models.CreditOrder.deleteMany({}),
    models.User.deleteMany({}),
    models.Balance.deleteMany({}),
    models.Transaction.deleteMany({}),
  ]);
  const [a, b] = await models.User.create([
    { name: 'Sara', email: 'sara@example.com', provider: 'local' },
    { name: 'Admin', email: 'admin@example.com', provider: 'local', role: 'ADMIN' },
  ]);
  owner = a._id.toString();
  admin = b._id.toString();
  await models.Balance.create({ user: owner, tokenCredits: 1_000 });
});

describe('requests', () => {
  it('records a request for a package with the note, and lists it for its owner only', async () => {
    const { service } = setup();
    const result = await service.request(as(owner), {
      packageId: 'starter',
      note: '  paid\u0007 ',
    });
    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({
        kind: 'request',
        status: 'pending',
        credits: 5_000_000,
        packageId: 'starter',
        price: { amount: 4.99, currency: 'eur' },
        note: 'paid',
      }),
    });
    expect(result.ok && result.value).not.toHaveProperty('user');
    expect(await service.list(as(owner))).toHaveLength(1);
    expect(await service.list(as(admin))).toHaveLength(0);
  });

  it('refuses an unknown package, an overlong note and more waiting requests than allowed', async () => {
    const { service } = setup();
    expect(await service.request(as(owner), { packageId: 'gold' })).toEqual({
      ok: false,
      error: { code: 'unknown_package' },
    });
    expect(await service.request(as(owner), { packageId: 'free', note: 'x'.repeat(501) })).toEqual({
      ok: false,
      error: { code: 'invalid' },
    });
    await service.request(as(owner), { packageId: 'free' });
    await service.request(as(owner), { packageId: 'free' });
    expect(await service.request(as(owner), { packageId: 'free' })).toEqual({
      ok: false,
      error: { code: 'too_many_pending' },
    });
  });

  it('refuses requests when they are turned off', async () => {
    const { service } = setup();
    const caller = {
      ...as(owner),
      credits: { ...credits, requests: { enabled: false, maxPending: 3 } },
    };
    expect(await service.request(caller, { packageId: 'free' })).toEqual({
      ok: false,
      error: { code: 'disabled' },
    });
  });

  it('lets the owner cancel a waiting request, and no one else', async () => {
    const { service } = setup();
    const created = await service.request(as(owner), { packageId: 'free' });
    const id = created.ok ? created.value.id : '';
    expect(await service.cancel(as(admin), id)).toEqual({
      ok: false,
      error: { code: 'not_found' },
    });
    expect(await service.cancel(as(owner), id)).toMatchObject({
      ok: true,
      value: { status: 'cancelled' },
    });
    expect(await service.cancel(as(owner), id)).toEqual({
      ok: false,
      error: { code: 'not_pending' },
    });
  });
});

describe('admin decisions', () => {
  it('credits an approved request once, even when two admins approve at the same moment', async () => {
    const { service } = setup();
    const created = await service.request(as(owner), { packageId: 'starter' });
    const id = created.ok ? created.value.id : '';
    const results = await Promise.all([
      service.approve(as(admin), id),
      service.approve(as(admin), id),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(await tokens(owner)).toBe(5_001_000);
    expect(await models.Transaction.countDocuments({ user: owner, context: 'admin' })).toBe(1);
    const [order] = await service.list(as(owner));
    expect(order).toMatchObject({ status: 'credited' });
    expect(order.decidedAt).toBeDefined();
  });

  it('puts the order back when the balance cannot be updated, so it can be approved again', async () => {
    const failing = {
      ...methods,
      createTransaction: jest.fn().mockRejectedValueOnce(new Error('database down')),
    };
    const { service } = setup({ db: failing });
    const created = await service.request(as(owner), { packageId: 'free' });
    const id = created.ok ? created.value.id : '';
    await expect(service.approve(as(admin), id)).rejects.toThrow('database down');
    expect((await service.list(as(owner)))[0]).toMatchObject({ status: 'pending' });
  });

  it('rejects a request with a reason and never credits it', async () => {
    const { service } = setup();
    const created = await service.request(as(owner), { packageId: 'free' });
    const id = created.ok ? created.value.id : '';
    expect(await service.reject(as(admin), id, { reason: 'No payment found' })).toMatchObject({
      ok: true,
      value: { status: 'rejected', reason: 'No payment found' },
    });
    expect(await service.approve(as(admin), id)).toEqual({
      ok: false,
      error: { code: 'not_pending' },
    });
    expect(await tokens(owner)).toBe(1_000);
  });

  it('grants credits to a person found by email', async () => {
    const { service } = setup();
    const result = await service.grant(as(admin), {
      email: ' SARA@example.com ',
      credits: 2_000_000,
      reason: 'Workshop',
    });
    expect(result).toMatchObject({
      ok: true,
      value: { kind: 'grant', status: 'credited', reason: 'Workshop' },
    });
    expect(await tokens(owner)).toBe(2_001_000);
    expect(await service.grant(as(admin), { email: 'nobody@example.com', credits: 1 })).toEqual({
      ok: false,
      error: { code: 'no_user' },
    });
    expect(await service.grant(as(admin), { email: 'sara@example.com', credits: 1.5 })).toEqual({
      ok: false,
      error: { code: 'invalid' },
    });
  });

  it('lists orders for admins with who each one is for', async () => {
    const { service } = setup();
    await service.request(as(owner), { packageId: 'free' });
    const [order] = await service.adminList('pending');
    expect(order.user).toEqual({ id: owner, name: 'Sara', email: 'sara@example.com' });
  });
});

describe('checkout', () => {
  it('starts a payment in minor units and keeps the checkout on the order', async () => {
    const { service, provider } = setup();
    const result = await service.checkout(
      as(owner, 'sara@example.com'),
      { packageId: 'starter' },
      { successUrl: 'https://chat/ok', cancelUrl: 'https://chat/no' },
    );
    expect(result.ok && result.value.url).toMatch(/^https:\/\/checkout\.example\//);
    expect(provider.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 499,
        currency: 'eur',
        email: 'sara@example.com',
        successUrl: 'https://chat/ok',
        label: '5,000,000 credits',
      }),
    );
    const [stored] = await methods.listCreditOrders({ user: owner, limit: 1 });
    expect(stored).toMatchObject({ kind: 'checkout', status: 'pending', provider: 'stripe' });
    expect(stored.ref).toBe(`cs_${stored.id}`);
  });

  it('refuses a package without a price, and checkout without a provider', async () => {
    const urls = { successUrl: 'https://chat/ok', cancelUrl: 'https://chat/no' };
    expect(await setup().service.checkout(as(owner), { packageId: 'free' }, urls)).toEqual({
      ok: false,
      error: { code: 'checkout_unavailable' },
    });
    expect(
      await setup({ provider: undefined }).service.checkout(
        as(owner),
        { packageId: 'starter' },
        urls,
      ),
    ).toEqual({ ok: false, error: { code: 'checkout_unavailable' } });
  });

  it('marks the order failed when the provider refuses, without saying why to the person', async () => {
    const { service, provider } = setup();
    provider.createCheckout.mockRejectedValueOnce(new Error('sk_live_secret leaked'));
    const result = await service.checkout(
      as(owner),
      { packageId: 'starter' },
      { successUrl: 'https://chat/ok', cancelUrl: 'https://chat/no' },
    );
    expect(result).toEqual({ ok: false, error: { code: 'checkout_failed' } });
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('sk_live_secret');
    expect((await service.list(as(owner)))[0]).toMatchObject({ status: 'failed' });
  });
});

describe('payments', () => {
  async function started() {
    const ctx = setup();
    await ctx.service.checkout(
      as(owner),
      { packageId: 'starter' },
      { successUrl: 'https://chat/ok', cancelUrl: 'https://chat/no' },
    );
    const [order] = await methods.listCreditOrders({ user: owner, limit: 1 });
    return { ...ctx, order };
  }

  it('credits a paid checkout once, however often the payment is delivered', async () => {
    const { service, order } = await started();
    const paid = {
      type: 'paid' as const,
      orderId: order.id,
      ref: order.ref ?? '',
      amount: 499,
      currency: 'eur',
    };
    expect(await service.pay(paid)).toEqual({ ok: true, value: 'credited' });
    expect(await service.pay(paid)).toEqual({ ok: true, value: 'ignored' });
    expect(await tokens(owner)).toBe(5_001_000);
    expect(await models.Transaction.countDocuments({ user: owner, context: 'purchase' })).toBe(1);
  });

  it('never credits a payment whose amount or currency differs from the order', async () => {
    const { service, order } = await started();
    const ref = order.ref ?? '';
    await service.pay({ type: 'paid', orderId: order.id, ref, amount: 1, currency: 'eur' });
    expect(await tokens(owner)).toBe(1_000);
    expect((await service.list(as(owner)))[0]).toMatchObject({ status: 'failed' });
  });

  it('ignores a payment for another checkout, and expires an abandoned one', async () => {
    const { service, order } = await started();
    expect(
      await service.pay({
        type: 'paid',
        orderId: order.id,
        ref: 'cs_other',
        amount: 499,
        currency: 'eur',
      }),
    ).toEqual({ ok: true, value: 'ignored' });
    expect(await tokens(owner)).toBe(1_000);
    await service.pay({ type: 'expired', orderId: order.id, ref: order.ref ?? '' });
    expect((await service.list(as(owner)))[0]).toMatchObject({ status: 'expired' });
  });

  it('cannot be approved by hand', async () => {
    const { service, order } = await started();
    expect(await service.approve(as(admin), order.id)).toEqual({
      ok: false,
      error: { code: 'not_pending' },
    });
  });

  it('asks for the delivery again when the balance is off for the order', async () => {
    const { order } = await started();
    const { service } = setup({ loadConfig: async () => ({}) as AppConfig });
    expect(
      await service.pay({
        type: 'paid',
        orderId: order.id,
        ref: order.ref ?? '',
        amount: 499,
        currency: 'eur',
      }),
    ).toEqual({ ok: false, error: { code: 'disabled' } });
    expect((await service.list(as(owner)))[0]).toMatchObject({ status: 'pending' });
  });
});
