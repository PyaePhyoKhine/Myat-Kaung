import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import express from "express";
import bcrypt from "bcryptjs";
import { mkdtemp, readdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import type { Request } from "express";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const otherJpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0xd9]);

test(
  "receipt storage survives crashes and recovery does not duplicate vouchers",
  { timeout: 180_000 },
  async () => {
    assignDisposableDatabase();
    process.env.JWT_SECRET = process.env.JWT_SECRET || "disposable-receipt-secret";
    const { prisma, connectedDatabaseUrl } = await import("./prisma.js");
    const { createExpenseWithReceipts, inspectReceiptStorage, recoverExpenseReceipt, ReceiptCrash } = await import("./expenseReceipt.js");
    const { isSafeReceiptStoredName, receiptFinalDirectory, receiptStagingDirectory } = await import("./receiptFile.js");
    const { removeJournal } = await import("./accounting.js");
    const authRoutes = (await import("../routes/auth.js")).default;
    const cashRoutes = (await import("../routes/cash.js")).default;

    const connected = new URL(connectedDatabaseUrl());
    assert.equal(connected.hostname === "localhost" || connected.hostname === "127.0.0.1", true);
    assert.equal(decodeURIComponent(connected.pathname.replace(/^\//, "")), "myat_kaung_test");
    const current = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
    assert.equal(current[0]?.name, "myat_kaung_test");

    const stamp = `receipt-${Date.now()}`;
    const password = "correct-horse";
    const root = await mkdtemp(path.join(os.tmpdir(), "mk-receipt-recovery-"));
    const passwordHash = await bcrypt.hash(password, 10);
    const admin = await prisma.user.create({
      data: { email: `${stamp}-admin@example.com`, passwordHash, name: "Receipt Admin", role: "ADMIN" },
    });
    const entry = await prisma.user.create({
      data: { email: `${stamp}-entry@example.com`, passwordHash, name: "Receipt Entry", role: "ENTRY" },
    });
    const account = await prisma.account.findFirst({
      where: { type: "EXPENSE", systemRole: null, active: true },
      select: { id: true },
    });
    const money = await prisma.moneyAccount.findFirst({ where: { active: true }, select: { id: true } });
    assert.ok(account, "an expense account is required in myat_kaung_test");
    assert.ok(money, "a money account is required in myat_kaung_test");
    const req = { auth: { sub: admin.id } } as unknown as Request;

    function payload(note: string, receipts?: Array<{ fileName: string; mimeType: string; dataBase64: string }>) {
      return {
        expenseDate: "2026-12-01",
        accountId: account!.id,
        moneyAccountId: money!.id,
        amount: "6.50",
        note: `${stamp}-${note}`,
        receipts: receipts ?? [{ fileName: "receipt.jpg", mimeType: "image/jpeg", dataBase64: jpeg.toString("base64") }],
      };
    }

    function crashed(error: unknown): boolean {
      let current: unknown = error;
      for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
        if (current instanceof ReceiptCrash) return true;
        current = current.cause;
      }
      return false;
    }

    async function expenseBy(note: string) {
      return prisma.expenseVoucher.findFirst({
        where: { note: `${stamp}-${note}` },
        include: { receipts: true },
      });
    }

    async function journalCount(expenseId: string) {
      return prisma.journalEntry.count({ where: { sourceType: "EXPENSE", sourceId: expenseId } });
    }

    const app = express();
    app.use(express.json({ limit: "2mb" }));
    app.use("/api/auth", authRoutes);
    app.use("/api/cash", cashRoutes);
    const server: Server = await new Promise((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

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
      return { status: response.status, body: text ? JSON.parse(text) as Record<string, unknown> : {} };
    }

    try {
      const blocker = path.join(root, "not-a-directory");
      await writeFile(blocker, "blocked");
      await assert.rejects(() => createExpenseWithReceipts(req, payload("stage-fail"), {
        stagingDir: blocker,
        finalDir: path.join(root, "unused-final"),
      }));
      assert.equal(await prisma.expenseVoucher.count({ where: { note: `${stamp}-stage-fail` } }), 0);

      await assert.rejects(() => createExpenseWithReceipts(req, payload("invalid", [{
        fileName: "note.txt",
        mimeType: "text/plain",
        dataBase64: Buffer.from("hello").toString("base64"),
      }]), {
        stagingDir: path.join(root, "invalid-stage"),
        finalDir: path.join(root, "invalid-final"),
      }));
      assert.equal(await prisma.expenseVoucher.count({ where: { note: `${stamp}-invalid` } }), 0);

      const rollbackStage = path.join(root, "rollback-stage");
      const rollbackFinal = path.join(root, "rollback-final");
      await assert.rejects(
        () => createExpenseWithReceipts(req, payload("rollback"), { crashAt: "before-commit", stagingDir: rollbackStage, finalDir: rollbackFinal }),
        crashed,
      );
      assert.equal(await prisma.expenseVoucher.count({ where: { note: `${stamp}-rollback` } }), 0);
      const rollbackNames = await readdir(rollbackStage);
      assert.equal(rollbackNames.length, 1);
      const rollbackReport = await inspectReceiptStorage({ stagingDir: rollbackStage, finalDir: rollbackFinal });
      assert.equal(rollbackReport.orphanStaging.some((file) => file.storedName === rollbackNames[0]), true);
      assert.deepEqual(await readdir(rollbackStage), rollbackNames);

      const pendingStage = path.join(root, "pending-stage");
      const pendingFinal = path.join(root, "pending-final");
      await assert.rejects(
        () => createExpenseWithReceipts(req, payload("pending"), { crashAt: "after-commit", stagingDir: pendingStage, finalDir: pendingFinal }),
        crashed,
      );
      const pending = await expenseBy("pending");
      assert.ok(pending);
      assert.equal(pending.receipts.length, 1);
      assert.equal(pending.receipts[0]?.status, "PENDING");
      assert.equal(await journalCount(pending.id), 1);
      const pendingReport = await inspectReceiptStorage({ stagingDir: pendingStage, finalDir: pendingFinal });
      assert.equal(pendingReport.pending.some((row) => row.id === pending.receipts[0]?.id), true);
      const [firstRecover, secondRecover] = await Promise.all([
        recoverExpenseReceipt(pending.receipts[0]!.id, admin.id, { stagingDir: pendingStage, finalDir: pendingFinal }),
        recoverExpenseReceipt(pending.receipts[0]!.id, admin.id, { stagingDir: pendingStage, finalDir: pendingFinal }),
      ]);
      const actions = [firstRecover.action, secondRecover.action].sort();
      assert.deepEqual(actions, ["moved", "unchanged"]);
      assert.equal(await journalCount(pending.id), 1);
      assert.equal(await prisma.expenseVoucher.count({ where: { id: pending.id } }), 1);
      assert.equal(await prisma.expenseReceipt.count({ where: { expenseId: pending.id } }), 1);
      assert.equal((await readFile(path.join(pendingFinal, pending.receipts[0]!.storedName))).equals(jpeg), true);
      const repeated = await recoverExpenseReceipt(pending.receipts[0]!.id, admin.id, { stagingDir: pendingStage, finalDir: pendingFinal });
      assert.equal(repeated.action, "unchanged");
      assert.equal(repeated.status, "READY");
      assert.equal(await journalCount(pending.id), 1);

      const renamedStage = path.join(root, "renamed-stage");
      const renamedFinal = path.join(root, "renamed-final");
      await assert.rejects(
        () => createExpenseWithReceipts(req, payload("renamed"), { crashAt: "after-rename", stagingDir: renamedStage, finalDir: renamedFinal }),
        crashed,
      );
      const renamed = await expenseBy("renamed");
      assert.ok(renamed);
      assert.equal(renamed.receipts[0]?.status, "PENDING");
      assert.equal((await readFile(path.join(renamedFinal, renamed.receipts[0]!.storedName))).equals(jpeg), true);
      const renamedReport = await inspectReceiptStorage({ stagingDir: renamedStage, finalDir: renamedFinal });
      assert.equal(renamedReport.finalNotReady.some((row) => row.id === renamed.receipts[0]?.id), true);
      const marked = await recoverExpenseReceipt(renamed.receipts[0]!.id, admin.id, { stagingDir: renamedStage, finalDir: renamedFinal });
      assert.equal(marked.action, "marked-ready");
      assert.equal(await journalCount(renamed.id), 1);
      assert.equal((await readdir(renamedFinal)).filter((name) => name === renamed.receipts[0]?.storedName).length, 1);

      await assert.rejects(
        () => createExpenseWithReceipts(req, payload("before-ready"), { crashAt: "before-ready", stagingDir: path.join(root, "before-ready-stage"), finalDir: path.join(root, "before-ready-final") }),
        crashed,
      );
      const beforeReady = await expenseBy("before-ready");
      assert.equal(beforeReady?.receipts[0]?.status, "PENDING");
      assert.equal(await journalCount(beforeReady!.id), 1);

      const badFinal = path.join(root, "bad-final");
      await writeFile(badFinal, "not a directory");
      const renameFailed = await createExpenseWithReceipts(req, payload("rename-fail"), {
        stagingDir: path.join(root, "rename-stage"),
        finalDir: badFinal,
      });
      const renameRow = await prisma.expenseReceipt.findFirstOrThrow({ where: { expenseId: renameFailed.id } });
      assert.equal(renameRow.status, "PENDING");
      const renameRecovered = await recoverExpenseReceipt(renameRow.id, admin.id, {
        stagingDir: path.join(root, "rename-stage"),
        finalDir: path.join(root, "rename-final"),
      });
      assert.equal(renameRecovered.action, "moved");
      assert.equal(await journalCount(renameFailed.id), 1);

      const mismatchStage = path.join(root, "mismatch-stage");
      const mismatchFinal = path.join(root, "mismatch-final");
      await assert.rejects(
        () => createExpenseWithReceipts(req, payload("mismatch"), { crashAt: "after-commit", stagingDir: mismatchStage, finalDir: mismatchFinal }),
        crashed,
      );
      const mismatch = await expenseBy("mismatch");
      assert.ok(mismatch);
      await writeFile(path.join(mismatchStage, mismatch.receipts[0]!.storedName), otherJpeg);
      const mismatchReport = await inspectReceiptStorage({ stagingDir: mismatchStage, finalDir: mismatchFinal });
      assert.equal(mismatchReport.corrupted.some((row) => row.id === mismatch.receipts[0]?.id), true);
      const mismatchResult = await recoverExpenseReceipt(mismatch.receipts[0]!.id, admin.id, { stagingDir: mismatchStage, finalDir: mismatchFinal });
      assert.equal(mismatchResult.action, "checksum-mismatch");
      assert.equal((await prisma.expenseReceipt.findUniqueOrThrow({ where: { id: mismatch.receipts[0]!.id } })).status, "PENDING");
      assert.equal(await journalCount(mismatch.id), 1);
      await assert.rejects(readdir(mismatchFinal));

      const missingStage = path.join(root, "missing-stage");
      const missingFinal = path.join(root, "missing-final");
      await assert.rejects(
        () => createExpenseWithReceipts(req, payload("missing"), { crashAt: "after-commit", stagingDir: missingStage, finalDir: missingFinal }),
        crashed,
      );
      const missing = await expenseBy("missing");
      assert.ok(missing);
      await unlink(path.join(missingStage, missing.receipts[0]!.storedName));
      const missingReport = await inspectReceiptStorage({ stagingDir: missingStage, finalDir: missingFinal });
      assert.equal(missingReport.missing.some((row) => row.id === missing.receipts[0]?.id), true);
      const missingResult = await recoverExpenseReceipt(missing.receipts[0]!.id, admin.id, { stagingDir: missingStage, finalDir: missingFinal });
      assert.equal(missingResult.action, "marked-missing");
      assert.equal(await prisma.expenseVoucher.count({ where: { id: missing.id } }), 1);
      assert.equal(await journalCount(missing.id), 1);

      const saved = await createExpenseWithReceipts(req, payload("saved"), {
        stagingDir: path.join(root, "saved-stage"),
        finalDir: path.join(root, "saved-final"),
      });
      const savedReceipt = await prisma.expenseReceipt.findFirstOrThrow({ where: { expenseId: saved.id } });
      assert.equal(savedReceipt.status, "READY");
      assert.equal(savedReceipt.sha256?.length, 64);
      assert.equal((await readFile(path.join(root, "saved-final", savedReceipt.storedName))).equals(jpeg), true);
      const lines = await prisma.journalLine.findMany({
        where: { entry: { sourceType: "EXPENSE", sourceId: saved.id } },
      });
      const debit = lines.reduce((sum, line) => sum + Number(line.debit), 0);
      const credit = lines.reduce((sum, line) => sum + Number(line.credit), 0);
      assert.equal(debit.toFixed(2), "6.50");
      assert.equal(credit.toFixed(2), "6.50");

      const adminLogin = await call("/api/auth/login", { method: "POST", body: { email: admin.email, password } });
      const entryLogin = await call("/api/auth/login", { method: "POST", body: { email: entry.email, password } });
      assert.equal(adminLogin.status, 200);
      assert.equal(entryLogin.status, 200);
      const adminToken = String(adminLogin.body.token);
      const entryToken = String(entryLogin.body.token);
      const unauth = await call("/api/cash/receipt-recovery");
      assert.equal(unauth.status, 401);
      const denied = await call("/api/cash/receipt-recovery", { token: entryToken });
      assert.equal(denied.status, 403);

      const httpSaved = await call("/api/cash/expenses", {
        method: "POST",
        token: adminToken,
        body: payload("http"),
      });
      assert.equal(httpSaved.status, 201);
      const httpExpense = await expenseBy("http");
      assert.ok(httpExpense);
      assert.equal(httpExpense.receipts[0]?.status, "READY");
      assert.equal(isSafeReceiptStoredName(httpExpense.receipts[0]!.storedName), true);
      const opened = await fetch(`${base}/api/cash/expenses/${httpExpense.id}/receipts/${httpExpense.receipts[0]?.id}`, {
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(opened.status, 200);
      assert.equal(opened.headers.get("content-type"), "image/jpeg");
      assert.equal(Buffer.from(await opened.arrayBuffer()).equals(jpeg), true);

      const invalidHttp = await call("/api/cash/expenses", {
        method: "POST",
        token: adminToken,
        body: payload("http-invalid", [{ fileName: "note.txt", mimeType: "text/plain", dataBase64: Buffer.from("hello").toString("base64") }]),
      });
      assert.equal(invalidHttp.status, 400);
      assert.equal(await prisma.expenseVoucher.count({ where: { note: `${stamp}-http-invalid` } }), 0);

      const plain = await call("/api/cash/expenses", {
        method: "POST",
        token: adminToken,
        body: { ...payload("plain", []), receipts: undefined },
      });
      if (plain.status === 201) {
        const plainRow = await expenseBy("plain");
        assert.equal(plainRow?.receipts.length, 0);
        assert.equal(await journalCount(plainRow!.id), 1);
      } else {
        assert.match(String(plain.body.error), /ပြေစာ/);
      }

      await assert.rejects(
        () => createExpenseWithReceipts(req, payload("live-pending"), { crashAt: "after-commit" }),
        crashed,
      );
      const live = await expenseBy("live-pending");
      assert.equal(live?.receipts[0]?.status, "PENDING");
      const preview = await call("/api/cash/receipt-recovery", { token: adminToken });
      assert.equal(preview.status, 200);
      const previewBody = preview.body as { pending?: Array<{ id: string }> };
      assert.equal(previewBody.pending?.some((row) => row.id === live?.receipts[0]?.id), true);
      assert.equal(live?.receipts[0]?.status, "PENDING");
      const unconfirmed = await call(`/api/cash/receipt-recovery/${live?.receipts[0]?.id}`, {
        method: "POST",
        token: adminToken,
        body: {},
      });
      assert.equal(unconfirmed.status, 400);
      assert.equal((await prisma.expenseReceipt.findUniqueOrThrow({ where: { id: live!.receipts[0]!.id } })).status, "PENDING");
      const recovered = await call(`/api/cash/receipt-recovery/${live?.receipts[0]?.id}`, {
        method: "POST",
        token: adminToken,
        body: { confirm: "RECOVER" },
      });
      assert.equal(recovered.status, 200);
      assert.equal(recovered.body.status, "READY");
      const again = await call(`/api/cash/receipt-recovery/${live?.receipts[0]?.id}`, {
        method: "POST",
        token: adminToken,
        body: { confirm: "RECOVER" },
      });
      assert.equal(again.status, 200);
      assert.equal(again.body.action, "unchanged");
      assert.equal(await journalCount(live!.id), 1);
      const liveOpened = await fetch(`${base}/api/cash/expenses/${live?.id}/receipts/${live?.receipts[0]?.id}`, {
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(liveOpened.status, 200);
      const audits = await prisma.auditLog.count({
        where: { userId: admin.id, resource: "expense_receipt", resourceId: live?.receipts[0]?.id },
      });
      assert.ok(audits >= 1);
    } finally {
      const rows = await prisma.expenseVoucher.findMany({
        where: { note: { startsWith: stamp } },
        include: { receipts: true },
      });
      for (const row of rows) {
        await prisma.$transaction(async (tx) => {
          await removeJournal("EXPENSE", row.id, tx);
          await tx.expenseVoucher.delete({ where: { id: row.id } });
        }).catch(() => undefined);
        for (const receipt of row.receipts) {
          if (!isSafeReceiptStoredName(receipt.storedName)) continue;
          await unlink(path.join(receiptFinalDirectory, receipt.storedName)).catch(() => undefined);
          await unlink(path.join(receiptStagingDirectory, receipt.storedName)).catch(() => undefined);
        }
      }
      await prisma.user.deleteMany({ where: { email: { in: [admin.email, entry.email] } } }).catch(() => undefined);
      await rm(root, { recursive: true, force: true });
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
      await prisma.$disconnect();
    }
  },
);
