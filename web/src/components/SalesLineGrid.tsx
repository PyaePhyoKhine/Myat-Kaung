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
import { confirmNewParty, forgetDeclinedParty } from "../lib/confirmNewParty";
import { ensureParty } from "../lib/ensureParty";
import { CellAutocomplete } from "./CellAutocomplete";
import { decimalField, lineAmountCents, lineAmountNumber, rescaleUnitPrice, storedBaseQuantityIsZero, sumLineAmountNumbers } from "../lib/decimalText";
import { salePriceOnItemPick, salePriceOnUnitChange, type SalePriceHistory } from "../lib/salePrice";
import { downloadSaleBookWorkbook, parseSaleBookWorkbook } from "../lib/entryExcel";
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
import { BookImportDialog, SaveResultSummary } from "./BookImportDialog";
import { unitChoiceLabel } from "../lib/labels";
import { dropMissingSavedRows } from "../lib/dropMissingSavedRows";
import { BOOK_ORDER_SAVE_ERROR, hasSavedRowBelow } from "../lib/bookOrderSync";
import { normalizeBuyerRows } from "../lib/bookGrid/buyerRows";
import { isIsoDate, todayIso } from "../lib/bookGrid/dates";
import { makeFocusCell } from "../lib/bookGrid/dom";
import { nextGridCell } from "../lib/bookGrid/keys";
import { handleLineWrapTab } from "../lib/lineTab";
import { ConfirmDialog } from "./ui";
import { isNegativeStockWarn, shortageMessage, type StockShortage } from "../lib/negativeStockUi";
import { displayLabel, findItemMatches, normalizeText } from "../lib/bookGrid/itemMatch";
import { fetchPresentLineIds } from "../lib/bookGrid/present";
import { activeRowAfterDelete, insertRowNear, isLastSavedLine, rowsAfterDelete } from "../lib/bookGrid/rowOps";
import { applySaveResults, saveFailureMessage, toWorkingRows } from "../lib/bookGrid/saveRun";
import { useAppliedTemplate } from "../lib/useAppliedTemplate";
import { useBookDraftAutosave } from "../lib/useBookDraftAutosave";
import { useBookOrderSync } from "../lib/useBookOrderSync";
import {
  assignCustomer,
  commitRowSaleWrite,
  draftCustomerText,
  matchCustomerText,
  prepareSaleRow,
  saveAllSaleWrite,
  transactionAfterSave,
} from "../lib/saleCustomerEdit";
import { uid } from "../lib/uid";
import {
  clearSaleDraft,
  expandSaleRowsForEditing,
  forgetSaleDraft,
  loadSaleDraft,
  SALE_ENTRY_MAX_ROWS,
  SALE_ENTRY_MIN_INITIAL_ROWS,
  type SaleRowSnapshot,
  saveSaleDraft,
} from "../lib/salesDraft";

type ItemUnit = {
  id: string;
  label: string;
  purchasePrice: string;
  salePrice: string;
  quantityInBase: string;
};
type Item = { id: string; name: string; code?: string; units: ItemUnit[] };
type Party = { id: string; name: string; code?: string };

type Row = {
  key: string;
  customerId: string;
  customerText: string;
  itemId: string;
  itemName: string;
  unitId: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  saleDate: string;
  lineId?: string;
  transactionId?: string;
  buyerId: string;
  buyerText: string;
  importKey?: string;
};

const COLS = 8;
const SAVED_LINE_POST_BLOCKED = "သိမ်းပြီးသားလိုင်းကို အသစ်စာရင်း မတင်ပါ။ လိုင်းကို ဖျက်ပြီး အသစ်ထည့်ပါ။";

function saleRowHasEntry(r: Pick<Row, "customerId" | "customerText" | "itemId" | "itemName" | "unitId" | "quantity" | "unitPrice" | "lineId" | "transactionId" | "importKey">): boolean {
  return Boolean(
    r.lineId ||
      r.transactionId ||
      r.importKey ||
      r.customerId ||
      r.customerText.trim() ||
      r.itemId ||
      r.itemName.trim() ||
      r.unitId ||
      r.quantity.trim() ||
      r.unitPrice.trim(),
  );
}

const ROW_ATTR = "data-sgrid-row";
const COL_ATTR = "data-sgrid-col";

function lineAmountPreview(qty: string, price: string, discountPct?: string): number {
  return lineAmountNumber(qty, price, discountPct ?? "0") ?? 0;
}

function emptyRow(): Row {
  return {
    key: uid("srow"),
    customerId: "",
    customerText: "",
    itemId: "",
    itemName: "",
    unitId: "",
    quantity: "",
    unitPrice: "",
    discountPercent: "0",
    saleDate: todayIso(),
    buyerId: "",
    buyerText: "",
  };
}

function rowToSnapshot(r: Row): SaleRowSnapshot {
  const snap: SaleRowSnapshot = {
    customerId: r.customerId,
    customerText: r.customerText,
    itemId: r.itemId,
    itemName: r.itemName,
    unitId: r.unitId,
    quantity: r.quantity,
    unitPrice: r.unitPrice,
    discountPercent: r.discountPercent,
    saleDate: r.saleDate,
    buyerId: r.buyerId,
    buyerText: r.buyerText,
  };
  if (r.importKey) snap.importKey = r.importKey;
  if (r.lineId) snap.lineId = r.lineId;
  if (r.transactionId) snap.transactionId = r.transactionId;
  return snap;
}

function snapshotToRow(s: SaleRowSnapshot): Row {
  return {
    key: uid("srow"),
    customerId: s.customerId,
    customerText: s.customerText,
    itemId: s.itemId,
    itemName: s.itemName,
    unitId: s.unitId,
    quantity: s.quantity,
    unitPrice: s.unitPrice,
    discountPercent: s.discountPercent?.trim() ? s.discountPercent : "0",
    saleDate: s.saleDate || todayIso(),
    lineId: s.lineId,
    transactionId: s.transactionId,
    buyerId: s.buyerId,
    buyerText: s.buyerText,
    importKey: s.importKey,
  };
}

const focusCell = makeFocusCell(ROW_ATTR, COL_ATTR);

type Props = {
  items: Item[];
  customers: Party[];
  buyers: Party[];
  saleDate: string;
  sequence: number;
  locationId?: string;
  currentBuyer?: { id: string; name: string } | null;
  templateRows?: Array<{
    customerId: string;
    itemId: string;
    unitId: string;
    quantity: string;
    unitPrice: string;
    discountPercent?: string;
    buyerId: string;
    buyerName?: string;
    saleDate?: string;
    lineId?: string;
    transactionId?: string;
  }> | null;
  onCommitted: (savedCount: number) => void;
  onError: (msg: string | null) => void;
  notice?: string | null;
  bannerError?: string | null;
  onCustomerCreated?: (customer: Party) => void;
};

type RowField = "customerId" | "itemId" | "unitId" | "quantity" | "unitPrice" | "discountPercent";

