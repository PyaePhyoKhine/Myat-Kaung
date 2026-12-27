import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test(
  "backup and restore round-trip on the disposable database",
  {},
  async () => {
    assignDisposableDatabase();
    const { prisma } = await import("./prisma.js");
    const { backupDirectory, createBackup, databaseNameFromCustomDump, findPgTool, restoreBackup } = await import("./backup.js");
    const dump = await findPgTool("pg_dump");
    const restore = await findPgTool("pg_restore");
    if (!dump || !restore) {
      await prisma.$disconnect();
      return;
    }
    let file = "";
    const prerestoreBefore = new Set(
      (await readdir(backupDirectory).catch(() => [] as string[])).filter((name) => name.startsWith("prerestore_")),
    );
    const manifestPath = path.join(backupDirectory, "manifest.json");
    const priorManifest = await readFile(manifestPath).catch(() => null);
    const priorSetting = await prisma.shopSetting.findUnique({ where: { id: "shop" } });
    try {
      await prisma.shopSetting.upsert({
        where: { id: "shop" },
        create: { id: "shop", overdueAfterDays: 7 },
        update: { overdueAfterDays: 7 },
      });
      const created = await createBackup(url);
      file = created.file;
      assert.equal(await databaseNameFromCustomDump(path.join(backupDirectory, file)), "myat_kaung_test");
      await prisma.shopSetting.update({ where: { id: "shop" }, data: { overdueAfterDays: 99 } });
      // A table the dump does not know about makes pg_restore fail part-way through.
      await prisma.$executeRawUnsafe("CREATE TABLE restore_blocker (supplier_id text REFERENCES suppliers(id))");
      await assert.rejects(restoreBackup(url, file), /pg_restore/);
      const unchanged = await prisma.shopSetting.findUnique({ where: { id: "shop" } });
      assert.equal(unchanged?.overdueAfterDays, 99, "a failed restore must leave the database as it was");
      await prisma.$executeRawUnsafe("DROP TABLE restore_blocker");
      await restoreBackup(url, file);
      const row = await prisma.shopSetting.findUnique({ where: { id: "shop" } });
      assert.equal(row?.overdueAfterDays, 7);
      const prerestoreAfter = (await readdir(backupDirectory)).filter((name) => name.startsWith("prerestore_"));
      assert.ok(prerestoreAfter.some((name) => !prerestoreBefore.has(name)), "restore should create a prerestore_ dump first");
    } finally {
      await prisma.$executeRawUnsafe("DROP TABLE IF EXISTS restore_blocker");
      if (priorSetting) {
        await prisma.shopSetting.update({
          where: { id: "shop" },
          data: {
            overdueAfterDays: priorSetting.overdueAfterDays,
            requireExpenseReceipt: priorSetting.requireExpenseReceipt,
            updatedAt: priorSetting.updatedAt,
          },
        });
      } else {
        await prisma.shopSetting.deleteMany({ where: { id: "shop" } });
      }
      if (file) await rm(path.join(backupDirectory, file), { force: true });
      for (const name of await readdir(backupDirectory).catch(() => [] as string[])) {
        if (name.startsWith("prerestore_") && !prerestoreBefore.has(name)) {
          await rm(path.join(backupDirectory, name), { force: true });
        }
      }
      if (priorManifest) await writeFile(manifestPath, priorManifest);
      else await rm(manifestPath, { force: true });
      await prisma.$disconnect();
    }
  },
);
