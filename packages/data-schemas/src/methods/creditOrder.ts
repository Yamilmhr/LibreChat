import type {
  TCreditPrice,
  TCreditOrder,
  TCreditOrderKind,
  TAdminCreditOrder,
  TCreditOrderStatus,
} from 'librechat-data-provider';
import type { ICreditOrder } from '~/types/credit';
import { runAsSystem } from '~/config/tenantContext';

export interface NewCreditOrder {
  user: string;
  kind: TCreditOrderKind;
  status: TCreditOrderStatus;
  credits: number;
  packageId?: string;
  price?: TCreditPrice;
  note?: string;
  reason?: string;
  decidedBy?: string;
  provider?: string;
}

/** An order as the server keeps it: the public view plus who owns it and how it was paid. */
export interface StoredCreditOrder extends TCreditOrder {
  user: string;
  provider?: string;
  ref?: string;
  tenantId?: string;
}

export interface CreditOrderChange {
  /** Only an order in one of these states changes; any other answers null. */
  from: TCreditOrderStatus[];
  to: TCreditOrderStatus;
  /** Limits the change to the orders of one person. */
  user?: string;
  decidedBy?: string;
  reason?: string;
  ref?: string;
}

export interface CreditOrderMethods {
  createCreditOrder: (order: NewCreditOrder) => Promise<StoredCreditOrder>;
  /** Null when there is no such order, or it belongs to someone else when `user` is given. */
  getCreditOrder: (id: string, user?: string) => Promise<StoredCreditOrder | null>;
  /**
   * The order a payment provider names, outside any tenant: a provider calls without a session.
   * The caller runs whatever it does next in the order's own tenant.
   */
  getCreditOrderForPayment: (id: string) => Promise<StoredCreditOrder | null>;
  listCreditOrders: (params: { user: string; limit: number }) => Promise<StoredCreditOrder[]>;
  /** Newest first, with who each order is for. */
  listAdminCreditOrders: (params: {
    status?: TCreditOrderStatus;
    limit: number;
  }) => Promise<TAdminCreditOrder[]>;
  countCreditOrders: (params: {
    user: string;
    kind: TCreditOrderKind;
    status: TCreditOrderStatus;
  }) => Promise<number>;
  /**
   * Moves an order from one state to the next in one atomic step, so two admins or two deliveries
   * of a payment cannot both credit it. Null when the order was not in a `from` state.
   */
  changeCreditOrder: (id: string, change: CreditOrderChange) => Promise<StoredCreditOrder | null>;
}

const FINAL = new Set<TCreditOrderStatus>(['credited', 'rejected', 'cancelled', 'expired']);

const isObjectId = (value: string): boolean => /^[a-f0-9]{24}$/i.test(value);

interface Row {
  _id: { toString(): string };
  user: { toString(): string };
  kind: ICreditOrder['kind'];
  status: ICreditOrder['status'];
  credits: number;
  packageId?: string;
  price?: TCreditPrice;
  note?: string;
  reason?: string;
  provider?: string;
  ref?: string;
  tenantId?: string;
  createdAt?: Date;
  decidedAt?: Date;
}

function toOrder(row: Row): StoredCreditOrder {
  return {
    id: row._id.toString(),
    user: row.user.toString(),
    kind: row.kind,
    status: row.status,
    credits: row.credits,
    ...(row.packageId != null && { packageId: row.packageId }),
    ...(row.price?.currency != null && {
      price: { amount: row.price.amount, currency: row.price.currency },
    }),
    ...(row.note != null && { note: row.note }),
    ...(row.reason != null && { reason: row.reason }),
    ...(row.provider != null && { provider: row.provider }),
    ...(row.ref != null && { ref: row.ref }),
    ...(row.tenantId != null && { tenantId: row.tenantId }),
    createdAt: (row.createdAt ?? new Date()).toISOString(),
    ...(row.decidedAt != null && { decidedAt: row.decidedAt.toISOString() }),
  };
}

/** What a person may see of their own order. */
export function toPublicCreditOrder({
  user: _user,
  provider: _provider,
  ref: _ref,
  tenantId: _tenantId,
  ...order
}: StoredCreditOrder): TCreditOrder {
  return order;
}

export function createCreditOrderMethods(mongoose: typeof import('mongoose')): CreditOrderMethods {
  const model = () => mongoose.models.CreditOrder as import('mongoose').Model<ICreditOrder>;

  async function createCreditOrder(order: NewCreditOrder): Promise<StoredCreditOrder> {
    const { decidedBy, ...fields } = order;
    const created = await model().create({
      ...fields,
      ...(decidedBy && { decidedBy, decidedAt: new Date() }),
    });
    return toOrder(created.toObject() as unknown as Row);
  }

  async function getCreditOrder(id: string, user?: string): Promise<StoredCreditOrder | null> {
    if (!isObjectId(id)) {
      return null;
    }
    const row = await model()
      .findOne({ _id: id, ...(user && { user }) })
      .lean<Row>();
    return row ? toOrder(row) : null;
  }

  function getCreditOrderForPayment(id: string): Promise<StoredCreditOrder | null> {
    return runAsSystem(() => getCreditOrder(id));
  }

  async function listCreditOrders({
    user,
    limit,
  }: {
    user: string;
    limit: number;
  }): Promise<StoredCreditOrder[]> {
    const rows = await model().find({ user }).sort({ createdAt: -1 }).limit(limit).lean<Row[]>();
    return rows.map(toOrder);
  }

  async function listAdminCreditOrders({
    status,
    limit,
  }: {
    status?: TCreditOrderStatus;
    limit: number;
  }): Promise<TAdminCreditOrder[]> {
    type Populated = Omit<Row, 'user'> & {
      user: { _id: { toString(): string }; name?: string; email?: string } | null;
    };
    const rows = await model()
      .find(status ? { status } : {})
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate('user', 'name email')
      .lean<Populated[]>();
    return rows.flatMap(({ user, ...row }) => {
      if (!user) {
        return [];
      }
      const order = toPublicCreditOrder(toOrder({ ...row, user: user._id } as Row));
      return [
        {
          ...order,
          user: {
            id: user._id.toString(),
            ...(user.name && { name: user.name }),
            ...(user.email && { email: user.email }),
          },
        },
      ];
    });
  }

  function countCreditOrders(params: {
    user: string;
    kind: TCreditOrderKind;
    status: TCreditOrderStatus;
  }): Promise<number> {
    return model().countDocuments(params);
  }

  async function changeCreditOrder(
    id: string,
    { from, to, user, decidedBy, reason, ref }: CreditOrderChange,
  ): Promise<StoredCreditOrder | null> {
    if (!isObjectId(id)) {
      return null;
    }
    const set: Record<string, unknown> = { status: to };
    if (to === 'crediting') {
      set.claimedAt = new Date();
    }
    if (decidedBy) {
      set.decidedBy = decidedBy;
    }
    if (decidedBy || FINAL.has(to)) {
      set.decidedAt = new Date();
    }
    if (reason != null) {
      set.reason = reason;
    }
    if (ref != null) {
      set.ref = ref;
    }
    const row = await model()
      .findOneAndUpdate(
        { _id: id, status: { $in: from }, ...(user && { user }) },
        { $set: set, ...(to !== 'crediting' && { $unset: { claimedAt: 1 } }) },
        { returnDocument: 'after' },
      )
      .lean<Row>();
    return row ? toOrder(row) : null;
  }

  return {
    createCreditOrder,
    getCreditOrder,
    getCreditOrderForPayment,
    listCreditOrders,
    listAdminCreditOrders,
    countCreditOrders,
    changeCreditOrder,
  };
}
