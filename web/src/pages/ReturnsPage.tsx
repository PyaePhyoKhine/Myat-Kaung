import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { returnSavedNotice, returnStockEffect } from "../lib/returnNotice";
import { useAuth } from "../auth/AuthContext";
import { canEditModule, canViewModule } from "../auth/access";
import { isAdminRole } from "../auth/roles";
import { compareDecimal, convertQtyByBase } from "../lib/decimalText";
import { todayYangon } from "../lib/format";
import { outstandingAmount } from "../lib/payStatus";
import { invoiceReturnAmounts } from "../lib/returnAmount";
import { pickDefaultMoneyAccountId } from "../lib/useMoneyAccounts";

type Kind = "sales" | "purchases";
type ListRow = {
  id: string;
  sequence: number;
  totalAmount?: string;
  saleDate?: string;
  purchaseDate?: string;
  customer?: { name: string };
  supplier?: { name: string };
};
type DetailLine = {
  id: string;
  quantity: string;
  unitPrice: string;
  lineAmount: string;
  item: { id?: string; name: string };
  unit: { id?: string; label: string; quantityInBase?: string };
};
type ItemUnit = { id: string; label: string; quantityInBase: string };
type Item = { id: string; name: string; units: ItemUnit[] };
type ReturnHistory = {
  id: string;
  returnDate: string;
  refundDate?: string | null;
  refundAmount: string;
  arReduction?: string;
  apReduction?: string;
  appliedToTransactionId?: string | null;
  sale?: { id: string; sequence: number; saleDate?: string; customer?: { name: string } };
  purchase?: { id: string; sequence: number; purchaseDate?: string; supplier?: { name: string } };
  moneyAccount?: { name: string } | null;
  lines: Array<{ quantity: string; item: { name: string }; unit: { label: string } }>;
};
type Detail = {
  id: string;
  sequence: number;
  locationId: string | null;
  totalAmount: string;
  receivedAmount?: string;
  paidAmount?: string;
  returnCredit?: string;
  saleDate?: string;
  purchaseDate?: string;
  customer?: { name: string };
  supplier?: { name: string };
  location?: { name: string } | null;
  lines: DetailLine[];
};

