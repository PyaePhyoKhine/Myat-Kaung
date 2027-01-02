import { useCallback, useEffect, useState, type CSSProperties, useRef } from "react";
import { RefreshCw } from "lucide-react";
import { api, getToken } from "../api";
import { CellAutocomplete } from "../components/CellAutocomplete";
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  FilterBar,
  InlineAlert,
  Num,
  PageHeader,
  Panel,
  Skeleton,
  StatCard,
  SubTabs,
  TableWrap,
  useSubTab,
} from "../components/ui";
import { fmtMoney, moneyTone, monthStartYangon, todayYangon } from "../lib/format";

async function downloadCsv(path: string, filename: string) {
  const token = getToken();
  const res = await fetch(path, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(t || res.statusText);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

type ItemOpt = { id: string; name: string; code: string | null };
type PartyOpt = { id: string; name: string };

type SummaryRes = {
  from: string;
  to: string;
  purchases: {
    transactionCount: number;
    lineCount: number;
    lineAmountSum: string;
  };
  sales: {
    transactionCount: number;
    lineCount: number;
    lineAmountSum: string;
  };
  stockAdjustmentsInPeriod: number;
  topPurchaseItems: TopItem[];
  topSaleItems: TopItem[];
};

type TopItem = {
  itemId: string;
  item: { id: string; name: string; code: string | null } | null;
  lineAmountSum: string;
};

type ProfitRes = {
  cogsComplete: boolean;
  note: string;
  rows: Array<{ itemId: string; name: string; revenue: string; cogs: string | null; grossProfit: string | null }>;
};

type ReportKind = "purchases" | "sales" | "ledger" | "adjustments" | "inventory";

const REPORT_TABS = [
  { id: "summary", label: "အကျဉ်းချုပ်" },
  { id: "profit", label: "ပစ္စည်းအလိုက်အမြတ်" },
  { id: "loans", label: "ချေးစာရင်း" },
  { id: "export", label: "CSV ထုတ်ယူ" },
] as const;

type LoanReportRow = {
  id: string;
  loanDate: string;
  sequence: number;
  party: { id: string; name: string } | null;
  buyer?: { id: string; name: string } | null;
  item: { name: string };
  unit: { label: string };
  remainingQty: string;
  value: string | null;
};

const PRESETS = [
  { id: "today", label: "ဒီနေ့" },
  { id: "yesterday", label: "မနေ့" },
  { id: "week", label: "ဒီအပတ်" },
  { id: "month", label: "ဒီလ" },
  { id: "lastMonth", label: "ပြီးခဲ့တဲ့လ" },
  { id: "year", label: "ဒီနှစ်" },
] as const;

type PresetId = (typeof PRESETS)[number]["id"];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function addCalendarDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const utc = new Date(Date.UTC(y, (m ?? 1) - 1, (d ?? 1) + days));
  const month = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const day = String(utc.getUTCDate()).padStart(2, "0");
  return `${utc.getUTCFullYear()}-${month}-${day}`;
}

function yangonWeekday(now: Date): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Yangon", weekday: "short" }).format(now);
  return WEEKDAYS.indexOf(name);
}

function presetRange(id: PresetId, now: Date = new Date()): { from: string; to: string } {
  const today = todayYangon(now);
  if (id === "today") return { from: today, to: today };
  if (id === "yesterday") {
    const day = addCalendarDays(today, -1);
    return { from: day, to: day };
  }
  if (id === "week") {
    const index = yangonWeekday(now);
    const sinceMonday = index < 0 ? 0 : (index + 6) % 7;
    return { from: addCalendarDays(today, -sinceMonday), to: today };
  }
  if (id === "month") return { from: monthStartYangon(now), to: today };
  if (id === "lastMonth") {
    const end = addCalendarDays(monthStartYangon(now), -1);
    return { from: `${end.slice(0, 8)}01`, to: end };
  }
  return { from: `${today.slice(0, 4)}-01-01`, to: today };
}

