import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Paperclip } from "lucide-react";
import { api, getToken } from "../api";
import { useAuth } from "../auth/AuthContext";
import { isAdminRole } from "../auth/roles";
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
  StatCard,
  SubTabs,
  TableWrap,
  useConfirm,
  useSubTab,
  type BadgeTone,
} from "../components/ui";
import { fmtDate, fmtMoney, moneyTone, todayYangon } from "../lib/format";
import { moneyAccountKindLabel } from "../lib/labels";
import { pickDefaultMoneyAccountId } from "../lib/useMoneyAccounts";
import { useEntryDate } from "../lib/shopDefaults";

type MoneyAccount = {
  id: string;
  name: string;
  kind: string;
  balance: string;
  usage?: number;
  account: { code: string; systemRole?: string | null };
};
type Account = { id: string; code: string; name: string; type: string; systemRole: string | null };
type ExpenseReceipt = { id: string; originalName: string; mimeType: string; sizeBytes: number };
type Expense = {
  id: string;
  expenseDate: string;
  amount: string;
  note: string | null;
  account: { name: string };
  moneyAccount: { name: string };
  receipts: ExpenseReceipt[];
};
type BookLine = { id: string; type: string; description: string; amount: string; direction?: string; date?: string };
type StatementLine = { id: string; description: string; amount: string; direction?: string };
type MatchedLine = {
  id: string;
  reconciliationId: string;
  lineDate: string;
  amount: string;
  description: string;
  reconciliation: { moneyAccount: { name: string } };
};

type ReconReport = {
  statementNet: string;
  expectedClosing: string;
  footingDifference: string;
  unmatchedDifference: string;
  unmatchedStatement: StatementLine[];
  unmatchedBook: BookLine[];
  book: BookLine[];
};

type ReceiptReport = {
  pending: Array<{ id: string }>;
  orphanStaging: Array<{ storedName: string }>;
  missing: Array<{ id: string }>;
  corrupted: Array<{ id: string; where: string }>;
  finalNotReady: Array<{ id: string }>;
  stagingRemaining: Array<{ id: string }>;
};

type RecoveryStatus = "pending" | "finalNotReady" | "missing";

const CASH_TABS = [
  { id: "balance", label: "လက်ကျန်" },
  { id: "expense", label: "အသုံးစရိတ်" },
  { id: "recon", label: "ဘဏ်ကိုက်ညှိ" },
  { id: "advanced", label: "ပြေစာစစ်ဆေး" },
] as const;

const RECOVERY_BADGE: Record<RecoveryStatus, { label: string; tone: BadgeTone }> = {
  pending: { label: "ဆိုင်းငံ့", tone: "warn" },
  finalNotReady: { label: "ဖိုင်ရောက်ပြီး မပြီးသေး", tone: "info" },
  missing: { label: "ဖိုင်ပျောက်", tone: "danger" },
};

function MoneyFigure({ value }: { value: string | number | null | undefined }) {
  const neg = moneyTone(value) === "neg";
  return <span className={neg ? "mk-num mk-num--neg" : "mk-num"}>{fmtMoney(value)}</span>;
}

function kindTone(kind: string): BadgeTone {
  if (kind === "BANK") return "info";
  if (kind === "CASH") return "ok";
  return "neutral";
}

