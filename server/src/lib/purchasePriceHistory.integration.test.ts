import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Prisma } from "@prisma/client";
import { assignDisposableDatabase } from "./disposableDatabase.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

type HistoryPoint = {
  purchaseDate: string;
  supplierName: string;
  sourceUnitLabel: string;
  sourceUnitPrice: string;
  unitPrice: string;
};

test("purchase price history returns normalized changes and respects buyer scope", async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";
  const { prisma } = await import("./prisma.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const purchaseRoutes = (await import("../routes/purchases.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/purchases", purchaseRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `ph-${Date.now()}`;
  const purchaseIds: string[] = [];
  const itemIds: string[] = [];
  const userIds: string[] = [];
  const supplierIds: string[] = [];
  const buyerIds: string[] = [];

  function day(iso: string): Date {
    return new Date(`${iso}T12:00:00.000Z`);
  }

  async function authed(pathName: string, token: string) {
    const response = await fetch(`${base}${pathName}`, { headers: { authorization: `Bearer ${token}` } });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
  }

  try {
    await ensureInventoryLocations();
    const location = await prisma.inventoryLocation.findFirstOrThrow({ select: { id: true } });
    const admin = await prisma.user.create({
      data: { email: `${stamp}-admin@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
    });
    const entry = await prisma.user.create({
      data: {
        email: `${stamp}-entry@example.com`,
        passwordHash: "x",
        name: stamp,
        role: "ENTRY",
        permissions: { rows: { purchases: "own", sales: "own" } },
      },
    });
    userIds.push(admin.id, entry.id);
    const buyerA = await prisma.buyer.create({ data: { name: `${stamp}-a`, userId: entry.id } });
    const buyerB = await prisma.buyer.create({ data: { name: `${stamp}-b` } });
    buyerIds.push(buyerA.id, buyerB.id);
    const supplierA = await prisma.supplier.create({ data: { name: `${stamp}-sup-a` } });
    const supplierB = await prisma.supplier.create({ data: { name: `${stamp}-sup-b` } });
    const supplierC = await prisma.supplier.create({ data: { name: `${stamp}-sup-c` } });
    supplierIds.push(supplierA.id, supplierB.id, supplierC.id);
    const adminToken = jwt.sign({ sub: admin.id, tokenVersion: 0 }, process.env.JWT_SECRET!);
    const ownToken = jwt.sign({ sub: entry.id, tokenVersion: 0 }, process.env.JWT_SECRET!);

    const main = await prisma.item.create({
      data: {
        name: `${stamp}-main`,
        units: {
          create: [
            { code: "pc", label: "piece", quantityInBase: "1", purchasePrice: "99", salePrice: "0", sortOrder: 0 },
            { code: "pk", label: "pack", quantityInBase: "6", purchasePrice: "99", salePrice: "0", sortOrder: 1 },
            { code: "ctn", label: "carton", quantityInBase: "48", purchasePrice: "99", salePrice: "0", sortOrder: 2 },
          ],
        },
      },
      include: { units: { orderBy: { sortOrder: "asc" } } },
    });
    itemIds.push(main.id);
    const piece = main.units[0]!;
    const pack = main.units[1]!;
    const carton = main.units[2]!;

    async function buy(input: {
      itemId: string;
      supplierId: string;
      buyerId: string;
      date: string;
      lines: Array<{ unitId: string; unitPrice: string; discountPercent?: string; sortOrder?: number }>;
    }) {
      const created = await prisma.purchaseTransaction.create({
        data: {
          supplierId: input.supplierId,
          buyerId: input.buyerId,
          purchaseDate: day(input.date),
          sequence: 1,
          totalAmount: "1.00",
          lines: {
            create: input.lines.map((line, index) => ({
              itemId: input.itemId,
              unitId: line.unitId,
              quantity: "1",
              unitPrice: line.unitPrice,
              discountPercent: line.discountPercent ?? "0",
              lineAmount: "1.00",
              sortOrder: line.sortOrder ?? index,
            })),
          },
        },
        include: { lines: { orderBy: { sortOrder: "asc" } } },
      });
      purchaseIds.push(created.id);
      return created;
    }

    const january = await buy({
      itemId: main.id,
      supplierId: supplierA.id,
      buyerId: buyerA.id,
      date: "2026-01-01",
      lines: [{ unitId: piece.id, unitPrice: "10.00", discountPercent: "50" }],
    });
    await buy({
      itemId: main.id,
      supplierId: supplierB.id,
      buyerId: buyerA.id,
      date: "2026-02-01",
      lines: [{ unitId: carton.id, unitPrice: "480.00" }],
    });
    const march = await buy({
      itemId: main.id,
      supplierId: supplierA.id,
      buyerId: buyerA.id,
      date: "2026-03-01",
      lines: [{ unitId: piece.id, unitPrice: "12.00" }],
    });
    await buy({
      itemId: main.id,
      supplierId: supplierC.id,
      buyerId: buyerA.id,
      date: "2026-04-01",
      lines: [{ unitId: piece.id, unitPrice: "12.00" }],
    });
    await buy({
      itemId: main.id,
      supplierId: supplierC.id,
      buyerId: buyerA.id,
      date: "2026-05-01",
      lines: [{ unitId: pack.id, unitPrice: "60.00" }],
    });
    await buy({
      itemId: main.id,
      supplierId: supplierA.id,
      buyerId: buyerB.id,
      date: "2026-06-01",
      lines: [{ unitId: piece.id, unitPrice: "15.00" }],
    });
    await prisma.purchaseReturn.create({
      data: {
        purchaseId: january.id,
        returnDate: day("2026-01-15"),
        sequence: 900_000_000 + (Date.now() % 100_000),
        reason: `${stamp}-return`,
        locationId: location.id,
        totalAmount: "1.00",
        lines: {
          create: {
            purchaseLineId: january.lines[0]!.id,
            itemId: main.id,
            unitId: piece.id,
            quantity: "1",
            unitPrice: "1.00",
            lineAmount: "1.00",
            sortOrder: 0,
          },
        },
      },
    });

    const roundItem = await prisma.item.create({
      data: {
        name: `${stamp}-round`,
        units: {
          create: [
            { code: "pc", label: "piece", quantityInBase: "1", purchasePrice: "1", salePrice: "0", sortOrder: 0 },
            { code: "pk", label: "pack", quantityInBase: "6", purchasePrice: "1", salePrice: "0", sortOrder: 1 },
          ],
        },
      },
      include: { units: { orderBy: { sortOrder: "asc" } } },
    });
    itemIds.push(roundItem.id);
    await buy({
      itemId: roundItem.id,
      supplierId: supplierA.id,
      buyerId: buyerA.id,
      date: "2026-05-02",
      lines: [{ unitId: roundItem.units[1]!.id, unitPrice: "10.00" }],
    });
    await buy({
      itemId: roundItem.id,
      supplierId: supplierB.id,
      buyerId: buyerA.id,
      date: "2026-05-03",
      lines: [{ unitId: roundItem.units[0]!.id, unitPrice: "1.67" }],
    });

    const shifted = await prisma.item.create({
      data: {
        name: `${stamp}-shift`,
        units: {
          create: [
            { code: "pc", label: "piece", quantityInBase: "1", purchasePrice: "1", salePrice: "0", sortOrder: 0 },
            { code: "ctn", label: "carton", quantityInBase: "48", purchasePrice: "1", salePrice: "0", sortOrder: 1 },
          ],
        },
      },
      include: { units: { orderBy: { sortOrder: "asc" } } },
    });
    itemIds.push(shifted.id);
    await buy({
      itemId: shifted.id,
      supplierId: supplierA.id,
      buyerId: buyerA.id,
      date: "2026-05-04",
      lines: [{ unitId: shifted.units[1]!.id, unitPrice: "481.00" }],
    });
    await buy({
      itemId: shifted.id,
      supplierId: supplierB.id,
      buyerId: buyerA.id,
      date: "2026-05-05",
      lines: [{ unitId: shifted.units[0]!.id, unitPrice: "10.00" }],
    });

    const seven = await prisma.item.create({
      data: {
        name: `${stamp}-seven`,
        units: { create: [{ code: "pc", label: "piece", quantityInBase: "1", purchasePrice: "1", salePrice: "0" }] },
      },
      include: { units: true },
    });
    itemIds.push(seven.id);
    for (let n = 1; n <= 7; n += 1) {
      await buy({
        itemId: seven.id,
        supplierId: supplierA.id,
        buyerId: buyerA.id,
        date: `2026-07-0${n}`,
        lines: [{ unitId: seven.units[0]!.id, unitPrice: String(n) }],
      });
    }

    const ordered = await prisma.item.create({
      data: {
        name: `${stamp}-order`,
        units: { create: [{ code: "pc", label: "piece", quantityInBase: "1", purchasePrice: "1", salePrice: "0" }] },
      },
      include: { units: true },
    });
    itemIds.push(ordered.id);
    await buy({
      itemId: ordered.id,
      supplierId: supplierA.id,
      buyerId: buyerA.id,
      date: "2026-08-01",
      lines: [
        { unitId: ordered.units[0]!.id, unitPrice: "4.00", sortOrder: 0 },
        { unitId: ordered.units[0]!.id, unitPrice: "5.00", sortOrder: 1 },
      ],
    });

    const missing = await authed(`/api/purchases/price-history?itemId=${main.id}`, adminToken);
    assert.equal(missing.status, 400);
    const wrongUnit = await authed(`/api/purchases/price-history?itemId=${main.id}&unitId=${roundItem.units[0]!.id}`, adminToken);
    assert.equal(wrongUnit.status, 400);

    const adminHistory = await authed(`/api/purchases/price-history?itemId=${main.id}&unitId=${piece.id}`, adminToken);
    assert.equal(adminHistory.status, 200, JSON.stringify(adminHistory.body));
    const adminChanges = adminHistory.body.changes as HistoryPoint[];
    assert.equal((adminHistory.body.latest as HistoryPoint).unitPrice, "15.00");
    assert.equal((adminHistory.body.latest as HistoryPoint).supplierName, supplierA.name);
    assert.deepEqual(
      adminChanges.map((row) => `${row.purchaseDate}|${row.unitPrice}|${row.supplierName}`),
      [
        `2026-06-01|15.00|${supplierA.name}`,
        `2026-05-01|10.00|${supplierC.name}`,
        `2026-03-01|12.00|${supplierA.name}`,
        `2026-01-01|10.00|${supplierA.name}`,
      ],
    );
    assert.equal(adminChanges[1]!.sourceUnitLabel, "pack");
    assert.equal(adminChanges[1]!.sourceUnitPrice, "60.00");
    assert.equal(adminChanges.some((row) => row.purchaseDate === "2026-01-15" || row.unitPrice === "1.00"), false);
    assert.equal(adminChanges.some((row) => row.unitPrice === "5.00"), false);

    const cartonHistory = await authed(`/api/purchases/price-history?itemId=${main.id}&unitId=${carton.id}`, adminToken);
    assert.equal((cartonHistory.body.latest as HistoryPoint).unitPrice, "720.00");
    assert.equal((cartonHistory.body.changes as HistoryPoint[])[1]!.unitPrice, "480.00");

    const ownHistory = await authed(`/api/purchases/price-history?itemId=${main.id}&unitId=${piece.id}`, ownToken);
    assert.equal((ownHistory.body.latest as HistoryPoint).unitPrice, "10.00");
    assert.equal((ownHistory.body.latest as HistoryPoint).purchaseDate, "2026-05-01");
    assert.deepEqual(
      (ownHistory.body.changes as HistoryPoint[]).map((row) => row.purchaseDate),
      ["2026-05-01", "2026-03-01", "2026-01-01"],
    );

    const excluded = await authed(
      `/api/purchases/price-history?itemId=${main.id}&unitId=${piece.id}&excludeTransactionId=${march.id}`,
      adminToken,
    );
    assert.deepEqual(
      (excluded.body.changes as HistoryPoint[]).map((row) => `${row.purchaseDate}|${row.unitPrice}`),
      ["2026-06-01|15.00", "2026-05-01|10.00", "2026-04-01|12.00", "2026-01-01|10.00"],
    );

    const rounded = await authed(
      `/api/purchases/price-history?itemId=${roundItem.id}&unitId=${roundItem.units[0]!.id}`,
      adminToken,
    );
    assert.equal((rounded.body.changes as HistoryPoint[]).length, 1);
    assert.equal((rounded.body.latest as HistoryPoint).unitPrice, "1.67");

    const genuine = await authed(
      `/api/purchases/price-history?itemId=${shifted.id}&unitId=${shifted.units[0]!.id}`,
      adminToken,
    );
    assert.deepEqual(
      (genuine.body.changes as HistoryPoint[]).map((row) => row.unitPrice),
      ["10.00", "10.02"],
    );

    const limited = await authed(
      `/api/purchases/price-history?itemId=${seven.id}&unitId=${seven.units[0]!.id}`,
      adminToken,
    );
    assert.deepEqual(
      (limited.body.changes as HistoryPoint[]).map((row) => row.unitPrice),
      ["7.00", "6.00", "5.00", "4.00", "3.00"],
    );

    const sameDay = await authed(
      `/api/purchases/price-history?itemId=${ordered.id}&unitId=${ordered.units[0]!.id}`,
      adminToken,
    );
    assert.equal((sameDay.body.latest as HistoryPoint).unitPrice, "5.00");
    assert.deepEqual(
      (sameDay.body.changes as HistoryPoint[]).map((row) => row.unitPrice),
      ["5.00", "4.00"],
    );

    const lastLine = await authed(
      `/api/purchases/last-line?supplierId=${supplierA.id}&itemId=${main.id}`,
      adminToken,
    );
    assert.equal(lastLine.status, 200);
    assert.equal(lastLine.body.found, true);
    assert.equal(new Prisma.Decimal(String(lastLine.body.unitPrice)).toFixed(2), "15.00");
    assert.equal(lastLine.body.unitId, piece.id);
    const lastLineMissingSupplier = await authed(`/api/purchases/last-line?itemId=${main.id}`, adminToken);
    assert.equal(lastLineMissingSupplier.status, 400);
  } finally {
    server.close();
    if (purchaseIds.length) {
      await prisma.purchaseReturnLine.deleteMany({ where: { return: { purchaseId: { in: purchaseIds } } } });
      await prisma.purchaseReturn.deleteMany({ where: { purchaseId: { in: purchaseIds } } });
      await prisma.purchaseLine.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
    }
    if (itemIds.length) await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
    if (supplierIds.length) await prisma.supplier.deleteMany({ where: { id: { in: supplierIds } } });
    if (buyerIds.length) await prisma.buyer.deleteMany({ where: { id: { in: buyerIds } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});