function fieldErrorMessages(r: Row): Partial<Record<RowField, string>> {
  const out: Partial<Record<RowField, string>> = {};
  if (!r.customerId) out.customerId = "ဝယ်သူ/ဖောက်သည် ရွေးပါ။";
  if (!r.itemId) out.itemId = "အမျိုးအမည်ရွေးပါ။";
  if (!r.unitId) out.unitId = "ယူနစ်ရွေးပါ။";
  if (!r.quantity.trim()) out.quantity = "ဦးရေဖြည့်ပါ။";
  else if (!Number.isFinite(Number(r.quantity)) || Number(r.quantity) <= 0) out.quantity = "ဦးရေက 0 ထက်ကြီးရပါမယ်။";
  if (!r.unitPrice.trim()) out.unitPrice = "ဈေးဖြည့်ပါ။";
  else if (!Number.isFinite(Number(r.unitPrice)) || Number(r.unitPrice) < 0) out.unitPrice = "ဈေးက 0 သို့မဟုတ် 0 ထက်ကြီးရပါမယ်။";
  const discRaw = String(r.discountPercent ?? "").trim().replace(/,/g, "");
  if (discRaw) {
    const disc = Number(discRaw);
    if (!Number.isFinite(disc) || disc < 0 || disc > 100) out.discountPercent = "နှုတ် % ကို 0 မှ 100 အတွင်း ဖြည့်ပါ။";
  }
  return out;
}

function invalidFieldsOfRow(r: Row): RowField[] {
  return Object.keys(fieldErrorMessages(r)) as RowField[];
}

