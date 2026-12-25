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

test(
  "quantity endpoints keep exact decimals and reject malformed precision",
  {},
  async () => {
    assignDisposableDatabase();
    process.env.JWT_SECRET = "quantity-disposable-secret";
    const { prisma } = await import("./prisma.js");
    const { ensureChartOfAccounts } = await import("./accounting.js");
    const { ensureInventoryLocations } = await import("./inventory.js");
    const itemRoutes = (await import("../routes/items.js")).default;
    const purchaseRoutes = (await import("../routes/purchases.js")).default;
    const saleRoutes = (await import("../routes/sales.js")).default;
    const openingRoutes = (await import("../routes/openingStock.js")).default;
    const inventoryRoutes = (await import("../routes/inventory.js")).default;
    const returnRoutes = (await import("../routes/returns.js")).default;
    const stockRoutes = (await import("../routes/stock.js")).default;
    const stamp = `qty-${Date.now()}`;
    const app = express();
    app.use(express.json());
    app.use("/api/items", itemRoutes);
    app.use("/api/purchases", purchaseRoutes);
    app.use("/api/sales", saleRoutes);
    app.use("/api/opening-stock", openingRoutes);
    app.use("/api/inventory", inventoryRoutes);
    app.use("/api/returns", returnRoutes);
    app.use("/api/stock", stockRoutes);
    const server: Server = await new Promise((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const itemIds: string[] = [];
    const saleIds: string[] = [];
    const purchaseIds: string[] = [];
    let userId = "";

    async function call(pathName: string, token: string, body: unknown, method = "POST") {
      const response = await fetch(`${base}${pathName}`, {
        method,
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: body == null ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) as Record<string, unknown> : {} };
    }

    function friendly(body: Record<string, unknown>) {
      assert.equal(typeof body.error, "string");
      assert.equal(/prisma|sql|stack|invalid `/i.test(String(body.error)), false);
    }

    try {
      await ensureInventoryLocations();
      await ensureChartOfAccounts();
      const user = await prisma.user.create({
        data: { email: `${stamp}@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
      });
      userId = user.id;
      const token = jwt.sign({ sub: user.id, email: user.email, role: "ADMIN" }, process.env.JWT_SECRET);
      const supplier = await prisma.supplier.create({ data: { name: stamp } });
      const customer = await prisma.customer.create({ data: { name: stamp } });
      const created = await call("/api/items", token, {
        name: stamp,
        units: [
          { code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" },
          { code: "pack", label: "ထုပ်", quantityInBase: "1.5", purchasePrice: "15", salePrice: "30" },
          { code: "tiny", label: "အနည်း", quantityInBase: "0.000001", purchasePrice: "1", salePrice: "2" },
        ],
      });
      assert.equal(created.status, 201);
      const itemId = String(created.body.id);
      itemIds.push(itemId);
      const units = created.body.units as Array<{ id: string; code: string; quantityInBase: string }>;
      assert.equal(units.find((unit) => unit.code === "pack")?.quantityInBase, "1.5");
      assert.equal(units.find((unit) => unit.code === "tiny")?.quantityInBase, "0.000001");
      const baseUnit = units.find((unit) => unit.code === "pcs");
      assert.ok(baseUnit);
      const badItem = await call("/api/items", token, {
        name: `${stamp}-bad`,
        units: [{ code: "pcs", label: "ခု", quantityInBase: "1.1234567", purchasePrice: "1", salePrice: "2" }],
      });
      assert.equal(badItem.status, 400);
      friendly(badItem.body);
      const zeroMinimum = await call(`/api/items/${itemId}`, token, { minQty: "0" }, "PATCH");
      assert.equal(zeroMinimum.status, 200);
      const preciseMinimum = await call(`/api/items/${itemId}`, token, { minQty: "1.1234567" }, "PATCH");
      assert.equal(preciseMinimum.status, 400);
      friendly(preciseMinimum.body);

      const purchase = await call("/api/purchases/lines", token, {
        supplierId: supplier.id,
        purchaseDate: "2026-11-28",
        sequence: 1,
        itemId,
        unitId: baseUnit.id,
        quantity: "1.5",
        unitPrice: "10",
        locationId: "loc_main",
      });
      assert.equal(purchase.status, 201);
      const purchaseLine = await prisma.purchaseLine.findUniqueOrThrow({ where: { id: String(purchase.body.id) } });
      purchaseIds.push(purchaseLine.transactionId);
      assert.equal(purchaseLine.quantity.toFixed(), "1.5");
      const badPurchase = await call("/api/purchases/lines", token, {
        supplierId: supplier.id,
        purchaseDate: "2026-11-28",
        sequence: 2,
        itemId,
        unitId: baseUnit.id,
        quantity: "1e2",
        unitPrice: "10",
        locationId: "loc_main",
      });
      assert.equal(badPurchase.status, 400);
      friendly(badPurchase.body);

      const sale = await call("/api/sales/lines", token, {
        customerId: customer.id,
        saleDate: "2026-11-28",
        sequence: 1,
        itemId,
        unitId: baseUnit.id,
        quantity: "0.000001",
        unitPrice: "5000",
        locationId: "loc_main",
      });
      assert.equal(sale.status, 201);
      const saleLine = await prisma.saleLine.findUniqueOrThrow({ where: { id: String(sale.body.id) } });
      saleIds.push(saleLine.transactionId);
      assert.equal(saleLine.quantity.toFixed(), "0.000001");
      const badSale = await call("/api/sales/lines", token, {
        customerId: customer.id,
        saleDate: "2026-11-28",
        sequence: 2,
        itemId,
        unitId: baseUnit.id,
        quantity: "1.1234567",
        unitPrice: "20",
        locationId: "loc_main",
      });
      assert.equal(badSale.status, 400);
      friendly(badSale.body);

      const badReturn = await call("/api/returns/sales", token, {
        saleId: saleLine.transactionId,
        returnDate: "2026-11-28",
        reason: "precision",
        locationId: "loc_main",
        refundAmount: "0",
        lines: [{ sourceLineId: saleLine.id, quantity: "1e-3" }],
      });
      assert.equal(badReturn.status, 400);
      friendly(badReturn.body);
      const goodReturn = await call("/api/returns/sales", token, {
        saleId: saleLine.transactionId,
        returnDate: "2026-11-28",
        reason: "precision",
        locationId: "loc_main",
        refundAmount: "0",
        lines: [{ sourceLineId: saleLine.id, quantity: "0.000001" }],
      });
      assert.equal(goodReturn.status, 201);

      const opening = await call("/api/opening-stock", token, {
        voucherDate: "2026-11-27",
        locationId: "loc_main",
        lines: [{ itemId, unitId: baseUnit.id, quantity: "1.5", unitCost: "10" }],
      });
      assert.equal(opening.status, 201);
      const badOpening = await call("/api/opening-stock", token, {
        voucherDate: "2026-11-26",
        locationId: "loc_main",
        lines: [{ itemId, unitId: baseUnit.id, quantity: "01", unitCost: "10" }],
      });
      assert.equal(badOpening.status, 400);
      friendly(badOpening.body);

      const locations = await prisma.inventoryLocation.findMany({ where: { active: true }, select: { id: true } });
      const other = locations.find((location) => location.id !== "loc_main");
      assert.ok(other);
      const transfer = await call("/api/inventory/transfers", token, {
        transferDate: "2026-11-28",
        fromLocationId: "loc_main",
        toLocationId: other.id,
        lines: [{ itemId, unitId: baseUnit.id, quantity: "0.5" }],
      });
      assert.equal(transfer.status, 201);
      const transferLine = await prisma.stockTransferLine.findFirstOrThrow({
        where: { transfer: { id: String(transfer.body.id) } },
      });
      assert.equal(transferLine.quantity.toFixed(), "0.5");
      const badTransfer = await call("/api/inventory/transfers", token, {
        transferDate: "2026-11-28",
        fromLocationId: "loc_main",
        toLocationId: other.id,
        lines: [{ itemId, unitId: baseUnit.id, quantity: "NaN" }],
      });
      assert.equal(badTransfer.status, 400);
      friendly(badTransfer.body);

      const adjustment = await call("/api/stock/adjustments", token, {
        itemId,
        unitId: baseUnit.id,
        adjustmentDate: "2026-11-29",
        adjustmentType: "MANUAL_PLUS",
        quantity: "0.000001",
        locationId: "loc_main",
        unitCost: "5000",
        costConfirmed: true,
      });
      assert.equal(adjustment.status, 201);
      assert.equal(new Prisma.Decimal(String(adjustment.body.quantity)).toFixed(), "0.000001");
    } finally {
      server.close();
      const saleReturns = saleIds.length ? await prisma.salesReturn.findMany({ where: { saleId: { in: saleIds } }, select: { id: true } }) : [];
      const adjustments = itemIds.length ? await prisma.stockAdjustment.findMany({ where: { itemId: { in: itemIds } }, select: { id: true } }) : [];
      const transfers = itemIds.length ? await prisma.stockTransfer.findMany({ where: { lines: { some: { itemId: { in: itemIds } } } }, select: { id: true } }) : [];
      const openings = itemIds.length ? await prisma.openingStockVoucher.findMany({ where: { lines: { some: { itemId: { in: itemIds } } } }, select: { id: true } }) : [];
      const sourceIds = [
        ...saleReturns.map((row) => row.id),
        ...adjustments.map((row) => row.id),
        ...saleIds,
        ...purchaseIds,
        ...openings.map((row) => row.id),
      ];
      if (sourceIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: sourceIds } } });
      if (saleIds.length) await prisma.salesReturn.deleteMany({ where: { saleId: { in: saleIds } } });
      if (adjustments.length) await prisma.stockAdjustment.deleteMany({ where: { id: { in: adjustments.map((row) => row.id) } } });
      if (transfers.length) await prisma.stockTransfer.deleteMany({ where: { id: { in: transfers.map((row) => row.id) } } });
      if (openings.length) await prisma.openingStockVoucher.deleteMany({ where: { id: { in: openings.map((row) => row.id) } } });
      if (itemIds.length) {
        await prisma.stockLedgerEntry.deleteMany({ where: { itemId: { in: itemIds } } });
        await prisma.inventoryCostAllocation.deleteMany({ where: { itemId: { in: itemIds } } });
        await prisma.inventoryCostLayer.deleteMany({ where: { itemId: { in: itemIds } } });
      }
      if (saleIds.length) await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
      if (purchaseIds.length) await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
      if (itemIds.length) await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
      await prisma.customer.deleteMany({ where: { name: stamp } });
      await prisma.supplier.deleteMany({ where: { name: stamp } });
      if (userId) await prisma.user.deleteMany({ where: { id: userId } });
      await prisma.$disconnect();
    }
  },
);
