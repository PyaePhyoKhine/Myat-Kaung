import { useEffect, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth/AuthContext";
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  InlineAlert,
  PageHeader,
  Panel,
  Skeleton,
  TableWrap,
  useConfirm,
} from "../components/ui";
import { BACKUP_FRESH_MS, BACKUP_STALE_MS, backupAgeMs, backupFileInstant, backupTone } from "../lib/backupStatus";
import { fmtDateTime, todayYangon } from "../lib/format";

const DISMISS_KEY = "myat_kaung_backup_reminder_dismiss_date";

const LINUX_DUMP = `# Custom format (recommended restore with pg_restore)
pg_dump "$DATABASE_URL" -Fc -f backup_myat_kaung.dump

# Or plain SQL
pg_dump "$DATABASE_URL" -f backup_myat_kaung.sql`;

const LINUX_RESTORE = `# From -Fc dump
pg_restore --clean --if-exists -d "$DATABASE_URL" backup_myat_kaung.dump

# From .sql
psql "$DATABASE_URL" -f backup_myat_kaung.sql`;

const WINDOWS_COMMANDS = `# PowerShell / Windows — use %DATABASE_URL%
pg_dump "%DATABASE_URL%" -Fc -f backup_myat_kaung.dump
pg_dump "%DATABASE_URL%" -f backup_myat_kaung.sql
pg_restore --clean --if-exists -d "%DATABASE_URL%" backup_myat_kaung.dump
psql "%DATABASE_URL%" -f backup_myat_kaung.sql`;

type BackupStatus = {
  lastBackupAt: string | null;
  lastFile: string | null;
  lastError: string | null;
  pgDump: boolean;
  pgRestore: boolean;
  files?: string[];
};

const MY_DIGITS = "၀၁၂၃၄၅၆၇၈၉";

function myNum(value: number): string {
  return String(value).replace(/\d/g, (digit) => MY_DIGITS[Number(digit)] ?? digit);
}

function backupBadge(age: number | null): string {
  if (age == null) return "မရှိသေးပါ";
  if (age < BACKUP_FRESH_MS) return "၂၄ နာရီအတွင်း";
  if (age <= BACKUP_STALE_MS) return "၂၄–၇၂ နာရီ";
  return "၇၂ နာရီကျော်";
}

function relativeAgo(iso: string, now: number): string {
  const age = backupAgeMs(iso, now);
  if (age == null) return "";
  const minutes = Math.floor(Math.max(0, age) / 60000);
  if (minutes < 1) return "ခုလေးတင်";
  if (minutes < 60) return `${myNum(minutes)} မိနစ် အကြာ`;
  const hours = Math.floor(minutes / 60);
  if (hours <= 72) return `${myNum(hours)} နာရီ အကြာ`;
  return `${myNum(Math.floor(hours / 24))} ရက် အကြာ`;
}

function fileWhen(name: string): string {
  const instant = backupFileInstant(name);
  return instant ? fmtDateTime(instant) : "—";
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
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

function CodeBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mk-code">
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          void copyText(text).then((ok) => {
            if (!ok) return;
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? "ကူးပြီး" : "ကူးယူမယ်"}
      </Button>
      <pre>{text}</pre>
    </div>
  );
}

function openManual() {
  const panel = document.getElementById("backup-manual");
  if (panel instanceof HTMLDetailsElement) panel.open = true;
}

/** Dumping or restoring a large database takes longer than a normal request. */
const LONG_TIMEOUT_MS = 15 * 60 * 1000;

