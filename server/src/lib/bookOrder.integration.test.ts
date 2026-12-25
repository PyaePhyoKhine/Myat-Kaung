import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { assignDisposableDatabase } from "./disposableDatabase.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");
assignDisposableDatabase();
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";

type SessionLine = { id: string; bookOrder: number | null; createdAt: string };
type SessionBody = {
  transactions?: Array<{ entrySource?: string; lines?: SessionLine[] }>;
};

function sessionOrder(body: SessionBody): string[] {
  const lines = (body.transactions ?? [])
    .filter((tx) => tx.entrySource === "GRID")
    .flatMap((tx) => tx.lines ?? [])
    .map((line) => ({ bookOrder: line.bookOrder, createdAt: line.createdAt, lineId: line.id }));
  lines.sort((a, b) => {
    const aOrdered = a.bookOrder != null;
    const bOrdered = b.bookOrder != null;
    if (aOrdered && bOrdered && a.bookOrder !== b.bookOrder) return a.bookOrder! - b.bookOrder!;
    if (aOrdered !== bOrdered) return aOrdered ? -1 : 1;
    return a.createdAt.localeCompare(b.createdAt) || a.lineId.localeCompare(b.lineId);
  });
  return lines.map((line) => line.lineId);
}

test("purchase book order keeps inserted lines in place", { timeout: 180_000 }, async () => {
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const purchaseRoutes = (await import("../routes/purchases.js")).default;
  const itemRoutes = (await import("../routes/items.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/items", itemRoutes);
  app.use("/api/purchases", purchaseRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `pbook-${Date.now()}`;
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
    return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
  }

  try {
    await ensureInventoryLocations();
    await ensureChartOfAccounts();
    const admin = await prisma.user.create({
      data: { email: `${stamp}-admin@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
    });
    const reader = await prisma.user.create({
      data: { email: `${stamp}-read@example.com`, passwordHash: "x", name: `${stamp}-read`, role: "READ_ONLY" },
    });
    const entry = await prisma.user.create({
      data: {
        email: `${stamp}-entry@example.com`,
        passwordHash: "x",
        name: `${stamp}-entry`,
        role: "ENTRY",
        permissions: { rows: { sales: "own", purchases: "own" } },
      },
    });
    userIds.push(admin.id, reader.id, entry.id);
    const ownBuyer = await prisma.buyer.create({ data: { name: `${stamp}-own`, userId: entry.id } });
    const otherBuyer = await prisma.buyer.create({ data: { name: `${stamp}-other` } });
    buyerIds.push(ownBuyer.id, otherBuyer.id);
    const secret = process.env.JWT_SECRET ?? "";
    const adminToken = jwt.sign({ sub: admin.id, tokenVersion: 0 }, secret);
    const readToken = jwt.sign({ sub: reader.id, tokenVersion: 0 }, secret);
    const ownToken = jwt.sign({ sub: entry.id, tokenVersion: 0 }, secret);
    const supplier = await prisma.supplier.create({ data: { name: `${stamp}-main` } });
    const warehouse = await prisma.inventoryLocation.findUniqueOrThrow({ where: { code: "WH01" } });
    const created = await call("/api/items", adminToken, {
      name: `${stamp}-item`,
      units: [{ code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" }],
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const itemId = String(created.body.id);
    itemIds.push(itemId);
    const unitId = String((created.body.units as Array<{ id: string }>)[0]!.id);

    async function postLine(input: {
      supplierId: string;
      purchaseDate: string;
      sequence: number;
      buyerId?: string;
      createdAt: string;
    }) {
      const response = await call("/api/purchases/lines", adminToken, {
        supplierId: input.supplierId,
        purchaseDate: input.purchaseDate,
        sequence: input.sequence,
        itemId,
        unitId,
        quantity: "1",
        unitPrice: "10",
        discountPercent: "0",
        locationId: warehouse.id,
        entrySource: "GRID",
        ...(input.buyerId ? { buyerId: input.buyerId } : {}),
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      const lineId = String(response.body.id);
      await prisma.purchaseLine.update({ where: { id: lineId }, data: { createdAt: new Date(input.createdAt) } });
      return { lineId, transactionId: String(response.body.transactionId) };
    }

    async function orderOf(transactionId: string, token = adminToken) {
      const session = await call(`/api/purchases/transactions/${transactionId}/session`, token, undefined, "GET");
      assert.equal(session.status, 200, JSON.stringify(session.body));
      return sessionOrder(session.body as SessionBody);
    }

    const date = "2026-08-11";
    const a = await postLine({ supplierId: supplier.id, purchaseDate: date, sequence: 1, createdAt: "2026-08-11T00:00:00.000Z" });
    const b = await postLine({ supplierId: supplier.id, purchaseDate: date, sequence: 1, createdAt: "2026-08-11T00:00:01.000Z" });
    const c = await postLine({ supplierId: supplier.id, purchaseDate: date, sequence: 1, createdAt: "2026-08-11T00:00:02.000Z" });
    const n = await postLine({ supplierId: supplier.id, purchaseDate: date, sequence: 1, createdAt: "2026-08-11T00:00:03.000Z" });
    assert.deepEqual(await orderOf(a.transactionId), [a.lineId, b.lineId, c.lineId, n.lineId]);

    const inserted = await call(
      "/api/purchases/book-order",
      adminToken,
      { purchaseDate: date, sequence: 1, lineIds: [a.lineId, n.lineId, b.lineId, c.lineId] },
      "PUT",
    );
    assert.equal(inserted.status, 200, JSON.stringify(inserted.body));
    assert.equal(inserted.body.updated, 4);
    assert.equal(inserted.body.ignored, 0);
    assert.deepEqual(await orderOf(a.transactionId), [a.lineId, n.lineId, b.lineId, c.lineId]);

    const moved = await call(
      "/api/purchases/book-order",
      adminToken,
      { purchaseDate: date, sequence: 1, lineIds: [n.lineId, a.lineId, b.lineId, c.lineId] },
      "PUT",
    );
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(moved.body.updated, 2);
    assert.deepEqual(await orderOf(a.transactionId), [n.lineId, a.lineId, b.lineId, c.lineId]);

    const repeat = await call(
      "/api/purchases/book-order",
      adminToken,
      { purchaseDate: date, sequence: 1, lineIds: [n.lineId, a.lineId, b.lineId, c.lineId] },
      "PUT",
    );
    assert.equal(repeat.status, 200, JSON.stringify(repeat.body));
    assert.equal(repeat.body.updated, 0);
    assert.deepEqual(await orderOf(a.transactionId), [n.lineId, a.lineId, b.lineId, c.lineId]);

    const other = await postLine({
      supplierId: supplier.id,
      purchaseDate: "2026-08-12",
      sequence: 1,
      createdAt: "2026-08-12T00:00:00.000Z",
    });
    const noisy = await call(
      "/api/purchases/book-order",
      adminToken,
      {
        purchaseDate: date,
        sequence: 1,
        lineIds: [n.lineId, other.lineId, n.lineId, "missing-line", a.lineId, b.lineId, c.lineId],
      },
      "PUT",
    );
    assert.equal(noisy.status, 200, JSON.stringify(noisy.body));
    assert.equal(noisy.body.updated, 0);
    assert.equal(noisy.body.ignored, 3);
    assert.deepEqual(await orderOf(a.transactionId), [n.lineId, a.lineId, b.lineId, c.lineId]);

    const legacyDate = "2026-08-13";
    const legacyA = await postLine({ supplierId: supplier.id, purchaseDate: legacyDate, sequence: 2, createdAt: "2026-08-13T00:00:00.000Z" });
    const legacyB = await postLine({ supplierId: supplier.id, purchaseDate: legacyDate, sequence: 2, createdAt: "2026-08-13T00:00:01.000Z" });
    const legacyC = await postLine({ supplierId: supplier.id, purchaseDate: legacyDate, sequence: 2, createdAt: "2026-08-13T00:00:02.000Z" });
    const numbered = await call(
      "/api/purchases/book-order",
      adminToken,
      { purchaseDate: legacyDate, sequence: 2, lineIds: [legacyA.lineId, legacyB.lineId, legacyC.lineId] },
      "PUT",
    );
    assert.equal(numbered.status, 200, JSON.stringify(numbered.body));
    assert.equal(numbered.body.updated, 3);
    const legacyD = await postLine({ supplierId: supplier.id, purchaseDate: legacyDate, sequence: 2, createdAt: "2026-08-13T00:00:03.000Z" });
    const legacyStored = await prisma.purchaseLine.findMany({
      where: { id: { in: [legacyA.lineId, legacyB.lineId, legacyC.lineId, legacyD.lineId] } },
      select: { id: true, bookOrder: true },
    });
    const legacyBook = new Map(legacyStored.map((row) => [row.id, row.bookOrder]));
    assert.equal(legacyBook.get(legacyA.lineId), 1);
    assert.equal(legacyBook.get(legacyB.lineId), 2);
    assert.equal(legacyBook.get(legacyC.lineId), 3);
    assert.equal(legacyBook.get(legacyD.lineId), null);
    assert.deepEqual(await orderOf(legacyA.transactionId), [legacyA.lineId, legacyB.lineId, legacyC.lineId, legacyD.lineId]);

    const scopeDate = "2026-08-14";
    const suppliers = [];
    for (const label of ["a", "h1", "c", "h2"]) {
      suppliers.push(await prisma.supplier.create({ data: { name: `${stamp}-scope-${label}` } }));
    }
    const visibleA = await postLine({
      supplierId: suppliers[0]!.id,
      purchaseDate: scopeDate,
      sequence: 3,
      buyerId: ownBuyer.id,
      createdAt: "2026-08-14T00:00:00.000Z",
    });
    const hiddenB = await postLine({
      supplierId: suppliers[1]!.id,
      purchaseDate: scopeDate,
      sequence: 3,
      buyerId: otherBuyer.id,
      createdAt: "2026-08-14T00:00:01.000Z",
    });
    const visibleC = await postLine({
      supplierId: suppliers[2]!.id,
      purchaseDate: scopeDate,
      sequence: 3,
      buyerId: ownBuyer.id,
      createdAt: "2026-08-14T00:00:02.000Z",
    });
    const hiddenD = await postLine({
      supplierId: suppliers[3]!.id,
      purchaseDate: scopeDate,
      sequence: 3,
      buyerId: otherBuyer.id,
      createdAt: "2026-08-14T00:00:03.000Z",
    });
    const scoped = await call(
      "/api/purchases/book-order",
      ownToken,
      {
        purchaseDate: scopeDate,
        sequence: 3,
        lineIds: [visibleC.lineId, hiddenB.lineId, visibleA.lineId, visibleC.lineId],
      },
      "PUT",
    );
    assert.equal(scoped.status, 200, JSON.stringify(scoped.body));
    assert.equal(scoped.body.ignored, 2);
    assert.deepEqual(await orderOf(visibleA.transactionId), [visibleC.lineId, hiddenB.lineId, visibleA.lineId, hiddenD.lineId]);

    const denied = await call(
      "/api/purchases/book-order",
      readToken,
      { purchaseDate: date, sequence: 1, lineIds: [a.lineId] },
      "PUT",
    );
    assert.equal(denied.status, 403);
  } finally {
    server.close();
    const purchases = await prisma.purchaseTransaction.findMany({
      where: { supplier: { name: { contains: stamp } } },
      select: { id: true },
    });
    const purchaseIds = purchases.map((row) => row.id);
    if (itemIds.length) {
      await prisma.stockLedgerEntry.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostAllocation.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostLayer.deleteMany({ where: { itemId: { in: itemIds } } });
    }
    if (purchaseIds.length) {
      await prisma.journalEntry.deleteMany({ where: { sourceId: { in: purchaseIds } } });
      await prisma.purchaseLine.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchasePayment.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
    }
    if (itemIds.length) await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
    await prisma.supplier.deleteMany({ where: { name: { contains: stamp } } });
    if (buyerIds.length) await prisma.buyer.deleteMany({ where: { id: { in: buyerIds } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});

test("sale book order places a later line between earlier ones", { timeout: 180_000 }, async () => {
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const saleRoutes = (await import("../routes/sales.js")).default;
  const purchaseRoutes = (await import("../routes/purchases.js")).default;
  const itemRoutes = (await import("../routes/items.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/items", itemRoutes);
  app.use("/api/purchases", purchaseRoutes);
  app.use("/api/sales", saleRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `sbook-${Date.now()}`;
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
    const admin = await prisma.user.create({
      data: { email: `${stamp}-admin@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
    });
    const reader = await prisma.user.create({
      data: { email: `${stamp}-read@example.com`, passwordHash: "x", name: `${stamp}-read`, role: "READ_ONLY" },
    });
    userIds.push(admin.id, reader.id);
    const secret = process.env.JWT_SECRET ?? "";
    const adminToken = jwt.sign({ sub: admin.id, tokenVersion: 0 }, secret);
    const readToken = jwt.sign({ sub: reader.id, tokenVersion: 0 }, secret);
    const customer = await prisma.customer.create({ data: { name: `${stamp}-cust` } });
    const supplier = await prisma.supplier.create({ data: { name: `${stamp}-sup` } });
    const warehouse = await prisma.inventoryLocation.findUniqueOrThrow({ where: { code: "WH01" } });
    const created = await call("/api/items", adminToken, {
      name: `${stamp}-item`,
      units: [{ code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" }],
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const itemId = String(created.body.id);
    itemIds.push(itemId);
    const unitId = String((created.body.units as Array<{ id: string }>)[0]!.id);

    async function postLine(createdAt: string) {
      const response = await call("/api/sales/lines", adminToken, {
        customerId: customer.id,
        saleDate: "2026-08-21",
        sequence: 4,
        itemId,
        unitId,
        quantity: "1",
        unitPrice: "20",
        discountPercent: "0",
        locationId: warehouse.id,
        entrySource: "GRID",
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      const lineId = String(response.body.id);
      await prisma.saleLine.update({ where: { id: lineId }, data: { createdAt: new Date(createdAt) } });
      return { lineId, transactionId: String(response.body.transactionId) };
    }

    const stocked = await call("/api/purchases/lines", adminToken, {
      supplierId: supplier.id,
      purchaseDate: "2026-08-20",
      sequence: 1,
      itemId,
      unitId,
      quantity: "10",
      unitPrice: "10",
      discountPercent: "0",
      locationId: warehouse.id,
      entrySource: "GRID",
    });
    assert.equal(stocked.status, 201, JSON.stringify(stocked.body));

    const a = await postLine("2026-08-21T00:00:00.000Z");
    const b = await postLine("2026-08-21T00:00:01.000Z");
    const c = await postLine("2026-08-21T00:00:02.000Z");
    const n = await postLine("2026-08-21T00:00:03.000Z");
    const inserted = await call(
      "/api/sales/book-order",
      adminToken,
      { saleDate: "2026-08-21", sequence: 4, lineIds: [a.lineId, n.lineId, b.lineId, c.lineId] },
      "PUT",
    );
    assert.equal(inserted.status, 200, JSON.stringify(inserted.body));
    assert.equal(inserted.body.updated, 4);
    const session = await call(`/api/sales/transactions/${a.transactionId}/session`, adminToken, undefined, "GET");
    assert.equal(session.status, 200, JSON.stringify(session.body));
    assert.deepEqual(sessionOrder(session.body as SessionBody), [a.lineId, n.lineId, b.lineId, c.lineId]);
    const repeat = await call(
      "/api/sales/book-order",
      adminToken,
      { saleDate: "2026-08-21", sequence: 4, lineIds: [a.lineId, n.lineId, b.lineId, c.lineId] },
      "PUT",
    );
    assert.equal(repeat.body.updated, 0);
    const denied = await call(
      "/api/sales/book-order",
      readToken,
      { saleDate: "2026-08-21", sequence: 4, lineIds: [a.lineId, n.lineId, b.lineId, c.lineId] },
      "PUT",
    );
    assert.equal(denied.status, 403);
  } finally {
    server.close();
    const sales = await prisma.saleTransaction.findMany({
      where: { customer: { name: { contains: stamp } } },
      select: { id: true },
    });
    const saleIds = sales.map((row) => row.id);
    if (itemIds.length) {
      await prisma.stockLedgerEntry.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostAllocation.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostLayer.deleteMany({ where: { itemId: { in: itemIds } } });
    }
    if (saleIds.length) {
      await prisma.journalEntry.deleteMany({ where: { sourceId: { in: saleIds } } });
      await prisma.saleLine.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.salePayment.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
    }
    const purchases = await prisma.purchaseTransaction.findMany({
      where: { supplier: { name: { contains: stamp } } },
      select: { id: true },
    });
    const purchaseIds = purchases.map((row) => row.id);
    if (purchaseIds.length) {
      await prisma.journalEntry.deleteMany({ where: { sourceId: { in: purchaseIds } } });
      await prisma.purchaseLine.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchasePayment.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
    }
    if (itemIds.length) await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
    await prisma.supplier.deleteMany({ where: { name: { contains: stamp } } });
    await prisma.customer.deleteMany({ where: { name: { contains: stamp } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});
