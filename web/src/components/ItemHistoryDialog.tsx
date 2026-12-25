import { useEffect, useState } from "react";
import { api } from "../api";
import { fmtDate, fmtMoney, fmtQty } from "../lib/format";

export type ItemHistoryEntry = {
  date: string;
  type: string;
  typeLabel: string;
  partyName: string | null;
  voucherRef: string | null;
  qty: string;
  unitLabel: string;
  unitPrice: string | null;
  discountPercent: string | null;
  lineAmount: string | null;
  qtyBase: string;
  locationName: string | null;
  sourceType: string;
  sourceId: string;
};

export type ItemHistoryPrice = {
  unitPrice: string;
  date: string;
  unitLabel: string;
};

export type ItemHistoryResponse = {
  entries: ItemHistoryEntry[];
  summary: {
    lastPurchase: ItemHistoryPrice | null;
    lastSale: ItemHistoryPrice | null;
    onHandBase: string;
  };
};

type HistoryFilter = "all" | "sale" | "purchase" | "return" | "adjustment";

const CHIPS: Array<{ id: HistoryFilter; label: string }> = [
  { id: "all", label: "အားလုံး" },
  { id: "sale", label: "ရောင်း" },
  { id: "purchase", label: "ဝယ်" },
  { id: "return", label: "ပြန်အမ်း" },
  { id: "adjustment", label: "ချိန်ညှိ" },
];

type Props = {
  item: { id: string; name: string };
  onClose: () => void;
};

function priceBit(label: string, row: ItemHistoryPrice | null): string {
  if (!row) return `${label} —`;
  const unit = row.unitLabel ? `${row.unitLabel}, ` : "";
  return `${label} ${fmtMoney(row.unitPrice)} (${unit}${fmtDate(row.date)})`;
}

export function ItemHistoryDialog({ item, onClose }: Props) {
  const [data, setData] = useState<ItemHistoryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<HistoryFilter>("all");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    setData(null);
    void api<ItemHistoryResponse>(`/api/items/${item.id}/history`)
      .then((body) => {
        if (live) setData(body);
      })
      .catch((err: unknown) => {
        if (live) setError(err instanceof Error ? err.message : "Error");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [item.id]);

  const rows = (data?.entries ?? []).filter((row) => filter === "all" || row.type === filter);

  return (
    <div
      role="dialog"
      aria-label="History"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgb(15 23 42 / 0.45)",
        display: "grid",
        placeItems: "center",
        padding: "1rem",
        zIndex: 500,
      }}
    >
      <div className="card" style={{ width: "100%", maxWidth: 960, maxHeight: "90vh", overflow: "auto" }}>
        <h3 style={{ marginTop: 0 }}>{item.name} — History</h3>
        {loading ? <p className="muted">ဖတ်နေသည်…</p> : null}
        {error ? <p className="error">{error}</p> : null}
        {data ? (
          <>
            <p className="muted">
              {priceBit("နောက်ဆုံးဝယ်ဈေး", data.summary.lastPurchase)}
              {" · "}
              {priceBit("နောက်ဆုံးရောင်းဈေး", data.summary.lastSale)}
              {" · "}
              လက်ကျန် {fmtQty(data.summary.onHandBase)}
            </p>
            <div className="mk-chips" role="group" aria-label="အမျိုးအစား">
              {CHIPS.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  className={filter === chip.id ? "mk-chip is-on" : "mk-chip"}
                  aria-pressed={filter === chip.id}
                  onClick={() => setFilter(chip.id)}
                >
                  {chip.label}
                </button>
              ))}
            </div>
            {rows.length === 0 ? (
              <p className="muted">မရှိပါ</p>
            ) : (
              <table className="data">
                <thead>
                  <tr>
                    <th>ရက်စွဲ</th>
                    <th>အမျိုးအစား</th>
                    <th>ဝယ်သူ/ဖြန့်ဖြူးသူ</th>
                    <th>ဘောက်ချာ</th>
                    <th>အရေအတွက်</th>
                    <th>ယူနစ်ဈေး</th>
                    <th>ကျသင့်ငွေ</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={`${row.sourceType}:${row.sourceId}`}>
                      <td>{fmtDate(row.date)}</td>
                      <td>{row.typeLabel}</td>
                      <td>{row.partyName ?? "—"}</td>
                      <td>{row.voucherRef ?? "—"}</td>
                      <td>
                        {fmtQty(row.qty)}
                        {row.unitLabel ? ` ${row.unitLabel}` : ""}
                      </td>
                      <td>{fmtMoney(row.unitPrice)}</td>
                      <td>{fmtMoney(row.lineAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        ) : null}
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          ပိတ်မည်
        </button>
      </div>
    </div>
  );
}