function money(value: number) {
  if (!Number.isFinite(value)) return "—";
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

export function ReturnsPage() {
  const { user } = useAuth();
  const admin = isAdminRole(user?.role);
  const salesView = canViewModule(user?.role, user?.permissions, "sales");
  const purchaseView = canViewModule(user?.role, user?.permissions, "purchases");
  const salesEdit = canEditModule(user?.role, user?.permissions, "sales");
  const purchaseEdit = canEditModule(user?.role, user?.permissions, "purchases");
  const stockView = canViewModule(user?.role, user?.permissions, "stock");
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("kind");
  const kind: Kind =
    requested === "purchases" && purchaseView
      ? "purchases"
      : requested === "sales" && salesView
        ? "sales"
        : salesView
          ? "sales"
          : "purchases";
  const [rows, setRows] = useState<ListRow[]>([]);
  const [selected, setSelected] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [unitChoice, setUnitChoice] = useState<Record<string, string>>({});
  const [items, setItems] = useState<Item[]>([]);
  const [history, setHistory] = useState<ReturnHistory[]>([]);
  const [returnDate, setReturnDate] = useState(() => todayYangon());
  const [refundDate, setRefundDate] = useState(() => todayYangon());
  const [reason, setReason] = useState("");
  const [refundAmount, setRefundAmount] = useState("0");
  const [confirmedCosts, setConfirmedCosts] = useState<Record<string, string>>({});
  const [moneyAccountId, setMoneyAccountId] = useState("");
  const [moneyAccounts, setMoneyAccounts] = useState<Array<{ id: string; name: string; kind: string }>>([]);
  const [appliedToTransactionId, setAppliedToTransactionId] = useState("");
  const [applyVouchers, setApplyVouchers] = useState<Array<{ id: string; sequence: number; date: string; outstanding: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const chooseRequest = useRef(0);
  const loadedKind = useRef<Kind | null>(null);

  const canUse = kind === "sales" ? salesView : purchaseView;
  const canSave = kind === "sales" ? salesEdit : purchaseEdit;

  useEffect(() => {
    if (searchParams.get("kind") === kind) return;
    setSearchParams({ kind }, { replace: true });
  }, [kind, searchParams, setSearchParams]);

  useEffect(() => {
    chooseRequest.current += 1;
    loadedKind.current = null;
    setRows([]);
    setSelected("");
    setDetail(null);
    setQty({});
    setUnitChoice({});
    setConfirmedCosts({});
    if (!canUse) return;
    let live = true;
    const requestKind = kind;
    void Promise.all([
      api<ListRow[]>(requestKind === "sales" ? "/api/sales/transactions" : "/api/purchases/transactions"),
      api<Item[]>("/api/items"),
      api<ReturnHistory[]>(requestKind === "sales" ? "/api/returns/sales" : "/api/returns/purchases"),
    ])
      .then(([data, itemRows, returnRows]) => {
        if (!live) return;
        setRows(data);
        setItems(itemRows);
        setHistory(returnRows);
      })
      .catch((err) => {
        if (live) setError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ");
      });
    return () => {
      live = false;
    };
  }, [kind, canUse]);

  useEffect(() => {
    if (!canSave) return;
    void api<Array<{ id: string; name: string; kind: string }>>("/api/cash/money-accounts")
      .then((rows) => {
        setMoneyAccounts(rows);
        setMoneyAccountId((current) => current || pickDefaultMoneyAccountId(rows));
      })
      .catch(() => setMoneyAccounts([]));
  }, [canSave]);

  async function loadList(next: Kind) {
    setRows(await api<ListRow[]>(next === "sales" ? "/api/sales/transactions" : "/api/purchases/transactions"));
  }

  async function choose(id: string) {
    const requestId = ++chooseRequest.current;
    const requestKind = kind;
    setSelected(id);
    setError(null);
    setNotice(null);
    if (!id) {
      loadedKind.current = null;
      setDetail(null);
      return;
    }
    try {
      const row = await api<Detail>(
        requestKind === "sales" ? `/api/sales/transactions/${id}` : `/api/purchases/transactions/${id}`,
      );
      if (chooseRequest.current !== requestId) return;
      loadedKind.current = requestKind;
      setDetail(row);
      setQty({});
      setUnitChoice(Object.fromEntries(row.lines.map((line) => [line.id, line.unit.id ?? ""])));
      setConfirmedCosts({});
      const applyPath =
        requestKind === "sales"
          ? `/api/returns/sales/apply-vouchers?saleId=${encodeURIComponent(id)}&returnDate=${encodeURIComponent(returnDate)}`
          : `/api/returns/purchases/apply-vouchers?purchaseId=${encodeURIComponent(id)}&returnDate=${encodeURIComponent(returnDate)}`;
      try {
        const apply = await api<{ suggestedId: string; vouchers: Array<{ id: string; sequence: number; date: string; outstanding: string }> }>(applyPath);
        if (chooseRequest.current !== requestId) return;
        setApplyVouchers(apply.vouchers);
        setAppliedToTransactionId(apply.suggestedId);
      } catch {
        if (chooseRequest.current !== requestId) return;
        setApplyVouchers([{ id: row.id, sequence: row.sequence, date: (row.saleDate ?? row.purchaseDate ?? "").slice(0, 10), outstanding: "0.00" }]);
        setAppliedToTransactionId(row.id);
      }
    } catch (err) {
      if (chooseRequest.current !== requestId) return;
      setError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ");
    }
  }

  useEffect(() => {
    if (!detail || !selected) return;
    const requestId = chooseRequest.current;
    const requestKind = kind;
    const applyPath =
      requestKind === "sales"
        ? `/api/returns/sales/apply-vouchers?saleId=${encodeURIComponent(selected)}&returnDate=${encodeURIComponent(returnDate)}`
        : `/api/returns/purchases/apply-vouchers?purchaseId=${encodeURIComponent(selected)}&returnDate=${encodeURIComponent(returnDate)}`;
    void api<{ suggestedId: string; vouchers: Array<{ id: string; sequence: number; date: string; outstanding: string }> }>(applyPath)
      .then((apply) => {
        if (chooseRequest.current !== requestId) return;
        setApplyVouchers(apply.vouchers);
        setAppliedToTransactionId(apply.suggestedId);
      })
      .catch(() => undefined);
  }, [returnDate, detail, selected, kind]);

  function unitsFor(line: DetailLine): ItemUnit[] {
    const item = items.find((row) => row.id === line.item.id);
    if (item?.units.length) return item.units;
    return line.unit.id ? [{ id: line.unit.id, label: line.unit.label, quantityInBase: line.unit.quantityInBase ?? "1" }] : [];
  }

  function returnInOriginalUnit(line: DetailLine): string {
    const raw = qty[line.id] || "0";
    const chosenId = unitChoice[line.id] || line.unit.id;
    const units = unitsFor(line);
    const chosen = units.find((unit) => unit.id === chosenId);
    const original = units.find((unit) => unit.id === line.unit.id) ?? { quantityInBase: line.unit.quantityInBase ?? "1" };
    const chosenBase = chosen?.quantityInBase ?? original.quantityInBase ?? "1";
    const originalBase = original.quantityInBase ?? "1";
    return convertQtyByBase(raw, chosenBase, originalBase) ?? raw;
  }

  const preview = useMemo(() => {
    if (!detail) return { total: 0, lineAmounts: [] as number[] };
    return invoiceReturnAmounts(
      detail.totalAmount,
      detail.lines.map((line) => ({
        lineAmount: line.lineAmount,
        quantity: line.quantity,
        returnQuantity: returnInOriginalUnit(line),
      })),
    );
  }, [detail, qty, unitChoice, items]);

  const previewLines = useMemo(() => {
    if (!detail) return [];
    return detail.lines.flatMap((line, index) => {
      const quantity = Number(qty[line.id] || 0);
      if (!(quantity > 0)) return [];
      return [{ line, quantity, share: preview.lineAmounts[index] ?? 0 }];
    });
  }, [detail, preview.lineAmounts, qty]);

  const previewTotal = preview.total;
  const refund = Number(refundAmount || 0);
  const credit = previewTotal - refund;
  const appliedVoucher = applyVouchers.find((row) => row.id === appliedToTransactionId);
  const openBalance = appliedVoucher
    ? Number(appliedVoucher.outstanding)
    : detail
      ? outstandingAmount(detail.totalAmount, detail.returnCredit, kind === "sales" ? detail.receivedAmount : detail.paidAmount)
      : 0;

  async function save() {
    if (!detail || !canSave) return;
    setError(null);
    setNotice(null);
    if (loadedKind.current !== kind) {
      setError(kind === "sales" ? "မူရင်းအရောင်းကို ပြန်ရွေးပါ။" : "မူရင်းအဝယ်ကို ပြန်ရွေးပါ။");
      return;
    }
    if (!detail.locationId) {
      setError("မူရင်းဘောက်ချာတွင် ဂိုဒေါင်မရှိပါ။ ပြန်အမ်းကို မသိမ်းနိုင်ပါ။");
      return;
    }
    if (!reason.trim()) {
      setError("အကြောင်းရင်း ထည့်ပါ။");
      return;
    }
    if (previewLines.length === 0) {
      setError("ပြန်အမ်းမည့် ပစ္စည်းအရေအတွက် ထည့်ပါ။");
      return;
    }
    if (previewLines.some((row) => compareDecimal(returnInOriginalUnit(row.line), String(row.line.quantity)) === 1)) {
      setError("ပြန်အမ်းအရေအတွက်သည် မူရင်းအရေအတွက်ထက် မပိုရပါ။");
      return;
    }
    if (refundDate && refundDate < returnDate) {
      setError("ငွေပြန်ရက်သည် ပစ္စည်းလက်ခံရက်ထက် မစောရပါ။");
      return;
    }
    if (admin && kind === "sales") {
      const invalid = previewLines.find((row) => {
        const raw = confirmedCosts[row.line.id]?.trim() ?? "";
        if (!raw) return false;
        const confirmed = Number(raw);
        return !Number.isFinite(confirmed) || confirmed < 0;
      });
      if (invalid) {
        setError(`${invalid.line.item.name} ၏ အတည်ပြုကုန်ကျတန်ဖိုး မမှန်ပါ။`);
        return;
      }
    }
    if (!Number.isFinite(refund) || refund < 0) {
      setError("ငွေပြန်ပမာဏ မမှန်ပါ။");
      return;
    }
    if (refund - previewTotal > 0.009) {
      setError("ငွေပြန်ပမာဏသည် ပြန်အမ်းတန်ဖိုးထက် မပိုရပါ။");
      return;
    }
    if (refund > 0 && !moneyAccountId) {
      setError("ငွေပြန်အမ်းရန် ငွေသား သို့မဟုတ် ဘဏ်အကောင့် ရွေးပါ။");
      return;
    }
    const lines = previewLines.map((row) => {
      const raw = confirmedCosts[row.line.id]?.trim() ?? "";
      const unitId = unitChoice[row.line.id] || row.line.unit.id;
      if (!(admin && kind === "sales" && raw)) return { sourceLineId: row.line.id, quantity: qty[row.line.id], unitId };
      return { sourceLineId: row.line.id, quantity: qty[row.line.id], unitId, costConfirmed: true, confirmedUnitCost: raw };
    });
    setBusy(true);
    try {
      await api(kind === "sales" ? "/api/returns/sales" : "/api/returns/purchases", {
        method: "POST",
        json: {
          saleId: kind === "sales" ? detail.id : undefined,
          purchaseId: kind === "purchases" ? detail.id : undefined,
          returnDate,
          refundDate,
          reason,
        locationId: detail.locationId,
        refundAmount,
        moneyAccountId: moneyAccountId || null,
        appliedToTransactionId: appliedToTransactionId || undefined,
        lines,
        },
      });
      setNotice(returnSavedNotice(kind));
      setDetail(null);
      setSelected("");
      setQty({});
      setConfirmedCosts({});
      await loadList(kind);
      setHistory(await api<ReturnHistory[]>(kind === "sales" ? "/api/returns/sales" : "/api/returns/purchases"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "မသိမ်းနိုင်ပါ");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="section-gap">
      <div className="topbar"><h2 style={{ margin: 0 }}>{kind === "sales" ? "အရောင်းပြန်အမ်း" : "အဝယ်ပြန်အမ်း"}</h2></div>
      <section className="work-card">
        <h3>၁။ မူရင်းဘောက်ချာ</h3>
        <p className="muted">
          {kind === "sales"
            ? "မူရင်းဘောက်ချာသည် အရောင်း voucher ဖြစ်သည်။ ဒီစာမျက်နှာက အရောင်းပြန်အမ်း voucher အသစ်ကို ထိုအရောင်းနှင့် ချိတ်သည်။"
            : "မူရင်းဘောက်ချာသည် အဝယ် voucher ဖြစ်သည်။ ဒီစာမျက်နှာက အဝယ်ပြန်အမ်း voucher အသစ်ကို ထိုအဝယ်နှင့် ချိတ်သည်။"}
        </p>
        <div className="form-grid">
          {canUse && (
            <div className="field">
              <label>{kind === "sales" ? "မူရင်းအရောင်း" : "မူရင်းအဝယ်"}</label>
              <select
                value={selected}
                onFocus={() => {
                  if (rows.length === 0) void loadList(kind).catch((err) => setError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ"));
                }}
                onChange={(e) => void choose(e.target.value).catch((err) => setError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ"))}
              >
                <option value="">ရွေးပါ</option>
                {rows.map((row) => (
                  <option key={row.id} value={row.id}>
                    {kind === "sales" ? "အရောင်း" : "အဝယ်"} #{row.sequence} {(row.saleDate ?? row.purchaseDate ?? "").slice(0, 10)} {row.customer?.name ?? row.supplier?.name ?? ""}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        {!canUse && <p className="status-error">ဤပြန်အမ်းအမျိုးအစားကို ကြည့်ခွင့် မရှိပါ။</p>}
      </section>

      {detail && (
        <>
          <section className="metric-card">
            <h3>မူရင်း #{detail.sequence}</h3>
            <p className="muted">
              {(detail.saleDate ?? detail.purchaseDate ?? "").slice(0, 10)} · {detail.customer?.name ?? detail.supplier?.name ?? "—"} · {detail.location?.name ?? "ဂိုဒေါင်မသိ"}
            </p>
            <p>ဘောက်ချာစုစုပေါင်း {detail.totalAmount} · နှုတ်မည့်ဘောက်ချာ ဖွင့်ကျန် {money(openBalance)}</p>
          </section>
          <section className="work-card">
            <h3>၂။ ပြန်အမ်းရက်စွဲနှင့် အကြောင်းရင်း</h3>
            <div className="form-grid">
              <div className="field">
                <label>ပစ္စည်းလက်ခံရက်</label>
                <input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
              </div>
              <div className="field">
                <label>အကြောင်းရင်း</label>
                <input value={reason} onChange={(e) => setReason(e.target.value)} />
              </div>
            </div>
          </section>
          <section className="work-card">
            <h3>၃။ ပစ္စည်းနှင့် အရေအတွက်</h3>
            <p className="muted">
              {kind === "sales"
                ? "ပြန်လာသောပစ္စည်းအားလုံးကို ပြန်ရောင်းနိုင်သောလက်ကျန်အဖြစ် မူရင်းနေရာသို့ ပြန်ထည့်သည်။"
                : "ပြန်ပို့သောပစ္စည်းကို ကုန်လက်ကျန်မှ နှုတ်သည်။"}
              {" "}ပျက်စီးပစ္စည်းခွဲမှတ်ချက်ကို ဤဘောက်ချာက မပံ့ပိုးပါ။
            </p>
            {stockView ? <p><Link to="/stock">ပျက်စီးလျှော့ချရန် လက်ကျန်စာမျက်နှာ</Link></p> : null}
            <table className="data">
              <thead>
                <tr>
                  <th>ပစ္စည်း</th>
                  <th>မူရင်းယူနစ်</th>
                  <th>မူရင်းအရေအတွက်</th>
                  <th>မူရင်းတန်ဖိုး</th>
                  <th>ပြန်အမ်းယူနစ်</th>
                  <th>ပြန်အမ်းအရေအတွက်</th>
                  {admin && kind === "sales" ? <th>အတည်ပြုကုန်ကျ (ယူနစ်ချင်း)</th> : null}
                </tr>
              </thead>
              <tbody>
                {detail.lines.map((line) => (
                  <tr key={line.id}>
                    <td>{line.item.name}</td>
                    <td>{line.unit.label}</td>
                    <td>{line.quantity}</td>
                    <td>{line.lineAmount}</td>
                    <td>
                      <select
                        value={unitChoice[line.id] || line.unit.id || ""}
                        onChange={(e) => setUnitChoice((current) => ({ ...current, [line.id]: e.target.value }))}
                      >
                        {unitsFor(line).map((unit) => (
                          <option key={unit.id} value={unit.id}>
                            {unit.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input value={qty[line.id] ?? ""} onChange={(e) => setQty((current) => ({ ...current, [line.id]: e.target.value }))} inputMode="decimal" />
                    </td>
                    {admin && kind === "sales" ? (
                      <td>
                        <input
                          value={confirmedCosts[line.id] ?? ""}
                          onChange={(e) => setConfirmedCosts((current) => ({ ...current, [line.id]: e.target.value }))}
                          placeholder="FIFO မရှိမှသာ"
                          inputMode="decimal"
                        />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="work-card">
            <h3>၄။ ငွေပြန်နှင့် စာရင်းအကျိုးသက်ရောက်မှု</h3>
            <div className="field" style={{ maxWidth: "22rem" }}>
              <label>နှုတ်ပေးမည့် ဘောက်ချာ</label>
              <select value={appliedToTransactionId} onChange={(e) => setAppliedToTransactionId(e.target.value)}>
                {applyVouchers.map((row) => (
                  <option key={row.id} value={row.id}>
                    #{row.sequence} · {row.date} · ကျန် {row.outstanding}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ maxWidth: "16rem" }}>
              <label>ငွေပြန်ပမာဏ</label>
              <input value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} inputMode="decimal" />
            </div>
            <div className="field" style={{ maxWidth: "16rem" }}>
              <label>ငွေပြန်ပေးသည့်ရက်</label>
              <input type="date" value={refundDate} onChange={(e) => setRefundDate(e.target.value)} />
            </div>
            <div className="field" style={{ maxWidth: "18rem" }}>
              <label>ငွေပြန်ထွက်မည့်အကောင့်</label>
              <select value={moneyAccountId} onChange={(e) => setMoneyAccountId(e.target.value)}>
                <option value="">ရွေးပါ</option>
                {moneyAccounts.map((row) => (
                  <option key={row.id} value={row.id}>{row.kind === "BANK" ? "ဘဏ်" : "ငွေသား"} · {row.name}</option>
                ))}
              </select>
            </div>
            <div className="settle-preview">
              <div><div className="muted">ပြန်အမ်းတန်ဖိုး</div><strong>{money(previewTotal)}</strong></div>
              <div><div className="muted">ငွေပြန်</div><strong>{money(refund)}</strong></div>
              <div><div className="muted">{kind === "sales" ? "ရရန်လျှော့" : "ပေးရန်လျှော့"}</div><strong>{money(credit)}</strong></div>
            </div>
            {Math.abs(refund + credit - previewTotal) > 0.009 ? (
              <p className="status-error">ငွေပြန်နှင့် စာရင်းနှုတ် ပေါင်းသည် ပြန်အမ်းတန်ဖိုးနှင့် မကိုက်ပါ။</p>
            ) : null}
            <article className="alert-card alert-card--warn">
              <h3>သိမ်းလျှင် ပြောင်းမည့်စာရင်း</h3>
              {previewLines.length === 0 ? (
                <p>ပစ္စည်းအရေအတွက် မရွေးရသေးပါ။</p>
              ) : (
                <ul>
                  {previewLines.map((row) => (
                    <li key={row.line.id}>{row.line.item.name} · {qty[row.line.id]} {row.line.unit.label} · ပြန်အမ်းတန်ဖိုး {money(row.share)} · {returnStockEffect(kind)}</li>
                  ))}
                </ul>
              )}
              {kind === "sales" ? (
                <p>ဖောက်သည်သို့ ပြန်အမ်းတန်ဖိုးကို ဘောက်ချာပေါ်က အရောင်းတန်ဖိုးဖြင့် လျှော့သည်။ ငွေပြန်သည် {moneyAccounts.find((row) => row.id === moneyAccountId)?.name ?? "ရွေးထားသော ငွေစာရင်း"} မှ ထွက်မည်။ ကျန်သည် ရရန်လျှော့သည်။ ကုန်လက်ကျန်တန်ဖိုးကို ပစ္စည်းတစ်ခုချင်းစီ၏ မူရင်း FIFO အလွှာမှ ပြန်ယူသည်။ မူရင်းအလွှာ မလုံလောက်မှသာ ထိုလိုင်း၏ အတည်ပြုကုန်ကျတန်ဖိုးကို ကျန်အရေအတွက်အတွက် သုံးသည်။</p>
              ) : (
                <p>ပေးရန်လျှော့နှင့် ငွေပြန်ပေါင်းသည် ဤပြန်အမ်းတန်ဖိုးအတိုင်းဖြစ်သည်။ ကုန်လက်ကျန်မှ နှုတ်မည့်တန်ဖိုးကို မူရင်းအဝယ်အလွှာ၏ FIFO ကုန်ကျတန်ဖိုးဖြင့် သီးခြားတွက်သည်။ နှစ်ခုမညီလျှင် ကွာခြားချက်ကို အဝယ်ပြန်အမ်းကွာခြားချက် (5300) သို့ တင်သည်။</p>
              )}
            </article>
            {error && <p className="status-error">{error}</p>}
            {notice && <p className="status-ok">{notice}</p>}
            {canSave ? (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>
                {busy ? "သိမ်းနေသည်…" : "၅။ အတည်ပြုပြီး သိမ်းမယ်"}
              </button>
            ) : (
              <p className="muted">ကြည့်ခွင့်သာ ရှိသည်။ သိမ်းဆည်း၍ မရပါ။</p>
            )}
          </section>
        </>
      )}
      {!detail && error && <p className="status-error">{error}</p>}
      {!detail && notice && <p className="status-ok">{notice}</p>}
      <section className="work-card">
        <h3>ပြန်အမ်းမှတ်တမ်း</h3>
        {history.length === 0 ? (
          <p className="muted">ပြန်အမ်းမှတ်တမ်း မရှိသေးပါ။</p>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>လက်ခံရက်</th>
                <th>ပါတီ</th>
                <th>ပစ္စည်း</th>
                <th>ငွေပြန်ရက်</th>
                <th>ငွေပြန်</th>
                <th>မူရင်းဘောက်ချာ</th>
                <th>နှုတ်ပေးသော ဘောက်ချာ</th>
              </tr>
            </thead>
            <tbody>
              {history.map((row) => {
                const party = row.sale?.customer?.name ?? row.purchase?.supplier?.name ?? "—";
                const itemsText = row.lines.map((line) => `${line.item.name} ${line.quantity} ${line.unit.label}`).join(", ");
                const sourceId = row.sale?.id ?? row.purchase?.id;
                const appliedId = row.appliedToTransactionId ?? sourceId;
                const sourceTo = kind === "sales" ? `/sales/transactions/${sourceId}` : `/purchases/transactions/${sourceId}`;
                const appliedTo = kind === "sales" ? `/sales/transactions/${appliedId}` : `/purchases/transactions/${appliedId}`;
                return (
                  <tr key={row.id}>
                    <td>{String(row.returnDate).slice(0, 10)}</td>
                    <td>{party}</td>
                    <td>{itemsText}</td>
                    <td>{row.refundDate ? String(row.refundDate).slice(0, 10) : "—"}</td>
                    <td>{row.refundAmount}</td>
                    <td>{sourceId ? <Link to={sourceTo}>မူရင်းဖွင့်မည်</Link> : "—"}</td>
                    <td>{appliedId ? <Link to={appliedTo}>နှုတ်ပေးသော ဘောက်ချာ</Link> : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
