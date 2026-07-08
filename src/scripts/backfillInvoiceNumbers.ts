import { connectDatabase, disconnectDatabase } from '../config/db';
import { Sale } from '../modules/sales/sale.model';
import { INVOICE_SEQUENCE, formatInvoiceNo } from '../modules/sales/invoiceNo';
import { nextSequence } from '../db/sequence';
import { withTenant } from '../db/tenantScope.plugin';
import { logger } from '../utils/logger';

/**
 * One-off: assign sequential invoice numbers to sales created before the
 * `invoiceNo` field existed, oldest first so numbers follow chronology. Safe to
 * re-run — sales that already have a number are skipped. Run this promptly
 * after deploying the feature: any new sale finalized first claims the low
 * sequence values, leaving older sales with higher numbers.
 * Run with: npm run backfill:invoice-numbers
 */
async function main(): Promise<void> {
  await connectDatabase();

  // Maintenance script — deliberately cross-tenant (distinct is never auto-scoped).
  const tenantIds = await Sale.distinct('tenantId');

  for (const tenantId of tenantIds) {
    const tid = String(tenantId);
    const sales = await withTenant(
      Sale.find({ invoiceNo: { $exists: false } }).select('_id').sort({ createdAt: 1 }),
      tid,
    );
    if (sales.length === 0) continue;

    for (const sale of sales) {
      const invoiceNo = formatInvoiceNo(await nextSequence(tid, INVOICE_SEQUENCE));
      await withTenant(Sale.updateOne({ _id: sale._id }, { $set: { invoiceNo } }), tid);
    }
    logger.info(`tenant ${tid}: numbered ${sales.length} sale(s)`);
  }

  await disconnectDatabase();
}

main().catch((err) => {
  logger.error('Backfill failed', err);
  process.exit(1);
});
