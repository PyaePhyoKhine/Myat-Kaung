import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth/AuthContext";
import { canEditModule, canViewModule } from "../auth/access";
import { PaymentForm, type PaymentPayload } from "../components/PaymentForm";
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  FilterBar,
  InlineAlert,
  Num,
  PageHeader,
  Skeleton,
  StatCard,
  TableWrap,
} from "../components/ui";
import { ageInDays } from "../lib/ageDays";
import { fmtMoney, moneyTone, todayYangon } from "../lib/format";
import { notifyPaymentsChanged } from "../lib/paymentEvents";
import { outstandingAmount } from "../lib/payStatus";

type Kind = "payable" | "receivable";
type PartySort = "balance" | "oldest" | "name";

type PartyRef = { id: string; name: string; phone?: string | null };

type TxRow = {
  id: string;
  sequence: number;
  totalAmount: string;
  paidAmount?: string;
  receivedAmount?: string;
  returnCredit?: string;
  purchaseDate?: string;
  saleDate?: string;
  supplier?: PartyRef;
  customer?: PartyRef;
  payments?: Array<{
    id?: string;
    paymentDate: string;
    amount?: string;
    moneyAccount?: { id: string; name: string; kind: string } | null;
  }>;
};

function paidDateOf(tx: TxRow, kind: Kind) {
  return tx.payments?.[0]?.paymentDate || dateOf(tx, kind);
}

const COPY = {
  payable: {
    title: "ပေးရန်",
    hint: "ပေးရန်ကျန်တဲ့ ဖြန့်ဖြူးရောင်းချသူတွေပါ။ ဆိုင်အမည်ကို နှိပ်ပြီး ဘောက်ချာအလိုက် ငွေရှင်းပါ။",
    empty: "ပေးရန်ကျန်တဲ့ ဆိုင် မရှိပါ။",
    party: "ဖြန့်ဖြူးရောင်းချသူ",
    balance: "ပေးရန်ကျန်",
    paid: "ပေးပြီး",
    paidSection: "ပေးပြီးသား",
    pay: "ငွေရှင်း",
    master: "ဖြန့်ဖြူးရောင်းချသူ စာရင်း",
    masterTo: "/masters/suppliers",
    masterModule: "suppliers" as const,
    dateList: "ရက်စွဲအလိုက် အဝယ်",
    dateTo: "/purchases/transactions",
    listApi: "/api/purchases/transactions",
    partyQuery: "supplierId",
    payApi: "/api/purchases/transactions",
    logTo: "/payments/paid",
    module: "purchases" as const,
    missing: "ဒီဖြန့်ဖြူးရောင်းချသူရဲ့ စာရင်း မတွေ့ပါ။",
  },
  receivable: {
    title: "ရရန်",
    hint: "ရရန်ကျန်တဲ့ ဝယ်သူ/ဖောက်သည်တွေပါ။ အမည်ကို နှိပ်ပြီး ဘောက်ချာအလိုက် ငွေရမှတ်ပါ။",
    empty: "ရရန်ကျန်တဲ့ ဖောက်သည် မရှိပါ။",
    party: "ဝယ်သူ/ဖောက်သည်",
    balance: "ရရန်ကျန်",
    paid: "ရပြီး",
    paidSection: "ရပြီးသား",
    pay: "ငွေရ",
    master: "ဝယ်သူ/ဖောက်သည် စာရင်း",
    masterTo: "/masters/customers",
    masterModule: "customers" as const,
    dateList: "ရက်စွဲအလိုက် အရောင်း",
    dateTo: "/sales/transactions",
    listApi: "/api/sales/transactions",
    partyQuery: "customerId",
    payApi: "/api/sales/transactions",
    logTo: "/payments/received",
    module: "sales" as const,
    missing: "ဒီဝယ်သူ/ဖောက်သည်ရဲ့ စာရင်း မတွေ့ပါ။",
  },
} as const;

function toCents(value: string | number) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

function partyOf(tx: TxRow, kind: Kind) {
  return kind === "payable" ? tx.supplier : tx.customer;
}

function dateOf(tx: TxRow, kind: Kind) {
  return (kind === "payable" ? tx.purchaseDate : tx.saleDate) ?? "";
}

function ymd(value: string) {
  return value.slice(0, 10);
}

function paidCents(tx: TxRow, kind: Kind) {
  return toCents(kind === "payable" ? tx.paidAmount ?? "0" : tx.receivedAmount ?? "0");
}

