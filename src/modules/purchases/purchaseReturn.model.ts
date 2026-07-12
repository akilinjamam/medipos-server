import { Schema, model, Document, Types } from 'mongoose';
import { tenantScopePlugin } from '../../db/tenantScope.plugin';

export interface PurchaseReturnItem {
  productId: Types.ObjectId;
  batchNo: string;
  qty: number;
  /** Snapshotted from the PO line at return time, never taken from the client. */
  costPrice: number;
}

/**
 * Debit note against a received PO. A received purchase is immutable (its
 * receipt already moved stock and the supplier ledger), so corrections are
 * recorded as separate return documents rather than edits.
 */
export interface PurchaseReturnDoc extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  purchaseId: Types.ObjectId;
  branchId: Types.ObjectId;
  supplierId: Types.ObjectId;
  items: PurchaseReturnItem[];
  totalAmount: number;
  reason: string;
  createdAt: Date;
  updatedAt: Date;
}

const purchaseReturnItemSchema = new Schema<PurchaseReturnItem>(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    batchNo: { type: String, required: true, trim: true },
    qty: { type: Number, required: true, min: 1 },
    costPrice: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const purchaseReturnSchema = new Schema<PurchaseReturnDoc>(
  {
    purchaseId: { type: Schema.Types.ObjectId, ref: 'Purchase', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', required: true },
    items: { type: [purchaseReturnItemSchema], required: true },
    totalAmount: { type: Number, required: true, min: 0 },
    reason: { type: String, required: true, trim: true },
  },
  { timestamps: true },
);

purchaseReturnSchema.plugin(tenantScopePlugin);

purchaseReturnSchema.index({ tenantId: 1, purchaseId: 1 });
purchaseReturnSchema.index({ tenantId: 1, supplierId: 1, createdAt: -1 });

export const PurchaseReturn = model<PurchaseReturnDoc>('PurchaseReturn', purchaseReturnSchema);