function matchedPreset(next: { from: string; to: string }, now: Date = new Date()): PresetId | null {
  for (const preset of PRESETS) {
    const range = presetRange(preset.id, now);
    if (range.from === next.from && range.to === next.to) return preset.id;
  }
  return null;
}

function itemText(row: TopItem): string {
  if (!row.item) return row.itemId;
  return row.item.code ? `${row.item.code} — ${row.item.name}` : row.item.name;
}

function maxAmount(rows: TopItem[]): number {
  return rows.reduce((peak, row) => {
    const value = Math.abs(Number(row.lineAmountSum));
    return Number.isFinite(value) ? Math.max(peak, value) : peak;
  }, 0);
}

function barPercent(amount: string, max: number): string {
  const value = Math.abs(Number(amount));
  if (!Number.isFinite(value) || max <= 0) return "0%";
  const pct = Math.max(0, Math.min(100, Math.round((value / max) * 100)));
  return `${pct}%`;
}

function TopTable({ title, rows }: { title: string; rows: TopItem[] }) {
  const max = maxAmount(rows);
  return (
    <Panel title={title}>
      {rows.length === 0 ? (
        <EmptyState title="မရှိပါ" />
      ) : (
        <TableWrap>
          <DataTable>
            <thead>
              <tr>
                <th className="mk-rank">#</th>
                <th>ပစ္စည်း</th>
                <th className="num">ငွေပမာဏ</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.itemId}>
                  <td className="mk-rank">{index + 1}</td>
                  <td>{itemText(row)}</td>
                  <td className="num mk-amount-bar">
                    <span className="mk-amount-bar__fill" style={{ "--mk-bar": barPercent(row.lineAmountSum, max) } as CSSProperties} />
                    <span className="mk-amount-bar__value">
                      <Num value={row.lineAmountSum} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </TableWrap>
      )}
    </Panel>
  );
}

function voucherHint(vouchers: number, lines: number): string {
  return `ဘောက်ချာ ${vouchers} ခု · လိုင်း ${lines}`;
}

