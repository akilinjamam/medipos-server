import { FilterQuery } from 'mongoose';
import { Purchase, PurchaseDoc } from './purchase.model';
import { PurchaseReturn, PurchaseReturnDoc } from './purchaseReturn.model';
import { planPurchaseReturn } from './purchaseReturn.logic';
import { PurchasePayment, PurchasePaymentDoc } from './purchasePayment.model';
import { paymentStatusFor, planPurchasePayment } from './purchasePayment.logic';
import { Batch } from '../batches/batch.model';
import { Supplier } from '../suppliers/supplier.model';
import { withTenant } from '../../db/tenantScope.plugin';
import { withTransaction } from '../../db/withTransaction';
import { ApiError } from '../../utils/ApiError';
import { buildSort } from '../../utils/validators';
import {
  CreatePurchaseInput,
  CreatePurchaseReturnInput,
  ListAllPurchaseReturnsQuery,
  ListPurchasePaymentsQuery,
  ListPurchasesQuery,
  RecordPurchasePaymentInput,
  UpdatePurchaseInput,
} from './purchase.validation';

/**
 * Purchase orders & goods receipt (design doc §6). Receiving a PO creates/tops
 * up the relevant batches and increases the supplier's due — done atomically in
 * a transaction so stock and ledger never drift apart.
 */