function remainCents(tx: TxRow, kind: Kind) {
  const settled = kind === "payable" ? tx.paidAmount ?? "0" : tx.receivedAmount ?? "0";
  return Math.round(outstandingAmount(tx.totalAmount, tx.returnCredit ?? "0", settled) * 100);
}

function detailTo(kind: Kind, id: string) {
  const path = kind === "payable" ? `/purchases/transactions/${id}` : `/sales/transactions/${id}`;
  return `${path}?from=settle`;
}

function openVouchers(data: TxRow[], kind: Kind) {
  return data
    .filter((tx) => remainCents(tx, kind) > 0)
    .sort((a, b) => dateOf(a, kind).localeCompare(dateOf(b, kind)) || a.sequence - b.sequence);
}

function pickNextOpen(data: TxRow[], kind: Kind, paidId: string, previousIds: string[]) {
  const open = openVouchers(data, kind);
  const pos = previousIds.indexOf(paidId);
  const later = new Set(pos >= 0 ? previousIds.slice(pos + 1) : []);
  return open.find((tx) => later.has(tx.id)) ?? open.find((tx) => tx.id === paidId) ?? null;
}

function moneyClass(cents: number) {
  return moneyTone(cents / 100) === "neg" ? "mk-num mk-num--neg" : "mk-num";
}

