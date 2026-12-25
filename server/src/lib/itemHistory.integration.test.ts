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

type HistoryEntry = {
  date: string;
  type: string;
  typeLabel: string;
  partyName: string | null;
  voucherRef: string | null;
  qty: string;
  unitLabel: string;
  unitPrice: string | null;
  discountPercent: string | null;
  lineAmount: string | null;
  qtyBase: string;
  locationName: string | null;
  sourceType: string;
  sourceId: string;
};

type HistoryBody = {
  entries: HistoryEntry[];
  summary: {
    lastPurchase: { unitPrice: string; date: string; unitLabel: string } | null;
    lastSale: { unitPrice: string; date: string; unitLabel: string } | null;
    onHandBase: string;
  };
};

test("item history joins prices and parties and orders by business date", async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";
  const { prisma } = await import("./prisma.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const itemRoutes = (await import("../routes/items.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/items", itemRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `ih-${Date.now()}`;
  const itemIds: string[] = [];
  const userIds: string[] = [];
  const customerIds: string[] = [];
  const supplierIds: string[] = [];
  const saleIds: string[] = [];
  const purchaseIds: string[] = [];
  const salesReturnIds: string[] = [];
  const adjustmentIds: string[] = [];

  function day(iso: string): Date {
    return new Date(`${iso}T12:00:00.000Z`);
  }

  function money(value: string | null | undefined): string {
    return new Prisma.Decimal(value ?? "0").toFixed(2);
  }

  async function authed(pathName: string, token: string) {
    const response = await fetch(`${base}${pathName}`, { headers: { authorization: `Bearer ${token}` } });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as HistoryBody & { error?: unknown }) : ({} as HistoryBody) };
  }

  try {
    await ensureInventoryLocations();
    const location = await prisma.inventoryLocation.findUniqueOrThrow({ where: { id: "loc_main" } });
    const admin = await prisma.user.create({
      data: { email: `${stamp}@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
    });
    userIds.push(admin.id);
    const token = jwt.sign({ sub: admin.id, tokenVersion: 0 }, process.env.JWT_SECRET!);
    const customer = await prisma.customer.create({ data: { name: `${stamp}-customer` } });
    const supplierA = await prisma.supplier.create({ data: { name: `${stamp}-sup-a` } });
    const supplierB = await prisma.supplier.create({ data: { name: `${stamp}-sup-b` } });
    customerIds.push(customer.id);
    supplierIds.push(supplierA.id, supplierB.id);
    const item = await prisma.item.create({
      data: {
        name: `${stamp}-item`,
        units: { create: { code: "pc", label: "လုံး", quantityInBase: "1", purchasePrice: "1", salePrice: "1", sortOrder: 0 } },
      },
      include: { units: true },
    });
    itemIds.push(item.id);
    const unit = item.units[0]!;

    const sale = await prisma.saleTransaction.create({
      data: {
        customerId: customer.id,
        saleDate: day("2026-03-01"),
        sequence: 33,
        totalAmount: "13.95",
        locationId: location.id,
        lines: {
          create: {
            itemId: item.id,
            unitId: unit.id,
            quantity: "1",
            unitPrice: "15.50",
            discountPercent: "10",
            lineAmount: "13.95",
            sortOrder: 0,
          },
        },
      },
      include: { lines: true },
    });
    saleIds.push(sale.id);
    const saleLine = sale.lines[0]!;
    await prisma.stockLedgerEntry.create({
      data: { itemId: item.id, locationId: location.id, qtyBase: "-1", sourceType: "SALE_LINE", sourceId: saleLine.id },
    });

    const salesReturn = await prisma.salesReturn.create({
      data: {
        saleId: sale.id,
        returnDate: day("2026-04-02"),
        sequence: 800_000_000 + (Date.now() % 100_000),
        reason: stamp,
        locationId: location.id,
        totalAmount: "13.95",
        lines: {
          create: {
            saleLineId: saleLine.id,
            itemId: item.id,
            unitId: unit.id,
            quantity: "1",
            unitPrice: "15.50",
            discountPercent: "10",
            lineAmount: "13.95",
            sortOrder: 0,
          },
        },
      },
      include: { lines: true },
    });
    salesReturnIds.push(salesReturn.id);
    const returnLine = salesReturn.lines[0]!;
    await prisma.stockLedgerEntry.create({
      data: { itemId: item.id, locationId: location.id, qtyBase: "1", sourceType: "SALES_RETURN", sourceId: returnLine.id },
    });

    const adjustment = await prisma.stockAdjustment.create({
      data: {
        itemId: item.id,
        unitId: unit.id,
        adjustmentDate: day("2025-12-15"),
        adjustmentType: "MANUAL_PLUS",
        quantity: "3",
        qtyBaseSigned: "3",
        locationId: location.id,
        unitCost: "8.00",
        costConfirmed: true,
      },
    });
    adjustmentIds.push(adjustment.id);
    await prisma.stockLedgerEntry.create({
      data: { itemId: item.id, locationId: location.id, qtyBase: "3", sourceType: "STOCK_ADJUSTMENT", sourceId: adjustment.id },
    });

    const february = await prisma.purchaseTransaction.create({
      data: {
        supplierId: supplierB.id,
        purchaseDate: day("2026-02-01"),
        sequence: 22,
        totalAmount: "24.00",
        locationId: location.id,
        lines: {
          create: {
            itemId: item.id,
            unitId: unit.id,
            quantity: "2",
            unitPrice: "12.00",
            discountPercent: "0",
            lineAmount: "24.00",
            sortOrder: 0,
          },
        },
      },
      include: { lines: true },
    });
    purchaseIds.push(february.id);
    await prisma.stockLedgerEntry.create({
      data: {
        itemId: item.id,
        locationId: location.id,
        qtyBase: "2",
        sourceType: "PURCHASE_LINE",
        sourceId: february.lines[0]!.id,
      },
    });

    const january = await prisma.purchaseTransaction.create({
      data: {
        supplierId: supplierA.id,
        purchaseDate: day("2026-01-05"),
        sequence: 11,
        totalAmount: "40.00",
        locationId: location.id,
        lines: {
          create: {
            itemId: item.id,
            unitId: unit.id,
            quantity: "4",
            unitPrice: "10.00",
            discountPercent: "0",
            lineAmount: "40.00",
            sortOrder: 0,
          },
        },
      },
      include: { lines: true },
    });
    purchaseIds.push(january.id);
    await prisma.stockLedgerEntry.create({
      data: {
        itemId: item.id,
        locationId: location.id,
        qtyBase: "4",
        sourceType: "PURCHASE_LINE",
        sourceId: january.lines[0]!.id,
      },
    });

    const all = await authed(`/api/items/${item.id}/history`, token);
    assert.equal(all.status, 200);
    const dates = all.body.entries.map((row) => row.date);
    assert.deepEqual(dates, ["2026-04-02", "2026-03-01", "2026-02-01", "2026-01-05", "2025-12-15"]);

    const sold = all.body.entries.find((row) => row.sourceType === "SALE_LINE");
    assert.ok(sold);
    assert.equal(sold.type, "sale");
    assert.equal(sold.typeLabel, "အရောင်း");
    assert.equal(sold.partyName, customer.name);
    assert.equal(sold.voucherRef, "33");
    assert.equal(sold.unitLabel, "လုံး");
    assert.equal(money(sold.unitPrice), "15.50");
    assert.equal(new Prisma.Decimal(sold.discountPercent ?? "0").toFixed(0), "10");
    assert.equal(money(sold.lineAmount), "13.95");
    assert.equal(sold.locationName, location.name);
    assert.equal(new Prisma.Decimal(sold.qtyBase).toFixed(0), "-1");

    const bought = all.body.entries.find((row) => row.sourceId === january.lines[0]!.id);
    assert.ok(bought);
    assert.equal(bought.type, "purchase");
    assert.equal(bought.partyName, supplierA.name);
    assert.equal(bought.voucherRef, "11");
    assert.equal(money(bought.unitPrice), "10.00");

    const returned = all.body.entries.find((row) => row.sourceType === "SALES_RETURN");
    assert.ok(returned);
    assert.equal(returned.type, "return");
    assert.equal(returned.typeLabel, "အရောင်းပြန်");
    assert.equal(returned.partyName, customer.name);
    assert.equal(money(returned.unitPrice), "15.50");

    const adjusted = all.body.entries.find((row) => row.sourceType === "STOCK_ADJUSTMENT");
    assert.ok(adjusted);
    assert.equal(adjusted.type, "adjustment");
    assert.equal(adjusted.typeLabel, "ချိန်ညှိ");
    assert.equal(adjusted.partyName, null);
    assert.equal(adjusted.voucherRef, null);
    assert.equal(money(adjusted.unitPrice), "8.00");

    assert.equal(all.body.summary.lastPurchase?.date, "2026-02-01");
    assert.equal(money(all.body.summary.lastPurchase?.unitPrice), "12.00");
    assert.equal(all.body.summary.lastPurchase?.unitLabel, "လုံး");
    assert.equal(all.body.summary.lastSale?.date, "2026-03-01");
    assert.equal(money(all.body.summary.lastSale?.unitPrice), "15.50");
    assert.equal(new Prisma.Decimal(all.body.summary.onHandBase).toFixed(0), "9");

    const taken = await authed(`/api/items/${item.id}/history?take=1`, token);
    assert.equal(taken.status, 200);
    assert.equal(taken.body.entries.length, 1);
    assert.equal(taken.body.entries[0]!.date, "2026-04-02");
    assert.equal(taken.body.summary.lastPurchase?.date, "2026-02-01");

    const januaryOnly = await authed(`/api/items/${item.id}/history?from=2026-01-01&to=2026-01-31`, token);
    assert.equal(januaryOnly.status, 200);
    assert.deepEqual(
      januaryOnly.body.entries.map((row) => row.date),
      ["2026-01-05"],
    );
    assert.equal(januaryOnly.body.entries[0]!.partyName, supplierA.name);

    const marchOnly = await authed(`/api/items/${item.id}/history?from=2026-03-01&to=2026-03-01`, token);
    assert.equal(marchOnly.status, 200);
    assert.deepEqual(
      marchOnly.body.entries.map((row) => `${row.type}|${row.partyName}`),
      [`sale|${customer.name}`],
    );

    const missing = await authed("/api/items/missing-item/history", token);
    assert.equal(missing.status, 404);
  } finally {
    server.close();
    if (itemIds.length) {
      await prisma.stockLedgerEntry.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.salesReturnLine.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.stockAdjustment.deleteMany({ where: { id: { in: adjustmentIds } } });
    }
    if (salesReturnIds.length) await prisma.salesReturn.deleteMany({ where: { id: { in: salesReturnIds } } });
    if (saleIds.length) {
      await prisma.saleLine.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
    }
    if (purchaseIds.length) {
      await prisma.purchaseLine.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
    }
    if (itemIds.length) await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
    if (customerIds.length) await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    if (supplierIds.length) await prisma.supplier.deleteMany({ where: { id: { in: supplierIds } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});
