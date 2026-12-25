import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { CellAutocomplete } from "../components/CellAutocomplete";
import { MoneyAccountBadge } from "../components/MoneyAccountBadge";
import {
  Button,
  DataTable,
  DateRangeFilter,
  EmptyState,
  FilterBar,
  InlineAlert,
  Num,
  PageHeader,
  Skeleton,
  StatCard,
  TableWrap,
  yearToDateRange,
} from "../components/ui";
import { fmtDate, fmtMoney, monthStartYangon, todayYangon } from "../lib/format";
import { moneyAccountKindLabel } from "../lib/labels";
import { onPaymentsChanged } from "../lib/paymentEvents";
import { useMoneyAccounts } from "../lib/useMoneyAccounts";

const PAGE_LIMIT = 500;
const REFRESH_GAP_MS = 5000;

const clockFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Yangon",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function fmtClock(date: Date): string {
  const parts = clockFormatter.formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  let hour = pick("hour");
  if (hour === "24") hour = "00";
  return `${hour.padStart(2, "0")}:${pick("minute").padStart(2, "0")}:${pick("second").padStart(2, "0")}`;
}

type Kind = "sale" | "purchase";

type Party = { id: string; name: string };

type AccountSummary = {
  moneyAccountId: string | null;
  name: string;
  kind: string;
  total: string;
  count: number;
};

type PaymentRow = {
  id: string;
  paymentDate: string;
  amount: string;
  note: string | null;
  createdAt: string;
  moneyAccount: { id: string; name: string; kind: string } | null;
  transaction: {
    id: string;
    sequence: number;
    saleDate?: string;
    purchaseDate?: string;
    totalAmount: string;
    party: { id: string; name: string };
  };
};

type PaymentGroup = {
  paymentDate: string;
  partyId: string;
  partyName: string;
  total: string;
  count: number;
  paymentIds: string[];
};

type PaymentLog = {
  rows: PaymentRow[];
  groups?: PaymentGroup[];
  summary: { count: number; total: string; byAccount: AccountSummary[] };
  truncated: boolean;
};

const COPY = {
  sale: {
    title: "ငွေလက်ခံမှတ်တမ်း",
    party: "ဝယ်သူ",
    api: "/api/sales/payments",
    partyApi: "/api/customers",
    partyQuery: "customerId",
    settle: "/settle/receivable",
    voucher: "/sales/transactions",
  },
  purchase: {
    title: "ငွေပေးမှတ်တမ်း",
    party: "ဖြန့်ဖြူးရောင်းချသူ",
    api: "/api/purchases/payments",
    partyApi: "/api/suppliers",
    partyQuery: "supplierId",
    settle: "/settle/payable",
    voucher: "/purchases/transactions",
  },
} as const;

