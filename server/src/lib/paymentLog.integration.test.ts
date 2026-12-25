import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Prisma } from "@prisma/client";
import { assignDisposableDatabase } from "./disposableDatabase.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

type AccountSummary = {
  moneyAccountId: string | null;
  name: string;
  kind: string;
  total: string;
  count: number;
};

type LogBody = {
  rows: Array<{
    id: string;
    paymentDate: string;
    amount: string;
    note: string | null;
    createdAt: string;
    moneyAccount: { id: string; name: string; kind: string } | null;
    transaction: {
      id: string;
      sequence: number;
      saleDate?: string;
      purchaseDate?: string;
      totalAmount: string;
      party: { id: string; name: string };
    };
  }>;
  summary: { count: number; total: string; byAccount: AccountSummary[] };
  truncated: boolean;
  error?: unknown;
};

function day(iso: string): Date {
  return new Date(`${iso}T12:00:00.000Z`);
}

function sum(amounts: string[]): string {
  return amounts.reduce((total, amount) => total.add(amount), new Prisma.Decimal(0)).toFixed(2);
}

test("payment logs filter by date, account, party, and buyer, and sum in decimal", { timeout: 120_000 }, async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";
    const { prisma } = await import("./prisma.js");
    const { ensureChartOfAccounts } = await import("./accounting.js");
    const { defaultCashMoneyAccountId } = await import("./shopSettings.js");
  const saleRoutes = (await import("../routes/sales.js")).default;
  const purchaseRoutes = (await import("../routes/purchases.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/sales", saleRoutes);
  app.use("/api/purchases", purchaseRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `plog-${Date.now()}`;
  const saleIds: string[] = [];
  const purchaseIds: string[] = [];
  const userIds: string[] = [];
  const buyerIds: string[] = [];
  let bankId = "";
  let glId = "";

  async function get(pathName: string, token: string) {
    const response = await fetch(`${base}${pathName}`, { headers: { authorization: `Bearer ${token}` } });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : {}) as LogBody };
  }

  try {
    await ensureChartOfAccounts();
    const cashId = await defaultCashMoneyAccountId();
    const admin = await prisma.user.create({
      data: { email: `${stamp}-admin@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
    });
    const entry = await prisma.user.create({
      data: {
        email: `${stamp}-entry@example.com`,
        passwordHash: "x",
        name: stamp,
        role: "ENTRY",
        permissions: { rows: { sales: "own", purchases: "own" } },
      },
    });
    userIds.push(admin.id, entry.id);
    const buyerA = await prisma.buyer.create({ data: { name: `${stamp}-a`, userId: entry.id } });
    const buyerB = await prisma.buyer.create({ data: { name: `${stamp}-b` } });
    buyerIds.push(buyerA.id, buyerB.id);
    const customerA = await prisma.customer.create({ data: { name: `${stamp}-cust-a` } });
    const customerB = await prisma.customer.create({ data: { name: `${stamp}-cust-b` } });
    const customerC = await prisma.customer.create({ data: { name: `${stamp}-cust-c` } });
    const supplierA = await prisma.supplier.create({ data: { name: `${stamp}-sup-a` } });
    const supplierB = await prisma.supplier.create({ data: { name: `${stamp}-sup-b` } });
    const gl = await prisma.account.create({
      data: { code: `pl${Date.now()}`, name: `${stamp}-bank`, type: "ASSET", sortOrder: 9020 },
    });
    glId = gl.id;
    const bank = await prisma.moneyAccount.create({
      data: { name: `${stamp}-KBZ`, kind: "BANK", accountId: gl.id },
    });
    bankId = bank.id;
    const secret = process.env.JWT_SECRET ?? "";
    const adminToken = jwt.sign({ sub: admin.id, tokenVersion: 0 }, secret);
    const ownToken = jwt.sign({ sub: entry.id, tokenVersion: 0 }, secret);

    async function sale(input: { customerId: string; buyerId?: string | null; date: string; sequence: number }) {
      const row = await prisma.saleTransaction.create({
        data: {
          customerId: input.customerId,
          buyerId: input.buyerId ?? null,
          saleDate: day(input.date),
          sequence: input.sequence,
          totalAmount: "100.00",
        },
      });
      saleIds.push(row.id);
      return row;
    }

    async function paySale(input: {
      transactionId: string;
      date: string;
      amount: string;
      moneyAccountId: string;
      createdAt: string;
      note?: string | null;
    }) {
      return prisma.salePayment.create({
        data: {
          transactionId: input.transactionId,
          paymentDate: day(input.date),
          amount: input.amount,
          note: input.note ?? null,
          moneyAccountId: input.moneyAccountId,
          createdAt: new Date(input.createdAt),
        },
      });
    }

    const saleC = await sale({ customerId: customerC.id, buyerId: buyerA.id, date: "2026-06-02", sequence: 1 });
    const saleCLater = await sale({ customerId: customerC.id, buyerId: buyerA.id, date: "2026-06-03", sequence: 1 });
    const saleB = await sale({ customerId: customerB.id, buyerId: buyerA.id, date: "2026-06-02", sequence: 1 });
    const saleOther = await sale({ customerId: customerA.id, buyerId: buyerB.id, date: "2026-06-02", sequence: 1 });
    const saleNone = await sale({ customerId: customerA.id, buyerId: null, date: "2026-06-02", sequence: 2 });
    await paySale({
      transactionId: saleC.id,
      date: "2026-06-02",
      amount: "0.10",
      moneyAccountId: cashId,
      createdAt: "2026-06-02T08:00:00.000Z",
      note: "စနစ်",
    });
    const bankPay = await paySale({
      transactionId: saleC.id,
      date: "2026-06-02",
      amount: "0.20",
      moneyAccountId: bank.id,
      createdAt: "2026-06-02T09:00:00.000Z",
    });
    await paySale({
      transactionId: saleCLater.id,
      date: "2026-06-03",
      amount: "1.00",
      moneyAccountId: cashId,
      createdAt: "2026-06-03T08:00:00.000Z",
    });
    await paySale({
      transactionId: saleB.id,
      date: "2026-06-02",
      amount: "5.00",
      moneyAccountId: cashId,
      createdAt: "2026-06-02T07:00:00.000Z",
    });
    await paySale({
      transactionId: saleOther.id,
      date: "2026-06-02",
      amount: "7.00",
      moneyAccountId: bank.id,
      createdAt: "2026-06-02T06:00:00.000Z",
    });
    await paySale({
      transactionId: saleNone.id,
      date: "2026-06-02",
      amount: "9.00",
      moneyAccountId: cashId,
      createdAt: "2026-06-02T05:00:00.000Z",
    });

    const purchaseA = await prisma.purchaseTransaction.create({
      data: { supplierId: supplierA.id, buyerId: buyerA.id, purchaseDate: day("2026-06-02"), sequence: 1, totalAmount: "100.00" },
    });
    const purchaseB = await prisma.purchaseTransaction.create({
      data: { supplierId: supplierB.id, buyerId: buyerB.id, purchaseDate: day("2026-06-02"), sequence: 1, totalAmount: "100.00" },
    });
    purchaseIds.push(purchaseA.id, purchaseB.id);
    await prisma.purchasePayment.create({
      data: { transactionId: purchaseA.id, paymentDate: day("2026-06-02"), amount: "0.10", moneyAccountId: cashId, createdAt: new Date("2026-06-02T08:00:00.000Z") },
    });
    await prisma.purchasePayment.create({
      data: { transactionId: purchaseA.id, paymentDate: day("2026-06-02"), amount: "0.20", moneyAccountId: bank.id, createdAt: new Date("2026-06-02T09:00:00.000Z") },
    });
    await prisma.purchasePayment.create({
      data: { transactionId: purchaseB.id, paymentDate: day("2026-06-02"), amount: "4.00", moneyAccountId: cashId, createdAt: new Date("2026-06-02T07:00:00.000Z") },
    });

    const auditsBefore = await prisma.auditLog.count();
    const dayRange = "from=2026-06-02&to=2026-06-02";
    const onDay = await get(`/api/sales/payments?${dayRange}`, adminToken);
    assert.equal(onDay.status, 200, JSON.stringify(onDay.body));
    assert.equal(onDay.body.summary.count, 5);
    assert.equal(onDay.body.summary.total, sum(["0.10", "0.20", "5.00", "7.00", "9.00"]));
    assert.equal(onDay.body.truncated, false);
    assert.equal(onDay.body.rows.some((row) => row.amount === "1.00"), false);

    const inclusive = await get("/api/sales/payments?from=2026-06-02&to=2026-06-03", adminToken);
    assert.equal(inclusive.status, 200);
    assert.equal(inclusive.body.summary.total, sum(["0.10", "0.20", "1.00", "5.00", "7.00", "9.00"]));
    const onlyEnd = await get("/api/sales/payments?from=2026-06-03&to=2026-06-03", adminToken);
    assert.equal(onlyEnd.body.summary.total, "1.00");
    assert.equal(onlyEnd.body.summary.count, 1);

    const cashOnly = await get(`/api/sales/payments?${dayRange}&moneyAccountId=${cashId}`, adminToken);
    assert.equal(cashOnly.body.summary.total, sum(["0.10", "5.00", "9.00"]));
    assert.equal(cashOnly.body.rows.every((row) => row.moneyAccount?.id === cashId), true);
    const onlyBank = await get(`/api/sales/payments?${dayRange}&moneyAccountId=${bank.id}`, adminToken);
    assert.equal(onlyBank.body.summary.total, sum(["0.20", "7.00"]));
    assert.equal(onlyBank.body.rows.every((row) => row.moneyAccount?.id === bank.id), true);

    const party = await get(`/api/sales/payments?${dayRange}&customerId=${customerC.id}`, adminToken);
    assert.equal(party.body.summary.count, 2);
    assert.equal(party.body.summary.total, "0.30");
    assert.equal(party.body.rows[0]?.amount, "0.20");
    assert.equal(party.body.rows[0]?.id, bankPay.id);
    assert.equal(party.body.rows[0]?.moneyAccount?.kind, "BANK");
    assert.equal(party.body.rows[0]?.moneyAccount?.name, `${stamp}-KBZ`);
    assert.equal(party.body.rows[1]?.amount, "0.10");
    assert.equal(party.body.rows[1]?.note, "စနစ်");
    assert.equal(party.body.rows[1]?.moneyAccount?.id, cashId);
    assert.equal(party.body.rows[1]?.transaction.party.id, customerC.id);
    assert.equal(party.body.rows[1]?.transaction.party.name, `${stamp}-cust-c`);
    assert.equal(party.body.rows[1]?.transaction.saleDate, "2026-06-02");
    assert.equal(party.body.rows[1]?.paymentDate, "2026-06-02");
    const cashBucket = party.body.summary.byAccount.find((row) => row.moneyAccountId === cashId);
    const bankBucket = party.body.summary.byAccount.find((row) => row.moneyAccountId === bank.id);
    assert.equal(cashBucket?.kind, "CASH");
    assert.equal(cashBucket?.total, "0.10");
    assert.equal(cashBucket?.count, 1);
    assert.equal(bankBucket?.kind, "BANK");
    assert.equal(bankBucket?.total, "0.20");
    assert.equal(bankBucket?.count, 1);

    const scoped = await get(`/api/sales/payments?${dayRange}`, ownToken);
    assert.equal(scoped.status, 200);
    assert.equal(scoped.body.summary.total, sum(["0.10", "0.20", "5.00"]));
    assert.equal(scoped.body.rows.some((row) => row.amount === "7.00" || row.amount === "9.00"), false);
    const scopedParty = await get(`/api/sales/payments?${dayRange}&customerId=${customerC.id}`, ownToken);
    assert.equal(scopedParty.body.summary.total, "0.30");

    const limited = await get(`/api/sales/payments?${dayRange}&limit=1`, adminToken);
    assert.equal(limited.body.truncated, true);
    assert.equal(limited.body.rows.length, 1);
    assert.equal(limited.body.summary.count, onDay.body.summary.count);
    assert.equal(limited.body.summary.total, onDay.body.summary.total);
    assert.notEqual(limited.body.summary.total, limited.body.rows[0]?.amount);

    const badDate = await get("/api/sales/payments?from=2026-02-31", adminToken);
    assert.equal(badDate.status, 400);
    const badLimit = await get(`/api/sales/payments?${dayRange}&limit=2001`, adminToken);
    assert.equal(badLimit.status, 400);

    const purchases = await get(`/api/purchases/payments?${dayRange}&supplierId=${supplierA.id}`, adminToken);
    assert.equal(purchases.status, 200);
    assert.equal(purchases.body.summary.total, "0.30");
    assert.equal(purchases.body.summary.count, 2);
    assert.equal(purchases.body.rows[0]?.transaction.purchaseDate, "2026-06-02");
    assert.equal(purchases.body.rows[0]?.transaction.party.name, `${stamp}-sup-a`);
    const purchaseCash = await get(`/api/purchases/payments?${dayRange}&moneyAccountId=${cashId}`, adminToken);
    assert.equal(purchaseCash.body.summary.total, sum(["0.10", "4.00"]));
    const purchaseScoped = await get(`/api/purchases/payments?${dayRange}`, ownToken);
    assert.equal(purchaseScoped.body.summary.total, "0.30");
    assert.equal(purchaseScoped.body.rows.some((row) => row.amount === "4.00"), false);
    const purchaseBad = await get("/api/purchases/payments?to=not-a-date", adminToken);
    assert.equal(purchaseBad.status, 400);

    assert.equal(await prisma.auditLog.count(), auditsBefore);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    if (saleIds.length) {
      await prisma.salePayment.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
    }
    if (purchaseIds.length) {
      await prisma.purchasePayment.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
    }
    if (bankId) await prisma.moneyAccount.deleteMany({ where: { id: bankId } });
    if (glId) await prisma.account.deleteMany({ where: { id: glId } });
    await prisma.customer.deleteMany({ where: { name: { startsWith: stamp } } });
    await prisma.supplier.deleteMany({ where: { name: { startsWith: stamp } } });
    if (buyerIds.length) await prisma.buyer.deleteMany({ where: { id: { in: buyerIds } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }
});
