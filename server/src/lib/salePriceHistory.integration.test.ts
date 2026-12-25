import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { assignDisposableDatabase } from "./disposableDatabase.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

type HistoryPoint = {
  lineId: string;
  saleDate: string;
  customerId: string;
  customerName: string;
  sourceUnitId: string;
  sourceUnitLabel: string;
  sourceUnitPrice: string;
  sourceQuantityInBase: string;
  unitPrice: string;
};

test("sale price history is per customer, buyer-scoped, and excludes the open voucher", async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";
  const { prisma } = await import("./prisma.js");
  const saleRoutes = (await import("../routes/sales.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/sales", saleRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `sph-${Date.now()}`;
  const saleIds: string[] = [];
  const itemIds: string[] = [];
  const userIds: string[] = [];
  const customerIds: string[] = [];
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
    const admin = await prisma.user.create({
      data: { email: `${stamp}-admin@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
    });
    const entry = await prisma.user.create({
      data: {
        email: `${stamp}-entry@example.com`,
        passwordHash: "x",
        name: `${stamp}-entry`,
        role: "ENTRY",
        permissions: { rows: { sales: "own" } },
      },
    });
    userIds.push(admin.id, entry.id);
    const buyerA = await prisma.buyer.create({ data: { name: `${stamp}-a`, userId: entry.id } });
    const buyerB = await prisma.buyer.create({ data: { name: `${stamp}-b` } });
    buyerIds.push(buyerA.id, buyerB.id);
    const customerA = await prisma.customer.create({ data: { name: `${stamp}-cust-a` } });
    const customerB = await prisma.customer.create({ data: { name: `${stamp}-cust-b` } });
    customerIds.push(customerA.id, customerB.id);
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

    async function sell(input: {
      itemId: string;
      customerId: string;
      buyerId: string;
      date: string;
      lines: Array<{ unitId: string; unitPrice: string; discountPercent?: string; sortOrder?: number }>;
    }) {
      const created = await prisma.saleTransaction.create({
        data: {
          customerId: input.customerId,
          buyerId: input.buyerId,
          saleDate: day(input.date),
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
      });
      saleIds.push(created.id);
      return created;
    }

    await sell({
      itemId: main.id,
      customerId: customerA.id,
      buyerId: buyerA.id,
      date: "2026-01-01",
      lines: [{ unitId: piece.id, unitPrice: "10.00", discountPercent: "50" }],
    });
    await sell({
      itemId: main.id,
      customerId: customerA.id,
      buyerId: buyerA.id,
      date: "2026-02-01",
      lines: [{ unitId: carton.id, unitPrice: "480.00" }],
    });
    const march = await sell({
      itemId: main.id,
      customerId: customerA.id,
      buyerId: buyerA.id,
      date: "2026-03-01",
      lines: [{ unitId: piece.id, unitPrice: "12.00" }],
    });
    await sell({
      itemId: main.id,
      customerId: customerA.id,
      buyerId: buyerA.id,
      date: "2026-04-01",
      lines: [{ unitId: piece.id, unitPrice: "12.00" }],
    });
    await sell({
      itemId: main.id,
      customerId: customerA.id,
      buyerId: buyerA.id,
      date: "2026-05-01",
      lines: [{ unitId: pack.id, unitPrice: "60.00" }],
    });
    await sell({
      itemId: main.id,
      customerId: customerA.id,
      buyerId: buyerB.id,
      date: "2026-06-01",
      lines: [{ unitId: piece.id, unitPrice: "15.00" }],
    });
    await sell({
      itemId: main.id,
      customerId: customerB.id,
      buyerId: buyerA.id,
      date: "2026-12-01",
      lines: [{ unitId: piece.id, unitPrice: "99.00" }],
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
    await sell({
      itemId: roundItem.id,
      customerId: customerA.id,
      buyerId: buyerA.id,
      date: "2026-05-02",
      lines: [{ unitId: roundItem.units[1]!.id, unitPrice: "10.00" }],
    });
    await sell({
      itemId: roundItem.id,
      customerId: customerA.id,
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
    await sell({
      itemId: shifted.id,
      customerId: customerA.id,
      buyerId: buyerA.id,
      date: "2026-05-04",
      lines: [{ unitId: shifted.units[1]!.id, unitPrice: "481.00" }],
    });
    await sell({
      itemId: shifted.id,
      customerId: customerA.id,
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
      await sell({
        itemId: seven.id,
        customerId: customerA.id,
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
    await sell({
      itemId: ordered.id,
      customerId: customerA.id,
      buyerId: buyerA.id,
      date: "2026-08-01",
      lines: [
        { unitId: ordered.units[0]!.id, unitPrice: "4.00", sortOrder: 0 },
        { unitId: ordered.units[0]!.id, unitPrice: "5.00", sortOrder: 1 },
      ],
    });

    const historyPath = (itemId: string, unitId: string, customerId = customerA.id) =>
      `/api/sales/price-history?itemId=${itemId}&unitId=${unitId}&customerId=${customerId}`;

    const missing = await authed(`/api/sales/price-history?itemId=${main.id}&customerId=${customerA.id}`, adminToken);
    assert.equal(missing.status, 400);
    const wrongUnit = await authed(historyPath(main.id, roundItem.units[0]!.id), adminToken);
    assert.equal(wrongUnit.status, 400);

    const adminHistory = await authed(historyPath(main.id, piece.id), adminToken);
    assert.equal(adminHistory.status, 200, JSON.stringify(adminHistory.body));
    const adminChanges = adminHistory.body.changes as HistoryPoint[];
    const latest = adminHistory.body.latest as HistoryPoint;
    assert.equal(latest.unitPrice, "15.00");
    assert.equal(latest.saleDate, "2026-06-01");
    assert.equal(latest.customerId, customerA.id);
    assert.equal(latest.customerName, customerA.name);
    assert.equal(latest.sourceUnitId, piece.id);
    assert.equal(latest.sourceUnitLabel, "piece");
    assert.equal(latest.sourceUnitPrice, "15.00");
    assert.equal(latest.sourceQuantityInBase, "1");
    assert.equal(typeof latest.lineId, "string");
    assert.deepEqual(
      adminChanges.map((row) => `${row.saleDate}|${row.unitPrice}|${row.customerName}`),
      [
        `2026-06-01|15.00|${customerA.name}`,
        `2026-05-01|10.00|${customerA.name}`,
        `2026-03-01|12.00|${customerA.name}`,
        `2026-01-01|10.00|${customerA.name}`,
      ],
    );
    assert.equal(adminChanges[1]!.sourceUnitLabel, "pack");
    assert.equal(adminChanges[1]!.sourceUnitPrice, "60.00");
    assert.equal(adminChanges.some((row) => row.unitPrice === "99.00" || row.customerId === customerB.id), false);
    assert.equal(adminChanges.some((row) => row.unitPrice === "5.00"), false);

    const otherCustomer = await authed(historyPath(main.id, piece.id, customerB.id), adminToken);
    assert.equal((otherCustomer.body.latest as HistoryPoint).unitPrice, "99.00");
    assert.equal((otherCustomer.body.latest as HistoryPoint).customerId, customerB.id);
    assert.deepEqual(
      (otherCustomer.body.changes as HistoryPoint[]).map((row) => row.unitPrice),
      ["99.00"],
    );

    const cartonHistory = await authed(historyPath(main.id, carton.id), adminToken);
    assert.equal((cartonHistory.body.latest as HistoryPoint).unitPrice, "720.00");
    assert.equal((cartonHistory.body.changes as HistoryPoint[])[1]!.unitPrice, "480.00");

    const ownHistory = await authed(historyPath(main.id, piece.id), ownToken);
    assert.equal((ownHistory.body.latest as HistoryPoint).unitPrice, "10.00");
    assert.equal((ownHistory.body.latest as HistoryPoint).saleDate, "2026-05-01");
    assert.deepEqual(
      (ownHistory.body.changes as HistoryPoint[]).map((row) => row.saleDate),
      ["2026-05-01", "2026-03-01", "2026-01-01"],
    );

    const excluded = await authed(
      `${historyPath(main.id, piece.id)}&excludeTransactionId=${march.id}`,
      adminToken,
    );
    assert.deepEqual(
      (excluded.body.changes as HistoryPoint[]).map((row) => `${row.saleDate}|${row.unitPrice}`),
      ["2026-06-01|15.00", "2026-05-01|10.00", "2026-04-01|12.00", "2026-01-01|10.00"],
    );

    const rounded = await authed(historyPath(roundItem.id, roundItem.units[0]!.id), adminToken);
    assert.equal((rounded.body.changes as HistoryPoint[]).length, 1);
    assert.equal((rounded.body.latest as HistoryPoint).unitPrice, "1.67");

    const genuine = await authed(historyPath(shifted.id, shifted.units[0]!.id), adminToken);
    assert.deepEqual(
      (genuine.body.changes as HistoryPoint[]).map((row) => row.unitPrice),
      ["10.00", "10.02"],
    );

    const limited = await authed(historyPath(seven.id, seven.units[0]!.id), adminToken);
    assert.deepEqual(
      (limited.body.changes as HistoryPoint[]).map((row) => row.unitPrice),
      ["7.00", "6.00", "5.00", "4.00", "3.00"],
    );

    const sameDay = await authed(historyPath(ordered.id, ordered.units[0]!.id), adminToken);
    assert.equal((sameDay.body.latest as HistoryPoint).unitPrice, "5.00");
    assert.deepEqual(
      (sameDay.body.changes as HistoryPoint[]).map((row) => row.unitPrice),
      ["5.00", "4.00"],
    );
  } finally {
    server.close();
    if (saleIds.length) {
      await prisma.saleLine.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
    }
    if (itemIds.length) await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
    if (customerIds.length) await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    if (buyerIds.length) await prisma.buyer.deleteMany({ where: { id: { in: buyerIds } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});
