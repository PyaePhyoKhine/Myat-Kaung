import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test("POST /lines without locationId keeps the voucher warehouse", async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const saleRoutes = (await import("../routes/sales.js")).default;
  const purchaseRoutes = (await import("../routes/purchases.js")).default;
  const itemRoutes = (await import("../routes/items.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/items", itemRoutes);
  app.use("/api/sales", saleRoutes);
  app.use("/api/purchases", purchaseRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `loc-${Date.now()}`;
  const itemIds: string[] = [];
  const userIds: string[] = [];

  async function call(pathName: string, token: string, body?: unknown, method = "POST") {
    const response = await fetch(`${base}${pathName}`, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
  }

  try {
    await ensureInventoryLocations();
    await ensureChartOfAccounts();
    const user = await prisma.user.create({
      data: { email: `${stamp}@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
    });
    userIds.push(user.id);
    const token = jwt.sign(
      { sub: user.id, email: user.email, role: "ADMIN", tokenVersion: 0 },
      process.env.JWT_SECRET!,
    );
    const supplier = await prisma.supplier.create({ data: { name: stamp } });
    const customer = await prisma.customer.create({ data: { name: stamp } });
    const created = await call("/api/items", token, {
      name: `${stamp}-item`,
      units: [{ code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" }],
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const itemId = String(created.body.id);
    itemIds.push(itemId);
    const unitId = String((created.body.units as Array<{ id: string }>)[0]!.id);
    const warehouse = "loc_wh01";

    const firstPurchase = await call("/api/purchases/lines", token, {
      supplierId: supplier.id,
      purchaseDate: "2026-08-01",
      sequence: 1,
      itemId,
      unitId,
      quantity: "4",
      unitPrice: "10",
      locationId: warehouse,
      entrySource: "COMPANY_INVOICE_T3",
    });
    assert.equal(firstPurchase.status, 201, JSON.stringify(firstPurchase.body));
    const purchaseTxId = String(firstPurchase.body.transactionId);
    const purchaseLineId = String(firstPurchase.body.id);
    const purchaseBefore = await prisma.stockLedgerEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "PURCHASE_LINE", sourceId: purchaseLineId } },
    });
    assert.equal(purchaseBefore.locationId, warehouse);

    const addedPurchase = await call("/api/purchases/lines", token, {
      supplierId: supplier.id,
      purchaseDate: "2026-08-01",
      sequence: 1,
      itemId,
      unitId,
      quantity: "1",
      unitPrice: "10",
      entrySource: "COMPANY_INVOICE_T3",
    });
    assert.equal(addedPurchase.status, 201, JSON.stringify(addedPurchase.body));
    assert.equal((await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: purchaseTxId } })).locationId, warehouse);
    assert.equal(
      (await prisma.stockLedgerEntry.findUniqueOrThrow({
        where: { sourceType_sourceId: { sourceType: "PURCHASE_LINE", sourceId: purchaseLineId } },
      })).locationId,
      warehouse,
    );
    assert.equal(
      (await prisma.stockLedgerEntry.findUniqueOrThrow({
        where: { sourceType_sourceId: { sourceType: "PURCHASE_LINE", sourceId: String(addedPurchase.body.id) } },
      })).locationId,
      warehouse,
    );

    const firstSale = await call("/api/sales/lines", token, {
      customerId: customer.id,
      saleDate: "2026-08-02",
      sequence: 1,
      itemId,
      unitId,
      quantity: "1",
      unitPrice: "20",
      locationId: warehouse,
      entrySource: "CUSTOMER_INVOICE_T1",
    });
    assert.equal(firstSale.status, 201, JSON.stringify(firstSale.body));
    const saleTxId = String(firstSale.body.transactionId);
    const saleLineId = String(firstSale.body.id);
    assert.equal(
      (await prisma.stockLedgerEntry.findUniqueOrThrow({
        where: { sourceType_sourceId: { sourceType: "SALE_LINE", sourceId: saleLineId } },
      })).locationId,
      warehouse,
    );

    const addedSale = await call("/api/sales/lines", token, {
      customerId: customer.id,
      saleDate: "2026-08-02",
      sequence: 1,
      itemId,
      unitId,
      quantity: "1",
      unitPrice: "20",
      entrySource: "CUSTOMER_INVOICE_T1",
    });
    assert.equal(addedSale.status, 201, JSON.stringify(addedSale.body));
    assert.equal((await prisma.saleTransaction.findUniqueOrThrow({ where: { id: saleTxId } })).locationId, warehouse);
    assert.equal(
      (await prisma.stockLedgerEntry.findUniqueOrThrow({
        where: { sourceType_sourceId: { sourceType: "SALE_LINE", sourceId: saleLineId } },
      })).locationId,
      warehouse,
    );
    assert.equal(
      (await prisma.stockLedgerEntry.findUniqueOrThrow({
        where: { sourceType_sourceId: { sourceType: "SALE_LINE", sourceId: String(addedSale.body.id) } },
      })).locationId,
      warehouse,
    );
  } finally {
    server.close();
    const sales = await prisma.saleTransaction.findMany({
      where: { customer: { name: stamp } },
      select: { id: true, payments: { select: { id: true } }, returns: { select: { id: true } } },
    });
    const purchases = await prisma.purchaseTransaction.findMany({
      where: { supplier: { name: stamp } },
      select: { id: true, payments: { select: { id: true } }, returns: { select: { id: true } } },
    });
    const sourceIds = [
      ...sales.flatMap((row) => [row.id, ...row.payments.map((payment) => payment.id), ...row.returns.map((entry) => entry.id)]),
      ...purchases.flatMap((row) => [row.id, ...row.payments.map((payment) => payment.id), ...row.returns.map((entry) => entry.id)]),
    ];
    if (itemIds.length) {
      await prisma.stockLedgerEntry.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostAllocation.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostLayer.deleteMany({ where: { itemId: { in: itemIds } } });
    }
    if (sourceIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: sourceIds } } });
    const saleIds = sales.map((row) => row.id);
    const purchaseIds = purchases.map((row) => row.id);
    if (saleIds.length) {
      await prisma.salePayment.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleLine.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
    }
    if (purchaseIds.length) {
      await prisma.purchasePayment.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseLine.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
    }
    if (itemIds.length) await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
    await prisma.customer.deleteMany({ where: { name: stamp } });
    await prisma.supplier.deleteMany({ where: { name: stamp } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});