export function ReportsPage() {
  const tab = useSubTab(REPORT_TABS, "summary");
  const [seed] = useState(() => presetRange("month"));
  const [from, setFrom] = useState(seed.from);
  const [to, setTo] = useState(seed.to);
  const [preset, setPreset] = useState<PresetId | null>("month");
  const [itemId, setItemId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [items, setItems] = useState<ItemOpt[]>([]);
  const [suppliers, setSuppliers] = useState<PartyOpt[]>([]);
  const [customers, setCustomers] = useState<PartyOpt[]>([]);
  const [summary, setSummary] = useState<SummaryRes | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [summaryBusy, setSummaryBusy] = useState(true);
  const [profitBusy, setProfitBusy] = useState(false);
  const [itemProfit, setItemProfit] = useState<ProfitRes | null>(null);
  const [loanOut, setLoanOut] = useState<LoanReportRow[]>([]);
  const [loanIn, setLoanIn] = useState<LoanReportRow[]>([]);
  const [loanBusy, setLoanBusy] = useState(false);

  // Only the newest request of each kind may update the screen.
  const summaryTicket = useRef(0);
  const profitTicket = useRef(0);

  const loadItems = useCallback(async () => {
    const data = await api<ItemOpt[]>("/api/items");
    setItems(data);
  }, []);

  const loadParties = useCallback(async () => {
    const [s, c] = await Promise.all([api<PartyOpt[]>("/api/suppliers"), api<PartyOpt[]>("/api/customers")]);
    setSuppliers(s);
    setCustomers(c);
  }, []);

  useEffect(() => {
    void Promise.all([loadItems(), loadParties()]).catch((e) => setError(e instanceof Error ? e.message : "မဖွင့်နိုင်ပါ"));
  }, [loadItems, loadParties]);

  const loadSummary = useCallback(async () => {
    const ticket = ++summaryTicket.current;
    setError(null);
    setSummaryBusy(true);
    try {
      const qs = new URLSearchParams({ from, to });
      if (supplierId) qs.set("supplierId", supplierId);
      if (customerId) qs.set("customerId", customerId);
      const data = await api<SummaryRes>(`/api/reports/summary?${qs.toString()}`);
      if (ticket === summaryTicket.current) setSummary(data);
    } catch (e) {
      if (ticket !== summaryTicket.current) return;
      setError(e instanceof Error ? e.message : "အကျဉ်းချုပ် မဖွင့်နိုင်ပါ");
      setSummary(null);
    } finally {
      if (ticket === summaryTicket.current) setSummaryBusy(false);
    }
  }, [from, to, supplierId, customerId]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const loadItemProfit = useCallback(async () => {
    const ticket = ++profitTicket.current;
    setError(null);
    setProfitBusy(true);
    setItemProfit(null);
    try {
      const data = await api<ProfitRes>(`/api/reports/item-profit?from=${from}&to=${to}`);
      if (ticket === profitTicket.current) setItemProfit(data);
    } catch (e) {
      if (ticket !== profitTicket.current) return;
      setError(e instanceof Error ? e.message : "မဖွင့်နိုင်ပါ");
    } finally {
      if (ticket === profitTicket.current) setProfitBusy(false);
    }
  }, [from, to]);

  useEffect(() => {
    if (tab !== "profit") return;
    void loadItemProfit();
  }, [tab, loadItemProfit]);

  const loadLoans = useCallback(async () => {
    setError(null);
    setLoanBusy(true);
    try {
      const [outRows, inRows] = await Promise.all([
        api<LoanReportRow[]>("/api/loans/report?partyType=CUSTOMER"),
        api<LoanReportRow[]>("/api/loans/report?partyType=SUPPLIER"),
      ]);
      setLoanOut(outRows);
      setLoanIn(inRows);
    } catch (e) {
      setError(e instanceof Error ? e.message : "မဖွင့်နိုင်ပါ");
    } finally {
      setLoanBusy(false);
    }
  }, []);

  useEffect(() => {
    if (tab !== "loans") return;
    void loadLoans();
  }, [tab, loadLoans]);

  async function run(kind: ReportKind) {
    setError(null);
    setBusy(kind);
    try {
      const qs = new URLSearchParams({ from, to });
      if (kind === "ledger" && itemId) qs.set("itemId", itemId);
      if (kind === "adjustments" && itemId) qs.set("itemId", itemId);
      const path =
        kind === "inventory"
          ? "/api/reports/inventory-value.csv"
          : kind === "purchases"
          ? `/api/reports/purchases.csv?${qs}`
          : kind === "sales"
            ? `/api/reports/sales.csv?${qs}`
            : kind === "ledger"
              ? `/api/reports/ledger.csv?${qs}`
              : `/api/reports/adjustments.csv?${qs}`;
      const name =
        kind === "inventory"
          ? "inventory_value_fifo.csv"
          : kind === "purchases"
          ? `purchases_${from}_${to}.csv`
          : kind === "sales"
            ? `sales_${from}_${to}.csv`
            : kind === "ledger"
              ? `stock_ledger_${from}_${to}.csv`
              : `stock_adjustments_${from}_${to}.csv`;
      await downloadCsv(path, name);
    } catch (e) {
      setError(e instanceof Error ? e.message : "CSV မထုတ်နိုင်ပါ");
    } finally {
      setBusy(null);
    }
  }

  function selectPreset(id: PresetId) {
    const range = presetRange(id);
    setPreset(id);
    setFrom(range.from);
    setTo(range.to);
  }

  const selectedItem = items.find((item) => item.id === itemId);
  const itemLabel = selectedItem
    ? `${selectedItem.code ? `${selectedItem.code} — ` : ""}${selectedItem.name}`
    : "အားလုံး";
  const itemFilterText = itemId && selectedItem ? `ရက်စွဲ · ပစ္စည်း ${itemLabel}` : "ရက်စွဲ · ပစ္စည်း အားလုံး";

  const exportRows: { kind: ReportKind; title: string; detail: string; filters: string }[] = [
    { kind: "purchases", title: "အဝယ် CSV", detail: "ကာလအတွင်း အဝယ်လိုင်းများ", filters: "ရက်စွဲ" },
    { kind: "sales", title: "အရောင်း CSV", detail: "ကာလအတွင်း အရောင်းလိုင်းများ", filters: "ရက်စွဲ" },
    { kind: "ledger", title: "Stock ledger CSV", detail: "ပစ္စည်းလက်ကျန် လှုပ်ရှားမှု", filters: itemFilterText },
    {
      kind: "adjustments",
      title: "ပစ္စည်းလက်ကျန် ချိန်ညှိမှု CSV",
      detail: "လက်ကျန် ချိန်ညှိမှတ်တမ်း",
      filters: itemFilterText,
    },
    {
      kind: "inventory",
      title: "FIFO ကုန်လက်ကျန်တန်ဖိုး CSV",
      detail: "လက်ရှိ FIFO ကုန်လက်ကျန်တန်ဖိုး။ ရက်စွဲကို မသုံးပါ။",
      filters: "မပါ",
    },
  ];

  return (
    <div className="desk mk-page">
      <div className="mk-sticky-head">
        <PageHeader
          title="အစီရင်ခံစာ"
          help="ရက်စွဲသည် အကျဉ်းချုပ်၊ ပစ္စည်းအလိုက်အမြတ်၊ CSV အတွက် သုံးသည်။ ဖြန့်ဖြူးရောင်းချသူနှင့် ဝယ်သူ filter သည် အကျဉ်းချုပ်တွင်သာ ပါသည်။"
        />
        <FilterBar>
          <label className="mk-field mk-field--date">
            <span>မှ</span>
            <input
              type="date"
              value={from}
              onChange={(e) => {
                const value = e.target.value;
                setFrom(value);
                setPreset(matchedPreset({ from: value, to }));
              }}
            />
          </label>
          <label className="mk-field mk-field--date">
            <span>ထိ</span>
            <input
              type="date"
              value={to}
              onChange={(e) => {
                const value = e.target.value;
                setTo(value);
                setPreset(matchedPreset({ from, to: value }));
              }}
            />
          </label>
          <div className="mk-chips" role="group" aria-label="ရက်အပိုင်းအခြား">
            {PRESETS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={preset === item.id ? "mk-chip is-on" : "mk-chip"}
                aria-pressed={preset === item.id}
                onClick={() => selectPreset(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </FilterBar>
        <SubTabs tabs={REPORT_TABS} defaultTab="summary" />
      </div>

      {error ? (
        <InlineAlert tone="danger" onDismiss={() => setError(null)}>
          <div className="mk-alert-row">
            <span>{error}</span>
            {tab === "summary" ? (
              <Button size="sm" onClick={() => void loadSummary()}>
                ပြန်စမ်းမယ်
              </Button>
            ) : null}
            {tab === "profit" ? (
              <Button size="sm" onClick={() => void loadItemProfit()}>
                ပြန်စမ်းမယ်
              </Button>
            ) : null}
            {tab === "loans" ? (
              <Button size="sm" onClick={() => void loadLoans()}>
                ပြန်စမ်းမယ်
              </Button>
            ) : null}
          </div>
        </InlineAlert>
      ) : null}

      {tab === "summary" ? (
        <div className="mk-stack">
          <div className="mk-inline-bar">
            <label className="mk-field mk-field--filter">
              <span>ဖြန့်ဖြူးရောင်းချသူ</span>
              <CellAutocomplete
                value={suppliers.find((s) => s.id === supplierId)?.name ?? "အားလုံး"}
                options={[{ id: "", label: "အားလုံး" }, ...suppliers.map((s) => ({ id: s.id, label: s.name }))]}
                placeholder="ဖြန့်ဖြူးရောင်းချသူ..."
                onSelect={(opt) => setSupplierId(opt.id)}
              />
              <span className="mk-field__hint">အဝယ်စာရင်းသာ</span>
            </label>
            <label className="mk-field mk-field--filter">
              <span>ဝယ်သူ/ဖောက်သည်</span>
              <CellAutocomplete
                value={customers.find((c) => c.id === customerId)?.name ?? "အားလုံး"}
                options={[{ id: "", label: "အားလုံး" }, ...customers.map((c) => ({ id: c.id, label: c.name }))]}
                placeholder="ဝယ်သူ/ဖောက်သည်..."
                onSelect={(opt) => setCustomerId(opt.id)}
              />
              <span className="mk-field__hint">အရောင်းစာရင်းသာ</span>
            </label>
            <div className="mk-bar-end">
              <Button
                variant="ghost"
                size="sm"
                className="mk-icon-btn"
                title="ပြန်တင်မယ်"
                aria-label="ပြန်တင်မယ်"
                aria-busy={summaryBusy}
                disabled={summaryBusy}
                onClick={() => void loadSummary()}
              >
                <RefreshCw size={16} strokeWidth={1.75} aria-hidden className={summaryBusy ? "mk-spin" : undefined} />
              </Button>
            </div>
          </div>
          {summaryBusy && !summary ? <Skeleton lines={8} /> : null}
          {summary ? (
            <>
              <div className="mk-stat-row">
                <StatCard
                  label="အဝယ်"
                  value={fmtMoney(summary.purchases.lineAmountSum)}
                  hint={voucherHint(summary.purchases.transactionCount, summary.purchases.lineCount)}
                  tone={moneyTone(summary.purchases.lineAmountSum) === "neg" ? "danger" : "neutral"}
                />
                <StatCard
                  label="အရောင်း"
                  value={fmtMoney(summary.sales.lineAmountSum)}
                  hint={voucherHint(summary.sales.transactionCount, summary.sales.lineCount)}
                  tone={moneyTone(summary.sales.lineAmountSum) === "neg" ? "danger" : "neutral"}
                />
                <StatCard label="ပစ္စည်းလက်ကျန် ချိန်ညှိမှု" value={String(summary.stockAdjustmentsInPeriod)} hint="ခု" />
              </div>
              <div className="mk-report-cols">
                <TopTable title="အဝယ် အများဆုံး ပစ္စည်း (ငွေပမာဏအလိုက်)" rows={summary.topPurchaseItems} />
                <TopTable title="အရောင်း အများဆုံး ပစ္စည်း (ငွေပမာဏအလိုက်)" rows={summary.topSaleItems} />
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      {tab === "profit" ? (
        <div className="mk-stack">
          {profitBusy && !itemProfit ? <Skeleton lines={6} /> : null}
          {itemProfit && !itemProfit.cogsComplete ? <InlineAlert tone="warn">{itemProfit.note}</InlineAlert> : null}
          {itemProfit && itemProfit.cogsComplete ? <InlineAlert tone="info">{itemProfit.note}</InlineAlert> : null}
          {itemProfit && itemProfit.rows.length === 0 ? <EmptyState title="ဒီကာလမှာ အမြတ်စာရင်း မရှိသေးပါ။" /> : null}
          {itemProfit && itemProfit.rows.length > 0 ? (
            <TableWrap viewport>
              <DataTable>
                <thead>
                  <tr>
                    <th>ပစ္စည်း</th>
                    <th className="num">အရောင်း</th>
                    <th className="num">ကုန်ကျစရိတ် (COGS)</th>
                    <th className="num">အမြတ်</th>
                  </tr>
                </thead>
                <tbody>
                  {itemProfit.rows.map((row) => (
                    <tr key={row.itemId}>
                      <td>{row.name}</td>
                      <td className="num">
                        <Num value={row.revenue} />
                      </td>
                      <td className="num">
                        {row.cogs == null ? (
                          <span className="mk-num-badge">
                            <Num value={null} />
                            <Badge tone="warn">မပြည့်</Badge>
                          </span>
                        ) : (
                          <Num value={row.cogs} />
                        )}
                      </td>
                      <td className="num">
                        <Num value={row.grossProfit} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </TableWrap>
          ) : null}
        </div>
      ) : null}

      {tab === "loans" ? (
        <div className="mk-stack">
          {loanBusy ? <Skeleton lines={4} /> : null}
          <Panel title="ချေးထုတ်ထားသော ပစ္စည်းများ">
            {loanOut.length === 0 ? (
              <EmptyState title="ချေးထုတ်ကျန် မရှိပါ" />
            ) : (
              <TableWrap>
                <DataTable>
                  <thead>
                    <tr>
                      <th>ရက်စွဲ</th>
                      <th>ဖောက်သည်</th>
                      <th>ရောင်းပေးသူ</th>
                      <th>ပစ္စည်း</th>
                      <th>ယူနစ်</th>
                      <th className="num">ကျန်</th>
                      <th className="num">တန်ဖိုး</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loanOut.map((row) => (
                      <tr key={row.id}>
                        <td>{row.loanDate}</td>
                        <td>{row.party?.name ?? "—"}</td>
                        <td>{row.buyer?.name ?? "—"}</td>
                        <td>{row.item.name}</td>
                        <td>{row.unit.label}</td>
                        <td className="num">{row.remainingQty}</td>
                        <td className="num">
                          <Num value={row.value} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              </TableWrap>
            )}
          </Panel>
          <Panel title="ချေးယူထားသော ပစ္စည်းများ">
            {loanIn.length === 0 ? (
              <EmptyState title="ချေးယူကျန် မရှိပါ" />
            ) : (
              <TableWrap>
                <DataTable>
                  <thead>
                    <tr>
                      <th>ရက်စွဲ</th>
                      <th>ဖြန့်ဖြူးရောင်းချသူ</th>
                      <th>ဝယ်ပေးသူ</th>
                      <th>ပစ္စည်း</th>
                      <th>ယူနစ်</th>
                      <th className="num">ကျန်</th>
                      <th className="num">တန်ဖိုး</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loanIn.map((row) => (
                      <tr key={row.id}>
                        <td>{row.loanDate}</td>
                        <td>{row.party?.name ?? "—"}</td>
                        <td>{row.buyer?.name ?? "—"}</td>
                        <td>{row.item.name}</td>
                        <td>{row.unit.label}</td>
                        <td className="num">{row.remainingQty}</td>
                        <td className="num">
                          <Num value={row.value} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              </TableWrap>
            )}
          </Panel>
        </div>
      ) : null}

      {tab === "export" ? (
        <div className="mk-stack">
          <InlineAlert tone="info">
            CSV တွေက ရက်စွဲ (နဲ့ ပစ္စည်း) ကိုသာ သုံးသည်။ ဝယ်သူ/ဖြန့်ဖြူးရောင်းချသူ filter မပါ။
          </InlineAlert>
          <label className="mk-field mk-field--filter">
            <span>ပစ္စည်း</span>
            <CellAutocomplete
              value={itemLabel}
              options={[
                { id: "", label: "အားလုံး" },
                ...items.map((item) => ({
                  id: item.id,
                  label: `${item.code ? `${item.code} — ` : ""}${item.name}`,
                })),
              ]}
              placeholder="အမျိုးအမည်..."
              onSelect={(opt) => setItemId(opt.id)}
            />
            <span className="mk-field__hint">Stock ledger နှင့် ချိန်ညှိမှု CSV တွင်သာ ပါသည်</span>
          </label>
          <ul className="mk-export-list">
            {exportRows.map((row) => (
              <li key={row.kind} className="mk-export-row">
                <div className="mk-export-row__main">
                  <div className="mk-export-row__title">{row.title}</div>
                  <p className="mk-sub">{row.detail}</p>
                  <div className="mk-export-row__filters">
                    <span className="mk-sub">စစ်ထုတ်ချက်</span>
                    <Badge>{row.filters}</Badge>
                  </div>
                </div>
                <Button
                  variant="secondary"
                  disabled={busy !== null}
                  aria-busy={busy === row.kind}
                  onClick={() => void run(row.kind)}
                >
                  {busy === row.kind ? "ထုတ်နေသည်…" : "CSV ထုတ်မယ်"}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