function useMinWidth(query: string) {
  const [matches, setMatches] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
    return window.matchMedia(query).matches;
  });
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const onChange = () => setMatches(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

export function SettleDesk({ kind }: { kind: Kind }) {
  const { partyId } = useParams();
  if (partyId) return <SettleParty kind={kind} partyId={partyId} />;
  return <SettleIndex kind={kind} />;
}

function SettleIndex({ kind }: { kind: Kind }) {
  const copy = COPY[kind];
  const navigate = useNavigate();
  const { user } = useAuth();
  const showMaster = canViewModule(user?.role, user?.permissions, copy.masterModule);
  const canPay = canEditModule(user?.role, user?.permissions, copy.module);
  const [rows, setRows] = useState<TxRow[]>([]);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<PartySort>("balance");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const today = todayYangon();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api<TxRow[]>(copy.listApi)
      .then((data) => {
        if (!cancelled) setRows(data);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "စာရင်း မဖွင့်နိုင်ပါ");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [copy.listApi, reloadKey]);

  const parties = useMemo(() => {
    const map = new Map<string, { id: string; name: string; phone: string | null; balance: number; openCount: number; oldest: string }>();
    for (const tx of rows) {
      const party = partyOf(tx, kind);
      if (!party) continue;
      const rem = remainCents(tx, kind);
      const current = map.get(party.id) ?? {
        id: party.id,
        name: party.name,
        phone: party.phone ?? null,
        balance: 0,
        openCount: 0,
        oldest: "",
      };
      if (rem > 0) {
        current.balance += rem;
        current.openCount += 1;
        const day = ymd(dateOf(tx, kind));
        if (day && (current.oldest === "" || day < current.oldest)) current.oldest = day;
      }
      map.set(party.id, current);
    }
    const q = search.trim().toLowerCase();
    const list = [...map.values()]
      .filter((party) => party.balance > 0)
      .filter((party) => !q || party.name.toLowerCase().includes(q) || (party.phone ?? "").toLowerCase().includes(q));
    list.sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "oldest") {
        return (a.oldest || "9999-99-99").localeCompare(b.oldest || "9999-99-99") || a.name.localeCompare(b.name);
      }
      return b.balance - a.balance || a.name.localeCompare(b.name);
    });
    return list;
  }, [rows, kind, search, sort]);

  const totalCents = parties.reduce((sum, party) => sum + party.balance, 0);
  const voucherCount = parties.reduce((sum, party) => sum + party.openCount, 0);

  return (
    <div className="desk mk-settle-index">
      <PageHeader
        title={copy.title}
        help={copy.hint}
        actions={
          <>
            {!loading && !error ? (
              <StatCard className="mk-header-stat" label={copy.balance} value={fmtMoney(totalCents / 100)} hint={`${parties.length} ဦး`} />
            ) : null}
            <Link className="mk-btn mk-btn--secondary mk-btn--sm" to={copy.logTo}>
              မှတ်တမ်းကြည့်မယ်
            </Link>
            <Link className="mk-btn mk-btn--secondary mk-btn--sm" to={copy.dateTo}>
              {copy.dateList}
            </Link>
            {showMaster ? (
              <Link className="mk-btn mk-btn--secondary mk-btn--sm" to={copy.masterTo}>
                {copy.master}
              </Link>
            ) : null}
          </>
        }
      />
      <FilterBar>
        <label className="mk-field mk-field--filter">
          <span>ရှာမယ်</span>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`${copy.party}…`} />
        </label>
        <label className="mk-field mk-field--sort">
          <span>စီမယ်</span>
          <select value={sort} onChange={(event) => setSort(event.target.value as PartySort)}>
            <option value="balance">ကျန်ငွေ အများဆုံး</option>
            <option value="oldest">အဟောင်းဆုံး ဘောက်ချာ</option>
            <option value="name">အမည်</option>
          </select>
        </label>
      </FilterBar>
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
      {loading ? (
        <TableWrap>
          <DataTable>
            <IndexHead />
            <tbody>
              {Array.from({ length: 6 }, (_, index) => (
                <tr key={index}>
                  <td colSpan={5}>
                    <Skeleton lines={1} />
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </TableWrap>
      ) : null}
      {!loading && !error && parties.length === 0 ? <EmptyState title={copy.empty} /> : null}
      {!loading && !error && parties.length > 0 ? (
        <TableWrap>
          <DataTable>
            <IndexHead />
            <tbody>
              {parties.map((party) => {
                const to = `/settle/${kind}/${party.id}`;
                return (
                  <tr
                    key={party.id}
                    className="mk-click-row"
                    tabIndex={0}
                    onClick={() => navigate(to)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && event.target === event.currentTarget) {
                        event.preventDefault();
                        navigate(to);
                      }
                    }}
                  >
                    <td>
                      <div>{party.name}</div>
                      {party.phone ? <div className="mk-sub">{party.phone}</div> : null}
                    </td>
                    <td>{party.openCount} ခု</td>
                    <td>{party.oldest ? `${party.oldest} · ${ageInDays(party.oldest, today)} ရက်ကြာ` : "—"}</td>
                    <td>
                      <strong>
                        <Num value={party.balance / 100} />
                      </strong>
                    </td>
                    <td>
                      {canPay ? (
                        <Link
                          className="mk-btn mk-btn--secondary mk-btn--sm"
                          to={to}
                          onClick={(event) => event.stopPropagation()}
                        >
                          {copy.pay}
                        </Link>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>စုစုပေါင်း</td>
                <td>{voucherCount} ခု</td>
                <td />
                <td>
                  <strong>
                    <Num value={totalCents / 100} />
                  </strong>
                </td>
                <td />
              </tr>
            </tfoot>
          </DataTable>
        </TableWrap>
      ) : null}
    </div>
  );
}

function IndexHead() {
  return (
    <thead>
      <tr>
        <th>အမည်</th>
        <th>ဘောက်ချာ</th>
        <th>အဟောင်းဆုံးရက်စွဲ</th>
        <th>
          <span className="mk-num">ကျန်ငွေ</span>
        </th>
        <th>
          <span className="mk-sr">လုပ်ဆောင်ချက်</span>
        </th>
      </tr>
    </thead>
  );
}

function SettleParty({ kind, partyId }: { kind: Kind; partyId: string }) {
  const copy = COPY[kind];
  const { user } = useAuth();
  const canPay = canEditModule(user?.role, user?.permissions, copy.module);
  const wide = useMinWidth("(min-width: 1100px)");
  const [rows, setRows] = useState<TxRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [paySession, setPaySession] = useState(0);
  const [formNotice, setFormNotice] = useState<{ id: number; text: string } | null>(null);
  const selectedRef = useRef<HTMLTableRowElement | null>(null);

  const load = useCallback(async () => {
    const qs = new URLSearchParams();
    qs.set(copy.partyQuery, partyId);
    const data = await api<TxRow[]>(`${copy.listApi}?${qs.toString()}`);
    setRows(data);
    return data;
  }, [copy.listApi, copy.partyQuery, partyId]);

  useEffect(() => {
    let live = true;
    setError(null);
    void load().catch((e) => {
      if (live) setError(e instanceof Error ? e.message : "စာရင်း မဖွင့်နိုင်ပါ");
    });
    return () => {
      live = false;
    };
  }, [load]);

  useEffect(() => {
    if (!formNotice) return;
    const timer = window.setTimeout(() => setFormNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [formNotice]);

  useEffect(() => {
    selectedRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [openId]);

  const party = rows?.map((tx) => partyOf(tx, kind)).find(Boolean) ?? null;
  const openRows = openVouchers(rows ?? [], kind);
  const paidRows = (rows ?? [])
    .filter((tx) => remainCents(tx, kind) <= 0)
    .sort((a, b) => dateOf(b, kind).localeCompare(dateOf(a, kind)) || b.sequence - a.sequence);
  const balance = openRows.reduce((sum, tx) => sum + remainCents(tx, kind), 0);
  const paying = openRows.find((tx) => tx.id === openId) ?? null;
  const payingRemain = paying ? remainCents(paying, kind) : 0;

  function startPay(tx: TxRow, keepNotice = false) {
    setOpenId(tx.id);
    setPaySession((session) => session + 1);
    if (!keepNotice) setFormNotice(null);
  }

  function closePay() {
    setOpenId(null);
  }

  async function savePay(tx: TxRow, payload: PaymentPayload) {
    const previousIds = openRows.map((row) => row.id);
    await api(`${copy.payApi}/${tx.id}/payments`, {
      method: "POST",
      json: {
        paymentDate: payload.paymentDate,
        amount: Number(payload.amount),
        note: payload.note,
        moneyAccountId: payload.moneyAccountId,
      },
    });
    notifyPaymentsChanged();
    setFormNotice({ id: Date.now(), text: "သိမ်းပြီးပါပြီ။" });
    const data = await load();
    const next = pickNextOpen(data, kind, tx.id, previousIds);
    if (next) startPay(next, true);
    else setOpenId(null);
  }

  const payTitle = paying ? `ဘောက်ချာ #${paying.sequence} · ${ymd(dateOf(paying, kind))}` : "";
  const payForm = paying ? (
    <PaymentForm
      key={`${paying.id}:${paySession}`}
      kind={kind === "receivable" ? "receipt" : "payment"}
      remaining={payingRemain / 100}
      remainingCents={payingRemain}
      defaultDate={todayYangon()}
      preview={(draft) => {
        const enteredCents = draft.cents;
        const afterCents = payingRemain - (Number.isFinite(enteredCents) ? enteredCents : 0);
        return (
          <div className="mk-preview">
            <div>
              <span>စုစုပေါင်း</span>
              <strong className="mk-num">{fmtMoney(toCents(paying.totalAmount) / 100)}</strong>
            </div>
            <div>
              <span>ယခင်{copy.paid}</span>
              <strong className="mk-num">{fmtMoney(paidCents(paying, kind) / 100)}</strong>
            </div>
            <div>
              <span>ယခုပမာဏ</span>
              <strong className="mk-num">{Number.isFinite(enteredCents) ? fmtMoney(enteredCents / 100) : "—"}</strong>
            </div>
            <div>
              <span>သိမ်းပြီးကျန်</span>
              <strong className={moneyClass(afterCents)}>{fmtMoney(afterCents / 100)}</strong>
            </div>
          </div>
        );
      }}
      onSubmit={(payload) => savePay(paying, payload)}
    />
  ) : null;

  return (
    <div className="desk mk-settle-party">
      {formNotice ? (
        <div className="mk-settle-toast">
          <InlineAlert tone="ok" onDismiss={() => setFormNotice(null)}>
            {formNotice.text}
          </InlineAlert>
        </div>
      ) : null}
      <Link className="mk-back" to={`/settle/${kind}`}>
        ← {copy.title}
      </Link>
      {error ? (
        <InlineAlert tone="danger">
          <div className="mk-alert-row">
            <span>{error}</span>
            <Button
              size="sm"
              onClick={() => {
                setError(null);
                void load().catch((e) => setError(e instanceof Error ? e.message : "စာရင်း မဖွင့်နိုင်ပါ"));
              }}
            >
              ပြန်စမ်းမယ်
            </Button>
          </div>
        </InlineAlert>
      ) : null}
      {rows === null && !error ? <Skeleton lines={6} /> : null}
      {rows && !party ? <EmptyState title={copy.missing} /> : null}
      {party ? (
        <>
          <PageHeader
            title={party.name}
            subtitle={party.phone || undefined}
            actions={
              <div className="mk-settle__balance">
                <span className="mk-sub">{copy.balance}</span>
                <strong className="mk-settle__figure">{fmtMoney(balance / 100)}</strong>
                <span className="mk-sub">မရှင်းရသေးသော ဘောက်ချာ {openRows.length} ခု</span>
              </div>
            }
          />
          <div className={canPay && wide ? "mk-settle__split is-pane" : "mk-settle__split"}>
            <div className="mk-settle__vouchers">
              {openRows.length === 0 ? (
                <EmptyState title="မရှင်းရသေးတဲ့ ဘောက်ချာ မရှိပါ။" />
              ) : (
                <TableWrap className="mk-table-wrap--open">
                  <DataTable>
                    <thead>
                      <tr>
                        <th>ရက်စွဲ</th>
                        <th>#</th>
                        <th>
                          <span className="mk-num">စုစုပေါင်း</span>
                        </th>
                        <th>
                          <span className="mk-num">{copy.paid}</span>
                        </th>
                        <th>
                          <span className="mk-num">ကျန်</span>
                        </th>
                        <th>အခြေအနေ</th>
                        <th>
                          <span className="mk-sr">လုပ်ဆောင်ချက်</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {openRows.map((tx) => {
                        const rem = remainCents(tx, kind);
                        const paid = paidCents(tx, kind);
                        const partial = paid > 0;
                        return (
                          <tr
                            key={tx.id}
                            ref={tx.id === openId ? selectedRef : undefined}
                            className={tx.id === openId ? "is-selected" : undefined}
                          >
                            <td>{ymd(dateOf(tx, kind))}</td>
                            <td>{tx.sequence}</td>
                            <td>
                              <Num value={tx.totalAmount} />
                            </td>
                            <td>
                              <Num value={paid / 100} />
                            </td>
                            <td>
                              <strong>
                                <Num value={rem / 100} />
                              </strong>
                            </td>
                            <td>
                              <Badge tone={partial ? "warn" : "neutral"}>{partial ? "တစ်စိတ်တစ်ပိုင်း" : "မရှင်းရသေး"}</Badge>
                            </td>
                            <td>
                              <div className="mk-row-actions">
                                {canPay ? (
                                  <Button size="sm" variant="secondary" onClick={() => startPay(tx)}>
                                    {copy.pay}
                                  </Button>
                                ) : null}
                                <Link className="mk-btn mk-btn--secondary mk-btn--sm" to={detailTo(kind, tx.id)}>
                                  အသေးစိတ်
                                </Link>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </DataTable>
                </TableWrap>
              )}
              {paidRows.length > 0 ? (
                <details className="mk-fold">
                  <summary>
                    {copy.paidSection} ({paidRows.length})
                  </summary>
                  <TableWrap className="mk-table-wrap--open">
                    <DataTable>
                      <thead>
                        <tr>
                          <th>ဘောက်ချာရက်</th>
                          <th>ငွေပေးရက်</th>
                          <th>#</th>
                          <th>
                            <span className="mk-num">စုစုပေါင်း</span>
                          </th>
                          <th>
                            <span className="mk-sr">လုပ်ဆောင်ချက်</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {paidRows.map((tx) => (
                          <Fragment key={tx.id}>
                            <tr>
                              <td>{ymd(dateOf(tx, kind))}</td>
                              <td>{ymd(paidDateOf(tx, kind))}</td>
                              <td>{tx.sequence}</td>
                              <td>
                                <Num value={tx.totalAmount} />
                              </td>
                              <td>
                                <Link className="mk-btn mk-btn--secondary mk-btn--sm" to={detailTo(kind, tx.id)}>
                                  အသေးစိတ်
                                </Link>
                              </td>
                            </tr>
                            {(tx.payments ?? []).length > 0 ? (
                              <tr>
                                <td colSpan={5}>
                                  <details className="mk-fold">
                                    <summary>ငွေပေးကြိမ် {(tx.payments ?? []).length}</summary>
                                    <table className="data">
                                      <thead>
                                        <tr>
                                          <th>ငွေပေးရက်</th>
                                          <th>အကောင့်</th>
                                          <th className="num">ပမာဏ</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {(tx.payments ?? []).map((payment, index) => (
                                          <tr key={payment.id ?? `${tx.id}-${index}`}>
                                            <td>{ymd(payment.paymentDate)}</td>
                                            <td>{payment.moneyAccount?.name ?? "ငွေသား"}</td>
                                            <td className="num">
                                              <Num value={payment.amount ?? "0"} />
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </details>
                                </td>
                              </tr>
                            ) : null}
                          </Fragment>
                        ))}
                      </tbody>
                    </DataTable>
                  </TableWrap>
                </details>
              ) : null}
            </div>
            {canPay && wide ? (
              <aside className="mk-settle__pay">
                {paying ? <h2>{payTitle}</h2> : <p className="mk-settle__pay-empty">ဘောက်ချာတစ်ခု ရွေးပါ</p>}
                {payForm}
              </aside>
            ) : null}
          </div>
          {canPay && !wide ? (
            <Dialog open={paying != null} onClose={closePay} title={payTitle || "ဘောက်ချာ"} side="right" size="md">
              {payForm}
            </Dialog>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
