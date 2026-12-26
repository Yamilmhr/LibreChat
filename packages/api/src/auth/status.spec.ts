import { ErrorTypes, SystemRoles } from 'librechat-data-provider';
import type { AppConfig, IUser, NewUserData } from '@librechat/data-schemas';
import type { Response } from 'express';
import { accountRefusal, initialStatus } from './status';
import { createLocalRegistration } from './registration';
import { createRefreshUserLookup } from './ban';
import { createLoginController } from './login';
import { createUserOnce } from './provision';
import { loadJwtUser } from './jwt';

const holding = { registration: { approval: true } } as AppConfig;
const open = { registration: {} } as AppConfig;

describe('accountRefusal', () => {
  it('lets an account without a status through, and names why others are refused', () => {
    expect(accountRefusal({})).toBeUndefined();
    expect(accountRefusal({ status: 'active' })).toBeUndefined();
    expect(accountRefusal({ status: 'pending' })).toBe(ErrorTypes.ACCOUNT_PENDING);
    expect(accountRefusal({ status: 'suspended' })).toBe(ErrorTypes.ACCOUNT_BLOCKED);
    expect(accountRefusal({ status: 'rejected' })).toBe(ErrorTypes.ACCOUNT_BLOCKED);
  });
});

describe('initialStatus', () => {
  it('holds new accounts only when asked to, and never an administrator', () => {
    expect(initialStatus(open, SystemRoles.USER)).toEqual({});
    expect(initialStatus(undefined, SystemRoles.USER)).toEqual({});
    expect(initialStatus(holding, SystemRoles.USER)).toEqual({ status: 'pending' });
    expect(initialStatus(holding, SystemRoles.ADMIN)).toEqual({});
  });
});

describe('sign-up', () => {
  function registration(config: AppConfig, count = 5) {
    const create = jest.fn(async (_user: Omit<NewUserData, 'avatar'>) => ({
      _id: 'id',
      emailVerified: true,
    }));
    const register = createLocalRegistration({
      validate: () => ({
        success: true,
        data: { email: 'sara@uni.example', password: 'secret', name: 'Sara' },
      }),
      formatIssues: () => '',
      tenant: () => null,
      getPreAuthConfig: async () => config,
      getRoleConfig: async () => config,
      isAllowedDomain: () => true,
      find: async () => null,
      count: async () => count,
      lock: async (run) => run({ assertHeld: async () => undefined } as never),
      hash: async () => 'hash',
      disableTTL: () => true,
      create,
      emailEnabled: () => false,
      verifyEmail: async () => undefined,
      markVerified: async () => undefined,
      remove: async () => undefined,
      logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
      domainMessage: '',
      verificationMessage: 'ok',
    });
    return { register, create };
  }

  it('waits for approval when the deployment asks for it', async () => {
    const { register, create } = registration(holding);
    expect(await register({})).toMatchObject({ status: 200, message: 'ok' });
    expect(create.mock.calls[0][0]).toMatchObject({ status: 'pending' });
  });

  it('does not wait by default', async () => {
    const { register, create } = registration(open);
    await register({});
    expect(create.mock.calls[0][0]).not.toHaveProperty('status');
  });

  it('does not hold an account an admin created or invited', async () => {
    const { register, create } = registration(holding);
    await register({}, { status: 'active' });
    expect(create.mock.calls[0][0]).toMatchObject({ status: 'active' });
  });

  it('holds a first social sign-in too', async () => {
    const createUserIfAbsent = jest.fn(async (user: NewUserData) => ({
      ok: true as const,
      value: { ...user, _id: 'id' } as never,
    }));
    await createUserOnce({
      newUser: { email: 'sara@uni.example', provider: 'google' },
      email: 'sara@uni.example',
      getAppConfig: async () => holding,
      getBalanceConfig: () => undefined,
      lookup: async () => ({ user: null, error: null }),
      strategyName: 'test',
      createUserIfAbsent,
      findBalanceByUser: async () => null,
    });
    expect(createUserIfAbsent.mock.calls[0][0]).toMatchObject({ status: 'pending' });
  });
});

describe('an account that is not active', () => {
  it('cannot refresh its session', async () => {
    const lookup = (status?: IUser['status']) =>
      createRefreshUserLookup({
        getUserById: async () => ({ _id: 'id', status }),
        isBanned: async () => false,
      })('id', '');
    expect(await lookup('suspended')).toBeNull();
    expect(await lookup('pending')).toBeNull();
    expect(await lookup()).toMatchObject({ _id: 'id' });
  });

  it('is refused at sign-in with a code and no token', async () => {
    const setAuthTokens = jest.fn();
    const login = createLoginController({ setAuthTokens } as never);
    const json = jest.fn();
    const status = jest.fn(() => ({ json }));
    await login(
      { user: { _id: 'id', status: 'pending' } } as unknown as Parameters<typeof login>[0],
      { status } as unknown as Response,
    );
    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith({
      code: ErrorTypes.ACCOUNT_PENDING,
      message: ErrorTypes.ACCOUNT_PENDING,
    });
    expect(setAuthTokens).not.toHaveBeenCalled();
  });

  it('is refused with an access token it already holds', async () => {
    const result = await loadJwtUser('id', {
      cacheMode: 'off',
      getUserById: async () => ({ _id: 'id', status: 'suspended' }) as unknown as IUser,
      getCacheStore: () => {
        throw new Error('unused');
      },
    });
    expect(result.refusal).toBe(ErrorTypes.ACCOUNT_BLOCKED);
  });
});
