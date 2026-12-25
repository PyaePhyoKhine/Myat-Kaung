import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { Prisma } from "@prisma/client";
import { assignDisposableDatabase } from "./disposableDatabase.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");
assignDisposableDatabase();
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";

const database = new URL(testDatabaseUrl);
console.log(
  `disposable database ${decodeURIComponent(database.pathname.replace(/^\//, ""))} @ ${database.hostname}:${database.port || "5432"}`,
);

test("changing the item on a saved sale line updates that line", async () => {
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
  const stamp = `sitem-${Date.now()}`;
  const itemIds: string[] = [];
  const userIds: string[] = [];
  const trackedSourceIds: string[] = [];

  async function call(pathName: string, token: string, body?: unknown, method = "POST") {
    const response = await fetch(`${base}${pathName}`, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
  }

  async function ledgerQty(itemId: string) {
    const rows = await prisma.stockLedgerEntry.findMany({ where: { itemId } });
    return rows.reduce((sum, row) => sum.add(row.qtyBase), new Prisma.Decimal(0)).toFixed(6);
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
    const supplier = await prisma.supplier.create({ data: { name: `${stamp}-alpha` } });
    const customer = await prisma.customer.create({ data: { name: `${stamp}-buyer` } });
    const warehouse = await prisma.inventoryLocation.findUniqueOrThrow({ where: { code: "WH01" } });

    async function makeItem(label: string) {
      const created = await call("/api/items", token, {
        name: `${stamp}-${label}`,
        units: [{ code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" }],
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const itemId = String(created.body.id);
      itemIds.push(itemId);
      return { itemId, unitId: String((created.body.units as Array<{ id: string }>)[0]!.id) };
    }

    async function postPurchase(item: { itemId: string; unitId: string }, quantity: string) {
      const response = await call("/api/purchases/lines", token, {
        supplierId: supplier.id,
        purchaseDate: "2026-09-01",
        sequence: 1,
        itemId: item.itemId,
        unitId: item.unitId,
        quantity,
        unitPrice: "10",
        discountPercent: "0",
        locationId: warehouse.id,
        entrySource: "GRID",
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      trackedSourceIds.push(String(response.body.transactionId));
    }

    async function postSale(
      item: { itemId: string; unitId: string },
      date: string,
      quantity: string,
      unitPrice = "10",
    ) {
      const response = await call("/api/sales/lines", token, {
        customerId: customer.id,
        saleDate: date,
        sequence: 1,
        itemId: item.itemId,
        unitId: item.unitId,
        quantity,
        unitPrice,
        discountPercent: "0",
        locationId: warehouse.id,
        entrySource: "GRID",
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      const transactionId = String(response.body.transactionId);
      trackedSourceIds.push(transactionId);
      return { lineId: String(response.body.id), transactionId };
    }

    const itemA = await makeItem("alpha");
    const itemB = await makeItem("beta");
    const itemC = await makeItem("sibling");
    await postPurchase(itemA, "10");
    await postPurchase(itemB, "10");
    await postPurchase(itemC, "10");
    const source = await postSale(itemA, "2026-10-01", "2");
    const sibling = await postSale(itemC, "2026-10-01", "1");
    assert.equal(sibling.transactionId, source.transactionId);

    const ledgerBefore = await prisma.stockLedgerEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "SALE_LINE", sourceId: source.lineId } },
    });
    const siblingLedgerBefore = await prisma.stockLedgerEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "SALE_LINE", sourceId: sibling.lineId } },
    });
    assert.equal(ledgerBefore.itemId, itemA.itemId);
    assert.equal(ledgerBefore.locationId, warehouse.id);
    assert.equal(ledgerBefore.qtyBase.toFixed(6), "-2.000000");
    assert.equal(await ledgerQty(itemA.itemId), "8.000000");
    assert.equal(await ledgerQty(itemB.itemId), "10.000000");
    assert.equal(await ledgerQty(itemC.itemId), "9.000000");

    const paid = await call(
      `/api/sales/transactions/${source.transactionId}/payments`,
      token,
      { paymentDate: "2026-10-01", amount: "5" },
    );
    assert.equal(paid.status, 201, JSON.stringify(paid.body));

    const wrongUnit = await call(
      `/api/sales/lines/${source.lineId}`,
      token,
      {
        itemId: itemB.itemId,
        unitId: itemA.unitId,
        quantity: "2",
        unitPrice: "10",
        discountPercent: "0",
      },
      "PATCH",
    );
    assert.equal(wrongUnit.status, 400, JSON.stringify(wrongUnit.body));
    assert.equal(wrongUnit.body.error, "Invalid unit for item");
    const stillOriginal = await prisma.saleLine.findUniqueOrThrow({ where: { id: source.lineId } });
    assert.equal(stillOriginal.itemId, itemA.itemId);

    const changed = await call(
      `/api/sales/lines/${source.lineId}`,
      token,
      {
        itemId: itemB.itemId,
        unitId: itemB.unitId,
        quantity: "2",
        unitPrice: "15",
        discountPercent: "0",
        saleDate: "2026-10-01",
        sequence: 1,
      },
      "PATCH",
    );
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal(String(changed.body.id), source.lineId);
    assert.equal(String(changed.body.transactionId), source.transactionId);
    assert.equal(String(changed.body.itemId), itemB.itemId);

    const lines = await prisma.saleLine.findMany({
      where: { transactionId: source.transactionId },
      orderBy: { createdAt: "asc" },
    });
    assert.deepEqual(
      lines.map((line) => line.id),
      [source.lineId, sibling.lineId],
    );
    assert.equal(lines[0]?.itemId, itemB.itemId);
    assert.equal(lines[1]?.itemId, itemC.itemId);
    const voucher = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: source.transactionId } });
    assert.equal(voucher.totalAmount.toFixed(2), "40.00");
    assert.equal(voucher.locationId, warehouse.id);
    assert.equal(await prisma.salePayment.count({ where: { transactionId: source.transactionId } }), 1);

    const ledgerAfter = await prisma.stockLedgerEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "SALE_LINE", sourceId: source.lineId } },
    });
    assert.equal(ledgerAfter.id, ledgerBefore.id);
    assert.equal(ledgerAfter.itemId, itemB.itemId);
    assert.equal(ledgerAfter.locationId, ledgerBefore.locationId);
    assert.equal(ledgerAfter.qtyBase.toFixed(6), "-2.000000");
    const oldItemLedger = await prisma.stockLedgerEntry.findMany({
      where: { itemId: itemA.itemId, sourceType: "SALE_LINE", sourceId: source.lineId },
    });
    assert.equal(oldItemLedger.length, 0);
    const siblingLedgerAfter = await prisma.stockLedgerEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "SALE_LINE", sourceId: sibling.lineId } },
    });
    assert.equal(siblingLedgerAfter.id, siblingLedgerBefore.id);
    assert.equal(siblingLedgerAfter.itemId, itemC.itemId);
    assert.equal(siblingLedgerAfter.locationId, siblingLedgerBefore.locationId);
    assert.equal(siblingLedgerAfter.qtyBase.toFixed(6), siblingLedgerBefore.qtyBase.toFixed(6));
    assert.equal(await ledgerQty(itemA.itemId), "10.000000");
    assert.equal(await ledgerQty(itemB.itemId), "8.000000");
    assert.equal(await ledgerQty(itemC.itemId), "9.000000");

    const layerA = await prisma.inventoryCostLayer.findMany({ where: { itemId: itemA.itemId } });
    const layerB = await prisma.inventoryCostLayer.findMany({ where: { itemId: itemB.itemId } });
    assert.equal(layerA.length, 1);
    assert.equal(layerA[0]?.qtyRemaining.toFixed(6), "10.000000");
    assert.equal(layerA[0]?.locationId, warehouse.id);
    assert.equal(layerB.length, 1);
    assert.equal(layerB[0]?.qtyRemaining.toFixed(6), "8.000000");
    assert.equal(layerB[0]?.locationId, warehouse.id);
    const oldAlloc = await prisma.inventoryCostAllocation.findMany({
      where: { itemId: itemA.itemId, sourceType: "SALE_LINE", sourceId: source.lineId },
    });
    const newAlloc = await prisma.inventoryCostAllocation.findMany({
      where: { itemId: itemB.itemId, sourceType: "SALE_LINE", sourceId: source.lineId },
    });
    assert.equal(oldAlloc.length, 0);
    assert.equal(newAlloc.length, 1);
    assert.equal(newAlloc[0]?.qty.toFixed(6), "2.000000");

    const session = await call(`/api/sales/transactions/${source.transactionId}/session`, token, undefined, "GET");
    assert.equal(session.status, 200, JSON.stringify(session.body));
    const sessionLines = (session.body.transactions as Array<{ lines: Array<{ id: string; itemId: string }> }>).flatMap(
      (row) => row.lines,
    );
    assert.deepEqual(
      sessionLines.map((line) => [line.id, line.itemId]),
      [
        [source.lineId, itemB.itemId],
        [sibling.lineId, itemC.itemId],
      ],
    );

    const returnedItem = await makeItem("returned");
    const replacement = await makeItem("replacement");
    await postPurchase(returnedItem, "10");
    const returnedLine = await postSale(returnedItem, "2026-10-02", "2");
    const salesReturn = await call("/api/returns/sales", token, {
      saleId: returnedLine.transactionId,
      returnDate: "2026-10-02",
      reason: `${stamp} return`,
      locationId: warehouse.id,
      lines: [{ sourceLineId: returnedLine.lineId, quantity: "1" }],
    });
    assert.equal(salesReturn.status, 201, JSON.stringify(salesReturn.body));
    trackedSourceIds.push(String(salesReturn.body.id));
    const blocked = await call(
      `/api/sales/lines/${returnedLine.lineId}`,
      token,
      {
        itemId: replacement.itemId,
        unitId: replacement.unitId,
        quantity: "2",
        unitPrice: "10",
        discountPercent: "0",
      },
      "PATCH",
    );
    assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
    assert.equal(blocked.body.error, "ပြန်အမ်းစာရင်းရှိလို့ မပြင်နိုင်ပါ");
    const unchanged = await prisma.saleLine.findUniqueOrThrow({ where: { id: returnedLine.lineId } });
    assert.equal(unchanged.itemId, returnedItem.itemId);
    const blockedLedger = await prisma.stockLedgerEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "SALE_LINE", sourceId: returnedLine.lineId } },
    });
    assert.equal(blockedLedger.itemId, returnedItem.itemId);
    assert.equal(blockedLedger.locationId, warehouse.id);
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
      ...new Set([
        ...saleIds,
        ...purchaseIds,
        ...trackedSourceIds,
        ...sales.flatMap((row) => row.returns.map((entry) => entry.id)),
        ...sales.flatMap((row) => row.payments.map((entry) => entry.id)),
        ...purchases.flatMap((row) => row.returns.map((entry) => entry.id)),
        ...purchases.flatMap((row) => row.payments.map((entry) => entry.id)),
      ]),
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
