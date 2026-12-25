import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { assignDisposableDatabase } from "./disposableDatabase.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test("GET returns can filter by voucher id and still apply buyer scoping", async () => {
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
  const stamp = `rlist-${Date.now()}`;
  const itemIds: string[] = [];
  const userIds: string[] = [];
  const buyerIds: string[] = [];

  async function call(pathName: string, token: string, body?: unknown, method = "POST") {
    const response = await fetch(`${base}${pathName}`, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as unknown) : null };
  }

  try {
    await ensureInventoryLocations();
    await ensureChartOfAccounts();
    const admin = await prisma.user.create({
      data: { email: `${stamp}-admin@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
    });
    const salesEntry = await prisma.user.create({
      data: {
        email: `${stamp}-sales@example.com`,
        passwordHash: "x",
        name: `${stamp}-sales`,
        role: "ENTRY",
        permissions: { rows: { sales: "own", purchases: "all" } },
      },
    });
    const purchaseEntry = await prisma.user.create({
      data: {
        email: `${stamp}-buy@example.com`,
        passwordHash: "x",
        name: `${stamp}-buy`,
        role: "ENTRY",
        permissions: { rows: { sales: "all", purchases: "own" } },
      },
    });
    userIds.push(admin.id, salesEntry.id, purchaseEntry.id);
    const buyerSales = await prisma.buyer.create({ data: { name: `${stamp}-sales`, userId: salesEntry.id } });
    const buyerSalesOther = await prisma.buyer.create({ data: { name: `${stamp}-sales-other` } });
    const buyerPurchase = await prisma.buyer.create({ data: { name: `${stamp}-buy`, userId: purchaseEntry.id } });
    const buyerPurchaseOther = await prisma.buyer.create({ data: { name: `${stamp}-buy-other` } });
    buyerIds.push(buyerSales.id, buyerSalesOther.id, buyerPurchase.id, buyerPurchaseOther.id);
    const adminToken = jwt.sign({ sub: admin.id, tokenVersion: 0 }, process.env.JWT_SECRET!);
    const salesToken = jwt.sign({ sub: salesEntry.id, tokenVersion: 0 }, process.env.JWT_SECRET!);
    const purchaseToken = jwt.sign({ sub: purchaseEntry.id, tokenVersion: 0 }, process.env.JWT_SECRET!);
    const supplier = await prisma.supplier.create({ data: { name: `${stamp}-sup` } });
    const customer = await prisma.customer.create({ data: { name: `${stamp}-cust` } });
    const warehouse = await prisma.inventoryLocation.findUniqueOrThrow({ where: { code: "WH01" } });

    const item = await call("/api/items", adminToken, {
      name: `${stamp}-item`,
      units: [{ code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" }],
    });
    assert.equal(item.status, 201, JSON.stringify(item.body));
    const itemId = String((item.body as { id: string }).id);
    const unitId = String(((item.body as { units: Array<{ id: string }> }).units[0]!).id);
    itemIds.push(itemId);

    async function postPurchase(sequence: number, buyerId: string) {
      const response = await call("/api/purchases/lines", adminToken, {
        supplierId: supplier.id,
        purchaseDate: "2026-11-01",
        sequence,
        itemId,
        unitId,
        quantity: "10",
        unitPrice: "10",
        discountPercent: "0",
        locationId: warehouse.id,
        entrySource: "GRID",
        buyerId,
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      return {
        lineId: String((response.body as { id: string }).id),
        transactionId: String((response.body as { transactionId: string }).transactionId),
      };
    }

    async function postSale(sequence: number, buyerId: string) {
      const response = await call("/api/sales/lines", adminToken, {
        customerId: customer.id,
        saleDate: "2026-11-02",
        sequence,
        itemId,
        unitId,
        quantity: "2",
        unitPrice: "20",
        discountPercent: "0",
        locationId: warehouse.id,
        entrySource: "GRID",
        buyerId,
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      return {
        lineId: String((response.body as { id: string }).id),
        transactionId: String((response.body as { transactionId: string }).transactionId),
      };
    }

    const purchaseA = await postPurchase(1, buyerPurchase.id);
    const purchaseB = await postPurchase(2, buyerPurchaseOther.id);
    const saleA = await postSale(1, buyerSales.id);
    const saleB = await postSale(2, buyerSalesOther.id);

    const saleReturnA = await call("/api/returns/sales", adminToken, {
      saleId: saleA.transactionId,
      returnDate: "2026-11-03",
      reason: `${stamp} sale A`,
      locationId: warehouse.id,
      lines: [{ sourceLineId: saleA.lineId, quantity: "1" }],
    });
    assert.equal(saleReturnA.status, 201, JSON.stringify(saleReturnA.body));
    const saleReturnB = await call("/api/returns/sales", adminToken, {
      saleId: saleB.transactionId,
      returnDate: "2026-11-03",
      reason: `${stamp} sale B`,
      locationId: warehouse.id,
      lines: [{ sourceLineId: saleB.lineId, quantity: "1" }],
    });
    assert.equal(saleReturnB.status, 201, JSON.stringify(saleReturnB.body));

    const purchaseReturnA = await call("/api/returns/purchases", adminToken, {
      purchaseId: purchaseA.transactionId,
      returnDate: "2026-11-03",
      reason: `${stamp} purchase A`,
      locationId: warehouse.id,
      lines: [{ sourceLineId: purchaseA.lineId, quantity: "1" }],
    });
    assert.equal(purchaseReturnA.status, 201, JSON.stringify(purchaseReturnA.body));
    const purchaseReturnB = await call("/api/returns/purchases", adminToken, {
      purchaseId: purchaseB.transactionId,
      returnDate: "2026-11-03",
      reason: `${stamp} purchase B`,
      locationId: warehouse.id,
      lines: [{ sourceLineId: purchaseB.lineId, quantity: "1" }],
    });
    assert.equal(purchaseReturnB.status, 201, JSON.stringify(purchaseReturnB.body));

    const saleAId = String((saleReturnA.body as { id: string }).id);
    const saleBId = String((saleReturnB.body as { id: string }).id);
    const purchaseAId = String((purchaseReturnA.body as { id: string }).id);
    const purchaseBId = String((purchaseReturnB.body as { id: string }).id);

    const salesForA = await call(`/api/returns/sales?saleId=${saleA.transactionId}`, adminToken, undefined, "GET");
    assert.equal(salesForA.status, 200, JSON.stringify(salesForA.body));
    const salesARows = salesForA.body as Array<{ id: string; saleId: string }>;
    assert.deepEqual(salesARows.map((row) => row.id), [saleAId]);
    assert.equal(salesARows[0]?.saleId, saleA.transactionId);

    const salesForB = await call(`/api/returns/sales?saleId=${saleB.transactionId}`, adminToken, undefined, "GET");
    assert.equal(salesForB.status, 200, JSON.stringify(salesForB.body));
    const salesBRows = salesForB.body as Array<{ id: string; saleId: string; appliedToTransactionId?: string | null }>;
    assert.equal(salesBRows.some((row) => row.id === saleBId), true);
    assert.equal(
      salesBRows.every((row) => row.saleId === saleB.transactionId || row.appliedToTransactionId === saleB.transactionId),
      true,
    );

    const purchasesForA = await call(
      `/api/returns/purchases?purchaseId=${purchaseA.transactionId}`,
      adminToken,
      undefined,
      "GET",
    );
    assert.equal(purchasesForA.status, 200, JSON.stringify(purchasesForA.body));
    const purchaseARows = purchasesForA.body as Array<{ id: string; purchaseId: string }>;
    assert.deepEqual(purchaseARows.map((row) => row.id), [purchaseAId]);
    assert.equal(purchaseARows[0]?.purchaseId, purchaseA.transactionId);

    const purchasesForB = await call(
      `/api/returns/purchases?purchaseId=${purchaseB.transactionId}`,
      adminToken,
      undefined,
      "GET",
    );
    assert.equal(purchasesForB.status, 200, JSON.stringify(purchasesForB.body));
    const purchaseBRows = purchasesForB.body as Array<{ id: string; purchaseId: string; appliedToTransactionId?: string | null }>;
    assert.equal(purchaseBRows.some((row) => row.id === purchaseBId), true);
    assert.equal(
      purchaseBRows.every((row) => row.purchaseId === purchaseB.transactionId || row.appliedToTransactionId === purchaseB.transactionId),
      true,
    );

    const scopedSalesA = await call(`/api/returns/sales?saleId=${saleA.transactionId}`, salesToken, undefined, "GET");
    assert.equal(scopedSalesA.status, 200, JSON.stringify(scopedSalesA.body));
    assert.deepEqual((scopedSalesA.body as Array<{ id: string }>).map((row) => row.id), [saleAId]);

    const scopedSalesB = await call(`/api/returns/sales?saleId=${saleB.transactionId}`, salesToken, undefined, "GET");
    assert.equal(scopedSalesB.status, 200, JSON.stringify(scopedSalesB.body));
    assert.equal((scopedSalesB.body as Array<{ id: string }>).some((row) => row.id === saleBId), false);

    const scopedSalesAll = await call("/api/returns/sales", salesToken, undefined, "GET");
    assert.equal(scopedSalesAll.status, 200, JSON.stringify(scopedSalesAll.body));
    const scopedSaleIds = (scopedSalesAll.body as Array<{ id: string }>).map((row) => row.id);
    assert.equal(scopedSaleIds.includes(saleAId), true);
    assert.equal(scopedSaleIds.includes(saleBId), false);

    const scopedPurchasesA = await call(
      `/api/returns/purchases?purchaseId=${purchaseA.transactionId}`,
      purchaseToken,
      undefined,
      "GET",
    );
    assert.equal(scopedPurchasesA.status, 200, JSON.stringify(scopedPurchasesA.body));
    assert.deepEqual((scopedPurchasesA.body as Array<{ id: string }>).map((row) => row.id), [purchaseAId]);

    const scopedPurchasesB = await call(
      `/api/returns/purchases?purchaseId=${purchaseB.transactionId}`,
      purchaseToken,
      undefined,
      "GET",
    );
    assert.equal(scopedPurchasesB.status, 200, JSON.stringify(scopedPurchasesB.body));
    assert.equal((scopedPurchasesB.body as Array<{ id: string }>).some((row) => row.id === purchaseBId), false);

    const scopedPurchasesAll = await call("/api/returns/purchases", purchaseToken, undefined, "GET");
    assert.equal(scopedPurchasesAll.status, 200, JSON.stringify(scopedPurchasesAll.body));
    const scopedPurchaseIds = (scopedPurchasesAll.body as Array<{ id: string }>).map((row) => row.id);
    assert.equal(scopedPurchaseIds.includes(purchaseAId), true);
    assert.equal(scopedPurchaseIds.includes(purchaseBId), false);
  } finally {
    server.close();
    const sales = await prisma.saleTransaction.findMany({
      where: { customer: { name: { contains: stamp } } },
      select: { id: true, returns: { select: { id: true } } },
    });
    const purchases = await prisma.purchaseTransaction.findMany({
      where: { supplier: { name: { contains: stamp } } },
      select: { id: true, returns: { select: { id: true } } },
    });
    const saleIds = sales.map((row) => row.id);
    const purchaseIds = purchases.map((row) => row.id);
    const sourceIds = [
      ...saleIds,
      ...purchaseIds,
      ...sales.flatMap((row) => row.returns.map((entry) => entry.id)),
      ...purchases.flatMap((row) => row.returns.map((entry) => entry.id)),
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
    if (buyerIds.length) {
      await prisma.buyer.deleteMany({ where: { id: { in: buyerIds } } });
    }
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});
