import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import {
  isSubscriptionLapsed,
  requireActiveSubscription,
  SUBSCRIPTION_EXPIRED_CODE,
} from '../src/middleware/requireActiveSubscription';
import { Tenant } from '../src/modules/tenants/tenant.model';
import { ApiError } from '../src/utils/ApiError';

vi.mock('../src/modules/tenants/tenant.model', () => ({
  Tenant: { findById: vi.fn() },
}));

const NOW = new Date('2026-07-03T12:00:00.000Z');
const PAST = new Date('2026-07-01T12:00:00.000Z');
const FUTURE = new Date('2026-08-01T12:00:00.000Z');

describe('isSubscriptionLapsed', () => {
  it.each([
    ['canceled even with a future expiry', 'canceled', FUTURE, true],
    ['canceled without expiry', 'canceled', undefined, true],
    ['active with past expiry', 'active', PAST, true],
    ['active with future expiry', 'active', FUTURE, false],
    ['active without expiry (never set)', 'active', undefined, false],
    ['past_due with future expiry keeps access', 'past_due', FUTURE, false],
    ['past_due with past expiry', 'past_due', PAST, true],
    ['trialing with future expiry', 'trialing', FUTURE, false],
    ['trialing with past expiry (lapsed trial)', 'trialing', PAST, true],
  ] as const)('%s → %s', (_label, status, expiresAt, expected) => {
    expect(isSubscriptionLapsed(status, expiresAt, NOW)).toBe(expected);
  });

  it('accepts ISO strings for expiresAt (Redis round trip)', () => {
    expect(isSubscriptionLapsed('active', PAST.toISOString(), NOW)).toBe(true);
    expect(isSubscriptionLapsed('active', FUTURE.toISOString(), NOW)).toBe(false);
  });
});

describe('requireActiveSubscription middleware', () => {
  function mockTenantLookup(doc: unknown) {
    const lean = vi.fn().mockResolvedValue(doc);
    const select = vi.fn().mockReturnValue({ lean });
    vi.mocked(Tenant.findById).mockReturnValue({ select } as never);
  }

  async function run(tenantId?: string): Promise<{ next: ReturnType<typeof vi.fn> }> {
    const next = vi.fn();
    requireActiveSubscription({ tenantId } as Request, {} as Response, next as NextFunction);
    // asyncHandler resolves the promise out-of-band; flush microtasks.
    await new Promise((resolve) => setImmediate(resolve));
    return { next };
  }

  beforeEach(() => {
    vi.mocked(Tenant.findById).mockReset();
  });

  it('passes an active tenant through untouched', async () => {
    mockTenantLookup({ subscriptionStatus: 'active', subscriptionExpiresAt: FUTURE });
    const { next } = await run('665f1a2b3c4d5e6f7a8b9c0d');
    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith();
  });

  it('rejects a lapsed tenant with 402 + SUBSCRIPTION_EXPIRED', async () => {
    mockTenantLookup({ subscriptionStatus: 'canceled' });
    const { next } = await run('665f1a2b3c4d5e6f7a8b9c0d');
    expect(next).toHaveBeenCalledOnce();
    const err = next.mock.calls[0][0] as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.statusCode).toBe(402);
    expect(err.code).toBe(SUBSCRIPTION_EXPIRED_CODE);
  });

  it('rejects an expired trial with 402', async () => {
    mockTenantLookup({ subscriptionStatus: 'trialing', subscriptionExpiresAt: PAST });
    const { next } = await run('665f1a2b3c4d5e6f7a8b9c0d');
    const err = next.mock.calls[0][0] as ApiError;
    expect(err.statusCode).toBe(402);
  });

  it('rejects when the tenant no longer exists (401)', async () => {
    mockTenantLookup(null);
    const { next } = await run('665f1a2b3c4d5e6f7a8b9c0d');
    const err = next.mock.calls[0][0] as ApiError;
    expect(err.statusCode).toBe(401);
  });

  it('rejects when req.tenantId is missing (401)', async () => {
    const { next } = await run(undefined);
    const err = next.mock.calls[0][0] as ApiError;
    expect(err.statusCode).toBe(401);
    expect(Tenant.findById).not.toHaveBeenCalled();
  });
});
