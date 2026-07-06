import { RequestHandler } from 'express';
import { asyncHandler } from '../utils/asyncHandler';
import { ApiError } from '../utils/ApiError';
import { getMaintenance } from '../modules/admin/platformSettings';

/** Machine-readable code the frontends branch on to show their maintenance page. */
export const MAINTENANCE_MODE = 'MAINTENANCE_MODE';

/**
 * Blocks every tenant-facing API route with 503 + MAINTENANCE_MODE while the
 * maintenance switch (owner console) is on. Exemptions (path is relative to
 * the /api/v1 mount):
 *  - /admin      — the owner console must keep working to turn it back off
 *  - /platform   — the public status endpoint the frontends poll for recovery
 *  - /subscriptions/webhook + /payment-return — gateway callbacks; blocking
 *    them could lose a paid transaction mid-maintenance
 */
const EXEMPT_PREFIXES = [
  '/admin',
  '/platform',
  '/subscriptions/webhook',
  '/subscriptions/payment-return',
];

export const maintenanceGuard: RequestHandler = asyncHandler(async (req, _res, next) => {
  if (EXEMPT_PREFIXES.some((prefix) => req.path.startsWith(prefix))) return next();

  const { enabled, message } = await getMaintenance();
  if (!enabled) return next();

  throw new ApiError(
    503,
    message || 'MediPOS is under maintenance. We will be back shortly.',
    undefined,
    MAINTENANCE_MODE,
  );
});
