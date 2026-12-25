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

test("sale last-line is scoped to the caller's buyer", async () => {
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
  const stamp = `sll-${Date.now()}`;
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
    const buyerOwn = await prisma.buyer.create({ data: { name: `${stamp}-own`, userId: entry.id } });
    const buyerOther = await prisma.buyer.create({ data: { name: `${stamp}-other` } });
    buyerIds.push(buyerOwn.id, buyerOther.id);
    const customer = await prisma.customer.create({ data: { name: `${stamp}-customer` } });
    customerIds.push(customer.id);
    const item = await prisma.item.create({
      data: {
        name: `${stamp}-item`,
        units: { create: [{ code: "pc", label: "piece", quantityInBase: "1", purchasePrice: "4", salePrice: "0", sortOrder: 0 }] },
      },
      include: { units: true },
    });
    itemIds.push(item.id);
    const unit = item.units[0]!;
    const adminToken = jwt.sign({ sub: admin.id, tokenVersion: 0 }, process.env.JWT_SECRET!);
    const ownToken = jwt.sign({ sub: entry.id, tokenVersion: 0 }, process.env.JWT_SECRET!);

    async function sell(buyerId: string, date: string, unitPrice: string) {
      const created = await prisma.saleTransaction.create({
        data: {
          customerId: customer.id,
          buyerId,
          saleDate: day(date),
          sequence: 1,
          totalAmount: "1.00",
          lines: {
            create: {
              itemId: item.id,
              unitId: unit.id,
              quantity: "1",
              unitPrice,
              lineAmount: "1.00",
              sortOrder: 0,
            },
          },
        },
      });
      saleIds.push(created.id);
    }

    await sell(buyerOwn.id, "2026-01-01", "10.00");
    await sell(buyerOther.id, "2026-06-01", "15.00");

    const pathName = `/api/sales/last-line?customerId=${customer.id}&itemId=${item.id}`;
    const adminLine = await authed(pathName, adminToken);
    assert.equal(adminLine.status, 200);
    assert.equal(adminLine.body.found, true);
    assert.equal(adminLine.body.unitId, unit.id);
    assert.equal(adminLine.body.unitLabel, "piece");
    assert.equal(new Prisma.Decimal(String(adminLine.body.unitPrice)).toFixed(2), "15.00");
    assert.equal(adminLine.body.sequence, 1);

    const ownLine = await authed(pathName, ownToken);
    assert.equal(ownLine.status, 200);
    assert.equal(ownLine.body.found, true);
    assert.equal(ownLine.body.unitId, unit.id);
    assert.equal(new Prisma.Decimal(String(ownLine.body.unitPrice)).toFixed(2), "10.00");
    assert.notEqual(new Prisma.Decimal(String(ownLine.body.unitPrice)).toFixed(2), "15.00");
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
