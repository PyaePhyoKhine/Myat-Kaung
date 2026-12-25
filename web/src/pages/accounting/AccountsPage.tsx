import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "../../api";
import { useAuth } from "../../auth/AuthContext";
import { isReadOnlyRole } from "../../auth/roles";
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
  TableWrap,
  useConfirm,
} from "../../components/ui";
import { ACCOUNT_TYPES, accountTypeLabel } from "../../lib/accounting";
import { moneyTone } from "../../lib/format";

type Account = {
  id: string;
  code: string;
  name: string;
  type: string;
  systemRole: string | null;
  description: string | null;
  active: boolean;
  balance: string;
  side: string;
};

const emptyForm = { code: "", name: "", type: "EXPENSE", description: "" };

type SyncPreview = {
  description: string;
  fifoLayersDeleted: number;
  fifoLayersRecreated: number;
  journalsCreated: number;
  journalsModified: number;
  journalsDeleted: number;
  purchaseReturnsAffected: number;
  historicalPurchaseReturnsRewritten: number;
  inconsistencies: string[];
  executable: boolean;
};

type SyncPreviewResponse = {
  ok: boolean;
  preview: SyncPreview;
  confirmation: { id: string; expiresAt: string; confirmText: "SYNC" } | null;
};

const PREVIEW_ROWS: { key: keyof SyncPreview; label: string }[] = [
  { key: "fifoLayersDeleted", label: "FIFO ဖျက်မည်" },
  { key: "fifoLayersRecreated", label: "FIFO ပြန်တည်မည်" },
  { key: "journalsCreated", label: "ဂျာနယ်အသစ်" },
  { key: "journalsModified", label: "ဂျာနယ်ပြင်မည်" },
  { key: "journalsDeleted", label: "ဂျာနယ်ဖျက်မည်" },
  { key: "purchaseReturnsAffected", label: "အဝယ်ပြန်အမ်း ထိမည်" },
  { key: "historicalPurchaseReturnsRewritten", label: "အဝယ်ပြန်အမ်းဟောင်း (5000) ပြန်ရေးမည်" },
];

function failText(error: unknown): string {
  return error instanceof Error ? error.message : "မအောင်မြင်ပါ";
}

function BalanceCell({ balance, side }: { balance: string; side: string }) {
  if (moneyTone(balance) === "zero") return <Num value={balance} />;
  return (
    <span className="mk-num-badge">
      <Num value={balance} />
      {side ? <span className="mk-sub">{side}</span> : null}
    </span>
  );
}

