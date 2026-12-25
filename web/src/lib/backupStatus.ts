/** UI-only freshness. ok under 24h, warn through 72h, danger after that or when there is no backup. */
export const BACKUP_FRESH_MS = 24 * 60 * 60 * 1000;
export const BACKUP_STALE_MS = 72 * 60 * 60 * 1000;

export type BackupTone = "ok" | "warn" | "danger";

const DUMP_STAMP = /^(?:backup|prerestore)_(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.dump$/;

export function backupAgeMs(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return null;
  return now - then;
}

export function backupTone(age: number | null): BackupTone {
  if (age == null || age > BACKUP_STALE_MS) return "danger";
  if (age < BACKUP_FRESH_MS) return "ok";
  return "warn";
}

/** UTC instant from a pg_dump filename, or null when the name does not match. */
export function backupFileInstant(name: string): string | null {
  const match = DUMP_STAMP.exec(name);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  return `${year}-${month}-${day}T${hour}:${minute}:${second}Z`;
}