export const purchaseService = {
  async list(tenantId: string, query: ListPurchasesQuery): Promise<PurchaseDoc[]> {
    const filter: FilterQuery<PurchaseDoc> = {};
    if (query.branchId) filter.branchId = query.branchId;
    if (query.supplierId) filter.supplierId = query.supplierId;
    if (query.status) filter.status = query.status;

    const sort = buildSort(query.sortBy, query.sortDir, { createdAt: -1 });
    return withTenant(Purchase.find(filter), tenantId).sort(sort);
  },

  async getById(tenantId: string, id: string): Promise<PurchaseDoc> {
    const purchase = await withTenant(Purchase.findById(id), tenantId);
    if (!purchase) throw ApiError.notFound('Purchase not found');
    return purchase;
  },

  async create(tenantId: string, input: CreatePurchaseInput): Promise<PurchaseDoc> {
    const totalAmount = input.items.reduce((sum, it) => sum + it.costPrice * it.qty, 0);
    if (input.amountPaid > totalAmount) {
      throw ApiError.badRequest('amountPaid cannot exceed the purchase total');
    }

    return Purchase.create({
      tenantId,
      branchId: input.branchId,
      supplierId: input.supplierId,
      items: input.items,
      totalAmount,
      amountPaid: input.amountPaid,
      paymentStatus: paymentStatusFor(totalAmount, input.amountPaid),
      status: 'pending',
    });
  },

  /**
   * Full edit of a still-pending PO. Pending purchases have touched no stock or
   * supplier ledger yet, so a plain replace is safe (no transaction needed); a
   * received/cancelled PO is locked. Totals and payment status are recomputed.
   */
  async update(tenantId: string, id: string, input: UpdatePurchaseInput): Promise<PurchaseDoc> {
    const purchase = await withTenant(Purchase.findById(id), tenantId);
    if (!purchase) throw ApiError.notFound('Purchase not found');
    if (purchase.status !== 'pending') {
      throw ApiError.badRequest(`Cannot edit a ${purchase.status} purchase`);
    }

    const totalAmount = input.items.reduce((sum, it) => sum + it.costPrice * it.qty, 0);
    if (input.amountPaid > totalAmount) {
      throw ApiError.badRequest('amountPaid cannot exceed the purchase total');
    }

    purchase.set({
      branchId: input.branchId,
      supplierId: input.supplierId,
      items: input.items,
      totalAmount,
      amountPaid: input.amountPaid,
      paymentStatus: paymentStatusFor(totalAmount, input.amountPaid),
    });
    await purchase.save();
    return purchase;
  },

  /**
   * Goods receipt: move a pending PO to `received`, create/top-up batches, and
   * add the unpaid balance to the supplier's due — all in one transaction.
   */
  async receive(tenantId: string, id: string): Promise<PurchaseDoc> {
    return withTransaction(async (session) => {
      const purchase = await Purchase.findOne({ _id: id, tenantId }).session(session);
      if (!purchase) throw ApiError.notFound('Purchase not found');
      if (purchase.status !== 'pending') {
        throw ApiError.badRequest(`Purchase already ${purchase.status}`);
      }

      for (const item of purchase.items) {
        // Top up an existing batch (same product/branch/batchNo) or create one.
        const existing = await Batch.findOne({
          tenantId,
          productId: item.productId,
          branchId: purchase.branchId,
          batchNo: item.batchNo,
        }).session(session);

        if (existing) {
          existing.quantityInStock += item.qty;
          existing.costPrice = item.costPrice;
          existing.sellPrice = item.sellPrice;
          existing.expiryDate = item.expiryDate;
          await existing.save({ session });
        } else {
          await Batch.create(
            [
              {
                tenantId,
                productId: item.productId,
                branchId: purchase.branchId,
                batchNo: item.batchNo,
                expiryDate: item.expiryDate,
                costPrice: item.costPrice,
                sellPrice: item.sellPrice,
                quantityInStock: item.qty,
                supplierId: purchase.supplierId,
                purchaseDate: new Date(),
              },
            ],
            { session },
          );
        }
      }

      const due = purchase.totalAmount - purchase.amountPaid;
      if (due > 0) {
        await Supplier.updateOne(
          { _id: purchase.supplierId, tenantId },
          { $inc: { dueBalance: due } },
          { session },
        );
      }

      purchase.status = 'received';
      purchase.receivedAt = new Date();
      await purchase.save({ session });

      return purchase;
    });
  },

  async listReturns(tenantId: string, purchaseId: string): Promise<PurchaseReturnDoc[]> {
    return withTenant(PurchaseReturn.find({ purchaseId }), tenantId).sort({ createdAt: -1 });
  },

  async listAllReturns(
    tenantId: string,
    query: ListAllPurchaseReturnsQuery,
  ): Promise<PurchaseReturnDoc[]> {
    const filter: FilterQuery<PurchaseReturnDoc> = {};
    if (query.supplierId) filter.supplierId = query.supplierId;
    return withTenant(PurchaseReturn.find(filter), tenantId).sort({ createdAt: -1 });
  },

  async listPayments(
    tenantId: string,
    query: ListPurchasePaymentsQuery,
  ): Promise<PurchasePaymentDoc[]> {
    const filter: FilterQuery<PurchasePaymentDoc> = {};
    if (query.purchaseId) filter.purchaseId = query.purchaseId;
    if (query.supplierId) filter.supplierId = query.supplierId;
    return withTenant(PurchasePayment.find(filter), tenantId).sort({ createdAt: -1 });
  },

  /**
   * One supplier payment installment against a received PO: bumps the PO's
   * running `amountPaid`/`paymentStatus`, settles the supplier's due, and
   * stores the installment as the audit trail — atomically. Pending POs are
   * excluded because their `amountPaid` is edited directly until receipt.
   */
  async recordPayment(
    tenantId: string,
    id: string,
    input: RecordPurchasePaymentInput,
  ): Promise<PurchasePaymentDoc> {
    return withTransaction(async (session) => {
      const purchase = await Purchase.findOne({ _id: id, tenantId }).session(session);
      if (!purchase) throw ApiError.notFound('Purchase not found');
      if (purchase.status !== 'received') {
        throw ApiError.badRequest('Payments can only be recorded against a received purchase');
      }

      const returns = await PurchaseReturn.find({ purchaseId: purchase._id, tenantId }).session(
        session,
      );
      const returnsTotal = returns.reduce((sum, r) => sum + r.totalAmount, 0);

      const plan = planPurchasePayment(
        {
          totalAmount: purchase.totalAmount,
          returnsTotal,
          amountPaid: purchase.amountPaid,
        },
        input.amount,
      );

      purchase.amountPaid = plan.newAmountPaid;
      purchase.paymentStatus = plan.paymentStatus;
      await purchase.save({ session });

      await Supplier.updateOne(
        { _id: purchase.supplierId, tenantId },
        { $inc: { dueBalance: -input.amount } },
        { session },
      );

      const [created] = await PurchasePayment.create(
        [
          {
            tenantId,
            purchaseId: purchase._id,
            supplierId: purchase.supplierId,
            branchId: purchase.branchId,
            amount: input.amount,
            note: input.note,
          },
        ],
        { session },
      );
      return created;
    });
  },

  /**
   * Debit note against a received PO: puts returned quantities back out of
   * stock and credits the supplier ledger, atomically. A received purchase is
   * never edited — corrections are separate return documents (audit trail).
   */
  async createReturn(
    tenantId: string,
    id: string,
    input: CreatePurchaseReturnInput,
  ): Promise<PurchaseReturnDoc> {
    return withTransaction(async (session) => {
      const purchase = await Purchase.findOne({ _id: id, tenantId }).session(session);
      if (!purchase) throw ApiError.notFound('Purchase not found');
      if (purchase.status !== 'received') {
        throw ApiError.badRequest('Items can only be returned from a received purchase');
      }

      const prior = await PurchaseReturn.find({ purchaseId: purchase._id, tenantId }).session(
        session,
      );
      const plan = planPurchaseReturn(
        purchase.items.map((it) => ({
          productId: it.productId.toString(),
          batchNo: it.batchNo,
          qty: it.qty,
          costPrice: it.costPrice,
        })),
        prior.flatMap((r) =>
          r.items.map((it) => ({
            productId: it.productId.toString(),
            batchNo: it.batchNo,
            qty: it.qty,
          })),
        ),
        input.items,
      );

      for (const item of plan.items) {
        // Guarded decrement (design doc rule #5): if the stock was already
        // sold there is nothing left to hand back — fail instead of going negative.
        const updated = await Batch.findOneAndUpdate(
          {
            tenantId,
            productId: item.productId,
            branchId: purchase.branchId,
            batchNo: item.batchNo,
            quantityInStock: { $gte: item.qty },
          },
          { $inc: { quantityInStock: -item.qty } },
          { session },
        );
        if (!updated) {
          throw ApiError.badRequest(
            `Not enough stock of batch ${item.batchNo} to return — it may already have been sold`,
          );
        }
      }

      // A negative dueBalance is a supplier credit (return against an already-paid PO).
      await Supplier.updateOne(
        { _id: purchase.supplierId, tenantId },
        { $inc: { dueBalance: -plan.totalAmount } },
        { session },
      );

      const [created] = await PurchaseReturn.create(
        [
          {
            tenantId,
            purchaseId: purchase._id,
            branchId: purchase.branchId,
            supplierId: purchase.supplierId,
            items: plan.items,
            totalAmount: plan.totalAmount,
            reason: input.reason,
          },
        ],
        { session },
      );
      return created;
    });
  },

  async cancel(tenantId: string, id: string): Promise<PurchaseDoc> {
    const purchase = await withTenant(Purchase.findById(id), tenantId);
    if (!purchase) throw ApiError.notFound('Purchase not found');
    if (purchase.status === 'received') {
      throw ApiError.badRequest('Cannot cancel a received purchase');
    }
    purchase.status = 'cancelled';
    await purchase.save();
    return purchase;
  },
};
