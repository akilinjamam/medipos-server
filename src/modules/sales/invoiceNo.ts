/** Counter key for the per-tenant invoice sequence (see `db/sequence.ts`). */
export const INVOICE_SEQUENCE = 'invoiceNo';

/**
 * Customer-facing invoice number from a sequence value: `INV-000042`.
 * Zero-padded to 6 digits; grows past a million without breaking.
 */
export function formatInvoiceNo(seq: number): string {
  return `INV-${String(seq).padStart(6, '0')}`;
}
