import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { Button, DataTable, EmptyState, InlineAlert, Num, ReportSheet, Skeleton, TableWrap } from "../../components/ui";
import { SOURCE_LABELS } from "../../lib/accounting";
import { fmtDate, moneyTone, monthStartYangon, todayYangon } from "../../lib/format";

type Account = { id: string; code: string; name: string; type: string };
type Ledger = {
  account: { id: string; code: string; name: string; type: string };
  opening: string;
  openingSide: string;
  closing: string;
  closingSide: string;
  rows: {
    lineId: string;
    entryDate: string;
    reference: string;
    memo: string;
    lineMemo: string | null;
    sourceType: string;
    documentPath: string | null;
    debit: string;
    credit: string;
    balance: string;
    side: string;
  }[];
};

function failText(error: unknown): string {
  return error instanceof Error ? error.message : "မဖွင့်နိုင်ပါ";
}

function AmountSide({ value, side }: { value: string; side: string }) {
  if (moneyTone(value) === "zero") return <Num value={value} />;
  return (
    <span className="mk-num-badge">
      <Num value={value} />
      {side ? <span className="mk-sub">{side}</span> : null}
    </span>
  );
}

export function LedgerPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountsReady, setAccountsReady] = useState(false);
  const [accountId, setAccountId] = useState("");
  const [from, setFrom] = useState(() => monthStartYangon());
  const [to, setTo] = useState(() => todayYangon());
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAccounts = useCallback(async () => {
    const data = await api<Account[]>("/api/accounting/accounts");
    setAccounts(data);
    setAccountId((current) => current || data[0]?.id || "");
    setAccountsReady(true);
  }, []);

  const ledgerTicket = useRef(0);

  const loadLedger = useCallback(async () => {
    if (!accountId) return;
    const qs = new URLSearchParams({ accountId, from, to });
    const ticket = ++ledgerTicket.current;
    const data = await api<Ledger>(`/api/accounting/ledger?${qs}`);
    // An earlier account or period that answers late is ignored.
    if (ticket === ledgerTicket.current) setLedger(data);
  }, [accountId, from, to]);

  useEffect(() => {
    void loadAccounts().catch((e) => setError(failText(e)));
  }, [loadAccounts]);

  useEffect(() => {
    if (!accountId) return;
    let live = true;
    setLedger(null);
    setError(null);
    void loadLedger().catch((e) => {
      if (live) setError(failText(e));
    });
    return () => {
      live = false;
    };
  }, [accountId, loadLedger]);

  const period = ledger
    ? `${ledger.account.code} ${ledger.account.name} · ${fmtDate(from)} မှ ${fmtDate(to)} ထိ`
    : `${fmtDate(from)} မှ ${fmtDate(to)} ထိ`;

  return (
    <ReportSheet
      title="စာရင်းကြီး"
      period={period}
      filters={
        <>
          <label className="mk-field mk-field--filter">
            <span>စာရင်း</span>
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.code} · {account.name}
                </option>
              ))}
            </select>
          </label>
          <label className="mk-field mk-field--date">
            <span>မှ</span>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="mk-field mk-field--date">
            <span>ထိ</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </>
      }
    >
      {error ? (
        <InlineAlert tone="danger">
          <div className="mk-alert-row">
            <span>{error}</span>
            <Button
              size="sm"
              onClick={() => {
                setError(null);
                void (accountId ? loadLedger() : loadAccounts()).catch((e) => setError(failText(e)));
              }}
            >
              ပြန်စမ်းမယ်
            </Button>
          </div>
        </InlineAlert>
      ) : null}
      {!accountsReady && !error ? <Skeleton lines={6} /> : null}
      {accountsReady && accounts.length === 0 ? <EmptyState title="စာရင်း မရှိသေးပါ။" /> : null}
      {accountId && !ledger && !error ? <Skeleton lines={6} /> : null}
      {ledger ? (
        <TableWrap viewport>
          <DataTable>
            <thead>
              <tr>
                <th>ရက်စွဲ</th>
                <th>ဂျာနယ်</th>
                <th>အကြောင်း</th>
                <th className="num">Debit</th>
                <th className="num">Credit</th>
                <th className="num">လက်ကျန်</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td colSpan={5}>အဖွင့်လက်ကျန်</td>
                <td className="num">
                  <AmountSide value={ledger.opening} side={ledger.openingSide} />
                </td>
              </tr>
              {ledger.rows.length === 0 ? (
                <tr>
                  <td className="mk-sub" colSpan={6}>
                    ဒီကာလမှာ လှုပ်ရှားမှု မရှိပါ။
                  </td>
                </tr>
              ) : (
                ledger.rows.map((row, index) => (
                  <tr
                    key={row.lineId}
                    className={index > 0 && row.reference !== ledger.rows[index - 1].reference ? "mk-entry-start" : undefined}
                  >
                    <td>{fmtDate(row.entryDate)}</td>
                    <td>{row.reference}</td>
                    <td>
                      {SOURCE_LABELS[row.sourceType] ?? row.sourceType} · {row.memo}
                      {row.lineMemo ? ` · ${row.lineMemo}` : ""}
                      {row.documentPath ? (
                        <>
                          {" "}
                          <Link to={row.documentPath} className="no-print">
                            မူရင်း
                          </Link>
                        </>
                      ) : null}
                    </td>
                    <td className="num">
                      <Num value={row.debit} />
                    </td>
                    <td className="num">
                      <Num value={row.credit} />
                    </td>
                    <td className="num">
                      <AmountSide value={row.balance} side={row.side} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5}>ပိတ်လက်ကျန်</td>
                <td className="num">
                  <AmountSide value={ledger.closing} side={ledger.closingSide} />
                </td>
              </tr>
            </tfoot>
          </DataTable>
        </TableWrap>
      ) : null}
    </ReportSheet>
  );
}
