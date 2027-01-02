import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import { access, mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** True while a restore runs. The API refuses other requests during that time. */
export const restoreState = { running: false };

/** server/ root (works from src/lib and dist/lib). Not process.cwd(). */
const serverRoot = fileURLToPath(new URL("../..", import.meta.url));

function resolveBackupDirectory(): string {
  const fromEnv = process.env.BACKUP_DIR?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  return path.join(serverRoot, "var", "backups");
}

export const backupDirectory = resolveBackupDirectory();

type Manifest = {
  lastBackupAt: string | null;
  lastFile: string | null;
  lastError: string | null;
};

const emptyManifest = (): Manifest => ({ lastBackupAt: null, lastFile: null, lastError: null });

const BACKUP_NAME_RE = /^(backup_|prerestore_)(\d{8}T\d{6}Z)\.dump$/;

export function safeBackupFileName(name: string): string | null {
  if (!BACKUP_NAME_RE.test(name)) return null;
  if (name.includes("/") || name.includes("\\") || name.includes("..")) return null;
  return name;
}

/** A dump older than this cannot authorize a destructive sync. */
export const BACKUP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function backupKeepLimit(): number {
  const raw = Number(process.env.BACKUP_KEEP);
  if (Number.isInteger(raw) && raw > 0) return raw;
  return 14;
}

export function backupCreatedAt(fileName: string): Date | null {
  const match = /^(?:backup_|prerestore_)(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.dump$/.exec(fileName);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)));
}

/** Parse `dbname:` from `pg_restore --list` TOC header text. */
export function databaseNameFromRestoreList(listText: string): string {
  const match = /^\s*;\s*dbname:\s*(\S+)\s*$/m.exec(listText);
  if (!match?.[1]) throw new Error("Backup ထဲက database အမည် မဖတ်နိုင်ပါ။");
  return match[1];
}

export async function databaseNameFromCustomDump(filePath: string): Promise<string> {
  const restore = await findPgTool("pg_restore");
  if (!restore) throw new Error("pg_restore မရှိသောကြောင့် backup ကို စစ်မရပါ။");
  let stdout = "";
  try {
    const result = await execFileAsync(restore, ["--list", filePath], {
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
      encoding: "utf8",
    });
    stdout = result.stdout;
  } catch (error) {
    const err = error as { stderr?: string };
    if (err.stderr) console.error("pg_restore --list stderr:", err.stderr);
    throw new Error("Backup ဖိုင်ပုံစံ မမှန်ပါ။");
  }
  try {
    return databaseNameFromRestoreList(stdout);
  } catch {
    throw new Error("Backup ထဲက database အမည် မဖတ်နိုင်ပါ။");
  }
}

function databaseNameFromUrl(databaseUrl: string): string {
  const name = decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, ""));
  if (!name) throw new Error("Database အမည် မဖတ်နိုင်ပါ။");
  return name;
}

/**
 * Confirms a custom-format dump is present, readable, fresh, and names the same
 * database this process is connected to. This never restores and never opens that database.
 */
export async function verifyBackupForSync(
  databaseUrl: string,
  fileName: string,
): Promise<{ file: string; createdAt: string; database: string }> {
  const safe = safeBackupFileName(fileName);
  if (!safe || !safe.startsWith("backup_")) throw new Error("Backup ဖိုင်အမည် မမှန်ပါ။");
  const created = backupCreatedAt(safe);
  if (!created) throw new Error("Backup ဖိုင်အမည် မမှန်ပါ။");
  const age = Date.now() - created.getTime();
  if (age > BACKUP_MAX_AGE_MS || age < -5 * 60 * 1000) {
    throw new Error("Backup အသစ်မဟုတ်ပါ။ ၂၄ နာရီအတွင်း ယူထားသော backup လိုအပ်သည်။");
  }
  const target = path.join(backupDirectory, safe);
  let info: { mtimeMs: number; size: number };
  try {
    info = await stat(target);
  } catch {
    throw new Error("Backup ဖိုင် မရှိပါ သို့မဟုတ် ဖတ်မရပါ။");
  }
  const modifiedAge = Date.now() - info.mtimeMs;
  if (modifiedAge > BACKUP_MAX_AGE_MS || modifiedAge < -5 * 60 * 1000) {
    throw new Error("Backup အသစ်မဟုတ်ပါ။ ၂၄ နာရီအတွင်း ယူထားသော backup လိုအပ်သည်။");
  }
  if (info.size === 0) throw new Error("Backup ဖိုင် ဗလာဖြစ်နေသည်။");
  const database = await databaseNameFromCustomDump(target);
  const expected = databaseNameFromUrl(databaseUrl);
  if (database !== expected) throw new Error("Backup သည် လက်ရှိ database နှင့် မကိုက်ပါ။");
  return { file: safe, createdAt: created.toISOString(), database };
}

