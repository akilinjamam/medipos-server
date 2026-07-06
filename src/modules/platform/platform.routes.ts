import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { getMaintenance } from '../admin/platformSettings';

/**
 * /api/v1/platform — public, unauthenticated platform status. Exempt from the
 * maintenance guard so the dashboard/POS maintenance pages can poll it to
 * detect recovery (and logged-out users can see maintenance state at all).
 */
const router = Router();

router.get(
  '/status',
  asyncHandler(async (_req, res) => {
    const maintenance = await getMaintenance();
    res.json({ data: { maintenance: maintenance.enabled, message: maintenance.message } });
  }),
);

export default router;
