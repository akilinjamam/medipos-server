import { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { purchaseService } from './purchase.service';
import {
  createPurchaseReturnSchema,
  createPurchaseSchema,
  listAllPurchaseReturnsQuerySchema,
  listPurchasePaymentsQuerySchema,
  listPurchasesQuerySchema,
  recordPurchasePaymentSchema,
  updatePurchaseSchema,
} from './purchase.validation';

export const purchaseController = {
  list: asyncHandler(async (req: Request, res: Response) => {
    const query = listPurchasesQuerySchema.parse(req.query);
    const purchases = await purchaseService.list(req.tenantId!, query);
    res.json({ data: purchases });
  }),

  getById: asyncHandler(async (req: Request, res: Response) => {
    const purchase = await purchaseService.getById(req.tenantId!, req.params.id);
    res.json({ data: purchase });
  }),

  create: asyncHandler(async (req: Request, res: Response) => {
    const input = createPurchaseSchema.parse(req.body);
    const purchase = await purchaseService.create(req.tenantId!, input);
    res.status(201).json({ data: purchase });
  }),

  update: asyncHandler(async (req: Request, res: Response) => {
    const input = updatePurchaseSchema.parse(req.body);
    const purchase = await purchaseService.update(req.tenantId!, req.params.id, input);
    res.json({ data: purchase });
  }),

  receive: asyncHandler(async (req: Request, res: Response) => {
    const purchase = await purchaseService.receive(req.tenantId!, req.params.id);
    res.json({ data: purchase });
  }),

  cancel: asyncHandler(async (req: Request, res: Response) => {
    const purchase = await purchaseService.cancel(req.tenantId!, req.params.id);
    res.json({ data: purchase });
  }),

  listReturns: asyncHandler(async (req: Request, res: Response) => {
    const returns = await purchaseService.listReturns(req.tenantId!, req.params.id);
    res.json({ data: returns });
  }),

  createReturn: asyncHandler(async (req: Request, res: Response) => {
    const input = createPurchaseReturnSchema.parse(req.body);
    const purchaseReturn = await purchaseService.createReturn(req.tenantId!, req.params.id, input);
    res.status(201).json({ data: purchaseReturn });
  }),

  listAllReturns: asyncHandler(async (req: Request, res: Response) => {
    const query = listAllPurchaseReturnsQuerySchema.parse(req.query);
    const returns = await purchaseService.listAllReturns(req.tenantId!, query);
    res.json({ data: returns });
  }),

  listPayments: asyncHandler(async (req: Request, res: Response) => {
    const query = listPurchasePaymentsQuerySchema.parse(req.query);
    const payments = await purchaseService.listPayments(req.tenantId!, query);
    res.json({ data: payments });
  }),

  recordPayment: asyncHandler(async (req: Request, res: Response) => {
    const input = recordPurchasePaymentSchema.parse(req.body);
    const payment = await purchaseService.recordPayment(req.tenantId!, req.params.id, input);
    res.status(201).json({ data: payment });
  }),
};
