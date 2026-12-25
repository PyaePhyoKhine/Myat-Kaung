import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { Prisma } from "@prisma/client";
import { assignDisposableDatabase } from "./disposableDatabase.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test("PATCH voucher party is blocked by receipts, payments, or returns", async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const saleRoutes = (await import("../routes/sales.js")).default;
  const purchaseRoutes = (await import("../routes/purchases.js")).default;
  const itemRoutes = (await import("../routes/items.js")).default;
  const returnRoutes = (await import("../routes/returns.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/items", itemRoutes);
  app.use("/api/purchases", purchaseRoutes);
  app.use("/api/sales", saleRoutes);
  app.use("/api/returns", returnRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `vparty-${Date.now()}`;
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

  async function receivable(customerId: string): Promise<Prisma.Decimal> {
    const grouped = await prisma.saleTransaction.aggregate({
      where: { customerId },
      _sum: { totalAmount: true, receivedAmount: true, returnCredit: true },
    });
    return new Prisma.Decimal(grouped._sum.totalAmount ?? 0)
      .sub(grouped._sum.receivedAmount ?? 0)
      .sub(grouped._sum.returnCredit ?? 0);
  }

  async function payable(supplierId: string): Promise<Prisma.Decimal> {
    const grouped = await prisma.purchaseTransaction.aggregate({
      where: { supplierId },
      _sum: { totalAmount: true, paidAmount: true, returnCredit: true },
    });
    return new Prisma.Decimal(grouped._sum.totalAmount ?? 0)
      .sub(grouped._sum.paidAmount ?? 0)
      .sub(grouped._sum.returnCredit ?? 0);
  }

  try {
    await ensureInventoryLocations();
    await ensureChartOfAccounts();
    const user = await prisma.user.create({
      data: { email: `${stamp}@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
    });
    userIds.push(user.id);
    const token = jwt.sign({ sub: user.id, tokenVersion: 0 }, process.env.JWT_SECRET!);
    const supplierA = await prisma.supplier.create({ data: { name: `${stamp}-sup-a` } });
    const supplierB = await prisma.supplier.create({ data: { name: `${stamp}-sup-b` } });
    const customerA = await prisma.customer.create({ data: { name: `${stamp}-cust-a` } });
    const customerB = await prisma.customer.create({ data: { name: `${stamp}-cust-b` } });
    const created = await call("/api/items", token, {
      name: stamp,
      units: [{ code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" }],
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const itemId = String(created.body.id);
    itemIds.push(itemId);
    const unitId = String((created.body.units as Array<{ id: string }>)[0]!.id);
    const location = await prisma.inventoryLocation.findFirstOrThrow({ select: { id: true } });

    async function postPurchase(supplierId: string, date: string, quantity: string, sequence = 1) {
      const response = await call("/api/purchases/lines", token, {
        supplierId,
        purchaseDate: date,
        sequence,
        itemId,
        unitId,
        quantity,
        unitPrice: "10",
        discountPercent: "0",
        locationId: location.id,
        entrySource: "GRID",
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      return {
        lineId: String(response.body.id),
        transactionId: String(response.body.transactionId),
      };
    }

    async function postSale(customerId: string, date: string, quantity: string, sequence = 1) {
      const response = await call("/api/sales/lines", token, {
        customerId,
        saleDate: date,
        sequence,
        itemId,
        unitId,
        quantity,
        unitPrice: "20",
        discountPercent: "0",
        locationId: location.id,
        entrySource: "GRID",
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      return {
        lineId: String(response.body.id),
        transactionId: String(response.body.transactionId),
      };
    }

    await postPurchase(supplierA.id, "2026-08-01", "80");

    const paidSale = await postSale(customerA.id, "2026-08-10", "4");
    const salePayment = await call(`/api/sales/transactions/${paidSale.transactionId}/payments`, token, {
      paymentDate: "2026-08-10",
      amount: "20",
    });
    assert.equal(salePayment.status, 201, JSON.stringify(salePayment.body));
    const paidSaleMove = await call(
      `/api/sales/transactions/${paidSale.transactionId}`,
      token,
      { customerId: customerB.id },
      "PATCH",
    );
    assert.equal(paidSaleMove.status, 409, JSON.stringify(paidSaleMove.body));
    assert.equal(paidSaleMove.body.error, "ငွေရစာရင်းရှိလို့ ဝယ်သူ/ဖောက်သည် မပြောင်းနိုင်ပါ");
    assert.equal(
      (await prisma.saleTransaction.findUniqueOrThrow({ where: { id: paidSale.transactionId } })).customerId,
      customerA.id,
    );
    const paidSaleDate = await call(
      `/api/sales/transactions/${paidSale.transactionId}`,
      token,
      { saleDate: "2026-08-11" },
      "PATCH",
    );
    assert.equal(paidSaleDate.status, 200, JSON.stringify(paidSaleDate.body));
    const paidSaleAfterDate = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: paidSale.transactionId } });
    assert.equal(paidSaleAfterDate.customerId, customerA.id);
    assert.equal(paidSaleAfterDate.saleDate.toISOString().slice(0, 10), "2026-08-11");

    const returnedSale = await postSale(customerA.id, "2026-08-12", "3");
    const saleReturn = await call("/api/returns/sales", token, {
      saleId: returnedSale.transactionId,
      returnDate: "2026-08-12",
      reason: `${stamp} sale return`,
      locationId: location.id,
      lines: [{ sourceLineId: returnedSale.lineId, quantity: "1" }],
    });
    assert.equal(saleReturn.status, 201, JSON.stringify(saleReturn.body));
    const returnedSaleMove = await call(
      `/api/sales/transactions/${returnedSale.transactionId}`,
      token,
      { customerId: customerB.id },
      "PATCH",
    );
    assert.equal(returnedSaleMove.status, 409, JSON.stringify(returnedSaleMove.body));
    assert.equal(returnedSaleMove.body.error, "ပြန်အမ်းစာရင်းရှိလို့ ဝယ်သူ/ဖောက်သည် မပြောင်းနိုင်ပါ");
    assert.equal(
      (await prisma.saleTransaction.findUniqueOrThrow({ where: { id: returnedSale.transactionId } })).customerId,
      customerA.id,
    );

    const openSale = await postSale(customerA.id, "2026-08-13", "5");
    const receivableABefore = await receivable(customerA.id);
    const receivableBBefore = await receivable(customerB.id);
    const openSaleMove = await call(
      `/api/sales/transactions/${openSale.transactionId}`,
      token,
      { customerId: customerB.id },
      "PATCH",
    );
    assert.equal(openSaleMove.status, 200, JSON.stringify(openSaleMove.body));
    assert.equal(String(openSaleMove.body.customerId), customerB.id);
    assert.equal((await receivable(customerA.id)).toFixed(2), receivableABefore.sub(100).toFixed(2));
    assert.equal((await receivable(customerB.id)).toFixed(2), receivableBBefore.add(100).toFixed(2));
    const saleJournal = await prisma.journalEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "SALE", sourceId: openSale.transactionId } },
    });
    assert.equal(saleJournal.memo?.includes(customerB.name), true);
    assert.equal(saleJournal.memo?.includes(customerA.name), false);

    const paidPurchase = await postPurchase(supplierA.id, "2026-08-14", "4");
    const purchasePayment = await call(`/api/purchases/transactions/${paidPurchase.transactionId}/payments`, token, {
      paymentDate: "2026-08-14",
      amount: "10",
    });
    assert.equal(purchasePayment.status, 201, JSON.stringify(purchasePayment.body));
    const paidPurchaseMove = await call(
      `/api/purchases/transactions/${paidPurchase.transactionId}`,
      token,
      { supplierId: supplierB.id },
      "PATCH",
    );
    assert.equal(paidPurchaseMove.status, 409, JSON.stringify(paidPurchaseMove.body));
    assert.equal(paidPurchaseMove.body.error, "ငွေပေးမှတ်တမ်းရှိလို့ ဖြန့်ဖြူးရောင်းချသူ မပြောင်းနိုင်ပါ");
    assert.equal(
      (await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: paidPurchase.transactionId } })).supplierId,
      supplierA.id,
    );
    const paidPurchaseDate = await call(
      `/api/purchases/transactions/${paidPurchase.transactionId}`,
      token,
      { purchaseDate: "2026-08-15" },
      "PATCH",
    );
    assert.equal(paidPurchaseDate.status, 200, JSON.stringify(paidPurchaseDate.body));
    const paidPurchaseAfterDate = await prisma.purchaseTransaction.findUniqueOrThrow({
      where: { id: paidPurchase.transactionId },
    });
    assert.equal(paidPurchaseAfterDate.supplierId, supplierA.id);
    assert.equal(paidPurchaseAfterDate.purchaseDate.toISOString().slice(0, 10), "2026-08-15");

    const returnedPurchase = await postPurchase(supplierA.id, "2026-08-16", "3");
    const purchaseReturn = await call("/api/returns/purchases", token, {
      purchaseId: returnedPurchase.transactionId,
      returnDate: "2026-08-16",
      reason: `${stamp} purchase return`,
      locationId: location.id,
      lines: [{ sourceLineId: returnedPurchase.lineId, quantity: "1" }],
    });
    assert.equal(purchaseReturn.status, 201, JSON.stringify(purchaseReturn.body));
    const returnedPurchaseMove = await call(
      `/api/purchases/transactions/${returnedPurchase.transactionId}`,
      token,
      { supplierId: supplierB.id },
      "PATCH",
    );
    assert.equal(returnedPurchaseMove.status, 409, JSON.stringify(returnedPurchaseMove.body));
    assert.equal(returnedPurchaseMove.body.error, "ပြန်အမ်းစာရင်းရှိလို့ ဖြန့်ဖြူးရောင်းချသူ မပြောင်းနိုင်ပါ");
    assert.equal(
      (await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: returnedPurchase.transactionId } })).supplierId,
      supplierA.id,
    );

    const openPurchase = await postPurchase(supplierA.id, "2026-08-17", "5");
    const payableABefore = await payable(supplierA.id);
    const payableBBefore = await payable(supplierB.id);
    const openPurchaseMove = await call(
      `/api/purchases/transactions/${openPurchase.transactionId}`,
      token,
      { supplierId: supplierB.id },
      "PATCH",
    );
    assert.equal(openPurchaseMove.status, 200, JSON.stringify(openPurchaseMove.body));
    assert.equal(String(openPurchaseMove.body.supplierId), supplierB.id);
    assert.equal((await payable(supplierA.id)).toFixed(2), payableABefore.sub(50).toFixed(2));
    assert.equal((await payable(supplierB.id)).toFixed(2), payableBBefore.add(50).toFixed(2));
    const purchaseJournal = await prisma.journalEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "PURCHASE", sourceId: openPurchase.transactionId } },
    });
    assert.equal(purchaseJournal.memo?.includes(supplierB.name), true);
    assert.equal(purchaseJournal.memo?.includes(supplierA.name), false);
  } finally {
    server.close();
    const sales = await prisma.saleTransaction.findMany({
      where: { customer: { name: { contains: stamp } } },
      select: { id: true, returns: { select: { id: true } }, payments: { select: { id: true } } },
    });
    const purchases = await prisma.purchaseTransaction.findMany({
      where: { supplier: { name: { contains: stamp } } },
      select: { id: true, returns: { select: { id: true } }, payments: { select: { id: true } } },
    });
    const saleIds = sales.map((row) => row.id);
    const purchaseIds = purchases.map((row) => row.id);
    const sourceIds = [
      ...saleIds,
      ...purchaseIds,
      ...sales.flatMap((row) => row.returns.map((entry) => entry.id)),
      ...sales.flatMap((row) => row.payments.map((entry) => entry.id)),
      ...purchases.flatMap((row) => row.returns.map((entry) => entry.id)),
      ...purchases.flatMap((row) => row.payments.map((entry) => entry.id)),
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
    await prisma.customer.deleteMany({ where: { name: { contains: stamp } } });
    await prisma.supplier.deleteMany({ where: { name: { contains: stamp } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});
