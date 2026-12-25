import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { Badge, Button, DataTable, EmptyState, InlineAlert, Num, ReportSheet, Skeleton } from "../../components/ui";
import { fmtDate, fmtMoney, moneyTone, monthStartYangon, todayYangon } from "../../lib/format";

type AmountRow = { accountId: string; code: string; name: string; amount: string };
type SideRow = { accountId: string; code: string; name: string; type: string; debit: string; credit: string };

const COGS_CODE = "5100";

function gapText(a: string, b: string): string {
  const left = Number(a);
  const right = Number(b);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return fmtMoney(null);
  return fmtMoney(Math.abs(left - right));
}

function failText(error: unknown): string {
  return error instanceof Error ? error.message : "မဖွင့်နိုင်ပါ";
}

function LoadAlert({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <InlineAlert tone="danger">
      <div className="mk-alert-row">
        <span>{message}</span>
        <Button size="sm" onClick={onRetry}>
          ပြန်စမ်းမယ်
        </Button>
      </div>
    </InlineAlert>
  );
}

function AmountLines({ rows }: { rows: AmountRow[] }) {
  if (rows.length === 0) {
    return (
      <tr>
        <td className="mk-sub" colSpan={2}>
          မရှိပါ
        </td>
      </tr>
    );
  }
  return rows.map((row) => (
    <tr key={row.accountId}>
      <td>{row.code ? `${row.code} ${row.name}` : row.name}</td>
      <td className="num">
        <Num value={row.amount} />
      </td>
    </tr>
  ));
}

function splitCogs(expense: AmountRow[], cogs: string): { cogsRows: AmountRow[]; other: AmountRow[] } {
  const coded = expense.filter((row) => row.code === COGS_CODE);
  if (coded.length > 0) {
    const ids = new Set(coded.map((row) => row.accountId));
    return { cogsRows: coded, other: expense.filter((row) => !ids.has(row.accountId)) };
  }
  if (moneyTone(cogs) === "zero") return { cogsRows: [], other: expense };
  const matches = expense.filter((row) => fmtMoney(row.amount) === fmtMoney(cogs));
  if (matches.length === 1) {
    return { cogsRows: matches, other: expense.filter((row) => row.accountId !== matches[0].accountId) };
  }
  return {
    cogsRows: [{ accountId: "cogs-total", code: "", name: "ကုန်ကျစရိတ် (COGS)", amount: cogs }],
    other: expense,
  };
}

export function TrialBalancePage() {
  const [asOf, setAsOf] = useState(() => todayYangon());
  const [rows, setRows] = useState<SideRow[]>([]);
  const [totalDebit, setTotalDebit] = useState("0");
  const [totalCredit, setTotalCredit] = useState("0");
  const [balanced, setBalanced] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const data = await api<{
      rows: SideRow[];
      totalDebit: string;
      totalCredit: string;
      balanced: boolean;
    }>(`/api/accounting/trial-balance?asOf=${asOf}`);
    setRows(data.rows);
    setTotalDebit(data.totalDebit);
    setTotalCredit(data.totalCredit);
    setBalanced(data.balanced);
    setReady(true);
  }, [asOf]);

  useEffect(() => {
    let live = true;
    setError(null);
    void load().catch((e) => {
      if (live) setError(failText(e));
    });
    return () => {
      live = false;
    };
  }, [load]);

  const period = `လက်ကျန်စမ်းသပ်ချက် · ${fmtDate(asOf)}`;

  return (
    <ReportSheet
      title="လက်ကျန်စမ်းသပ်ချက်"
      period={period}
      filters={
        <label className="mk-field mk-field--date">
          <span>ရက်စွဲအထိ</span>
          <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </label>
      }
    >
      {error ? <LoadAlert message={error} onRetry={() => void load().catch((e) => setError(failText(e)))} /> : null}
      {!ready && !error ? <Skeleton lines={6} /> : null}
      {ready && rows.length === 0 ? <EmptyState title="လက်ကျန် မရှိသေးပါ။" /> : null}
      {ready && rows.length > 0 ? (
        <DataTable>
          <thead>
            <tr>
              <th>ကုဒ်</th>
              <th>စာရင်း</th>
              <th className="num">Debit</th>
              <th className="num">Credit</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.accountId}>
                <td>{row.code}</td>
                <td>{row.name}</td>
                <td className="num">
                  <Num value={row.debit} />
                </td>
                <td className="num">
                  <Num value={row.credit} />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>စုစုပေါင်း</td>
              <td className="num">
                <Num value={totalDebit} />
              </td>
              <td className="num">
                <Num value={totalCredit} />
              </td>
            </tr>
          </tfoot>
        </DataTable>
      ) : null}
      {ready ? (
        <div className="mk-sheet-status">
          {balanced ? (
            <Badge tone="ok">Debit နှင့် Credit ညီသည်</Badge>
          ) : (
            <Badge tone="danger">ကွာခြား {gapText(totalDebit, totalCredit)}</Badge>
          )}
        </div>
      ) : null}
    </ReportSheet>
  );
}

