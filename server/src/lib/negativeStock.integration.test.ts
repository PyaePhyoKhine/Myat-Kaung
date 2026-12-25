import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import express from "express";
import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

function money(value: Prisma.Decimal | string | number | null | undefined): string {
  return new Prisma.Decimal(value ?? 0).toDecimalPlaces(2).toFixed(2);
}

test("aggregated negative stock checks honor BLOCK WARN ALLOW and stay balanced after restock", { timeout: 120_000 }, async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "disposable-neg-stock-secret-32chars";
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const saleRoutes = (await import("../routes/sales.js")).default;
  const purchaseRoutes = (await import("../routes/purchases.js")).default;
  const itemRoutes = (await import("../routes/items.js")).default;
  const authRoutes = (await import("../routes/auth.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  app.use("/api/items", itemRoutes);
  app.use("/api/purchases", purchaseRoutes);
  app.use("/api/sales", saleRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `neg-${Date.now()}`;
  const password = "correct-horse";
  let priorMode = "BLOCK";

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

  try {
    await ensureInventoryLocations();
    await ensureChartOfAccounts();
    priorMode = (await prisma.shopSetting.findUnique({ where: { id: "shop" } }))?.negativeStockMode ?? "BLOCK";
    const admin = await prisma.user.create({
      data: { email: `${stamp}@example.test`, passwordHash: await bcrypt.hash(password, 4), role: "ADMIN" },
    });
    const login = await call("/api/auth/login", { method: "POST", body: { email: admin.email, password } });
    const token = String(login.body.token);
    const customer = await prisma.customer.create({ data: { name: `${stamp}-c` } });
    const supplier = await prisma.supplier.create({ data: { name: `${stamp}-s` } });
    const item = await call("/api/items", {
      method: "POST",
      token,
      body: {
        name: `${stamp}-item`,
        units: [{ code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" }],
      },
    });
    assert.equal(item.status, 201, JSON.stringify(item.body));
    const itemId = String(item.body.id);
    const unitId = String(((item.body.units as Array<{ id: string }>)[0]!).id);

    const buy = await call("/api/purchases/lines", {
      method: "POST",
      token,
      body: {
        supplierId: supplier.id,
        purchaseDate: "2026-10-01",
        sequence: 1,
        itemId,
        unitId,
        quantity: "6",
        unitPrice: "10",
        discountPercent: "0",
        locationId: "loc_main",
        entrySource: "GRID",
      },
    });
    assert.equal(buy.status, 201, JSON.stringify(buy.body));

    const invoiceBody = {
      customerId: customer.id,
      saleDate: "2026-10-02",
      locationId: "loc_main",
      settlement: "FULL_CREDIT",
      saleSubtotalDiscountPercent: "0",
      lines: [
        { itemId, unitId, quantity: "5", unitPrice: "20", discountPercent: "0" },
        { itemId, unitId, quantity: "5", unitPrice: "20", discountPercent: "0" },
      ],
    };

    await prisma.shopSetting.update({ where: { id: "shop" }, data: { negativeStockMode: "BLOCK" } });
    const blocked = await call("/api/sales/customer-invoice-t1", { method: "POST", token, body: invoiceBody });
    assert.equal(blocked.status, 409, JSON.stringify(blocked.body));

    await prisma.shopSetting.update({ where: { id: "shop" }, data: { negativeStockMode: "WARN" } });
    const warned = await call("/api/sales/customer-invoice-t1", { method: "POST", token, body: invoiceBody });
    assert.equal(warned.status, 409, JSON.stringify(warned.body));
    assert.equal(warned.body.code, "NEGATIVE_STOCK_WARN");
    const shortages = warned.body.shortages as Array<{ requestedBase: string }>;
    assert.equal(shortages[0]?.requestedBase, "10");

    const confirmed = await call("/api/sales/customer-invoice-t1", {
      method: "POST",
      token,
      body: { ...invoiceBody, confirmNegativeStock: true },
    });
    assert.equal(confirmed.status, 201, JSON.stringify(confirmed.body));
    const saleId = String(confirmed.body.id);
    const saleJournal = await prisma.journalEntry.findUnique({
      where: { sourceType_sourceId: { sourceType: "SALE", sourceId: saleId } },
      include: { lines: true },
    });
    assert.ok(saleJournal);
    const debit = saleJournal.lines.reduce((sum, line) => sum.add(line.debit), new Prisma.Decimal(0));
    const credit = saleJournal.lines.reduce((sum, line) => sum.add(line.credit), new Prisma.Decimal(0));
    assert.equal(money(debit), money(credit));

    const restock = await call("/api/purchases/lines", {
      method: "POST",
      token,
      body: {
        supplierId: supplier.id,
        purchaseDate: "2026-10-03",
        sequence: 1,
        itemId,
        unitId,
        quantity: "10",
        unitPrice: "12",
        discountPercent: "0",
        locationId: "loc_main",
        entrySource: "GRID",
      },
    });
    assert.equal(restock.status, 201, JSON.stringify(restock.body));
    const afterRestock = await prisma.journalEntry.findUnique({
      where: { sourceType_sourceId: { sourceType: "SALE", sourceId: saleId } },
      include: { lines: { include: { account: { select: { systemRole: true } } } } },
    });
    assert.ok(afterRestock);
    const debit2 = afterRestock.lines.reduce((sum, line) => sum.add(line.debit), new Prisma.Decimal(0));
    const credit2 = afterRestock.lines.reduce((sum, line) => sum.add(line.credit), new Prisma.Decimal(0));
    assert.equal(money(debit2), money(credit2));
    const cogs = afterRestock.lines.find((line) => line.account.systemRole === "COGS")?.debit ?? 0;
    const inventory = afterRestock.lines.find((line) => line.account.systemRole === "INVENTORY")?.credit ?? 0;
    assert.equal(money(cogs), money(inventory));

    const restockAllow = await call("/api/purchases/lines", {
      method: "POST",
      token,
      body: {
        supplierId: supplier.id,
        purchaseDate: "2026-10-04",
        sequence: 1,
        itemId,
        unitId,
        quantity: "20",
        unitPrice: "10",
        locationId: "loc_main",
        entrySource: "GRID",
      },
    });
    assert.equal(restockAllow.status, 201, JSON.stringify(restockAllow.body));
    await prisma.shopSetting.update({ where: { id: "shop" }, data: { negativeStockMode: "ALLOW" } });
    const allowed = await call("/api/sales/customer-invoice-t1", {
      method: "POST",
      token,
      body: {
        ...invoiceBody,
        saleDate: "2026-10-04",
        sequence: 1,
        lines: [
          { itemId, unitId, quantity: "12", unitPrice: "20", discountPercent: "0" },
          { itemId, unitId, quantity: "12", unitPrice: "20", discountPercent: "0" },
        ],
      },
    });
    assert.equal(allowed.status, 201, JSON.stringify(allowed.body));

    await prisma.shopSetting.update({ where: { id: "shop" }, data: { negativeStockMode: "BLOCK" } });
    const buyRace = await call("/api/purchases/lines", {
      method: "POST",
      token,
      body: {
        supplierId: supplier.id,
        purchaseDate: "2026-10-05",
        sequence: 1,
        itemId,
        unitId,
        quantity: "6",
        unitPrice: "10",
        locationId: "loc_main",
        entrySource: "GRID",
      },
    });
    assert.equal(buyRace.status, 201, JSON.stringify(buyRace.body));
    const raceBody = {
      customerId: customer.id,
      locationId: "loc_main",
      settlement: "FULL_CREDIT",
      saleSubtotalDiscountPercent: "0",
      lines: [{ itemId, unitId, quantity: "6", unitPrice: "20", discountPercent: "0" }],
    };
    const [raceA, raceB] = await Promise.all([
      call("/api/sales/customer-invoice-t1", { method: "POST", token, body: { ...raceBody, saleDate: "2026-10-06" } }),
      call("/api/sales/customer-invoice-t1", { method: "POST", token, body: { ...raceBody, saleDate: "2026-10-07" } }),
    ]);
    assert.deepEqual([raceA.status, raceB.status].sort(), [201, 409]);
  } finally {
    await prisma.shopSetting.updateMany({ data: { negativeStockMode: priorMode } });
    const sales = await prisma.saleTransaction.findMany({
      where: { customer: { name: { startsWith: stamp } } },
      select: { id: true },
    });
    const purchases = await prisma.purchaseTransaction.findMany({
      where: { supplier: { name: { startsWith: stamp } } },
      select: { id: true },
    });
    const saleIds = sales.map((row) => row.id);
    const purchaseIds = purchases.map((row) => row.id);
    const items = await prisma.item.findMany({ where: { name: { startsWith: stamp } }, select: { id: true } });
    const itemIds = items.map((row) => row.id);
    if (itemIds.length) {
      await prisma.stockLedgerEntry.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostAllocation.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostLayer.deleteMany({ where: { itemId: { in: itemIds } } });
    }
    const sourceIds = [...saleIds, ...purchaseIds];
    if (sourceIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: sourceIds } } });
    if (saleIds.length) {
      await prisma.saleLine.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
    }
    if (purchaseIds.length) {
      await prisma.purchaseLine.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
    }
    if (itemIds.length) await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
    await prisma.customer.deleteMany({ where: { name: { startsWith: stamp } } });
    await prisma.supplier.deleteMany({ where: { name: { startsWith: stamp } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: stamp } } });
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    await prisma.$disconnect();
  }
});
