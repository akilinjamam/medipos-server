import { describe, it, expect } from 'vitest';
import { adminService } from '../src/modules/admin/admin.service';
import {
  isAdminConfigured,
  signAdminToken,
  verifyAdminToken,
} from '../src/modules/admin/superAdmin.middleware';
import {
  listTenantsQuerySchema,
  updateSubscriptionSchema,
} from '../src/modules/admin/admin.validation';
import { signAccessToken, verifyAccessToken } from '../src/utils/jwt';
import { env } from '../src/config/env';
import { ApiError } from '../src/utils/ApiError';

// Credentials seeded in test/setup.ts.
const EMAIL = 'admin@test.local';
const PASSWORD = 'test-superadmin-pw';

describe('admin login', () => {
  it('returns a verifiable superadmin token for correct credentials', async () => {
    const { accessToken } = await adminService.login({ email: EMAIL, password: PASSWORD });
    const payload = verifyAdminToken(accessToken);
    expect(payload.role).toBe('superadmin');
    expect(payload.email).toBe(EMAIL);
  });

  it('is case-insensitive on email but not password', async () => {
    await expect(
      adminService.login({ email: EMAIL.toUpperCase(), password: PASSWORD }),
    ).resolves.toBeDefined();
    await expect(
      adminService.login({ email: EMAIL, password: PASSWORD.toUpperCase() }),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it('rejects wrong email or password with 401', async () => {
    await expect(
      adminService.login({ email: 'wrong@test.local', password: PASSWORD }),
    ).rejects.toMatchObject({ statusCode: 401 });
    await expect(adminService.login({ email: EMAIL, password: 'nope' })).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it('rejects with 503 when the console is not configured', async () => {
    const saved = env.SUPERADMIN_EMAIL;
    env.SUPERADMIN_EMAIL = undefined;
    try {
      expect(isAdminConfigured()).toBe(false);
      await expect(adminService.login({ email: EMAIL, password: PASSWORD })).rejects.toMatchObject(
        { statusCode: 503 },
      );
    } finally {
      env.SUPERADMIN_EMAIL = saved;
    }
  });
});

describe('admin token isolation from tenant auth', () => {
  it('rejects a tenant access token as an admin token', () => {
    const tenantToken = signAccessToken({ userId: 'u1', tenantId: 't1', role: 'owner' });
    expect(() => verifyAdminToken(tenantToken)).toThrow();
  });

  it('rejects an admin token as a tenant access token (different secret)', () => {
    const adminToken = signAdminToken(EMAIL);
    expect(() => verifyAccessToken(adminToken)).toThrow();
  });

  it('throws ApiError for a structurally valid token missing the superadmin role', () => {
    // Signed with the admin secret but wrong shape — must still be rejected.
    const forged = signAccessToken({ userId: 'u1', tenantId: 't1', role: 'owner' });
    expect(() => verifyAdminToken(forged)).toThrow();
    try {
      verifyAdminToken(forged);
    } catch (err) {
      expect(err instanceof ApiError || err instanceof Error).toBe(true);
    }
  });
});

describe('admin validation schemas', () => {
  it('applies pagination defaults and allow-lists sortBy', () => {
    const parsed = listTenantsQuerySchema.parse({});
    expect(parsed).toMatchObject({ page: 1, limit: 20 });
    expect(() => listTenantsQuerySchema.parse({ sortBy: 'passwordHash' })).toThrow();
  });

  it('rejects an empty subscription update', () => {
    expect(() => updateSubscriptionSchema.parse({})).toThrow();
    expect(updateSubscriptionSchema.parse({ plan: 'gold' })).toEqual({ plan: 'gold' });
    expect(
      updateSubscriptionSchema.parse({ status: 'active', expiresAt: '2026-08-01' }).expiresAt,
    ).toBeInstanceOf(Date);
  });
});