export function ProfitLossPage() {
  const [from, setFrom] = useState(() => monthStartYangon());
  const [to, setTo] = useState(() => todayYangon());
  const [income, setIncome] = useState<AmountRow[]>([]);
  const [expense, setExpense] = useState<AmountRow[]>([]);
  const [totalIncome, setTotalIncome] = useState("0");
  const [netProfit, setNetProfit] = useState("0");
  const [grossProfit, setGrossProfit] = useState("0");
  const [cogs, setCogs] = useState("0");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ from, to });
    const data = await api<{
      income: AmountRow[];
      expense: AmountRow[];
      totalIncome: string;
      totalExpense: string;
      netProfit: string;
      grossProfit: string;
      cogs: string;
    }>(`/api/accounting/profit-loss?${qs}`);
    setIncome(data.income);
    setExpense(data.expense);
    setTotalIncome(data.totalIncome);
    setNetProfit(data.netProfit);
    setGrossProfit(data.grossProfit);
    setCogs(data.cogs);
    setReady(true);
  }, [from, to]);

  useEffect(() => {
    let live = true;
    setError(null);
    void load().catch((e) => {
      if (live) setError(failText(e));
    });
    return () => {
      live = false;
    };
  }, [load]);

  const parts = splitCogs(expense, cogs);
  const netNeg = moneyTone(netProfit) === "neg";

  return (
    <ReportSheet
      title="အမြတ်အရှုံး"
      period={`အမြတ်အရှုံး · ${fmtDate(from)} မှ ${fmtDate(to)} ထိ`}
      help="ပစ္စည်းအဝယ်ကို ကုန်လက်ကျန်ထဲ တင်သည်။ အရောင်းတွင် FIFO ကုန်ကျစရိတ်ကို နှုတ်သည်။ အဖွင့်ကုန်လက်ကျန်ကို အရင်းအနှီးနှင့် ချိတ်သည်။ ဂိုဒေါင်လွှဲပြောင်းခ မပါ။ စုစုပေါင်းအမြတ်သည် အရောင်းဝင်ငွေမှ COGS ကို နှုတ်ထားသည်။"
      filters={
        <>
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
      {error ? <LoadAlert message={error} onRetry={() => void load().catch((e) => setError(failText(e)))} /> : null}
      {!ready && !error ? <Skeleton lines={8} /> : null}
      {ready ? (
        <DataTable>
          <thead>
            <tr>
              <th>စာရင်း</th>
              <th className="num">ငွေပမာဏ</th>
            </tr>
          </thead>
          <tbody>
            <tr className="mk-sheet-section">
              <th colSpan={2}>ဝင်ငွေ</th>
            </tr>
            <AmountLines rows={income} />
            <tr className="mk-sheet-subtotal">
              <th>ဝင်ငွေစုစုပေါင်း</th>
              <td className="num">
                <Num value={totalIncome} />
              </td>
            </tr>
            <tr className="mk-sheet-section">
              <th colSpan={2}>ကုန်ကျစရိတ် (COGS)</th>
            </tr>
            <AmountLines rows={parts.cogsRows} />
            <tr className="mk-sheet-subtotal">
              <th>စုစုပေါင်းအမြတ်</th>
              <td className="num">
                <Num value={grossProfit} />
              </td>
            </tr>
            <tr className="mk-sheet-section">
              <th colSpan={2}>အခြားစရိတ်</th>
            </tr>
            <AmountLines rows={parts.other} />
            <tr className={netNeg ? "mk-sheet-net mk-sheet-net--neg" : "mk-sheet-net"}>
              <th>အသားတင်အမြတ်</th>
              <td className="num">
                <Num value={netProfit} />
              </td>
            </tr>
          </tbody>
        </DataTable>
      ) : null}
    </ReportSheet>
  );
}

