import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test("money accounts expose usage and keep payment money_account_id required", { timeout: 120_000 }, async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { defaultCashMoneyAccountId } = await import("./shopSettings.js");
  const cashRoutes = (await import("../routes/cash.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/cash", cashRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `cash-${Date.now()}`;
  let userId = "";

  try {
    await ensureChartOfAccounts();
    const cashId = await defaultCashMoneyAccountId();
    const admin = await prisma.user.create({
      data: { email: `${stamp}@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
    });
    userId = admin.id;
    const token = jwt.sign({ sub: admin.id, tokenVersion: 0 }, process.env.JWT_SECRET ?? "");
    const response = await fetch(`${base}/api/cash/money-accounts`, { headers: { authorization: `Bearer ${token}` } });
    const rows = (await response.json()) as Array<{
      id: string;
      usage?: number;
      account?: { code: string; systemRole?: string | null };
    }>;
    assert.equal(response.status, 200);
    const cash = rows.find((row) => row.id === cashId);
    assert.ok(cash);
    assert.equal(typeof cash?.usage, "number");
    assert.equal(cash?.account?.systemRole, "CASH");

    const customer = await prisma.customer.create({ data: { name: `${stamp}-c` } });
    const sale = await prisma.saleTransaction.create({
      data: { customerId: customer.id, saleDate: new Date("2026-10-01T12:00:00.000Z"), sequence: 1, totalAmount: "10" },
    });
    await assert.rejects(() =>
      prisma.$executeRaw`
        INSERT INTO "sale_payments" ("id", "transaction_id", "payment_date", "amount", "created_at")
        VALUES (${`${stamp}-pay`}, ${sale.id}, DATE '2026-10-01', 1.00, NOW())
      `,
    );
    await prisma.salePayment.deleteMany({ where: { transactionId: sale.id } });
    await prisma.saleTransaction.delete({ where: { id: sale.id } });
    await prisma.customer.delete({ where: { id: customer.id } });

    const unused = await fetch(`${base}/api/cash/money-accounts`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: `${stamp}-unused`, kind: "BANK" }),
    });
    const unusedBody = (await unused.json()) as { id: string };
    assert.equal(unused.status, 201, JSON.stringify(unusedBody));
    const listed = await fetch(`${base}/api/cash/money-accounts`, { headers: { authorization: `Bearer ${token}` } });
    const listedRows = (await listed.json()) as Array<{ id: string; usage?: number; balance?: string }>;
    const unusedRow = listedRows.find((row) => row.id === unusedBody.id);
    assert.equal(unusedRow?.usage, 0);
    assert.equal(unusedRow?.balance, "0.00");

    const usedBank = await fetch(`${base}/api/cash/money-accounts`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: `${stamp}-used`, kind: "BANK" }),
    });
    const usedBankBody = (await usedBank.json()) as { id: string; accountId?: string };
    assert.equal(usedBank.status, 201, JSON.stringify(usedBankBody));
    const usedAccount = await prisma.moneyAccount.findUniqueOrThrow({ where: { id: usedBankBody.id } });
    const customer2 = await prisma.customer.create({ data: { name: `${stamp}-c2` } });
    const sale2 = await prisma.saleTransaction.create({
      data: { customerId: customer2.id, saleDate: new Date("2026-10-02T12:00:00.000Z"), sequence: 1, totalAmount: "10" },
    });
    await prisma.salePayment.create({
      data: {
        transactionId: sale2.id,
        paymentDate: new Date("2026-10-02T12:00:00.000Z"),
        amount: "1.00",
        moneyAccountId: usedAccount.id,
      },
    });
    const usedListed = await fetch(`${base}/api/cash/money-accounts`, { headers: { authorization: `Bearer ${token}` } });
    const usedRows = (await usedListed.json()) as Array<{ id: string; usage?: number; balance?: string }>;
    const usedRow = usedRows.find((row) => row.id === usedAccount.id);
    assert.ok((usedRow?.usage ?? 0) > 0);
    const blocked = await fetch(`${base}/api/cash/money-accounts/${usedAccount.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(blocked.status, 409);
    assert.equal(((await blocked.json()) as { error: string }).error, "ပမာဏ သို့မဟုတ် ဆက်စပ်စာရင်း ရှိနေသဖြင့် ဖျက်၍မရပါ");
    assert.ok(await prisma.moneyAccount.findUnique({ where: { id: usedAccount.id } }));

    const removed = await fetch(`${base}/api/cash/money-accounts/${unusedBody.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(removed.status, 200);
    assert.equal(await prisma.moneyAccount.findUnique({ where: { id: unusedBody.id } }), null);

    await prisma.salePayment.deleteMany({ where: { transactionId: sale2.id } });
    await prisma.saleTransaction.delete({ where: { id: sale2.id } });
    await prisma.customer.delete({ where: { id: customer2.id } });
    await prisma.moneyAccount.delete({ where: { id: usedAccount.id } });
    await prisma.account.delete({ where: { id: usedAccount.accountId } });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  }
});
