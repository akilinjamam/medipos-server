import { ApiError } from '../../utils/ApiError';

export interface OpenPurchase {
  id: string;
  /** Still payable on this PO: total net of returns, minus amountPaid. */
  remaining: number;
}

export interface SettlementAllocation {
  purchaseId: string;
  amount: number;
}

/**
 * Splits an account-level supplier payment across the open POs (in the given
 * order — pass them oldest-first) so the per-PO payment ledger stays in sync
 * with the supplier's dueBalance. Any remainder beyond the PO dues is allowed:
 * it settles due that never came from a PO (a supplier's opening balance).
 * Pure — the service wraps this in the supplier/purchase transaction.
 */
export function allocateSettlement(
  amount: number,
  accountDue: number,
  openPurchases: OpenPurchase[],
): SettlementAllocation[] {
  if (amount <= 0) throw ApiError.badRequest('Payment amount must be positive');
  if (amount > accountDue) {
    throw ApiError.badRequest(`Payment exceeds the outstanding due of ${accountDue}`);
  }

  const allocations: SettlementAllocation[] = [];
  let left = amount;
  for (const po of openPurchases) {
    if (left <= 0) break;
    if (po.remaining <= 0) continue;
    const alloc = Math.min(left, po.remaining);
    allocations.push({ purchaseId: po.id, amount: alloc });
    left -= alloc;
  }
  return allocations;
}