export function AccountsPage() {
  const { user } = useAuth();
  const readOnly = isReadOnlyRole(user?.role);
  const confirm = useConfirm();
  const [rows, setRows] = useState<Account[]>([]);
  const [ready, setReady] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Account | null>(null);
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const [syncPreview, setSyncPreview] = useState<SyncPreviewResponse | null>(null);
  const [backupFile, setBackupFile] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const data = await api<Account[]>("/api/accounting/accounts");
    setRows(data);
    setReady(true);
  }, []);

  useEffect(() => {
    let live = true;
    void load().catch((e) => {
      if (live) setLoadError(failText(e));
    });
    return () => {
      live = false;
    };
  }, [load]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (typeFilter !== "ALL" && row.type !== typeFilter) return false;
      if (!q) return true;
      return `${row.code} ${row.name} ${row.description ?? ""}`.toLowerCase().includes(q);
    });
  }, [rows, typeFilter, query]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await api("/api/accounting/accounts", {
        method: "POST",
        json: {
          code: form.code,
          name: form.name,
          type: form.type,
          description: form.description || null,
        },
      });
      setForm(emptyForm);
      setCreateOpen(false);
      await load();
    } catch (err) {
      setError(failText(err));
    } finally {
      setSaving(false);
    }
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setError(null);
    setSaving(true);
    try {
      await api(`/api/accounting/accounts/${editing.id}`, {
        method: "PATCH",
        json: {
          code: editing.code,
          name: editing.name,
          type: editing.type,
          description: editing.description,
          active: editing.active,
        },
      });
      setEditing(null);
      await load();
    } catch (err) {
      setError(failText(err));
    } finally {
      setSaving(false);
    }
  }

  async function remove(row: Account) {
    const ok = await confirm({
      title: "ဖျက်မယ်",
      tone: "danger",
      confirmLabel: "ဖျက်မယ်",
      body: `${row.code} ${row.name} ကို ဖျက်မယ်။`,
    });
    if (!ok) return;
    setError(null);
    try {
      await api(`/api/accounting/accounts/${row.id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(failText(err));
    }
  }

  async function previewSync() {
    setBusy(true);
    setError(null);
    setSyncNote(null);
    setSyncPreview(null);
    setConfirmText("");
    try {
      setSyncPreview(await api<SyncPreviewResponse>("/api/accounting/sync/preview", { method: "POST" }));
    } catch (err) {
      setError(failText(err));
    } finally {
      setBusy(false);
    }
  }

  async function executeSync() {
    if (!syncPreview?.confirmation) return;
    setBusy(true);
    setError(null);
    setSyncNote(null);
    try {
      const result = await api<{
        purchases: number;
        sales: number;
        purchasePayments: number;
        salePayments: number;
      }>("/api/accounting/sync", {
        method: "POST",
        json: { confirm: "SYNC", confirmationId: syncPreview.confirmation.id, backupFile },
      });
      setSyncPreview(null);
      setBackupFile("");
      setConfirmText("");
      setSyncNote(
        `စာရင်းပြန်တင်ပြီးပါပြီ — အဝယ် ${result.purchases}၊ အရောင်း ${result.sales}၊ ငွေပေး ${result.purchasePayments}၊ ငွေရ ${result.salePayments}`,
      );
      await load();
    } catch (err) {
      setError(failText(err));
    } finally {
      setBusy(false);
    }
  }

  const formOpen = createOpen || editing != null;
  const pageError = formOpen ? null : error;

  return (
    <div className="desk mk-page">
      <div className="mk-sticky-head">
        <PageHeader
          title="အကောင့်ဇယား"
          help="အဝယ်ကို ပေးရန်ရှိ နှင့် အဝယ်ကုန်ကျစရိတ်သို့၊ အရောင်းကို ရရန်ရှိ နှင့် အရောင်းဝင်ငွေသို့၊ ငွေပေး/ငွေရကို ငွေသားသို့ အလိုအလျောက် တင်သည်။ ကုန်လက်ကျန်တန်ဖိုးကို ဂျာနယ်ဖြင့် ညှိပါ — Debit ကုန်ပစ္စည်းလက်ကျန်၊ Credit အဝယ်ကုန်ကျစရိတ်။"
          actions={
            !readOnly ? (
              <Button
                variant="primary"
                onClick={() => {
                  setError(null);
                  setCreateOpen(true);
                }}
              >
                စာရင်းအသစ်
              </Button>
            ) : null
          }
        />
        <FilterBar>
          <div className="mk-chips" role="group" aria-label="အမျိုးအစား">
            <button
              type="button"
              className={typeFilter === "ALL" ? "mk-chip is-on" : "mk-chip"}
              aria-pressed={typeFilter === "ALL"}
              onClick={() => setTypeFilter("ALL")}
            >
              အားလုံး
            </button>
            {ACCOUNT_TYPES.map(([code, label]) => (
              <button
                key={code}
                type="button"
                className={typeFilter === code ? "mk-chip is-on" : "mk-chip"}
                aria-pressed={typeFilter === code}
                onClick={() => setTypeFilter(code)}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="mk-field mk-field--filter">
            <span>ရှာမယ်</span>
            <input value={query} placeholder="ကုဒ် / အမည်" onChange={(e) => setQuery(e.target.value)} />
          </label>
        </FilterBar>
      </div>

      {loadError ? (
        <InlineAlert tone="danger">
          <div className="mk-alert-row">
            <span>{loadError}</span>
            <Button
              size="sm"
              onClick={() => {
                setLoadError(null);
                void load().catch((e) => setLoadError(failText(e)));
              }}
            >
              ပြန်စမ်းမယ်
            </Button>
          </div>
        </InlineAlert>
      ) : null}
      {pageError ? (
        <InlineAlert tone="danger" onDismiss={() => setError(null)}>
          {pageError}
        </InlineAlert>
      ) : null}
      {syncNote ? (
        <InlineAlert tone="ok" onDismiss={() => setSyncNote(null)}>
          {syncNote}
        </InlineAlert>
      ) : null}

      {!ready && !loadError ? <Skeleton lines={8} /> : null}
      {ready && rows.length === 0 ? <EmptyState title="စာရင်း မရှိသေးပါ။" /> : null}
      {ready && rows.length > 0 && shown.length === 0 ? (
        <EmptyState title="မတွေ့ပါ" body="အမျိုးအစား သို့မဟုတ် ရှာသောစာသားကို ပြောင်းကြည့်ပါ။" />
      ) : null}
      {shown.length > 0 ? (
        <TableWrap viewport>
          <DataTable compact>
            <thead>
              <tr>
                <th>ကုဒ်</th>
                <th>အမည်</th>
                <th>အမျိုးအစား</th>
                <th className="num">လက်ကျန်</th>
                <th>
                  <span className="mk-sr">လုပ်ဆောင်ချက်</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.id}>
                  <td>{row.code}</td>
                  <td>
                    <div className="mk-name-line">
                      <span>{row.name}</span>
                      {row.systemRole ? <Badge>စနစ်</Badge> : null}
                      {!row.active ? <Badge>ပိတ်ထား</Badge> : null}
                    </div>
                    {row.description ? <div className="mk-sub">{row.description}</div> : null}
                  </td>
                  <td>{accountTypeLabel(row.type)}</td>
                  <td className="num">
                    <BalanceCell balance={row.balance} side={row.side} />
                  </td>
                  <td>
                    {!readOnly ? (
                      <div className="mk-row-actions">
                        <Button size="sm" variant="ghost" onClick={() => setEditing({ ...row })}>
                          ပြင်မယ်
                        </Button>
                        {!row.systemRole ? (
                          <Button size="sm" variant="danger-ghost" onClick={() => void remove(row)}>
                            ဖျက်မယ်
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </TableWrap>
      ) : null}

      {!readOnly ? (
        <details className="mk-admin no-print">
          <summary>ပြုပြင်ထိန်းသိမ်းမှု (Admin)</summary>
          <div className="mk-admin__body">
            <InlineAlert tone="warn">
              အရောင်းအဝယ် ပြန်တင်ခြင်းသည် FIFO လက်ကျန်နှင့် ဂျာနယ်ကို ပြန်ရေးသည်။ အရန်သိမ်းပြီးမှသာ လုပ်ပါ။
            </InlineAlert>
            <div>
              <Button variant="secondary" disabled={busy} onClick={() => void previewSync()}>
                {busy && !syncPreview ? "စစ်နေသည်…" : "အရောင်းအဝယ် ပြန်တင်မည်"}
              </Button>
            </div>
            {syncPreview ? (
              <>
                <p className="mk-sub">{syncPreview.preview.description}</p>
                <dl className="mk-kv">
                  {PREVIEW_ROWS.map((field) => {
                    const value = syncPreview.preview[field.key];
                    const hot = typeof value === "number" && value !== 0;
                    return (
                      <div key={field.key} className="mk-kv__row">
                        <dt>{field.label}</dt>
                        <dd className={hot ? "is-hot" : "is-muted"}>{String(value)}</dd>
                      </div>
                    );
                  })}
                </dl>
                {syncPreview.preview.inconsistencies.length > 0 ? (
                  <InlineAlert tone="warn">
                    <ul className="mk-plain-list">
                      {syncPreview.preview.inconsistencies.map((item, index) => (
                        <li key={`${item}-${index}`}>{item}</li>
                      ))}
                    </ul>
                  </InlineAlert>
                ) : null}
                {syncPreview.confirmation ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void executeSync();
                    }}
                  >
                    <label className="mk-field">
                      <span>၂၄ နာရီအတွင်း backup ဖိုင်အမည် *</span>
                      <input
                        required
                        value={backupFile}
                        placeholder="backup_20261201T120000Z.dump"
                        onChange={(event) => setBackupFile(event.target.value)}
                      />
                    </label>
                    <label className="mk-field">
                      <span>အတည်ပြုရန် SYNC ဟု ရိုက်ပါ *</span>
                      <input required value={confirmText} onChange={(event) => setConfirmText(event.target.value)} />
                    </label>
                    <Button type="submit" variant="secondary" disabled={busy || confirmText !== "SYNC"}>
                      {busy ? "တင်နေသည်…" : "အတည်ပြုပြီး ပြန်တင်မည်"}
                    </Button>
                  </form>
                ) : null}
              </>
            ) : null}
          </div>
        </details>
      ) : null}

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="စာရင်းအသစ်"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              မလုပ်တော့ပါ
            </Button>
            <Button variant="primary" type="submit" form="acct-create" disabled={saving}>
              {saving ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
            </Button>
          </>
        }
      >
        {createOpen && error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
        <form id="acct-create" onSubmit={(e) => void create(e)}>
          <label className="mk-field">
            <span>ကုဒ် *</span>
            <input required value={form.code} data-mk-autofocus onChange={(e) => setForm({ ...form, code: e.target.value })} />
          </label>
          <label className="mk-field">
            <span>အမည် *</span>
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className="mk-field">
            <span>အမျိုးအစား</span>
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {ACCOUNT_TYPES.map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="mk-field">
            <span>မှတ်ချက်</span>
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </label>
        </form>
      </Dialog>

      <Dialog
        open={editing != null}
        onClose={() => setEditing(null)}
        title={editing ? `ပြင်မယ် — ${editing.code}` : "ပြင်မယ်"}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              မလုပ်တော့ပါ
            </Button>
            <Button variant="primary" type="submit" form="acct-edit" disabled={saving || !editing}>
              {saving ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
            </Button>
          </>
        }
      >
        {editing ? (
          <>
            {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
            <form id="acct-edit" onSubmit={(e) => void saveEdit(e)}>
              <label className="mk-field">
                <span>ကုဒ်</span>
                <input
                  data-mk-autofocus
                  value={editing.code}
                  onChange={(e) => setEditing({ ...editing, code: e.target.value })}
                />
              </label>
              <label className="mk-field">
                <span>အမည်</span>
                <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
              </label>
              <label className="mk-field">
                <span>အမျိုးအစား</span>
                <select
                  value={editing.type}
                  disabled={Boolean(editing.systemRole)}
                  onChange={(e) => setEditing({ ...editing, type: e.target.value })}
                >
                  {ACCOUNT_TYPES.map(([code, label]) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="mk-field">
                <span>မှတ်ချက်</span>
                <input
                  value={editing.description ?? ""}
                  onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                />
              </label>
              <label className="mk-check">
                <input
                  type="checkbox"
                  checked={editing.active}
                  disabled={Boolean(editing.systemRole)}
                  onChange={(e) => setEditing({ ...editing, active: e.target.checked })}
                />
                <span>သုံးမည်</span>
              </label>
            </form>
          </>
        ) : null}
      </Dialog>
    </div>
  );
}
