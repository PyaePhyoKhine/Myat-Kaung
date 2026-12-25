export type LedgerRow = { itemId: string; locationId: string; qty: string };

export type LedgerCheck = {
  ok: boolean;
  expected: number;
  actual: number;
  missing: string[];
  extra: string[];
  mismatch: string[];
};

export function diffLedger(expected: Map<string, LedgerRow>, actual: Map<string, LedgerRow>): LedgerCheck {
  const missing: string[] = [];
  const extra: string[] = [];
  const mismatch: string[] = [];
  for (const [key, row] of expected) {
    const found = actual.get(key);
    if (!found) {
      missing.push(key);
      continue;
    }
    if (found.itemId !== row.itemId || found.locationId !== row.locationId || found.qty !== row.qty) {
      mismatch.push(key);
    }
  }
  for (const key of actual.keys()) {
    if (!expected.has(key)) extra.push(key);
  }
  const cap = (rows: string[]) => (rows.length > 50 ? [...rows.slice(0, 50), `… +${rows.length - 50}`] : rows);
  return {
    ok: missing.length === 0 && extra.length === 0 && mismatch.length === 0,
    expected: expected.size,
    actual: actual.size,
    missing: cap(missing),
    extra: cap(extra),
    mismatch: cap(mismatch),
  };
}
