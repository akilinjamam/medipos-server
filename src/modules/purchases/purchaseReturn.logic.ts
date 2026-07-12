import { ApiError } from '../../utils/ApiError';

export interface PurchasedLine {
  productId: string;
  batchNo: string;
  qty: number;
  costPrice: number;
}

export interface ReturnLine {
  productId: string;
  batchNo: string;
  qty: number;
}

export interface PlannedReturnItem extends ReturnLine {
  costPrice: number;
}

export interface PlannedReturn {
  items: PlannedReturnItem[];
  totalAmount: number;
}

const lineKey = (l: { productId: string; batchNo: string }) => `${l.productId}:${l.batchNo}`;

/**
 * Validates a requested return against the PO lines and everything already
 * returned, and prices it from the PO's cost snapshot. Pure — the service
 * wraps this in the stock/ledger transaction. Duplicate requested lines for
 * the same product+batch are merged; quantities are capped cumulatively so a
 * line can never be returned beyond what was purchased.
 */
export function planPurchaseReturn(
  purchased: PurchasedLine[],
  alreadyReturned: ReturnLine[],
  requested: ReturnLine[],
): PlannedReturn {
  const purchasedByKey = new Map(purchased.map((l) => [lineKey(l), l]));

  const returnedQty = new Map<string, number>();
  for (const line of alreadyReturned) {
    const key = lineKey(line);
    returnedQty.set(key, (returnedQty.get(key) ?? 0) + line.qty);
  }

  const requestedQty = new Map<string, number>();
  for (const line of requested) {
    const key = lineKey(line);
    requestedQty.set(key, (requestedQty.get(key) ?? 0) + line.qty);
  }

  const items: PlannedReturnItem[] = [];
  let totalAmount = 0;

  for (const [key, qty] of requestedQty) {
    const poLine = purchasedByKey.get(key);
    if (!poLine) {
      const batchNo = key.slice(key.indexOf(':') + 1);
      throw ApiError.badRequest(`Batch ${batchNo} is not on this purchase`);
    }

    const remaining = poLine.qty - (returnedQty.get(key) ?? 0);
    if (qty > remaining) {
      throw ApiError.badRequest(
        `Only ${remaining} of batch ${poLine.batchNo} can still be returned`,
      );
    }

    items.push({
      productId: poLine.productId,
      batchNo: poLine.batchNo,
      qty,
      costPrice: poLine.costPrice,
    });
    totalAmount += qty * poLine.costPrice;
  }

  return { items, totalAmount };
}