function validateRow(r: Row, quantityInBase?: string, itemName?: string): string | null {
  const msg = fieldErrorMessages(r);
  const basic = msg.customerId ?? msg.itemId ?? msg.unitId ?? msg.quantity ?? msg.unitPrice ?? msg.discountPercent ?? null;
  if (basic) return basic;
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

function findBestMatch<T extends { name: string; code?: string }>(list: T[], raw: string): T | undefined {
  const q = normalizeText(raw);
  if (!q) return undefined;
  return (
    list.find((x) => normalizeText(x.code ?? "") === q) ??
    list.find((x) => normalizeText(x.name) === q) ??
    list.find((x) => normalizeText(displayLabel(x)) === q) ??
    list.find((x) => normalizeText(x.code ?? "").includes(q) || normalizeText(x.name).includes(q))
  );
}

function saleItemPickUnit(item: Item): { unitId: string; unitPrice: string } {
  const unit = item.units[0];
  const unitPrice = salePriceOnItemPick(unit?.salePrice, undefined);
  return unit && unitPrice ? { unitId: unit.id, unitPrice } : { unitId: "", unitPrice: "" };
}

export function SalesLineGrid({
  items,
  customers,
  buyers,
  saleDate,
  sequence,
  locationId = "",
  currentBuyer = null,
  templateRows,
  onCommitted,
  onError,
  onCustomerCreated,
  notice = null,
  bannerError = null,
}: Props) {
  const [rows, setRows] = useState<Row[]>(() => {
    const d = loadSaleDraft();
    if (d?.rows?.length) return d.rows.map(snapshotToRow);
    return Array.from({ length: SALE_ENTRY_MIN_INITIAL_ROWS }, () => emptyRow());
  });
  const [activeRow, setActiveRow] = useState(() => loadSaleDraft()?.focusRow0 ?? 0);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [stockWarn, setStockWarn] = useState<StockShortage[] | null>(null);
  const confirmStock = useRef(false);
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
  const pageDateRef = useRef(saleDate);
  pageDateRef.current = saleDate;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const customersRef = useRef(customers);
  customersRef.current = customers;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const priceEdited = useRef<Set<string>>(new Set());
  const savedLineKeys = useRef<Set<string>>(new Set());
  /** lineId -> the write the server last confirmed. A saved row that still matches is not sent again. */
  const confirmedWrites = useRef(new Map<string, string>());
  const importedLineKeys = useRef<Set<string>>(new Set());
  const fillEpoch = useRef<Record<string, number>>({});
  const { markDirty, flush: flushBookOrder } = useBookOrderSync({
    endpoint: "/api/sales/book-order",
    sequence,
    dateField: "saleDate",
  });
  const [historyOpenKey, setHistoryOpenKey] = useState<string | null>(null);
  const historyOpenKeyRef = useRef<string | null>(null);
  historyOpenKeyRef.current = historyOpenKey;
  const [historyState, setHistoryState] = useState<
    (SalePriceHistory & { rowKey: string; itemId: string; unitId: string; customerId: string; loading: boolean; error: string | null }) | null
  >(null);
  const historyStateRef = useRef(historyState);
  historyStateRef.current = historyState;
  const freshRow = useCallback((): Row => {
    const me = meRef.current;
    const pageDate = isIsoDate(pageDateRef.current) ? pageDateRef.current : todayIso();
    return { ...emptyRow(), saleDate: pageDate, buyerId: me?.id ?? "", buyerText: me?.name ?? "" };
  }, []);

  useEffect(() => {
    const ids = [...new Set(rows.flatMap((row) => (row.lineId ? [row.lineId] : [])))];
    const checkedIds = new Set(ids);
    if (ids.length === 0) return;
    let cancelled = false;
    void (async () => {
      const keep = await fetchPresentLineIds("/api/sales/lines/present", ids);
      if (cancelled) return;
      setRows((prev) => {
        const next = dropMissingSavedRows(prev, checkedIds, keep);
        if (next.length === prev.length) return prev;
        const me = meRef.current;
        const pageDate = isIsoDate(pageDateRef.current) ? pageDateRef.current : todayIso();
        const placed = expandSaleRowsForEditing(next.map(rowToSnapshot), {
          saleDate: pageDate,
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
    date: saleDate,
    sequence,
    activeRow,
    save: (date, sequence, rows, activeRow) => {
      saveSaleDraft(date, sequence, rows.map(rowToSnapshot), activeRow);
    },
  });

  useEffect(() => {
    for (const row of rows) {
      if (row.lineId) savedLineKeys.current.add(row.key);
    }
  }, [rows]);

  useEffect(() => {
    for (const row of rowsRef.current) {
      if (row.importKey) importedLineKeys.current.add(row.key);
    }
  }, []);

  useEffect(() => {
    if (!currentBuyer) return;
    const blankDate = isIsoDate(saleDate) ? saleDate : todayIso();
    setRows((prev) =>
      normalizeBuyerRows(prev, {
        currentBuyer,
        buyers,
        blankDate,
        dateKey: "saleDate",
        hasEntry: saleRowHasEntry,
      }),
    );
  }, [currentBuyer, buyers, templateRows, saleDate]);

  useAppliedTemplate(templateRows, (templateRows) => {
    const loaded = templateRows.map((r) => ({
      key: uid("srow"),
      customerId: r.customerId,
      customerText: displayLabel(customers.find((x) => x.id === r.customerId) ?? { name: "" }),
      itemId: r.itemId,
      itemName: displayLabel(items.find((x) => x.id === r.itemId) ?? { name: "" }),
      unitId: r.unitId,
      quantity: r.quantity,
      unitPrice: r.unitPrice,
      discountPercent: r.discountPercent ?? "0",
      saleDate: r.saleDate || todayIso(),
      lineId: r.lineId,
      transactionId: r.transactionId,
      buyerId: buyers.length > 0 && r.buyerId && !buyers.some((x) => x.id === r.buyerId) ? meRef.current?.id || "" : r.buyerId || meRef.current?.id || "",
      buyerText:
        displayLabel(buyers.find((x) => x.id === r.buyerId) ?? { name: "" }) ||
        (buyers.length > 0 && r.buyerId && !buyers.some((x) => x.id === r.buyerId) ? meRef.current?.name || r.buyerName || "" : r.buyerName || meRef.current?.name || ""),
    }));
    const me = meRef.current;
    const pageDate = isIsoDate(pageDateRef.current) ? pageDateRef.current : todayIso();
    const placed = expandSaleRowsForEditing(loaded.map(rowToSnapshot), {
      saleDate: pageDate,
      buyerId: me?.id ?? "",
      buyerText: me?.name ?? "",
    }).map(snapshotToRow);
    savedLineKeys.current = new Set(placed.filter((row) => row.lineId).map((row) => row.key));
    importedLineKeys.current.clear();
    setRows(placed);
    setActiveRow(0);
    onError(null);
  });

  const insertFrom = useCallback((index: number, place: "above" | "below") => {
    setRows((prev) =>
      insertRowNear(prev, index, place, SALE_ENTRY_MAX_ROWS, (tpl) => ({
        ...emptyRow(),
        saleDate: tpl?.saleDate || todayIso(),
        customerId: tpl?.customerId ?? "",
        customerText: tpl?.customerText ?? "",
        buyerId: tpl?.buyerId || meRef.current?.id || "",
        buyerText: tpl?.buyerText || meRef.current?.name || "",
      })),
    );
    const at = place === "above" ? index : index + 1;
    setActiveRow(at);
    window.requestAnimationFrame(() => focusCell(at, 0));
  }, []);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const customerById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const buyerById = useMemo(() => new Map(buyers.map((b) => [b.id, b])), [buyers]);
  const customerOptions = useMemo(() => customers.map((c) => ({ id: c.id, label: displayLabel(c) })), [customers]);
  const itemOptions = useMemo(() => items.map((i) => ({ id: i.id, label: displayLabel(i) })), [items]);
  const buyerOptions = useMemo(() => buyers.map((b) => ({ id: b.id, label: displayLabel(b) })), [buyers]);

  const fillLastPriceRef = useRef<(idx: number, itemId: string, customerId: string, rowKey: string) => void>(() => undefined);
  const syncHistoryRef = useRef<(rowKey: string, itemId: string, unitId: string, customerId: string) => void>(() => undefined);

  const rememberCustomerPrice = useCallback((idx: number, customerId: string, row: Row | undefined) => {
    if (!row?.itemId || row.customerId === customerId) return;
    if (row.lineId || priceEdited.current.has(row.key) || savedLineKeys.current.has(row.key) || importedLineKeys.current.has(row.key)) return;
    fillLastPriceRef.current(idx, row.itemId, customerId, row.key);
  }, []);

  const applyCustomer = useCallback((idx: number, id: string) => {
    const found = customers.find((c) => c.id === id);
    if (!found) return;
    const current = rowsRef.current[idx];
    setRows((prev) => {
      const next = [...prev];
      const cur = next[idx];
      if (!cur) return prev;
      next[idx] = assignCustomer(cur, found);
      rowsRef.current = next;
      return next;
    });
    if (current && current.customerId !== found.id) syncHistoryRef.current(current.key, current.itemId, current.unitId, found.id);
    if (!current?.lineId) rememberCustomerPrice(idx, found.id, current);
  }, [customers, rememberCustomerPrice]);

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

  const updateRow = useCallback((idx: number, patch: Partial<Row>) => {
    const previous = rowsRef.current[idx];
    if (previous && patch.unitId != null && patch.itemId == null && patch.unitId !== previous.unitId) {
      fillEpoch.current[previous.key] = (fillEpoch.current[previous.key] ?? 0) + 1;
    }
    const apply = (prev: Row[]): Row[] => {
      const next = [...prev];
      const prevRow = next[idx];
      if (!prevRow) return prev;
      const locked = Boolean(prevRow.lineId);
      const itemChanged = patch.itemId != null && patch.itemId !== prevRow.itemId;
      const applied: Partial<Row> = locked
        ? {
            ...patch,
            lineId: prevRow.lineId,
            transactionId: patch.transactionId ?? prevRow.transactionId,
          }
        : patch;
      const cur = { ...prevRow, ...applied };
      const it = itemById.get(cur.itemId);
      if (!locked && patch.itemId != null && it) {
        cur.unitId = "";
        cur.unitPrice = "";
        cur.discountPercent = "0";
        cur.itemName = displayLabel(it);
      }
      if (locked && itemChanged && it) {
        if (!patch.itemName) cur.itemName = displayLabel(it);
        const explicit = patch.unitId && it.units.some((unit) => unit.id === patch.unitId) ? patch.unitId : "";
        cur.unitId = explicit || it.units[0]?.id || "";
      }
      const u = it?.units.find((x) => x.id === cur.unitId);
      if (!itemChanged && patch.unitId != null && patch.unitId !== prevRow.unitId && u) {
        const oldUnit = it?.units.find((unit) => unit.id === prevRow.unitId);
        cur.unitPrice = salePriceOnUnitChange(prevRow.unitPrice, oldUnit, u);
      }
      next[idx] = cur;
      return next;
    };
    rowsRef.current = apply(rowsRef.current);
    setRows((prev) => apply(prev));
  }, [itemById]);

  const hydrateLastSale = useCallback(async (idx: number, itemId: string, customerId: string, rowKey: string) => {
    if (!itemId || !customerId || !rowKey) return;
    const epoch = (fillEpoch.current[rowKey] = (fillEpoch.current[rowKey] ?? 0) + 1);
    const live = rowsRef.current[idx];
    if (!live || live.key !== rowKey || live.itemId !== itemId) return;
    if (live.lineId || priceEdited.current.has(rowKey) || savedLineKeys.current.has(rowKey) || importedLineKeys.current.has(rowKey)) return;
    const item = itemsRef.current.find((entry) => entry.id === itemId);
    const selected = (live.unitId ? item?.units.find((unit) => unit.id === live.unitId) : undefined) ?? item?.units[0];
    const catalog = salePriceOnItemPick(selected?.salePrice, undefined);
    if (catalog && selected) {
      if (live.unitPrice !== catalog || !live.unitId) {
        const unitId = live.unitId || selected.id;
        setRows((prev) => {
          const next = prev.map((row, index) => (index === idx && row.key === rowKey ? { ...row, unitId, unitPrice: catalog } : row));
          rowsRef.current = next;
          return next;
        });
      }
      return;
    }
    const unitId = live.unitId;
    try {
      const r = await api<{ found: boolean; unitId?: string; unitPrice?: string }>(
        `/api/sales/last-line?customerId=${encodeURIComponent(customerId)}&itemId=${encodeURIComponent(itemId)}`,
      );
      if (fillEpoch.current[rowKey] !== epoch) return;
      if (!r.found || !r.unitPrice) return;
      setRows((prev) => {
        const next = [...prev];
        const row = next[idx];
        if (!row || row.key !== rowKey || row.itemId !== itemId || row.customerId !== customerId || row.unitId !== unitId) return prev;
        if (row.lineId || priceEdited.current.has(row.key) || savedLineKeys.current.has(row.key) || importedLineKeys.current.has(row.key)) return prev;
        const units = itemsRef.current.find((entry) => entry.id === itemId)?.units ?? [];
        const source = units.find((unit) => unit.id === r.unitId);
        const target = row.unitId ? units.find((unit) => unit.id === row.unitId) : undefined;
        const sameUnit = !row.unitId || row.unitId === r.unitId;
        const converted =
          !sameUnit && source && target
            ? rescaleUnitPrice(String(r.unitPrice), source.quantityInBase, target.quantityInBase)
            : null;
        const raw = sameUnit ? String(r.unitPrice) : converted;
        const unitPrice = salePriceOnItemPick(target?.salePrice, raw);
        if (!unitPrice) return prev;
        next[idx] = {
          ...row,
          unitId: Number(target?.salePrice) > 0 ? row.unitId : row.unitId || r.unitId || "",
          unitPrice,
        };
        rowsRef.current = next;
        return next;
      });
    } catch {
      // Keep the typed row if history is unavailable.
    }
  }, []);

  fillLastPriceRef.current = (idx, itemId, customerId, rowKey) => {
    void hydrateLastSale(idx, itemId, customerId, rowKey);
  };

  const loadPriceHistory = useCallback(async (rowKey: string, itemId: string, unitId: string, customerId: string) => {
    setHistoryState((current) => {
      const same = current?.rowKey === rowKey && current.itemId === itemId && current.unitId === unitId && current.customerId === customerId;
      return {
        rowKey,
        itemId,
        unitId,
        customerId,
        loading: true,
        error: null,
        latest: same ? current.latest : null,
        changes: same ? current.changes : [],
      };
    });
    try {
      const data = await api<SalePriceHistory>(
        `/api/sales/price-history?itemId=${encodeURIComponent(itemId)}&unitId=${encodeURIComponent(unitId)}&customerId=${encodeURIComponent(customerId)}`,
      );
      const live = rowsRef.current.find((row) => row.key === rowKey);
      if (!live || live.itemId !== itemId || live.unitId !== unitId || live.customerId !== customerId) return;
      setHistoryState({ rowKey, itemId, unitId, customerId, loading: false, error: null, latest: data.latest, changes: data.changes });
    } catch (caught) {
      const live = rowsRef.current.find((row) => row.key === rowKey);
      if (!live || live.itemId !== itemId || live.unitId !== unitId || live.customerId !== customerId) return;
      setHistoryState({
        rowKey,
        itemId,
        unitId,
        customerId,
        loading: false,
        error: caught instanceof Error ? caught.message : "ဈေးမှတ်တမ်း မဖတ်နိုင်ပါ",
        latest: null,
        changes: [],
      });
    }
  }, []);

  const syncHistory = useCallback((rowKey: string, itemId: string, unitId: string, customerId: string) => {
    if (historyOpenKeyRef.current === rowKey && itemId && unitId && customerId) {
      void loadPriceHistory(rowKey, itemId, unitId, customerId);
      return;
    }
    setHistoryState((prev) => (prev?.rowKey === rowKey ? null : prev));
  }, [loadPriceHistory]);
  syncHistoryRef.current = syncHistory;

  const applyHistoryPrice = useCallback((rowKey: string, unitPrice: string) => {
    const live = rowsRef.current.find((row) => row.key === rowKey);
    const loaded = historyStateRef.current;
    if (!live || !loaded || loaded.rowKey !== rowKey) return;
    if (loaded.itemId !== live.itemId || loaded.unitId !== live.unitId || loaded.customerId !== live.customerId) return;
    priceEdited.current.add(rowKey);
    fillEpoch.current[rowKey] = (fillEpoch.current[rowKey] ?? 0) + 1;
    setRows((prev) => prev.map((row) => (row.key === rowKey ? { ...row, unitPrice } : row)));
  }, []);

  const togglePriceHistory = useCallback((row: Row) => {
    if (!row.itemId || !row.unitId || !row.customerId) return;
    if (historyOpenKeyRef.current === row.key) {
      setHistoryOpenKey(null);
      return;
    }
    setHistoryOpenKey(row.key);
    void loadPriceHistory(row.key, row.itemId, row.unitId, row.customerId);
  }, [loadPriceHistory]);

  const chooseItem = useCallback((idx: number, item: Item) => {
    const current = rowsRef.current[idx];
    if (!current) return;
    const saved = Boolean(current.lineId);
    const picked = saleItemPickUnit(item);
    const nextRow: Row = saved
      ? {
          ...current,
          itemId: item.id,
          itemName: displayLabel(item),
          unitId: item.id === current.itemId ? current.unitId : item.units[0]?.id ?? "",
          lineId: current.lineId,
          transactionId: current.transactionId,
        }
      : {
          ...current,
          itemId: item.id,
          itemName: displayLabel(item),
          unitId: picked.unitId,
          unitPrice: picked.unitPrice,
          discountPercent: "0",
        };
    const snapshot = rowsRef.current.slice();
    snapshot[idx] = nextRow;
    rowsRef.current = snapshot;
    setRows((prev) => {
      const next = [...prev];
      const cur = next[idx];
      if (!cur || cur.key !== current.key) return prev;
      if (cur.lineId) {
        next[idx] = {
          ...cur,
          itemId: item.id,
          itemName: displayLabel(item),
          unitId: item.id === cur.itemId ? cur.unitId : item.units[0]?.id ?? "",
          lineId: cur.lineId,
          transactionId: cur.transactionId,
        };
        return next;
      }
      next[idx] = {
        ...cur,
        itemId: item.id,
        itemName: displayLabel(item),
        unitId: picked.unitId,
        unitPrice: picked.unitPrice,
        discountPercent: "0",
      };
      return next;
    });
    setItemChoices(null);
    onError(null);
    if (!saved && current.key) {
      priceEdited.current.delete(current.key);
      importedLineKeys.current.delete(current.key);
    }
    if (item.id !== current.itemId) {
      const nextUnit = saved ? (item.units[0]?.id ?? "") : picked.unitId;
      syncHistory(current.key, item.id, nextUnit, current.customerId);
    }
    if (!saved && current.customerId) void hydrateLastSale(idx, item.id, current.customerId, current.key);
  }, [hydrateLastSale, onError, syncHistory]);

  const resolveItemName = useCallback((idx: number) => {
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
    if (!found) return null;
    const saved = Boolean(row.lineId);
    const picked = saleItemPickUnit(found);
    if (!saved && row.itemId !== found.id) {
      priceEdited.current.delete(row.key);
      importedLineKeys.current.delete(row.key);
    }
    setItemChoices(null);
    const nextRow: Row = saved
      ? {
          ...row,
          itemId: found.id,
          itemName: displayLabel(found),
          unitId: found.id === row.itemId ? row.unitId : found.units[0]?.id ?? "",
          lineId: row.lineId,
          transactionId: row.transactionId,
        }
      : {
          ...row,
          itemId: found.id,
          itemName: displayLabel(found),
          unitId: picked.unitId,
          unitPrice: picked.unitPrice,
        };
    const snapshot = rowsRef.current.slice();
    snapshot[idx] = nextRow;
    rowsRef.current = snapshot;
    setRows((prev) => {
      const next = [...prev];
      const cur = next[idx];
      if (!cur || cur.key !== row.key) return prev;
      if (cur.lineId) {
        next[idx] = {
          ...cur,
          itemId: found.id,
          itemName: displayLabel(found),
          unitId: found.id === cur.itemId ? cur.unitId : found.units[0]?.id ?? "",
          lineId: cur.lineId,
          transactionId: cur.transactionId,
        };
        return next;
      }
      next[idx] = {
        ...cur,
        itemId: found.id,
        itemName: displayLabel(found),
        unitId: picked.unitId,
        unitPrice: picked.unitPrice,
      };
      return next;
    });
    if (found.id !== row.itemId) {
      const nextUnit = saved ? (found.units[0]?.id ?? "") : picked.unitId;
      syncHistory(row.key, found.id, nextUnit, row.customerId);
    }
    if (saved) return null;
    return { itemId: found.id, customerId: row.customerId };
  }, [onError, syncHistory]);

  const createCustomer = useCallback(
    async (idx: number, name: string, opts?: { explicit?: boolean }) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      try {
        const known = customers.find((c) => c.name.trim().toLowerCase() === trimmed.toLowerCase());
        if (!known && !opts?.explicit && !confirmNewParty("customers", trimmed)) return;
        const party = known ?? (await ensureParty("customers", trimmed));
        if (!known) onCustomerCreated?.(party);
        const current = rowsRef.current[idx];
        setRows((prev) => {
          const next = [...prev];
          const cur = next[idx];
          if (!cur) return prev;
          next[idx] = assignCustomer(cur, party);
          rowsRef.current = next;
          return next;
        });
        if (current && current.customerId !== party.id) syncHistory(current.key, current.itemId, current.unitId, party.id);
        if (!current?.lineId) rememberCustomerPrice(idx, party.id, current);
        return party;
      } catch (e) {
        onError(e instanceof Error ? e.message : "ဝယ်သူ/ဖောက်သည် အသစ်မထည့်နိုင်ပါ");
      }
    },
    [customers, onCustomerCreated, onError, rememberCustomerPrice, syncHistory],
  );

  const resolveRowCustomer = useCallback(async (idx: number, row: Row): Promise<Row> => {
    const prepared = prepareSaleRow(row, customersRef.current);
    if (prepared.lineId || prepared.customerId || !prepared.customerText.trim()) return prepared;
    const party = await createCustomer(idx, prepared.customerText);
    if (!party) return prepared;
    return assignCustomer(prepared, party);
  }, [createCustomer]);

  const resolveCustomerText = useCallback(
    (idx: number, typed?: string) => {
      const row = rowsRef.current[idx];
      if (!row) return;
      const text = typed ?? row.customerText;
      const preview = matchCustomerText(row, text, customersRef.current);
      setRows((prev) => {
        const next = [...prev];
        const cur = next[idx];
        if (!cur) return prev;
        next[idx] = matchCustomerText(cur, text, customersRef.current).row;
        rowsRef.current = next;
        return next;
      });
      if (preview.row.customerId !== row.customerId) {
        syncHistory(row.key, row.itemId, row.unitId, preview.row.customerId);
      }
      if (preview.createName) void createCustomer(idx, preview.createName);
      else if (!row.lineId && preview.row.customerId) rememberCustomerPrice(idx, preview.row.customerId, row);
    },
    [createCustomer, rememberCustomerPrice, syncHistory],
  );

  const resolveBuyerText = useCallback((idx: number) => {
    const row = rows[idx];
    if (!row) return;
    const typed = findBestMatch(buyers, row.buyerText);
    const me = meRef.current;
    const found =
      typed ??
      (me && normalizeText(row.buyerText) === normalizeText(me.name) ? me : undefined);
    setRows((prev) => {
      const next = [...prev];
      const cur = next[idx];
      if (!cur) return prev;
      next[idx] = found
        ? { ...cur, buyerId: found.id, buyerText: displayLabel(found) }
        : { ...cur, buyerId: "" };
      return next;
    });
  }, [buyers, rows]);

  const deleteRow = useCallback(async (idx: number) => {
    const r = rows[idx];
    if (!r) return;
    const label = r.itemName.trim() || `Row ${idx + 1}`;
    const lastSaved = isLastSavedLine(rows, r);
    if (
      !confirm(
        lastSaved
          ? `${label} က ဒီအရောင်းရဲ့ နောက်ဆုံးလိုင်းပါ။ အရောင်းစာရင်း၊ ငွေရမှတ်တမ်း၊ စတော့ခ်နဲ့ ဂျာနယ်ပါ ဖျက်ပါမယ်။`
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
          `/api/sales/lines/${r.lineId}?purgeIfEmpty=1`,
          { method: "DELETE" },
        );
        transactionDeleted = result.transactionDeleted;
        forgetSavedImportLines(result.lineIds ?? [r.lineId]);
        forgetSaleDraft({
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
  }, [freshRow, onError, rows]);

  const commitRow = useCallback(async (idx: number) => {
    const source = rowsRef.current[idx] ?? rows[idx];
    if (!source) return;
    const r = await resolveRowCustomer(idx, source);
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
    setRowBusy(idx);
    const snapshot = rowsRef.current;
    const workingRows = toWorkingRows(snapshot, (row) => row.saleDate);
    let wrote = false;
    try {
      if (!isIsoDate(r.saleDate)) {
        onError(`Row ${idx + 1}: ရက်စွဲ ဖြည့်ပါ။`);
        return;
      }
      if (!r.lineId && savedLineKeys.current.has(r.key)) {
        onError(`Row ${idx + 1}: ${SAVED_LINE_POST_BLOCKED}`);
        return;
      }
      const write = commitRowSaleWrite(r, { sequence, locationId, confirmNegativeStock: confirmStock.current });
      if (write.method === "PATCH") {
        if (r.lineId) confirmedWrites.current.delete(r.lineId);
        const line = await api<{ quantity: string; unitPrice: string; discountPercent?: string; transactionId?: string }>(write.path, {
          method: "PATCH",
          json: write.json,
        });
        const transactionId = transactionAfterSave(r.transactionId, line);
        updateRow(idx, {
          customerId: r.customerId,
          customerText: r.customerText,
          quantity: String(line.quantity),
          unitPrice: String(line.unitPrice),
          discountPercent: String(line.discountPercent ?? 0),
          ...(transactionId ? { transactionId } : {}),
        });
        wrote = true;
      } else {
        const created = await api<{
          id: string;
          transactionId?: string;
          quantity: string;
          unitPrice: string;
          discountPercent?: string;
        }>(write.path, { method: "POST", json: write.json });
        workingRows[idx] = { lineId: created.id, date: r.saleDate };
        if (hasSavedRowBelow(snapshot, idx)) {
          markDirty();
          updateRow(idx, {
            lineId: created.id,
            transactionId: created.transactionId,
            customerId: r.customerId,
            customerText: r.customerText,
            quantity: String(created.quantity),
            unitPrice: String(created.unitPrice),
            discountPercent: String(created.discountPercent ?? 0),
          });
        } else {
          updateRow(idx, {
            customerId: "",
            customerText: "",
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
      if (isNegativeStockWarn(e)) {
        setStockWarn((e.shortages as StockShortage[]) ?? []);
        onError(shortageMessage((e.shortages as StockShortage[]) ?? []));
      } else {
        onError(e instanceof Error ? e.message : "Error");
      }
    } finally {
      setRowBusy(null);
    }
    if (!wrote) return;
    if (await flushBookOrder(workingRows)) onError(BOOK_ORDER_SAVE_ERROR);
  }, [items, onCommitted, onError, resolveRowCustomer, rows, saleDate, sequence, locationId, updateRow, flushBookOrder]);

  const onKeyDown = useCallback((e: React.KeyboardEvent, row: number, col: number) => {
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
      maxRows: SALE_ENTRY_MAX_ROWS,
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
  }, [commitRow, rows.length, freshRow]);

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
    const workingRows = toWorkingRows(liveRows, (row) => row.saleDate);
    const work = liveRows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => row.customerId || row.customerText.trim() || row.itemName.trim() || row.quantity.trim() || row.unitPrice.trim());
    type SavedLine = {
      id: string;
      transactionId?: string;
      quantity?: string | number;
      unitPrice?: string | number;
      discountPercent?: string | number;
    };
    // New lines are sent together after the loop.
    const queue: Array<{ r: Row; idx: number; write: ReturnType<typeof saveAllSaleWrite> }> = [];
    const bodyOf = (row: Row) => JSON.stringify(saveAllSaleWrite(row, { sequence, locationId, confirmNegativeStock: confirmStock.current }).json);
    const acceptNew = (r: Row, idx: number, savedLine: SavedLine) => {
        workingRows[idx] = { lineId: savedLine.id, date: r.saleDate };
        if (r.importKey) rememberSavedImportLine(savedLine.id, r.importKey);
        if (hasSavedRowBelow(liveRows, idx)) {
          markDirty();
          kept.push({
            idx,
            lineId: savedLine.id,
            fields: {
              customerId: r.customerId,
              customerText: r.customerText,
              quantity: String(savedLine.quantity ?? r.quantity.trim()),
              unitPrice: String(savedLine.unitPrice ?? r.unitPrice.trim()),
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
      const { row: source, idx } = work[n]!;
      if (stopped) {
        pending += 1;
        continue;
      }
      const r = await resolveRowCustomer(idx, source);
      const unit = rowUnit(items, r);
      const err = validateRow(r, unit.quantityInBase, unit.name);
      if (err || !isIsoDate(r.saleDate)) {
        nextInvalid[idx] = invalidFieldsOfRow(r);
        failed += 1;
        errors.push(`လိုင်း ${idx + 1}: ${err || "ရက်စွဲ ဖြည့်ပါ။"}`);
        continue;
      }
      try {
        if (!r.lineId && savedLineKeys.current.has(r.key)) {
          failed += 1;
          errors.push(`လိုင်း ${idx + 1}: ${SAVED_LINE_POST_BLOCKED}`);
          continue;
        }
        const write = saveAllSaleWrite(r, { sequence, locationId, confirmNegativeStock: confirmStock.current });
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
              customerId: r.customerId,
              customerText: r.customerText,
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
        if (isNegativeStockWarn(e)) {
          setStockWarn((e.shortages as StockShortage[]) ?? []);
          errors.push(`လိုင်း ${idx + 1}: ${shortageMessage((e.shortages as StockShortage[]) ?? [])}`);
        } else {
          errors.push(`လိုင်း ${idx + 1}: ${e instanceof Error ? e.message : "Save failed"}`);
        }
        failed += 1;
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
          : (await api<{ lines: SavedLine[] }>("/api/sales/lines/batch", {
              method: "POST",
              json: { lines: queue.map((entry) => entry.write.json) },
              timeoutMs: 180_000,
            })).lines;
        saved += results.length;
        results.forEach((savedLine, i) => acceptNew(queue[i]!.r, queue[i]!.idx, savedLine));
      } catch (e) {
        if (isNegativeStockWarn(e)) {
          setStockWarn((e.shortages as StockShortage[]) ?? []);
          errors.push(`စာကြောင်းအသစ် မသိမ်းရသေးပါ: ${shortageMessage((e.shortages as StockShortage[]) ?? [])}`);
        } else {
          errors.push(`စာကြောင်းအသစ် မသိမ်းရသေးပါ: ${e instanceof Error ? e.message : "Save failed"}`);
        }
        failed += queue.length;
      }
    }
    if (cleared.length > 0 || patched.length > 0 || kept.length > 0) {
      setRows((prev) => applySaveResults(prev, { patched, kept, cleared }, freshRow));
    }
    setInvalidByRow(nextInvalid);
    setSaveSummary({
      attempted: work.length,
      saved,
      failed,
      pending,
      errors,
      warnings: importWarningCount,
    });
    if (failed === 0 && pending === 0) setImportWarningCount(0);
    if (saved > 0) onCommitted(saved);
    const orderFailed = await flushBookOrder(workingRows);
    if (errors.length > 0) onError(saveFailureMessage(failed, saved));
    else if (orderFailed) onError(BOOK_ORDER_SAVE_ERROR);
    else onError(null);
    saveLock.current = false;
    setSavingAll(false);
  }, [freshRow, flushBookOrder, importWarningCount, items, locationId, onCommitted, onError, resolveRowCustomer, rows, sequence]);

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
      const parsed = parseSaleBookWorkbook(await file.arrayBuffer());
      const dates = parsed.rows.map((row) => row.date).filter((date) => isIsoDate(date)).sort();
      let vouchers: ImportVoucherHit[] = [];
      if (dates.length > 0) {
        try {
          const txs = await api<Array<{ entrySource?: string; sequence: number; saleDate: unknown; customer?: { id: string } }>>(
            `/api/sales/transactions?from=${dates[0]}&to=${dates[dates.length - 1]}`,
          );
          vouchers = txs.map((tx) => ({
            partyId: tx.customer?.id ?? "",
            date: isoDateFromApi(tx.saleDate),
            sequence: tx.sequence,
            entrySource: tx.entrySource ?? "GRID",
          }));
        } catch {
          vouchers = [];
        }
      }
      const built = previewFromParsed(
        "sale",
        parsed.fileKind,
        parsed.errors,
        parsed.rows.map((row) => ({
          excelRow: row.excelRow ?? 0,
          date: row.date,
          dateRaw: row.dateRaw ?? "",
          party: row.customer,
          item: row.item,
          quantity: decimalField(row.quantity),
          unit: row.unit,
          unitPrice: decimalField(row.unitPrice),
          discountPercent: decimalField(row.discountPercent),
          buyer: row.buyer,
        })),
        {
          kind: "sale",
          items,
          parties: customers,
          buyers,
          currentBuyer: meRef.current,
          sequence,
          vouchers,
          maxRows: SALE_ENTRY_MAX_ROWS,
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
    const known = [...customers];
    const next: Row[] = [];
    for (const line of lines) {
      let customerId = line.partyId;
      let customerText = line.party;
      if (line.partyIsNew) {
        const created = await ensureParty("customers", line.party.trim());
        customerId = created.id;
        customerText = displayLabel(created);
        if (!known.some((row) => row.id === created.id)) {
          known.push(created);
          onCustomerCreated?.(created);
        }
      } else {
        const found = known.find((row) => row.id === customerId);
        if (found) customerText = displayLabel(found);
      }
      const item = items.find((row) => row.id === line.itemId);
      next.push({
        key: uid("srow"),
        customerId,
        customerText,
        itemId: line.itemId,
        itemName: item ? displayLabel(item) : line.item,
        unitId: line.unitId,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discountPercent: line.discountPercent || "0",
        saleDate: line.date,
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
      const placed = expandSaleRowsForEditing(snapshots).map(snapshotToRow);
      savedLineKeys.current.clear();
      importedLineKeys.current = new Set(placed.filter((row) => row.importKey).map((row) => row.key));
      setRows(placed);
    } else {
      setRows((prev) => {
        const filled = prev.filter((row) => row.customerId || row.itemName.trim() || row.quantity.trim() || row.unitPrice.trim());
        const placed = expandSaleRowsForEditing([...filled.map(rowToSnapshot), ...snapshots]).map(snapshotToRow);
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
    const filled = rows.filter((r) => r.customerId || r.itemName.trim() || r.quantity.trim());
    downloadSaleBookWorkbook(
      filled.map((r) => ({
        date: r.saleDate,
        customer: r.customerText || displayLabel(customers.find((c) => c.id === r.customerId) ?? { name: "" }),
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
      kind: "sale" as const,
      items,
      parties: customers,
      buyers,
      currentBuyer: currentBuyer ?? null,
      sequence,
      vouchers: preview.vouchers,
      maxRows: SALE_ENTRY_MAX_ROWS,
    };
  }, [preview, items, customers, buyers, currentBuyer, sequence]);

  const totalAmount = useMemo(
    () => sumLineAmountNumbers(rows.map((r) => ({ quantity: r.quantity, price: r.unitPrice, discount: r.discountPercent }))),
    [rows],
  );
  const grossAmount = useMemo(
    () => sumLineAmountNumbers(rows.map((r) => ({ quantity: r.quantity, price: r.unitPrice }))),
    [rows],
  );
  const unsavedCount = rows.filter(
    (row) => !row.lineId && (row.customerId || row.itemName.trim() || row.quantity.trim() || row.unitPrice.trim()),
  ).length;
  const discountAmount = Math.round((grossAmount - totalAmount) * 100) / 100;

  return (
    <BookGridShell kind="sale">
      <BookGridToolbar kind="sale" activeRow={activeRow}>
        <button type="button" className="btn btn-line" title="ယခုမျဉ်းအပေါ်မှာလိုင်းထပ်ထည့်မည်" onClick={() => insertFrom(activeRow, "above")}>
          <ArrowUp size={15} aria-hidden />
          အပေါ်
        </button>
        <button type="button" className="btn btn-line" title="ယခုမျဉ်းအောက်မှာလိုင်းထပ်ထည့်မည်" onClick={() => insertFrom(activeRow, "below")}>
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
            clearSaleDraft();
            savedLineKeys.current.clear();
            importedLineKeys.current.clear();
            priceEdited.current.clear();
            const fresh = Array.from({ length: SALE_ENTRY_MIN_INITIAL_ROWS }, () => freshRow());
            setRows(fresh);
            setActiveRow(0);
            saveSaleDraft(saleDate, sequence, fresh.map(rowToSnapshot), 0);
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
            <span className="muted">အတန်း {itemChoices.row + 1}: အမျိုးအမည် တူနေပါတယ်၊ အောက်က ရွေးစရာ တစ်ခုရွေးပါ။</span>
            <button type="button" className="btn btn-ghost" onClick={() => setItemChoices(null)}>ပိတ်မည်</button>
          </div>
          <div className="book-choice__opts">
            {itemChoices.options.map((opt) => (
              <button key={opt.id} type="button" className="btn btn-ghost" onClick={() => chooseItem(itemChoices.row, opt)}>
                {displayLabel(opt)}
              </button>
            ))}
          </div>
        </div>
      )}
      <BookGridWrap kind="sale">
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
              <th>ဝယ်သူ/ဖောက်သည်</th>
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
              const savedLine = Boolean(r.lineId);
              const historyLive =
                historyState != null &&
                historyState.rowKey === r.key &&
                historyState.itemId === r.itemId &&
                historyState.unitId === r.unitId &&
                historyState.customerId === r.customerId
                  ? historyState
                  : null;
              return (
                <tr key={r.key} className={historyOpenKey === r.key ? "price-history-open" : undefined} onFocusCapture={() => setActiveRow(ri)} onPointerDownCapture={() => setActiveRow(ri)}>
                  <td>
                    <CellAutocomplete
                      requireIntentToEnter
                      openOnTypeOnly
                      row={ri}
                      col={0}
                      rowAttr={ROW_ATTR}
                      colAttr={COL_ATTR}
                      value={r.customerText || displayLabel(customerById.get(r.customerId) ?? { name: "" })}
                      options={customerOptions}
                      className={invalidByRow[ri]?.includes("customerId") ? "cell-invalid" : undefined}
                      title={invalidByRow[ri]?.includes("customerId") ? fieldErrors.customerId : undefined}
                      placeholder="ဝယ်သူ/ဖောက်သည်..."
                      onChange={(value) => {
                        forgetDeclinedParty();
                        setRows((prev) => {
                          const next = [...prev];
                          const cur = next[ri];
                          if (!cur) return prev;
                          next[ri] = draftCustomerText(cur, value);
                          rowsRef.current = next;
                          return next;
                        });
                      }}
                      onSelect={(opt) => applyCustomer(ri, opt.id)}
                      onCreate={(name) => {
                        void createCustomer(ri, name, { explicit: true });
                      }}
                      onBlur={(typed) => resolveCustomerText(ri, typed)}
                      onGridKeyDown={(e) => {
                        if (e.key === "Enter") resolveCustomerText(ri);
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
                      rowAttr={ROW_ATTR}
                      colAttr={COL_ATTR}
                      value={r.itemName}
                      options={itemOptions}
                      className={invalidByRow[ri]?.includes("itemId") ? "cell-invalid" : undefined}
                      title={invalidByRow[ri]?.includes("itemId") ? fieldErrors.itemId : undefined}
                      placeholder="အမျိုးအမည်..."
                      onChange={(value) => {
                        updateRow(ri, { itemName: value });
                      }}
                      onSelect={(opt) => {
                        const item = itemById.get(opt.id);
                        if (item) chooseItem(ri, item);
                      }}
                      onBlur={() => {
                        const resolved = resolveItemName(ri);
                        if (!savedLine && resolved?.customerId && resolved.itemId) void hydrateLastSale(ri, resolved.itemId, resolved.customerId, r.key);
                      }}
                      onGridKeyDown={(e) => {
                        if (e.key === "Enter") {
                          const resolved = resolveItemName(ri);
                          if (!savedLine && resolved?.customerId && resolved.itemId) void hydrateLastSale(ri, resolved.itemId, resolved.customerId, r.key);
                        }
                        onKeyDown(e, ri, 1);
                      }}
                    />
                  </td>
                  <td className="num">
                    <input
                      data-sgrid-row={ri}
                      data-sgrid-col={2}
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
                      rowAttr={ROW_ATTR}
                      colAttr={COL_ATTR}
                      readOnly={!it}
                      value={it?.units.find((u) => u.id === r.unitId) ? unitChoiceLabel(it.units.find((u) => u.id === r.unitId)!, it.units) : ""}
                      options={(it?.units ?? []).map((u) => ({ id: u.id, label: unitChoiceLabel(u, it?.units ?? []) }))}
                      className={invalidByRow[ri]?.includes("unitId") ? "cell-invalid" : undefined}
                      title={invalidByRow[ri]?.includes("unitId") ? fieldErrors.unitId : undefined}
                      placeholder="ယူနစ်..."
                      onChange={() => undefined}
                      onSelect={(opt) => {
                        updateRow(ri, { unitId: opt.id });
                        if (historyOpenKeyRef.current === r.key && r.itemId && r.customerId) {
                          void loadPriceHistory(r.key, r.itemId, opt.id, r.customerId);
                        }
                      }}
                      onGridKeyDown={(e) => onKeyDown(e, ri, 3)}
                    />
                  </td>
                  <td className="voucher-price-td num">
                    <div className="voucher-price">
                      <input
                        data-sgrid-row={ri}
                        data-sgrid-col={4}
                        value={r.unitPrice}
                        className={invalidByRow[ri]?.includes("unitPrice") ? "cell-invalid" : undefined}
                        title={invalidByRow[ri]?.includes("unitPrice") ? fieldErrors.unitPrice : undefined}
                        onChange={(e) => {
                          priceEdited.current.add(r.key);
                          fillEpoch.current[r.key] = (fillEpoch.current[r.key] ?? 0) + 1;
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
                        disabled={!r.itemId || !r.unitId || !r.customerId}
                        onClick={() => togglePriceHistory(r)}
                      >
                        <History size={16} aria-hidden />
                      </button>
                      {historyOpenKey === r.key && (
                        <div className="price-history-panel price-history-panel--pair" role="region" aria-label="ဈေးမှတ်တမ်း">
                          <header>
                            <strong>ဈေးမှတ်တမ်း</strong>
                            <button type="button" className="btn btn-ghost" onClick={() => setHistoryOpenKey(null)}>
                              ပိတ်မည်
                            </button>
                          </header>
                          <p className="muted">ဒီဝယ်သူ/ဖောက်သည် ရဲ့ နောက်ဆုံး ဈေးပြောင်း ၅ ခု။ တူသောဈေးကို ထပ်မပြပါ။</p>
                          {historyLive?.loading ? <p className="muted">ဖတ်နေသည်...</p> : null}
                          {historyLive?.error ? <p className="status-error">{historyLive.error}</p> : null}
                          {historyLive && !historyLive.loading && !historyLive.error && historyLive.changes.length === 0 ? (
                            <p className="muted">ဈေးပြောင်းမှတ်တမ်း မရှိသေးပါ။</p>
                          ) : null}
                          {historyLive && historyLive.changes.length > 0 ? (
                            <>
                              <div className="price-history-head">
                                <span>ရက်စွဲ</span>
                                <span>ဈေး</span>
                              </div>
                              <ul className="price-history-list">
                                {historyLive.changes.map((point) => (
                                  <li key={point.lineId}>
                                    <button type="button" onClick={() => applyHistoryPrice(r.key, point.unitPrice)}>
                                      <span>{point.saleDate}</span>
                                      <span>{point.unitPrice}</span>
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
                      data-sgrid-row={ri}
                      data-sgrid-col={5}
                      value={r.discountPercent}
                      className={invalidByRow[ri]?.includes("discountPercent") ? "cell-invalid" : undefined}
                      title={invalidByRow[ri]?.includes("discountPercent") ? fieldErrors.discountPercent : undefined}
                      onChange={(e) => updateRow(ri, { discountPercent: e.target.value })}
                      onKeyDown={(e) => onKeyDown(e, ri, 5)}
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
                      rowAttr={ROW_ATTR}
                      colAttr={COL_ATTR}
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
                      data-sgrid-row={ri}
                      data-sgrid-col={7}
                      value={r.saleDate}
                      onChange={(e) => updateRow(ri, { saleDate: e.target.value })}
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
        <strong>ရရန် {totalAmount.toLocaleString()}</strong>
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
          unsavedCount={rows.filter((row) => !row.lineId && (row.customerId || row.itemName.trim() || row.quantity.trim() || row.unitPrice.trim())).length}
          occupiedRows={rows.filter((row) => row.customerId || row.itemName.trim() || row.quantity.trim() || row.unitPrice.trim()).length}
          onCancel={() => setPreview(null)}
          onApply={applyPreview}
        />
      )}
      <ConfirmDialog
        open={Boolean(stockWarn)}
        title="လက်ကျန်မလောက်ပါ"
        body={stockWarn ? shortageMessage(stockWarn) : ""}
        confirmLabel="ဆက်ရောင်းမည်"
        onClose={() => setStockWarn(null)}
        onConfirm={() => {
          confirmStock.current = true;
          setStockWarn(null);
          void saveAll();
        }}
      />
    </BookGridShell>
  );
}
