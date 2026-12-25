import { displayLabel } from "./itemMatch";

type DateKey = "saleDate" | "purchaseDate";

type BuyerRow<K extends DateKey> = {
  buyerId: string;
  buyerText: string;
  lineId?: string | null;
} & Record<K, string>;

export function normalizeBuyerRows<K extends DateKey, T extends BuyerRow<K>>(
  prev: T[],
  {
    currentBuyer,
    buyers,
    blankDate,
    dateKey,
    hasEntry,
  }: {
    currentBuyer: { id: string; name: string };
    buyers: readonly { id: string; name: string; code?: string }[];
    blankDate: string;
    dateKey: K;
    hasEntry: (row: T) => boolean;
  },
): T[] {
  let changed = false;
  const next = prev.map((row): T => {
    if (!hasEntry(row)) {
      if (row.buyerId === currentBuyer.id && row.buyerText === currentBuyer.name && row[dateKey] === blankDate) return row;
      changed = true;
      return { ...row, buyerId: currentBuyer.id, buyerText: currentBuyer.name, [dateKey]: blankDate } as T;
    }
    if (row.lineId) return row;
    const known = row.buyerId ? buyers.find((b) => b.id === row.buyerId) : undefined;
    if (known) {
      const text = displayLabel(known);
      if (row.buyerText === text) return row;
      changed = true;
      return { ...row, buyerText: text } as T;
    }
    if (buyers.length > 0 && row.buyerId) {
      changed = true;
      return { ...row, buyerId: currentBuyer.id, buyerText: currentBuyer.name } as T;
    }
    if (!row.buyerId && !row.buyerText.trim()) {
      changed = true;
      return { ...row, buyerId: currentBuyer.id, buyerText: currentBuyer.name } as T;
    }
    return row;
  });
  return changed ? next : prev;
}