function ReceiptRecovery() {
  const confirm = useConfirm();
  const [report, setReport] = useState<ReceiptReport | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function preview() {
    setBusy(true);
    setMessage(null);
    try {
      setReport(await api<ReceiptReport>("/api/cash/receipt-recovery"));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "မစစ်နိုင်ပါ");
    } finally {
      setBusy(false);
    }
  }

  async function recover(id: string) {
    setBusy(true);
    setMessage(null);
    try {
      await api(`/api/cash/receipt-recovery/${id}`, { method: "POST", json: { confirm: "RECOVER" } });
      await preview();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "ပြန်မတင်နိုင်ပါ");
      setBusy(false);
    }
  }

  async function askRecover(id: string) {
    const ok = await confirm({
      title: "ပြန်တင်မယ်",
      confirmLabel: "ပြန်တင်မယ်",
      requireText: "RECOVER",
    });
    if (!ok) return;
    await recover(id);
  }

  const rows: Array<{ id: string; status: RecoveryStatus }> = report
    ? [
        ...report.pending.map((row) => ({ id: row.id, status: "pending" as const })),
        ...report.finalNotReady.map((row) => ({ id: row.id, status: "finalNotReady" as const })),
        ...report.missing.map((row) => ({ id: row.id, status: "missing" as const })),
      ]
    : [];

  return (
    <div className="mk-stack">
      <div>
        <Button variant="primary" disabled={busy} onClick={() => void preview()}>
          {busy ? "စစ်နေသည်…" : "စစ်မည်"}
        </Button>
      </div>
      {message ? <InlineAlert tone="danger">{message}</InlineAlert> : null}
      {busy && !report ? <Skeleton lines={4} /> : null}
      {report ? (
        <>
          <div className="mk-stat-row">
            <StatCard label="ဆိုင်းငံ့" value={report.pending.length} />
            <StatCard label="staging ပို" value={report.orphanStaging.length} />
            <StatCard label="ဖိုင်ပျောက်" value={report.missing.length} />
            <StatCard label="ပျက်စီး" value={report.corrupted.length} />
            <StatCard label="ဖိုင်ရောက်ပြီး မပြီးသေး" value={report.finalNotReady.length} />
            <StatCard label="staging ကျန်" value={report.stagingRemaining.length} />
          </div>
          {rows.length === 0 ? (
            <EmptyState title="ပြန်တင်ရန် မရှိပါ။" />
          ) : (
            <TableWrap>
              <DataTable>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>အခြေအနေ</th>
                    <th>
                      <span className="mk-sr">လုပ်ဆောင်ချက်</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const badge = RECOVERY_BADGE[row.status];
                    return (
                      <tr key={`${row.status}:${row.id}`}>
                        <td>
                          <span className="mk-id" title={row.id}>
                            {row.id.slice(0, 8)}
                          </span>
                        </td>
                        <td>
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                        </td>
                        <td>
                          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void askRecover(row.id)}>
                            ပြန်တင်မယ်
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </DataTable>
            </TableWrap>
          )}
        </>
      ) : null}
    </div>
  );
}

