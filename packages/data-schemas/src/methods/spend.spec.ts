import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { runAsSystem, tenantStorage } from '~/config/tenantContext';
import { createSpendMethods } from './spend';
import { createModels } from '~/models';

let server: InstanceType<typeof MongoMemoryServer>;
const { getSpend } = createSpendMethods(mongoose);
const sara = new mongoose.Types.ObjectId();
const omid = new mongoose.Types.ObjectId();
/** A Sunday. */
const now = new Date('2026-12-20T12:00:00.000Z');

const add = (entry: object) =>
  mongoose.models.Transaction.collection.insertOne({
    user: sara,
    tokenType: 'prompt',
    model: 'claude',
    rawAmount: -10,
    tokenValue: -100,
    createdAt: new Date('2026-12-20T10:30:00.000Z'),
    ...entry,
  });
const read = (input: object = {}) =>
  getSpend({ userId: sara.toString(), days: 30, timeZone: 'UTC', now, ...input });

beforeAll(async () => {
  server = await MongoMemoryServer.create();
  createModels(mongoose);
  await mongoose.connect(server.getUri());
});
afterAll(async () => {
  await mongoose.disconnect();
  await server.stop();
});
beforeEach(() => mongoose.models.Transaction.collection.deleteMany({}));

describe('getSpend', () => {
  it('adds up spend by model and by hour, largest first', async () => {
    await add({});
    await add({ tokenType: 'completion', rawAmount: -5, tokenValue: -250 });
    await add({ model: 'small', tokenValue: -20 });
    await add({ model: undefined, tokenValue: -1 });
    const { models, heatmap, total } = await read();
    expect(models).toEqual([
      { model: 'claude', credits: 350, tokens: 15 },
      { model: 'small', credits: 20, tokens: 10 },
      { model: null, credits: 1, tokens: 10 },
    ]);
    expect(total).toBe(371);
    expect(heatmap[0][10]).toBe(371);
    expect(heatmap.flat().filter(Boolean)).toHaveLength(1);
  });

  it('counts nobody else and no refill or top-up', async () => {
    await add({ user: omid });
    await add({ tokenType: 'credits', rawAmount: 5000, tokenValue: 5000 });
    expect(await read()).toMatchObject({ models: [], total: 0 });
  });

  it('keeps to the days asked for', async () => {
    await add({ createdAt: new Date('2026-12-10T10:00:00.000Z') });
    expect((await read({ days: 7 })).total).toBe(0);
    expect((await read({ days: 30 })).total).toBe(100);
  });

  it("puts spend at the reader's own hour and day", async () => {
    await add({ createdAt: new Date('2026-12-19T21:00:00.000Z') });
    const { heatmap } = await read({ timeZone: 'Asia/Tehran' });
    expect(heatmap[0][0]).toBe(100);
    expect((await read()).heatmap[6][21]).toBe(100);
  });

  it('stays within the tenant of the request', async () => {
    await add({ tenantId: 'a' });
    await add({ tenantId: 'b', tokenValue: -7 });
    const total = await tenantStorage.run({ tenantId: 'a' }, async () => (await read()).total);
    expect(total).toBe(100);
    expect((await runAsSystem(() => read())).total).toBe(107);
  });

  it('lets a failed query reach the caller', async () => {
    await expect(read({ timeZone: 'Nowhere/Here' })).rejects.toThrow();
  });
});