export function BalanceSheetPage() {
  const [asOf, setAsOf] = useState(() => todayYangon());
  const [assets, setAssets] = useState<AmountRow[]>([]);
  const [liabilities, setLiabilities] = useState<AmountRow[]>([]);
  const [equity, setEquity] = useState<AmountRow[]>([]);
  const [currentEarnings, setCurrentEarnings] = useState("0");
  const [totalAssets, setTotalAssets] = useState("0");
  const [totalLiabilitiesAndEquity, setTotalLiabilitiesAndEquity] = useState("0");
  const [balanced, setBalanced] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const data = await api<{
      assets: AmountRow[];
      liabilities: AmountRow[];
      equity: AmountRow[];
      currentEarnings: string;
      totalAssets: string;
      totalLiabilitiesAndEquity: string;
      balanced: boolean;
    }>(`/api/accounting/balance-sheet?asOf=${asOf}`);
    setAssets(data.assets);
    setLiabilities(data.liabilities);
    setEquity(data.equity);
    setCurrentEarnings(data.currentEarnings);
    setTotalAssets(data.totalAssets);
    setTotalLiabilitiesAndEquity(data.totalLiabilitiesAndEquity);
    setBalanced(data.balanced);
    setReady(true);
  }, [asOf]);

  useEffect(() => {
    let live = true;
    setError(null);
    void load().catch((e) => {
      if (live) setError(failText(e));
    });
    return () => {
      live = false;
    };
  }, [load]);

  return (
    <ReportSheet
      title="လက်ကျန်ရှင်းတမ်း"
      period={`လက်ကျန်ရှင်းတမ်း · ${fmtDate(asOf)}`}
      filters={
        <label className="mk-field mk-field--date">
          <span>ရက်စွဲအထိ</span>
          <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </label>
      }
    >
      {error ? <LoadAlert message={error} onRetry={() => void load().catch((e) => setError(failText(e)))} /> : null}
      {!ready && !error ? <Skeleton lines={6} /> : null}
      {ready ? (
        <>
          <div className="mk-sheet-cols">
            <section>
              <h2 className="mk-section__title">ပိုင်ဆိုင်မှု</h2>
              <DataTable>
                <tbody>
                  <AmountLines rows={assets} />
                </tbody>
                <tfoot>
                  <tr>
                    <td>ပိုင်ဆိုင်မှုစုစုပေါင်း</td>
                    <td className="num">
                      <Num value={totalAssets} />
                    </td>
                  </tr>
                </tfoot>
              </DataTable>
            </section>
            <section>
              <h2 className="mk-section__title">ပေးရန်တာဝန်</h2>
              <DataTable>
                <tbody>
                  <AmountLines rows={liabilities} />
                </tbody>
              </DataTable>
              <h2 className="mk-section__title">အရင်းအနှီး</h2>
              <DataTable>
                <tbody>
                  {equity.map((row) => (
                    <tr key={row.accountId}>
                      <td>
                        {row.code} {row.name}
                      </td>
                      <td className="num">
                        <Num value={row.amount} />
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td>လက်ရှိအမြတ်</td>
                    <td className="num">
                      <Num value={currentEarnings} />
                    </td>
                  </tr>
                </tbody>
                <tfoot>
                  <tr>
                    <td>ပေးရန်နှင့် အရင်း စုစုပေါင်း</td>
                    <td className="num">
                      <Num value={totalLiabilitiesAndEquity} />
                    </td>
                  </tr>
                </tfoot>
              </DataTable>
            </section>
          </div>
          <div className="mk-sheet-status">
            {balanced ? (
              <Badge tone="ok">ပိုင်ဆိုင်မှု = ပေးရန် + အရင်း</Badge>
            ) : (
              <Badge tone="danger">ညီမျှမှု မပြည့်သေးပါ · ကွာခြား {gapText(totalAssets, totalLiabilitiesAndEquity)}</Badge>
            )}
          </div>
        </>
      ) : null}
    </ReportSheet>
  );
}
