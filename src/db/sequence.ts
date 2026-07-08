import { Schema, model, ClientSession } from 'mongoose';
import { tenantScopePlugin } from './tenantScope.plugin';

/**
 * Per-tenant named sequences (invoice numbers, and any future document
 * numbering). One counter document per `{ tenantId, key }`, bumped atomically
 * with `$inc`.
 *
 * Transactional behaviour: pass the session when the number must be gap-free —
 * an aborted transaction rolls the increment back with everything else.
 * Concurrent transactions bumping the same counter raise a WriteConflict,
 * which is labelled transient and retried by `session.withTransaction`
 * (see `db/withTransaction.ts`).
 */
interface CounterDoc {
  key: string;
  seq: number;
}

const counterSchema = new Schema<CounterDoc>({
  key: { type: String, required: true },
  seq: { type: Number, required: true, default: 0 },
});

counterSchema.plugin(tenantScopePlugin);
counterSchema.index({ tenantId: 1, key: 1 }, { unique: true });

const Counter = model<CounterDoc>('Counter', counterSchema);

/** Atomically claim the next value (1-based) of a tenant's named sequence. */
export async function nextSequence(
  tenantId: string,
  key: string,
  session?: ClientSession,
): Promise<number> {
  const doc = await Counter.findOneAndUpdate(
    { tenantId, key },
    { $inc: { seq: 1 } },
    { new: true, upsert: true, session },
  );
  return doc.seq;
}
