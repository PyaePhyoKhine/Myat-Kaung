import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy } from "lucide-react";
import { api } from "../api";
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  FilterBar,
  InlineAlert,
  PageHeader,
  Skeleton,
  TableWrap,
  type BadgeTone,
} from "../components/ui";
import { fmtDateTime, todayYangon } from "../lib/format";
import { auditActionLabel, auditResourceLabel } from "../lib/labels";

type AuditRow = {
  id: string;
  userId: string;
  action: string;
  resource: string;
  resourceId: string | null;
  details: string | null;
  createdAt: string;
  user: { id: string; email: string; name: string | null };
};

const TAKE_OPTIONS = [100, 200, 500];

function addCalendarDays(ymd: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return ymd;
  const utc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  const year = utc.getUTCFullYear();
  const month = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const day = String(utc.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function clampTake(value: number): number {
  return Math.min(500, Math.max(1, Number.isFinite(value) ? Math.trunc(value) : 200));
}

function actionTone(action: string): BadgeTone {
  const key = action.toUpperCase();
  if (key === "CREATE") return "ok";
  if (key === "UPDATE") return "info";
  if (key === "DELETE") return "danger";
  return "neutral";
}

function detailText(details: string | null): string | null {
  if (!details) return null;
  try {
    return JSON.stringify(JSON.parse(details), null, 2);
  } catch {
    return details;
  }
}

function userLabel(row: AuditRow): string {
  return row.user.name ? `${row.user.name} (${row.user.email})` : row.user.email;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the selection fallback */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "0";
    area.style.left = "0";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function CopyButton({ text, label = "ကူးယူမယ်", compact = false }: { text: string; label?: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const shown = copied ? "ကူးပြီး" : label;
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-label={shown}
      title={shown}
      onClick={() => {
        void copyText(text).then((ok) => {
          if (!ok) return;
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      <Copy size={14} aria-hidden />
      {compact ? <span className="mk-sr">{shown}</span> : shown}
    </Button>
  );
}

function optionList(entries: Array<[string, string]>, current: string): Array<[string, string]> {
  const map = new Map<string, string>();
  for (const [id, label] of entries) {
    if (!map.has(id)) map.set(id, label);
  }
  const sorted = [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], "my"));
  if (current && !map.has(current)) sorted.unshift([current, current]);
  return sorted;
}

export function AuditPage() {
  const [from, setFrom] = useState(() => addCalendarDays(todayYangon(), -7));
  const [to, setTo] = useState(() => todayYangon());
  const [take, setTake] = useState(200);
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [userFilter, setUserFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [resourceFilter, setResourceFilter] = useState("");
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState<AuditRow | null>(null);

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const qs = new URLSearchParams({ from, to, take: String(clampTake(take)) });
      const data = await api<AuditRow[]>(`/api/audit?${qs.toString()}`);
      setRows(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [from, to, take]);

  useEffect(() => {
    void load();
  }, [load]);

  const userOptions = useMemo(
    () => optionList(rows.map((row) => [row.user.id, userLabel(row)]), userFilter),
    [rows, userFilter],
  );
  const actionOptions = useMemo(
    () => optionList(rows.map((row) => [row.action, auditActionLabel(row.action)]), actionFilter),
    [rows, actionFilter],
  );
  const resourceOptions = useMemo(
    () => optionList(rows.map((row) => [row.resource, auditResourceLabel(row.resource)]), resourceFilter),
    [rows, resourceFilter],
  );

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (userFilter && row.user.id !== userFilter && row.userId !== userFilter) return false;
      if (actionFilter && row.action !== actionFilter) return false;
      if (resourceFilter && row.resource !== resourceFilter) return false;
      if (needle && !(row.details ?? "").toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [rows, userFilter, actionFilter, resourceFilter, query]);

  const pretty = detail ? detailText(detail.details) : null;

  return (
    <div className="desk mk-page">
      <div className="mk-sticky-head">
        <PageHeader title="မှတ်တမ်းပြန်ကြည့်ခြင်း" help="ပြင်ဆင်မှု မှတ်တမ်း (စီမံသူသာ ကြည့်နိုင်သည်)။" />
        <FilterBar>
          <label className="mk-field mk-field--date">
            <span>မှ</span>
            <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <label className="mk-field mk-field--date">
            <span>ထိ</span>
            <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </label>
          <label className="mk-field mk-field--sort">
            <span>အသုံးပြုသူ</span>
            <select value={userFilter} onChange={(event) => setUserFilter(event.target.value)}>
              <option value="">အားလုံး</option>
              {userOptions.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="mk-field mk-field--sort">
            <span>လုပ်ဆောင်ချက်</span>
            <select value={actionFilter} onChange={(event) => setActionFilter(event.target.value)}>
              <option value="">အားလုံး</option>
              {actionOptions.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="mk-field mk-field--sort">
            <span>ဖြစ်စဉ်/အမျိုးအစား</span>
            <select value={resourceFilter} onChange={(event) => setResourceFilter(event.target.value)}>
              <option value="">အားလုံး</option>
              {resourceOptions.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="mk-field mk-field--filter">
            <span>အသေးစိတ်</span>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ရှာမယ်" />
          </label>
          <label className="mk-field mk-field--sort">
            <span>ပြသမည့်အရေအတွက်</span>
            <select
              value={take}
              onChange={(event) => setTake(clampTake(Number(event.target.value) || 200))}
            >
              {TAKE_OPTIONS.map((count) => (
                <option key={count} value={count}>
                  {count}
                </option>
              ))}
            </select>
          </label>
          <Button variant="primary" disabled={loading} onClick={() => void load()}>
            {loading ? "လုပ်ဆောင်နေပါတယ်…" : "ပြန်တင်မယ်"}
          </Button>
        </FilterBar>
      </div>

      {error ? (
        <InlineAlert tone="danger">
          <div className="mk-alert-row">
            <span>{error}</span>
            <Button size="sm" onClick={() => void load()}>
              ပြန်စမ်းမယ်
            </Button>
          </div>
        </InlineAlert>
      ) : null}

      {loading && rows.length === 0 ? (
        <Skeleton lines={8} />
      ) : (
        <>
          <p className="mk-result">ရလဒ် {shown.length} ခု</p>
          {!error && shown.length === 0 ? (
            <EmptyState title={rows.length === 0 ? "မှတ်တမ်း မရှိပါ" : "ကိုက်ညီသော မှတ်တမ်း မရှိပါ"} />
          ) : shown.length > 0 ? (
            <TableWrap viewport>
              <DataTable>
                <thead>
                  <tr>
                    <th>အချိန်</th>
                    <th>အသုံးပြုသူ</th>
                    <th>လုပ်ဆောင်ချက်</th>
                    <th>အမျိုးအစား</th>
                    <th>ID</th>
                    <th>
                      <span className="mk-sr">အသေးစိတ်</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row) => (
                    <tr key={row.id}>
                      <td className="mk-nowrap">{fmtDateTime(row.createdAt)}</td>
                      <td>{userLabel(row)}</td>
                      <td>
                        <Badge tone={actionTone(row.action)}>{auditActionLabel(row.action)}</Badge>
                      </td>
                      <td>{auditResourceLabel(row.resource)}</td>
                      <td>
                        {row.resourceId ? (
                          <span className="mk-id">
                            <span className="mk-id__value">{row.resourceId.slice(0, 8)}</span>
                            <CopyButton text={row.resourceId} compact />
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        <Button size="sm" variant="secondary" onClick={() => setDetail(row)}>
                          အသေးစိတ်
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </TableWrap>
          ) : null}
        </>
      )}

      <Dialog open={detail != null} onClose={() => setDetail(null)} title="အသေးစိတ်" size="lg">
        {detail ? (
          <>
            <dl className="mk-meta">
              <dt>အချိန်</dt>
              <dd>{fmtDateTime(detail.createdAt)}</dd>
              <dt>အသုံးပြုသူ</dt>
              <dd>{userLabel(detail)}</dd>
              <dt>လုပ်ဆောင်ချက်</dt>
              <dd>{auditActionLabel(detail.action)}</dd>
              <dt>အမျိုးအစား</dt>
              <dd>{auditResourceLabel(detail.resource)}</dd>
              <dt>ID</dt>
              <dd>
                {detail.resourceId ? (
                  <span className="mk-id">
                    <span className="mk-id__value">{detail.resourceId}</span>
                    <CopyButton text={detail.resourceId} />
                  </span>
                ) : (
                  "—"
                )}
              </dd>
            </dl>
            <div className="mk-section-row">
              <h3 className="mk-section">အသေးစိတ်</h3>
              {pretty ? <CopyButton text={pretty} /> : null}
            </div>
            <pre className="mk-mono">{pretty ?? "—"}</pre>
          </>
        ) : null}
      </Dialog>
    </div>
  );
}
