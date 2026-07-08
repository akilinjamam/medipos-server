import { describe, expect, it } from 'vitest';
import { formatInvoiceNo } from '../src/modules/sales/invoiceNo';

describe('formatInvoiceNo', () => {
  it('zero-pads to six digits', () => {
    expect(formatInvoiceNo(1)).toBe('INV-000001');
    expect(formatInvoiceNo(42)).toBe('INV-000042');
    expect(formatInvoiceNo(999999)).toBe('INV-999999');
  });

  it('grows past a million without truncating', () => {
    expect(formatInvoiceNo(1234567)).toBe('INV-1234567');
  });
});
