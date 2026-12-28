import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { useAuth } from "../../auth/AuthContext";
import { isReadOnlyRole } from "../../auth/roles";
import { Badge, Button, DataTable, EmptyState, InlineAlert, Num, Panel, ReportSheet, Skeleton, useConfirm } from "../../components/ui";
import { ACCOUNT_TYPES, SOURCE_LABELS, cents } from "../../lib/accounting";
import { fmtDate, fmtMoney, monthStartYangon, todayYangon } from "../../lib/format";
import { uid } from "../../lib/uid";
import { useEntryDate } from "../../lib/shopDefaults";

type Account = { id: string; code: string; name: string; type: string; active: boolean };
type Draft = { key: string; accountId: string; debit: string; credit: string; memo: string };
type JournalLine = {
  id: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  debit: string;
  credit: string;
  memo: string | null;
};
type Journal = {
  id: string;
  reference: string;
  entryDate: string;
  memo: string;
  sourceType: string;
  documentPath: string | null;
  lines: JournalLine[];
};

function blankLine(): Draft {
  return { key: uid("jl"), accountId: "", debit: "", credit: "", memo: "" };
}

function failText(error: unknown): string {
  return error instanceof Error ? error.message : "မအောင်မြင်ပါ";
}

export function JournalPage() {
  const { user } = useAuth();
  const readOnly = isReadOnlyRole(user?.role);
  const confirm = useConfirm();
  const formRef = useRef<HTMLFormElement>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [rows, setRows] = useState<Journal[]>([]);
  const [from, setFrom] = useState(() => monthStartYangon());
  const [to, setTo] = useState(() => todayYangon());
  const [entryDate, setEntryDate, resetEntryDate] = useEntryDate();
  const [memo, setMemo] = useState("");
  const [lines, setLines] = useState<Draft[]>([blankLine(), blankLine()]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadAccounts = useCallback(async () => {
    const data = await api<Account[]>("/api/accounting/accounts");
    setAccounts(data.filter((row) => row.active));
  }, []);

  const loadJournal = useCallback(async () => {
    const qs = new URLSearchParams({ from, to });
    const data = await api<Journal[]>(`/api/accounting/journal?${qs}`);
    setRows(data);
    setReady(true);
  }, [from, to]);

  useEffect(() => {
    void loadAccounts().catch((e) => setLoadError(failText(e)));
  }, [loadAccounts]);

  useEffect(() => {
    let live = true;
    setLoadError(null);
    void loadJournal().catch((e) => {
      if (live) setLoadError(failText(e));
    });
    return () => {
      live = false;
    };
  }, [loadJournal]);

  const totals = useMemo(() => {
    const debit = lines.reduce((sum, line) => sum + cents(line.debit), 0);
    const credit = lines.reduce((sum, line) => sum + cents(line.credit), 0);
    return { debit, credit, diff: debit - credit };
  }, [lines]);

  function resetForm() {
    setEditingId(null);
    resetEntryDate();
    setMemo("");
    setLines([blankLine(), blankLine()]);
  }

  function edit(row: Journal) {
    setEditingId(row.id);
    setEntryDate(row.entryDate);
    setMemo(row.memo);
    setLines(
      row.lines.map((line) => ({
        key: line.id,
        accountId: line.accountId,
        debit: Number(line.debit) ? line.debit : "",
        credit: Number(line.credit) ? line.credit : "",
        memo: line.memo ?? "",
      })),
    );
    formRef.current?.closest(".desk")?.scrollTo({ top: 0, behavior: "smooth" });
  }

  function patchLine(key: string, patch: Partial<Draft>) {
    setLines((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (totals.diff !== 0) {
      setError("Debit နှင့် Credit ညီရမယ်");
      return;
    }
    const filled = lines.filter((line) => cents(line.debit) !== 0 || cents(line.credit) !== 0);
    if (filled.length < 2) {
      setError("အနည်းဆုံး စာရင်း ၂ ကြောင်း လိုအပ်သည်");
      return;
    }
    if (filled.some((line) => !line.accountId)) {
      setError("စာရင်း ရွေးပါ");
      return;
    }
    if (filled.some((line) => cents(line.debit) > 0 && cents(line.credit) > 0)) {
      setError("တစ်ကြောင်းမှာ Debit သို့မဟုတ် Credit တစ်ဖက်သာ ထည့်ပါ");
      return;
    }
    setBusy(true);
    try {
      const body = {
        entryDate,
        memo,
        lines: filled.map((line) => ({
          accountId: line.accountId,
          debit: line.debit || "0",
          credit: line.credit || "0",
          memo: line.memo || null,
        })),
      };
      if (editingId) {
        await api(`/api/accounting/journal/${editingId}`, { method: "PATCH", json: body });
      } else {
        await api("/api/accounting/journal", { method: "POST", json: body });
      }
      resetForm();
      await loadJournal();
    } catch (err) {
      setError(failText(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: Journal) {
    const ok = await confirm({
      title: "ဖျက်မယ်",
      tone: "danger",
      confirmLabel: "ဖျက်မယ်",
      body: `${row.reference} ကို ဖျက်မယ်။`,
    });
    if (!ok) return;
    setError(null);
    try {
      await api(`/api/accounting/journal/${row.id}`, { method: "DELETE" });
      if (editingId === row.id) resetForm();
      await loadJournal();
    } catch (err) {
      setError(failText(err));
    }
  }

  const grouped = ACCOUNT_TYPES.map(([type, label]) => ({
    type,
    label,
    rows: accounts.filter((account) => account.type === type),
  })).filter((group) => group.rows.length > 0);

  return (
    <ReportSheet
      title="ဂျာနယ်"
      period={`ဂျာနယ် · ${fmtDate(from)} မှ ${fmtDate(to)} ထိ`}
      help="အဝယ်၊ အရောင်း၊ ငွေပေး၊ ငွေရ ကို စာရင်းထဲ အလိုအလျောက် တင်သည်။ အဖွင့်လက်ကျန်၊ လခ၊ ငှားရမ်းခ တို့ကို ကိုယ်တိုင် ဂျာနယ်တင်ပါ။ Debit စုစုပေါင်းနှင့် Credit စုစုပေါင်း ညီရမယ်။"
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
      {loadError ? (
        <InlineAlert tone="danger">
          <div className="mk-alert-row">
            <span>{loadError}</span>
            <Button
              size="sm"
              onClick={() => {
                setLoadError(null);
                void loadJournal().catch((e) => setLoadError(failText(e)));
              }}
            >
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

      {!readOnly && (
        <Panel className="no-print" title={editingId ? "ဂျာနယ်ပြင်မယ်" : "ဂျာနယ်အသစ်"}>
          <form ref={formRef} onSubmit={(e) => void save(e)}>
            <div className="mk-voucher-bar">
              <label className="mk-field mk-field--date">
                <span>ရက်စွဲ</span>
                <input type="date" required value={entryDate} onChange={(e) => setEntryDate(e.target.value)} />
              </label>
              <label className="mk-field mk-field--grow">
                <span>မှတ်ချက် *</span>
                <input required value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="ဥပမာ — အဖွင့်လက်ကျန်" />
              </label>
            </div>
            <DataTable compact>
              <thead>
                <tr>
                  <th>စာရင်း</th>
                  <th className="num">Debit</th>
                  <th className="num">Credit</th>
                  <th>ကြောင်းမှတ်ချက်</th>
                  <th>
                    <span className="mk-sr">လုပ်ဆောင်ချက်</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.key}>
                    <td>
                      <select aria-label="စာရင်း" value={line.accountId} onChange={(e) => patchLine(line.key, { accountId: e.target.value })}>
                        <option value="">ရွေးပါ</option>
                        {grouped.map((group) => (
                          <optgroup key={group.type} label={group.label}>
                            {group.rows.map((account) => (
                              <option key={account.id} value={account.id}>
                                {account.code} · {account.name}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </td>
                    <td className="num">
                      <input
                        className="num"
                        inputMode="decimal"
                        aria-label="Debit"
                        value={line.debit}
                        onChange={(e) => patchLine(line.key, { debit: e.target.value })}
                      />
                    </td>
                    <td className="num">
                      <input
                        className="num"
                        inputMode="decimal"
                        aria-label="Credit"
                        value={line.credit}
                        onChange={(e) => patchLine(line.key, { credit: e.target.value })}
                      />
                    </td>
                    <td>
                      <input aria-label="ကြောင်းမှတ်ချက်" value={line.memo} onChange={(e) => patchLine(line.key, { memo: e.target.value })} />
                    </td>
                    <td>
                      {lines.length > 2 ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setLines((current) => current.filter((row) => row.key !== line.key))}
                        >
                          ဖြုတ်
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>စုစုပေါင်း</td>
                  <td className="num">
                    <Num value={totals.debit / 100} />
                  </td>
                  <td className="num">
                    <Num value={totals.credit / 100} />
                  </td>
                  <td colSpan={2}>
                    {totals.diff === 0 ? (
                      <Badge tone="ok">ညီသည်</Badge>
                    ) : (
                      <Badge tone="danger">ကွာခြား {fmtMoney(Math.abs(totals.diff) / 100)}</Badge>
                    )}
                  </td>
                </tr>
              </tfoot>
            </DataTable>
            <div className="mk-inline-bar">
              <Button variant="secondary" onClick={() => setLines((current) => [...current, blankLine()])}>
                လိုင်းထည့်မယ်
              </Button>
              <Button variant="primary" type="submit" disabled={busy || totals.diff !== 0}>
                {busy ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
              </Button>
              {editingId ? (
                <Button variant="ghost" onClick={resetForm}>
                  မလုပ်တော့ပါ
                </Button>
              ) : null}
            </div>
          </form>
        </Panel>
      )}

      {!ready && !loadError ? <Skeleton lines={6} /> : null}
      {ready && !loadError && rows.length === 0 ? <EmptyState title="ဒီကာလမှာ ဂျာနယ် မရှိသေးပါ။" /> : null}
      {rows.length > 0 ? (
        <div className="mk-journal">
          {rows.map((row) => (
            <article key={row.id} className="mk-journal-entry">
              <div className="mk-journal-entry__head">
                <div className="mk-journal-entry__meta">
                  <span>{row.reference}</span>
                  <span aria-hidden>·</span>
                  <span>{fmtDate(row.entryDate)}</span>
                  <Badge>{SOURCE_LABELS[row.sourceType] ?? row.sourceType}</Badge>
                </div>
                <div className="mk-row-actions no-print">
                  {row.documentPath ? (
                    <Link className="mk-btn mk-btn--ghost mk-btn--sm" to={row.documentPath}>
                      မူရင်းကြည့်
                    </Link>
                  ) : null}
                  {!readOnly && row.sourceType === "MANUAL" ? (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => edit(row)}>
                        ပြင်မယ်
                      </Button>
                      <Button size="sm" variant="danger-ghost" onClick={() => void remove(row)}>
                        ဖျက်မယ်
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
              <p className="mk-sub">{row.memo}</p>
              <DataTable compact>
                <thead>
                  <tr>
                    <th>စာရင်း</th>
                    <th className="num">Debit</th>
                    <th className="num">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {row.lines.map((line) => (
                    <tr key={line.id}>
                      <td>
                        {line.accountCode} {line.accountName}
                        {line.memo ? <span className="mk-sub"> · {line.memo}</span> : null}
                      </td>
                      <td className="num">
                        <Num value={line.debit} />
                      </td>
                      <td className="num">
                        <Num value={line.credit} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </article>
          ))}
        </div>
      ) : null}
    </ReportSheet>
  );
}
