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

type GroupRow = {
  paymentDate: string;
  partyId: string;
  partyName: string;
  total: string;
  count: number;
  paymentIds: string[];
};

type LogBody = {
  rows: Array<{ id: string; amount: string; moneyAccount: { id: string } | null }>;
  groups?: GroupRow[];
  summary: { count: number; total: string };
  truncated: boolean;
};

function day(iso: string): Date {
  return new Date(`${iso}T12:00:00.000Z`);
}

test("payment groups sum every matching row at DB level, including 120 same-day same-party payments", { timeout: 120_000 }, async () => {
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
  const stamp = `pgrp-${Date.now()}`;
  const saleIds: string[] = [];
  const purchaseIds: string[] = [];
  let userId = "";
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
    userId = admin.id;
    const customer = await prisma.customer.create({ data: { name: `${stamp}-cust` } });
    const supplier = await prisma.supplier.create({ data: { name: `${stamp}-sup` } });
    const gl = await prisma.account.create({
      data: { code: `pg${Date.now()}`, name: `${stamp}-bank`, type: "ASSET", sortOrder: 9030 },
    });
    glId = gl.id;
    const bank = await prisma.moneyAccount.create({
      data: { name: `${stamp}-KBZ`, kind: "BANK", accountId: gl.id },
    });
    bankId = bank.id;
    const token = jwt.sign({ sub: admin.id, tokenVersion: 0 }, process.env.JWT_SECRET ?? "");

    const sale = await prisma.saleTransaction.create({
      data: { customerId: customer.id, saleDate: day("2026-07-01"), sequence: 1, totalAmount: "200.00" },
    });
    saleIds.push(sale.id);
    const salePays = Array.from({ length: 120 }, (_, index) => ({
      transactionId: sale.id,
      paymentDate: day("2026-07-02"),
      amount: "1.10",
      moneyAccountId: index < 100 ? cashId : bank.id,
      createdAt: new Date(`2026-07-02T08:${String(index % 60).padStart(2, "0")}:00.000Z`),
    }));
    await prisma.salePayment.createMany({ data: salePays });

    const purchase = await prisma.purchaseTransaction.create({
      data: { supplierId: supplier.id, purchaseDate: day("2026-07-01"), sequence: 1, totalAmount: "200.00" },
    });
    purchaseIds.push(purchase.id);
    await prisma.purchasePayment.createMany({
      data: Array.from({ length: 120 }, (_, index) => ({
        transactionId: purchase.id,
        paymentDate: day("2026-07-02"),
        amount: "1.10",
        moneyAccountId: index < 100 ? cashId : bank.id,
        createdAt: new Date(`2026-07-02T08:${String(index % 60).padStart(2, "0")}:00.000Z`),
      })),
    });

    const expected = new Prisma.Decimal("1.10").mul(120).toFixed(2);
    const cashExpected = new Prisma.Decimal("1.10").mul(100).toFixed(2);
    const bankExpected = new Prisma.Decimal("1.10").mul(20).toFixed(2);

    const sales = await get(`/api/sales/payments?from=2026-07-02&to=2026-07-02&customerId=${customer.id}&limit=50`, token);
    assert.equal(sales.status, 200, JSON.stringify(sales.body));
    assert.equal(sales.body.truncated, true);
    assert.equal(sales.body.rows.length, 50);
    const saleGroup = sales.body.groups?.find((row) => row.partyId === customer.id && row.paymentDate === "2026-07-02");
    assert.ok(saleGroup, JSON.stringify(sales.body.groups));
    assert.equal(saleGroup?.count, 120);
    assert.equal(saleGroup?.total, expected);
    assert.equal(saleGroup?.paymentIds.length, 120);

    const salesCash = await get(
      `/api/sales/payments?from=2026-07-02&to=2026-07-02&customerId=${customer.id}&moneyAccountId=${cashId}`,
      token,
    );
    const cashGroup = salesCash.body.groups?.find((row) => row.partyId === customer.id);
    assert.equal(cashGroup?.count, 100);
    assert.equal(cashGroup?.total, cashExpected);
    const salesBank = await get(
      `/api/sales/payments?from=2026-07-02&to=2026-07-02&customerId=${customer.id}&moneyAccountId=${bank.id}`,
      token,
    );
    const bankGroup = salesBank.body.groups?.find((row) => row.partyId === customer.id);
    assert.equal(bankGroup?.count, 20);
    assert.equal(bankGroup?.total, bankExpected);

    const outside = await get(`/api/sales/payments?from=2026-07-01&to=2026-07-01&customerId=${customer.id}`, token);
    assert.equal(outside.body.groups?.length ?? 0, 0);

    const purchases = await get(`/api/purchases/payments?from=2026-07-02&to=2026-07-02&supplierId=${supplier.id}&limit=50`, token);
    assert.equal(purchases.status, 200, JSON.stringify(purchases.body));
    const purchaseGroup = purchases.body.groups?.find((row) => row.partyId === supplier.id && row.paymentDate === "2026-07-02");
    assert.equal(purchaseGroup?.count, 120);
    assert.equal(purchaseGroup?.total, expected);
    const purchaseCash = await get(
      `/api/purchases/payments?from=2026-07-02&to=2026-07-02&supplierId=${supplier.id}&moneyAccountId=${cashId}`,
      token,
    );
    assert.equal(purchaseCash.body.groups?.find((row) => row.partyId === supplier.id)?.total, cashExpected);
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
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  }
});

