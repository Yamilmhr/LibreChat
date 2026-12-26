import mongoose from 'mongoose';
import { createMethods } from '.';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { TAccountStatus } from 'librechat-data-provider';
import { createModels } from '../models';

jest.mock('~/config/winston', () => ({
  error: jest.fn(),
  warn: jest.fn(),
  info: jest.fn(),
  debug: jest.fn(),
}));

const DAY = 86_400_000;
const since = new Date(Date.now() - 30 * DAY);
const page = { limit: 10, offset: 0, since };

let server: InstanceType<typeof MongoMemoryServer>;
let models: ReturnType<typeof createModels>;
let methods: ReturnType<typeof createMethods>;
let ids: Record<'old' | 'waiting' | 'closed', string>;

beforeAll(async () => {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri());
  models = createModels(mongoose);
  methods = createMethods(mongoose);
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await server?.stop();
}, 60_000);

beforeEach(async () => {
  await Promise.all(
    [models.User, models.Balance, models.Session, models.Transaction, models.Conversation].map(
      (model) => (model as typeof models.User).deleteMany({}),
    ),
  );
  const make = (name: string, status?: TAccountStatus) =>
    models.User.create({ name, email: `${name}@uni.example`, provider: 'local', status });
  const old = await make('sara');
  const waiting = await make('reza', 'pending');
  const closed = await make('omid', 'suspended');
  ids = { old: String(old._id), waiting: String(waiting._id), closed: String(closed._id) };
});

describe('account methods', () => {
  it('counts an account without a status as active', async () => {
    expect(await methods.countAccounts()).toEqual({
      active: 1,
      pending: 1,
      suspended: 1,
      rejected: 0,
    });
    const active = await methods.listAccounts({ ...page, status: 'active' });
    expect(active.accounts.map(({ id }) => id)).toEqual([ids.old]);
    expect(active.accounts[0].status).toBe('active');
  });

  it('lists newest first, filters by status and search, and pages', async () => {
    const all = await methods.listAccounts(page);
    expect(all.total).toBe(3);
    expect(all.accounts.map(({ name }) => name)).toEqual(['omid', 'reza', 'sara']);
    const second = await methods.listAccounts({ ...page, limit: 1, offset: 1 });
    expect(second).toMatchObject({ total: 3, accounts: [{ name: 'reza' }] });
    const found = await methods.listAccounts({ ...page, search: 'reza' });
    expect(found.accounts.map(({ id }) => id)).toEqual([ids.waiting]);
    const none = await methods.listAccounts({ ...page, search: 'reza', status: 'active' });
    expect(none).toEqual({ accounts: [], total: 0 });
  });

  it('adds credits, recent spending, sessions and the latest use', async () => {
    const user = new mongoose.Types.ObjectId(ids.old);
    const rotatedAt = new Date(Date.now() - 1000);
    await Promise.all([
      models.Balance.create({ user, tokenCredits: 500 }),
      models.Session.create([
        {
          user,
          refreshTokenHash: 'a',
          expiration: new Date(Date.now() + DAY),
          previousRefreshTokens: [{ hash: 'z', rotatedAt }],
        },
        { user, refreshTokenHash: 'b', expiration: new Date(Date.now() - DAY) },
      ]),
      models.Transaction.collection.insertMany([
        { user, tokenType: 'prompt', tokenValue: -30, createdAt: new Date() },
        { user, tokenType: 'completion', tokenValue: -12, createdAt: new Date() },
        { user, tokenType: 'credits', tokenValue: 900, createdAt: new Date() },
        { user, tokenType: 'prompt', tokenValue: -70, createdAt: new Date(Date.now() - 40 * DAY) },
      ]),
    ]);
    expect(await methods.getAccount(ids.old, since)).toMatchObject({
      credits: 500,
      spent: 42,
      sessions: 1,
      lastSeenAt: rotatedAt.toISOString(),
    });
    const idle = await methods.getAccount(ids.waiting, since);
    expect(idle).toMatchObject({ spent: 0, sessions: 0, status: 'pending' });
    expect(idle).not.toHaveProperty('credits');
    expect(idle).not.toHaveProperty('lastSeenAt');
  });

  it('answers null for an account that does not exist', async () => {
    expect(await methods.getAccount(new mongoose.Types.ObjectId().toString(), since)).toBeNull();
  });

  it('runs nothing on behalf of an account that is not active', async () => {
    expect(await methods.isAgentTriggerPrincipalActive(ids.old)).toBe(true);
    expect(await methods.isSubagentOwnerAdmissible(ids.old)).toBe(true);
    for (const id of [ids.waiting, ids.closed]) {
      expect(await methods.isAgentTriggerPrincipalActive(id)).toBe(false);
      expect(await methods.isSubagentOwnerAdmissible(id)).toBe(false);
    }
  });
});
