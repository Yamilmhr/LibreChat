import type { Model } from 'mongoose';
import type { ICreditOrder } from '~/types/credit';
import { applyTenantIsolation } from '~/models/plugins/tenantIsolation';
import creditOrderSchema from '~/schema/creditOrder';

export function createCreditOrderModel(mongoose: typeof import('mongoose')): Model<ICreditOrder> {
  applyTenantIsolation(creditOrderSchema);
  return (
    (mongoose.models.CreditOrder as Model<ICreditOrder> | undefined) ||
    mongoose.model<ICreditOrder>('CreditOrder', creditOrderSchema)
  );
}