async function installedPgTool(tool: "pg_dump" | "pg_restore"): Promise<string | null> {
  if (process.platform !== "win32") return null;
  const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter((value): value is string => Boolean(value));
  for (const root of roots) {
    let versions: string[] = [];
    try {
      versions = readdirSync(path.join(root, "PostgreSQL"));
    } catch {
      continue;
    }
    for (const version of versions.sort().reverse()) {
      const candidate = path.join(root, "PostgreSQL", version, "bin", `${tool}.exe`);
      try {
        await access(candidate);
        return candidate;
      } catch {
        // Try the next installed version.
      }
    }
  }
  return null;
}

export async function findPgTool(tool: "pg_dump" | "pg_restore"): Promise<string | null> {
  try {
    const command = process.platform === "win32" ? "where.exe" : "which";
    const { stdout } = await execFileAsync(command, [tool], { windowsHide: true });
    const found = stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    if (found) return found;
  } catch {
    // PATH does not include the client. Fall through to the install folder.
  }
  return installedPgTool(tool);
}

async function readManifest(): Promise<Manifest> {
  try {
    const raw = await readFile(path.join(backupDirectory, "manifest.json"), "utf8");
    const parsed = JSON.parse(raw) as Partial<Manifest>;
    return {
      lastBackupAt: parsed.lastBackupAt ?? null,
      lastFile: parsed.lastFile ?? null,
      lastError: parsed.lastError ?? null,
    };
  } catch {
    return emptyManifest();
  }
}

async function writeManifest(manifest: Manifest): Promise<void> {
  await mkdir(backupDirectory, { recursive: true });
  await writeFile(path.join(backupDirectory, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
}

export async function backupStatus() {
  const manifest = await readManifest();
  const dump = await findPgTool("pg_dump");
  const restore = await findPgTool("pg_restore");
  return { ...manifest, pgDump: Boolean(dump), pgRestore: Boolean(restore), directory: backupDirectory };
}

function connectionEnv(databaseUrl: string): NodeJS.ProcessEnv {
  const url = new URL(databaseUrl);
  const sslmode = url.searchParams.get("sslmode");
  return {
    ...process.env,
    PGHOST: url.hostname,
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, "")),
    ...(sslmode ? { PGSSLMODE: sslmode } : {}),
  };
}

export async function enforceBackupRetention(directory = backupDirectory, keep?: string): Promise<void> {
  const limit = backupKeepLimit();
  let names: string[] = [];
  try {
    names = await readdir(directory);
  } catch {
    return;
  }
  const backupFiles = names.filter((name) => /^backup_\d{8}T\d{6}Z\.dump$/.test(name)).sort();
  const prerestoreFiles = names.filter((name) => /^prerestore_\d{8}T\d{6}Z\.dump$/.test(name)).sort();
  for (const group of [backupFiles, prerestoreFiles]) {
    let excess = group.length - limit;
    for (const oldest of group) {
      if (excess <= 0) break;
      if (oldest === keep) continue;
      excess -= 1;
      await unlink(path.join(directory, oldest)).catch(() => undefined);
    }
  }
}

