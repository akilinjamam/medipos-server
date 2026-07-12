import { describe, expect, it } from 'vitest';
import { allocateSettlement } from '../src/modules/suppliers/supplierSettlement.logic';
import { ApiError } from '../src/utils/ApiError';

describe('allocateSettlement', () => {
  const openPos = [
    { id: 'po1', remaining: 10000 },
    { id: 'po2', remaining: 25000 },
    { id: 'po3', remaining: 5000 },
  ];

  it('fills POs in order, splitting the last one', () => {
    expect(allocateSettlement(30000, 40000, openPos)).toEqual([
      { purchaseId: 'po1', amount: 10000 },
      { purchaseId: 'po2', amount: 20000 },
    ]);
  });

  it('covers every PO exactly when the payment matches the total', () => {
    expect(allocateSettlement(40000, 40000, openPos)).toEqual([
      { purchaseId: 'po1', amount: 10000 },
      { purchaseId: 'po2', amount: 25000 },
      { purchaseId: 'po3', amount: 5000 },
    ]);
  });

  it('skips POs with nothing left to pay', () => {
    const withSettled = [{ id: 'po0', remaining: 0 }, ...openPos];
    expect(allocateSettlement(10000, 40000, withSettled)).toEqual([
      { purchaseId: 'po1', amount: 10000 },
    ]);
  });

  it('allows a remainder beyond the PO dues (opening-balance due)', () => {
    // Account carries 45k due but only 40k is itemized by POs — the extra 5k
    // settles the opening balance and needs no allocation.
    const allocations = allocateSettlement(45000, 45000, openPos);
    expect(allocations.reduce((s, a) => s + a.amount, 0)).toBe(40000);
  });

  it('allocates nothing when there are no open POs', () => {
    expect(allocateSettlement(5000, 5000, [])).toEqual([]);
  });

  it('rejects paying more than the account due', () => {
    expect(() => allocateSettlement(40001, 40000, openPos)).toThrowError(ApiError);
    expect(() => allocateSettlement(40001, 40000, openPos)).toThrowError(/outstanding due of 40000/);
  });

  it('rejects zero and negative amounts', () => {
    expect(() => allocateSettlement(0, 40000, openPos)).toThrowError(/must be positive/);
    expect(() => allocateSettlement(-1, 40000, openPos)).toThrowError(/must be positive/);
  });
});
