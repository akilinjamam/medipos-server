import { z } from 'zod';
import { paginationSchema, sortDirSchema } from '../../utils/validators';

export const adminLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const listTenantsQuerySchema = paginationSchema.extend({
  search: z.string().trim().min(1).optional(),
  plan: z.enum(['silver', 'gold', 'platinum']).optional(),
  status: z.enum(['active', 'past_due', 'canceled', 'trialing']).optional(),
  sortBy: z
    .enum(['name', 'plan', 'subscriptionStatus', 'subscriptionExpiresAt', 'createdAt'])
    .optional(),
  sortDir: sortDirSchema,
});

/** Manual subscription override — plan/status/expiry, any subset. */
export const updateSubscriptionSchema = z
  .object({
    plan: z.enum(['silver', 'gold', 'platinum']).optional(),
    status: z.enum(['active', 'past_due', 'canceled', 'trialing']).optional(),
    expiresAt: z.coerce.date().optional(),
  })
  .refine((v) => v.plan !== undefined || v.status !== undefined || v.expiresAt !== undefined, {
    message: 'Provide at least one of plan, status, expiresAt',
  });

/**
 * Record a manual payment (bKash/Nagad/bank received outside the gateway) and
 * activate the plan in one step. Amount defaults to the plan's list price.
 */
export const recordPaymentSchema = z.object({
  plan: z.enum(['silver', 'gold', 'platinum']),
  amount: z.coerce.number().positive().optional(),
  /** External reference, e.g. a bKash TrxID — becomes the tranId when given. */
  reference: z.string().trim().min(1).max(100).optional(),
  note: z.string().trim().min(1).max(500).optional(),
});

export const listUpgradeRequestsQuerySchema = paginationSchema.extend({
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
});

export const rejectUpgradeRequestSchema = z.object({
  reason: z.string().trim().min(1).max(500).optional(),
});

/** Platform maintenance switch — blocks all tenant-facing routes while on. */
export const maintenanceSchema = z.object({
  enabled: z.boolean(),
  message: z.string().trim().max(300).optional(),
});

export type AdminLoginInput = z.infer<typeof adminLoginSchema>;
export type ListTenantsQuery = z.infer<typeof listTenantsQuerySchema>;
export type UpdateSubscriptionInput = z.infer<typeof updateSubscriptionSchema>;
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;
export type ListUpgradeRequestsQuery = z.infer<typeof listUpgradeRequestsQuerySchema>;
export type RejectUpgradeRequestInput = z.infer<typeof rejectUpgradeRequestSchema>;
export type MaintenanceInput = z.infer<typeof maintenanceSchema>;
