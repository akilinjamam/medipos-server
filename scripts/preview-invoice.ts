/* Dev-only: render a sample thermal invoice to eyeball the layout.
   Run: npx tsx scripts/preview-invoice.ts */
import { writeFileSync } from 'node:fs';
import { generateInvoicePdf } from '../src/utils/pdf';

async function main(): Promise<void> {
const buf = await generateInvoicePdf({
  invoiceNo: 'INV-000042',
  date: new Date('2026-07-08T14:33:00Z'),
  tenantName: 'Rahim Pharmacy',
  branding: {
    businessName: 'Rahim Pharmacy',
    addressLine: '12/3 Mirpur Road, Dhaka 1216',
    phone: '+880 1711-123456',
    invoiceFooter: 'Thank you! Medicines are non-returnable after 7 days.',
  } as never,
  customerName: 'Karim Uddin',
  lines: [
    { name: 'Napa Extra 500mg (Paracetamol + Caffeine)', batchNo: 'NPX-2412', qty: 2, unitPrice: 30, discount: 5 },
    { name: 'Seclo 20mg', batchNo: 'SC-0925', qty: 1, unitPrice: 120, discount: 0 },
    { name: 'Monas 10', batchNo: 'MN-1101', qty: 3, unitPrice: 17.5, discount: 0 },
  ],
  totalAmount: 227.5,
  paidAmount: 200,
  dueAmount: 27.5,
  paymentMethod: 'cash',
});

writeFileSync('storage/preview-invoice.pdf', buf);
console.log('wrote storage/preview-invoice.pdf', buf.length, 'bytes');
}

void main();
