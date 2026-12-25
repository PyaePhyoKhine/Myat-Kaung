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

test("changing the item on a saved purchase line updates that line", async () => {
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const purchaseRoutes = (await import("../routes/purchases.js")).default;
  const itemRoutes = (await import("../routes/items.js")).default;
  const returnRoutes = (await import("../routes/returns.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/items", itemRoutes);
  app.use("/api/purchases", purchaseRoutes);
  app.use("/api/returns", returnRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `pitem-${Date.now()}`;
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

    async function postLine(item: { itemId: string; unitId: string }, date: string, quantity: string) {
      const response = await call("/api/purchases/lines", token, {
        supplierId: supplier.id,
        purchaseDate: date,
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
      const transactionId = String(response.body.transactionId);
      trackedSourceIds.push(transactionId);
      return { lineId: String(response.body.id), transactionId };
    }

    const itemA = await makeItem("alpha");
    const itemB = await makeItem("beta");
    const itemC = await makeItem("sibling");
    const source = await postLine(itemA, "2026-10-01", "2");
    const sibling = await postLine(itemC, "2026-10-01", "1");
    assert.equal(sibling.transactionId, source.transactionId);

    const ledgerBefore = await prisma.stockLedgerEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "PURCHASE_LINE", sourceId: source.lineId } },
    });
    const siblingLedgerBefore = await prisma.stockLedgerEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "PURCHASE_LINE", sourceId: sibling.lineId } },
    });
    assert.equal(ledgerBefore.itemId, itemA.itemId);
    assert.equal(ledgerBefore.locationId, warehouse.id);

    const changed = await call(
      `/api/purchases/lines/${source.lineId}`,
      token,
      {
        itemId: itemB.itemId,
        unitId: itemB.unitId,
        quantity: "2",
        unitPrice: "15",
        discountPercent: "0",
        purchaseDate: "2026-10-01",
        sequence: 1,
        supplierId: supplier.id,
      },
      "PATCH",
    );
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal(String(changed.body.id), source.lineId);
    assert.equal(String(changed.body.transactionId), source.transactionId);
    assert.equal(String(changed.body.itemId), itemB.itemId);

    const lines = await prisma.purchaseLine.findMany({
      where: { transactionId: source.transactionId },
      orderBy: { createdAt: "asc" },
    });
    assert.deepEqual(
      lines.map((line) => line.id),
      [source.lineId, sibling.lineId],
    );
    assert.equal(lines[0]?.itemId, itemB.itemId);
    assert.equal(lines[1]?.itemId, itemC.itemId);
    const voucher = await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: source.transactionId } });
    assert.equal(voucher.totalAmount.toFixed(2), "40.00");
    assert.equal(voucher.locationId, warehouse.id);

    const ledgerAfter = await prisma.stockLedgerEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "PURCHASE_LINE", sourceId: source.lineId } },
    });
    assert.equal(ledgerAfter.id, ledgerBefore.id);
    assert.equal(ledgerAfter.itemId, itemB.itemId);
    assert.equal(ledgerAfter.locationId, ledgerBefore.locationId);
    assert.equal(ledgerAfter.qtyBase.toFixed(6), ledgerBefore.qtyBase.toFixed(6));
    const oldItemLedger = await prisma.stockLedgerEntry.findMany({
      where: { itemId: itemA.itemId, sourceType: "PURCHASE_LINE", sourceId: source.lineId },
    });
    assert.equal(oldItemLedger.length, 0);
    const siblingLedgerAfter = await prisma.stockLedgerEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "PURCHASE_LINE", sourceId: sibling.lineId } },
    });
    assert.equal(siblingLedgerAfter.id, siblingLedgerBefore.id);
    assert.equal(siblingLedgerAfter.itemId, itemC.itemId);
    assert.equal(siblingLedgerAfter.locationId, siblingLedgerBefore.locationId);
    assert.equal(siblingLedgerAfter.qtyBase.toFixed(6), siblingLedgerBefore.qtyBase.toFixed(6));

    const layers = await prisma.inventoryCostLayer.findMany({
      where: { sourceType: "PURCHASE_LINE", sourceId: source.lineId },
    });
    assert.equal(layers.length, 1);
    assert.equal(layers[0]?.itemId, itemB.itemId);
    assert.equal(layers[0]?.locationId, warehouse.id);

    const session = await call(`/api/purchases/transactions/${source.transactionId}/session`, token, undefined, "GET");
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
    const returnedLine = await postLine(returnedItem, "2026-10-02", "2");
    const purchaseReturn = await call("/api/returns/purchases", token, {
      purchaseId: returnedLine.transactionId,
      returnDate: "2026-10-02",
      reason: `${stamp} return`,
      locationId: warehouse.id,
      lines: [{ sourceLineId: returnedLine.lineId, quantity: "1" }],
    });
    assert.equal(purchaseReturn.status, 201, JSON.stringify(purchaseReturn.body));
    trackedSourceIds.push(String(purchaseReturn.body.id));
    const blocked = await call(
      `/api/purchases/lines/${returnedLine.lineId}`,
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
    const unchanged = await prisma.purchaseLine.findUniqueOrThrow({ where: { id: returnedLine.lineId } });
    assert.equal(unchanged.itemId, returnedItem.itemId);
    const blockedLedger = await prisma.stockLedgerEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "PURCHASE_LINE", sourceId: returnedLine.lineId } },
    });
    assert.equal(blockedLedger.itemId, returnedItem.itemId);
    assert.equal(blockedLedger.locationId, warehouse.id);
  } finally {
    server.close();
    const purchases = await prisma.purchaseTransaction.findMany({
      where: { supplier: { name: { contains: stamp } } },
      select: { id: true, returns: { select: { id: true } } },
    });
    const purchaseIds = [...new Set([...purchases.map((row) => row.id), ...trackedSourceIds])];
    const sourceIds = [...purchaseIds, ...purchases.flatMap((row) => row.returns.map((entry) => entry.id))];
    if (itemIds.length) {
      await prisma.stockLedgerEntry.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostAllocation.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostLayer.deleteMany({ where: { itemId: { in: itemIds } } });
    }
    if (sourceIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: sourceIds } } });
    if (itemIds.length) await prisma.purchaseReturnLine.deleteMany({ where: { itemId: { in: itemIds } } });
    if (purchaseIds.length) {
      await prisma.purchaseReturn.deleteMany({ where: { purchaseId: { in: purchaseIds } } });
      await prisma.purchasePayment.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseLine.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
    }
    if (itemIds.length) await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
    await prisma.supplier.deleteMany({ where: { name: { contains: stamp } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});
