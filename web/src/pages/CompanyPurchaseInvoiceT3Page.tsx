import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Download, History, Trash2, Upload } from "lucide-react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { isReadOnlyRole } from "../auth/roles";
import { api } from "../api";
import { uid } from "../lib/uid";
import { CellAutocomplete } from "../components/CellAutocomplete";
import { EntrySwitch } from "../components/EntrySwitch";
import { VoucherImportDialog } from "../components/VoucherImportDialog";
import { LocationSelect, useInventoryLocations } from "../components/LocationSelect";
import { buyerFieldLabel, buyerFieldOptions, useSessionBuyer } from "../lib/sessionBuyer";
import { ensureParty } from "../lib/ensureParty";
import { lineAmountNumber, rescaleUnitPrice } from "../lib/decimalText";
import { downloadVoucherWorkbook, parseVoucherWorkbook } from "../lib/entryExcel";
import { applyVoucherImport, resolveVoucherImport, type VoucherImportConfirm, type VoucherImportResolved } from "../lib/voucherImport";
import { latestPriceForCurrentUnit, voucherPriceAfterEdit, type PurchasePriceHistory } from "../lib/purchasePrice";
import { ITEMS_MASTER_LABEL, unitChoiceLabel } from "../lib/labels";
import { focusMarkedCell, handleLineWrapTab } from "../lib/lineTab";
import { nextGridCell } from "../lib/bookGrid/keys";
import { todayYangon } from "../lib/format";
import { useEntryDate, useShopDefaults } from "../lib/shopDefaults";
import { SettlementFields, type Settlement } from "../components/voucher/SettlementFields";
import { ConfirmDialog } from "../components/ui";

type Supplier = { id: string; name: string; code?: string };
type Buyer = { id: string; name: string; code?: string };
type ItemUnit = {
  id: string;
  code: string;
  label: string;
  quantityInBase: string;
  purchasePrice: string;
};
type Item = { id: string; name: string; code?: string; units: ItemUnit[] };

type Row = {
  key: string;
  itemId: string;
  unitId: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  lineId?: string;
  originalItemId?: string;
  /** lineValues() as loaded from the saved voucher. */
  loaded?: string;
};

const lineValues = (r: Row) => JSON.stringify([r.unitId, r.quantity, r.unitPrice, r.discountPercent]);
const headValues = (party: string, date: string, sequence: number | null, discount: number) =>
  JSON.stringify([party, date, sequence, discount]);


function emptyRow(): Row {
  return { key: uid("cit3"), itemId: "", unitId: "", quantity: "", unitPrice: "", discountPercent: "0" };
}

function rowOccupied(row: Row): boolean {
  return Boolean(row.itemId || row.quantity.trim() || row.unitPrice.trim());
}

type TemplatePurchaseTx = {
  entrySource: string;
  purchaseDate: string;
  sequence: number;
  supplier: { id: string };
  buyer: { id: string; name: string } | null;
  supplierInvoiceRef: string | null;
  supplierSubtotalDiscountPercent?: string;
  locationId?: string | null;
  lines: Array<{
    id: string;
    itemId: string;
    unitId: string;
    quantity: string;
    unitPrice: string;
    discountPercent?: string;
  }>;
};

function displayLabel(v: { name: string; code?: string }): string {
  return v.code?.trim() ? `${v.code} - ${v.name}` : v.name;
}

function lineAmountPreview(qty: string, price: string, disc: string): number | null {
  return lineAmountNumber(qty, price, disc);
}

