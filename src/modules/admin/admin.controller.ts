import { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { adminService } from './admin.service';
import {
  adminLoginSchema,
  listTenantsQuerySchema,
  listUpgradeRequestsQuerySchema,
  recordPaymentSchema,
  rejectUpgradeRequestSchema,
  updateSubscriptionSchema,
} from './admin.validation';

export const adminController = {
  login: asyncHandler(async (req: Request, res: Response) => {
    const input = adminLoginSchema.parse(req.body);
    const result = await adminService.login(input);
    res.json({ data: result });
  }),

  listTenants: asyncHandler(async (req: Request, res: Response) => {
    const query = listTenantsQuerySchema.parse(req.query);
    const result = await adminService.listTenants(query);
    res.json(result);
  }),

  getTenant: asyncHandler(async (req: Request, res: Response) => {
    const result = await adminService.getTenant(req.params.id);
    res.json({ data: result });
  }),

  updateSubscription: asyncHandler(async (req: Request, res: Response) => {
    const input = updateSubscriptionSchema.parse(req.body);
    const tenant = await adminService.updateSubscription(req.params.id, input);
    res.json({ data: tenant });
  }),

  recordPayment: asyncHandler(async (req: Request, res: Response) => {
    const input = recordPaymentSchema.parse(req.body);
    const result = await adminService.recordManualPayment(req.params.id, input);
    res.status(201).json({ data: result });
  }),

  listUpgradeRequests: asyncHandler(async (req: Request, res: Response) => {
    const query = listUpgradeRequestsQuerySchema.parse(req.query);
    const result = await adminService.listUpgradeRequests(query);
    res.json(result);
  }),

  approveUpgradeRequest: asyncHandler(async (req: Request, res: Response) => {
    const result = await adminService.approveUpgradeRequest(req.params.id);
    res.json({ data: result });
  }),

  rejectUpgradeRequest: asyncHandler(async (req: Request, res: Response) => {
    const input = rejectUpgradeRequestSchema.parse(req.body);
    const request = await adminService.rejectUpgradeRequest(req.params.id, input);
    res.json({ data: request });
  }),

  stats: asyncHandler(async (_req: Request, res: Response) => {
    const result = await adminService.platformStats();
    res.json({ data: result });
  }),
};
