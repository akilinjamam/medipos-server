import { describe, expect, it } from 'vitest';
import { paymentStatusFor, planPurchasePayment } from '../src/modules/purchases/purchasePayment.logic';
import { ApiError } from '../src/utils/ApiError';

describe('paymentStatusFor', () => {
  it('maps paid amounts to a status', () => {
    expect(paymentStatusFor(100, 0)).toBe('unpaid');
    expect(paymentStatusFor(100, 40)).toBe('partial');
    expect(paymentStatusFor(100, 100)).toBe('paid');
    expect(paymentStatusFor(100, 120)).toBe('paid');
  });
});

describe('planPurchasePayment', () => {
  const po = { totalAmount: 50000, returnsTotal: 0, amountPaid: 15000 };

  it('adds an installment and keeps status partial while due remains', () => {
    const plan = planPurchasePayment(po, 20000);
    expect(plan.newAmountPaid).toBe(35000);
    expect(plan.paymentStatus).toBe('partial');
  });

  it('flips to paid when the final installment clears the due', () => {
    const plan = planPurchasePayment({ ...po, amountPaid: 35000 }, 15000);
    expect(plan.newAmountPaid).toBe(50000);
    expect(plan.paymentStatus).toBe('paid');
  });

  it('rejects paying more than the remaining due', () => {
    expect(() => planPurchasePayment(po, 35001)).toThrowError(ApiError);
    expect(() => planPurchasePayment(po, 35001)).toThrowError(/remaining due of 35000/);
  });

  it('rejects zero and negative amounts', () => {
    expect(() => planPurchasePayment(po, 0)).toThrowError(/must be positive/);
    expect(() => planPurchasePayment(po, -5)).toThrowError(/must be positive/);
  });

  it('nets returns out of the payable cap', () => {
    // 50k order, 10k returned → only 40k is payable; 15k already paid → 25k left.
    const withReturn = { totalAmount: 50000, returnsTotal: 10000, amountPaid: 15000 };
    expect(() => planPurchasePayment(withReturn, 25001)).toThrowError(/remaining due of 25000/);

    const plan = planPurchasePayment(withReturn, 25000);
    expect(plan.newAmountPaid).toBe(40000);
    expect(plan.paymentStatus).toBe('paid');
  });

  it('rejects any payment when returns already cover the unpaid balance', () => {
    const overCredited = { totalAmount: 50000, returnsTotal: 40000, amountPaid: 10000 };
    expect(() => planPurchasePayment(overCredited, 1)).toThrowError(/no remaining due/);
  });
});
