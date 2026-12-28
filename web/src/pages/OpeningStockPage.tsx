import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth/AuthContext";
import { canEditModule } from "../auth/access";
import { CellAutocomplete } from "../components/CellAutocomplete";
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  InlineAlert,
  Num,
  PageHeader,
  Panel,
  Skeleton,
  TableWrap,
  useConfirm,
  type BadgeTone,
} from "../components/ui";
import { formatCents, lineAmountCents, lineAmountNumber, sumLineAmountNumbers } from "../lib/decimalText";
import { fmtDate, fmtMoney } from "../lib/format";
import { useEntryDate } from "../lib/shopDefaults";

type Unit = { id: string; label: string };
type Item = { id: string; name: string; units: Unit[] };
type Location = { id: string; name: string };
type Supplier = { id: string; name: string };
type LineDraft = { key: string; itemId: string; unitId: string; quantity: string; unitCost: string };
type Voucher = {
  id: string;
  voucherDate: string;
  sequence: number;
  totalAmount: string;
  note: string | null;
  payableAmount?: string;
  paidAmount?: string;
  supplier?: { id: string; name: string } | null;
  location: { id: string; name: string };
  lines: Array<{
    id: string;
    quantity: string;
    unitCost: string;
    lineAmount: string;
    item: { id: string; name: string };
    unit: { id: string; label: string };
  }>;
};

type FormSnap = {
  voucherDate: string;
  locationId: string;
  supplierId: string;
  payableAmount: string;
  note: string;
  lines: LineDraft[];
};

function blankLine(): LineDraft {
  return { key: crypto.randomUUID(), itemId: "", unitId: "", quantity: "1", unitCost: "0" };
}

function linePreview(quantity: string, unitCost: string): string {
  const amount = lineAmountNumber(quantity, unitCost, "0");
  return amount == null ? "—" : fmtMoney(amount);
}

function moneyCents(value: string | null | undefined): bigint | null {
  const text = (value ?? "").trim().replace(/,/g, "");
  if (!text) return 0n;
  if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) return null;
  if (/^-?0+(?:\.0+)?$/.test(text)) return 0n;
  if (text.startsWith("-")) {
    const pos = lineAmountCents("1", text.slice(1), "0");
    return pos == null ? null : -pos;
  }
  return lineAmountCents("1", text, "0");
}

function remainOf(payable: string | undefined, paid: string | undefined): { text: string; tone: BadgeTone } {
  const left = moneyCents(payable);
  const right = moneyCents(paid ?? "0");
  if (left == null || right == null) return { text: "—", tone: "neutral" };
  const cents = left - right;
  if (cents === 0n) return { text: fmtMoney(0), tone: "ok" };
  return { text: fmtMoney(formatCents(cents)), tone: cents < 0n ? "danger" : "warn" };
}

