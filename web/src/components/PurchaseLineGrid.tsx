import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Download, History, Upload } from "lucide-react";
import {
  BookGridFlash,
  BookGridShell,
  BookGridTable,
  BookGridToolbar,
  BookGridTotals,
  BookGridWrap,
  BookRowDelete,
} from "./BookGridShell";
import { api } from "../api";
import { BookImportDialog, SaveResultSummary } from "./BookImportDialog";
import { confirmNewParty, forgetDeclinedParty } from "../lib/confirmNewParty";
import { ensureParty } from "../lib/ensureParty";
import { CellAutocomplete } from "./CellAutocomplete";
import {
  acceptedImportExtension,
  isoDateFromApi,
  lineHasWarning,
  forgetSavedImportLines,
  previewFromParsed,
  rememberSavedImportLine,
  type ImportPreviewLine,
  type ImportVoucherHit,
  type SaveRunSummary,
} from "../lib/bookImport";
import { decimalField, lineAmountCents, lineAmountNumber, rescaleUnitPrice, storedBaseQuantityIsZero, sumLineAmountNumbers } from "../lib/decimalText";
import { downloadPurchaseBookWorkbook, parsePurchaseBookWorkbook } from "../lib/entryExcel";
import { unitChoiceLabel } from "../lib/labels";
import { latestPriceForCurrentUnit, voucherPriceAfterEdit, type PurchasePriceHistory } from "../lib/purchasePrice";
import {
  assignPurchaseItem,
  assignSupplier,
  commitRowPurchaseWrite,
  displayLabel,
  draftSupplierText,
  findBestMatch,
  matchSupplierText,
  normalizeText,
  preparePurchaseRow,
  saveAllPurchaseWrite,
  transactionAfterSave,
} from "../lib/purchaseSupplierEdit";
import { dropMissingSavedRows } from "../lib/dropMissingSavedRows";
import { BOOK_ORDER_SAVE_ERROR, hasSavedRowBelow } from "../lib/bookOrderSync";
import { normalizeBuyerRows } from "../lib/bookGrid/buyerRows";
import { isIsoDate, todayIso } from "../lib/bookGrid/dates";
import { makeFocusCell } from "../lib/bookGrid/dom";
import { nextGridCell } from "../lib/bookGrid/keys";
import { handleLineWrapTab } from "../lib/lineTab";
import { ConfirmDialog } from "./ui";
import { findItemMatches } from "../lib/bookGrid/itemMatch";
import { fetchPresentLineIds } from "../lib/bookGrid/present";
import { activeRowAfterDelete, insertRowNear, isLastSavedLine, rowsAfterDelete } from "../lib/bookGrid/rowOps";
import { applySaveResults, saveFailureMessage, toWorkingRows } from "../lib/bookGrid/saveRun";
import { useAppliedTemplate } from "../lib/useAppliedTemplate";
import { useBookDraftAutosave } from "../lib/useBookDraftAutosave";
import { useBookOrderSync } from "../lib/useBookOrderSync";
import { uid } from "../lib/uid";
import {
  clearPurchaseDraft,
  expandRowsForEditing,
  forgetPurchaseDraft,
  loadPurchaseDraft,
  PURCHASE_ENTRY_MAX_ROWS,
  PURCHASE_ENTRY_MIN_INITIAL_ROWS,
  type RowSnapshot,
  savePurchaseDraft,
} from "../lib/purchaseDraft";

type ItemUnit = {
  id: string;
  label: string;
  purchasePrice: string;
  quantityInBase: string;
};
type Item = { id: string; name: string; code?: string; units: ItemUnit[] };
type Party = { id: string; name: string; code?: string };

type Row = {
  key: string;
  supplierId: string;
  supplierText: string;
  itemId: string;
  itemName: string;
  unitId: string;
  quantity: string;
  unitPrice: string;
  /** 0–100 line discount */
  discountPercent: string;
  purchaseDate: string;
  /** သိမ်းပြီးသား purchase_lines.id — ရှိရင် Save/PATCH နဲ့ ပြင်မယ် */
  lineId?: string;
  transactionId?: string;
  buyerId: string;
  buyerText: string;
  importKey?: string;
};

const COLS = 8;

function purchaseRowHasEntry(r: Pick<Row, "supplierId" | "supplierText" | "itemId" | "itemName" | "unitId" | "quantity" | "unitPrice" | "lineId" | "transactionId" | "importKey">): boolean {
  return Boolean(
    r.lineId ||
      r.transactionId ||
      r.importKey ||
      r.supplierId ||
      r.supplierText.trim() ||
      r.itemId ||
      r.itemName.trim() ||
      r.unitId ||
      r.quantity.trim() ||
      r.unitPrice.trim(),
  );
}

function lineAmountPreview(qty: string, price: string, discountPct: string): number {
  return lineAmountNumber(qty, price, discountPct) ?? 0;
}

function newRow(
  defaultSupplierId: string,
  defaultItemId: string,
  defaultUnitId: string,
  defaultPrice: string,
): Row {
  return {
    key: uid("prow"),
    supplierId: defaultSupplierId,
    supplierText: "",
    itemId: defaultItemId,
    itemName: "",
    unitId: defaultUnitId,
    quantity: "",
    unitPrice: defaultPrice,
    discountPercent: "0",
    purchaseDate: todayIso(),
    buyerId: "",
    buyerText: "",
  };
}

function rowToSnapshot(r: Row): RowSnapshot {
  const snap: RowSnapshot = {
    supplierId: r.supplierId,
    supplierText: r.supplierText,
    itemId: r.itemId,
    itemName: r.itemName,
    unitId: r.unitId,
    quantity: r.quantity,
    unitPrice: r.unitPrice,
    discountPercent: r.discountPercent.trim() === "" ? "0" : r.discountPercent,
    purchaseDate: r.purchaseDate,
    buyerId: r.buyerId,
    buyerText: r.buyerText,
  };
  if (r.lineId) snap.lineId = r.lineId;
  if (r.transactionId) snap.transactionId = r.transactionId;
  if (r.importKey) snap.importKey = r.importKey;
  return snap;
}

function snapshotToRow(s: RowSnapshot): Row {
  const dp = s.discountPercent;
  return {
    key: uid("prow"),
    supplierId: s.supplierId,
    supplierText: s.supplierText,
    itemId: s.itemId,
    itemName: s.itemName,
    unitId: s.unitId,
    quantity: s.quantity,
    unitPrice: s.unitPrice,
    discountPercent: dp != null && String(dp).trim() !== "" ? String(dp) : "0",
    purchaseDate: s.purchaseDate || todayIso(),
    lineId: s.lineId,
    transactionId: s.transactionId,
    buyerId: s.buyerId,
    buyerText: s.buyerText,
    importKey: s.importKey,
  };
}

function emptyRow(): Row {
  return newRow("", "", "", "");
}

const focusCell = makeFocusCell("data-pgrid-row", "data-pgrid-col");

type Props = {
  items: Item[];
  suppliers: Party[];
  buyers: Party[];
  purchaseDate: string;
  sequence: number;
  locationId?: string;
  currentBuyer?: { id: string; name: string } | null;
  templateRows?: Array<{
    supplierId: string;
    itemId: string;
    unitId: string;
    quantity: string;
    unitPrice: string;
    discountPercent?: string;
    purchaseDate?: string;
    buyerId: string;
    buyerName?: string;
    lineId?: string;
    transactionId?: string;
  }> | null;
  onCommitted: (savedCount: number) => void;
  onError: (msg: string | null) => void;
  notice?: string | null;
  bannerError?: string | null;
  onSupplierCreated?: (supplier: Party) => void;
};

type RowField =
  | "supplierId"
  | "itemId"
  | "unitId"
  | "quantity"
  | "unitPrice"
  | "discountPercent";

function discountFieldInvalid(r: Row): boolean {
  const raw = String(r.discountPercent ?? "").trim().replace(/,/g, "");
  if (raw === "") return false;
  const d = Number(raw);
  return !Number.isFinite(d) || d < 0 || d > 100;
}

function fieldErrorMessages(r: Row): Partial<Record<RowField, string>> {
  const out: Partial<Record<RowField, string>> = {};
  if (!r.supplierId) out.supplierId = "ဖြန့်ဖြူးရောင်းချသူ ရွေးပါ။";
  if (!r.itemId) out.itemId = "အမျိုးအမည်ရွေးပါ။";
  if (!r.unitId) out.unitId = "ယူနစ်ရွေးပါ။";
  if (!r.quantity.trim()) {
    out.quantity = "ဦးရေဖြည့်ပါ။";
  } else {
    const q = Number(r.quantity);
    if (!Number.isFinite(q) || q <= 0) {
      out.quantity = "ဦးရေက 0 ထက်ကြီးရပါမယ်။";
    }
  }
  if (!r.unitPrice.trim()) {
    out.unitPrice = "ဈေးဖြည့်ပါ။";
  } else {
    const p = Number(r.unitPrice);
    if (!Number.isFinite(p) || p < 0) {
      out.unitPrice = "ဈေးက 0 သို့မဟုတ် 0 ထက်ကြီးရပါမယ်။";
    }
  }
  if (discountFieldInvalid(r)) {
    out.discountPercent = "Discount % ကို 0 မှ 100 အတွင်း ဖြည့်ပါ။";
  }
  return out;
}