export function BackupPage() {
  const { logout } = useAuth();
  const confirm = useConfirm();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      setStatus(await api<BackupStatus>("/api/backup"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function runBackup() {
    const ok = await confirm({
      title: "Backup လုပ်မယ်",
      body: "Database backup ဖိုင်အသစ် လုပ်မလား။ ဖိုင်ကို website ထဲမှာ မထားပါ။",
      confirmLabel: "Backup လုပ်မယ်",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/backup", { method: "POST", json: { confirm: true }, timeoutMs: LONG_TIMEOUT_MS });
      setNotice("Backup ပြီးပါပြီ။");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Backup မအောင်ပါ");
    } finally {
      setBusy(false);
    }
  }

  async function runRestore(file: string) {
    const ok = await confirm({
      title: "Restore",
      tone: "danger",
      requireText: "RESTORE",
      confirmLabel: "Restore",
      body: (
        <>
          {file}
          <br />
          ဒီ backup နဲ့ လက်ရှိ database ကို အစားထိုးမည်
        </>
      ),
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/backup/restore", {
        method: "POST",
        json: { confirm: "RESTORE", file },
        timeoutMs: LONG_TIMEOUT_MS,
      });
      setNotice("Restore ပြီးပါပြီ။ ပြန်ဝင်ရောက်ပါ။");
      logout();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Restore မအောင်ပါ");
    } finally {
      setBusy(false);
    }
  }

  function markDoneToday() {
    const today = todayYangon();
    localStorage.setItem(DISMISS_KEY, today);
    setNotice(`ယနေ့ (${today}) backup ယူပြီးကြောင်း မှတ်ထားပါပြီ။ အောက်ခြေ သတိပေးဘား ကိုလည်း ယနေ့ပိတ်ပါမယ်။`);
  }

  const now = Date.now();
  const age = backupAgeMs(status?.lastBackupAt ?? null, now);
  const tone = backupTone(age);
  const missing = [
    status && !status.pgDump ? "pg_dump" : null,
    status && !status.pgRestore ? "pg_restore" : null,
  ].filter((item): item is string => Boolean(item));
  const files = status?.files ?? [];

  return (
    <div className="desk mk-page">
      <PageHeader
        title="အရန်သိမ်း"
        help="ဖိုင်ကို server/var/backups မှာ သိမ်းသည်။ Website က ဝင်လို့မရပါ။"
      />
      {loading && !status ? <Skeleton lines={5} /> : null}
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
      {notice ? (
        <InlineAlert tone="ok" onDismiss={() => setNotice(null)}>
          {notice}
        </InlineAlert>
      ) : null}
      {status ? (
        <>
          <section className="mk-backup-banner" aria-label="နောက်ဆုံး backup">
            <Badge tone={tone}>{backupBadge(age)}</Badge>
            <p className="mk-backup-banner__text">
              {status.lastBackupAt
                ? `နောက်ဆုံး backup — ${fmtDateTime(status.lastBackupAt)}${relativeAgo(status.lastBackupAt, now) ? ` · ${relativeAgo(status.lastBackupAt, now)}` : ""}`
                : "နောက်ဆုံး backup မရှိသေးပါ"}
            </p>
            <Button variant="primary" disabled={busy || status.pgDump === false} onClick={() => void runBackup()}>
              {busy ? "လုပ်ဆောင်နေပါတယ်…" : "Backup လုပ်မယ်"}
            </Button>
            <Button variant="secondary" onClick={markDoneToday}>
              ယနေ့ backup ယူပြီးပြီ
            </Button>
          </section>
          {missing.length > 0 ? (
            <InlineAlert tone="warn">
              ဒီစက်မှာ {missing.join(" နှင့် ")} မတွေ့ပါ။{" "}
              <a href="#backup-manual" onClick={openManual}>
                လက်ဖြင့် Backup / Restore လုပ်နည်း
              </a>{" "}
              ကို သုံးပါ။
            </InlineAlert>
          ) : null}
          {status.lastError ? <InlineAlert tone="danger">{status.lastError}</InlineAlert> : null}
          <Panel title="Backup ဖိုင်">
            {files.length === 0 ? (
              <EmptyState title="Backup ဖိုင် မရှိသေးပါ" />
            ) : (
              <TableWrap>
                <DataTable>
                  <thead>
                    <tr>
                      <th>ဖိုင်အမည်</th>
                      <th>ရက်စွဲ</th>
                      <th>လုပ်ဆောင်ချက်</th>
                    </tr>
                  </thead>
                  <tbody>
                    {files.map((file) => (
                      <tr key={file}>
                        <td>{file}</td>
                        <td className="mk-nowrap">{fileWhen(file)}</td>
                        <td>
                          <Button
                            size="sm"
                            variant="danger-ghost"
                            disabled={busy || status.pgRestore === false}
                            onClick={() => void runRestore(file)}
                          >
                            Restore
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              </TableWrap>
            )}
          </Panel>
        </>
      ) : null}

      <details className="mk-fold" id="backup-manual">
        <summary>လက်ဖြင့် Backup / Restore လုပ်နည်း</summary>
        <div className="mk-fold__body">
          <p className="mk-note">pg_dump မရှိရင် PostgreSQL client tool နဲ့ လက်ဖြင့် ယူပါ။ Backup ဖိုင်ကို public ဖိုဒါထဲ မထားပါနှင့်။</p>
          <h3 className="mk-section">နေ့စဉ် backup</h3>
          <ol className="mk-plain-list">
            <li>Server စက်မှာ pg_dump ထည့်ထားပါ (PostgreSQL client)။</li>
            <li>server ဖိုလ်ဒါမှာ .env ရှိသော terminal မှာ အောက်ပါ command ကို run ပါ။</li>
          </ol>
          <CodeBlock text={LINUX_DUMP} />
          <h3 className="mk-section">Restore</h3>
          <CodeBlock text={LINUX_RESTORE} />
          <InlineAlert tone="warn">Restore လုပ်မယ်ဆိုရင် လက်ရှိ database ပေါ်ရှိဒေတာ ပျက်စီးနိုင်ပါတယ် — အရင်က backup ယူထားပါ။</InlineAlert>
          <h3 className="mk-section">နေ့စဉ် reminder</h3>
          <p className="mk-note">
            Backup ယူပြီးပြီဆိုရင် အပေါ်က 「ယနေ့ backup ယူပြီးပြီ」 ခလုတ်နှိပ်ပါ — အောက်ခြေ သတိပေးဘား မှာ ယနေ့ reminder မပြတော့ပါ။
          </p>
          <div className="mk-subblock">
            <h3 className="mk-section">Windows / PowerShell</h3>
            <p className="mk-note">
              PowerShell မှာ env var မရလျှင် .env ထဲက DATABASE_URL ကို ကိုယ်တိုင် paste လုပ်ပြီး run လို့ရပါတယ်။ Windows command မှာ "$DATABASE_URL" အစား %DATABASE_URL% သုံးပါ။
            </p>
            <CodeBlock text={WINDOWS_COMMANDS} />
          </div>
        </div>
      </details>
    </div>
  );
}

export { DISMISS_KEY as BACKUP_REMINDER_DISMISS_KEY };
