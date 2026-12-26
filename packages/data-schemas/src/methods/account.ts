import { ACCOUNT_STATUSES } from 'librechat-data-provider';
import type { TAccountStatus, TAdminAccount } from 'librechat-data-provider';
import type { QueryFilter, Model, Types } from 'mongoose';
import type { IBalance, IConversation, ISession, IUser } from '~/types';
import type { ITransaction } from '~/schema/transaction';
import { buildUserSearchFilter } from '~/utils/search';

const FIELDS = '_id name email avatar role provider status createdAt';

export interface AccountListParams {
  status?: TAccountStatus;
  search?: string;
  limit: number;
  offset: number;
  /** Spending is summed from here on. */
  since: Date;
}

export interface AccountMethods {
  /** Newest first, each with when it was last used, its sessions, credits and spending. */
  listAccounts: (
    params: AccountListParams,
  ) => Promise<{ accounts: TAdminAccount[]; total: number }>;
  countAccounts: () => Promise<Record<TAccountStatus, number>>;
  /** Null when there is no such account. */
  getAccount: (id: string, since: Date) => Promise<TAdminAccount | null>;
}

type AccountUser = Pick<
  IUser,
  'name' | 'email' | 'avatar' | 'role' | 'provider' | 'status' | 'createdAt'
> & { _id: Types.ObjectId };

type SessionUse = Pick<ISession, 'user' | 'previousRefreshTokens'> & { _id: Types.ObjectId };

/** An account without a status predates it, and is active. */
const statusFilter = (status?: TAccountStatus): QueryFilter<IUser> => {
  if (!status) {
    return {};
  }
  return status === 'active' ? { status: { $in: ['active', null] } } : { status };
};

export function createAccountMethods(mongoose: typeof import('mongoose')): AccountMethods {
  async function describe(users: AccountUser[], since: Date): Promise<TAdminAccount[]> {
    if (users.length === 0) {
      return [];
    }
    const ids = users.map((user) => user._id);
    const keys = ids.map(String);
    const Balance = mongoose.models.Balance as Model<IBalance>;
    const Session = mongoose.models.Session as Model<ISession>;
    const Transaction = mongoose.models.Transaction as Model<ITransaction>;
    const Conversation = mongoose.models.Conversation as Model<IConversation>;
    const [balances, sessions, chats, spending] = await Promise.all([
      Balance.find({ user: { $in: ids } }, 'user tokenCredits')
        .sort({ _id: 1 })
        .lean<Array<Pick<IBalance, 'user' | 'tokenCredits'>>>(),
      Session.find(
        { user: { $in: ids }, expiration: { $gt: new Date() } },
        'user previousRefreshTokens.rotatedAt',
      ).lean<SessionUse[]>(),
      Conversation.aggregate<{ _id: string; at: Date }>([
        { $match: { user: { $in: keys } } },
        { $group: { _id: '$user', at: { $max: '$updatedAt' } } },
      ]),
      Transaction.aggregate<{ _id: Types.ObjectId; value: number }>([
        {
          $match: {
            user: { $in: ids },
            createdAt: { $gte: since },
            tokenType: { $in: ['prompt', 'completion'] },
          },
        },
        { $group: { _id: '$user', value: { $sum: '$tokenValue' } } },
      ]),
    ]);

    /** The oldest record is the one that is charged, should an account have several. */
    const credits = new Map<string, number>();
    for (const balance of balances) {
      const key = String(balance.user);
      if (!credits.has(key)) {
        credits.set(key, balance.tokenCredits);
      }
    }
    const spent = new Map(spending.map((row) => [String(row._id), -row.value]));
    const seen = new Map(chats.map((row) => [row._id, row.at?.getTime() ?? 0]));
    const signedIn = new Map<string, number>();
    for (const session of sessions) {
      const key = String(session.user);
      const at =
        session.previousRefreshTokens?.slice(-1)[0]?.rotatedAt ?? session._id.getTimestamp();
      signedIn.set(key, (signedIn.get(key) ?? 0) + 1);
      seen.set(key, Math.max(seen.get(key) ?? 0, new Date(at).getTime()));
    }

    return users.map((user) => {
      const id = String(user._id);
      const lastSeen = seen.get(id);
      return {
        id,
        ...(user.name && { name: user.name }),
        email: user.email,
        ...(user.avatar && { avatar: user.avatar }),
        role: user.role ?? 'USER',
        provider: user.provider ?? 'local',
        status: user.status ?? 'active',
        ...(user.createdAt && { createdAt: new Date(user.createdAt).toISOString() }),
        ...(lastSeen && { lastSeenAt: new Date(lastSeen).toISOString() }),
        sessions: signedIn.get(id) ?? 0,
        ...(credits.has(id) && { credits: credits.get(id) }),
        spent: Math.max(0, spent.get(id) ?? 0),
      };
    });
  }

  async function listAccounts({ status, search, limit, offset, since }: AccountListParams) {
    const User = mongoose.models.User as Model<IUser>;
    const match = search ? buildUserSearchFilter(search, { legacyPrefix: true }) : {};
    if (!match) {
      return { accounts: [], total: 0 };
    }
    const filter: QueryFilter<IUser> = { $and: [match, statusFilter(status)] };
    const [users, total] = await Promise.all([
      User.find(filter, FIELDS)
        .sort({ createdAt: -1, _id: -1 })
        .skip(offset)
        .limit(limit)
        .lean<AccountUser[]>(),
      User.countDocuments(filter),
    ]);
    return { accounts: await describe(users, since), total };
  }

  async function countAccounts() {
    const User = mongoose.models.User as Model<IUser>;
    const counts = await Promise.all(
      ACCOUNT_STATUSES.map((status) => User.countDocuments(statusFilter(status))),
    );
    return Object.fromEntries(
      ACCOUNT_STATUSES.map((status, index) => [status, counts[index]]),
    ) as Record<TAccountStatus, number>;
  }

  async function getAccount(id: string, since: Date) {
    const User = mongoose.models.User as Model<IUser>;
    const user = await User.findById(id, FIELDS).lean<AccountUser>();
    return user ? (await describe([user], since))[0] : null;
  }

  return { listAccounts, countAccounts, getAccount };
}
