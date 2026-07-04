import { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { adminService } from './admin.service';
import {
  adminLoginSchema,
  listTenantsQuerySchema,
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

  stats: asyncHandler(async (_req: Request, res: Response) => {
    const result = await adminService.platformStats();
    res.json({ data: result });
  }),
};
