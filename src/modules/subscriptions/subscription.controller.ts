import { Request, Response } from 'express';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { asyncHandler } from '../../utils/asyncHandler';
import { subscriptionService } from './subscription.service';
import {
  changePlanSchema,
  createUpgradeRequestSchema,
  initiatePaymentSchema,
  paymentReturnSchema,
  webhookSchema,
} from './subscription.validation';

export const subscriptionController = {
  getMine: asyncHandler(async (req: Request, res: Response) => {
    const view = await subscriptionService.getMine(req.tenantId!);
    res.json({ data: view });
  }),

  changePlan: asyncHandler(async (req: Request, res: Response) => {
    const input = changePlanSchema.parse(req.body);
    const view = await subscriptionService.changePlan(req.tenantId!, input);
    res.json({ data: view });
  }),

  initiatePayment: asyncHandler(async (req: Request, res: Response) => {
    const input = initiatePaymentSchema.parse(req.body);
    const result = await subscriptionService.initiatePayment(req.tenantId!, input);
    res.status(201).json({ data: result });
  }),

  paymentInfo: asyncHandler(async (_req: Request, res: Response) => {
    res.json({ data: subscriptionService.getPaymentInfo() });
  }),

  requestUpgrade: asyncHandler(async (req: Request, res: Response) => {
    const input = createUpgradeRequestSchema.parse(req.body);
    const request = await subscriptionService.requestUpgrade(
      req.tenantId!,
      req.auth!.userId,
      input,
    );
    res.status(201).json({ data: request });
  }),

  myUpgradeRequest: asyncHandler(async (req: Request, res: Response) => {
    const request = await subscriptionService.getMyUpgradeRequest(req.tenantId!);
    res.json({ data: request });
  }),

  // Public endpoint — SSLCommerz POSTs the payer's browser back to the
  // success/fail/cancel URLs after the hosted checkout, with the same signed
  // payload as the IPN. On success we feed it through the same validated
  // webhook pipeline (idempotent per tran_id) — locally the server-to-server
  // IPN can't reach the API, and in production this beats the IPN to it so
  // the dashboard shows the new plan immediately on return. A processing
  // failure must never strand the payer's browser, so we log and redirect
  // regardless; the IPN retry remains the safety net.
  // 303 so the gateway's form POST becomes a plain GET on the dashboard.
  paymentReturn: asyncHandler(async (req: Request, res: Response) => {
    const { result } = paymentReturnSchema.parse(req.query);

    if (result === 'success') {
      const payload = webhookSchema.safeParse(req.body);
      if (payload.success && payload.data.val_id) {
        try {
          await subscriptionService.handleWebhook(payload.data);
        } catch (err) {
          logger.error(`payment-return processing failed: ${(err as Error).message}`);
        }
      }
    }

    const dashboard = env.DASHBOARD_BASE_URL.replace(/\/$/, '');
    res.redirect(303, `${dashboard}/subscription?payment=${result}`);
  }),

  // Public endpoint — no auth/tenant middleware (design doc §6).
  webhook: asyncHandler(async (req: Request, res: Response) => {
    const payload = webhookSchema.parse(req.body);
    await subscriptionService.handleWebhook(payload);
    // Always 200 so the payment gateway doesn't retry a processed event.
    res.json({ received: true });
  }),
};
