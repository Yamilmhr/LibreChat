import type { TCreditOrderKind, TCreditOrderStatus, TCreditPrice } from 'librechat-data-provider';
import type { Document, Types } from 'mongoose';

export interface ICreditOrder extends Document {
  user: Types.ObjectId;
  kind: TCreditOrderKind;
  status: TCreditOrderStatus;
  credits: number;
  packageId?: string;
  price?: TCreditPrice;
  note?: string;
  reason?: string;
  /** Who approved, rejected or granted it. */
  decidedBy?: Types.ObjectId;
  decidedAt?: Date;
  /** The payment provider and its id of the checkout, such as a Stripe session. */
  provider?: string;
  ref?: string;
  /** When crediting began; an order left in `crediting` stopped part-way. */
  claimedAt?: Date;
  tenantId?: string;
  createdAt?: Date;
  updatedAt?: Date;
}
