const KEY = "myat_kaung_sale_draft_v1";

export const SALE_ENTRY_MIN_INITIAL_ROWS = 10;
const TRAILING_EMPTY_BUFFER = 3;
export const SALE_ENTRY_MAX_ROWS = 2000;

export type SaleRowSnapshot = {
  customerId: string;
  customerText: string;
  itemId: string;
  itemName: string;
  unitId: string;
  quantity: string;
  unitPrice: string;
  discountPercent?: string;
  lineId?: string;
  transactionId?: string;
  buyerId: string;
  buyerText: string;
  saleDate?: string;
  /** Saved import fingerprint. Prevents posting the same imported line twice. */
  importKey?: string;
};

export type SaleDraftV1 = {
  v: 1;
  saleDate: string;
  sequence: number;
  rows: SaleRowSnapshot[];
  focusRow0: number;
};

function rowHasContent(s: SaleRowSnapshot): boolean {
  return Boolean(
    s.lineId ||
      s.transactionId ||
      s.importKey ||
      s.customerId ||
      s.customerText.trim() ||
      s.itemId ||
      s.itemName.trim() ||
      s.unitId ||
      s.quantity.trim() ||
      s.unitPrice.trim(),
  );
}

function rowEmpty(s: SaleRowSnapshot): boolean {
  return !rowHasContent(s);
}

function trimTrailingEmpty(rows: SaleRowSnapshot[]): SaleRowSnapshot[] {
  let last = -1;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (!rowEmpty(rows[i]!)) {
      last = i;
      break;
    }
  }
  if (last < 0) return [];
  return rows.slice(0, last + 1);
}

function padTo(rows: SaleRowSnapshot[], len: number, empty: SaleRowSnapshot): SaleRowSnapshot[] {
  const out = rows.slice(0, len);
  while (out.length < len) out.push({ ...empty });
  return out;
}

const empty: SaleRowSnapshot = {
  customerId: "",
  customerText: "",
  itemId: "",
  itemName: "",
  unitId: "",
  quantity: "",
  unitPrice: "",
  buyerId: "",
  buyerText: "",
};

export function expandSaleRowsForEditing(rows: SaleRowSnapshot[], blank?: Partial<SaleRowSnapshot>): SaleRowSnapshot[] {
  let last = -1;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (!rowEmpty(rows[i]!)) {
      last = i;
      break;
    }
  }
  let base = rows.slice(0, Math.max(last + 1, 0));
  if (base.length > SALE_ENTRY_MAX_ROWS) base = base.slice(0, SALE_ENTRY_MAX_ROWS);
  const wantLen = Math.min(
    Math.max(SALE_ENTRY_MIN_INITIAL_ROWS, base.length + TRAILING_EMPTY_BUFFER),
    SALE_ENTRY_MAX_ROWS,
  );
  return padTo(base, wantLen, { ...empty, ...blank });
}

export function loadSaleDraft(): SaleDraftV1 | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as SaleDraftV1;
    if (p?.v !== 1 || typeof p.saleDate !== "string" || typeof p.sequence !== "number" || !Array.isArray(p.rows)) {
      return null;
    }
    const expanded = expandSaleRowsForEditing(
      p.rows.map((row) =>
        rowHasContent(row)
          ? { ...row, saleDate: row.saleDate || p.saleDate }
          : { ...row, buyerId: "", buyerText: "", saleDate: undefined },
      ),
    );
    const maxIdx = expanded.length - 1;
    const focus = typeof p.focusRow0 === "number" && p.focusRow0 >= 0 ? Math.min(p.focusRow0, maxIdx) : 0;
    return { ...p, focusRow0: focus, rows: expanded };
  } catch {
    return null;
  }
}

export function clearSaleDraft(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

/** Drop saved rows after the sale itself was deleted, so Book does not restore them. */
export function forgetSaleDraft(match: { lineIds?: string[]; transactionIds?: string[] }): void {
  const draft = loadSaleDraft();
  if (!draft) return;
  const lineIds = new Set(match.lineIds ?? []);
  const transactionIds = new Set(match.transactionIds ?? []);
  if (lineIds.size === 0 && transactionIds.size === 0) return;
  const kept = draft.rows.filter((row) => {
    if (row.lineId && lineIds.has(row.lineId)) return false;
    if (row.transactionId && transactionIds.has(row.transactionId)) return false;
    return true;
  });
  if (kept.length === draft.rows.length) return;
  if (kept.every(rowEmpty)) {
    clearSaleDraft();
    return;
  }
  saveSaleDraft(draft.saleDate, draft.sequence, kept, draft.focusRow0);
}

export function saveSaleDraft(saleDate: string, sequence: number, rows: SaleRowSnapshot[], focusRow0: number): void {
  try {
    const compact = trimTrailingEmpty(rows);
    const maxIdx = Math.max(0, compact.length - 1);
    const d: SaleDraftV1 = {
      v: 1,
      saleDate,
      sequence,
      rows: compact,
      focusRow0: compact.length === 0 ? 0 : Math.min(maxIdx, Math.max(0, focusRow0)),
    };
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    // quota / private mode
  }
}
