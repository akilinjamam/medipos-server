import { RequestHandler } from 'express';
import { ApiError } from '../utils/ApiError';
import { asyncHandler } from '../utils/asyncHandler';
import { Tenant, SubscriptionStatus } from '../modules/tenants/tenant.model';
import { cached, tenantCacheKey } from '../utils/cache';

export const SUBSCRIPTION_EXPIRED_CODE = 'SUBSCRIPTION_EXPIRED';

// Short TTL: bounds the worst-case window a just-expired tenant keeps access
// when Redis is on. Unblocking is immediate — applyPlan invalidates the key.
const SUBSCRIPTION_CACHE_TTL_SECONDS = 60;

interface SubscriptionSnapshot {
  status: SubscriptionStatus;
  /** ISO string (JSON-safe for the Redis round trip), or null when unset. */
  expiresAt: string | null;
}

/** Pure lapse decision — mirrors the auto-downgrade cron. Exported for tests. */
export function isSubscriptionLapsed(
  status: SubscriptionStatus,
  expiresAt: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (status === 'canceled') return true;
  return Boolean(expiresAt && new Date(expiresAt).getTime() < now.getTime());
}

/**
 * Blocks business routes for tenants whose subscription/trial has lapsed
 * (design: paid-only, no free usage after expiry). Responds 402 with the
 * machine-readable SUBSCRIPTION_EXPIRED code so clients can branch. Runs after
 * `authenticate`; the auth/subscriptions/tenants modules stay exempt so a
 * lapsed tenant can still log in, see their status and pay.
 */
export const requireActiveSubscription: RequestHandler = asyncHandler(async (req, _res, next) => {
  if (!req.tenantId) throw ApiError.unauthorized();

  const sub = await cached<SubscriptionSnapshot | null>(
    tenantCacheKey(req.tenantId, 'subscription'),
    async () => {
      const tenant = await Tenant.findById(req.tenantId)
        .select('subscriptionStatus subscriptionExpiresAt')
        .lean();
      if (!tenant) return null;
      return {
        status: tenant.subscriptionStatus,
        expiresAt: tenant.subscriptionExpiresAt?.toISOString() ?? null,
      };
    },
    SUBSCRIPTION_CACHE_TTL_SECONDS,
  );
  if (!sub) throw ApiError.unauthorized('Tenant no longer exists');

  if (isSubscriptionLapsed(sub.status, sub.expiresAt)) {
    throw ApiError.paymentRequired(
      'Your subscription has expired. Renew from the dashboard to restore access.',
      SUBSCRIPTION_EXPIRED_CODE,
    );
  }
  next();
});
