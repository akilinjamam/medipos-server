import { z } from 'zod';
import { objectId, sortDirSchema } from '../../utils/validators';

/** Columns the purchases list may be sorted by (allow-list — never raw input). */
export const PURCHASE_SORT_FIELDS = ['createdAt', 'totalAmount'] as const;

const purchaseItemSchema = z.object({
  productId: objectId,
  batchNo: z.string().min(1),
  qty: z.number().int().positive(),
  costPrice: z.number().min(0),
  sellPrice: z.number().min(0),
  expiryDate: z.coerce.date(),
});

export const createPurchaseSchema = z.object({
  branchId: objectId,
  supplierId: objectId,
  items: z.array(purchaseItemSchema).min(1),
  amountPaid: z.number().min(0).default(0),
});

/** Editing is a full replace of the editable fields — only allowed while pending. */
export const updatePurchaseSchema = createPurchaseSchema;

export const listPurchasesQuerySchema = z.object({
  branchId: objectId.optional(),
  supplierId: objectId.optional(),
  status: z.enum(['pending', 'received', 'cancelled']).optional(),
  sortBy: z.enum(PURCHASE_SORT_FIELDS).optional(),
  sortDir: sortDirSchema,
});

/**
 * Return lines carry no prices — cost is snapshotted from the PO line on the
 * server so a client can never inflate the credit.
 */
export const createPurchaseReturnSchema = z.object({
  items: z
    .array(
      z.object({
        productId: objectId,
        batchNo: z.string().min(1),
        qty: z.number().int().positive(),
      }),
    )
    .min(1),
  reason: z.string().trim().min(1),
});

/** One supplier payment installment against a received PO. */
export const recordPurchasePaymentSchema = z.object({
  amount: z.number().positive(),
  note: z.string().trim().min(1).optional(),
});

export const listPurchasePaymentsQuerySchema = z.object({
  purchaseId: objectId.optional(),
  supplierId: objectId.optional(),
});

export const listAllPurchaseReturnsQuerySchema = z.object({
  supplierId: objectId.optional(),
});

export type CreatePurchaseInput = z.infer<typeof createPurchaseSchema>;
export type UpdatePurchaseInput = z.infer<typeof updatePurchaseSchema>;
export type ListPurchasesQuery = z.infer<typeof listPurchasesQuerySchema>;
export type CreatePurchaseReturnInput = z.infer<typeof createPurchaseReturnSchema>;
export type RecordPurchasePaymentInput = z.infer<typeof recordPurchasePaymentSchema>;
export type ListPurchasePaymentsQuery = z.infer<typeof listPurchasePaymentsQuerySchema>;
export type ListAllPurchaseReturnsQuery = z.infer<typeof listAllPurchaseReturnsQuerySchema>;
