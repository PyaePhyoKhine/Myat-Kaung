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
import { salePriceOnItemPick, salePriceOnUnitChange, type SalePriceHistory } from "../lib/salePrice";
import { downloadVoucherWorkbook, parseVoucherWorkbook } from "../lib/entryExcel";
import { applyVoucherImport, resolveVoucherImport, type VoucherImportConfirm, type VoucherImportResolved } from "../lib/voucherImport";
import { ITEMS_MASTER_LABEL, unitChoiceLabel } from "../lib/labels";
import { focusMarkedCell, handleLineWrapTab } from "../lib/lineTab";
import { nextGridCell } from "../lib/bookGrid/keys";
import { todayYangon } from "../lib/format";
import { useEntryDate, useShopDefaults } from "../lib/shopDefaults";
import { isNegativeStockWarn, shortageMessage, type StockShortage } from "../lib/negativeStockUi";
import { SettlementFields, type Settlement } from "../components/voucher/SettlementFields";
import { ConfirmDialog } from "../components/ui";

type Customer = { id: string; name: string; code?: string };
type Buyer = { id: string; name: string; code?: string };
type ItemUnit = { id: string; label: string; salePrice: string; quantityInBase: string };
type Item = { id: string; name: string; code?: string; onHandBase?: string; units: ItemUnit[] };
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
  return { key: uid("sit1"), itemId: "", unitId: "", quantity: "", unitPrice: "", discountPercent: "0" };
}

function rowOccupied(row: Row): boolean {
  return Boolean(row.itemId || row.quantity.trim() || row.unitPrice.trim());
}

