import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import express from "express";
import bcrypt from "bcryptjs";
import { access, copyFile, readFile, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

function dumpName(date: Date): string {
  return `backup_${date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z")}.dump`;
}

test(
  "accounting sync requires admin, preview, a single-use confirmation, and a fresh backup",
  { timeout: 600_000 },
  async () => {
    assignDisposableDatabase();
    process.env.JWT_SECRET = process.env.JWT_SECRET || "disposable-sync-guard-secret";
    const { prisma, connectedDatabaseUrl } = await import("./prisma.js");
    const { backupDirectory, createBackup, findPgTool } = await import("./backup.js");
    const { issueSyncConfirmation, resetSyncConfirmationClock, setSyncConfirmationClock, clearSyncConfirmations } = await import(
      "./syncConfirmation.js"
    );
    const authRoutes = (await import("../routes/auth.js")).default;
    const accountingRoutes = (await import("../routes/accounting.js")).default;

    const connected = new URL(connectedDatabaseUrl());
    assert.equal(connected.hostname === "localhost" || connected.hostname === "127.0.0.1", true);
    assert.equal(decodeURIComponent(connected.pathname.replace(/^\//, "")), "myat_kaung_test");
    const current = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
    assert.equal(current[0]?.name, "myat_kaung_test");

    const app = express();
    app.use(express.json());
    app.use("/api/auth", authRoutes);
    app.use("/api/accounting", accountingRoutes);
    const server: Server = await new Promise((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const stamp = `sync-${Date.now()}`;
    const password = "correct-horse";
    const createdFiles: string[] = [];
    const manifestPath = path.join(backupDirectory, "manifest.json");
    const priorManifest = await readFile(manifestPath).catch(() => null);
    const productionDump = path.join(backupDirectory, "backup_20261127T223644Z.dump");
    const hadProductionDump = await access(productionDump).then(() => true, () => false);
    let supplierId = "";
    let purchaseId = "";
    let createdLocationId = "";

    async function call(pathName: string, options: { method?: string; token?: string; body?: unknown } = {}) {
      const response = await fetch(`${base}${pathName}`, {
        method: options.method ?? "GET",
        headers: {
          "content-type": "application/json",
          ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      });
      const text = await response.text();
      return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
    }

    async function accountingSignature(): Promise<string> {
      const journals = await prisma.journalEntry.findMany({
        select: { id: true, sourceType: true, sourceId: true, memo: true },
        orderBy: { id: "asc" },
      });
      const layers = await prisma.inventoryCostLayer.findMany({
        select: { id: true, qtyRemaining: true, costRemaining: true },
        orderBy: { id: "asc" },
      });
      const allocations = await prisma.inventoryCostAllocation.count();
      return JSON.stringify({
        journals,
        allocations,
        layers: layers.map((layer) => `${layer.id}|${layer.qtyRemaining.toString()}|${layer.costRemaining.toString()}`),
      });
    }

    async function addBrokenReturn() {
      await prisma.purchaseReturn.create({
        data: {
          purchaseId,
          returnDate: new Date("2099-12-31T00:00:00.000Z"),
          sequence: 1,
          reason: "sync-guard-test",
          locationId: createdLocationId || (await prisma.inventoryLocation.findFirstOrThrow({ select: { id: true } })).id,
          totalAmount: "10.00",
          refundAmount: "0.00",
          apReduction: "0.00",
        },
      });
    }

    try {
      const dumpTool = await findPgTool("pg_dump");
      const restoreTool = await findPgTool("pg_restore");
      assert.ok(dumpTool, "pg_dump is required to verify backup protection");
      assert.ok(restoreTool, "pg_restore is required to verify backup protection");

      const passwordHash = await bcrypt.hash(password, 10);
      const admin = await prisma.user.create({
        data: { email: `${stamp}-admin@example.com`, passwordHash, name: "Sync Admin", role: "ADMIN" },
      });
      const entry = await prisma.user.create({
        data: { email: `${stamp}-entry@example.com`, passwordHash, name: "Sync Entry", role: "ENTRY" },
      });
      const adminLogin = await call("/api/auth/login", {
        method: "POST",
        body: { email: admin.email, password },
      });
      const entryLogin = await call("/api/auth/login", {
        method: "POST",
        body: { email: entry.email, password },
      });
      assert.equal(adminLogin.status, 200);
      assert.equal(entryLogin.status, 200);
      const adminToken = String(adminLogin.body.token);
      const entryToken = String(entryLogin.body.token);

      const location = await prisma.inventoryLocation.findFirst({ select: { id: true } });
      const locationId = location?.id ?? "loc_sync_guard";
      if (!location) {
        await prisma.inventoryLocation.create({
          data: { id: locationId, code: `SG${stamp.slice(-6)}`, name: "Sync guard", kind: "SHOP" },
        });
        createdLocationId = locationId;
      }
      const supplier = await prisma.supplier.create({ data: { name: `sync-guard-${stamp}` } });
      supplierId = supplier.id;
      const purchase = await prisma.purchaseTransaction.create({
        data: {
          supplierId,
          purchaseDate: new Date("2099-12-31T00:00:00.000Z"),
          sequence: 1,
          totalAmount: "0",
          locationId,
        },
      });
      purchaseId = purchase.id;

      const unauthPreview = await call("/api/accounting/sync/preview", { method: "POST" });
      const unauthSync = await call("/api/accounting/sync", { method: "POST", body: {} });
      assert.equal(unauthPreview.status, 401);
      assert.equal(unauthSync.status, 401);

      const beforeDenied = await accountingSignature();
      const auditsBeforeDenied = await prisma.auditLog.count();
      const entryPreview = await call("/api/accounting/sync/preview", { method: "POST", token: entryToken });
      const entrySync = await call("/api/accounting/sync", {
        method: "POST",
        token: entryToken,
        body: { confirm: "SYNC", confirmationId: "00000000-0000-0000-0000-000000000000", backupFile: "backup_20261201T000000Z.dump" },
      });
      assert.equal(entryPreview.status, 403);
      assert.equal(entrySync.status, 403);
      assert.equal(await accountingSignature(), beforeDenied);
      assert.equal(await prisma.auditLog.count(), auditsBeforeDenied);

      const bare = await call("/api/accounting/sync", { method: "POST", token: adminToken, body: {} });
      assert.equal(bare.status, 400);
      assert.equal(await accountingSignature(), beforeDenied);
      assert.equal(await prisma.auditLog.count(), auditsBeforeDenied);

      await addBrokenReturn();
      const beforeInconsistent = await accountingSignature();
      const inconsistent = await call("/api/accounting/sync/preview", { method: "POST", token: adminToken });
      assert.equal(inconsistent.status, 200);
      assert.equal(inconsistent.body.ok, false);
      assert.equal(inconsistent.body.confirmation, null);
      const inconsistentPreview = inconsistent.body.preview as { inconsistencies?: string[] };
      assert.ok(inconsistentPreview.inconsistencies?.some((item) => item.includes("မကိုက်")));
      assert.equal(await accountingSignature(), beforeInconsistent);
      assert.equal(await prisma.auditLog.count(), auditsBeforeDenied);
      await prisma.purchaseReturn.deleteMany({ where: { reason: "sync-guard-test" } });

      const beforePreview = await accountingSignature();
      const preview = await call("/api/accounting/sync/preview", { method: "POST", token: adminToken });
      assert.equal(preview.status, 200);
      assert.equal(preview.body.ok, true);
      const previewBody = preview.body.preview as {
        description: string;
        fifoLayersDeleted: number;
        fifoLayersRecreated: number;
        journalsCreated: number;
        journalsModified: number;
        journalsDeleted: number;
        purchaseReturnsAffected: number;
        historicalPurchaseReturnsRewritten: number;
        executable: boolean;
      };
      const confirmation = preview.body.confirmation as { id: string; confirmText: string };
      assert.equal(previewBody.executable, true);
      assert.equal(typeof previewBody.fifoLayersDeleted, "number");
      assert.equal(typeof previewBody.fifoLayersRecreated, "number");
      assert.equal(typeof previewBody.journalsCreated, "number");
      assert.equal(typeof previewBody.journalsModified, "number");
      assert.equal(typeof previewBody.journalsDeleted, "number");
      assert.equal(typeof previewBody.purchaseReturnsAffected, "number");
      assert.equal(typeof previewBody.historicalPurchaseReturnsRewritten, "number");
      assert.match(previewBody.description, /FIFO/);
      assert.match(String((preview.body.preview as { fingerprint?: string }).fingerprint), /^[a-f0-9]{64}$/);
      assert.equal(confirmation.confirmText, "SYNC");
      assert.equal(await accountingSignature(), beforePreview);
      assert.equal(await prisma.auditLog.count(), auditsBeforeDenied);

      const created = await createBackup(connectedDatabaseUrl());
      createdFiles.push(created.file);
      assert.equal(await accountingSignature(), beforePreview);

      const synced = await call("/api/accounting/sync", {
        method: "POST",
        token: adminToken,
        body: { confirm: "SYNC", confirmationId: confirmation.id, backupFile: created.file },
      });
      assert.equal(synced.status, 200);
      assert.equal(synced.body.ok, true);
      const successAudit = await prisma.auditLog.findFirst({
        where: { userId: admin.id, resource: "accounting_sync", resourceId: confirmation.id },
        orderBy: { createdAt: "desc" },
      });
      assert.ok(successAudit?.details);
      const successDetails = JSON.parse(successAudit.details) as {
        result: string;
        confirm: string;
        backupFile: string;
        database: string;
        adminUserId: string;
        preview: { fifoLayersDeleted: number };
      };
      assert.equal(successDetails.result, "ok");
      assert.equal(successDetails.confirm, "SYNC");
      assert.equal(successDetails.backupFile, created.file);
      assert.equal(successDetails.database, "myat_kaung_test");
      assert.equal(successDetails.adminUserId, admin.id);
      assert.equal(typeof successDetails.preview.fifoLayersDeleted, "number");
      assert.doesNotMatch(successAudit.details, /postgres(ql)?:\/\//i);
      assert.doesNotMatch(successAudit.details, /PGPASSWORD|password/i);
      const afterSuccess = await accountingSignature();

      const repeated = await call("/api/accounting/sync", {
        method: "POST",
        token: adminToken,
        body: { confirm: "SYNC", confirmationId: confirmation.id, backupFile: created.file },
      });
      assert.equal(repeated.status, 409);
      assert.equal(await accountingSignature(), afterSuccess);
      const successCount = await prisma.auditLog.count({
        where: { resource: "accounting_sync", resourceId: confirmation.id, details: { contains: '"result":"ok"' } },
      });
      assert.equal(successCount, 1);

      async function reject(backupFile: string, confirmationId = issueSyncConfirmation(admin.id, preview.body.preview as never).id) {
        const response = await call("/api/accounting/sync", {
          method: "POST",
          token: adminToken,
          body: { confirm: "SYNC", confirmationId, backupFile },
        });
        assert.notEqual(response.status, 200);
        assert.equal(await accountingSignature(), afterSuccess);
        const audit = await prisma.auditLog.findFirst({
          where: { resource: "accounting_sync", resourceId: confirmationId },
          orderBy: { createdAt: "desc" },
        });
        assert.ok(audit?.details);
        assert.doesNotMatch(audit.details, /postgres(ql)?:\/\//i);
        assert.doesNotMatch(audit.details, /PGPASSWORD|password/i);
        return response;
      }

      const missing = await reject(dumpName(new Date(Date.now() - 3 * 60 * 1000)));
      assert.equal(missing.status, 400);
      assert.match(String(missing.body.error), /မရှိပါ/);

      const invalidName = dumpName(new Date(Date.now() - 2 * 60 * 1000));
      await writeFile(path.join(backupDirectory, invalidName), Buffer.from("not-a-dump"));
      createdFiles.push(invalidName);
      const invalid = await reject(invalidName);
      assert.equal(invalid.status, 400);
      assert.match(String(invalid.body.error), /မမှန်ပါ/);

      const wrongName = dumpName(new Date(Date.now() - 60 * 1000));
      const dumped = await readFile(path.join(backupDirectory, created.file));
      const marker = Buffer.from("myat_kaung_test");
      const markerAt = dumped.indexOf(marker);
      assert.ok(markerAt >= 0);
      const wrongBytes = Buffer.from(dumped);
      wrongBytes.set(Buffer.from("myat_kaung_xxxx"), markerAt);
      await writeFile(path.join(backupDirectory, wrongName), wrongBytes);
      createdFiles.push(wrongName);
      const wrong = await reject(wrongName);
      assert.equal(wrong.status, 400);
      assert.match(String(wrong.body.error), /မကိုက်ပါ/);

      const staleName = "backup_20200101T000000Z.dump";
      await copyFile(path.join(backupDirectory, created.file), path.join(backupDirectory, staleName));
      createdFiles.push(staleName);
      const stale = await reject(staleName);
      assert.equal(stale.status, 400);
      assert.match(String(stale.body.error), /အသစ်မဟုတ်ပါ/);

      const renamed = dumpName(new Date(Date.now() - 30 * 1000));
      const renamedPath = path.join(backupDirectory, renamed);
      await copyFile(path.join(backupDirectory, created.file), renamedPath);
      createdFiles.push(renamed);
      const oldTime = new Date("2020-01-01T00:00:00.000Z");
      await utimes(renamedPath, oldTime, oldTime);
      const oldFileTime = await reject(renamed);
      assert.equal(oldFileTime.status, 400);
      assert.match(String(oldFileTime.body.error), /အသစ်မဟုတ်ပါ/);

      const expired = issueSyncConfirmation(admin.id, preview.body.preview as never);
      setSyncConfirmationClock(() => Date.now() + 11 * 60 * 1000);
      const expiredResponse = await reject(created.file, expired.id);
      resetSyncConfirmationClock();
      assert.equal(expiredResponse.status, 409);
      assert.match(String(expiredResponse.body.error), /သက်တမ်းကုန်/);

      const stalePreview = {
        ...(preview.body.preview as Record<string, unknown>),
        fingerprint: "0".repeat(64),
      };
      const mismatchToken = issueSyncConfirmation(admin.id, stalePreview as never);
      const mismatched = await call("/api/accounting/sync", {
        method: "POST",
        token: adminToken,
        body: { confirm: "SYNC", confirmationId: mismatchToken.id, backupFile: created.file },
      });
      assert.equal(mismatched.status, 409);
      assert.match(String(mismatched.body.error), /ပြောင်းသွား/);
      assert.equal(await accountingSignature(), afterSuccess);

      await addBrokenReturn();
      const beforeFailure = await accountingSignature();
      const failureToken = issueSyncConfirmation(admin.id, preview.body.preview as never);
      const failed = await call("/api/accounting/sync", {
        method: "POST",
        token: adminToken,
        body: { confirm: "SYNC", confirmationId: failureToken.id, backupFile: created.file },
      });
      assert.notEqual(failed.status, 200);
      assert.equal(await accountingSignature(), beforeFailure);
      const failureAudit = await prisma.auditLog.findFirst({
        where: { resource: "accounting_sync", resourceId: failureToken.id },
        orderBy: { createdAt: "desc" },
      });
      assert.ok(failureAudit?.details);
      const failureDetails = JSON.parse(failureAudit.details) as { result: string; reason?: string; adminUserId: string };
      assert.equal(failureDetails.result, "failed");
      assert.equal(failureDetails.adminUserId, admin.id);
      assert.ok(failureDetails.reason);
      assert.doesNotMatch(failureAudit.details, /postgres(ql)?:\/\//i);
      assert.doesNotMatch(failureAudit.details, /PGPASSWORD|password/i);
      const failedAgain = await call("/api/accounting/sync", {
        method: "POST",
        token: adminToken,
        body: { confirm: "SYNC", confirmationId: failureToken.id, backupFile: created.file },
      });
      assert.equal(failedAgain.status, 409);
      assert.equal(await accountingSignature(), beforeFailure);
    } finally {
      resetSyncConfirmationClock();
      clearSyncConfirmations();
      await prisma.purchaseReturn.deleteMany({ where: { reason: "sync-guard-test" } }).catch(() => undefined);
      if (purchaseId) await prisma.purchaseTransaction.deleteMany({ where: { id: purchaseId } }).catch(() => undefined);
      if (supplierId) await prisma.supplier.deleteMany({ where: { id: supplierId } }).catch(() => undefined);
      if (createdLocationId) await prisma.inventoryLocation.deleteMany({ where: { id: createdLocationId } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { email: { in: [`${stamp}-admin@example.com`, `${stamp}-entry@example.com`] } } }).catch(() => undefined);
      for (const file of createdFiles) await rm(path.join(backupDirectory, file), { force: true });
      if (priorManifest) await writeFile(manifestPath, priorManifest);
      else await rm(manifestPath, { force: true });
      if (hadProductionDump) await access(productionDump);
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
      await prisma.$disconnect();
    }
  },
);
