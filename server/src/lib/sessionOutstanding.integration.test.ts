import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { assignDisposableDatabase } from "./disposableDatabase.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

type SessionTx = {
  id: string;
  paidAmount: string;
  outstanding: string;
  totalAmount: string;
  lines: unknown[];
  supplier?: { id: string };
  customer?: { id: string };
};

type SessionBody = {
  transactions: SessionTx[];
  error?: unknown;
};

function day(iso: string): Date {
  return new Date(`${iso}T12:00:00.000Z`);
}

test("session rows report paidAmount and outstanding from payments, not the stored column", { timeout: 120_000 }, async () => {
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
  const stamp = `sess-${Date.now()}`;
  const saleIds: string[] = [];
  const purchaseIds: string[] = [];
  const userIds: string[] = [];

  async function get(pathName: string, token: string) {
    const response = await fetch(`${base}${pathName}`, { headers: { authorization: `Bearer ${token}` } });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : {}) as SessionBody };
  }

  try {
    await ensureChartOfAccounts();
    const cashId = await defaultCashMoneyAccountId();
    const admin = await prisma.user.create({
      data: { email: `${stamp}-admin@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
    });
    userIds.push(admin.id);
    const token = jwt.sign({ sub: admin.id, tokenVersion: 0 }, process.env.JWT_SECRET ?? "");
    const when = day("2026-06-02");
    const supplierA = await prisma.supplier.create({ data: { name: `${stamp}-sup-a` } });
    const supplierB = await prisma.supplier.create({ data: { name: `${stamp}-sup-b` } });
    const customerA = await prisma.customer.create({ data: { name: `${stamp}-cust-a` } });
    const customerB = await prisma.customer.create({ data: { name: `${stamp}-cust-b` } });

    const paidPurchase = await prisma.purchaseTransaction.create({
      data: {
        supplierId: supplierA.id,
        purchaseDate: when,
        sequence: 4,
        totalAmount: "100.10",
        returnCredit: "0.20",
        paidAmount: "999.00",
      },
    });
    const openPurchase = await prisma.purchaseTransaction.create({
      data: {
        supplierId: supplierB.id,
        purchaseDate: when,
        sequence: 4,
        totalAmount: "40.00",
        paidAmount: "5.00",
      },
    });
    purchaseIds.push(paidPurchase.id, openPurchase.id);
    await prisma.purchasePayment.create({
      data: { transactionId: paidPurchase.id, paymentDate: when, amount: "0.10", moneyAccountId: cashId },
    });
    await prisma.purchasePayment.create({
      data: { transactionId: paidPurchase.id, paymentDate: when, amount: "0.30", moneyAccountId: cashId },
    });

    const purchaseSession = await get(`/api/purchases/transactions/${paidPurchase.id}/session`, token);
    assert.equal(purchaseSession.status, 200, JSON.stringify(purchaseSession.body));
    const purchaseRows = purchaseSession.body.transactions;
    assert.equal(purchaseRows.length, 2);
    const paidRow = purchaseRows.find((row) => row.supplier?.id === supplierA.id);
    const openRow = purchaseRows.find((row) => row.supplier?.id === supplierB.id);
    assert.ok(paidRow);
    assert.ok(openRow);
    assert.equal(Array.isArray(paidRow.lines), true);
    assert.equal(paidRow.paidAmount, "0.40");
    assert.equal(paidRow.outstanding, "99.50");
    assert.equal(openRow.paidAmount, "0.00");
    assert.equal(openRow.outstanding, "40.00");
    assert.notEqual(paidRow.paidAmount, "999.00");

    const paidSale = await prisma.saleTransaction.create({
      data: {
        customerId: customerA.id,
        saleDate: when,
        sequence: 4,
        totalAmount: "80.00",
        returnCredit: "10.50",
        receivedAmount: "1.00",
      },
    });
    const openSale = await prisma.saleTransaction.create({
      data: {
        customerId: customerB.id,
        saleDate: when,
        sequence: 4,
        totalAmount: "15.00",
        receivedAmount: "9.00",
      },
    });
    saleIds.push(paidSale.id, openSale.id);
    await prisma.salePayment.create({
      data: { transactionId: paidSale.id, paymentDate: when, amount: "0.25", moneyAccountId: cashId },
    });
    await prisma.salePayment.create({
      data: { transactionId: paidSale.id, paymentDate: when, amount: "0.25", moneyAccountId: cashId },
    });

    const saleSession = await get(`/api/sales/transactions/${openSale.id}/session`, token);
    assert.equal(saleSession.status, 200, JSON.stringify(saleSession.body));
    const saleRows = saleSession.body.transactions;
    assert.equal(saleRows.length, 2);
    const salePaid = saleRows.find((row) => row.customer?.id === customerA.id);
    const saleOpen = saleRows.find((row) => row.customer?.id === customerB.id);
    assert.ok(salePaid);
    assert.ok(saleOpen);
    assert.equal(Array.isArray(salePaid.lines), true);
    assert.equal(salePaid.paidAmount, "0.50");
    assert.equal(salePaid.outstanding, "69.00");
    assert.equal(saleOpen.paidAmount, "0.00");
    assert.equal(saleOpen.outstanding, "15.00");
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
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }
});
