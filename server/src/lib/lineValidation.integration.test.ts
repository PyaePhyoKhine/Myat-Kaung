import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { Prisma } from "@prisma/client";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test("sale and purchase line validation rejects bad discount/price and protects returned lines", async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const { replayItems } = await import("./fifo.js");
  const { syncPurchaseLineToLedger } = await import("./stockLedger.js");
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
  const stamp = `line-${Date.now()}`;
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
    const { defaultCashMoneyAccountId } = await import("./shopSettings.js");
    const cashId = await defaultCashMoneyAccountId();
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
      name: stamp,
      units: [{ code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" }],
    });
    assert.equal(created.status, 201);
    const itemId = String(created.body.id);
    itemIds.push(itemId);
    const unitId = String((created.body.units as Array<{ id: string }>)[0]!.id);
    const location = await prisma.inventoryLocation.findFirstOrThrow({ select: { id: true } });

    const purchase = await prisma.purchaseTransaction.create({
      data: {
        supplierId: supplier.id,
        purchaseDate: new Date("2026-01-01T12:00:00.000Z"),
        sequence: 1,
        totalAmount: "200.00",
        locationId: location.id,
        lines: {
          create: {
            itemId,
            unitId,
            quantity: "20",
            unitPrice: "10",
            discountPercent: "0",
            lineAmount: "200.00",
            sortOrder: 0,
          },
        },
      },
      include: { lines: true },
    });
    await syncPurchaseLineToLedger(purchase.lines[0]!.id);
    await replayItems(prisma, [itemId]);

    const badDiscount = await call("/api/sales/lines", token, {
      customerId: customer.id,
      saleDate: "2026-04-01",
      itemId,
      unitId,
      quantity: "1",
      unitPrice: "20",
      discountPercent: "150",
      locationId: location.id,
    });
    assert.equal(badDiscount.status, 400);

    const badPrice = await call("/api/sales/lines", token, {
      customerId: customer.id,
      saleDate: "2026-04-01",
      itemId,
      unitId,
      quantity: "1",
      unitPrice: "not-a-number",
      locationId: location.id,
    });
    assert.equal(badPrice.status, 400);

    const saleLine = await call("/api/sales/lines", token, {
      customerId: customer.id,
      saleDate: "2026-04-01",
      itemId,
      unitId,
      quantity: "4",
      unitPrice: "20",
      discountPercent: "0",
      locationId: location.id,
    });
    assert.equal(saleLine.status, 201, JSON.stringify(saleLine.body));
    const saleLineId = String(saleLine.body.id);
    const saleTxId = String(saleLine.body.transactionId);

    await prisma.salesReturn.create({
      data: {
        saleId: saleTxId,
        returnDate: new Date("2026-04-02T12:00:00.000Z"),
        sequence: 1,
        reason: "test-return",
        locationId: location.id,
        totalAmount: "40.00",
        arReduction: "40.00",
        refundAmount: "0",
        lines: {
          create: {
            saleLineId,
            itemId,
            unitId,
            quantity: "2",
            unitPrice: "20",
            discountPercent: "0",
            lineAmount: "40.00",
            sortOrder: 0,
          },
        },
      },
    });

    const patchQty = await call(`/api/sales/lines/${saleLineId}`, token, { quantity: "1" }, "PATCH");
    assert.equal(patchQty.status, 409);
    assert.equal(patchQty.body.error, "ပြန်အမ်းစာရင်းရှိလို့ မပြင်နိုင်ပါ");

    const patchPrice = await call(`/api/sales/lines/${saleLineId}`, token, { unitPrice: "25" }, "PATCH");
    assert.equal(patchPrice.status, 409);

    const delLine = await call(`/api/sales/lines/${saleLineId}`, token, undefined, "DELETE");
    assert.equal(delLine.status, 409);
    assert.equal(delLine.body.error, "ပြန်အမ်းစာရင်းရှိလို့ မဖျက်နိုင်ပါ");

    const delTxWithReturn = await call(`/api/sales/transactions/${saleTxId}`, token, undefined, "DELETE");
    assert.equal(delTxWithReturn.status, 409);
    assert.equal(delTxWithReturn.body.error, "ပြန်အမ်းစာရင်းရှိလို့ မဖျက်နိုင်ပါ");

    const purchaseBad = await call("/api/purchases/lines", token, {
      supplierId: supplier.id,
      purchaseDate: "2026-04-03",
      itemId,
      unitId,
      quantity: "3",
      unitPrice: "10",
      discountPercent: "101",
    });
    assert.equal(purchaseBad.status, 400);

    const paid = await call("/api/sales/lines", token, {
      customerId: customer.id,
      saleDate: "2026-04-10",
      itemId,
      unitId,
      quantity: "1",
      unitPrice: "20",
      locationId: location.id,
    });
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    const paidTxId = String(paid.body.transactionId);
    await prisma.salePayment.create({
      data: {
        transactionId: paidTxId,
        paymentDate: new Date("2026-04-11T12:00:00.000Z"),
        amount: new Prisma.Decimal("5.00"),
        moneyAccountId: cashId,
      },
    });
    const delPaid = await call(`/api/sales/transactions/${paidTxId}`, token, undefined, "DELETE");
    assert.equal(delPaid.status, 409);
    assert.equal(delPaid.body.error, "ငွေရစာရင်းအရင်ဖျက်ပါ");
  } finally {
    server.close();
    const sales = await prisma.saleTransaction.findMany({
      where: { customer: { name: stamp } },
      select: {
        id: true,
        payments: { select: { id: true } },
        returns: { select: { id: true } },
      },
    });
    const purchases = await prisma.purchaseTransaction.findMany({
      where: { supplier: { name: stamp } },
      select: {
        id: true,
        payments: { select: { id: true } },
        returns: { select: { id: true } },
      },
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
    if (itemIds.length) {
      await prisma.salesReturnLine.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.purchaseReturnLine.deleteMany({ where: { itemId: { in: itemIds } } });
    }
    const saleIds = sales.map((row) => row.id);
    const purchaseIds = purchases.map((row) => row.id);
    if (saleIds.length) {
      await prisma.salesReturn.deleteMany({ where: { saleId: { in: saleIds } } });
      await prisma.salePayment.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleLine.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
    }
    if (purchaseIds.length) {
      await prisma.purchaseReturn.deleteMany({ where: { purchaseId: { in: purchaseIds } } });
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