export function PaymentLogPage({ kind }: { kind: Kind }) {
  const copy = COPY[kind];
  const { accounts } = useMoneyAccounts();
  const [range, setRange] = useState(() => ({ from: monthStartYangon(), to: todayYangon() }));
  const [accountId, setAccountId] = useState("");
  const [partyId, setPartyId] = useState("");
  const [parties, setParties] = useState<Party[]>([]);
  const [data, setData] = useState<PaymentLog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [refreshedAt, setRefreshedAt] = useState<Date | null>(null);
  const request = useRef(0);
  const loadingRef = useRef(false);
  const lastRefreshRef = useRef(0);

  useEffect(() => {
    let live = true;
    api<Party[]>(copy.partyApi)
      .then((rows) => {
        if (live) setParties(rows);
      })
      .catch(() => {
        if (live) setParties([]);
      });
    return () => {
      live = false;
    };
  }, [copy.partyApi]);

  const load = useCallback(async () => {
    const ticket = ++request.current;
    setLoading(true);
    loadingRef.current = true;
    lastRefreshRef.current = Date.now();
    setError(null);
    const qs = new URLSearchParams();
    if (range.from) qs.set("from", range.from);
    if (range.to) qs.set("to", range.to);
    qs.set("limit", String(PAGE_LIMIT));
    if (accountId) qs.set("moneyAccountId", accountId);
    if (partyId) qs.set(copy.partyQuery, partyId);
    try {
      const result = await api<PaymentLog>(`${copy.api}?${qs.toString()}`);
      if (ticket !== request.current) return;
      setData(result);
    } catch (caught) {
      if (ticket !== request.current) return;
      setData(null);
      setError(caught instanceof Error ? caught.message : "စာရင်း မဖွင့်နိုင်ပါ");
    } finally {
      if (ticket === request.current) {
        loadingRef.current = false;
        setLoading(false);
        setRefreshedAt(new Date());
      }
    }
  }, [accountId, copy.api, copy.partyQuery, partyId, range.from, range.to]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const refreshIfStale = useCallback(() => {
    if (loadingRef.current) return;
    if (Date.now() - lastRefreshRef.current < REFRESH_GAP_MS) return;
    void load();
  }, [load]);

  useEffect(() => {
    const onFocus = () => refreshIfStale();
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshIfStale();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    const unsubscribe = onPaymentsChanged(() => {
      if (loadingRef.current) return;
      void load();
    });
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
      unsubscribe();
    };
  }, [load, refreshIfStale]);

  const partyName = parties.find((row) => row.id === partyId)?.name ?? "အားလုံး";
  const groups = data?.groups ?? [];
  const rowsById = new Map((data?.rows ?? []).map((row) => [row.id, row]));
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  return (
    <div className="desk mk-page">
      <div className="mk-sticky-head">
        <PageHeader
          title={copy.title}
          help="ဘောက်ချာပေါ်မှာ မှတ်ထားတဲ့ ငွေရ/ငွေပေး ကိုသာ ပြပါသည်။ ရက်စွဲက ငွေပေးခဲ့တဲ့ ရက်စွဲပါ (ဘောက်ချာရက်စွဲ မဟုတ်ပါ)။ အဖွင့်ကုန် ပေးရန်ငွေ၊ ပြန်အမ်းငွေ၊ အသုံးစရိတ် မပါပါ။"
        />
        <FilterBar>
          <DateRangeFilter from={range.from} to={range.to} onChange={setRange} />
          <label className="mk-field mk-field--filter">
            <span>အကောင့်</span>
            <select value={accountId} onChange={(event) => setAccountId(event.target.value)}>
              <option value="">အားလုံး</option>
              {accounts.map((row) => (
                <option key={row.id} value={row.id}>
                  {moneyAccountKindLabel(row.kind)} · {row.name}
                </option>
              ))}
            </select>
          </label>
          <label className="mk-field mk-field--filter">
            <span>{copy.party}</span>
            <CellAutocomplete
              value={partyName}
              options={[{ id: "", label: "အားလုံး" }, ...parties.map((row) => ({ id: row.id, label: row.name }))]}
              placeholder={`${copy.party}...`}
              onSelect={(opt) => setPartyId(opt.id)}
            />
          </label>
          <div className="mk-bar-end">
            <Button size="sm" variant="secondary" disabled={loading} aria-busy={loading} onClick={() => void load()}>
              ပြန်တင်မယ်
            </Button>
            {refreshedAt ? <span className="mk-sub">နောက်ဆုံးပြန်တင်ချိန် {fmtClock(refreshedAt)}</span> : null}
          </div>
        </FilterBar>
        <p className="mk-note" title="ငွေပေးခဲ့တဲ့ ရက်စွဲ">
          ငွေပေးခဲ့တဲ့ ရက်စွဲ
        </p>
      </div>

      {error ? (
        <InlineAlert tone="danger">
          <div className="mk-alert-row">
            <span>{error}</span>
            <Button size="sm" onClick={() => setReloadKey((key) => key + 1)}>
              ပြန်စမ်းမယ်
            </Button>
          </div>
        </InlineAlert>
      ) : null}

      {loading && !data ? <Skeleton lines={6} /> : null}

      {!loading && !error && data && data.rows.length === 0 ? (
        <EmptyState
          title="ဒီကာလမှာ မှတ်တမ်း မရှိပါ"
          body="ရက်စွဲက ငွေလက်ခံ/ငွေပေး မှတ်ခဲ့တဲ့ ရက်စွဲအတိုင်း ရှာတာပါ (ဘောက်ချာရက်စွဲ မဟုတ်ပါ)။ ရက်ကို ချဲ့ကြည့်ပါ။"
          action={
            <Button size="sm" variant="secondary" onClick={() => setRange(yearToDateRange())}>
              ဒီနှစ်
            </Button>
          }
        />
      ) : null}

      {data && data.rows.length > 0 ? (
        <div className="mk-stack">
          <div className="mk-stat-row">
            <StatCard label="စုစုပေါင်း" value={fmtMoney(data.summary.total)} />
            <StatCard label="အကြိမ်ရေ" value={String(data.summary.count)} hint="ခု" />
          </div>
          <div className="mk-chips" role="group" aria-label="အကောင့်အလိုက်">
            {data.summary.byAccount.map((row) => {
              const value = row.moneyAccountId ?? "";
              const on = Boolean(value) && value === accountId;
              return (
                <button
                  key={value || row.name}
                  type="button"
                  className={on ? "mk-chip is-on" : "mk-chip"}
                  aria-pressed={on}
                  onClick={() => {
                    if (value) setAccountId(value);
                  }}
                >
                  {row.name} · {fmtMoney(row.total)}
                </button>
              );
            })}
          </div>
          {data.truncated ? (
            <InlineAlert tone="info">
              ရလဒ်များလွန်းလို့ နောက်ဆုံး {PAGE_LIMIT} ခုကိုသာ ပြထားသည်။ စုစုပေါင်းက အားလုံးကို ထည့်တွက်ထားသည်။ ရက်စွဲကို ကျဉ်းပါ။
            </InlineAlert>
          ) : null}
          <TableWrap viewport>
            <DataTable>
              <thead>
                <tr>
                  <th>ရက်စွဲ</th>
                  <th>{copy.party}</th>
                  <th>ကြိမ်ရေ</th>
                  <th className="num">Total</th>
                  <th>ဘောက်ချာ</th>
                  <th>အကောင့်</th>
                  <th className="num">ပမာဏ</th>
                  <th>မှတ်ချက်</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => {
                  const key = `${group.paymentDate}|${group.partyId}`;
                  const open = Boolean(openGroups[key]);
                  return (
                    <Fragment key={key}>
                      <tr>
                        <td>{fmtDate(group.paymentDate)}</td>
                        <td>
                          <Link to={`${copy.settle}/${group.partyId}`}>{group.partyName}</Link>
                        </td>
                        <td>{group.count}</td>
                        <td className="num">
                          <Num value={group.total} />
                        </td>
                        <td colSpan={4}>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            aria-expanded={open}
                            onClick={() => setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }))}
                          >
                            {open ? "ပိတ်မည်" : "ဖြန့်ကြည့်မည်"}
                          </button>
                        </td>
                      </tr>
                      {group.paymentIds.map((id) => {
                        const row = rowsById.get(id);
                        if (!row) return null;
                        const txDate = row.transaction.saleDate ?? row.transaction.purchaseDate ?? "";
                        return (
                          <tr key={row.id} hidden={!open}>
                            <td>{fmtDate(row.paymentDate)}</td>
                            <td>
                              <Link to={`${copy.settle}/${row.transaction.party.id}`}>{row.transaction.party.name}</Link>
                            </td>
                            <td />
                            <td />
                            <td>
                              <Link to={`${copy.voucher}/${row.transaction.id}?from=payments`}>
                                #{row.transaction.sequence} · {fmtDate(txDate)}
                              </Link>
                            </td>
                            <td>
                              <MoneyAccountBadge account={row.moneyAccount} />
                            </td>
                            <td className="num">
                              <Num value={row.amount} />
                            </td>
                            <td>{row.note?.trim() ? row.note : "—"}</td>
                          </tr>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td>စုစုပေါင်း</td>
                  <td />
                  <td />
                  <td className="num">
                    <strong>
                      <Num value={data.summary.total} />
                    </strong>
                  </td>
                  <td />
                  <td />
                  <td />
                  <td />
                </tr>
              </tfoot>
            </DataTable>
          </TableWrap>
        </div>
      ) : null}
    </div>
  );
}
