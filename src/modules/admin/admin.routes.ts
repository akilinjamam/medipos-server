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

export default router;