function invalidFieldsOfRow(r: Row): RowField[] {
  const out: RowField[] = [];
  if (!r.supplierId) out.push("supplierId");
  if (!r.itemId) out.push("itemId");
  if (!r.unitId) out.push("unitId");
  if (!r.quantity.trim()) out.push("quantity");
  if (!r.unitPrice.trim()) out.push("unitPrice");
  const q = Number(r.quantity);
  const p = Number(r.unitPrice);
  if (r.quantity.trim() && (!Number.isFinite(q) || q <= 0)) out.push("quantity");
  if (r.unitPrice.trim() && (!Number.isFinite(p) || p < 0)) out.push("unitPrice");
  if (discountFieldInvalid(r)) out.push("discountPercent");
  return [...new Set(out)];
}

function validateRow(r: Row, quantityInBase?: string, itemName?: string): string | null {
  if (!r.supplierId) return "ဖြန့်ဖြူးရောင်းချသူ မရွေးရသေးတဲ့ လိုင်း ရှိနေပါတယ်။";
  if (!r.itemId) return "အမျိုးအမည်မရွေးရသေးတဲ့ လိုင်း ရှိနေပါတယ်။";
  if (!r.unitId) return "ယူနစ်မရွေးရသေးတဲ့ လိုင်း ရှိနေပါတယ်။";
  if (!r.quantity.trim()) return "ဦးရေဖြည့်ရန် လိုအပ်ပါတယ်။";
  if (!r.unitPrice.trim()) return "ဈေးဖြည့်ရန် လိုအပ်ပါတယ်။";
  const q = Number(r.quantity);
  const p = Number(r.unitPrice);
  if (!Number.isFinite(q) || q <= 0) return "ဦးရေက 0 ထက်ကြီးသော ဂဏန်း ဖြစ်ရပါမယ်။";
  if (!Number.isFinite(p) || p < 0) return "ဈေးက မှန်ကန်သော ဂဏန်း ဖြစ်ရပါမယ်။";
  if (discountFieldInvalid(r)) return "Discount % ကို 0 မှ 100 အတွင်း ဖြည့်ပါ။";
  const who = itemName?.trim() || "ဒီလိုင်း";
  const cents = lineAmountCents(r.quantity, r.unitPrice, r.discountPercent.trim() || "0");
  if (cents != null && cents <= 0n) {
    return `${who}: ငွေပမာဏ 0.00 ဖြစ်သွားသည်။ ဈေး 0၊ လျှော့ဈေး 100% သို့မဟုတ် အလွန်သေးသော တန်ဖိုးကို မသိမ်းပါ။`;
  }
  if (quantityInBase && storedBaseQuantityIsZero(r.quantity, quantityInBase)) {
    return `${who}: ယူနစ်ပြောင်းပြီး အခြေခံအရေအတွက်သည် ဒသမ ၆ လုံးတွင် 0 ဖြစ်သွားသည်။ ဒီအရေအတွက်ကို မသိမ်းနိုင်ပါ။`;
  }
  return null;
}

function rowUnit(items: Item[], r: Row): { quantityInBase?: string; name?: string } {
  const item = items.find((row) => row.id === r.itemId);
  return {
    quantityInBase: item?.units.find((unit) => unit.id === r.unitId)?.quantityInBase,
    name: item?.name,
  };
}

