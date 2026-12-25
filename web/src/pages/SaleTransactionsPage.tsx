import { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth/AuthContext";
import { canEditModule } from "../auth/access";
import { forgetSavedImportLines } from "../lib/bookImport";
import { forgetSaleDraft } from "../lib/salesDraft";
import { outstandingAmount, receivableStatusLabel } from "../lib/payStatus";
import { EntrySwitch } from "../components/EntrySwitch";
import { Badge } from "../components/ui";

type Row = {
  id: string;
  saleDate: string;
  sequence: number;
  totalAmount: string;
  receivedAmount: string;
  returnCredit?: string;
  arStatus: "OPEN" | "PARTIAL" | "PAID";
  customer: { id: string; name: string };
  buyer: { id: string; name: string } | null;
  _count: { lines: number; returns?: number };
};

export function SaleTransactionsPage() {
  const { user } = useAuth();
  const canEdit = canEditModule(user?.role, user?.permissions, "sales");
  const [rows, setRows] = useState<Row[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [arStatus, setArStatus] = useState<"" | "OPEN" | "PARTIAL" | "PAID">("");
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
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

  const load = useCallback(async () => {
    const qs = new URLSearchParams();
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    if (arStatus) qs.set("arStatus", arStatus);
    setRows(await api<Row[]>(`/api/sales/transactions?${qs.toString()}`));
  }, [from, to, arStatus]);

  useEffect(() => {
    void load().catch((e) => setError(String(e)));
  }, [load]);

  async function remove(row: Row) {
    const label = `${row.customer.name} · ${row.saleDate.slice(0, 10)}`;
    if (
      !confirm(
        `${label} အရောင်းကို ဖျက်မလား? လိုင်း၊ ငွေရမှတ်တမ်း၊ စတော့ခ်နဲ့ ဂျာနယ်ပါ ပျက်ပါမယ်။ Book မူကြမ်းထဲက ဒီစာရင်းလည်း ပြန်မပေါ်တော့ပါ။`,
      )
    ) {
      return;
    }
    setBusyId(row.id);
    setError(null);
    try {
      const removed = await api<{ lineIds: string[] }>(`/api/sales/transactions/${row.id}`, {
        method: "DELETE",
      });
      forgetSavedImportLines(removed.lineIds);
      forgetSaleDraft({ lineIds: removed.lineIds, transactionIds: [row.id] });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "ဖျက်မရပါ");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="book-entry day-list">
      <h2 className="visually-hidden">ရက်စွဲအလိုက် အရောင်း</h2>
      <div className="voucher-bar">
        <EntrySwitch kind="sale" />
        <label className="voucher-bar__field">
          <span>မှ</span>
          <input className="voucher-bar__date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="voucher-bar__field">
          <span>ထိ</span>
          <input className="voucher-bar__date" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="voucher-bar__field">
          <span>ငွေရအခြေအနေ</span>
          <select value={arStatus} onChange={(e) => setArStatus(e.target.value as "" | "OPEN" | "PARTIAL" | "PAID")}>
            <option value="">အားလုံး</option>
            <option value="OPEN">မရသေး</option>
            <option value="PARTIAL">တစ်စိတ်တစ်ပိုင်း</option>
            <option value="PAID">ရပြီး</option>
          </select>
        </label>
        <button type="button" className="btn btn-primary" onClick={() => void load()}>
          ရှာမယ်
        </button>
        <div className="voucher-bar__end">
          <button
            type="button"
            className="btn btn-ghost voucher-bar__help"
            aria-expanded={helpOpen}
            aria-controls="sale-day-help"
            title="အသုံးပြုပုံ"
            onClick={() => setHelpOpen((open) => !open)}
          >
            ?
          </button>
        </div>
      </div>
      {helpOpen && (
        <div className="book-help" id="sale-day-help" role="dialog" aria-label="အသုံးပြုပုံ">
          <div className="book-help__bar">
            <strong>အသုံးပြုပုံ</strong>
            <button type="button" className="btn btn-ghost" onClick={() => setHelpOpen(false)}>
              ပိတ်မည်
            </button>
          </div>
          <p className="muted">
            ဖောက်သည်တစ်ယောက်ချင်း ငွေရှင်းရန် <Link to="/settle/receivable">ရရန်</Link> ကို သုံးပါ။
          </p>
        </div>
      )}
      {error && <p className="error book-entry__flash">{error}</p>}
      <div className="sales-grid-root">
        <div className="sales-grid-wrap">
        <table className="data line-grid">
          <colgroup>
            <col className="w-date" />
            <col />
            <col className="w-buyer" />
            <col className="w-seq" />
            <col className="w-seq" />
            <col className="w-status" />
            <col className="w-money" />
            <col className="w-money" />
            <col className="w-money" />
            <col className="w-actions-sm" />
          </colgroup>
          <thead>
            <tr>
              <th>ရက်စွဲ</th>
              <th>ဝယ်သူ/ဖောက်သည်</th>
              <th>ရောင်းပေးသူ/ဝယ်ပေးသူ</th>
              <th>#</th>
              <th>လိုင်း</th>
              <th>အခြေအနေ</th>
              <th className="num">ရငွေ</th>
              <th className="num">ကျန်ငွေ</th>
              <th className="num">စုစုပေါင်း</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.saleDate.slice(0, 10)}</td>
                <td>
                  {r.customer.name}
                  {(r._count.returns ?? 0) > 0 ? <> <Badge tone="warn">ပြန်အမ်းပါ</Badge></> : null}
                </td>
                <td>{r.buyer?.name ?? "—"}</td>
                <td>{r.sequence}</td>
                <td>{r._count.lines}</td>
                <td>{receivableStatusLabel(r.arStatus)}</td>
                <td className="num">{Number(r.receivedAmount).toLocaleString()}</td>
                <td className="num">{outstandingAmount(r.totalAmount, r.returnCredit, r.receivedAmount).toLocaleString()}</td>
                <td className="num">{Number(r.totalAmount).toLocaleString()}</td>
                <td className="book-actions">
                  <Link to={`/sales/transactions/${r.id}`}>အသေးစိတ်</Link>
                  {canEdit && (
                    <button
                      type="button"
                      className="btn btn-ghost book-row-delete"
                      aria-label="ဖျက်"
                      title="ဖျက်"
                      disabled={busyId === r.id}
                      onClick={() => void remove(r)}
                    >
                      <Trash2 size={16} aria-hidden />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="muted">စာရင်း မရှိသေးပါ။</p>}
        </div>
      </div>
    </div>
  );
}
