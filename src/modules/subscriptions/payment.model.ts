import { Schema, model, Document, Types } from 'mongoose';
import { tenantScopePlugin } from '../../db/tenantScope.plugin';
import { Plan } from '../../config/planFeatures';

/**
 * Audit record of every subscription IPN outcome (valid or rejected), written
 * by the webhook handler. This is the source for the platform owner console's
 * payments overview and revenue stats — the Tenant doc only holds the *current*
 * subscription state, not history.
 */
export interface PaymentDoc extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  tranId: string;
  valId?: string;
  /** Unset on rejected payloads where the plan couldn't be established. */
  plan?: Plan;
  /** Amount in BDT as validated/reported by the gateway. */
  amount?: number;
  status: 'valid' | 'rejected';
  /** Gateway IPN vs. a manual payment recorded from the owner console. */
  source: 'gateway' | 'manual';
  /** Why a rejected payment was rejected (signature mismatch, amount, …). */
  reason?: string;
  /** Free-text note on manual payments (payer, method, …). */
  note?: string;
  createdAt: Date;
  updatedAt: Date;
}

const paymentSchema = new Schema<PaymentDoc>(
  {
    tranId: { type: String, required: true, trim: true },
    valId: { type: String, trim: true },
    plan: { type: String, enum: ['silver', 'gold', 'platinum'] },
    amount: { type: Number },
    status: { type: String, enum: ['valid', 'rejected'], required: true },
    source: { type: String, enum: ['gateway', 'manual'], default: 'gateway' },
    reason: { type: String, trim: true },
    note: { type: String, trim: true },
  },
  { timestamps: true },
);

paymentSchema.plugin(tenantScopePlugin);

paymentSchema.index({ tenantId: 1, createdAt: -1 });

export const Payment = model<PaymentDoc>('Payment', paymentSchema);
