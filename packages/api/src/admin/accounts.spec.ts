import express from 'express';
import request from 'supertest';
import type { TAdminAccount } from 'librechat-data-provider';
import type { RequestHandler } from 'express';
import type { AdminAccountsDeps } from './accounts';
import { createAdminAccounts } from './accounts';

const ADMIN = 'a'.repeat(24);
const SARA = 'b'.repeat(24);
const OTHER_ADMIN = 'c'.repeat(24);

const account = (id: string, fields: Partial<TAdminAccount> = {}): TAdminAccount => ({
  id,
  name: 'Sara',
  email: 'sara@uni.example',
  role: 'USER',
  provider: 'local',
  status: 'active',
  sessions: 2,
  spent: 0,
  credits: 100,
  ...fields,
});

const counts = { active: 1, pending: 1, suspended: 0, rejected: 0 };
const allow: RequestHandler = (_req, _res, next) => next();
const deny: RequestHandler = (_req, res) => {
  res.status(403).json({ message: 'Forbidden' });
};

function setup({
  role = 'ADMIN',
  requireAdmin = allow,
  balance = true,
  accounts = [account(SARA, { status: 'pending' }), account(OTHER_ADMIN, { role: 'ADMIN' })],
} = {}) {
  const db = {
    listAccounts: jest.fn(async () => ({ accounts, total: accounts.length })),
    countAccounts: jest.fn(async () => counts),
    getAccount: jest.fn(async (id: string) => accounts.find((item) => item.id === id) ?? null),
    updateUser: jest.fn(async () => ({})),
    deleteAllUserSessions: jest.fn(async () => ({})),
    upsertBalanceFields: jest.fn(async () => ({})),
    recordAuditEntry: jest.fn(async () => ({})),
  };
  const generationJobs = {
    getAccountCleanupJobIdsForUser: jest.fn(async () => []),
    getCleanupJob: jest.fn(),
    abortJob: jest.fn(),
  } as unknown as AdminAccountsDeps['generationJobs'];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, {
      user: { id: ADMIN, role, name: 'Admin' },
      config: { balance: { enabled: balance } },
    });
    next();
  });
  app.use('/accounts', createAdminAccounts({ db, generationJobs, requireAdmin }));
  return { app, db, generationJobs };
}

describe('createAdminAccounts', () => {
  it('lets nobody through who may not manage users', async () => {
    const { app, db } = setup({ requireAdmin: deny });
    await request(app).get('/accounts').expect(403);
    await request(app).patch(`/accounts/${SARA}/status`).send({ status: 'active' }).expect(403);
    await request(app).put(`/accounts/${SARA}/credits`).send({ credits: 1 }).expect(403);
    expect(db.updateUser).not.toHaveBeenCalled();
    expect(db.upsertBalanceFields).not.toHaveBeenCalled();
  });

  it('lists with a filter, a search and a page, and refuses an unknown status', async () => {
    const { app, db } = setup();
    const { body } = await request(app)
      .get('/accounts?status=pending&search=%20sara%20&limit=5&offset=10')
      .expect(200);
    expect(body).toMatchObject({ total: 2, counts });
    expect(db.listAccounts).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'pending', search: 'sara', limit: 5, offset: 10 }),
    );
    await request(app).get('/accounts?status=nope').expect(400, { code: 'invalid' });
  });

  it('approves a waiting account and records who did', async () => {
    const { app, db } = setup();
    const { body } = await request(app)
      .patch(`/accounts/${SARA}/status`)
      .send({ status: 'active' })
      .expect(200);
    expect(body.account.status).toBe('active');
    expect(db.updateUser).toHaveBeenCalledWith(
      SARA,
      { status: 'active' },
      {},
      { preserveExpiresAt: true },
    );
    expect(db.deleteAllUserSessions).not.toHaveBeenCalled();
    expect(db.recordAuditEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'user.status_changed',
        metadata: { from: 'pending', to: 'active' },
      }),
    );
  });

  it('ends the sessions and runs of an account it suspends', async () => {
    const { app, db, generationJobs } = setup({ accounts: [account(SARA)] });
    const { body } = await request(app)
      .patch(`/accounts/${SARA}/status`)
      .send({ status: 'suspended' })
      .expect(200);
    expect(body.account).toMatchObject({ status: 'suspended', sessions: 0 });
    expect(db.deleteAllUserSessions).toHaveBeenCalledWith({ userId: SARA });
    expect(generationJobs.getAccountCleanupJobIdsForUser).toHaveBeenCalledWith(SARA, undefined);
  });

  it('refuses to suspend the caller, an unknown account, or a status no admin sets', async () => {
    const { app, db } = setup({ accounts: [account(ADMIN, { role: 'ADMIN' })] });
    const patch = (id: string, status: string) =>
      request(app).patch(`/accounts/${id}/status`).send({ status });
    await patch(ADMIN, 'suspended').expect(409, { code: 'self' });
    await patch(SARA, 'suspended').expect(404, { code: 'not_found' });
    await patch('not-an-id', 'suspended').expect(404, { code: 'not_found' });
    await patch(ADMIN, 'pending').expect(400, { code: 'invalid' });
    expect(db.updateUser).not.toHaveBeenCalled();
  });

  it('keeps administrators out of reach of someone who only manages users', async () => {
    const { app, db } = setup({ role: 'MANAGER' });
    await request(app)
      .patch(`/accounts/${OTHER_ADMIN}/status`)
      .send({ status: 'suspended' })
      .expect(403, { code: 'forbidden' });
    await request(app)
      .put(`/accounts/${OTHER_ADMIN}/credits`)
      .send({ credits: 0 })
      .expect(403, { code: 'forbidden' });
    expect(db.updateUser).not.toHaveBeenCalled();
    expect(db.upsertBalanceFields).not.toHaveBeenCalled();
  });

  it('sets credits to an exact amount, and refuses anything else', async () => {
    const { app, db } = setup();
    const put = (credits: unknown) =>
      request(app).put(`/accounts/${SARA}/credits`).send({ credits });
    await put(0).expect(200);
    expect(db.upsertBalanceFields).toHaveBeenCalledWith(SARA, { tokenCredits: 0 });
    expect(db.recordAuditEntry).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'user.credits_set', metadata: { from: 100, to: 0 } }),
    );
    for (const credits of [-1, 1.5, '5', null, 1e15]) {
      await put(credits).expect(400, { code: 'invalid' });
    }
    expect(db.upsertBalanceFields).toHaveBeenCalledTimes(1);
  });

  it('refuses credits while accounts have none', async () => {
    const { app } = setup({ balance: false });
    const { status, body } = await request(app)
      .put(`/accounts/${SARA}/credits`)
      .send({ credits: 5 });
    expect({ status, body }).toEqual({ status: 409, body: { code: 'balance_disabled' } });
  });

  it('answers a failure without its details', async () => {
    const { app, db } = setup();
    db.listAccounts.mockRejectedValueOnce(new Error('mongodb://user:secret@host'));
    const { status, body } = await request(app).get('/accounts');
    expect({ status, body }).toEqual({ status: 500, body: { code: 'failed' } });
  });
});