function zeroish(value: string) {
  const n = Number(value);
  return Number.isFinite(n) && n === 0;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function CashPage() {
  const { user } = useAuth();
  const admin = isAdminRole(user?.role);
  const confirm = useConfirm();
  const tabs = admin ? CASH_TABS : CASH_TABS.filter((tab) => tab.id !== "advanced");
  const tab = useSubTab(tabs, "balance");
  const [, setSearchParams] = useSearchParams();
  const [accounts, setAccounts] = useState<MoneyAccount[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [chart, setChart] = useState<Account[]>([]);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"CASH" | "BANK">("BANK");
  const [createOpen, setCreateOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<MoneyAccount | null>(null);
  const [editName, setEditName] = useState("");
  const [editKind, setEditKind] = useState<"CASH" | "BANK">("CASH");
  const [expenseDate, setExpenseDate] = useEntryDate();
  const [accountId, setAccountId] = useState("");
  const [moneyAccountId, setMoneyAccountId] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [receipt, setReceipt] = useState<File | null>(null);
  const [savingExpense, setSavingExpense] = useState(false);
  const savingExpenseRef = useRef(false);
  const receiptInput = useRef<HTMLInputElement>(null);
  const receiptId = useId();
  const [requireReceipt, setRequireReceipt] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [expenseError, setExpenseError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [money, expenseRows, ledger, setting] = await Promise.all([
      api<MoneyAccount[]>("/api/cash/money-accounts"),
      api<Expense[]>("/api/cash/expenses"),
      api<Account[]>("/api/accounting/accounts"),
      api<{ requireExpenseReceipt: boolean }>("/api/shop-settings"),
    ]);
    setAccounts(money);
    setExpenses(expenseRows);
    setChart(ledger.filter((row) => row.type === "EXPENSE" && !["COGS", "INVENTORY_LOSS", "PURCHASES", "PURCHASE_RETURN_VARIANCE"].includes(row.systemRole ?? "")));
    setRequireReceipt(setting.requireExpenseReceipt);
    setMoneyAccountId((current) => current || pickDefaultMoneyAccountId(money));
  }, []);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    void load()
      .catch((err) => {
        if (live) setError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [load, reloadKey]);

  async function createAccount() {
    setAccountError(null);
    setNotice(null);
    if (!name.trim()) {
      setAccountError("အကောင့်အမည် ထည့်ပါ။");
      return;
    }
    await api("/api/cash/money-accounts", { method: "POST", json: { name, kind } });
    setName("");
    setNotice("အကောင့်ဖွင့်ပြီးပါပြီ");
    setCreateOpen(false);
    await load();
  }

  async function saveAccountEdit() {
    if (!editingAccount) return;
    setAccountError(null);
    if (!editName.trim()) {
      setAccountError("အကောင့်အမည် ထည့်ပါ။");
      return;
    }
    await api(`/api/cash/money-accounts/${editingAccount.id}`, {
      method: "PATCH",
      json: { name: editName.trim(), kind: editKind },
    });
    setEditingAccount(null);
    setNotice("အကောင့်ပြင်ပြီးပါပြီ");
    await load();
  }

  async function removeAccount(row: MoneyAccount) {
    if ((row.usage ?? 0) > 0) return;
    const ok = await confirm({
      title: "အကောင့်ဖျက်မည်",
      body: `${row.name} ကို ဖျက်မလား။ ပမာဏ သို့မဟုတ် ဆက်စပ်စာရင်းရှိလျှင် ဖျက်၍မရပါ။`,
      confirmLabel: "ဖျက်မည်",
      tone: "danger",
    });
    if (!ok) return;
    setError(null);
    try {
      await api(`/api/cash/money-accounts/${row.id}`, { method: "DELETE" });
      setNotice("အကောင့်ဖျက်ပြီးပါပြီ");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "မဖျက်နိုင်ပါ");
    }
  }

  async function saveExpense() {
    if (savingExpenseRef.current) return;
    setExpenseError(null);
    setNotice(null);
    if (!accountId || !moneyAccountId || !amount.trim()) {
      setExpenseError("စရိတ်စာရင်း၊ ငွေပေးအကောင့်နှင့် ပမာဏ ပြည့်အောင် ဖြည့်ပါ။");
      return;
    }
    savingExpenseRef.current = true;
    setSavingExpense(true);
    try {
      const receipts = receipt
        ? [{
            fileName: receipt.name,
            mimeType: receipt.type || "application/octet-stream",
            dataBase64: await fileToBase64(receipt),
          }]
        : [];
      await api("/api/cash/expenses", {
        method: "POST",
        json: { expenseDate, accountId, moneyAccountId, amount, note, receipts },
      });
      setAmount("");
      setNote("");
      setReceipt(null);
      if (receiptInput.current) receiptInput.current.value = "";
      setNotice("အသုံးစရိတ်သိမ်းပြီးပါပြီ");
      await load();
    } catch (err) {
      setExpenseError(err instanceof Error ? err.message : "မသိမ်းနိုင်ပါ");
    } finally {
      savingExpenseRef.current = false;
      setSavingExpense(false);
    }
  }

  async function openReceipt(expenseId: string, receiptId: string) {
    setExpenseError(null);
    const token = getToken();
    const response = await fetch(`/api/cash/expenses/${expenseId}/receipts/${receiptId}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(typeof data?.error === "string" ? data.error : "ပြေစာ မဖွင့်နိုင်ပါ");
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener");
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  async function removeExpense(row: Expense) {
    const ok = await confirm({
      title: "ဖျက်မယ်",
      body: "ဒီအသုံးစရိတ်ကို ဖျက်မလား။ ဂျာနယ်နှင့် ပြေစာပါ ဖယ်ပါမည်။",
      confirmLabel: "ဖျက်မယ်",
      tone: "danger",
    });
    if (!ok) return;
    setExpenseError(null);
    try {
      await api(`/api/cash/expenses/${row.id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setExpenseError(err instanceof Error ? err.message : "မဖျက်နိုင်ပါ");
    }
  }

  function openExpense(id: string) {
    setMoneyAccountId(id);
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set("tab", "expense");
        return next;
      },
      { replace: true },
    );
  }

  function clearReceipt() {
    setReceipt(null);
    if (receiptInput.current) receiptInput.current.value = "";
  }

  const selected = accounts.find((row) => row.id === moneyAccountId);
  const help =
    tab === "expense"
      ? `စရိတ်စာရင်းကို Debit တင်ပြီး ${selected ? selected.name : "ငွေသား/ဘဏ်"} ကို Credit တင်သည်`
      : tab === "recon"
        ? "ဘဏ်စာရင်းရှင်းတမ်း တစ်ကြောင်းကို ဤနေရာမှ မှတ်နိုင်သည်။ ဖိုင်တစ်ခုလုံး တင်သွင်းခြင်းကို မပံ့ပိုးပါ။ ပမာဏမထည့်ဘဲ သိမ်းလျှင် လက်ကျန်ချိန်ညှိချက်သာ ဖွင့်သည်။ လိုင်းတစ်ကြောင်းထည့်လျှင် ထိုကြောင်းကို စာရင်းရှင်းတမ်းအဖြစ် မှတ်သည်။"
        : tab === "advanced"
          ? "ကြိုကြည့်ခြင်းသာ အရင်ပြသည်။ ဖိုင်၊ ဘောက်ချာ၊ ဂျာနယ်ကို အလိုအလျောက် မဖျက်ပါ။"
          : undefined;

  return (
    <div className="desk mk-cash">
      <PageHeader
        title="ငွေသား၊ ဘဏ်နှင့် အသုံးစရိတ်"
        help={help}
        actions={
          tab === "balance" ? (
            <Button
              variant="primary"
              onClick={() => {
                setAccountError(null);
                setCreateOpen(true);
              }}
            >
              အကောင့်အသစ်
            </Button>
          ) : null
        }
      />
      <SubTabs tabs={tabs} defaultTab="balance" />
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
      {notice ? <InlineAlert tone="ok">{notice}</InlineAlert> : null}
      {tab === "balance" ? (
        loading ? (
          <div className="mk-cash__cards" aria-hidden="true">
            {Array.from({ length: 3 }, (_, index) => (
              <div key={index} className="mk-cash__skel">
                <Skeleton lines={3} />
              </div>
            ))}
          </div>
        ) : error ? null : accounts.length === 0 ? (
          <EmptyState title="အကောင့် မရှိသေးပါ" />
        ) : (
          <div className="mk-cash__cards">
            {accounts.map((row) => (
              <article key={row.id} className="mk-cash__account">
                <StatCard
                  label={row.name}
                  value={<MoneyFigure value={row.balance} />}
                  hint={
                    <span className="mk-cash__account-meta">
                      <Badge tone={kindTone(row.kind)}>{moneyAccountKindLabel(row.kind)}</Badge>
                      <span>{row.account.code}</span>
                    </span>
                  }
                />
                <Button size="sm" variant="secondary" onClick={() => openExpense(row.id)}>
                  ဤအကောင့်ဖြင့် အသုံးစရိတ်
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setAccountError(null);
                    setEditingAccount(row);
                    setEditName(row.name);
                    setEditKind(row.kind === "BANK" ? "BANK" : "CASH");
                  }}
                >
                  ပြင်မည်
                </Button>
                {row.account.systemRole === "CASH" || row.account.code === "1000" ? null : (
                  <span title={(row.usage ?? 0) > 0 ? "ပမာဏ သို့မဟုတ် ဆက်စပ်စာရင်း ရှိနေသဖြင့် ဖျက်၍မရပါ" : undefined}>
                    <Button
                      size="sm"
                      variant="danger-ghost"
                      disabled={(row.usage ?? 0) > 0}
                      title={(row.usage ?? 0) > 0 ? "ပမာဏ သို့မဟုတ် ဆက်စပ်စာရင်း ရှိနေသဖြင့် ဖျက်၍မရပါ" : undefined}
                      onClick={() => void removeAccount(row)}
                    >
                      ဖျက်မည်
                    </Button>
                  </span>
                )}
              </article>
            ))}
          </div>
        )
      ) : null}
      {tab === "expense" ? (
        <div className="mk-stack">
          <div className="mk-setting-link">
            <span>အသုံးစရိတ် ပြေစာ</span>
            <Badge tone={requireReceipt ? "warn" : "neutral"}>{requireReceipt ? "မဖြစ်မနေလို" : "မလိုပါ"}</Badge>
            <Link to="/settings">ဆက်တင်မှာ ပြောင်းရန် → /settings</Link>
          </div>
          <div className="mk-cash__split mk-cash__split--expense">
            <Panel>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveExpense();
                }}
              >
                <div className="mk-grid-2">
                  <label className="mk-field">
                    <span>ရက်စွဲ</span>
                    <input type="date" value={expenseDate} onChange={(event) => setExpenseDate(event.target.value)} />
                  </label>
                  <label className="mk-field">
                    <span>အသုံးစရိတ်အကောင့်</span>
                    <select value={accountId} onChange={(event) => setAccountId(event.target.value)}>
                      <option value="">ရွေးပါ</option>
                      {chart.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.code} {row.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="mk-field">
                    <span>ငွေပေးချေမည့်အကောင့်</span>
                    <select value={moneyAccountId} onChange={(event) => setMoneyAccountId(event.target.value)}>
                      {accounts.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.kind === "BANK" ? "ဘဏ်" : "ငွေသား"} · {row.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="mk-field">
                    <span>ပမာဏ</span>
                    <input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" />
                  </label>
                  <label className="mk-field">
                    <span>မှတ်ချက်</span>
                    <input value={note} onChange={(event) => setNote(event.target.value)} />
                  </label>
                  <div className="mk-field mk-span-2">
                    <span id={`${receiptId}-label`}>ပြေစာ</span>
                    <div className="mk-file">
                      <input
                        ref={receiptInput}
                        id={receiptId}
                        type="file"
                        aria-labelledby={`${receiptId}-label`}
                        accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                        onChange={(event) => setReceipt(event.target.files?.[0] ?? null)}
                      />
                      {receipt ? (
                        <Button type="button" size="sm" variant="ghost" onClick={clearReceipt}>
                          ဖယ်ရှားမယ်
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>
                {expenseError ? <InlineAlert tone="danger">{expenseError}</InlineAlert> : null}
                <Button className="mk-cash__submit" type="submit" variant="primary" disabled={savingExpense}>
                  {savingExpense ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
                </Button>
              </form>
            </Panel>
            <div>
              <h2 className="mk-cash__log-title">အသုံးစရိတ်မှတ်တမ်း</h2>
              {expenses.length === 0 ? (
                <EmptyState title="မှတ်တမ်း မရှိသေးပါ။" />
              ) : (
                <TableWrap className="mk-table-wrap--open">
                  <DataTable>
                    <thead>
                      <tr>
                        <th>ရက်စွဲ</th>
                        <th>စရိတ်</th>
                        <th>ငွေပေးအကောင့်</th>
                        <th>
                          <span className="mk-num">ပမာဏ</span>
                        </th>
                        <th>မှတ်ချက်</th>
                        <th>ပြေစာ</th>
                        <th>
                          <span className="mk-sr">လုပ်ဆောင်ချက်</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {expenses.map((row) => (
                        <tr key={row.id}>
                          <td>{fmtDate(row.expenseDate)}</td>
                          <td>{row.account.name}</td>
                          <td>{row.moneyAccount.name}</td>
                          <td>
                            <Num value={row.amount} />
                          </td>
                          <td>{row.note?.trim() ? row.note : "—"}</td>
                          <td>
                            <ReceiptCell
                              row={row}
                              onOpen={(receiptId) =>
                                void openReceipt(row.id, receiptId).catch((err) =>
                                  setExpenseError(err instanceof Error ? err.message : "ပြေစာ မဖွင့်နိုင်ပါ"),
                                )
                              }
                            />
                          </td>
                          <td>
                            <Button size="sm" variant="danger-ghost" onClick={() => void removeExpense(row)}>
                              ဖျက်မယ်
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </DataTable>
                </TableWrap>
              )}
            </div>
          </div>
        </div>
      ) : null}
      {tab === "recon" ? <Reconciliation accounts={accounts} /> : null}
      {tab === "advanced" && admin ? <ReceiptRecovery /> : null}
      <Dialog
        open={createOpen && tab === "balance"}
        onClose={() => setCreateOpen(false)}
        title="အကောင့်အသစ်"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              မလုပ်တော့ပါ
            </Button>
            <Button variant="primary" type="submit" form="mk-cash-account">
              ဖွင့်မယ်
            </Button>
          </>
        }
      >
        <p className="mk-note">ငွေသား သို့မဟုတ် ဘဏ်အကောင့်တစ်ခုကို စာရင်းဇယားနှင့် ချိတ်ပြီး ဖွင့်သည်။</p>
        <form
          id="mk-cash-account"
          onSubmit={(event) => {
            event.preventDefault();
            void createAccount().catch((err) => setAccountError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ"));
          }}
        >
          <label className="mk-field">
            <span>အမည်</span>
            <input value={name} onChange={(event) => setName(event.target.value)} data-mk-autofocus />
          </label>
          <label className="mk-field">
            <span>အမျိုးအစား</span>
            <select value={kind} onChange={(event) => setKind(event.target.value as "CASH" | "BANK")}>
              <option value="CASH">ငွေသား</option>
              <option value="BANK">ဘဏ်</option>
            </select>
          </label>
          {accountError ? <InlineAlert tone="danger">{accountError}</InlineAlert> : null}
        </form>
      </Dialog>
      <Dialog
        open={editingAccount != null}
        onClose={() => setEditingAccount(null)}
        title="အကောင့်ပြင်မည်"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditingAccount(null)}>
              မလုပ်တော့ပါ
            </Button>
            <Button variant="primary" type="submit" form="mk-cash-account-edit">
              သိမ်းမယ်
            </Button>
          </>
        }
      >
        <form
          id="mk-cash-account-edit"
          onSubmit={(event) => {
            event.preventDefault();
            void saveAccountEdit().catch((err) => setAccountError(err instanceof Error ? err.message : "မပြင်နိုင်ပါ"));
          }}
        >
          <label className="mk-field">
            <span>အမည်</span>
            <input value={editName} onChange={(event) => setEditName(event.target.value)} data-mk-autofocus />
          </label>
          <label className="mk-field">
            <span>အမျိုးအစား</span>
            <select
              value={editKind}
              onChange={(event) => setEditKind(event.target.value as "CASH" | "BANK")}
              disabled={(editingAccount?.usage ?? 0) > 0}
            >
              <option value="CASH">ငွေသား</option>
              <option value="BANK">ဘဏ်</option>
            </select>
          </label>
          {(editingAccount?.usage ?? 0) > 0 ? (
            <p className="mk-note">ပမာဏ သို့မဟုတ် ဆက်စပ်စာရင်း ရှိနေသဖြင့် အမျိုးအစား ပြောင်း၍မရပါ။</p>
          ) : null}
          {accountError ? <InlineAlert tone="danger">{accountError}</InlineAlert> : null}
        </form>
      </Dialog>
    </div>
  );
}

function ReceiptCell({ row, onOpen }: { row: Expense; onOpen: (receiptId: string) => void }) {
  if (row.receipts.length === 0) return <span className="mk-sub">ပြေစာမရှိ</span>;
  if (row.receipts.length === 1) {
    return (
      <Button size="sm" variant="ghost" aria-label="ပြေစာ ဖွင့်မယ်" onClick={() => onOpen(row.receipts[0].id)}>
        <Paperclip size={15} strokeWidth={1.75} aria-hidden />
        {row.receipts.length}
      </Button>
    );
  }
  return (
    <details className="mk-kebab mk-kebab--count">
      <summary aria-label={`ပြေစာ ${row.receipts.length} ခု`}>
        <Paperclip size={15} strokeWidth={1.75} aria-hidden />
        {row.receipts.length}
      </summary>
      <div className="mk-kebab__menu">
        {row.receipts.map((file) => (
          <button
            key={file.id}
            type="button"
            className="mk-btn mk-btn--ghost mk-btn--sm"
            onClick={(event) => {
              event.currentTarget.closest("details")?.removeAttribute("open");
              onOpen(file.id);
            }}
          >
            {file.originalName}
          </button>
        ))}
      </div>
    </details>
  );
}

function Reconciliation({ accounts }: { accounts: MoneyAccount[] }) {
  const [moneyAccountId, setMoneyAccountId] = useState("");
  const [periodStart, setPeriodStart] = useState(todayYangon);
  const [periodEnd, setPeriodEnd] = useState(todayYangon);
  const [openingBalance, setOpeningBalance] = useState("0");
  const [closingBalance, setClosingBalance] = useState("0");
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [direction, setDirection] = useState<"IN" | "OUT">("IN");
  const [amount, setAmount] = useState("");
  const [reconId, setReconId] = useState<string | null>(null);
  const [report, setReport] = useState<ReconReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [matched, setMatched] = useState<MatchedLine[]>([]);
  const confirm = useConfirm();

  const loadMatched = useCallback(async () => {
    const data = await api<{ lines?: MatchedLine[] }>("/api/cash/matched-lines");
    setMatched(data?.lines ?? []);
  }, []);

  useEffect(() => {
    loadMatched().catch(() => undefined);
  }, [loadMatched]);

  async function unmatch(line: MatchedLine) {
    const ok = await confirm({
      title: "အတွဲဖြုတ်မယ်",
      body: `${line.description} · ${fmtMoney(line.amount)}`,
      confirmLabel: "ဖြုတ်မယ်",
    });
    if (!ok) return;
    setError(null);
    await api(`/api/cash/reconciliations/${line.reconciliationId}/match`, {
      method: "POST",
      json: { lineId: line.id, matchedType: null, matchedId: null },
    });
    await loadMatched();
    if (reconId) setReport(await api<ReconReport>(`/api/cash/reconciliations/${reconId}`));
  }

  useEffect(() => {
    setMoneyAccountId((current) => current || pickDefaultMoneyAccountId(accounts));
  }, [accounts]);

  async function create() {
    setError(null);
    const created = await api<{ id: string }>("/api/cash/reconciliations", {
      method: "POST",
      json: {
        moneyAccountId: moneyAccountId || accounts[0]?.id,
        periodStart,
        periodEnd,
        openingBalance,
        closingBalance,
        lines: amount ? [{ lineDate: periodEnd, direction, amount, description: description || "စာရင်းလိုင်း", reference }] : [],
      },
    });
    setReconId(created.id);
    setReport(await api<ReconReport>(`/api/cash/reconciliations/${created.id}`));
  }

  async function match(lineId: string) {
    if (!reconId) return;
    const picked = picks[lineId];
    if (!picked) {
      setError("ကိုက်ညှိမည့် လုပ်ငန်းစာရင်းကို ရွေးပါ။");
      return;
    }
    const [matchedType, matchedId] = picked.split(":");
    await api(`/api/cash/reconciliations/${reconId}/match`, {
      method: "POST",
      json: { lineId, matchedType, matchedId },
    });
    setError(null);
    await loadMatched();
    setReport(await api<ReconReport>(`/api/cash/reconciliations/${reconId}`));
  }

  const footing = report ? !zeroish(report.footingDifference) : false;
  const unmatched = report ? !zeroish(report.unmatchedDifference) : false;

  return (
    <div className="mk-stack">
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <div className="mk-cash__split mk-cash__split--recon">
        <Panel>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void create().catch((err) => setError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ"));
            }}
          >
            <div className="mk-grid-2">
              <label className="mk-field mk-span-2">
                <span>အကောင့်</span>
                <select value={moneyAccountId} onChange={(event) => setMoneyAccountId(event.target.value)}>
                  {accounts.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="mk-field">
                <span>ကာလစ</span>
                <input type="date" value={periodStart} onChange={(event) => setPeriodStart(event.target.value)} />
              </label>
              <label className="mk-field">
                <span>ကာလဆုံး</span>
                <input type="date" value={periodEnd} onChange={(event) => setPeriodEnd(event.target.value)} />
              </label>
              <label className="mk-field">
                <span>စတင်လက်ကျန်</span>
                <input value={openingBalance} onChange={(event) => setOpeningBalance(event.target.value)} />
              </label>
              <label className="mk-field">
                <span>အဆုံးလက်ကျန်</span>
                <input value={closingBalance} onChange={(event) => setClosingBalance(event.target.value)} />
              </label>
              <label className="mk-field">
                <span>ဦးတည်ချက်</span>
                <select value={direction} onChange={(event) => setDirection(event.target.value as "IN" | "OUT")}>
                  <option value="IN">ငွေဝင်</option>
                  <option value="OUT">ငွေထွက်</option>
                </select>
              </label>
              <label className="mk-field">
                <span>ပမာဏ</span>
                <input value={amount} onChange={(event) => setAmount(event.target.value)} />
              </label>
              <label className="mk-field">
                <span>ဖော်ပြချက်</span>
                <input value={description} onChange={(event) => setDescription(event.target.value)} />
              </label>
              <label className="mk-field">
                <span>ကိုးကားနံပါတ်</span>
                <input value={reference} onChange={(event) => setReference(event.target.value)} />
              </label>
            </div>
            <Button className="mk-cash__submit" type="submit" variant="primary">
              စာရင်းဖွင့်မယ်
            </Button>
          </form>
        </Panel>
        <Panel title="ရလဒ်">
          {report ? (
            <div className="mk-stack">
              <div className="mk-stat-row">
                <StatCard label="စာရင်းအသားတင်" value={<MoneyFigure value={report.statementNet} />} />
                <StatCard label="မျှော်မှန်းအဆုံး" value={<MoneyFigure value={report.expectedClosing} />} />
                <StatCard label="လုပ်ငန်းစာရင်း" value={`${report.book.length} ခု`} />
              </div>
              {footing ? (
                <InlineAlert tone="warn">
                  <strong>လက်ကျန်မကိုက်ပါ</strong>
                  <div>
                    အဆုံးလက်ကျန်သည် စတင်လက်ကျန်နှင့် စာရင်းရှင်းတမ်းအသားတင် ပေါင်းခြင်းနှင့် {fmtMoney(report.footingDifference)} ကွာသည်။
                  </div>
                </InlineAlert>
              ) : null}
              {unmatched ? (
                <InlineAlert tone="warn">
                  <strong>မကိုက်သေးသော ကွာခြားချက် {fmtMoney(report.unmatchedDifference)}</strong>
                  <div>
                    စာရင်းရှင်းတမ်းလိုင်း {report.unmatchedStatement.length} ခုနှင့် လုပ်ငန်းစာရင်း {report.unmatchedBook.length} ခု မချိတ်ရသေးပါ။
                  </div>
                </InlineAlert>
              ) : null}
              {!footing && !unmatched ? (
                <InlineAlert tone="ok">
                  <strong>ကွာခြားချက် မကျန်ပါ</strong>
                  <div>ထည့်ထားသော စာရင်းရှင်းတမ်းနှင့် လုပ်ငန်းစာရင်း ခြေညီသည်။</div>
                </InlineAlert>
              ) : null}
              {report.unmatchedStatement.length > 0 ? (
                <TableWrap>
                  <DataTable>
                    <thead>
                      <tr>
                        <th>စာရင်းရှင်းတမ်း</th>
                        <th>
                          <span className="mk-num">ပမာဏ</span>
                        </th>
                        <th>လုပ်ငန်းစာရင်း</th>
                        <th>
                          <span className="mk-sr">လုပ်ဆောင်ချက်</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.unmatchedStatement.map((line) => (
                        <tr key={line.id}>
                          <td>{line.description}</td>
                          <td>
                            <Num value={line.amount} />
                          </td>
                          <td>
                            <select
                              aria-label={`လုပ်ငန်းစာရင်း ${line.description}`}
                              value={picks[line.id] ?? ""}
                              onChange={(event) => setPicks((current) => ({ ...current, [line.id]: event.target.value }))}
                            >
                              <option value="">ရွေးပါ</option>
                              {report.unmatchedBook.map((entry) => (
                                <option key={`${entry.type}:${entry.id}`} value={`${entry.type}:${entry.id}`}>
                                  {entry.description} · {fmtMoney(entry.amount)}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => void match(line.id).catch((err) => setError(err instanceof Error ? err.message : "မကိုက်ညှိနိုင်ပါ"))}
                            >
                              ချိတ်မယ်
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </DataTable>
                </TableWrap>
              ) : null}
            </div>
          ) : (
            <EmptyState title="စာရင်းမဖွင့်ရသေးပါ" />
          )}
        </Panel>
      </div>
      {matched.length > 0 ? (
        <TableWrap>
          <DataTable>
            <thead>
              <tr>
                <th>ချိတ်ထားပြီးသော ဘဏ်လိုင်း</th>
                <th>ငွေအကောင့်</th>
                <th>ရက်စွဲ</th>
                <th>
                  <span className="mk-num">ပမာဏ</span>
                </th>
                <th>
                  <span className="mk-sr">လုပ်ဆောင်ချက်</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {matched.map((line) => (
                <tr key={line.id}>
                  <td>{line.description}</td>
                  <td>{line.reconciliation.moneyAccount.name}</td>
                  <td>{fmtDate(line.lineDate)}</td>
                  <td>
                    <Num value={line.amount} />
                  </td>
                  <td>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void unmatch(line).catch((err) => setError(err instanceof Error ? err.message : "ဖြုတ်မရပါ"))}
                    >
                      ဖြုတ်မယ်
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </TableWrap>
      ) : null}
    </div>
  );
}
