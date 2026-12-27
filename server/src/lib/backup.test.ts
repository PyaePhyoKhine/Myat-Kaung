import assert from "node:assert/strict";
import test from "node:test";
import {
  BACKUP_MAX_AGE_MS,
  backupCreatedAt,
  backupKeepLimit,
  databaseNameFromRestoreList,
  enforceBackupRetention,
  safeBackupFileName,
} from "./backup.js";
import { mkdtemp, writeFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

test("backup file names stay inside the private backup folder", () => {
  assert.equal(safeBackupFileName("backup_20261127T120000Z.dump"), "backup_20261127T120000Z.dump");
  assert.equal(safeBackupFileName("prerestore_20261127T120000Z.dump"), "prerestore_20261127T120000Z.dump");
  assert.equal(safeBackupFileName("../.env"), null);
  assert.equal(safeBackupFileName("backup_20261127T120000Z.sql"), null);
  assert.equal(safeBackupFileName("backup_20261127T120000Z.dump/../../x"), null);
  assert.equal(safeBackupFileName("other_20261127T120000Z.dump"), null);
});

test("pg_restore --list header yields the database name", () => {
  const list = `;
; Archive created at 2026-12-03 17:32:56 UTC
;     dbname: myat_kaung_test
;     TOC Entries: 236
;     Compression: gzip
;
`;
  assert.equal(databaseNameFromRestoreList(list), "myat_kaung_test");
  assert.throws(() => databaseNameFromRestoreList("; no db here\n"), /database အမည် မဖတ်နိုင်ပါ/);
});

test("backup freshness treats a day-old file as expired", () => {
  const fresh = backupCreatedAt("backup_20261201T120000Z.dump");
  assert.ok(fresh);
  assert.ok(Math.abs(fresh.getTime() - Date.UTC(2026, 11, 1, 12, 0, 0)) < 1000);
  const prerestore = backupCreatedAt("prerestore_20261201T120000Z.dump");
  assert.ok(prerestore);
  const old = backupCreatedAt("backup_20200101T000000Z.dump");
  assert.ok(old);
  assert.ok(Date.now() - old.getTime() > BACKUP_MAX_AGE_MS);
});

test("backup retention deletes oldest backup_ and prerestore_ separately", async () => {
  const prior = process.env.BACKUP_KEEP;
  process.env.BACKUP_KEEP = "2";
  assert.equal(backupKeepLimit(), 2);
  const dir = await mkdtemp(path.join(os.tmpdir(), "mk-backup-keep-"));
  try {
    for (const name of [
      "backup_20260101T000001Z.dump",
      "backup_20260101T000002Z.dump",
      "backup_20260101T000003Z.dump",
      "prerestore_20260101T000001Z.dump",
      "prerestore_20260101T000002Z.dump",
      "prerestore_20260101T000003Z.dump",
      "manifest.json",
    ]) {
      await writeFile(path.join(dir, name), "x");
    }
    await enforceBackupRetention(dir);
    const left = new Set(await readdir(dir));
    assert.equal(left.has("backup_20260101T000001Z.dump"), false);
    assert.equal(left.has("backup_20260101T000002Z.dump"), true);
    assert.equal(left.has("backup_20260101T000003Z.dump"), true);
    assert.equal(left.has("prerestore_20260101T000001Z.dump"), false);
    assert.equal(left.has("prerestore_20260101T000002Z.dump"), true);
    assert.equal(left.has("prerestore_20260101T000003Z.dump"), true);
    assert.equal(left.has("manifest.json"), true);

    // The file being restored survives even when it is the oldest one.
    process.env.BACKUP_KEEP = "1";
    await enforceBackupRetention(dir, "prerestore_20260101T000002Z.dump");
    const kept = new Set(await readdir(dir));
    assert.equal(kept.has("prerestore_20260101T000002Z.dump"), true);
    assert.equal(kept.has("prerestore_20260101T000003Z.dump"), false);
  } finally {
    if (prior === undefined) delete process.env.BACKUP_KEEP;
    else process.env.BACKUP_KEEP = prior;
    await rm(dir, { recursive: true, force: true });
  }
});
