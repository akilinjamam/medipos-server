import { ApiError } from '../../utils/ApiError';
import { PurchasePaymentStatus } from './purchase.model';

export function paymentStatusFor(total: number, paid: number): PurchasePaymentStatus {
  if (paid <= 0) return 'unpaid';
  if (paid >= total) return 'paid';
  return 'partial';
}

export interface PurchasePaymentState {
  totalAmount: number;
  /** Sum of debit notes against this PO — returns reduce what is payable. */
  returnsTotal: number;
  amountPaid: number;
}

export interface PlannedPayment {
  newAmountPaid: number;
  paymentStatus: PurchasePaymentStatus;
}

/**
 * Validates one payment installment against what is still payable on the PO
 * (total net of returns, minus everything already paid). Pure — the service
 * wraps this in the purchase/supplier-ledger transaction.
 */
export function planPurchasePayment(
  state: PurchasePaymentState,
  amount: number,
): PlannedPayment {
  if (amount <= 0) throw ApiError.badRequest('Payment amount must be positive');

  const effectiveTotal = state.totalAmount - state.returnsTotal;
  const remaining = effectiveTotal - state.amountPaid;
  if (amount > remaining) {
    throw ApiError.badRequest(
      remaining > 0
        ? `Payment exceeds the remaining due of ${remaining}`
        : 'This purchase has no remaining due',
    );
  }

  const newAmountPaid = state.amountPaid + amount;
  return { newAmountPaid, paymentStatus: paymentStatusFor(effectiveTotal, newAmountPaid) };
}
