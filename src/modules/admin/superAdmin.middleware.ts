import jwt, { SignOptions } from 'jsonwebtoken';
import { RequestHandler } from 'express';
import { env } from '../../config/env';
import { ApiError } from '../../utils/ApiError';

/**
 * Platform super-admin auth (owner console). Deliberately separate from tenant
 * auth: tokens are signed with `JWT_ADMIN_SECRET`, never `JWT_ACCESS_SECRET`,
 * so an admin token can't pass tenant `authenticate` (whose tenantId-less
 * payload would leave tenant-scoped queries unscoped) and a tenant token can't
 * reach cross-tenant admin routes. Single env-seeded identity, no refresh flow.
 */
export interface AdminAuthPayload {
  role: 'superadmin';
  email: string;
}

export function isAdminConfigured(): boolean {
  return Boolean(env.SUPERADMIN_EMAIL && env.SUPERADMIN_PASSWORD && env.JWT_ADMIN_SECRET);
}

export function signAdminToken(email: string): string {
  return jwt.sign({ role: 'superadmin', email }, env.JWT_ADMIN_SECRET!, {
    expiresIn: env.JWT_ADMIN_EXPIRES_IN,
  } as SignOptions);
}

export function verifyAdminToken(token: string): AdminAuthPayload {
  const payload = jwt.verify(token, env.JWT_ADMIN_SECRET!) as AdminAuthPayload;
  if (payload.role !== 'superadmin') {
    throw ApiError.unauthorized('Invalid or expired admin token');
  }
  return payload;
}

export const requireSuperAdmin: RequestHandler = (req, _res, next) => {
  if (!isAdminConfigured()) {
    return next(new ApiError(503, 'Admin console is not configured on this server'));
  }
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    return next(ApiError.unauthorized('Missing or malformed Authorization header'));
  }
  try {
    verifyAdminToken(header.slice('Bearer '.length).trim());
    return next();
  } catch {
    return next(ApiError.unauthorized('Invalid or expired admin token'));
  }
};
