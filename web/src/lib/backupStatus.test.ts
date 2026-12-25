import { expect, test } from "vitest";
import { BACKUP_FRESH_MS, BACKUP_STALE_MS, backupAgeMs, backupFileInstant, backupTone } from "./backupStatus";

test("backupFileInstant reads backup and prerestore dump stamps and rejects other names", () => {
  expect(backupFileInstant("backup_20261210T013045Z.dump")).toBe("2026-12-10T01:30:45Z");
  expect(backupFileInstant("prerestore_20260101T000000Z.dump")).toBe("2026-01-01T00:00:00Z");
  expect(backupFileInstant("backup_myat_kaung.dump")).toBeNull();
  expect(backupFileInstant("backup_20261210T013045Z.sql")).toBeNull();
  expect(backupFileInstant("backup_2026-12-10.dump")).toBeNull();
});

test("backupTone uses 24h and 72h thresholds, and a missing backup is danger", () => {
  expect(backupTone(null)).toBe("danger");
  expect(backupTone(0)).toBe("ok");
  expect(backupTone(BACKUP_FRESH_MS - 1)).toBe("ok");
  expect(backupTone(BACKUP_FRESH_MS)).toBe("warn");
  expect(backupTone(BACKUP_STALE_MS)).toBe("warn");
  expect(backupTone(BACKUP_STALE_MS + 1)).toBe("danger");
});

test("backupAgeMs returns elapsed milliseconds and null for a missing or invalid time", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  expect(backupAgeMs(null, now)).toBeNull();
  expect(backupAgeMs("not-a-date", now)).toBeNull();
  expect(backupAgeMs("2026-12-10T11:00:00Z", now)).toBe(60 * 60 * 1000);
});
