import { Router } from 'express';
import { subscriptionController } from './subscription.controller';
import { authenticate } from '../../middleware/authenticate';
import { requireRole } from '../../middleware/requireRole';

/**
 * /api/subscriptions — plan management + payment webhook (design doc §6).
 *
 * `/webhook` and `/payment-return` are intentionally public (no auth/tenant
 * middleware) — the webhook is called server-to-server by the payment gateway,
 * and payment-return is the payer's browser being POSTed back from the hosted
 * checkout page (it carries no auth headers). All other routes require an
 * authenticated owner.
 */
const router = Router();

router.post('/webhook', subscriptionController.webhook);
// SSLCommerz normally POSTs the browser back, but accept GET too (reloads,
// history navigation) — the handler only redirects, so both are safe.
router
  .route('/payment-return')
  .get(subscriptionController.paymentReturn)
  .post(subscriptionController.paymentReturn);

router.get('/me', authenticate, subscriptionController.getMine);
router.post(
  '/initiate',
  authenticate,
  requireRole('owner'),
  subscriptionController.initiatePayment,
);
router.post('/change-plan', authenticate, requireRole('owner'), subscriptionController.changePlan);

// Manual billing (gateway disabled): where to send money + TrxID submission.
router.get('/payment-info', authenticate, subscriptionController.paymentInfo);
router.get('/upgrade-request', authenticate, subscriptionController.myUpgradeRequest);
router.post(
  '/upgrade-request',
  authenticate,
  requireRole('owner'),
  subscriptionController.requestUpgrade,
);

export default router;
