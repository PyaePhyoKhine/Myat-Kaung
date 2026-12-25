const KEY = "myat_kaung_purchase_draft_v1";

/** Blank lines shown when opening purchase entry with no draft. */
export const PURCHASE_ENTRY_MIN_INITIAL_ROWS = 10;

/** Extra empty lines kept after the last filled line so Enter / typing can continue. */
const TRAILING_EMPTY_BUFFER = 3;

/** Hard cap so localStorage / DOM stay reasonable. */
export const PURCHASE_ENTRY_MAX_ROWS = 2000;

export type RowSnapshot = {
  supplierId: string;
  supplierText: string;
  itemId: string;
  itemName: string;
  unitId: string;
  quantity: string;
  unitPrice: string;
  /** လိုင်းနှုတ် % (0–100); မပါရင် သိမ်းချိန်မှာ 0 သဘောက် */
  discountPercent?: string;
  /** DB သက်မှတ်ချက် ရှိပြီးသား လိုင်း — Save တွင် PATCH သုံးမယ် */
  lineId?: string;
  /** လိုင်းပိုင် အဝယ် — Date ပြင်ရင် ဒီ transaction ကို ရွှေ့မယ် */
  transactionId?: string;
  buyerId: string;
  buyerText: string;
  purchaseDate?: string;
  /** Saved import fingerprint. Prevents posting the same imported line twice. */
  importKey?: string;
};

export type PurchaseDraftV1 = {
  v: 1;
  purchaseDate: string;
  sequence: number;
  rows: RowSnapshot[];
  /** 1-based row number user last နှိပ်/ရိုက်ကွက် (insert အတွက်အသိန်း) */
  focusRow0: number;
};

function rowHasContent(s: RowSnapshot): boolean {
  return Boolean(
    s.lineId ||
      s.transactionId ||
      s.importKey ||
      s.supplierId ||
      s.supplierText.trim() ||
      s.itemId ||
      s.itemName.trim() ||
      s.unitId ||
      s.quantity.trim() ||
      s.unitPrice.trim(),
  );
}

function rowEmpty(s: RowSnapshot): boolean {
  return !rowHasContent(s);
}

/** Drop trailing empty rows only (compact for save / migration). */
function trimTrailingEmpty(rows: RowSnapshot[]): RowSnapshot[] {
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

function padTo(rows: RowSnapshot[], len: number, empty: RowSnapshot): RowSnapshot[] {
  const out = rows.slice(0, len);
  while (out.length < len) out.push({ ...empty });
  return out;
}

const empty: RowSnapshot = {
  supplierId: "",
  supplierText: "",
  itemId: "",
  itemName: "",
  unitId: "",
  quantity: "",
  unitPrice: "",
  discountPercent: "0",
  buyerId: "",
  buyerText: "",
};

/** After load or template apply: keep enough blank rows under the last used line. */
export function expandRowsForEditing(rows: RowSnapshot[], blank?: Partial<RowSnapshot>): RowSnapshot[] {
  let last = -1;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (!rowEmpty(rows[i]!)) {
      last = i;
      break;
    }
  }
  const dataEnd = last + 1;
  let base = rows.slice(0, Math.max(dataEnd, 0));
  if (base.length > PURCHASE_ENTRY_MAX_ROWS) {
    base = base.slice(0, PURCHASE_ENTRY_MAX_ROWS);
  }
  const wantLen = Math.min(
    Math.max(PURCHASE_ENTRY_MIN_INITIAL_ROWS, base.length + TRAILING_EMPTY_BUFFER),
    PURCHASE_ENTRY_MAX_ROWS,
  );
  return padTo(base, wantLen, { ...empty, ...blank });
}

export function loadPurchaseDraft(): PurchaseDraftV1 | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as PurchaseDraftV1;
    if (p?.v !== 1 || typeof p.purchaseDate !== "string" || typeof p.sequence !== "number" || !Array.isArray(p.rows)) {
      return null;
    }
    const expanded = expandRowsForEditing(
      p.rows.map((row) =>
        rowHasContent(row)
          ? { ...row, purchaseDate: row.purchaseDate || p.purchaseDate }
          : { ...row, buyerId: "", buyerText: "", purchaseDate: undefined },
      ),
    );
    const maxIdx = expanded.length - 1;
    const focus =
      typeof p.focusRow0 === "number" && p.focusRow0 >= 0 ? Math.min(p.focusRow0, maxIdx) : 0;
    return { ...p, focusRow0: focus, rows: expanded };
  } catch {
    return null;
  }
}

export function clearPurchaseDraft(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

/** Drop saved rows after the purchase itself was deleted, so Book does not restore them. */
export function forgetPurchaseDraft(match: { lineIds?: string[]; transactionIds?: string[] }): void {
  const draft = loadPurchaseDraft();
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
    clearPurchaseDraft();
    return;
  }
  savePurchaseDraft(draft.purchaseDate, draft.sequence, kept, draft.focusRow0);
}

export function savePurchaseDraft(
  purchaseDate: string,
  sequence: number,
  rows: RowSnapshot[],
  focusRow0: number,
): void {
  try {
    const compact = trimTrailingEmpty(rows);
    const maxIdx = Math.max(0, compact.length - 1);
    const d: PurchaseDraftV1 = {
      v: 1,
      purchaseDate,
      sequence,
      rows: compact,
      focusRow0: compact.length === 0 ? 0 : Math.min(maxIdx, Math.max(0, focusRow0)),
    };
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    // quota / private mode
  }
}
