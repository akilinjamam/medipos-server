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

export type AdminLoginInput = z.infer<typeof adminLoginSchema>;
export type ListTenantsQuery = z.infer<typeof listTenantsQuerySchema>;
export type UpdateSubscriptionInput = z.infer<typeof updateSubscriptionSchema>;
