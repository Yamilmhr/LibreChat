import mongoose from 'mongoose';
import { createMethods } from '.';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createCreditOrderMethods, toPublicCreditOrder } from './creditOrder';
import { createModels } from '../models';

jest.mock('~/config/winston', () => ({
  error: jest.fn(),
  warn: jest.fn(),
  info: jest.fn(),
  debug: jest.fn(),
}));

let server: InstanceType<typeof MongoMemoryServer>;
let models: ReturnType<typeof createModels>;
let orders: ReturnType<typeof createCreditOrderMethods>;
let owner: string;
let other: string;

beforeAll(async () => {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri());
  models = createModels(mongoose);
  await models.CreditOrder.syncIndexes();
  orders = createCreditOrderMethods(mongoose);
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await server?.stop();
}, 60_000);

beforeEach(async () => {
  await Promise.all([
    models.CreditOrder.deleteMany({}),
    models.User.deleteMany({}),
    models.Balance.deleteMany({}),
  ]);
  const [a, b] = await models.User.create([
    { name: 'Sara', email: 'sara@example.com', provider: 'local' },
    { name: 'Ali', email: 'ali@example.com', provider: 'local' },
  ]);
  owner = a._id.toString();
  other = b._id.toString();
});

const request = (user = owner) =>
  orders.createCreditOrder({
    user,
    kind: 'request',
    status: 'pending',
    credits: 5_000_000,
    packageId: 'starter',
    price: { amount: 5, currency: 'eur' },
    note: 'paid by transfer',
  });

describe('credit orders', () => {
  it('stores an order and reads it back as plain data', async () => {
    const created = await request();
    expect(created).toMatchObject({
      user: owner,
      kind: 'request',
      status: 'pending',
      credits: 5_000_000,
      price: { amount: 5, currency: 'eur' },
      note: 'paid by transfer',
    });
    expect(typeof created.id).toBe('string');
    expect(await orders.getCreditOrder(created.id, owner)).toEqual(created);
    expect(toPublicCreditOrder(created)).not.toHaveProperty('user');
  });

  it('hides an order from anyone but its owner, and answers null for a malformed id', async () => {
    const created = await request();
    expect(await orders.getCreditOrder(created.id, other)).toBeNull();
    expect(await orders.getCreditOrder('not-an-id')).toBeNull();
    expect(
      await orders.changeCreditOrder('not-an-id', { from: ['pending'], to: 'cancelled' }),
    ).toBeNull();
  });

  it('lets only one of two concurrent claims through', async () => {
    const created = await request();
    const claims = await Promise.all([
      orders.changeCreditOrder(created.id, { from: ['pending'], to: 'crediting' }),
      orders.changeCreditOrder(created.id, { from: ['pending'], to: 'crediting' }),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    const done = await orders.changeCreditOrder(created.id, {
      from: ['crediting'],
      to: 'credited',
      decidedBy: other,
    });
    expect(done).toMatchObject({ status: 'credited' });
    expect(done?.decidedAt).toBeDefined();
    expect(
      await orders.changeCreditOrder(created.id, { from: ['pending'], to: 'rejected' }),
    ).toBeNull();
  });

  it("changes only the given person's order when a user is named", async () => {
    const created = await request();
    expect(
      await orders.changeCreditOrder(created.id, {
        from: ['pending'],
        to: 'cancelled',
        user: other,
      }),
    ).toBeNull();
    expect(
      await orders.changeCreditOrder(created.id, {
        from: ['pending'],
        to: 'cancelled',
        user: owner,
      }),
    ).toMatchObject({ status: 'cancelled' });
  });

  it('lists and counts per person, and lists for admins with who each order is for', async () => {
    await request();
    await request();
    await request(other);
    expect(await orders.listCreditOrders({ user: owner, limit: 10 })).toHaveLength(2);
    expect(await orders.listCreditOrders({ user: owner, limit: 1 })).toHaveLength(1);
    expect(
      await orders.countCreditOrders({ user: owner, kind: 'request', status: 'pending' }),
    ).toBe(2);
    const admin = await orders.listAdminCreditOrders({ status: 'pending', limit: 10 });
    expect(admin).toHaveLength(3);
    expect(admin.find((order) => order.user.id === other)?.user).toEqual({
      id: other,
      name: 'Ali',
      email: 'ali@example.com',
    });
    expect(await orders.listAdminCreditOrders({ status: 'credited', limit: 10 })).toHaveLength(0);
  });

  it('refuses a second order for the same checkout of a provider', async () => {
    const first = await orders.createCreditOrder({
      user: owner,
      kind: 'checkout',
      status: 'pending',
      credits: 1,
      provider: 'stripe',
    });
    const second = await orders.createCreditOrder({
      user: owner,
      kind: 'checkout',
      status: 'pending',
      credits: 1,
      provider: 'stripe',
    });
    await orders.changeCreditOrder(first.id, { from: ['pending'], to: 'pending', ref: 'cs_1' });
    await expect(
      orders.changeCreditOrder(second.id, { from: ['pending'], to: 'pending', ref: 'cs_1' }),
    ).rejects.toThrow(/duplicate key/);
  });

  it('finds the order a payment names outside a tenant', async () => {
    const created = await request();
    expect(await orders.getCreditOrderForPayment(created.id)).toMatchObject({ id: created.id });
  });

  it('adds the credits of an order to the balance through a credits transaction', async () => {
    const { createTransaction } = createMethods(mongoose);
    await models.Balance.create({ user: owner, tokenCredits: 1_000 });
    const result = await createTransaction({
      user: owner,
      tokenType: 'credits',
      context: 'purchase',
      rawAmount: 5_000_000,
      balance: { enabled: true },
    });
    expect(result?.balance).toBe(5_001_000);
  });
});