export async function createBackup(
  databaseUrl: string,
  /** keep: a file that retention must not delete (the one about to be restored). */
  options?: { prefix?: "backup" | "prerestore"; keep?: string },
): Promise<{ file: string; createdAt: string }> {
  const prefix = options?.prefix ?? "backup";
  const dump = await findPgTool("pg_dump");
  if (!dump) {
    const error = "ဒီစက်မှာ pg_dump မရှိပါ။ PostgreSQL client tools ထည့်ပြီးမှ အလိုအလျောက် backup လုပ်နိုင်သည်။";
    await writeManifest({ ...(await readManifest()), lastError: error });
    throw new Error(error);
  }
  await mkdir(backupDirectory, { recursive: true });
  // Reserve the name first. A second backup in the same second takes the next free one.
  let file = "";
  let target = "";
  for (let second = 0; !target; second += 1) {
    const stamp = new Date(Date.now() + second * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    file = `${prefix}_${stamp}.dump`;
    try {
      await writeFile(path.join(backupDirectory, file), "", { flag: "wx" });
      target = path.join(backupDirectory, file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || second >= 60) throw error;
    }
  }
  try {
    await execFileAsync(dump, ["--format=custom", "--file", target], { windowsHide: true, env: connectionEnv(databaseUrl) });
  } catch (error) {
    const err = error as { stderr?: string };
    if (err.stderr) console.error("pg_dump stderr:", err.stderr);
    await unlink(target).catch(() => undefined);
    const message = "pg_dump မအောင်ပါ။ PostgreSQL client နှင့် database ချိတ်ဆက်မှုကို စစ်ပါ။";
    await writeManifest({ ...(await readManifest()), lastError: message });
    throw new Error(message);
  }
  await enforceBackupRetention(backupDirectory, options?.keep);
  if (prefix === "backup") {
    await writeManifest({ lastBackupAt: new Date().toISOString(), lastFile: file, lastError: null });
  }
  return { file, createdAt: new Date().toISOString() };
}

export async function listBackups(): Promise<string[]> {
  try {
    const names = await readdir(backupDirectory);
    return names.filter((name) => safeBackupFileName(name)).sort().reverse();
  } catch {
    return [];
  }
}

function logRestoreStderr(stderr: string | undefined) {
  if (stderr?.trim()) console.error("pg_restore stderr:", stderr);
}

export async function restoreBackup(databaseUrl: string, fileName: string): Promise<void> {
  const safe = safeBackupFileName(fileName);
  const restore = await findPgTool("pg_restore");
  if (!safe) throw new Error("Backup ဖိုင်အမည် မမှန်ပါ။");
  if (!restore) throw new Error("ဒီစက်မှာ pg_restore မရှိပါ။");
  const target = path.join(backupDirectory, safe);
  // Fails on a missing or unreadable dump before anything else happens.
  const dumpDatabase = await databaseNameFromCustomDump(target);
  if (dumpDatabase !== databaseNameFromUrl(databaseUrl)) {
    throw new Error(`Backup သည် "${dumpDatabase}" database မှဖြစ်ပြီး လက်ရှိ database နှင့် မကိုက်ပါ။`);
  }
  if (restoreState.running) throw new Error("Restore တစ်ခု လုပ်နေဆဲ ဖြစ်ပါသည်။");

  restoreState.running = true;
  try {
    // Safety dump of the current DB before destructive restore.
    await createBackup(databaseUrl, { prefix: "prerestore", keep: safe });

    const { prisma } = await import("./prisma.js");
    await prisma.$disconnect();
    try {
      const env = connectionEnv(databaseUrl);
      const result = await execFileAsync(
        restore,
        // --single-transaction: the whole restore commits, or the database stays as it was.
        ["--clean", "--if-exists", "--no-owner", "--no-privileges", "--single-transaction", "--dbname", env.PGDATABASE ?? "", target],
        {
          windowsHide: true,
          // Give up, and roll back, if another connection holds a lock for a minute.
          env: { ...env, PGOPTIONS: `${env.PGOPTIONS ?? ""} -c lock_timeout=60000`.trim() },
          encoding: "utf8",
          maxBuffer: 32 * 1024 * 1024,
        },
      );
      logRestoreStderr(result.stderr);
    } catch (error) {
      const err = error as { stderr?: string };
      logRestoreStderr(err.stderr);
      try {
        await prisma.$connect();
      } catch (reconnectError) {
        console.error("prisma reconnect after failed restore", reconnectError);
      }
      throw new Error("pg_restore မအောင်ပါ။ database ကို မပြောင်းလဲဘဲ ထားခဲ့ပါသည်။");
    }
    await prisma.$connect();
  } finally {
    restoreState.running = false;
  }
}