function roundMoney2(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseSupplierSubtotalPct(raw: string): number {
  return Number(String(raw).trim().replace(/,/g, ""));
}

export function CompanyPurchaseInvoiceT3Page() {
  const [formKey, setFormKey] = useState(0);
  return <CompanyPurchaseInvoiceT3Form key={formKey} onCancelled={() => setFormKey((key) => key + 1)} />;
}

function CompanyPurchaseInvoiceT3Form({ onCancelled }: { onCancelled: () => void }) {
  const { user, loading } = useAuth();
  const nav = useNavigate();
  const [searchParams] = useSearchParams();
  const templateTxId = searchParams.get("templateTxId");
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [buyers, setBuyers] = useState<Buyer[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [supplierInvoiceRef, setSupplierInvoiceRef] = useState("");
  const [buyerId, setBuyerId] = useState<string>("");
  const [savedBuyer, setSavedBuyer] = useState<{ id: string; name: string } | null>(null);
  const buyerDefaulted = useRef(false);
  const { locations, defaultId } = useInventoryLocations();
  const me = useSessionBuyer();
  const [locationId, setLocationId] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(() => todayYangon());
  const headerEdited = useRef(false);
  const dateAppliedFor = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [importPreview, setImportPreview] = useState<{ fileName: string; resolved: VoucherImportResolved } | null>(null);
  const loadedLineIds = useRef<string[]>([]);
  const loadedHead = useRef("");
  // After a failed save the server may differ from what was loaded, so send every line again.
  const lineSaveTried = useRef(false);
  const loadedEntrySource = useRef<string | null>(null);
  const loadedLocationId = useRef("");
  const importFresh = useRef(false);
  const templateSequence = useRef<number | null>(null);
  const [paymentDate, setPaymentDate, resetPaymentDate] = useEntryDate();
  const [paymentAmount, setPaymentAmount] = useState("");
  const [cashDownPercent, setCashDownPercent] = useState("30");
  /** Supplier % off sum of line amounts (before AP); payable = line subtotal × (1 − pct/100). */
  const [supplierSubtotalDiscountPercent, setSupplierSubtotalDiscountPercent] = useState("0");
  const [settlement, setSettlement] = useState<Settlement>("FULL_CREDIT");
  const { defaults, ready: defaultsReady } = useShopDefaults();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [sequence, setSequence] = useState("");
  const [rows, setRows] = useState<Row[]>(() => Array.from({ length: 5 }, () => emptyRow()));
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [templateMsg, setTemplateMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "F1") {
        event.preventDefault();
        setHelpOpen(true);
        return;
      }
      if (event.key === "Escape") setHelpOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const [historyOpenKey, setHistoryOpenKey] = useState<string | null>(null);
  const [historyState, setHistoryState] = useState<
    (PurchasePriceHistory & { rowKey: string; itemId: string; unitId: string; loading: boolean; error: string | null }) | null
  >(null);
  const priceEdited = useRef<Set<string>>(new Set());
  const savedLineKeys = useRef<Set<string>>(new Set());
  const importedLineKeys = useRef<Set<string>>(new Set());
  const fillEpoch = useRef<Record<string, number>>({});
  const supplierFillEpoch = useRef<Record<string, number>>({});
  const supplierPriced = useRef<Set<string>>(new Set());
  const autoFilledPrice = useRef<Record<string, string>>({});
  const rowUnits = useRef<Record<string, { itemId: string; unitId: string }>>({});
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => {
    const dirty = rows.some((row) => row.itemId || row.quantity);
    if (!dirty) return;
    const onLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [rows]);
  const lineWrapRef = useRef<HTMLDivElement>(null);
  const [activeRow, setActiveRow] = useState(0);

  const load = useCallback(async () => {
    const [s, b, it] = await Promise.all([
      api<Supplier[]>("/api/suppliers"),
      api<Buyer[]>("/api/buyers"),
      api<Item[]>("/api/items"),
    ]);
    setSuppliers(s);
    setBuyers(b);
    setItems(it);
  }, []);

  useEffect(() => {
    void load().catch((e) => setError(String(e)));
  }, [load]);

  useEffect(() => {
    setLocationId((prev) => prev || defaultId);
  }, [defaultId]);

  useEffect(() => {
    if (!defaultsReady || templateTxId || headerEdited.current) return;
    headerEdited.current = true;
    setPurchaseDate(defaults.suggestedDate);
    setSettlement(defaults.defaultSettlement);
  }, [defaultsReady, defaults.suggestedDate, defaults.defaultSettlement, templateTxId]);

  useEffect(() => {
    if (!me) return;
    setBuyers((prev) => (prev.some((b) => b.id === me.id) ? prev : [...prev, { id: me.id, name: me.name }]));
  }, [me, buyers]);

  useEffect(() => {
    if (!me || buyerDefaulted.current) return;
    if (!buyerId) {
      buyerDefaulted.current = true;
      setBuyerId(me.id);
      return;
    }
    if (buyers.length === 0) return;
    buyerDefaulted.current = true;
    if (!buyers.some((row) => row.id === buyerId)) setBuyerId(me.id);
  }, [me, buyers, buyerId]);
  useEffect(() => {
    if (importFresh.current) return;
    if (!templateTxId) {
      dateAppliedFor.current = null;
      loadedLineIds.current = [];
      loadedEntrySource.current = null;
      loadedLocationId.current = "";
      templateSequence.current = null;
      setTemplateMsg(null);
      return;
    }
    if (items.length === 0) return;

    let cancelled = false;
    void (async () => {
      try {
        const t = await api<TemplatePurchaseTx>(`/api/purchases/transactions/${templateTxId}`);
        if (cancelled) return;
        if (t.entrySource !== "COMPANY_INVOICE_T3" && t.entrySource !== "COMPANY_INVOICE_T2") {
          setTemplateMsg(null);
          setError("ဒီ အဝယ်က အဝယ်(Book) နဲ့ ရိုက်ထားပါတယ် — အဝယ်စာရင်းများ အသေးစိတ်မှ Template ကိုနှိပ်ပါ။");
          return;
        }
        setError(null);
        const match = String(t.purchaseDate).match(/^(\d{4}-\d{2}-\d{2})/);
        const voucherDate = match?.[1] ?? todayYangon();
        if (dateAppliedFor.current !== templateTxId) {
          setPurchaseDate(voucherDate);
          setSequence(String(t.sequence ?? ""));
          templateSequence.current = t.sequence ?? null;
          dateAppliedFor.current = templateTxId;
        }
        setSupplierId(t.supplier.id);
        setSavedBuyer(t.buyer?.id ? { id: t.buyer.id, name: t.buyer.name } : null);
        setBuyerId(t.buyer?.id || me?.id || "");
        setSupplierInvoiceRef(t.supplierInvoiceRef ?? "");
        setSupplierSubtotalDiscountPercent(
          t.entrySource === "COMPANY_INVOICE_T2" ? "0" : String(t.supplierSubtotalDiscountPercent ?? 0),
        );
        loadedEntrySource.current = t.entrySource;
        loadedLocationId.current = t.locationId ?? "";
        if (t.locationId) setLocationId(t.locationId);
        loadedLineIds.current = t.lines.map((ln) => ln.id);
        const filled = t.lines.map((ln) => ({
          key: uid("cit3"),
          itemId: ln.itemId,
          unitId: ln.unitId,
          quantity: String(ln.quantity),
          unitPrice: String(ln.unitPrice),
          discountPercent: String(ln.discountPercent ?? 0),
          lineId: ln.id,
          originalItemId: ln.itemId,
        }));
        for (const row of filled as Row[]) row.loaded = lineValues(row);
        loadedHead.current = headValues(
          t.supplier.id,
          String(t.purchaseDate).slice(0, 10),
          t.sequence ?? null,
          Number(t.supplierSubtotalDiscountPercent ?? 0),
        );
        lineSaveTried.current = false;
        const pad = Math.max(0, 5 - filled.length);
        savedLineKeys.current = new Set(filled.map((row) => row.key));
        importedLineKeys.current.clear();
        setRows([...filled, ...Array.from({ length: pad }, () => emptyRow())]);
        setTemplateMsg(
          `အရင် အဝယ်(Voucher) (${filled.length} လိုင်း) ကို ဖွင့်ထားပါတယ်။ လိုင်း၊ ဈေး၊ လျှော့ဈေးနဲ့ ရက်စွဲကို ပြင်ပြီး Save နှိပ်ပါ။`,
        );
      } catch (e) {
        if (!cancelled) {
          setTemplateMsg(null);
          setError(e instanceof Error ? e.message : "Template load failed");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [templateTxId, items.length]);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  useEffect(() => {
    const map: Record<string, { itemId: string; unitId: string }> = {};
    for (const row of rows) map[row.key] = { itemId: row.itemId, unitId: row.unitId };
    rowUnits.current = map;
  }, [rows]);

  function unitQuantityInBase(itemId: string, unitId: string): string {
    return itemsRef.current.find((item) => item.id === itemId)?.units.find((unit) => unit.id === unitId)?.quantityInBase ?? "";
  }

  async function loadPriceHistory(rowKey: string, itemId: string, unitId: string, applyLatest: boolean) {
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
      const params = new URLSearchParams({ itemId, unitId });
      if (templateTxId && !importFresh.current) params.set("excludeTransactionId", templateTxId);
      const data = await api<PurchasePriceHistory>(`/api/purchases/price-history?${params.toString()}`);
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
  }

  async function fillItemPrice(rowKey: string, itemId: string, unitId: string, partyId: string) {
    if (!partyId) return;
    if (priceEdited.current.has(rowKey) || savedLineKeys.current.has(rowKey) || importedLineKeys.current.has(rowKey)) return;
    const epoch = (supplierFillEpoch.current[rowKey] = (supplierFillEpoch.current[rowKey] ?? 0) + 1);
    try {
      const data = await api<{ found: boolean; unitId?: string; unitPrice?: string }>(
        `/api/purchases/last-line?supplierId=${encodeURIComponent(partyId)}&itemId=${encodeURIComponent(itemId)}`,
      );
      if (supplierFillEpoch.current[rowKey] !== epoch) return;
      if (!data.found || !data.unitPrice) return;
      const units = itemById.get(itemId)?.units ?? [];
      const source = units.find((unit) => unit.id === data.unitId);
      const target = unitId ? units.find((unit) => unit.id === unitId) : undefined;
      const sameUnit = !unitId || unitId === data.unitId;
      const converted =
        !sameUnit && source && target
          ? rescaleUnitPrice(String(data.unitPrice), source.quantityInBase, target.quantityInBase)
          : null;
      const price = sameUnit ? String(data.unitPrice) : converted;
      if (!price) return;
      setRows((prev) =>
        prev.map((row) => {
          if (row.key !== rowKey || row.itemId !== itemId || row.unitId !== unitId) return row;
          if (row.lineId || priceEdited.current.has(rowKey) || savedLineKeys.current.has(rowKey) || importedLineKeys.current.has(rowKey)) return row;
          supplierPriced.current.add(rowKey);
          autoFilledPrice.current[rowKey] = price;
          return { ...row, unitPrice: price };
        }),
      );
    } catch {
      // Keep the row if the last price cannot be read.
    }
  }

  function refillRowPrice(rowKey: string, itemId: string, unitId: string, partyId: string) {
    if (!rowKey || !itemId || !unitId) return;
    supplierPriced.current.delete(rowKey);
    void loadPriceHistory(rowKey, itemId, unitId, true);
    if (partyId) void fillItemPrice(rowKey, itemId, unitId, partyId);
  }

  function selectHeaderSupplier(id: string) {
    setSupplierId(id);
    if (!id) return;
    for (const row of rows) {
      if (!row.itemId || !row.unitId || row.lineId) continue;
      if (priceEdited.current.has(row.key) || savedLineKeys.current.has(row.key) || importedLineKeys.current.has(row.key)) continue;
      const p = row.unitPrice;
      if (Number(p) > 0 && autoFilledPrice.current[row.key] !== p) continue;
      refillRowPrice(row.key, row.itemId, row.unitId, id);
    }
  }

  function applyHistoryPrice(rowKey: string, unitPrice: string) {
    priceEdited.current.add(rowKey);
    delete autoFilledPrice.current[rowKey];
    fillEpoch.current[rowKey] = (fillEpoch.current[rowKey] ?? 0) + 1;
    setRows((prev) => prev.map((row) => (row.key === rowKey ? { ...row, unitPrice } : row)));
  }

  function togglePriceHistory(row: Row) {
    if (!row.itemId || !row.unitId) return;
    if (historyOpenKey === row.key) {
      setHistoryOpenKey(null);
      return;
    }
    setHistoryOpenKey(row.key);
    void loadPriceHistory(row.key, row.itemId, row.unitId, false);
  }

  const lineSubtotal = useMemo(() => {
    let sum = 0;
    for (const r of rows) {
      if (!r.itemId || !r.unitId) continue;
      const a = lineAmountPreview(r.quantity, r.unitPrice, r.discountPercent);
      if (a != null) sum += a;
    }
    return sum;
  }, [rows]);

  const netAfterSupplierDiscount = useMemo(() => {
    const g = roundMoney2(lineSubtotal);
    const p = parseSupplierSubtotalPct(supplierSubtotalDiscountPercent);
    if (!Number.isFinite(p) || p < 0 || p >= 100) return g;
    return roundMoney2(g * (1 - p / 100));
  }, [lineSubtotal, supplierSubtotalDiscountPercent]);

  const cashDownPreviewAmount = useMemo(() => {
    if (settlement !== "CASH_DOWN_PCT") return null;
    const p = Number(String(cashDownPercent).trim().replace(/,/g, ""));
    if (!Number.isFinite(p) || p <= 0) return null;
    const net = roundMoney2(netAfterSupplierDiscount);
    if (net <= 0) return null;
    if (p >= 100) return net;
    return roundMoney2((net * p) / 100);
  }, [settlement, cashDownPercent, netAfterSupplierDiscount]);

  function focusLineCell(row: number, col: number) {
    focusMarkedCell("data-pvline-row", "data-pvline-col", row, col);
  }

  function onLineKey(event: KeyboardEvent, row: number, col: number) {
    handleLineWrapTab(event, row, col, {
      lastCol: 4,
      rowCount: rows.length,
      focus: focusLineCell,
      appendRow: () => setRows((prev) => [...prev, emptyRow()]),
    });
    const comboOpen = Boolean(document.body.querySelector(".cell-combo__menu"));
    const next = nextGridCell(event.key, event.shiftKey, row, col, {
      lastCol: 4,
      rowCount: rows.length,
      maxRows: 80,
      target: event.target,
      comboOpen,
    });
    if (!next) return;
    event.preventDefault();
    if (next.append) {
      setRows((prev) => [...prev, emptyRow()]);
      window.requestAnimationFrame(() => focusLineCell(next.row, next.col));
      return;
    }
    focusLineCell(next.row, next.col);
  }

  function updateRow(idx: number, patch: Partial<Row>) {
    const current = rows[idx];
    if (!current) return;
    const nextItemId = patch.itemId != null && patch.itemId !== current.itemId ? patch.itemId : current.itemId;
    const priced = voucherPriceAfterEdit({
      previous: { itemId: current.itemId, unitId: current.unitId, unitPrice: current.unitPrice },
      patch,
      units: itemById.get(nextItemId)?.units ?? [],
    });
    rowUnits.current[current.key] = { itemId: priced.itemId, unitId: priced.unitId };
    setRows((prev) => {
      const prevRow = prev[idx];
      if (!prevRow) return prev;
      const prevItemId = patch.itemId != null && patch.itemId !== prevRow.itemId ? patch.itemId : prevRow.itemId;
      const nextPrice = voucherPriceAfterEdit({
        previous: { itemId: prevRow.itemId, unitId: prevRow.unitId, unitPrice: prevRow.unitPrice },
        patch,
        units: itemById.get(prevItemId)?.units ?? [],
      });
      const next = [...prev];
      next[idx] = { ...prevRow, ...patch, itemId: nextPrice.itemId, unitId: nextPrice.unitId, unitPrice: nextPrice.unitPrice };
      return next;
    });
    if (priced.fillLatest && priced.unitId) {
      priceEdited.current.delete(current.key);
      savedLineKeys.current.delete(current.key);
      importedLineKeys.current.delete(current.key);
      delete autoFilledPrice.current[current.key];
      if (priced.unitPrice) autoFilledPrice.current[current.key] = priced.unitPrice;
      refillRowPrice(current.key, priced.itemId, priced.unitId, supplierId);
      return;
    }
    if (patch.unitId != null && patch.unitId !== current.unitId) {
      if (historyOpenKey === current.key && priced.unitId) void loadPriceHistory(current.key, priced.itemId, priced.unitId, false);
      else setHistoryState((prev) => (prev?.rowKey === current.key ? null : prev));
    }
  }

  function scrollLineIntoView(index: number) {
    requestAnimationFrame(() => {
      lineWrapRef.current
        ?.querySelector(`[data-line-index="${index}"]`)
        ?.scrollIntoView({ block: "nearest" });
    });
  }

  function insertRowAbove(index: number) {
    const at = Math.min(Math.max(index, 0), Math.max(rows.length - 1, 0));
    setRows((current) => {
      const next = [...current];
      next.splice(at, 0, emptyRow());
      return next;
    });
    setActiveRow(at);
    scrollLineIntoView(at);
  }

  function insertRowBelow(index: number) {
    const at = Math.min(Math.max(index, 0), Math.max(rows.length - 1, 0));
    setRows((current) => {
      const next = [...current];
      next.splice(at + 1, 0, emptyRow());
      return next;
    });
    setActiveRow(at + 1);
    scrollLineIntoView(at + 1);
  }

  function deleteRow(index: number) {
    const row = rows[index];
    if (!row) return;
    const used = Boolean(row.itemId || row.quantity.trim() || row.unitPrice.trim());
    const item = itemById.get(row.itemId);
    const label = item ? displayLabel(item) : `လိုင်း ${index + 1}`;
    if (used && !confirm(`${label} ကို ဖျက်မလား?`)) return;
    setRows((current) => {
      const next = current.filter((_, i) => i !== index);
      return next.length > 0 ? next : [emptyRow()];
    });
    setActiveRow((cur) => Math.max(0, Math.min(cur > index ? cur - 1 : cur, Math.max(rows.length - 2, 0))));
  }

  async function submit() {
    setError(null);
    setMessage(null);
    if (!supplierId) {
      setError("ဖြန့်ဖြူးရောင်းချသူ ရွေးပါ။");
      return;
    }
    const filled = rows.filter((r) => r.itemId || r.unitId || r.quantity.trim() || r.unitPrice.trim());
    if (filled.length === 0) {
      setError("အနည်းဆုံး လိုင်း တစ်ကြောင်းဖြည့်ပါ။");
      return;
    }
    for (let i = 0; i < filled.length; i += 1) {
      const r = filled[i]!;
      if (!r.itemId) {
        setError(`လိုင်း ${i + 1}: အမျိုးအမည်ရွေးပါ။`);
        return;
      }
      if (!r.unitId) {
        setError(`လိုင်း ${i + 1}: ယူနစ်ရွေးပါ။`);
        return;
      }
      const q = Number(r.quantity);
      const p = Number(r.unitPrice);
      const d = Number(r.discountPercent);
      if (!Number.isFinite(q) || q <= 0) {
        setError(`လိုင်း ${i + 1}: ဦးရေ မှန်ကန်စွာဖြည့်ပါ။`);
        return;
      }
      if (!Number.isFinite(p) || p < 0) {
        setError(`လိုင်း ${i + 1}: ဈေး မှန်ကန်စွာဖြည့်ပါ။`);
        return;
      }
      if (!Number.isFinite(d) || d < 0 || d > 100) {
        setError(`လိုင်း ${i + 1}: Discount % ကို 0 မှ 100 အတွင်း ဖြည့်ပါ။`);
        return;
      }
    }
    const supPct = parseSupplierSubtotalPct(supplierSubtotalDiscountPercent);
    if (!Number.isFinite(supPct) || supPct < 0 || supPct >= 100) {
      setError("Supplier နှုတ် % ကို 0 မှ 100 မတိုင်ခင် (သို့မဟုတ် 0) ဖြည့်ပါ။");
      return;
    }
    const net = roundMoney2(netAfterSupplierDiscount);
    if (settlement === "PARTIAL_PAY") {
      const raw = paymentAmount.trim();
      const pay = Number(raw.replace(/,/g, ""));
      if (!Number.isFinite(pay) || pay <= 0) {
        setError("ပထမပေးငွေ ပမာဏကို 0 ထက်ကြီးအောင် ဖြည့်ပါ။");
        return;
      }
      if (net <= 0) {
        setError("Net စုစုပေါင်း မရှိသေးပါ — လိုင်းနှင့် supplier % စစ်ပါ။");
        return;
      }
      const payR = roundMoney2(pay);
      if (payR >= net) {
        setError("ပထမပေးငွေသည် net စုစုပေါင်းထက် နည်းရမယ်။ အပြည့်ပေးမယ်ဆိုရင် Cash Down ရွေးပါ။");
        return;
      }
    }
    if (settlement === "CASH_DOWN_PCT") {
      if (net <= 0) {
        setError("Net စုစုပေါင်း မရှိသေးပါ။");
        return;
      }
      const pct = Number(String(cashDownPercent).trim().replace(/,/g, ""));
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
        setError("Cash down % ကို 1 မှ 100 အတွင်း ဖြည့်ပါ။");
        return;
      }
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) {
      setError("ရက်စွဲ ဖြည့်ပါ။");
      return;
    }
    if (
      templateTxId &&
      !importFresh.current &&
      loadedEntrySource.current !== "COMPANY_INVOICE_T3" &&
      filled.some((r) => Boolean(r.lineId) && r.originalItemId !== r.itemId)
    ) {
      setError("ဒီရက်စွဲမှာ တစ်ခြားအဝယ်ရှိပြီးသားပါ။ Sequence ပြောင်းပါ။");
      return;
    }
    setSaving(true);
    try {
      const seqRaw = Number(sequence);
      const seqOk = sequence.trim() && Number.isFinite(seqRaw) && seqRaw > 0 ? seqRaw : undefined;
      const seqForLines = seqOk ?? templateSequence.current ?? undefined;
      if (templateTxId && !importFresh.current) {
        await api(`/api/purchases/transactions/${templateTxId}`, {
          method: "PATCH",
          json: {
            supplierId,
            buyerId: buyerId || null,
            supplierInvoiceRef: supplierInvoiceRef.trim() || null,
            supplierSubtotalDiscountPercent: supPct,
            purchaseDate,
            ...(seqOk != null ? { sequence: seqOk } : {}),
          },
        });
        const headerSame =
          !lineSaveTried.current &&
          loadedHead.current === headValues(supplierId, purchaseDate, seqOk ?? templateSequence.current, supPct);
        lineSaveTried.current = true;
        const kept = new Set<string>();
        for (const r of filled) {
          const sameItem = Boolean(r.lineId && r.originalItemId === r.itemId);
          if (r.lineId && sameItem) {
            kept.add(r.lineId);
            // Line rows also carry the voucher date into stock, so skip only when the header is unchanged.
            if (headerSame && r.loaded === lineValues(r)) continue;
            await api(`/api/purchases/lines/${r.lineId}`, {
              method: "PATCH",
              json: {
                quantity: r.quantity.trim(),
                unitPrice: r.unitPrice.trim(),
                unitId: r.unitId,
                discountPercent: r.discountPercent.trim() || "0",
              },
            });
          } else {
            if (r.lineId) {
              await api(`/api/purchases/lines/${r.lineId}`, { method: "DELETE" });
              kept.add(r.lineId);
            }
            await api("/api/purchases/lines", {
              method: "POST",
              json: {
                supplierId,
                purchaseDate,
                sequence: seqForLines ?? 1,
                itemId: r.itemId,
                unitId: r.unitId,
                quantity: r.quantity.trim(),
                unitPrice: r.unitPrice.trim(),
                discountPercent: r.discountPercent.trim() || "0",
                buyerId: buyerId || null,
                ...(locationId && locationId !== loadedLocationId.current ? { locationId } : {}),
                entrySource: "COMPANY_INVOICE_T3",
                supplierSubtotalDiscountPercent: supPct,
              },
            });
          }
        }
        for (const id of loadedLineIds.current) {
          if (!kept.has(id)) await api(`/api/purchases/lines/${id}`, { method: "DELETE" });
        }
        setMessage("အဝယ်(Voucher) ကို ပြင်ပြီးပါပြီ။");
        nav(`/purchases/transactions/${templateTxId}`);
        return;
      }
      const body: Record<string, unknown> = {
        supplierId,
        purchaseDate,
        settlement,
        supplierInvoiceRef: supplierInvoiceRef.trim() || null,
        supplierSubtotalDiscountPercent: supPct,
        lines: filled.map((r) => ({
          itemId: r.itemId,
          unitId: r.unitId,
          quantity: r.quantity.trim(),
          unitPrice: r.unitPrice.trim(),
          discountPercent: r.discountPercent.trim() || "0",
        })),
      };
      if (settlement === "CASH_DOWN") body.paymentDate = paymentDate;
      if (settlement === "PARTIAL_PAY") {
        body.paymentDate = paymentDate;
        body.paymentAmount = roundMoney2(Number(String(paymentAmount).trim().replace(/,/g, "")));
      }
      if (settlement === "CASH_DOWN_PCT") {
        body.paymentDate = paymentDate;
        body.cashDownPercent = Number(String(cashDownPercent).trim().replace(/,/g, ""));
      }
      if (seqOk != null) body.sequence = seqOk;
      if (buyerId) body.buyerId = buyerId;
      if (locationId) body.locationId = locationId;
      const created = await api<{ id: string }>("/api/purchases/company-invoice-t3", { method: "POST", json: body });
      setMessage(
        settlement === "CASH_DOWN"
          ? "သိမ်းပြီးပါပြီ။ Cash Down မှတ်တမ်း ထည့်ပြီးပါပြီ။"
          : settlement === "PARTIAL_PAY"
            ? "သိမ်းပြီးပါပြီ။ ပထမပေးငွေကို မှတ်ထားပါတယ်။"
            : settlement === "CASH_DOWN_PCT"
              ? "သိမ်းပြီးပါပြီ။ Cash down % ကို net ပေါ်မှာ တွက်ထားပါတယ်။"
              : "သိမ်းပြီးပါပြီ။ Full Credit ဖြစ်ပါတယ်။",
      );
      nav(`/purchases/transactions/${created.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  function exportWorkbook() {
    const party = suppliers.find((s) => s.id === supplierId);
    const buyer = buyers.find((b) => b.id === buyerId);
    downloadVoucherWorkbook(
      {
        date: purchaseDate,
        party: party ? displayLabel(party) : "",
        invoiceNo: supplierInvoiceRef,
        discountPercent: supplierSubtotalDiscountPercent,
        buyer: buyer?.name ?? "",
        lines: rows
          .filter((r) => r.itemId || r.quantity.trim() || r.unitPrice.trim())
          .map((r) => {
            const it = itemById.get(r.itemId);
            return {
              item: it ? displayLabel(it) : "",
              quantity: r.quantity.trim(),
              unit: it?.units.find((u) => u.id === r.unitId)?.label ?? "",
              unitPrice: r.unitPrice.trim(),
              discountPercent: r.discountPercent.trim() || "0",
            };
          }),
      },
      "purchase-voucher.xlsx",
      "ဖြန့်ဖြူးရောင်းချသူ",
    );
  }

  function clearImportFile() {
    if (fileRef.current) fileRef.current.value = "";
  }

  async function importWorkbook(file: File) {
    setImporting(true);
    try {
      const parsed = parseVoucherWorkbook(await file.arrayBuffer());
      const resolved = resolveVoucherImport(parsed, {
        kind: "purchase",
        items,
        parties: suppliers,
        buyers,
        displayLabel,
        unitChoiceLabel,
      });
      setImportPreview({ fileName: file.name, resolved });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setImporting(false);
      clearImportFile();
    }
  }

  function cancelImport() {
    setImportPreview(null);
    clearImportFile();
  }

  async function confirmImport(result: VoucherImportConfirm) {
    setImporting(true);
    try {
      const plan = applyVoucherImport({
        decision: { action: "confirm", ...result },
        kind: "purchase",
        existingRows: rows,
        isOccupied: rowOccupied,
        getKey: (row) => row.key,
        createRow: (line) => ({
          key: uid("cit3"),
          itemId: line.itemId ?? "",
          unitId: line.unitId ?? "",
          quantity: String(line.quantity),
          unitPrice: String(line.unitPrice),
          discountPercent: String(line.discountPercent),
        }),
        emptyRow,
      });
      if (!plan.changed) return;
      if (plan.importedKeys.length === 0) {
        setError(plan.problems[0] ?? "သွင်းစရာ လိုင်းမရှိပါ။");
        setImportPreview(null);
        return;
      }
      const created = plan.ensureParty ? await ensureParty(plan.ensureParty.kind, plan.ensureParty.name) : null;
      setError(null);
      setMessage(null);
      if (plan.date) setPurchaseDate(plan.date);
      if (plan.invoiceNo) setSupplierInvoiceRef(plan.invoiceNo);
      if (plan.discountPercent) setSupplierSubtotalDiscountPercent(plan.discountPercent);
      if (created) {
        setSuppliers((prev) =>
          prev.some((row) => row.id === created.id) ? prev : [...prev, created].sort((a, b) => a.name.localeCompare(b.name)),
        );
        setSupplierId(created.id);
      } else if (plan.partyId) setSupplierId(plan.partyId);
      if (plan.buyerId) setBuyerId(plan.buyerId);
      if (result.mode === "append") {
        for (const key of plan.importedKeys) importedLineKeys.current.add(key);
      } else {
        importedLineKeys.current = new Set(plan.importedKeys);
      }
      savedLineKeys.current.clear();
      setRows(plan.rows);
      importFresh.current = true;
      loadedLineIds.current = [];
      const count = plan.importedKeys.length;
      setMessage(
        templateTxId
          ? `${count.toLocaleString()} လိုင်း တင်ထားပါတယ်။ Save နှိပ်ရင် ဘောက်ချာအသစ် ဖြစ်ပါတယ်။ အရင်ဘောက်ချာကို မဖျက်ပါ။`
          : `${count.toLocaleString()} လိုင်း တင်ထားပါတယ်။ Save နှိပ်မှ စာရင်းသွင်းပါတယ်။`,
      );
      if (plan.problems.length) setError(plan.problems.slice(0, 6).join(" "));
      setImportPreview(null);
    } catch (e) {
      setMessage(null);
      setImportPreview(null);
      setError(e instanceof Error ? e.message : "ဖြန့်ဖြူးရောင်းချသူ အသစ်မထည့်နိုင်ပါ");
    } finally {
      setImporting(false);
      clearImportFile();
    }
  }

  async function useSupplierName(raw: string, forceNew = false) {
    const trimmed = raw.trim();
    if (!trimmed) {
      setSupplierId("");
      return;
    }
    const known = suppliers.find(
      (s) =>
        s.name.trim().toLowerCase() === trimmed.toLowerCase() ||
        displayLabel(s).trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (known) {
      setSupplierId(known.id);
      return;
    }
    if (!forceNew) {
      const fuzzy = suppliers.find(
        (s) =>
          s.name.toLowerCase().includes(trimmed.toLowerCase()) ||
          displayLabel(s).toLowerCase().includes(trimmed.toLowerCase()),
      );
      if (fuzzy) {
        setSupplierId(fuzzy.id);
        return;
      }
    }
    try {
      const created = await ensureParty("suppliers", trimmed);
      setSuppliers((prev) =>
        prev.some((row) => row.id === created.id)
          ? prev
          : [...prev, created].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setSupplierId(created.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "ဖြန့်ဖြူးရောင်းချသူ အသစ်မထည့်နိုင်ပါ");
    }
  }

  if (loading) {
    return (
      <div className="main">
        <p className="muted">လုပ်ဆောင်နေပါတယ်…</p>
      </div>
    );
  }
  if (isReadOnlyRole(user?.role)) {
    return <Navigate to="/purchases/transactions" replace />;
  }

  const gross = roundMoney2(lineSubtotal);
  const net = roundMoney2(netAfterSupplierDiscount);
  const supPct = parseSupplierSubtotalPct(supplierSubtotalDiscountPercent);

  return (
    <div className="book-entry voucher-sheet voucher-sheet--purchase">
      <h2 className="visually-hidden">အဝယ်သွင်း</h2>
      <div className="voucher-bar">
        <EntrySwitch kind="purchase" />
        <label className="voucher-bar__field">
          <span>ဘောက်ချာနံပါတ်</span>
          <input className="voucher-bar__inv" value={supplierInvoiceRef} onChange={(e) => setSupplierInvoiceRef(e.target.value)} placeholder="INV-2024-001" />
        </label>
        <label className="voucher-bar__field">
          <span>ရက်စွဲ</span>
          <input className="voucher-bar__date" type="date" value={purchaseDate} onChange={(e) => { headerEdited.current = true; setPurchaseDate(e.target.value); }} />
        </label>
        <label className="voucher-bar__field">
          <span>အမှတ်စဉ်</span>
          <input className="voucher-bar__seq" value={sequence} onChange={(e) => setSequence(e.target.value)} placeholder="အလိုအလျောက်" />
        </label>
        <label className="voucher-bar__field voucher-bar__loc">
          <span>ဂိုဒေါင်</span>
          <LocationSelect value={locationId} locations={locations} onChange={setLocationId} />
        </label>
        <div className="voucher-bar__end">
          <button type="button" className="btn btn-ghost voucher-bar__help" aria-expanded={helpOpen} aria-controls="purchase-voucher-help" title="အသုံးပြုပုံ" onClick={() => setHelpOpen((open) => !open)}>?</button>
        </div>
      </div>
      {helpOpen && (
        <div className="book-help" id="purchase-voucher-help" role="dialog" aria-label="အသုံးပြုပုံ">
          <div className="book-help__bar">
            <strong>အသုံးပြုပုံ</strong>
            <button type="button" className="btn btn-ghost" onClick={() => setHelpOpen(false)}>ပိတ်မည်</button>
          </div>
          <p className="muted">လိုင်းပေါင်းပေါ်က supplier % နှုတ်ပြီး net ပေါ်မှာ ငွေရှင်းပါတယ်။ နှုတ်စရာမရှိရင် % ကို 0 ထားပါ။ လိုင်းတိုင်းရိုက်တဲ့ပုံစံက <Link to="/purchases/entry">အဝယ်(Book)</Link> ပါ။</p>
          <p className="muted">လိုင်းပေါ်နှိပ်ပြီး အပေါ် သို့မဟုတ် အောက်မှာ လိုင်းထပ်ထည့်ပါ။ မလိုတဲ့လိုင်းကို ဖျက်ပါ။</p>
          <p className="muted"><strong>Discount %</strong> — ပထမပေးငွေ = <strong>net စုစုပေါင်း</strong> × % (supplier နှုတ် % ပြီးနောက်)။</p>
        </div>
      )}
      {templateMsg && <p className="muted book-entry__flash">{templateMsg}</p>}
      {items.length === 0 ? (
        <p className="error">အမျိုးအမည် မရှိသေးပါ — {ITEMS_MASTER_LABEL} မှာ အရင်ထည့်ပါ။</p>
      ) : (
        <div className="voucher-sheet__meta">
          <label className="voucher-bar__field voucher-sheet__party">
            <span>ဖြန့်ဖြူးရောင်းချသူ</span>
            <CellAutocomplete
              value={suppliers.find((s) => s.id === supplierId) ? displayLabel(suppliers.find((s) => s.id === supplierId)!) : ""}
              options={suppliers.map((s) => ({ id: s.id, label: displayLabel(s) }))}
              placeholder="ဖြန့်ဖြူးရောင်းချသူ..."
              onChange={(text) => {
                if (!suppliers.some((s) => displayLabel(s) === text)) setSupplierId("");
              }}
              onSelect={(opt) => selectHeaderSupplier(opt.id)}
              onCreate={(name) => {
                void useSupplierName(name, true);
              }}
              onBlur={(typed) => {
                void useSupplierName(typed);
              }}
            />
          </label>
          <label className="voucher-bar__field">
            <span>နှုတ် %</span>
            <input className="voucher-bar__seq" type="text" inputMode="decimal" value={supplierSubtotalDiscountPercent} onChange={(e) => setSupplierSubtotalDiscountPercent(e.target.value)} placeholder="0" />
          </label>
          <label className="voucher-bar__field voucher-sheet__party">
            <span>ရောင်းပေးသူ/ဝယ်ပေးသူ</span>
            <CellAutocomplete
              value={buyerFieldLabel(buyerId, buyers, me, savedBuyer)}
              options={buyerFieldOptions(buyers, [me, savedBuyer])}
              placeholder="ရောင်းပေးသူ..."
              onChange={(text) => {
                if (!text.trim()) setBuyerId("");
              }}
              onSelect={(opt) => setBuyerId(opt.id)}
            />
          </label>
          {me && (
            <button type="button" className="btn btn-line" onClick={() => setBuyerId(me.id)}>
              {me.name}
            </button>
          )}
        </div>
      )}
      {items.length > 0 && (
        <SettlementFields
          name="cit3-settle"
          settlement={settlement}
          onSettlement={(value) => { headerEdited.current = true; setSettlement(value); }}
          paymentDate={paymentDate}
          onPaymentDate={setPaymentDate}
          paymentAmount={paymentAmount}
          onPaymentAmount={setPaymentAmount}
          cashDownPercent={cashDownPercent}
          onCashDownPercent={setCashDownPercent}
          preview={cashDownPreviewAmount != null ? cashDownPreviewAmount.toLocaleString() : null}
        />
      )}
      {items.length > 0 && (
        <div className="purchase-grid-root book-grid book-grid--purchase">
          <div className="pgrid-toolbar book-toolbar" aria-label={`လက်ရှိလိုင်း ${activeRow + 1} · လိုင်းထပ်ထည့်မည်`}>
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
            <button type="button" className="btn btn-export" title="Excel ဖိုင်ကနေ ဘောက်ချာထဲ သွင်းမယ်" disabled={importing || importPreview !== null} onClick={() => fileRef.current?.click()}>
              <Download size={15} aria-hidden />
              {importing ? "သွင်းနေသည်…" : "Excel သွင်း"}
            </button>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) void importWorkbook(file); }} />
          </div>
          <div className="purchase-grid-wrap" ref={lineWrapRef}>
            <table className="data grid-table line-grid">
              <colgroup>
                <col className="w-item" />
                <col className="w-qty" />
                <col className="w-unit" />
                <col className="w-price" />
                <col className="w-disc" />
                <col className="w-money" />
                <col className="w-actions-sm" />
              </colgroup>
              <thead>
                <tr>
                  <th>အမျိုးအမည်</th>
                  <th className="num">ဦးရေ</th>
                  <th>ယူနစ်</th>
                  <th className="num">ယူနစ်ဈေး</th>
                  <th className="num">နှုတ် %</th>
                  <th className="num">ကျသင့်ငွေ</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, ri) => {
                  const it = itemById.get(r.itemId);
                  const amt = lineAmountPreview(r.quantity, r.unitPrice, r.discountPercent);
                  return (
                    <tr key={r.key} className={historyOpenKey === r.key ? "price-history-open" : undefined} data-line-index={ri} onPointerDownCapture={() => setActiveRow(ri)} onFocusCapture={() => setActiveRow(ri)}>
                      <td>
                          <CellAutocomplete
                            row={ri}
                            col={0}
                            rowAttr="data-pvline-row"
                            colAttr="data-pvline-col"
                            value={it ? displayLabel(it) : ""}
                            options={items.map((x) => ({ id: x.id, label: displayLabel(x) }))}
                            placeholder="အမျိုးအမည်..."
                            onSelect={(opt) => updateRow(ri, { itemId: opt.id })}
                            onGridKeyDown={(e) => onLineKey(e, ri, 0)}
                          />
                        </td>
                        <td className="num">
                          <input
                            data-pvline-row={ri}
                            data-pvline-col={1}
                            value={r.quantity}
                            onChange={(e) => updateRow(ri, { quantity: e.target.value })}
                            onKeyDown={(e) => onLineKey(e, ri, 1)}
                          />
                        </td>
                        <td>
                          <CellAutocomplete
                            row={ri}
                            col={2}
                            rowAttr="data-pvline-row"
                            colAttr="data-pvline-col"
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
                            placeholder="ယူနစ်..."
                            onSelect={(opt) => updateRow(ri, { unitId: opt.id })}
                            onGridKeyDown={(e) => onLineKey(e, ri, 2)}
                          />
                        </td>
                        <td className="voucher-price-td num">
                          <div className="voucher-price">
                            <input
                              data-pvline-row={ri}
                              data-pvline-col={3}
                              value={r.unitPrice}
                              onChange={(e) => {
                                priceEdited.current.add(r.key);
                                delete autoFilledPrice.current[r.key];
                                updateRow(ri, { unitPrice: e.target.value });
                              }}
                              onKeyDown={(e) => onLineKey(e, ri, 3)}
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
                            data-pvline-row={ri}
                            data-pvline-col={4}
                            value={r.discountPercent}
                            onChange={(e) => updateRow(ri, { discountPercent: e.target.value })}
                            onKeyDown={(e) => onLineKey(e, ri, 4)}
                          />
                        </td>
                        <td className="num">
                          <div className="amount-cell">{amt != null ? amt.toLocaleString() : ""}</div>
                        </td>
                        <td className="book-actions">
                          <button type="button" className="btn btn-ghost book-row-delete" aria-label="ဖျက်" title="ဖျက်" onClick={() => deleteRow(ri)}>
                            <Trash2 size={16} aria-hidden />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="entry-actionbar book-totals">
              <span>
                လိုင်းပေါင်း {gross.toLocaleString()} ကျပ် → နှုတ် {Number.isFinite(supPct) && supPct >= 0 && supPct < 100 ? supPct : "—"}%
              </span>
              <strong>အသားတင် {Number.isFinite(supPct) && supPct >= 0 && supPct < 100 ? net.toLocaleString() : "—"} ကျပ်</strong>
              <div className="book-totals__actions">
                <button type="button" className="btn btn-delete" disabled={saving} onClick={() => setCancelOpen(true)}>
                  ပယ်ဖျက်
                </button>
                <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void submit()}>
                  {saving ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
                </button>
              </div>
            </div>
          </div>
        )}
      {importPreview ? (
        <VoucherImportDialog
          kind="purchase"
          fileName={importPreview.fileName}
          resolved={importPreview.resolved}
          hasExistingLines={rows.filter(rowOccupied).length}
          busy={importing}
          onCancel={cancelImport}
          onConfirm={(result) => void confirmImport(result)}
        />
      ) : null}
      {message && <p className="muted book-entry__flash">{message}</p>}
      {error && <p className="error book-entry__flash">{error}</p>}
      <ConfirmDialog
        open={cancelOpen}
        title="မသိမ်းရသေးသော ဘောက်ချာကို ပယ်ဖျက်မည်"
        body="ဤစာမျက်နှာရှိ မသိမ်းရသေးသော အချက်အလက်ကိုသာ ရှင်းမည်။ သိမ်းပြီးသား ဘောက်ချာကို မဖျက်ပါ။"
        confirmLabel="ပယ်ဖျက်မည်"
        tone="danger"
        onClose={() => setCancelOpen(false)}
        onConfirm={() => {
          setRows(Array.from({ length: 5 }, () => emptyRow()));
          setSupplierId("");
          setSupplierInvoiceRef("");
          setBuyerId("");
          setSavedBuyer(null);
          setLocationId(defaultId);
          setPurchaseDate(defaults.suggestedDate || todayYangon());
          resetPaymentDate();
          setPaymentAmount("");
          setCashDownPercent("30");
          setSupplierSubtotalDiscountPercent("0");
          setSettlement(defaults.defaultSettlement);
          setSequence("");
          setMessage(null);
          setError(null);
          headerEdited.current = false;
          setCancelOpen(false);
          onCancelled();
          nav("/purchases/company-invoice-t3");
        }}
      />
    </div>
  );
}