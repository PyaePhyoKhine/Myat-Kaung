import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import express from "express";
import bcrypt from "bcryptjs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test("deleting or editing a converted loan sale or purchase reopens the loan", { timeout: 120_000 }, async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "disposable-loan-sync-secret-32chars";
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const loanRoutes = (await import("../routes/loans.js")).default;
  const saleRoutes = (await import("../routes/sales.js")).default;
  const purchaseRoutes = (await import("../routes/purchases.js")).default;
  const authRoutes = (await import("../routes/auth.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  app.use("/api/loans", loanRoutes);
  app.use("/api/sales", saleRoutes);
  app.use("/api/purchases", purchaseRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `loan-sync-${Date.now()}`;
  const password = "correct-horse";
  let adminId = "";
  let itemId = "";

  async function call(path: string, options: { method?: string; token?: string; body?: unknown } = {}) {
    const response = await fetch(`${base}${path}`, {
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

  try {
    await ensureInventoryLocations();
    await ensureChartOfAccounts();
    const admin = await prisma.user.create({
      data: { email: `${stamp}@example.test`, passwordHash: await bcrypt.hash(password, 4), role: "ADMIN" },
    });
    adminId = admin.id;
    const login = await call("/api/auth/login", { method: "POST", body: { email: admin.email, password } });
    const token = String(login.body.token);
    const customer = await prisma.customer.create({ data: { name: `${stamp}-c` } });
    const supplier = await prisma.supplier.create({ data: { name: `${stamp}-s` } });
    const item = await prisma.item.create({
      data: {
        name: `${stamp}-item`,
        units: { create: { code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" } },
      },
      include: { units: true },
    });
    itemId = item.id;
    const unit = item.units[0]!;
    await prisma.shopSetting.upsert({
      where: { id: "shop" },
      update: { negativeStockMode: "ALLOW" },
      create: { id: "shop", negativeStockMode: "ALLOW" },
    });
    await prisma.purchaseTransaction.create({
      data: {
        supplierId: supplier.id,
        purchaseDate: new Date("2026-08-01T12:00:00.000Z"),
        sequence: 1,
        locationId: "loc_main",
        lines: { create: { itemId: item.id, unitId: unit.id, quantity: "20", unitPrice: "10", lineAmount: "200" } },
      },
    });

    const loan = await call("/api/loans", {
      method: "POST",
      token,
      body: {
        partyType: "CUSTOMER",
        customerId: customer.id,
        loanDate: "2026-08-02",
        locationId: "loc_main",
        lines: [{ itemId: item.id, unitId: unit.id, quantity: "4" }],
      },
    });
    assert.equal(loan.status, 201);
    const loanLineId = String(((loan.body.lines as Array<{ id: string }>)[0]!).id);
    const converted = await call(`/api/loans/lines/${loanLineId}/convert`, {
      method: "POST",
      token,
      body: { quantity: "4", unitPrice: "25", date: "2026-08-03" },
    });
    assert.equal(converted.status, 200);
    const saleId = String(converted.body.transactionId);
    const saleLine = await prisma.saleLine.findFirst({ where: { transactionId: saleId } });
    assert.ok(saleLine);

    const blocked = await call(`/api/sales/lines/${saleLine!.id}`, {
      method: "PATCH",
      token,
      body: { itemId: item.id, unitId: unit.id, quantity: "3" },
    });
    assert.equal(blocked.status, 200);

    const over = await call(`/api/sales/lines/${saleLine!.id}`, {
      method: "PATCH",
      token,
      body: { quantity: "5" },
    });
    assert.equal(over.status, 400);

    const afterEdit = await prisma.loanLine.findUnique({ where: { id: loanLineId } });
    assert.equal(afterEdit?.convertedQty.toString(), "3");
    assert.equal(afterEdit?.remainingQty.toString(), "1");
    assert.equal(afterEdit?.status, "PARTIAL");

    const deleted = await call(`/api/sales/transactions/${saleId}`, { method: "DELETE", token });
    assert.equal(deleted.status, 200);
    const reopened = await prisma.loanLine.findUnique({ where: { id: loanLineId } });
    assert.equal(reopened?.convertedQty.toString(), "0");
    assert.equal(reopened?.remainingQty.toString(), "4");
    assert.equal(reopened?.status, "OPEN");
    const loanLedger = await prisma.stockLedgerEntry.findFirst({
      where: { itemId: item.id, sourceType: "LOAN_OUT", sourceId: loanLineId },
    });
    assert.equal(loanLedger?.qtyBase.toString(), "-4");

    const purchaseLoan = await call("/api/loans", {
      method: "POST",
      token,
      body: {
        partyType: "SUPPLIER",
        supplierId: supplier.id,
        loanDate: "2026-08-02",
        locationId: "loc_main",
        lines: [{ itemId: item.id, unitId: unit.id, quantity: "3" }],
      },
    });
    assert.equal(purchaseLoan.status, 201);
    const purchaseLoanLineId = String(((purchaseLoan.body.lines as Array<{ id: string }>)[0]!).id);
    const purchaseConverted = await call(`/api/loans/lines/${purchaseLoanLineId}/convert`, {
      method: "POST",
      token,
      body: { quantity: "2", unitPrice: "11", date: "2026-08-03" },
    });
    assert.equal(purchaseConverted.status, 200);
    const purchaseId = String(purchaseConverted.body.transactionId);
    const purchaseDeleted = await call(`/api/purchases/transactions/${purchaseId}`, { method: "DELETE", token });
    assert.equal(purchaseDeleted.status, 200);
    const purchaseReopened = await prisma.loanLine.findUnique({ where: { id: purchaseLoanLineId } });
    assert.equal(purchaseReopened?.convertedQty.toString(), "0");
    assert.equal(purchaseReopened?.remainingQty.toString(), "3");
    assert.equal(purchaseReopened?.status, "OPEN");
  } finally {
    await prisma.shopSetting.updateMany({ data: { negativeStockMode: "BLOCK" } });
    const sales = await prisma.saleTransaction.findMany({
      where: { customer: { name: { contains: stamp } } },
      select: { id: true, lines: { select: { id: true } } },
    });
    const purchases = await prisma.purchaseTransaction.findMany({
      where: { supplier: { name: { contains: stamp } } },
      select: { id: true, lines: { select: { id: true } } },
    });
    const saleIds = sales.map((row) => row.id);
    const purchaseIds = purchases.map((row) => row.id);
    const loans = await prisma.loanVoucher.findMany({
      where: { OR: [{ customer: { name: { contains: stamp } } }, { supplier: { name: { contains: stamp } } }] },
      select: { id: true },
    });
    const loanIds = loans.map((row) => row.id);
    if (itemId) {
      await prisma.stockLedgerEntry.deleteMany({ where: { itemId } });
      await prisma.inventoryCostAllocation.deleteMany({ where: { itemId } });
      await prisma.inventoryCostLayer.deleteMany({ where: { itemId } });
    }
    const sourceIds = [
      ...saleIds,
      ...sales.flatMap((row) => row.lines.map((line) => line.id)),
      ...purchaseIds,
      ...purchases.flatMap((row) => row.lines.map((line) => line.id)),
    ];
    if (sourceIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: sourceIds } } });
    if (saleIds.length) {
      await prisma.saleLine.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
    }
    if (purchaseIds.length) {
      await prisma.purchaseLine.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
    }
    if (loanIds.length) {
      await prisma.loanLine.deleteMany({ where: { voucherId: { in: loanIds } } });
      await prisma.loanVoucher.deleteMany({ where: { id: { in: loanIds } } });
    }
    if (itemId) await prisma.item.deleteMany({ where: { id: itemId } });
    await prisma.customer.deleteMany({ where: { name: { contains: stamp } } });
    await prisma.supplier.deleteMany({ where: { name: { contains: stamp } } });
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } });
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});