type TemplateSaleTx = {
  entrySource: string;
  saleDate: string;
  sequence: number;
  customer: { id: string };
  buyer: { id: string; name: string } | null;
  customerInvoiceRef: string | null;
  saleSubtotalDiscountPercent?: string;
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
function roundMoney2(n: number): number { return Math.round(n * 100) / 100; }

export function CustomerSaleInvoiceT1Page() {
  const [formKey, setFormKey] = useState(0);
  return <CustomerSaleInvoiceT1Form key={formKey} onCancelled={() => setFormKey((key) => key + 1)} />;
}

function CustomerSaleInvoiceT1Form({ onCancelled }: { onCancelled: () => void }) {
  const { user, loading } = useAuth();
  const nav = useNavigate();
  const [searchParams] = useSearchParams();
  const templateTxId = searchParams.get("templateTxId");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [buyers, setBuyers] = useState<Buyer[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [customerInvoiceRef, setCustomerInvoiceRef] = useState("");
  const [buyerId, setBuyerId] = useState("");
  const [savedBuyer, setSavedBuyer] = useState<{ id: string; name: string } | null>(null);
  const { locations, defaultId } = useInventoryLocations();
  const me = useSessionBuyer();
  const [locationId, setLocationId] = useState("");
  const [saleDate, setSaleDate] = useState(() => todayYangon());
  const headerEdited = useRef(false);
  const pendingPrint = useRef(false);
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
  const [saleSubtotalDiscountPercent, setSaleSubtotalDiscountPercent] = useState("0");
  const [settlement, setSettlement] = useState<Settlement>("FULL_CREDIT");
  const { defaults, ready: defaultsReady } = useShopDefaults();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [stockWarn, setStockWarn] = useState<StockShortage[] | null>(null);
  const confirmStock = useRef(false);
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
    (SalePriceHistory & { rowKey: string; itemId: string; unitId: string; customerId: string; loading: boolean; error: string | null }) | null
  >(null);
  const priceEdited = useRef<Set<string>>(new Set());
  const savedLineKeys = useRef<Set<string>>(new Set());
  const importedLineKeys = useRef<Set<string>>(new Set());
  const fillEpoch = useRef<Record<string, number>>({});
  const priceEpoch = useRef<Record<string, number>>({});
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const customerIdRef = useRef(customerId);
  customerIdRef.current = customerId;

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
    const [c, b, it] = await Promise.all([
      api<Customer[]>("/api/customers"),
      api<Buyer[]>("/api/buyers"),
      api<Item[]>("/api/items"),
    ]);
    setCustomers(c); setBuyers(b); setItems(it);
  }, []);
  useEffect(() => { void load().catch((e) => setError(String(e))); }, [load]);
  useEffect(() => { setLocationId((prev) => prev || defaultId); }, [defaultId]);
  useEffect(() => {
    if (!defaultsReady || templateTxId || headerEdited.current) return;
    headerEdited.current = true;
    setSaleDate(defaults.suggestedDate);
    setSettlement(defaults.defaultSettlement);
  }, [defaultsReady, defaults.suggestedDate, defaults.defaultSettlement, templateTxId]);

  useEffect(() => {
    if (!me) return;
    setBuyers((prev) => (prev.some((b) => b.id === me.id) ? prev : [...prev, { id: me.id, name: me.name }]));
  }, [me, buyers]);
  const buyerDefaulted = useRef(false);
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
        const t = await api<TemplateSaleTx>(`/api/sales/transactions/${templateTxId}`);
        if (cancelled) return;
        if (t.entrySource !== "CUSTOMER_INVOICE_T1" && t.entrySource !== "CUSTOMER_INVOICE_T2") {
          setTemplateMsg(null);
          setError("ဒီ အရောင်းက အရောင်း(Book) နဲ့ ရိုက်ထားပါတယ် — အရောင်းစာရင်းများ အသေးစိတ်မှ Template ကိုနှိပ်ပါ။");
          return;
        }
        setError(null);
        const match = String(t.saleDate).match(/^(\d{4}-\d{2}-\d{2})/);
        const voucherDate = match?.[1] ?? todayYangon();
        if (dateAppliedFor.current !== templateTxId) {
          setSaleDate(voucherDate);
          setSequence(String(t.sequence ?? ""));
          templateSequence.current = t.sequence ?? null;
          dateAppliedFor.current = templateTxId;
        }
        setCustomerId(t.customer.id);
        setSavedBuyer(t.buyer?.id ? { id: t.buyer.id, name: t.buyer.name } : null);
        setBuyerId(t.buyer?.id || me?.id || "");
        setCustomerInvoiceRef(t.customerInvoiceRef ?? "");
        setSaleSubtotalDiscountPercent(
          t.entrySource === "CUSTOMER_INVOICE_T2" ? "0" : String(t.saleSubtotalDiscountPercent ?? 0),
        );
        loadedEntrySource.current = t.entrySource;
        loadedLocationId.current = t.locationId ?? "";
        if (t.locationId) setLocationId(t.locationId);
        loadedLineIds.current = t.lines.map((ln) => ln.id);
        const filled = t.lines.map((ln) => ({
          key: uid("sit1"),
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
          t.customer.id,
          String(t.saleDate).slice(0, 10),
          t.sequence ?? null,
          Number(t.saleSubtotalDiscountPercent ?? 0),
        );
        lineSaveTried.current = false;
        const pad = Math.max(0, 5 - filled.length);
        savedLineKeys.current = new Set(filled.map((row) => row.key));
        importedLineKeys.current.clear();
        setRows([...filled, ...Array.from({ length: pad }, () => emptyRow())]);
        setTemplateMsg(
          `အရင် အရောင်း(Voucher) (${filled.length} လိုင်း) ကို ဖွင့်ထားပါတယ်။ လိုင်း၊ ဈေး၊ လျှော့ဈေးနဲ့ ရက်စွဲကို ပြင်ပြီး Save နှိပ်ပါ။`,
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
  const gross = useMemo(() => rows.reduce((s, r) => {
    if (!r.itemId || !r.unitId) return s;
    const a = lineAmountPreview(r.quantity, r.unitPrice, r.discountPercent);
    return a != null ? s + a : s;
  }, 0), [rows]);
  const net = useMemo(() => {
    const g = roundMoney2(gross);
    const d = Number(saleSubtotalDiscountPercent.trim().replace(/,/g, ""));
    if (!Number.isFinite(d) || d < 0 || d >= 100) return g;
    return roundMoney2(g * (1 - d / 100));
  }, [gross, saleSubtotalDiscountPercent]);
  const cashDownPreview = useMemo(() => {
    if (settlement !== "CASH_DOWN_PCT") return null;
    const p = Number(cashDownPercent.trim().replace(/,/g, ""));
    if (!Number.isFinite(p) || p <= 0) return null;
    return p >= 100 ? net : roundMoney2((net * p) / 100);
  }, [settlement, cashDownPercent, net]);

  function focusLineCell(row: number, col: number) {
    focusMarkedCell("data-svline-row", "data-svline-col", row, col);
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
    const current = rowsRef.current[idx];
    if (!current) return;
    const next = { ...current, ...patch };
    let fill = false;
    let unitChanged = false;
    if (patch.unitPrice != null && patch.itemId == null && patch.unitId == null) {
      priceEdited.current.add(current.key);
      priceEpoch.current[current.key] = (priceEpoch.current[current.key] ?? 0) + 1;
    }
    if (patch.itemId != null && patch.itemId !== current.itemId) {
      const unit = itemById.get(patch.itemId)?.units[0];
      next.unitId = unit?.id ?? "";
      next.unitPrice = salePriceOnItemPick(unit?.salePrice, undefined);
      priceEdited.current.delete(current.key);
      savedLineKeys.current.delete(current.key);
      importedLineKeys.current.delete(current.key);
      priceEpoch.current[current.key] = (priceEpoch.current[current.key] ?? 0) + 1;
      fill = Boolean(next.unitId && customerId);
    } else if (patch.unitId != null && patch.unitId !== current.unitId) {
      const it = itemById.get(next.itemId);
      const oldUnit = it?.units.find((unit) => unit.id === current.unitId);
      const newUnit = it?.units.find((unit) => unit.id === patch.unitId);
      if (newUnit) next.unitPrice = salePriceOnUnitChange(current.unitPrice, oldUnit, newUnit);
      priceEpoch.current[current.key] = (priceEpoch.current[current.key] ?? 0) + 1;
      unitChanged = true;
    }
    const list = rowsRef.current.map((row, index) => (index === idx ? next : row));
    rowsRef.current = list;
    setRows(list);
    if (fill && customerId && next.unitId) {
      if (!next.unitPrice) void fillItemPrice(next.key, next.itemId, next.unitId, customerId);
      void loadPriceHistory(next.key, next.itemId, next.unitId, customerId, true);
      return;
    }
    if (!unitChanged) return;
    if (historyOpenKey === current.key && next.unitId && customerId) void loadPriceHistory(next.key, next.itemId, next.unitId, customerId, false);
    else setHistoryState((prev) => (prev?.rowKey === current.key ? null : prev));
  }

  async function fillItemPrice(rowKey: string, itemId: string, unitId: string, partyId: string) {
    if (!partyId) return;
    const epoch = (priceEpoch.current[rowKey] = (priceEpoch.current[rowKey] ?? 0) + 1);
    try {
      const data = await api<{ found: boolean; unitId?: string; unitPrice?: string }>(
        `/api/sales/last-line?customerId=${encodeURIComponent(partyId)}&itemId=${encodeURIComponent(itemId)}`,
      );
      if (priceEpoch.current[rowKey] !== epoch || customerIdRef.current !== partyId) return;
      const live = rowsRef.current.find((row) => row.key === rowKey);
      if (!live || live.itemId !== itemId || live.unitId !== unitId) return;
      if (priceEdited.current.has(rowKey) || savedLineKeys.current.has(rowKey) || importedLineKeys.current.has(rowKey)) return;
      if (!data.found || !data.unitPrice) return;
      const units = itemById.get(itemId)?.units ?? [];
      const source = units.find((unit) => unit.id === data.unitId);
      const target = unitId ? units.find((unit) => unit.id === unitId) : undefined;
      const sameUnit = !unitId || unitId === data.unitId;
      const converted =
        !sameUnit && source && target
          ? rescaleUnitPrice(String(data.unitPrice), source.quantityInBase, target.quantityInBase)
          : null;
      const raw = sameUnit ? String(data.unitPrice) : converted;
      const price = salePriceOnItemPick(target?.salePrice, raw);
      if (!price) return;
      const nextUnitId = Number(target?.salePrice) > 0 ? unitId : unitId || data.unitId || "";
      setRows((prev) => {
        const next = prev.map((row) => (row.key === rowKey && row.itemId === itemId && row.unitId === unitId ? { ...row, unitId: nextUnitId, unitPrice: price } : row));
        rowsRef.current = next;
        return next;
      });
    } catch {
      // Keep the row if the last price cannot be read.
    }
  }

  async function loadPriceHistory(rowKey: string, itemId: string, unitId: string, partyId: string, applyLatest: boolean) {
    if (!partyId) return;
    const epoch = applyLatest ? (fillEpoch.current[rowKey] = (fillEpoch.current[rowKey] ?? 0) + 1) : (fillEpoch.current[rowKey] ?? 0);
    setHistoryState((current) => {
      const same = current?.rowKey === rowKey && current.itemId === itemId && current.unitId === unitId && current.customerId === partyId;
      return {
        rowKey,
        itemId,
        unitId,
        customerId: partyId,
        loading: true,
        error: null,
        latest: same ? current.latest : null,
        changes: same ? current.changes : [],
      };
    });
    try {
      const params = new URLSearchParams({ itemId, unitId, customerId: partyId });
      if (templateTxId && !importFresh.current) params.set("excludeTransactionId", templateTxId);
      const data = await api<SalePriceHistory>(`/api/sales/price-history?${params.toString()}`);
      const live = rowsRef.current.find((row) => row.key === rowKey);
      if (!live || live.itemId !== itemId || live.unitId !== unitId || customerIdRef.current !== partyId) return;
      if (applyLatest && fillEpoch.current[rowKey] !== epoch) return;
      setHistoryState({ rowKey, itemId, unitId, customerId: partyId, loading: false, error: null, latest: data.latest, changes: data.changes });
    } catch (caught) {
      const live = rowsRef.current.find((row) => row.key === rowKey);
      if (!live || live.itemId !== itemId || live.unitId !== unitId || customerIdRef.current !== partyId) return;
      setHistoryState({
        rowKey,
        itemId,
        unitId,
        customerId: partyId,
        loading: false,
        error: caught instanceof Error ? caught.message : "ဈေးမှတ်တမ်း မဖတ်နိုင်ပါ",
        latest: null,
        changes: [],
      });
    }
  }

  function applyHistoryPrice(rowKey: string, unitPrice: string) {
    const live = rowsRef.current.find((row) => row.key === rowKey);
    const loaded = historyState;
    if (!live || !loaded || loaded.rowKey !== rowKey) return;
    if (loaded.itemId !== live.itemId || loaded.unitId !== live.unitId || loaded.customerId !== customerIdRef.current) return;
    priceEdited.current.add(rowKey);
    fillEpoch.current[rowKey] = (fillEpoch.current[rowKey] ?? 0) + 1;
    priceEpoch.current[rowKey] = (priceEpoch.current[rowKey] ?? 0) + 1;
    setRows((prev) => prev.map((row) => (row.key === rowKey ? { ...row, unitPrice } : row)));
  }

  function togglePriceHistory(row: Row) {
    if (!row.itemId || !row.unitId || !customerId) return;
    if (historyOpenKey === row.key) {
      setHistoryOpenKey(null);
      return;
    }
    setHistoryOpenKey(row.key);
    void loadPriceHistory(row.key, row.itemId, row.unitId, customerId, false);
  }

  useEffect(() => {
    if (customerId) {
      for (const row of rowsRef.current) {
        if (!row.itemId || row.lineId || priceEdited.current.has(row.key)) continue;
        if (savedLineKeys.current.has(row.key) || importedLineKeys.current.has(row.key)) continue;
        const item = items.find((entry) => entry.id === row.itemId);
        const selected = item?.units.find((unit) => unit.id === row.unitId) ?? item?.units[0];
        if (salePriceOnItemPick(selected?.salePrice, undefined)) {
          priceEpoch.current[row.key] = (priceEpoch.current[row.key] ?? 0) + 1;
          continue;
        }
        void fillItemPrice(row.key, row.itemId, row.unitId, customerId);
      }
    }
    const openRow = historyOpenKey ? rowsRef.current.find((row) => row.key === historyOpenKey) : undefined;
    if (customerId && openRow?.itemId && openRow.unitId) {
      void loadPriceHistory(openRow.key, openRow.itemId, openRow.unitId, customerId, false);
    } else {
      setHistoryState((prev) => (prev && prev.customerId !== customerId ? null : prev));
    }
  }, [customerId]);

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

  async function submit(print: boolean) {
    pendingPrint.current = print;
    setError(null); setMessage(null);
    if (!customerId) return setError("ဝယ်သူ/ဖောက်သည် ရွေးပါ။");
    const filled = rows.filter((r) => r.itemId || r.unitId || r.quantity.trim() || r.unitPrice.trim());
    if (!filled.length) return setError("အနည်းဆုံး လိုင်းတစ်ကြောင်းဖြည့်ပါ။");
    for (let i = 0; i < filled.length; i += 1) {
      const r = filled[i]!;
      if (!r.itemId) return setError(`လိုင်း ${i + 1}: အမျိုးအမည်ရွေးပါ။`);
      if (!r.unitId) return setError(`လိုင်း ${i + 1}: ယူနစ်ရွေးပါ။`);
      const q = Number(r.quantity);
      const p = Number(r.unitPrice);
      const disc = Number(r.discountPercent);
      if (!Number.isFinite(q) || q <= 0) return setError(`လိုင်း ${i + 1}: ဦးရေ မှန်ကန်စွာဖြည့်ပါ။`);
      if (!Number.isFinite(p) || p < 0) return setError(`လိုင်း ${i + 1}: ဈေး မှန်ကန်စွာဖြည့်ပါ။`);
      if (!Number.isFinite(disc) || disc < 0 || disc > 100) return setError(`လိုင်း ${i + 1}: Discount % ကို 0 မှ 100 အတွင်း ဖြည့်ပါ။`);
    }
    const d = Number(saleSubtotalDiscountPercent.trim().replace(/,/g, ""));
    if (!Number.isFinite(d) || d < 0 || d >= 100) return setError("Customer နှုတ် % ကို 0 မှ 100 မတိုင်ခင် (သို့မဟုတ် 0) ဖြည့်ပါ။");
    const netTotal = roundMoney2(net);
    if (settlement === "PARTIAL_PAY") {
      const pay = Number(paymentAmount.trim().replace(/,/g, ""));
      if (!Number.isFinite(pay) || pay <= 0) return setError("ပထမပေးငွေ ပမာဏကို 0 ထက်ကြီးအောင် ဖြည့်ပါ။");
      if (netTotal <= 0) return setError("Net စုစုပေါင်း မရှိသေးပါ — လိုင်းနှင့် customer % စစ်ပါ။");
      if (roundMoney2(pay) >= netTotal) return setError("ပထမပေးငွေသည် net စုစုပေါင်းထက် နည်းရမယ်။ အပြည့်ပေးမယ်ဆိုရင် Cash Down ရွေးပါ။");
    }
    if (settlement === "CASH_DOWN_PCT") {
      if (netTotal <= 0) return setError("Net စုစုပေါင်း မရှိသေးပါ။");
      const pct = Number(String(cashDownPercent).trim().replace(/,/g, ""));
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return setError("Cash down % ကို 1 မှ 100 အတွင်း ဖြည့်ပါ။");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(saleDate)) return setError("ရက်စွဲ ဖြည့်ပါ။");
    if (!confirmStock.current && defaults.negativeStockMode !== "ALLOW") {
      const requested = new Map<string, number>();
      for (const row of filled) {
        const item = items.find((entry) => entry.id === row.itemId);
        const unit = item?.units.find((entry) => entry.id === row.unitId);
        const qty = Number(row.quantity);
        const base = Number(unit?.quantityInBase ?? 1);
        if (!item || !Number.isFinite(qty) || !Number.isFinite(base)) continue;
        requested.set(row.itemId, (requested.get(row.itemId) ?? 0) + qty * base);
      }
      const shortages: StockShortage[] = [];
      for (const [itemId, requestedBase] of requested) {
        const item = items.find((entry) => entry.id === itemId);
        if (item?.onHandBase == null) continue;
        const onHand = Number(item.onHandBase);
        if (!item || !(requestedBase > onHand + 1e-9)) continue;
        shortages.push({
          itemName: item.name,
          onHandBase: String(item.onHandBase ?? "0"),
          requestedQty: String(requestedBase),
          unitLabel: item.units.find((unit) => Number(unit.quantityInBase) === 1)?.label ?? item.units[0]?.label ?? "",
          requestedBase: String(requestedBase),
          baseUnitLabel: item.units.find((unit) => Number(unit.quantityInBase) === 1)?.label ?? item.units[0]?.label ?? "",
        });
      }
      if (shortages.length) {
        if (defaults.negativeStockMode === "WARN") {
          setStockWarn(shortages);
          setError(shortageMessage(shortages));
          return;
        }
        setError(shortageMessage(shortages));
        return;
      }
    }
    if (
      templateTxId &&
      !importFresh.current &&
      loadedEntrySource.current !== "CUSTOMER_INVOICE_T1" &&
      filled.some((r) => Boolean(r.lineId) && r.originalItemId !== r.itemId)
    ) {
      return setError("ဒီရက်စွဲမှာ တစ်ခြားအရောင်းရှိပြီးသားပါ။ Sequence ပြောင်းပါ။");
    }
    pendingPrint.current = print;
    setSaving(true);
    try {
      const seqRaw = Number(sequence);
      const seqOk = sequence.trim() && Number.isFinite(seqRaw) && seqRaw > 0 ? seqRaw : undefined;
      const seqForLines = seqOk ?? templateSequence.current ?? undefined;
      if (templateTxId && !importFresh.current) {
        await api(`/api/sales/transactions/${templateTxId}`, {
          method: "PATCH",
          json: {
            customerId,
            buyerId: buyerId || null,
            customerInvoiceRef: customerInvoiceRef.trim() || null,
            saleSubtotalDiscountPercent: d,
            saleDate,
            ...(seqOk != null ? { sequence: seqOk } : {}),
          },
        });
        const headerSame =
          !lineSaveTried.current &&
          loadedHead.current === headValues(customerId, saleDate, seqOk ?? templateSequence.current, d);
        lineSaveTried.current = true;
        const kept = new Set<string>();
        for (const r of filled) {
          const sameItem = Boolean(r.lineId && r.originalItemId === r.itemId);
          if (r.lineId && sameItem) {
            kept.add(r.lineId);
            // Line rows also carry the voucher date into stock, so skip only when the header is unchanged.
            if (headerSame && r.loaded === lineValues(r)) continue;
            await api(`/api/sales/lines/${r.lineId}`, {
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
              await api(`/api/sales/lines/${r.lineId}`, { method: "DELETE" });
              kept.add(r.lineId);
            }
            await api("/api/sales/lines", {
              method: "POST",
              json: {
                customerId,
                saleDate,
                sequence: seqForLines ?? 1,
                itemId: r.itemId,
                unitId: r.unitId,
                quantity: r.quantity.trim(),
                unitPrice: r.unitPrice.trim(),
                discountPercent: r.discountPercent.trim() || "0",
                buyerId: buyerId || null,
                ...(locationId && locationId !== loadedLocationId.current ? { locationId } : {}),
                entrySource: "CUSTOMER_INVOICE_T1",
                saleSubtotalDiscountPercent: d,
              },
            });
          }
        }
        for (const id of loadedLineIds.current) {
          if (!kept.has(id)) await api(`/api/sales/lines/${id}`, { method: "DELETE" });
        }
        setMessage("အရောင်း(Voucher) ကို ပြင်ပြီးပါပြီ။");
        nav(`/sales/transactions/${templateTxId}${print ? "?print=1" : ""}`);
        return;
      }
      const body: Record<string, unknown> = {
        customerId,
        saleDate,
        settlement,
        customerInvoiceRef: customerInvoiceRef.trim() || null,
        saleSubtotalDiscountPercent: d,
        lines: filled.map((r) => ({
          itemId: r.itemId, unitId: r.unitId,
          quantity: r.quantity.trim(), unitPrice: r.unitPrice.trim(),
          discountPercent: r.discountPercent.trim() || "0",
        })),
      };
      if (settlement === "CASH_DOWN") body.paymentDate = paymentDate;
      if (settlement === "PARTIAL_PAY") { body.paymentDate = paymentDate; body.paymentAmount = roundMoney2(Number(paymentAmount.trim().replace(/,/g, ""))); }
      if (settlement === "CASH_DOWN_PCT") { body.paymentDate = paymentDate; body.cashDownPercent = Number(cashDownPercent.trim().replace(/,/g, "")); }
      if (seqOk != null) body.sequence = seqOk;
      if (buyerId) body.buyerId = buyerId;
      if (locationId) body.locationId = locationId;
      if (confirmStock.current) body.confirmNegativeStock = true;
      const created = await api<{ id: string }>("/api/sales/customer-invoice-t1", { method: "POST", json: body });
      confirmStock.current = false;
      setMessage("သိမ်းပြီးပါပြီ။");
      nav(`/sales/transactions/${created.id}${settlement === "FULL_CREDIT" || print ? "?print=1" : ""}`);
    } catch (e) {
      if (isNegativeStockWarn(e)) {
        setStockWarn((e.shortages as StockShortage[]) ?? []);
        setError(shortageMessage((e.shortages as StockShortage[]) ?? []));
      } else {
        setError(e instanceof Error ? e.message : "Save failed");
      }
    } finally { setSaving(false); }
  }

  function exportWorkbook() {
    const party = customers.find((c) => c.id === customerId);
    const buyer = buyers.find((b) => b.id === buyerId);
    downloadVoucherWorkbook(
      {
        date: saleDate,
        party: party ? displayLabel(party) : "",
        invoiceNo: customerInvoiceRef,
        discountPercent: saleSubtotalDiscountPercent,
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
      "sale-voucher.xlsx",
      "ဝယ်သူ/ဖောက်သည်",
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
        kind: "sale",
        items,
        parties: customers,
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
        kind: "sale",
        existingRows: rows,
        isOccupied: rowOccupied,
        getKey: (row) => row.key,
        createRow: (line) => ({
          key: uid("sit1"),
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
      if (plan.date) setSaleDate(plan.date);
      if (plan.invoiceNo) setCustomerInvoiceRef(plan.invoiceNo);
      if (plan.discountPercent) setSaleSubtotalDiscountPercent(plan.discountPercent);
      if (created) {
        setCustomers((prev) =>
          prev.some((row) => row.id === created.id) ? prev : [...prev, created].sort((a, b) => a.name.localeCompare(b.name)),
        );
        setCustomerId(created.id);
      } else if (plan.partyId) setCustomerId(plan.partyId);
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
      setError(e instanceof Error ? e.message : "ဝယ်သူ/ဖောက်သည် အသစ်မထည့်နိုင်ပါ");
    } finally {
      setImporting(false);
      clearImportFile();
    }
  }

  async function useCustomerName(raw: string, forceNew = false) {
    const trimmed = raw.trim();
    if (!trimmed) {
      setCustomerId("");
      return;
    }
    const known = customers.find(
      (c) =>
        c.name.trim().toLowerCase() === trimmed.toLowerCase() ||
        displayLabel(c).trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (known) {
      setCustomerId(known.id);
      return;
    }
    if (!forceNew) {
      const fuzzy = customers.find(
        (c) =>
          c.name.toLowerCase().includes(trimmed.toLowerCase()) ||
          displayLabel(c).toLowerCase().includes(trimmed.toLowerCase()),
      );
      if (fuzzy) {
        setCustomerId(fuzzy.id);
        return;
      }
    }
    try {
      const created = await ensureParty("customers", trimmed);
      setCustomers((prev) =>
        prev.some((row) => row.id === created.id)
          ? prev
          : [...prev, created].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setCustomerId(created.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "ဝယ်သူ/ဖောက်သည် အသစ်မထည့်နိုင်ပါ");
    }
  }

  if (loading) return <div className="main"><p className="muted">လုပ်ဆောင်နေပါတယ်…</p></div>;
  if (isReadOnlyRole(user?.role)) return <Navigate to="/sales/transactions" replace />;

  return (
    <div className="book-entry voucher-sheet">
      <h2 className="visually-hidden">အရောင်းသွင်း</h2>
      <div className="voucher-bar">
        <EntrySwitch kind="sale" />
        <label className="voucher-bar__field">
          <span>ဘောက်ချာနံပါတ်</span>
          <input className="voucher-bar__inv" value={customerInvoiceRef} onChange={(e) => setCustomerInvoiceRef(e.target.value)} placeholder="INV-2024-001" />
        </label>
        <label className="voucher-bar__field">
          <span>ရက်စွဲ</span>
          <input className="voucher-bar__date" type="date" value={saleDate} onChange={(e) => { headerEdited.current = true; setSaleDate(e.target.value); }} />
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
          <button type="button" className="btn btn-ghost voucher-bar__help" aria-expanded={helpOpen} aria-controls="sale-voucher-help" title="အသုံးပြုပုံ" onClick={() => setHelpOpen((open) => !open)}>?</button>
        </div>
      </div>
      {helpOpen && (
        <div className="book-help" id="sale-voucher-help" role="dialog" aria-label="အသုံးပြုပုံ">
          <div className="book-help__bar">
            <strong>အသုံးပြုပုံ</strong>
            <button type="button" className="btn btn-ghost" onClick={() => setHelpOpen(false)}>ပိတ်မည်</button>
          </div>
          <p className="muted">လိုင်းတိုင်းရိုက်တဲ့ပုံစံက <Link to="/sales/entry">အရောင်း(Book)</Link> ပါ။</p>
          <p className="muted">လိုင်းပေါ်နှိပ်ပြီး အပေါ် သို့မဟုတ် အောက်မှာ လိုင်းထပ်ထည့်ပါ။ မလိုတဲ့လိုင်းကို ဖျက်ပါ။</p>
        </div>
      )}
      {items.length === 0 ? <p className="error">အမျိုးအမည် မရှိသေးပါ — {ITEMS_MASTER_LABEL} မှာ အရင်ထည့်ပါ။</p> : (
        <div className="voucher-sheet__meta">
          <label className="voucher-bar__field voucher-sheet__party">
            <span>ဝယ်သူ/ဖောက်သည်</span>
            <CellAutocomplete value={customers.find((c) => c.id === customerId) ? displayLabel(customers.find((c) => c.id === customerId)!) : ""} options={customers.map((c) => ({ id: c.id, label: displayLabel(c) }))} placeholder="ဝယ်သူ/ဖောက်သည်..." onChange={(text) => { if (!customers.some((c) => displayLabel(c) === text)) setCustomerId(""); }} onSelect={(opt) => setCustomerId(opt.id)} onCreate={(name) => { void useCustomerName(name, true); }} onBlur={(typed) => { void useCustomerName(typed); }} />
          </label>
          <label className="voucher-bar__field">
            <span>နှုတ် %</span>
            <input className="voucher-bar__seq" value={saleSubtotalDiscountPercent} onChange={(e) => setSaleSubtotalDiscountPercent(e.target.value)} placeholder="0" />
          </label>
          <label className="voucher-bar__field voucher-sheet__party">
            <span>ရောင်းပေးသူ/ဝယ်ပေးသူ</span>
            <CellAutocomplete value={buyerFieldLabel(buyerId, buyers, me, savedBuyer)} options={buyerFieldOptions(buyers, [me, savedBuyer])} placeholder="ရောင်းပေးသူ..." onChange={(text) => { if (!text.trim()) setBuyerId(""); }} onSelect={(opt) => setBuyerId(opt.id)} />
          </label>
          {me && <button type="button" className="btn btn-line" onClick={() => setBuyerId(me.id)}>{me.name}</button>}
        </div>
      )}
      {items.length > 0 && (
        <SettlementFields
          name="sit1-settle"
          settlement={settlement}
          onSettlement={(value) => { headerEdited.current = true; setSettlement(value); }}
          paymentDate={paymentDate}
          onPaymentDate={setPaymentDate}
          paymentAmount={paymentAmount}
          onPaymentAmount={setPaymentAmount}
          cashDownPercent={cashDownPercent}
          onCashDownPercent={setCashDownPercent}
          preview={cashDownPreview != null ? cashDownPreview.toLocaleString() : null}
        />
      )}
      {templateMsg && <p className="muted book-entry__flash">{templateMsg}</p>}
      {items.length > 0 && (
        <div className="sales-grid-root book-grid">
          <div className="sgrid-toolbar book-toolbar" aria-label={`လက်ရှိလိုင်း ${activeRow + 1} · လိုင်းထပ်ထည့်မည်`}>
            <button type="button" className="btn btn-line" title="ယခုမျဉ်းအပေါ်မှာလိုင်းထပ်ထည့်မည်" onClick={() => insertRowAbove(activeRow)}><ArrowUp size={15} aria-hidden />အပေါ်</button>
            <button type="button" className="btn btn-line" title="ယခုမျဉ်းအောက်မှာလိုင်းထပ်ထည့်မည်" onClick={() => insertRowBelow(activeRow)}><ArrowDown size={15} aria-hidden />အောက်</button>
            <button type="button" className="btn btn-export" title="Excel ဖိုင်အဖြစ် ထုတ်မယ်" onClick={exportWorkbook}><Upload size={15} aria-hidden />Excel ထုတ်</button>
            <button type="button" className="btn btn-export" title="Excel ဖိုင်ကနေ ဘောက်ချာထဲ သွင်းမယ်" disabled={importing || importPreview !== null} onClick={() => fileRef.current?.click()}><Download size={15} aria-hidden />{importing ? "သွင်းနေသည်…" : "Excel သွင်း"}</button>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) void importWorkbook(file); }} />
          </div>
          <div className="sales-grid-wrap" ref={lineWrapRef}>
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
                {rows.map((r, i) => {
                  const it = itemById.get(r.itemId);
                  const amt = lineAmountPreview(r.quantity, r.unitPrice, r.discountPercent);
                  const historyLive =
                    historyState != null &&
                    historyState.rowKey === r.key &&
                    historyState.itemId === r.itemId &&
                    historyState.unitId === r.unitId &&
                    historyState.customerId === customerId
                      ? historyState
                      : null;
                  return (
                    <tr key={r.key} className={historyOpenKey === r.key ? "price-history-open" : undefined} data-line-index={i} onPointerDownCapture={() => setActiveRow(i)} onFocusCapture={() => setActiveRow(i)}>
                      <td>
                        <CellAutocomplete row={i} col={0} rowAttr="data-svline-row" colAttr="data-svline-col" value={it ? displayLabel(it) : ""} options={items.map((x) => ({ id: x.id, label: displayLabel(x) }))} placeholder="အမျိုးအမည်..." onSelect={(opt) => updateRow(i, { itemId: opt.id })} onGridKeyDown={(e) => onLineKey(e, i, 0)} />
                      </td>
                      <td className="num">
                        <input data-svline-row={i} data-svline-col={1} value={r.quantity} onChange={(e) => updateRow(i, { quantity: e.target.value })} onKeyDown={(e) => onLineKey(e, i, 1)} />
                      </td>
                      <td>
                        <CellAutocomplete row={i} col={2} rowAttr="data-svline-row" colAttr="data-svline-col" readOnly={!it} value={it?.units.find((u) => u.id === r.unitId) ? unitChoiceLabel(it.units.find((u) => u.id === r.unitId)!, it.units) : ""} options={(it?.units ?? []).map((u) => ({ id: u.id, label: unitChoiceLabel(u, it?.units ?? []) }))} placeholder="ယူနစ်..." onSelect={(opt) => updateRow(i, { unitId: opt.id })} onGridKeyDown={(e) => onLineKey(e, i, 2)} />
                      </td>
                      <td className="voucher-price-td num">
                        <div className="voucher-price">
                          <input data-svline-row={i} data-svline-col={3} value={r.unitPrice} onChange={(e) => updateRow(i, { unitPrice: e.target.value })} onKeyDown={(e) => onLineKey(e, i, 3)} />
                          <button type="button" className="btn btn-ghost book-row-icon" aria-expanded={historyOpenKey === r.key} aria-label={historyOpenKey === r.key ? "ပိတ်" : "မှတ်တမ်း"} title={historyOpenKey === r.key ? "ပိတ်" : "မှတ်တမ်း"} disabled={!r.itemId || !r.unitId || !customerId} onClick={() => togglePriceHistory(r)}>
                            <History size={16} aria-hidden />
                          </button>
                          {historyOpenKey === r.key && (
                            <div className="price-history-panel price-history-panel--pair" role="region" aria-label="ဈေးမှတ်တမ်း">
                              <header>
                                <strong>ဈေးမှတ်တမ်း</strong>
                                <button type="button" className="btn btn-ghost" onClick={() => setHistoryOpenKey(null)}>ပိတ်မည်</button>
                              </header>
                              <p className="muted">ဒီဝယ်သူ/ဖောက်သည် ရဲ့ နောက်ဆုံး ဈေးပြောင်း ၅ ခု။ တူသောဈေးကို ထပ်မပြပါ။</p>
                              {historyLive?.loading ? <p className="muted">ဖတ်နေသည်...</p> : null}
                              {historyLive?.error ? <p className="status-error">{historyLive.error}</p> : null}
                              {historyLive && !historyLive.loading && !historyLive.error && historyLive.changes.length === 0 ? <p className="muted">ဈေးပြောင်းမှတ်တမ်း မရှိသေးပါ။</p> : null}
                              {historyLive && historyLive.changes.length > 0 ? (
                                <>
                                  <div className="price-history-head"><span>ရက်စွဲ</span><span>ဈေး</span></div>
                                  <ul className="price-history-list">
                                    {historyLive.changes.map((point) => (
                                      <li key={point.lineId}>
                                        <button type="button" onClick={() => applyHistoryPrice(r.key, point.unitPrice)}>
                                          <span>{point.saleDate}</span>
                                          <span>{point.unitPrice}</span>
                                        </button>
                                        {point.sourceUnitId !== r.unitId ? <p className="muted">မူရင်း {point.sourceUnitPrice} / {point.sourceUnitLabel}</p> : null}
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
                        <input data-svline-row={i} data-svline-col={4} value={r.discountPercent} onChange={(e) => updateRow(i, { discountPercent: e.target.value })} onKeyDown={(e) => onLineKey(e, i, 4)} />
                      </td>
                      <td className="num"><div className="amount-cell">{amt != null ? amt.toLocaleString() : ""}</div></td>
                      <td className="book-actions">
                        <button type="button" className="btn btn-ghost book-row-delete" aria-label="ဖျက်" title="ဖျက်" onClick={() => deleteRow(i)}><Trash2 size={16} aria-hidden /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="entry-actionbar book-totals">
            <span>စုစုပေါင်း {roundMoney2(gross).toLocaleString()} ကျပ်</span>
            <strong>အသားတင် {net.toLocaleString()} ကျပ်</strong>
            <div className="book-totals__actions">
              <button type="button" className="btn btn-line" disabled={saving} onClick={() => void submit(true)}>{saving ? "သိမ်းနေသည်…" : "ပုံနှိပ်မယ်"}</button>
              <button type="button" className="btn btn-delete" disabled={saving} onClick={() => setCancelOpen(true)}>ပယ်ဖျက်</button>
              <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void submit(false)}>{saving ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}</button>
            </div>
          </div>
        </div>
      )}
      {importPreview ? (
        <VoucherImportDialog
          kind="sale"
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
          setCustomerId("");
          setCustomerInvoiceRef("");
          setBuyerId("");
          setSavedBuyer(null);
          setLocationId(defaultId);
          setSaleDate(defaults.suggestedDate || todayYangon());
          resetPaymentDate();
          setPaymentAmount("");
          setCashDownPercent("30");
          setSaleSubtotalDiscountPercent("0");
          setSettlement(defaults.defaultSettlement);
          setSequence("");
          setMessage(null);
          setError(null);
          setStockWarn(null);
          confirmStock.current = false;
          pendingPrint.current = false;
          headerEdited.current = false;
          setCancelOpen(false);
          onCancelled();
          nav("/sales/customer-invoice-t1");
        }}
      />
      <ConfirmDialog
        open={Boolean(stockWarn)}
        title="လက်ကျန်မလောက်ပါ"
        body={stockWarn ? shortageMessage(stockWarn) : ""}
        confirmLabel="ဆက်ရောင်းမည်"
        onClose={() => setStockWarn(null)}
        onConfirm={() => {
          confirmStock.current = true;
          setStockWarn(null);
          void submit(pendingPrint.current);
        }}
      />
    </div>
  );
}