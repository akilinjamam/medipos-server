import { Schema, model, Document, Types } from 'mongoose';
import { tenantScopePlugin } from '../../db/tenantScope.plugin';

/**
 * One supplier payment installment against a received PO. The purchase's
 * `amountPaid`/`paymentStatus` hold the running totals; these documents are the
 * audit trail behind them (the dashboard's Purchase History timeline).
 */
export interface PurchasePaymentDoc extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  purchaseId: Types.ObjectId;
  supplierId: Types.ObjectId;
  branchId: Types.ObjectId;
  amount: number;
  note?: string;
  createdAt: Date;
  updatedAt: Date;
}

const purchasePaymentSchema = new Schema<PurchasePaymentDoc>(
  {
    purchaseId: { type: Schema.Types.ObjectId, ref: 'Purchase', required: true },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    amount: { type: Number, required: true, min: 0.01 },
    note: { type: String, trim: true },
  },
  { timestamps: true },
);

purchasePaymentSchema.plugin(tenantScopePlugin);

purchasePaymentSchema.index({ tenantId: 1, purchaseId: 1 });
purchasePaymentSchema.index({ tenantId: 1, supplierId: 1, createdAt: -1 });

export const PurchasePayment = model<PurchasePaymentDoc>(
  'PurchasePayment',
  purchasePaymentSchema,
);