export function OpeningStockPage() {
  const { user } = useAuth();
  const canEdit = canEditModule(user?.role, user?.permissions, "stock");
  const confirm = useConfirm();
  const snap = useRef<FormSnap | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [payableAmount, setPayableAmount] = useState("");
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [voucherDate, setVoucherDate, resetVoucherDate] = useEntryDate();
  const [locationId, setLocationId] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<LineDraft[]>([blankLine()]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [payId, setPayId] = useState<string | null>(null);
  const [payDate, setPayDate, resetPayDate] = useEntryDate();
  const [payAmount, setPayAmount] = useState("");
  const [payError, setPayError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const [meta, rows] = await Promise.all([
      api<{ locations: Location[]; suppliers: Supplier[]; items: Item[] }>("/api/opening-stock/meta"),
      api<Voucher[]>("/api/opening-stock"),
    ]);
    setLocations(meta.locations);
    setSuppliers(meta.suppliers);
    setItems(meta.items);
    setLocationId((current) => current || meta.locations[0]?.id || "");
    setVouchers(rows);
  }, []);

  useEffect(() => {
    let live = true;
    void load()
      .catch((err) => {
        if (live) setLoadError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [load]);

  function updateLine(key: string, patch: Partial<LineDraft>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function addLine(focus: boolean) {
    const nextIndex = lines.length;
    setLines((current) => [...current, blankLine()]);
    if (!focus) return;
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLInputElement>(`[data-os-row="${nextIndex}"][data-os-col="0"]`)?.focus();
    });
  }

  async function retry() {
    setLoadError(null);
    setLoading(true);
    try {
      await load();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ");
    } finally {
      setLoading(false);
    }
  }

  async function save() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const body = {
        voucherDate,
        locationId,
        supplierId: supplierId || null,
        payableAmount: payableAmount.trim() === "" ? "0" : payableAmount,
        note,
        lines: lines.map((line) => ({
          itemId: line.itemId,
          unitId: line.unitId,
          quantity: line.quantity,
          unitCost: line.unitCost,
        })),
      };
      if (editingId) await api(`/api/opening-stock/${editingId}`, { method: "PATCH", json: body });
      else await api("/api/opening-stock", { method: "POST", json: body });
      setEditingId(null);
      snap.current = null;
      setNote("");
      setLines([blankLine()]);
      setNotice("သိမ်းပြီးပါပြီ");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "သိမ်းမရပါ");
    } finally {
      setBusy(false);
    }
  }

  function openPay(id: string) {
    setPayError(null);
    setPayAmount("");
    resetPayDate();
    setPayId(id);
  }

  async function submitPay() {
    if (!payId) return;
    const amount = payAmount.trim();
    if (!payDate) {
      setPayError("ရက်စွဲ ရွေးပါ။");
      return;
    }
    if (!amount) {
      setPayError("ပမာဏ ထည့်ပါ။");
      return;
    }
    setPayError(null);
    setError(null);
    setPaying(true);
    try {
      await api(`/api/opening-stock/${payId}/payments`, {
        method: "POST",
        json: { paymentDate: payDate, amount },
      });
      setPayId(null);
      setNotice("ပေးရန်ရှင်းပြီးပါပြီ");
      await load();
    } catch (err) {
      setPayError(err instanceof Error ? err.message : "ငွေပေး မသိမ်းနိုင်ပါ");
    } finally {
      setPaying(false);
    }
  }

  async function remove(id: string) {
    const ok = await confirm({
      title: "ဖျက်မယ်",
      tone: "danger",
      confirmLabel: "ဖျက်မယ်",
      body: "အဖွင့်ကုန်လက်ကျန် voucher ကို ဖျက်မလား။ နောက်ပိုင်းအရောင်းအတွက် လက်ကျန်မလုံရင် ဖျက်မရပါ။",
    });
    if (!ok) return;
    setError(null);
    setNotice(null);
    try {
      await api(`/api/opening-stock/${id}`, { method: "DELETE" });
      if (editingId === id) cancelEdit();
      if (expandedId === id) setExpandedId(null);
      setNotice("ဖျက်ပြီးပါပြီ");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "ဖျက်မရပါ");
    }
  }

  function edit(row: Voucher) {
    snap.current = { voucherDate, locationId, supplierId, payableAmount, note, lines };
    setEditingId(row.id);
    setVoucherDate(row.voucherDate.slice(0, 10));
    setNote(row.note ?? "");
    setSupplierId(row.supplier?.id ?? "");
    setPayableAmount(row.payableAmount ?? "");
    setLocationId(row.location.id);
    setLines(
      row.lines.map((line) => ({
        key: line.id,
        itemId: line.item.id,
        unitId: line.unit.id,
        quantity: line.quantity,
        unitCost: line.unitCost,
      })),
    );
  }

  function cancelEdit() {
    const previous = snap.current;
    setEditingId(null);
    snap.current = null;
    if (!previous) {
      resetVoucherDate();
      setNote("");
      setSupplierId("");
      setPayableAmount("");
      setLines([blankLine()]);
      return;
    }
    setVoucherDate(previous.voucherDate);
    setLocationId(previous.locationId);
    setSupplierId(previous.supplierId);
    setPayableAmount(previous.payableAmount);
    setNote(previous.note);
    setLines(previous.lines);
  }

  const draftTotal = sumLineAmountNumbers(lines.map((line) => ({ quantity: line.quantity, price: line.unitCost })));

  return (
    <div className="desk mk-page">
      <PageHeader
        title="အဖွင့်ကုန်လက်ကျန်"
        help="ဒါက ပုံမှန်အဝယ်မဟုတ်ပါ။ အဝယ်စရိတ်သို့ မတင်ပါ။ ကုန်လက်ကျန်ကို အဖွင့်လက်ကျန်အရင်း 3100 နှင့် ချိတ်သည်။ ပေးရန်ကျန်ပြီး ဖြန့်ဖြူးရောင်းချသူ ကို ရွေးမှသာ ထိုပမာဏကို ပေးရန်သို့ တင်သည်။"
      />
      {loadError ? (
        <InlineAlert tone="danger">
          <div className="mk-alert-row">
            <span>{loadError}</span>
            <Button size="sm" onClick={() => void retry()}>
              ပြန်စမ်းမယ်
            </Button>
          </div>
        </InlineAlert>
      ) : null}
      {error ? (
        <InlineAlert tone="danger" onDismiss={() => setError(null)}>
          {error}
        </InlineAlert>
      ) : null}
      {notice ? (
        <InlineAlert tone="ok" onDismiss={() => setNotice(null)}>
          {notice}
        </InlineAlert>
      ) : null}

      {canEdit && !loading && !loadError ? (
        <Panel title={editingId ? "ပြင်ရန်" : "ဘောက်ချာအသစ်"}>
          <div className="mk-voucher-bar">
            <label className="mk-field mk-field--date">
              <span>ရက်စွဲ</span>
              <input type="date" value={voucherDate} onChange={(e) => setVoucherDate(e.target.value)} />
            </label>
            <label className="mk-field">
              <span>နေရာ</span>
              <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="mk-field mk-field--grow">
              <span>ပေးရန်ကျန် ဖြန့်ဖြူးရောင်းချသူ</span>
              <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">မသိ / ပေးရန်မရှိ</option>
                {suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="mk-field">
              <span>ပေးရန်ပမာဏ</span>
              <input value={payableAmount} onChange={(e) => setPayableAmount(e.target.value)} placeholder="0" inputMode="decimal" />
            </label>
            <label className="mk-field mk-field--grow">
              <span>မှတ်ချက်</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          </div>
          <div className="mk-grid-scroll">
            <table className="data grid-table line-grid">
              <colgroup>
                <col className="w-seq" />
                <col />
                <col className="w-unit" />
                <col className="w-qty" />
                <col className="w-price" />
                <col className="w-money" />
                <col className="w-actions-sm" />
              </colgroup>
              <thead>
                <tr>
                  <th>#</th>
                  <th>ပစ္စည်း</th>
                  <th>ယူနစ်</th>
                  <th className="num">အရေအတွက်</th>
                  <th className="num">ယူနစ်ဈေး</th>
                  <th className="num">သင့်ငွေ</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => {
                  const item = items.find((row) => row.id === line.itemId);
                  return (
                    <tr key={line.key}>
                      <td>{index + 1}</td>
                      <td>
                        <CellAutocomplete
                          row={index}
                          col={0}
                          rowAttr="data-os-row"
                          colAttr="data-os-col"
                          value={item?.name ?? ""}
                          options={items.map((row) => ({ id: row.id, label: row.name }))}
                          placeholder="ပစ္စည်း..."
                          onSelect={(opt) => {
                            const next = items.find((row) => row.id === opt.id);
                            updateLine(line.key, { itemId: opt.id, unitId: next?.units[0]?.id ?? "" });
                          }}
                        />
                      </td>
                      <td>
                        <select value={line.unitId} onChange={(e) => updateLine(line.key, { unitId: e.target.value })} aria-label="ယူနစ်">
                          {(item?.units ?? []).map((unit) => (
                            <option key={unit.id} value={unit.id}>
                              {unit.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="num">
                        <input
                          value={line.quantity}
                          onChange={(e) => updateLine(line.key, { quantity: e.target.value })}
                          aria-label="အရေအတွက်"
                        />
                      </td>
                      <td className="num">
                        <input
                          value={line.unitCost}
                          onChange={(e) => updateLine(line.key, { unitCost: e.target.value })}
                          aria-label="ယူနစ်ဈေး"
                          onKeyDown={(event) => {
                            if (event.key !== "Enter" || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
                            if (event.nativeEvent.isComposing) return;
                            if (index !== lines.length - 1) return;
                            event.preventDefault();
                            addLine(true);
                          }}
                        />
                      </td>
                      <td className="num">
                        <div className="amount-cell">{linePreview(line.quantity, line.unitCost)}</div>
                      </td>
                      <td>
                        <Button
                          size="sm"
                          variant="danger-ghost"
                          aria-label="ဖျက်မယ်"
                          title="ဖျက်မယ်"
                          onClick={() => setLines((current) => current.filter((row) => row.key !== line.key))}
                        >
                          <Trash2 size={16} aria-hidden />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="mk-line-foot">
            <Button variant="ghost" onClick={() => addLine(false)}>
              လိုင်းထည့်မယ်
            </Button>
            <span className="mk-line-foot__total">စုစုပေါင်း {fmtMoney(draftTotal)}</span>
            {editingId ? (
              <Button variant="secondary" onClick={cancelEdit}>
                မလုပ်တော့ပါ
              </Button>
            ) : null}
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              {busy ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
            </Button>
          </div>
        </Panel>
      ) : null}

      {loading ? <Skeleton lines={5} /> : null}
      {!loading && !loadError && vouchers.length === 0 ? <EmptyState title="အဖွင့်ကုန်လက်ကျန် မရှိသေးပါ" /> : null}
      {!loading && vouchers.length > 0 ? (
        <TableWrap maxHeight="16rem">
          <DataTable compact>
            <thead>
              <tr>
                <th>ရက်စွဲ</th>
                <th>နေရာ</th>
                <th>ဖြန့်ဖြူးရောင်းချသူ</th>
                <th>
                  <span className="mk-num">စုစုပေါင်း</span>
                </th>
                <th>ပေးရန် / ပေးပြီး / ကျန်</th>
                <th>
                  <span className="mk-sr">လုပ်ဆောင်ချက်</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {vouchers.map((row) => {
                const open = expandedId === row.id;
                const remain = remainOf(row.payableAmount, row.paidAmount);
                return (
                  <Fragment key={row.id}>
                    <tr>
                      <td>
                        <button
                          type="button"
                          className="mk-expand"
                          aria-expanded={open}
                          onClick={() => setExpandedId(open ? null : row.id)}
                        >
                          {open ? "▾" : "▸"} {fmtDate(row.voucherDate)} #{row.sequence}
                        </button>
                      </td>
                      <td>{row.location.name}</td>
                      <td>{row.supplier?.name ?? "—"}</td>
                      <td>
                        <Num value={row.totalAmount} />
                      </td>
                      <td>
                        {row.supplier ? (
                          <span className="mk-badge-row">
                            <Badge tone="info">ပေးရန် {fmtMoney(row.payableAmount)}</Badge>
                            <Badge tone="ok">ပေးပြီး {fmtMoney(row.paidAmount ?? "0")}</Badge>
                            <Badge tone={remain.tone}>ကျန် {remain.text}</Badge>
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        {canEdit ? (
                          <div className="mk-row-actions">
                            {row.supplier ? (
                              <Button size="sm" variant="secondary" onClick={() => openPay(row.id)}>
                                ပေးရန်ရှင်း
                              </Button>
                            ) : null}
                            <Button size="sm" variant="secondary" onClick={() => edit(row)}>
                              ပြင်မယ်
                            </Button>
                            <Button size="sm" variant="danger-ghost" onClick={() => void remove(row.id)}>
                              ဖျက်မယ်
                            </Button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                    {open ? (
                      <tr key={`${row.id}-lines`}>
                        <td colSpan={6}>
                          <div className="mk-nested">
                            <DataTable compact>
                              <thead>
                                <tr>
                                  <th>ပစ္စည်း</th>
                                  <th>ယူနစ်</th>
                                  <th>
                                    <span className="mk-num">အရေအတွက်</span>
                                  </th>
                                  <th>
                                    <span className="mk-num">ယူနစ်ဈေး</span>
                                  </th>
                                  <th>
                                    <span className="mk-num">သင့်ငွေ</span>
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {row.lines.map((line) => (
                                  <tr key={line.id}>
                                    <td>{line.item.name}</td>
                                    <td>{line.unit.label}</td>
                                    <td>
                                      <Num mode="qty" value={line.quantity} />
                                    </td>
                                    <td>
                                      <Num value={line.unitCost} />
                                    </td>
                                    <td>
                                      <Num value={line.lineAmount} />
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </DataTable>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </DataTable>
        </TableWrap>
      ) : null}

      <Dialog
        open={payId != null}
        onClose={() => setPayId(null)}
        title="ပေးရန်ရှင်း"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPayId(null)}>
              မလုပ်တော့ပါ
            </Button>
            <Button variant="primary" disabled={paying} onClick={() => void submitPay()}>
              {paying ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
            </Button>
          </>
        }
      >
        {payError ? <InlineAlert tone="danger">{payError}</InlineAlert> : null}
        <label className="mk-field">
          <span>ရက်စွဲ</span>
          <input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
        </label>
        <label className="mk-field">
          <span>ပေးရန်ထဲက ပေးမည့်ပမာဏ</span>
          <input value={payAmount} onChange={(e) => setPayAmount(e.target.value)} inputMode="decimal" data-mk-autofocus />
        </label>
      </Dialog>
    </div>
  );
}