export function PurchaseLineGrid({
  items,
  suppliers,
  buyers,
  purchaseDate,
  sequence,
  locationId = "",
  currentBuyer = null,
  templateRows,
  onCommitted,
  onError,
  onSupplierCreated,
  notice = null,
  bannerError = null,
}: Props) {
  const defaults = useMemo(
    () => ({ itemId: "", unitId: "", price: "" }),
    [],
  );

  const [rows, setRows] = useState<Row[]>(() => {
    const d = loadPurchaseDraft();
    if (d?.rows?.length) {
      return d.rows.map(snapshotToRow);
    }
    return Array.from({ length: PURCHASE_ENTRY_MIN_INITIAL_ROWS }, () =>
      newRow("", defaults.itemId, defaults.unitId, defaults.price),
    );
  });
  const [activeRow, setActiveRow] = useState(() => loadPurchaseDraft()?.focusRow0 ?? 0);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [importWarningCount, setImportWarningCount] = useState(0);
  const [saveSummary, setSaveSummary] = useState<SaveRunSummary | null>(null);
  const [preview, setPreview] = useState<{
    fileName: string;
    fileError: string | null;
    lines: ImportPreviewLine[];
    overflow: number;
    fileAlreadySaved: boolean;
    vouchers: ImportVoucherHit[];
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [rowBusy, setRowBusy] = useState<number | null>(null);
  const [invalidByRow, setInvalidByRow] = useState<Record<number, RowField[]>>({});
  const [itemChoices, setItemChoices] = useState<{ row: number; options: Item[] } | null>(null);
  const meRef = useRef(currentBuyer);
  meRef.current = currentBuyer;
  const pageDateRef = useRef(purchaseDate);
  pageDateRef.current = purchaseDate;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const priceEdited = useRef<Set<string>>(new Set());
  const savedLineKeys = useRef<Set<string>>(new Set());
  /** lineId -> the write the server last confirmed. A saved row that still matches is not sent again. */
  const confirmedWrites = useRef(new Map<string, string>());
  const { markDirty, flush: flushBookOrder } = useBookOrderSync({
    endpoint: "/api/purchases/book-order",
    sequence,
    dateField: "purchaseDate",
  });
  const importedLineKeys = useRef<Set<string>>(new Set());
  const fillEpoch = useRef<Record<string, number>>({});
  const supplierFillEpoch = useRef<Record<string, number>>({});
  const supplierPriced = useRef<Set<string>>(new Set());
  const autoFilledPrice = useRef<Record<string, string>>({});
  const rowUnits = useRef<Record<string, { itemId: string; unitId: string }>>({});
  const [historyOpenKey, setHistoryOpenKey] = useState<string | null>(null);
  const historyOpenKeyRef = useRef<string | null>(null);
  historyOpenKeyRef.current = historyOpenKey;
  const [historyState, setHistoryState] = useState<
    (PurchasePriceHistory & { rowKey: string; itemId: string; unitId: string; loading: boolean; error: string | null }) | null
  >(null);
  const suppliersRef = useRef(suppliers);
  suppliersRef.current = suppliers;
  const freshRow = useCallback((): Row => {
    const me = meRef.current;
    const pageDate = isIsoDate(pageDateRef.current) ? pageDateRef.current : todayIso();
    return { ...emptyRow(), purchaseDate: pageDate, buyerId: me?.id ?? "", buyerText: me?.name ?? "" };
  }, []);

  useEffect(() => {
    for (const row of rowsRef.current) {
      if (row.lineId) savedLineKeys.current.add(row.key);
      if (row.importKey) importedLineKeys.current.add(row.key);
    }
  }, []);

  useEffect(() => {
    const map: Record<string, { itemId: string; unitId: string }> = {};
    for (const row of rows) map[row.key] = { itemId: row.itemId, unitId: row.unitId };
    rowUnits.current = map;
  }, [rows]);

  useEffect(() => {
    const ids = [...new Set(rows.flatMap((row) => (row.lineId ? [row.lineId] : [])))];
    const checkedIds = new Set(ids);
    if (ids.length === 0) return;
    let cancelled = false;
    void (async () => {
      const keep = await fetchPresentLineIds("/api/purchases/lines/present", ids);
      if (cancelled) return;
      setRows((prev) => {
        const next = dropMissingSavedRows(prev, checkedIds, keep);
        if (next.length === prev.length) return prev;
        const me = meRef.current;
        const pageDate = isIsoDate(pageDateRef.current) ? pageDateRef.current : todayIso();
        const placed = expandRowsForEditing(next.map(rowToSnapshot), {
          purchaseDate: pageDate,
          buyerId: me?.id ?? "",
          buyerText: me?.name ?? "",
        }).map(snapshotToRow);
        for (const row of placed) {
          if (row.lineId) savedLineKeys.current.add(row.key);
          if (row.importKey) importedLineKeys.current.add(row.key);
        }
        return placed;
      });
    })().catch(() => {
      // Keep the local draft if the server check cannot run.
    });
    return () => {
      cancelled = true;
    };
    // Saved lines are checked once when Book opens. Later edits stay in this session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useBookDraftAutosave({
    rows,
    date: purchaseDate,
    sequence,
    activeRow,
    save: (date, sequence, rows, activeRow) => {
      savePurchaseDraft(date, sequence, rows.map(rowToSnapshot), activeRow);
    },
  });

  useEffect(() => {
    if (!currentBuyer) return;
    const blankDate = isIsoDate(purchaseDate) ? purchaseDate : todayIso();
    setRows((prev) =>
      normalizeBuyerRows(prev, {
        currentBuyer,
        buyers,
        blankDate,
        dateKey: "purchaseDate",
        hasEntry: purchaseRowHasEntry,
      }),
    );
  }, [currentBuyer, buyers, templateRows, purchaseDate]);

  useAppliedTemplate(templateRows, (templateRows) => {
    const getSupplier = (id: string) => suppliers.find((x) => x.id === id);
    const getItem = (id: string) => items.find((x) => x.id === id);
    const getBuyer = (id: string) => buyers.find((x) => x.id === id);
    const loaded = templateRows.map((r) => ({
      key: uid("prow"),
      supplierId: r.supplierId,
      supplierText: displayLabel(getSupplier(r.supplierId) ?? { name: "" }),
      itemId: r.itemId,
      itemName: displayLabel(getItem(r.itemId) ?? { name: "" }),
      unitId: r.unitId,
      quantity: r.quantity,
      unitPrice: r.unitPrice,
      discountPercent: String(r.discountPercent ?? "0"),
      purchaseDate: r.purchaseDate || todayIso(),
      lineId: r.lineId,
      transactionId: r.transactionId,
      buyerId: buyers.length > 0 && r.buyerId && !getBuyer(r.buyerId) ? meRef.current?.id || "" : r.buyerId || meRef.current?.id || "",
      buyerText:
        displayLabel(getBuyer(r.buyerId) ?? { name: "" }) ||
        (buyers.length > 0 && r.buyerId && !getBuyer(r.buyerId) ? meRef.current?.name || r.buyerName || "" : r.buyerName || meRef.current?.name || ""),
    }));
    const snaps = loaded.map(rowToSnapshot);
    const me = meRef.current;
    const pageDate = isIsoDate(pageDateRef.current) ? pageDateRef.current : todayIso();
    const placed = expandRowsForEditing(snaps, {
      purchaseDate: pageDate,
      buyerId: me?.id ?? "",
      buyerText: me?.name ?? "",
    }).map(snapshotToRow);
    savedLineKeys.current = new Set(placed.filter((row) => row.lineId).map((row) => row.key));
    importedLineKeys.current.clear();
    setRows(placed);
    setActiveRow(0);
    onError(null);
  });

  const insertRowBelow = useCallback((afterIndex: number) => {
    setRows((prev) =>
      insertRowNear(prev, afterIndex, "below", PURCHASE_ENTRY_MAX_ROWS, (above) => ({
        key: uid("prow"),
        supplierId: above?.supplierId ?? "",
        supplierText: above?.supplierText ?? "",
        itemId: "",
        itemName: "",
        unitId: "",
        quantity: "",
        unitPrice: "",
        discountPercent: "0",
        purchaseDate: above?.purchaseDate || todayIso(),
        buyerId: above?.buyerId || meRef.current?.id || "",
        buyerText: above?.buyerText || meRef.current?.name || "",
      })),
    );
    const nextRow = afterIndex + 1;
    setActiveRow(nextRow);
    window.requestAnimationFrame(() => focusCell(nextRow, 0));
  }, []);

  const insertRowAbove = useCallback((index: number) => {
    setRows((prev) =>
      insertRowNear(prev, index, "above", PURCHASE_ENTRY_MAX_ROWS, (tpl) => ({
        key: uid("prow"),
        supplierId: tpl?.supplierId ?? "",
        supplierText: tpl?.supplierText ?? "",
        itemId: "",
        itemName: "",
        unitId: "",
        quantity: "",
        unitPrice: "",
        discountPercent: "0",
        purchaseDate: tpl?.purchaseDate || todayIso(),
        buyerId: tpl?.buyerId || meRef.current?.id || "",
        buyerText: tpl?.buyerText || meRef.current?.name || "",
      })),
    );
    setActiveRow(index);
    window.requestAnimationFrame(() => focusCell(index, 0));
  }, []);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const supplierById = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers]);
  const buyerById = useMemo(() => new Map(buyers.map((b) => [b.id, b])), [buyers]);
  const supplierOptions = useMemo(
    () => suppliers.map((s) => ({ id: s.id, label: displayLabel(s) })),
    [suppliers],
  );
  const itemOptions = useMemo(
    () => items.map((i) => ({ id: i.id, label: displayLabel(i) })),
    [items],
  );
  const buyerOptions = useMemo(
    () => buyers.map((b) => ({ id: b.id, label: displayLabel(b) })),
    [buyers],
  );

  const applySupplier = useCallback((idx: number, id: string) => {
    const found = suppliers.find((s) => s.id === id);
    if (!found) return;
    setRows((prev) => {
      const next = [...prev];
      const cur = next[idx];
      if (!cur) return prev;
      next[idx] = assignSupplier(cur, found);
      return next;
    });
  }, [suppliers]);

  const applyBuyer = useCallback((idx: number, id: string) => {
    const found = buyers.find((b) => b.id === id);
    if (!found) return;
    setRows((prev) => {
      const next = [...prev];
      const cur = next[idx];
      if (!cur) return prev;
      next[idx] = { ...cur, buyerId: found.id, buyerText: displayLabel(found) };
      return next;
    });
  }, [buyers]);

  const unitQuantityInBase = useCallback((itemId: string, unitId: string) => {
    return itemsRef.current.find((item) => item.id === itemId)?.units.find((unit) => unit.id === unitId)?.quantityInBase ?? "";
  }, []);

  const loadPriceHistory = useCallback(async (rowKey: string, itemId: string, unitId: string, applyLatest: boolean) => {
    const epoch = applyLatest ? (fillEpoch.current[rowKey] = (fillEpoch.current[rowKey] ?? 0) + 1) : (fillEpoch.current[rowKey] ?? 0);
    setHistoryState((current) => {
      const same = current?.rowKey === rowKey && current.itemId === itemId && current.unitId === unitId;
      return {
        rowKey,
        itemId,
        unitId,
        loading: true,
        error: null,
        latest: same ? current.latest : null,
        changes: same ? current.changes : [],
      };
    });
    try {
      const data = await api<PurchasePriceHistory>(
        `/api/purchases/price-history?itemId=${encodeURIComponent(itemId)}&unitId=${encodeURIComponent(unitId)}`,
      );
      const live = rowUnits.current[rowKey];
      if (!live || live.itemId !== itemId) return;
      if (applyLatest && fillEpoch.current[rowKey] !== epoch) return;
      if (live.unitId === unitId) {
        setHistoryState({ rowKey, itemId, unitId, loading: false, error: null, latest: data.latest, changes: data.changes });
      }
      if (!applyLatest || !data.latest) return;
      if (priceEdited.current.has(rowKey) || savedLineKeys.current.has(rowKey) || importedLineKeys.current.has(rowKey)) return;
      if (supplierPriced.current.has(rowKey)) return;
      setRows((prev) =>
        prev.map((row) => {
          if (row.key !== rowKey || row.itemId !== itemId) return row;
          if (supplierPriced.current.has(rowKey)) return row;
          const price = latestPriceForCurrentUnit({
            requestedItemId: itemId,
            requestedEpoch: epoch,
            latest: data.latest,
            liveItemId: row.itemId,
            liveUnitQuantityInBase: unitQuantityInBase(row.itemId, row.unitId),
            liveEpoch: fillEpoch.current[rowKey] ?? 0,
            priceEdited: priceEdited.current.has(rowKey),
            savedLine: savedLineKeys.current.has(rowKey),
            imported: importedLineKeys.current.has(rowKey),
          });
          if (price == null) return row;
          autoFilledPrice.current[rowKey] = price;
          return { ...row, unitPrice: price };
        }),
      );
    } catch (caught) {
      const live = rowUnits.current[rowKey];
      if (!live || live.itemId !== itemId || live.unitId !== unitId) return;
      if (applyLatest && fillEpoch.current[rowKey] !== epoch) return;
      setHistoryState({
        rowKey,
        itemId,
        unitId,
        loading: false,
        error: caught instanceof Error ? caught.message : "ဈေးမှတ်တမ်း မဖတ်နိုင်ပါ",
        latest: null,
        changes: [],
      });
    }
  }, [unitQuantityInBase]);

  const hydrateLastPurchase = useCallback(async (rowKey: string, itemId: string, supplierId: string) => {
    if (!itemId || !supplierId || !rowKey) return;
    if (priceEdited.current.has(rowKey) || savedLineKeys.current.has(rowKey) || importedLineKeys.current.has(rowKey)) return;
    const epoch = (supplierFillEpoch.current[rowKey] = (supplierFillEpoch.current[rowKey] ?? 0) + 1);
    try {
      const r = await api<{ found: boolean; unitId?: string; unitPrice?: string }>(
        `/api/purchases/last-line?supplierId=${encodeURIComponent(supplierId)}&itemId=${encodeURIComponent(itemId)}`,
      );
      if (supplierFillEpoch.current[rowKey] !== epoch) return;
      if (!r.found || !r.unitPrice) return;
      setRows((prev) => {
        const row = prev.find((entry) => entry.key === rowKey);
        if (!row || row.itemId !== itemId || row.supplierId !== supplierId) return prev;
        if (row.lineId || priceEdited.current.has(row.key) || savedLineKeys.current.has(row.key) || importedLineKeys.current.has(row.key)) return prev;
        const units = itemsRef.current.find((entry) => entry.id === itemId)?.units ?? [];
        const source = units.find((unit) => unit.id === r.unitId);
        const target = row.unitId ? units.find((unit) => unit.id === row.unitId) : undefined;
        const sameUnit = !row.unitId || row.unitId === r.unitId;
        const converted =
          !sameUnit && source && target
            ? rescaleUnitPrice(String(r.unitPrice), source.quantityInBase, target.quantityInBase)
            : null;
        const unitPrice = sameUnit ? String(r.unitPrice) : converted;
        if (!unitPrice) return prev;
        supplierPriced.current.add(row.key);
        autoFilledPrice.current[row.key] = unitPrice;
        return prev.map((entry) =>
          entry.key === rowKey ? { ...entry, unitId: entry.unitId || r.unitId || "", unitPrice } : entry,
        );
      });
    } catch {
      // Keep the typed row if history is unavailable.
    }
  }, []);

  const refillRowPrice = useCallback((rowKey: string, itemId: string, unitId: string, supplierId: string) => {
    if (!rowKey || !itemId || !unitId) return;
    supplierPriced.current.delete(rowKey);
    void loadPriceHistory(rowKey, itemId, unitId, true);
    if (supplierId) void hydrateLastPurchase(rowKey, itemId, supplierId);
  }, [hydrateLastPurchase, loadPriceHistory]);

  const selectSupplierOnRow = useCallback((idx: number, id: string) => {
    const current = rowsRef.current[idx];
    applySupplier(idx, id);
    if (!current || !current.itemId || !current.unitId || current.lineId) return;
    if (priceEdited.current.has(current.key) || savedLineKeys.current.has(current.key) || importedLineKeys.current.has(current.key)) return;
    const p = current.unitPrice;
    if (Number(p) > 0 && autoFilledPrice.current[current.key] !== p) return;
    refillRowPrice(current.key, current.itemId, current.unitId, id);
  }, [applySupplier, refillRowPrice]);

  const applyHistoryPrice = useCallback((rowKey: string, unitPrice: string) => {
    priceEdited.current.add(rowKey);
    delete autoFilledPrice.current[rowKey];
    fillEpoch.current[rowKey] = (fillEpoch.current[rowKey] ?? 0) + 1;
    setRows((prev) => prev.map((row) => (row.key === rowKey ? { ...row, unitPrice } : row)));
  }, []);

  const togglePriceHistory = useCallback((row: Row) => {
    if (!row.itemId || !row.unitId) return;
    if (historyOpenKeyRef.current === row.key) {
      setHistoryOpenKey(null);
      return;
    }
    setHistoryOpenKey(row.key);
    void loadPriceHistory(row.key, row.itemId, row.unitId, false);
  }, [loadPriceHistory]);

  const selectItemOnRow = useCallback((row: Row, item: Item): Row => {
    const changed = item.id !== row.itemId;
    const priced = voucherPriceAfterEdit({
      previous: { itemId: row.itemId, unitId: row.unitId, unitPrice: row.unitPrice },
      patch: { itemId: item.id },
      units: item.units,
    });
    rowUnits.current[row.key] = { itemId: priced.itemId, unitId: priced.unitId };
    if (changed && priced.fillLatest && priced.unitId) {
      priceEdited.current.delete(row.key);
      savedLineKeys.current.delete(row.key);
      importedLineKeys.current.delete(row.key);
      delete autoFilledPrice.current[row.key];
      if (priced.unitPrice) autoFilledPrice.current[row.key] = priced.unitPrice;
      refillRowPrice(row.key, priced.itemId, priced.unitId, row.supplierId);
    }
    if (!changed) return { ...row, itemId: item.id, itemName: displayLabel(item) };
    return assignPurchaseItem(row, {
      itemId: item.id,
      itemName: displayLabel(item),
      unitId: priced.unitId,
      unitPrice: priced.unitPrice,
    });
  }, [refillRowPrice]);

  const updateRow = useCallback((idx: number, patch: Partial<Row>) => {
    const current = rowsRef.current[idx];
    const pricePatch = patch.itemId != null || patch.unitId != null || patch.unitPrice != null;
    const itemChanged = Boolean(current && patch.itemId != null && patch.itemId !== current.itemId);
    const unitChanged = Boolean(current && patch.unitId != null && patch.unitId !== current.unitId && !itemChanged);
    if (current && pricePatch) {
      const nextItemId = itemChanged ? patch.itemId ?? current.itemId : current.itemId;
      const priced = voucherPriceAfterEdit({
        previous: { itemId: current.itemId, unitId: current.unitId, unitPrice: current.unitPrice },
        patch: { itemId: patch.itemId, unitId: patch.unitId, unitPrice: patch.unitPrice },
        units: itemsRef.current.find((item) => item.id === nextItemId)?.units ?? [],
      });
      rowUnits.current[current.key] = { itemId: priced.itemId, unitId: priced.unitId };
      if (itemChanged && priced.fillLatest && priced.unitId) {
        priceEdited.current.delete(current.key);
        savedLineKeys.current.delete(current.key);
        importedLineKeys.current.delete(current.key);
        delete autoFilledPrice.current[current.key];
        if (priced.unitPrice) autoFilledPrice.current[current.key] = priced.unitPrice;
        refillRowPrice(current.key, priced.itemId, priced.unitId, current.supplierId);
      }
    }
    setRows((prev) => {
      const next = [...prev];
      const prevRow = next[idx];
      if (!prevRow) return prev;
      const cur = { ...prevRow, ...patch };
      if (patch.itemId != null || patch.unitId != null || patch.unitPrice != null) {
        const changedItem = patch.itemId != null && patch.itemId !== prevRow.itemId;
        const nextItemId = changedItem ? patch.itemId ?? prevRow.itemId : prevRow.itemId;
        const priced = voucherPriceAfterEdit({
          previous: { itemId: prevRow.itemId, unitId: prevRow.unitId, unitPrice: prevRow.unitPrice },
          patch: { itemId: patch.itemId, unitId: patch.unitId, unitPrice: patch.unitPrice },
          units: itemsRef.current.find((item) => item.id === nextItemId)?.units ?? [],
        });
        cur.itemId = priced.itemId;
        cur.unitId = priced.unitId;
        cur.unitPrice = priced.unitPrice;
        if (changedItem) {
          cur.discountPercent = "0";
          const it = itemsRef.current.find((item) => item.id === priced.itemId);
          if (it) cur.itemName = displayLabel(it);
        }
      }
      next[idx] = cur;
      return next;
    });
    if (unitChanged && current) {
      const live = rowUnits.current[current.key];
      if (historyOpenKeyRef.current === current.key && live?.unitId) void loadPriceHistory(current.key, live.itemId, live.unitId, false);
      else setHistoryState((prev) => (prev?.rowKey === current.key ? null : prev));
    }
  }, [loadPriceHistory, refillRowPrice]);

  const resolveItemName = useCallback(
    (idx: number) => {
      const row = rowsRef.current[idx];
      if (!row) return null;
      const matches = findItemMatches(itemsRef.current, row.itemName);
      if (matches.length === 0) {
        setItemChoices(null);
        return null;
      }
      if (matches.length > 1) {
        setItemChoices({ row: idx, options: matches.slice(0, 8) });
        onError(`Row ${idx + 1}: item တူနေတာရှိပါတယ်။ code ဖြင့်ရွေးပါ။`);
        return null;
      }
      const found = matches[0];
      setItemChoices(null);
      const nextRow = selectItemOnRow(row, found);
      const snapshot = rowsRef.current.slice();
      snapshot[idx] = nextRow;
      rowsRef.current = snapshot;
      setRows((prev) => {
        const next = [...prev];
        const cur = next[idx];
        if (!cur || cur.key !== row.key) return prev;
        next[idx] = nextRow;
        return next;
      });
      return { itemId: found.id, supplierId: row.supplierId };
    },
    [onError, selectItemOnRow],
  );

  const createSupplier = useCallback(
    async (idx: number, name: string, opts?: { explicit?: boolean }) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      try {
        const known = suppliers.find((s) => s.name.trim().toLowerCase() === trimmed.toLowerCase());
        if (!known && !opts?.explicit && !confirmNewParty("suppliers", trimmed)) return;
        const party = known ?? (await ensureParty("suppliers", trimmed));
        if (!known) onSupplierCreated?.(party);
        setRows((prev) => {
          const next = [...prev];
          const cur = next[idx];
          if (!cur) return prev;
          next[idx] = assignSupplier(cur, party);
          return next;
        });
      } catch (e) {
        onError(e instanceof Error ? e.message : "ဖြန့်ဖြူးရောင်းချသူ အသစ်မထည့်နိုင်ပါ");
      }
    },
    [onError, onSupplierCreated, suppliers],
  );

  const resolveSupplierText = useCallback(
    (idx: number, typed?: string) => {
      const row = rowsRef.current[idx];
      if (!row) return;
      const text = typed ?? row.supplierText;
      const preview = matchSupplierText(row, text, suppliersRef.current);
      setRows((prev) => {
        const next = [...prev];
        const cur = next[idx];
        if (!cur) return prev;
        next[idx] = matchSupplierText(cur, text, suppliersRef.current).row;
        return next;
      });
      if (preview.createName) void createSupplier(idx, preview.createName);
    },
    [createSupplier],
  );

  const resolveBuyerText = useCallback(
    (idx: number) => {
      const row = rows[idx];
      if (!row) return;
      const typed = findBestMatch(buyers, row.buyerText);
      const me = meRef.current;
      const found = typed ?? (me && normalizeText(row.buyerText) === normalizeText(me.name) ? me : undefined);
      setRows((prev) => {
        const next = [...prev];
        const cur = next[idx];
        if (!cur) return prev;
        if (!found) {
          next[idx] = { ...cur, buyerId: "" };
          return next;
        }
        next[idx] = { ...cur, buyerId: found.id, buyerText: displayLabel(found) };
        return next;
      });
    },
    [buyers, rows],
  );

  const chooseItem = useCallback(
    (idx: number, item: Item) => {
      const cur = rowsRef.current[idx];
      if (!cur) return;
      const nextRow = selectItemOnRow(cur, item);
      const snapshot = rowsRef.current.slice();
      snapshot[idx] = nextRow;
      rowsRef.current = snapshot;
      setRows((prev) => {
        const next = [...prev];
        const row = next[idx];
        if (!row || row.key !== cur.key) return prev;
        next[idx] = nextRow;
        return next;
      });
      setItemChoices(null);
      onError(null);
    },
    [onError, selectItemOnRow],
  );

  const deleteRow = useCallback(
    async (idx: number) => {
      const r = rows[idx];
      if (!r) return;
      const label = r.itemName.trim() || `Row ${idx + 1}`;
      const lastSaved = isLastSavedLine(rows, r);
      if (
        !confirm(
          lastSaved
            ? `${label} က ဒီအဝယ်ရဲ့ နောက်ဆုံးလိုင်းပါ။ အဝယ်စာရင်း၊ ငွေပေးမှတ်တမ်း၊ စတော့ခ်နဲ့ ဂျာနယ်ပါ ဖျက်ပါမယ်။`
            : `${label} ကို ဖျက်မလား?`,
        )
      ) {
        return;
      }
      setRowBusy(idx);
      onError(null);
      try {
        let transactionDeleted = false;
        if (r.lineId) {
          const result = await api<{ transactionDeleted: boolean; transactionId?: string; lineIds?: string[] }>(
            `/api/purchases/lines/${r.lineId}?purgeIfEmpty=1`,
            { method: "DELETE" },
          );
          transactionDeleted = result.transactionDeleted;
          forgetSavedImportLines(result.lineIds ?? [r.lineId]);
          forgetPurchaseDraft({
            lineIds: result.lineIds ?? [r.lineId],
            transactionIds: result.transactionDeleted && result.transactionId ? [result.transactionId] : [],
          });
        }
        setRows((prev) => rowsAfterDelete(prev, r, idx, transactionDeleted, freshRow));
        setInvalidByRow({});
        setActiveRow((cur) => activeRowAfterDelete(cur, rows.length));
      } catch (e) {
        onError(e instanceof Error ? e.message : "ဖျက်မရပါ");
      } finally {
        setRowBusy(null);
      }
    },
    [freshRow, onError, rows],
  );

  const commitRow = useCallback(
    async (idx: number) => {
      const source = rowsRef.current[idx] ?? rows[idx];
      if (!source) return;
      const r = preparePurchaseRow(source, suppliersRef.current);
      const unit = rowUnit(items, r);
      const validationError = validateRow(r, unit.quantityInBase, unit.name);
      if (validationError) {
        setInvalidByRow((prev) => ({ ...prev, [idx]: invalidFieldsOfRow(r) }));
        onError(`Row ${idx + 1}: ${validationError}`);
        return;
      }
      setInvalidByRow((prev) => {
        const next = { ...prev };
        delete next[idx];
        return next;
      });
      onError(null);
      const snapshot = rowsRef.current;
      const workingRows = toWorkingRows(snapshot, (row) => row.purchaseDate);
      let wrote = false;
      try {
        if (!isIsoDate(r.purchaseDate)) {
          onError(`Row ${idx + 1}: ရက်စွဲ ဖြည့်ပါ။`);
          return;
        }
        const write = commitRowPurchaseWrite(r, { sequence, locationId });
        if (r.lineId) confirmedWrites.current.delete(r.lineId);
        const line = await api<{
          id?: string;
          quantity: string;
          unitPrice: string;
          discountPercent: string;
          transactionId?: string;
        }>(write.path, { method: write.method, json: write.json });
        if (write.method === "PATCH") {
          const transactionId = transactionAfterSave(r.transactionId, line);
          updateRow(idx, {
            supplierId: r.supplierId,
            supplierText: r.supplierText,
            quantity: String(line.quantity),
            unitPrice: String(line.unitPrice),
            discountPercent: String(line.discountPercent ?? 0),
            ...(transactionId ? { transactionId } : {}),
          });
          wrote = true;
        } else {
          const lineId = line.id ?? "";
          workingRows[idx] = { lineId, date: r.purchaseDate };
          if (hasSavedRowBelow(snapshot, idx)) {
            markDirty();
            const key = snapshot[idx]?.key;
            if (key) savedLineKeys.current.add(key);
            updateRow(idx, {
              lineId,
              transactionId: line.transactionId,
              supplierId: r.supplierId,
              supplierText: r.supplierText,
              quantity: String(line.quantity),
              unitPrice: String(line.unitPrice),
              discountPercent: String(line.discountPercent ?? 0),
            });
          } else {
            updateRow(idx, {
              supplierId: "",
              supplierText: "",
              itemId: "",
              itemName: "",
              unitId: "",
              quantity: "",
              unitPrice: "",
              discountPercent: "0",
              buyerId: meRef.current?.id ?? "",
              buyerText: meRef.current?.name ?? "",
            });
          }
          wrote = true;
        }
        onCommitted(1);
      } catch (e) {
        onError(e instanceof Error ? e.message : "Error");
      }
      if (!wrote) return;
      if (await flushBookOrder(workingRows)) onError(BOOK_ORDER_SAVE_ERROR);
    },
    [
      items,
      rows,
      sequence,
      locationId,
      updateRow,
      onCommitted,
      onError,
      flushBookOrder,
    ],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent, row: number, col: number) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void commitRow(row);
        return;
      }
      handleLineWrapTab(e, row, col, {
        lastCol: COLS - 1,
        rowCount: rows.length,
        focus: focusCell,
        appendRow: () => setRows((prev) => [...prev, freshRow()]),
      });
      if (e.defaultPrevented) return;
      const comboOpen = Boolean(document.body.querySelector(".cell-combo__menu"));
      const next = nextGridCell(e.key, e.shiftKey, row, col, {
        lastCol: COLS - 1,
        rowCount: rows.length,
        maxRows: PURCHASE_ENTRY_MAX_ROWS,
        target: e.target,
        comboOpen,
      });
      if (!next) return;
      e.preventDefault();
      if (next.append) {
        setRows((prev) => [...prev, freshRow()]);
        window.requestAnimationFrame(() => focusCell(next.row, next.col));
        return;
      }
      focusCell(next.row, next.col);
    },
    [rows.length, commitRow, freshRow],
  );

  const saveLock = useRef(false);
  const saveAll = useCallback(async () => {
    if (saveLock.current) return;
    saveLock.current = true;
    setSavingAll(true);
    onError(null);
    setItemChoices(null);
    let saved = 0;
    let failed = 0;
    let pending = 0;
    const errors: string[] = [];
    const nextInvalid: Record<number, RowField[]> = {};
    const cleared: number[] = [];
    const kept: Array<{
      idx: number;
      lineId: string;
      fields: Partial<Row>;
    }> = [];
    const patched: Array<{
      idx: number;
      lineId: string;
      fields: Partial<Row>;
    }> = [];
    let stopped = false;
    const liveRows = rowsRef.current;
    const workingRows = toWorkingRows(liveRows, (row) => row.purchaseDate);
    const work = liveRows
      .map((row, idx) => ({ row: preparePurchaseRow(row, suppliersRef.current), idx }))
      .filter(({ row }) => row.supplierId || row.supplierText.trim() || row.itemName.trim() || row.quantity.trim() || row.unitPrice.trim());
    type SavedLine = {
      id: string;
      transactionId?: string;
      quantity?: string | number;
      unitPrice?: string | number;
      discountPercent?: string | number;
    };
    // New lines are sent together after the loop.
    const queue: Array<{ r: Row; idx: number; write: ReturnType<typeof saveAllPurchaseWrite> }> = [];
    const bodyOf = (row: Row) => JSON.stringify(saveAllPurchaseWrite(row, { sequence, locationId }).json);
    const acceptNew = (r: Row, idx: number, savedLine: SavedLine) => {
        workingRows[idx] = { lineId: savedLine.id, date: r.purchaseDate };
        if (r.importKey) rememberSavedImportLine(savedLine.id, r.importKey);
        if (hasSavedRowBelow(liveRows, idx)) {
          markDirty();
          const key = liveRows[idx]?.key;
          if (key) savedLineKeys.current.add(key);
          kept.push({
            idx,
            lineId: savedLine.id,
            fields: {
              supplierId: r.supplierId,
              supplierText: r.supplierText,
              quantity: String(savedLine.quantity ?? r.quantity),
              unitPrice: String(savedLine.unitPrice ?? r.unitPrice),
              discountPercent: String(savedLine.discountPercent ?? r.discountPercent),
              ...(savedLine.transactionId ? { transactionId: savedLine.transactionId } : {}),
            },
          });
          confirmedWrites.current.set(savedLine.id, bodyOf({ ...r, lineId: savedLine.id, ...kept[kept.length - 1]!.fields }));
        } else {
          cleared.push(idx);
        }
    };
    for (let n = 0; n < work.length; n += 1) {
      const { row: r, idx } = work[n]!;
      if (stopped) {
        pending += 1;
        continue;
      }
      const unit = rowUnit(items, r);
      const err = validateRow(r, unit.quantityInBase, unit.name);
      if (err || !isIsoDate(r.purchaseDate)) {
        nextInvalid[idx] = invalidFieldsOfRow(r);
        failed += 1;
        errors.push(`လိုင်း ${idx + 1}: ${err || "ရက်စွဲ ဖြည့်ပါ။"}`);
        continue;
      }
      try {
        const write = saveAllPurchaseWrite(r, { sequence, locationId });
        if (write.method === "POST") {
          queue.push({ r, idx, write });
          continue;
        }
        if (r.lineId) {
          if (confirmedWrites.current.get(r.lineId) === bodyOf(r)) {
            saved += 1;
            patched.push({ idx, lineId: r.lineId, fields: {} });
            continue;
          }
          confirmedWrites.current.delete(r.lineId);
        }
        const savedLine = await api<{
          id: string;
          transactionId?: string;
          quantity?: string | number;
          unitPrice?: string | number;
          discountPercent?: string | number;
        }>(write.path, { method: write.method, json: write.json });
        saved += 1;
        if (write.method === "PATCH" && r.lineId) {
          const transactionId = transactionAfterSave(r.transactionId, savedLine);
          patched.push({
            idx,
            lineId: r.lineId,
            fields: {
              supplierId: r.supplierId,
              supplierText: r.supplierText,
              quantity: String(savedLine.quantity ?? r.quantity),
              unitPrice: String(savedLine.unitPrice ?? r.unitPrice),
              discountPercent: String(savedLine.discountPercent ?? r.discountPercent),
              ...(transactionId ? { transactionId } : {}),
            },
          });
          confirmedWrites.current.set(r.lineId, bodyOf({ ...r, ...patched[patched.length - 1]!.fields }));
          continue;
        }
      } catch (e) {
        failed += 1;
        errors.push(`လိုင်း ${idx + 1}: ${e instanceof Error ? e.message : "Save failed"}`);
        stopped = true;
      }
    }
    if (stopped) {
      pending += queue.length;
    } else if (queue.length > 0) {
      try {
        // One line keeps the single-line endpoint; several commit in one request.
        const results = queue.length === 1
          ? [await api<SavedLine>(queue[0]!.write.path, { method: "POST", json: queue[0]!.write.json })]
          : (await api<{ lines: SavedLine[] }>("/api/purchases/lines/batch", {
              method: "POST",
              json: { lines: queue.map((entry) => entry.write.json) },
              timeoutMs: 180_000,
            })).lines;
        saved += results.length;
        results.forEach((savedLine, i) => acceptNew(queue[i]!.r, queue[i]!.idx, savedLine));
      } catch (e) {
        errors.push(`စာကြောင်းအသစ် မသိမ်းရသေးပါ: ${e instanceof Error ? e.message : "Save failed"}`);
        failed += queue.length;
      }
    }
    if (cleared.length > 0 || patched.length > 0 || kept.length > 0) {
      setRows((prev) => applySaveResults(prev, { patched, kept, cleared }, freshRow));
    }
    setInvalidByRow(nextInvalid);
    const summary: SaveRunSummary = {
      attempted: work.length,
      saved,
      failed,
      pending,
      errors,
      warnings: importWarningCount,
    };
    setSaveSummary(summary);
    if (failed === 0 && pending === 0) setImportWarningCount(0);
    if (saved > 0) onCommitted(saved);
    const orderFailed = await flushBookOrder(workingRows);
    if (errors.length > 0) onError(saveFailureMessage(failed, saved));
    else if (orderFailed) onError(BOOK_ORDER_SAVE_ERROR);
    else onError(null);
    saveLock.current = false;
    setSavingAll(false);
  }, [freshRow, importWarningCount, items, onCommitted, onError, rows, sequence, locationId, flushBookOrder]);

  async function importWorkbook(file: File) {
    setImporting(true);
    setImportMsg(null);
    onError(null);
    try {
      if (!acceptedImportExtension(file.name)) {
        setPreview({
          fileName: file.name,
          fileError: "ဖိုင်အမျိုးအစား မမှန်ပါ။ .xlsx၊ .xls၊ .csv သာ တင်ပါ။",
          lines: [],
          overflow: 0,
          fileAlreadySaved: false,
          vouchers: [],
        });
        return;
      }
      const parsed = parsePurchaseBookWorkbook(await file.arrayBuffer());
      const dates = parsed.rows.map((row) => row.date).filter((date) => isIsoDate(date)).sort();
      let vouchers: ImportVoucherHit[] = [];
      if (dates.length > 0) {
        try {
          const txs = await api<Array<{ entrySource?: string; sequence: number; purchaseDate: unknown; supplier?: { id: string } }>>(
            `/api/purchases/transactions?from=${dates[0]}&to=${dates[dates.length - 1]}`,
          );
          vouchers = txs.map((tx) => ({
            partyId: tx.supplier?.id ?? "",
            date: isoDateFromApi(tx.purchaseDate),
            sequence: tx.sequence,
            entrySource: tx.entrySource ?? "GRID",
          }));
        } catch {
          vouchers = [];
        }
      }
      const built = previewFromParsed(
        "purchase",
        parsed.fileKind,
        parsed.errors,
        parsed.rows.map((row) => ({
          excelRow: row.excelRow ?? 0,
          date: row.date,
          dateRaw: row.dateRaw ?? "",
          party: row.supplier,
          item: row.item,
          quantity: decimalField(row.quantity),
          unit: row.unit,
          unitPrice: decimalField(row.unitPrice),
          discountPercent: decimalField(row.discountPercent),
          buyer: row.buyer,
        })),
        {
          kind: "purchase",
          items,
          parties: suppliers,
          buyers,
          currentBuyer: meRef.current,
          sequence,
          vouchers,
          maxRows: PURCHASE_ENTRY_MAX_ROWS,
        },
      );
      setPreview({ fileName: file.name, vouchers, ...built });
    } catch (e) {
      onError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function applyPreview(mode: "append" | "replace", lines: ImportPreviewLine[]) {
    const known = [...suppliers];
    const next: Row[] = [];
    for (const line of lines) {
      let supplierId = line.partyId;
      let supplierText = line.party;
      if (line.partyIsNew) {
        const created = await ensureParty("suppliers", line.party.trim());
        supplierId = created.id;
        supplierText = displayLabel(created);
        if (!known.some((row) => row.id === created.id)) {
          known.push(created);
          onSupplierCreated?.(created);
        }
      } else {
        const found = known.find((row) => row.id === supplierId);
        if (found) supplierText = displayLabel(found);
      }
      const item = items.find((row) => row.id === line.itemId);
      next.push({
        key: uid("prow"),
        supplierId,
        supplierText,
        itemId: line.itemId,
        itemName: item ? displayLabel(item) : line.item,
        unitId: line.unitId,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discountPercent: line.discountPercent || "0",
        purchaseDate: line.date,
        buyerId: line.buyerId,
        buyerText: line.buyerLabel || line.buyer,
        importKey: line.fingerprint,
      });
    }
    const snapshots = next.map(rowToSnapshot);
    const lockImported = (placed: Row[]) => {
      for (const row of placed) {
        if (row.importKey) importedLineKeys.current.add(row.key);
        if (row.lineId) savedLineKeys.current.add(row.key);
      }
    };
    if (mode === "replace") {
      const placed = expandRowsForEditing(snapshots).map(snapshotToRow);
      savedLineKeys.current.clear();
      importedLineKeys.current = new Set(placed.filter((row) => row.importKey).map((row) => row.key));
      setRows(placed);
    } else {
      setRows((prev) => {
        const filled = prev.filter((row) => row.supplierId || row.itemName.trim() || row.quantity.trim() || row.unitPrice.trim());
        const placed = expandRowsForEditing([...filled.map(rowToSnapshot), ...snapshots]).map(snapshotToRow);
        lockImported(placed);
        return placed;
      });
    }
    setActiveRow(0);
    setImportWarningCount(lines.filter(lineHasWarning).length);
    setImportMsg(`${next.length.toLocaleString()} လိုင်း ဇယားထဲ ထည့်ထားပါတယ်။ သိမ်းမယ် နှိပ်မှ စာရင်းသွင်းပါတယ်။`);
    setPreview(null);
  }

  function exportWorkbook() {
    const filled = rows.filter((r) => r.supplierId || r.itemName.trim() || r.quantity.trim());
    downloadPurchaseBookWorkbook(
      filled.map((r) => ({
        date: r.purchaseDate,
        supplier: r.supplierText || displayLabel(suppliers.find((s) => s.id === r.supplierId) ?? { name: "" }),
        item: r.itemName || displayLabel(items.find((i) => i.id === r.itemId) ?? { name: "" }),
        quantity: r.quantity.trim(),
        unit: items.find((i) => i.id === r.itemId)?.units.find((u) => u.id === r.unitId)?.label ?? "",
        unitPrice: r.unitPrice.trim(),
        discountPercent: r.discountPercent.trim() || "0",
        buyer: r.buyerText,
      })),
    );
  }

  const importCatalog = useMemo(() => {
    if (!preview) return null;
    return {
      kind: "purchase" as const,
      items,
      parties: suppliers,
      buyers,
      currentBuyer: currentBuyer ?? null,
      sequence,
      vouchers: preview.vouchers,
      maxRows: PURCHASE_ENTRY_MAX_ROWS,
    };
  }, [preview, items, suppliers, buyers, currentBuyer, sequence]);

  const totalAmount = useMemo(
    () => sumLineAmountNumbers(rows.map((r) => ({ quantity: r.quantity, price: r.unitPrice, discount: r.discountPercent }))),
    [rows],
  );
  const grossAmount = useMemo(
    () => sumLineAmountNumbers(rows.map((r) => ({ quantity: r.quantity, price: r.unitPrice }))),
    [rows],
  );
  const unsavedCount = rows.filter(
    (row) => !row.lineId && (row.supplierId || row.itemName.trim() || row.quantity.trim() || row.unitPrice.trim()),
  ).length;
  const discountAmount = Math.round((grossAmount - totalAmount) * 100) / 100;

  return (
    <BookGridShell kind="purchase">
      <BookGridToolbar kind="purchase" activeRow={activeRow}>
        <button type="button" className="btn btn-line" title="ယခုမျဉ်းအပေါ်မှာလိုင်းထပ်ထည့်မည်" onClick={() => insertRowAbove(activeRow)}>
          <ArrowUp size={15} aria-hidden />
          အပေါ်
        </button>
        <button type="button" className="btn btn-line" title="ယခုမျဉ်းအောက်မှာလိုင်းထပ်ထည့်မည်" onClick={() => insertRowBelow(activeRow)}>
          <ArrowDown size={15} aria-hidden />
          အောက်
        </button>
        <button type="button" className="btn btn-export" title="Excel ဖိုင်အဖြစ် ထုတ်မယ်" onClick={exportWorkbook}>
          <Upload size={15} aria-hidden />
          Excel ထုတ်
        </button>
        <button type="button" className="btn btn-export" title="Excel ဖိုင်ကနေ ဘောက်ချာထဲ သွင်းမယ်" disabled={importing} onClick={() => fileRef.current?.click()}>
          <Download size={15} aria-hidden />
          {importing ? "သွင်းနေသည်…" : "Excel သွင်း"}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void importWorkbook(file);
          }}
        />
        <ConfirmDialog
          open={cancelOpen}
          title="မသိမ်းရသေးသော စာအုပ်ကို ပယ်ဖျက်မည်"
          body="ဤစာမျက်နှာရှိ မသိမ်းရသေးသော အတန်းများနှင့် ယာယီမူကြမ်းကိုသာ ရှင်းမည်။ သိမ်းပြီးသား စာရင်းကို မထိပါ။"
          confirmLabel="ပယ်ဖျက်မည်"
          tone="danger"
          onClose={() => setCancelOpen(false)}
          onConfirm={() => {
            clearPurchaseDraft();
            savedLineKeys.current.clear();
            importedLineKeys.current.clear();
            priceEdited.current.clear();
            setHistoryOpenKey(null);
            const fresh = Array.from({ length: PURCHASE_ENTRY_MIN_INITIAL_ROWS }, () => freshRow());
            setRows(fresh);
            setActiveRow(0);
            savePurchaseDraft(purchaseDate, sequence, fresh.map(rowToSnapshot), 0);
            setCancelOpen(false);
          }}
        />
        {currentBuyer && (
          <button
            type="button"
            className="btn btn-line"
            onClick={() => updateRow(activeRow, { buyerId: currentBuyer.id, buyerText: currentBuyer.name })}
          >
            ဒီလိုင်းကို {currentBuyer.name}
          </button>
        )}
      </BookGridToolbar>
      {importMsg && <BookGridFlash>{importMsg}</BookGridFlash>}
      <SaveResultSummary summary={saveSummary} />
      {itemChoices && (
        <div className="card book-choice">
          <div className="book-choice__head">
            <span className="muted">
              အတန်း {itemChoices.row + 1}: အမျိုးအမည် တူနေပါတယ်၊ အောက်က ရွေးစရာ တစ်ခုရွေးပါ။
            </span>
            <button type="button" className="btn btn-ghost" onClick={() => setItemChoices(null)}>
              ပိတ်မည်
            </button>
          </div>
          <div className="book-choice__opts">
            {itemChoices.options.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className="btn btn-ghost"
                onClick={() => chooseItem(itemChoices.row, opt)}
              >
                {displayLabel(opt)}
              </button>
            ))}
          </div>
        </div>
      )}
      <BookGridWrap kind="purchase">
        <BookGridTable>
          <colgroup>
            <col className="w-party" />
            <col className="w-item" />
            <col className="w-qty" />
            <col className="w-unit" />
            <col className="w-price" />
            <col className="w-disc" />
            <col className="w-money" />
            <col className="w-buyer" />
            <col className="w-date" />
            <col className="w-actions-sm" />
          </colgroup>
          <thead>
            <tr>
              <th>ဖြန့်ဖြူးရောင်းချသူ</th>
              <th>အမျိုးအမည်</th>
              <th className="num">ဦးရေ</th>
              <th>ယူနစ်</th>
              <th className="num">ယူနစ်ဈေး</th>
              <th className="num">နှုတ် %</th>
              <th className="num">ကျသင့်ငွေ</th>
              <th title="ရောင်းပေးသူ/ဝယ်ပေးသူ">ရောင်းပေးသူ/ဝယ်ပေးသူ</th>
              <th>ရက်စွဲ</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, ri) => {
              const it = itemById.get(r.itemId);
              const fieldErrors = fieldErrorMessages(r);
              const amt = lineAmountPreview(r.quantity, r.unitPrice, r.discountPercent);
              return (
                <tr key={r.key} className={historyOpenKey === r.key ? "price-history-open" : undefined} onFocusCapture={() => setActiveRow(ri)}>
                  <td>
                    <CellAutocomplete
                      requireIntentToEnter
                      openOnTypeOnly
                      row={ri}
                      col={0}
                      value={r.supplierText || displayLabel(supplierById.get(r.supplierId) ?? { name: "" })}
                      options={supplierOptions}
                      className={invalidByRow[ri]?.includes("supplierId") ? "cell-invalid" : undefined}
                      title={invalidByRow[ri]?.includes("supplierId") ? fieldErrors.supplierId : undefined}
                      placeholder="ဖြန့်ဖြူးရောင်းချသူ..."
                      onChange={(value) => {
                        forgetDeclinedParty();
                        setRows((prev) => {
                          const next = [...prev];
                          const cur = next[ri];
                          if (!cur) return prev;
                          next[ri] = draftSupplierText(cur, value);
                          return next;
                        });
                      }}
                      onSelect={(opt) => selectSupplierOnRow(ri, opt.id)}
                      onCreate={(name) => {
                        void createSupplier(ri, name, { explicit: true });
                      }}
                      onBlur={(typed) => resolveSupplierText(ri, typed)}
                      onGridKeyDown={(e) => {
                        if (e.key === "Enter") resolveSupplierText(ri);
                        onKeyDown(e, ri, 0);
                      }}
                    />
                  </td>
                  <td>
                    <CellAutocomplete
                      requireIntentToEnter
                      openOnTypeOnly
                      row={ri}
                      col={1}
                      value={r.itemName}
                      options={itemOptions}
                      className={invalidByRow[ri]?.includes("itemId") ? "cell-invalid" : undefined}
                      title={invalidByRow[ri]?.includes("itemId") ? fieldErrors.itemId : undefined}
                      placeholder="အမျိုးအမည်..."
                      onChange={(value) => updateRow(ri, { itemName: value })}
                      onSelect={(opt) => {
                        const item = itemById.get(opt.id);
                        if (item) chooseItem(ri, item);
                      }}
                      onBlur={() => {
                        resolveItemName(ri);
                      }}
                      onGridKeyDown={(e) => {
                        if (e.key === "Enter") resolveItemName(ri);
                        onKeyDown(e, ri, 1);
                      }}
                    />
                  </td>
                  <td className="num">
                    <input
                      data-pgrid-row={ri}
                      data-pgrid-col={2}
                      value={r.quantity}
                      className={invalidByRow[ri]?.includes("quantity") ? "cell-invalid" : undefined}
                      title={invalidByRow[ri]?.includes("quantity") ? fieldErrors.quantity : undefined}
                      onChange={(e) => updateRow(ri, { quantity: e.target.value })}
                      onKeyDown={(e) => onKeyDown(e, ri, 2)}
                    />
                  </td>
                  <td>
                    <CellAutocomplete
                      requireIntentToEnter
                      openOnTypeOnly
                      row={ri}
                      col={3}
                      readOnly={!it}
                      value={
                        it?.units.find((u) => u.id === r.unitId)
                          ? unitChoiceLabel(it.units.find((u) => u.id === r.unitId)!, it.units)
                          : ""
                      }
                      options={(it?.units ?? []).map((u) => ({
                        id: u.id,
                        label: unitChoiceLabel(u, it?.units),
                      }))}
                      className={invalidByRow[ri]?.includes("unitId") ? "cell-invalid" : undefined}
                      title={invalidByRow[ri]?.includes("unitId") ? fieldErrors.unitId : undefined}
                      placeholder="ယူနစ်..."
                      onChange={() => undefined}
                      onSelect={(opt) => updateRow(ri, { unitId: opt.id })}
                      onGridKeyDown={(e) => onKeyDown(e, ri, 3)}
                    />
                  </td>
                  <td className="voucher-price-td num">
                    <div className="voucher-price">
                      <input
                        data-pgrid-row={ri}
                        data-pgrid-col={4}
                        value={r.unitPrice}
                        className={invalidByRow[ri]?.includes("unitPrice") ? "cell-invalid" : undefined}
                        title={invalidByRow[ri]?.includes("unitPrice") ? fieldErrors.unitPrice : undefined}
                        onChange={(e) => {
                          priceEdited.current.add(r.key);
                          delete autoFilledPrice.current[r.key];
                          updateRow(ri, { unitPrice: e.target.value });
                        }}
                        onKeyDown={(e) => onKeyDown(e, ri, 4)}
                      />
                      <button
                        type="button"
                        className="btn btn-ghost book-row-icon"
                        aria-expanded={historyOpenKey === r.key}
                        aria-label={historyOpenKey === r.key ? "ပိတ်" : "မှတ်တမ်း"}
                        title={historyOpenKey === r.key ? "ပိတ်" : "မှတ်တမ်း"}
                        disabled={!r.itemId || !r.unitId}
                        onClick={() => togglePriceHistory(r)}
                      >
                        <History size={16} aria-hidden />
                      </button>
                      {historyOpenKey === r.key && (
                        <div className="price-history-panel" role="region" aria-label="ဈေးမှတ်တမ်း">
                          <header>
                            <strong>ဈေးမှတ်တမ်း</strong>
                            <button type="button" className="btn btn-ghost" onClick={() => setHistoryOpenKey(null)}>
                              ပိတ်မည်
                            </button>
                          </header>
                          <p className="muted">နောက်ဆုံး ဈေးပြောင်း ၅ ခု။ တူသောဈေးကို ထပ်မပြပါ။</p>
                          {historyState?.rowKey === r.key && historyState.itemId === r.itemId && historyState.unitId === r.unitId && historyState.loading ? (
                            <p className="muted">ဖတ်နေသည်...</p>
                          ) : null}
                          {historyState?.rowKey === r.key && historyState.itemId === r.itemId && historyState.unitId === r.unitId && historyState.error ? (
                            <p className="status-error">{historyState.error}</p>
                          ) : null}
                          {historyState?.rowKey === r.key &&
                          historyState.itemId === r.itemId &&
                          historyState.unitId === r.unitId &&
                          !historyState.loading &&
                          !historyState.error &&
                          historyState.changes.length === 0 ? (
                            <p className="muted">ဈေးပြောင်းမှတ်တမ်း မရှိသေးပါ။</p>
                          ) : null}
                          {historyState?.rowKey === r.key &&
                          historyState.itemId === r.itemId &&
                          historyState.unitId === r.unitId &&
                          historyState.changes.length > 0 ? (
                            <>
                              <div className="price-history-head">
                                <span>ရက်စွဲ</span>
                                <span>ဈေး</span>
                                <span>ဖြန့်ဖြူးရောင်းချသူ</span>
                              </div>
                              <ul className="price-history-list">
                                {historyState.changes.map((point) => (
                                  <li key={point.lineId}>
                                    <button type="button" onClick={() => applyHistoryPrice(r.key, point.unitPrice)}>
                                      <span>{point.purchaseDate}</span>
                                      <span>{point.unitPrice}</span>
                                      <span>{point.supplierName}</span>
                                    </button>
                                    {point.sourceUnitId !== r.unitId ? (
                                      <p className="muted">
                                        မူရင်း {point.sourceUnitPrice} / {point.sourceUnitLabel}
                                      </p>
                                    ) : null}
                                  </li>
                                ))}
                              </ul>
                            </>
                          ) : null}
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="num">
                    <input
                      data-pgrid-row={ri}
                      data-pgrid-col={5}
                      value={r.discountPercent}
                      className={invalidByRow[ri]?.includes("discountPercent") ? "cell-invalid" : undefined}
                      title={
                        invalidByRow[ri]?.includes("discountPercent")
                          ? fieldErrors.discountPercent
                          : undefined
                      }
                      onChange={(e) => updateRow(ri, { discountPercent: e.target.value })}
                      onKeyDown={(e) => onKeyDown(e, ri, 5)}
                      placeholder="0"
                    />
                  </td>
                  <td className="num">
                    <div className="amount-cell">{amt.toLocaleString()}</div>
                  </td>
                  <td>
                    <CellAutocomplete
                      requireIntentToEnter
                      openOnTypeOnly
                      row={ri}
                      col={6}
                      value={r.buyerText || displayLabel(buyerById.get(r.buyerId) ?? { name: "" })}
                      options={buyerOptions}
                      placeholder="ရောင်းပေးသူ..."
                      onChange={(value) => updateRow(ri, { buyerText: value, buyerId: "" })}
                      onSelect={(opt) => applyBuyer(ri, opt.id)}
                      onBlur={() => resolveBuyerText(ri)}
                      onGridKeyDown={(e) => {
                        if (e.key === "Enter") resolveBuyerText(ri);
                        onKeyDown(e, ri, 6);
                      }}
                    />
                  </td>
                  <td>
                    <input
                      type="date"
                      data-pgrid-row={ri}
                      data-pgrid-col={7}
                      value={r.purchaseDate}
                      onChange={(e) => updateRow(ri, { purchaseDate: e.target.value })}
                      onKeyDown={(e) => onKeyDown(e, ri, 7)}
                    />
                  </td>
                  <td className="book-actions">
                    <BookRowDelete disabled={rowBusy === ri || savingAll} onClick={() => void deleteRow(ri)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </BookGridTable>
      </BookGridWrap>
      <BookGridTotals
        onCancel={() => setCancelOpen(true)}
        cancelDisabled={savingAll}
        onSave={() => void saveAll()}
        saveDisabled={savingAll}
        saving={savingAll}
      >
        <span>စုစုပေါင်း {grossAmount.toLocaleString()}</span>
        <span>လျှော့ဈေး {discountAmount.toLocaleString()}</span>
        <strong>ပေးရန် {totalAmount.toLocaleString()}</strong>
        <span>မသိမ်းရသေး {unsavedCount.toLocaleString()} လိုင်း</span>
        {notice ? <span className="status-ok" title={notice}>{notice}</span> : null}
        {bannerError ? <span className="status-error" title={bannerError}>{bannerError}</span> : null}
      </BookGridTotals>
      {preview && importCatalog && (
        <BookImportDialog
          catalog={importCatalog}
          fileName={preview.fileName}
          fileError={preview.fileError}
          initialLines={preview.lines}
          overflow={preview.overflow}
          fileAlreadySaved={preview.fileAlreadySaved}
          unsavedCount={rows.filter((row) => !row.lineId && (row.supplierId || row.itemName.trim() || row.quantity.trim() || row.unitPrice.trim())).length}
          occupiedRows={rows.filter((row) => row.supplierId || row.itemName.trim() || row.quantity.trim() || row.unitPrice.trim()).length}
          onCancel={() => setPreview(null)}
          onApply={applyPreview}
        />
      )}
    </BookGridShell>
  );
}
