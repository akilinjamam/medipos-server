import { connectDatabase, disconnectDatabase } from '../config/db';
import { Supplier } from '../modules/suppliers/supplier.model';
import { Purchase } from '../modules/purchases/purchase.model';
import { PurchaseReturn } from '../modules/purchases/purchaseReturn.model';
import { logger } from '../utils/logger';

/**
 * One-off repair: recompute every supplier's dueBalance from its received POs
 * (total net of returns, minus amountPaid). Fixes balances that drifted while
 * account-level settle-due and per-PO payments were separate ledgers (before
 * settle-due allocated to POs).
 *
 * CAVEAT: this discards any opening-balance due that was set on the supplier
 * directly (dueBalance at create) — review the dry-run diff before applying.
 *
 * Dry run (prints the diff):  npm run reconcile:supplier-dues
 * Apply the changes:          npm run reconcile:supplier-dues -- --apply
 */
async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  await connectDatabase();

  const suppliers = await Supplier.find();
  let drifted = 0;

  for (const supplier of suppliers) {
    const purchases = await Purchase.find({
      tenantId: supplier.tenantId,
      supplierId: supplier._id,
      status: 'received',
    });
    const returns = await PurchaseReturn.find({
      tenantId: supplier.tenantId,
      supplierId: supplier._id,
    });

    const returnedByPurchase = new Map<string, number>();
    for (const r of returns) {
      const key = r.purchaseId.toString();
      returnedByPurchase.set(key, (returnedByPurchase.get(key) ?? 0) + r.totalAmount);
    }

    const derived = purchases.reduce(
      (sum, p) =>
        sum + p.totalAmount - (returnedByPurchase.get(p._id.toString()) ?? 0) - p.amountPaid,
      0,
    );

    if (derived === supplier.dueBalance) continue;
    drifted++;
    logger.info(
      `${supplier.name} (tenant ${supplier.tenantId}): dueBalance ${supplier.dueBalance} -> ${derived}`,
    );

    if (apply) {
      supplier.dueBalance = derived;
      await supplier.save();
    }
  }

  logger.info(
    drifted === 0
      ? 'All supplier dues already match their purchase ledgers.'
      : `${drifted} supplier(s) drifted — ${apply ? 'fixed' : 'dry run only, re-run with --apply to fix'}.`,
  );

  await disconnectDatabase();
}

main().catch((err) => {
  logger.error('Reconcile failed', err);
  process.exit(1);
});
