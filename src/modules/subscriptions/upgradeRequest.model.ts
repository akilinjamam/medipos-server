import { Schema, model, Document, Types } from 'mongoose';
import { tenantScopePlugin } from '../../db/tenantScope.plugin';
import { Plan } from '../../config/planFeatures';

/**
 * Manual-billing upgrade request (gateway disabled): the tenant owner sends
 * money to the platform owner's personal bKash/Nagad, submits the TrxID here,
 * and the platform owner verifies + approves it from the owner console —
 * approval records a manual Payment and applies the plan. One pending request
 * per tenant at a time.
 */
export interface UpgradeRequestDoc extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  plan: Plan;
  /** Expected amount — the plan's list price at request time, BDT. */
  amount: number;
  method: 'bkash' | 'nagad';
  /** Sender's transaction id, verified by the platform owner before approval. */
  trxId: string;
  status: 'pending' | 'approved' | 'rejected';
  /** Rejection reason, shown back to the tenant. */
  note?: string;
  requestedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const upgradeRequestSchema = new Schema<UpgradeRequestDoc>(
  {
    plan: { type: String, enum: ['silver', 'gold', 'platinum'], required: true },
    amount: { type: Number, required: true },
    method: { type: String, enum: ['bkash', 'nagad'], required: true },
    trxId: { type: String, required: true, trim: true },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
    note: { type: String, trim: true },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

upgradeRequestSchema.plugin(tenantScopePlugin);

upgradeRequestSchema.index({ tenantId: 1, status: 1, createdAt: -1 });
// The owner console lists cross-tenant, newest first, usually filtered to pending.
upgradeRequestSchema.index({ status: 1, createdAt: -1 });

export const UpgradeRequest = model<UpgradeRequestDoc>('UpgradeRequest', upgradeRequestSchema);
