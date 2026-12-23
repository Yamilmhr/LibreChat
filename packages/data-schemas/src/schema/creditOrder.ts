import { Schema } from 'mongoose';
import { CREDIT_ORDER_STATUSES } from 'librechat-data-provider';
import type { ICreditOrder } from '~/types/credit';

const creditOrderSchema: Schema<ICreditOrder> = new Schema<ICreditOrder>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: ['request', 'grant', 'checkout'], required: true },
    status: { type: String, enum: CREDIT_ORDER_STATUSES, required: true },
    credits: { type: Number, required: true, min: 1 },
    packageId: String,
    price: {
      type: new Schema({ amount: Number, currency: String }, { _id: false }),
      default: undefined,
    },
    note: String,
    reason: String,
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    decidedAt: Date,
    provider: String,
    ref: String,
    claimedAt: Date,
    tenantId: { type: String, index: true },
  },
  { timestamps: true, versionKey: false },
);

/** A person's own orders, newest first, and the ones waiting. */
creditOrderSchema.index({ user: 1, createdAt: -1 });
creditOrderSchema.index({ status: 1, tenantId: 1, createdAt: -1 });
/** One order per checkout of a provider, so a payment cannot be counted twice. */
creditOrderSchema.index(
  { provider: 1, ref: 1, tenantId: 1 },
  { unique: true, partialFilterExpression: { ref: { $type: 'string' } } },
);

export default creditOrderSchema;
