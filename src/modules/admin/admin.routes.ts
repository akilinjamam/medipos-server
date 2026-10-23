import { Router } from 'express';
import { adminController } from './admin.controller';
import { requireSuperAdmin } from './superAdmin.middleware';

/**
 * /api/admin — platform owner console (cross-tenant, design decision 2026-07).
 * NOT tenant-scoped: guarded by `requireSuperAdmin` (env-seeded identity,
 * separate JWT secret), never by tenant `authenticate`/`resolveTenant`.
 * `POST /login` is the only public route; everything else needs the admin JWT.
 */
const router = Router();

router.post('/login', adminController.login);

router.use(requireSuperAdmin);

router.get('/stats', adminController.stats);
router.get('/tenants', adminController.listTenants);
router.get('/tenants/:id', adminController.getTenant);
router.patch('/tenants/:id/subscription', adminController.updateSubscription);
router.post('/tenants/:id/payments', adminController.recordPayment);

// Manual-billing upgrade requests (verify TrxID → approve/reject).
router.get('/upgrade-requests', adminController.listUpgradeRequests);
router.post('/upgrade-requests/:id/approve', adminController.approveUpgradeRequest);
router.post('/upgrade-requests/:id/reject', adminController.rejectUpgradeRequest);

// Platform maintenance switch (this /admin API stays reachable while it's on).
router.get('/settings/maintenance', adminController.getMaintenance);
router.patch('/settings/maintenance', adminController.setMaintenance);

export default router;
