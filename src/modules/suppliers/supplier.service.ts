import { Supplier, SupplierDoc } from './supplier.model';
import { allocateSettlement } from './supplierSettlement.logic';
import { Purchase } from '../purchases/purchase.model';
import { PurchaseReturn } from '../purchases/purchaseReturn.model';
import { PurchasePayment } from '../purchases/purchasePayment.model';
import { paymentStatusFor } from '../purchases/purchasePayment.logic';
import { withTenant } from '../../db/tenantScope.plugin';
import { withTransaction } from '../../db/withTransaction';
import { ApiError } from '../../utils/ApiError';
import { buildSort } from '../../utils/validators';
import {
  CreateSupplierInput,
  UpdateSupplierInput,
  SettleDueInput,
  ListSuppliersQuery,
} from './supplier.validation';

export const supplierService = {
  async list(tenantId: string, query: ListSuppliersQuery = {}): Promise<SupplierDoc[]> {
    const sort = buildSort(query.sortBy, query.sortDir, { name: 1 });
    return withTenant(Supplier.find(), tenantId).sort(sort);
  },

  async getById(tenantId: string, id: string): Promise<SupplierDoc> {
    const supplier = await withTenant(Supplier.findById(id), tenantId);
    if (!supplier) throw ApiError.notFound('Supplier not found');
    return supplier;
  },

  async create(tenantId: string, input: CreateSupplierInput): Promise<SupplierDoc> {
    return Supplier.create({ tenantId, ...input });
  },

  async update(tenantId: string, id: string, input: UpdateSupplierInput): Promise<SupplierDoc> {
    const supplier = await withTenant(
      Supplier.findByIdAndUpdate(id, input, { new: true, runValidators: true }),
      tenantId,
    );
    if (!supplier) throw ApiError.notFound('Supplier not found');
    return supplier;
  },

  /**
   * Record an account-level payment to the supplier. The amount is allocated
   * across the supplier's unpaid received POs oldest-first (creating the same
   * PurchasePayment installments the per-PO endpoint does) so the supplier's
   * dueBalance and the purchase payment ledger can never drift apart; any
   * remainder settles opening-balance due that never came from a PO.
   */
  async settleDue(tenantId: string, id: string, input: SettleDueInput): Promise<SupplierDoc> {
    return withTransaction(async (session) => {
      const supplier = await Supplier.findOne({ _id: id, tenantId }).session(session);
      if (!supplier) throw ApiError.notFound('Supplier not found');

      const purchases = await Purchase.find({ tenantId, supplierId: id, status: 'received' })
        .sort({ receivedAt: 1 })
        .session(session);
      const returns = await PurchaseReturn.find({ tenantId, supplierId: id }).session(session);

      const returnedByPurchase = new Map<string, number>();
      for (const r of returns) {
        const key = r.purchaseId.toString();
        returnedByPurchase.set(key, (returnedByPurchase.get(key) ?? 0) + r.totalAmount);
      }

      const openPurchases = purchases.map((p) => ({
        id: p._id.toString(),
        remaining: p.totalAmount - (returnedByPurchase.get(p._id.toString()) ?? 0) - p.amountPaid,
      }));

      const allocations = allocateSettlement(input.amount, supplier.dueBalance, openPurchases);

      for (const alloc of allocations) {
        const purchase = purchases.find((p) => p._id.toString() === alloc.purchaseId)!;
        const effectiveTotal =
          purchase.totalAmount - (returnedByPurchase.get(alloc.purchaseId) ?? 0);
        purchase.amountPaid += alloc.amount;
        purchase.paymentStatus = paymentStatusFor(effectiveTotal, purchase.amountPaid);
        await purchase.save({ session });
      }

      if (allocations.length > 0) {
        await PurchasePayment.create(
          allocations.map((alloc) => ({
            tenantId,
            purchaseId: alloc.purchaseId,
            supplierId: supplier._id,
            branchId: purchases.find((p) => p._id.toString() === alloc.purchaseId)!.branchId,
            amount: alloc.amount,
            note: 'Account settlement',
          })),
          { session, ordered: true },
        );
      }

      supplier.dueBalance -= input.amount;
      await supplier.save({ session });
      return supplier;
    });
  },
};
