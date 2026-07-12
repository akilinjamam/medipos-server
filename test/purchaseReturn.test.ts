import { describe, expect, it } from 'vitest';
import { planPurchaseReturn } from '../src/modules/purchases/purchaseReturn.logic';
import { ApiError } from '../src/utils/ApiError';

const P1 = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const P2 = 'bbbbbbbbbbbbbbbbbbbbbbbb';

const purchased = [
  { productId: P1, batchNo: 'NP-01', qty: 100, costPrice: 80 },
  { productId: P2, batchNo: 'SC-07', qty: 20, costPrice: 150 },
];

describe('planPurchaseReturn', () => {
  it('prices the return from the PO cost snapshot', () => {
    const plan = planPurchaseReturn(purchased, [], [{ productId: P1, batchNo: 'NP-01', qty: 10 }]);
    expect(plan.items).toEqual([{ productId: P1, batchNo: 'NP-01', qty: 10, costPrice: 80 }]);
    expect(plan.totalAmount).toBe(800);
  });

  it('sums multiple lines', () => {
    const plan = planPurchaseReturn(purchased, [], [
      { productId: P1, batchNo: 'NP-01', qty: 5 },
      { productId: P2, batchNo: 'SC-07', qty: 2 },
    ]);
    expect(plan.totalAmount).toBe(5 * 80 + 2 * 150);
  });

  it('merges duplicate requested lines for the same product+batch', () => {
    const plan = planPurchaseReturn(purchased, [], [
      { productId: P1, batchNo: 'NP-01', qty: 3 },
      { productId: P1, batchNo: 'NP-01', qty: 4 },
    ]);
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0].qty).toBe(7);
  });

  it('rejects items that are not on the purchase', () => {
    expect(() =>
      planPurchaseReturn(purchased, [], [{ productId: P1, batchNo: 'UNKNOWN', qty: 1 }]),
    ).toThrowError(ApiError);
    expect(() =>
      planPurchaseReturn(purchased, [], [{ productId: P2, batchNo: 'NP-01', qty: 1 }]),
    ).toThrowError(/not on this purchase/);
  });

  it('rejects returning more than was purchased', () => {
    expect(() =>
      planPurchaseReturn(purchased, [], [{ productId: P1, batchNo: 'NP-01', qty: 101 }]),
    ).toThrowError(/Only 100 of batch NP-01/);
  });

  it('caps cumulatively across prior returns', () => {
    const prior = [
      { productId: P1, batchNo: 'NP-01', qty: 60 },
      { productId: P1, batchNo: 'NP-01', qty: 30 },
    ];
    expect(() =>
      planPurchaseReturn(purchased, prior, [{ productId: P1, batchNo: 'NP-01', qty: 11 }]),
    ).toThrowError(/Only 10 of batch NP-01/);

    const plan = planPurchaseReturn(purchased, prior, [
      { productId: P1, batchNo: 'NP-01', qty: 10 },
    ]);
    expect(plan.totalAmount).toBe(800);
  });

  it('rejects duplicate lines that together exceed the purchased qty', () => {
    expect(() =>
      planPurchaseReturn(purchased, [], [
        { productId: P2, batchNo: 'SC-07', qty: 15 },
        { productId: P2, batchNo: 'SC-07', qty: 15 },
      ]),
    ).toThrowError(/Only 20 of batch SC-07/);
  });
});