test("settle lists return every payment on a voucher, not only five", { timeout: 120_000 }, async () => {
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
  const stamp = `pset-${Date.now()}`;
  const saleIds: string[] = [];
  const purchaseIds: string[] = [];
  let userId = "";

  try {
    await ensureChartOfAccounts();
    const cashId = await defaultCashMoneyAccountId();
    const admin = await prisma.user.create({
      data: { email: `${stamp}-admin@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
    });
    userId = admin.id;
    const customer = await prisma.customer.create({ data: { name: `${stamp}-cust` } });
    const supplier = await prisma.supplier.create({ data: { name: `${stamp}-sup` } });
    const token = jwt.sign({ sub: admin.id, tokenVersion: 0 }, process.env.JWT_SECRET ?? "");

    const sale = await prisma.saleTransaction.create({
      data: {
        customerId: customer.id,
        saleDate: day("2026-08-01"),
        sequence: 1,
        totalAmount: "60.00",
        receivedAmount: "60.00",
        arStatus: "PAID",
      },
    });
    saleIds.push(sale.id);
    await prisma.salePayment.createMany({
      data: Array.from({ length: 6 }, (_, index) => ({
        transactionId: sale.id,
        paymentDate: day(`2026-08-0${index + 1}`),
        amount: "10.00",
        moneyAccountId: cashId,
      })),
    });

    const purchase = await prisma.purchaseTransaction.create({
      data: {
        supplierId: supplier.id,
        purchaseDate: day("2026-08-01"),
        sequence: 1,
        totalAmount: "60.00",
        paidAmount: "60.00",
        apStatus: "PAID",
      },
    });
    purchaseIds.push(purchase.id);
    await prisma.purchasePayment.createMany({
      data: Array.from({ length: 6 }, (_, index) => ({
        transactionId: purchase.id,
        paymentDate: day(`2026-08-0${index + 1}`),
        amount: "10.00",
        moneyAccountId: cashId,
      })),
    });

    const sales = await fetch(`${base}/api/sales/transactions?customerId=${customer.id}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const saleRows = (await sales.json()) as Array<{ id: string; payments: unknown[] }>;
    const saleRow = saleRows.find((row) => row.id === sale.id);
    assert.equal(saleRow?.payments.length, 6);

    const purchases = await fetch(`${base}/api/purchases/transactions?supplierId=${supplier.id}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const purchaseRows = (await purchases.json()) as Array<{ id: string; payments: unknown[] }>;
    const purchaseRow = purchaseRows.find((row) => row.id === purchase.id);
    assert.equal(purchaseRow?.payments.length, 6);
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
    await prisma.customer.deleteMany({ where: { name: { startsWith: stamp } } });
    await prisma.supplier.deleteMany({ where: { name: { startsWith: stamp } } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  }
});
