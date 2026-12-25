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
  "api rejects zero money and a base quantity that rounds to zero",
  {},
  async () => {
    assignDisposableDatabase();
    process.env.JWT_SECRET = "step8-posting-guard";
    const { prisma } = await import("./prisma.js");
    const { ensureChartOfAccounts } = await import("./accounting.js");
    const { ensureInventoryLocations } = await import("./inventory.js");
    const itemRoutes = (await import("../routes/items.js")).default;
    const purchaseRoutes = (await import("../routes/purchases.js")).default;
    const saleRoutes = (await import("../routes/sales.js")).default;
    const returnRoutes = (await import("../routes/returns.js")).default;
    const openingRoutes = (await import("../routes/openingStock.js")).default;
    const inventoryRoutes = (await import("../routes/inventory.js")).default;
    const stockRoutes = (await import("../routes/stock.js")).default;
    const stamp = `guard-${Date.now()}`;
    const app = express();
    app.use(express.json());
    app.use("/api/items", itemRoutes);
    app.use("/api/purchases", purchaseRoutes);
    app.use("/api/sales", saleRoutes);
    app.use("/api/returns", returnRoutes);
    app.use("/api/opening-stock", openingRoutes);
    app.use("/api/inventory", inventoryRoutes);
    app.use("/api/stock", stockRoutes);
    const server: Server = await new Promise((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const itemIds: string[] = [];
    const purchaseIds: string[] = [];
    const saleIds: string[] = [];

    async function call(pathName: string, token: string, body: unknown) {
      const response = await fetch(`${base}${pathName}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) as Record<string, unknown> : {} };
    }

    async function makeItem(token: string, name: string, quantityInBase: string) {
      const created = await call("/api/items", token, {
        name: `${stamp}-${name}`,
        units: [{ code: "pcs", label: "ခု", quantityInBase, purchasePrice: "10", salePrice: "10" }],
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const itemId = String(created.body.id);
      itemIds.push(itemId);
      const units = created.body.units as Array<{ id: string }>;
      return { itemId, unitId: units[0]!.id };
    }

    try {
      await ensureInventoryLocations();
      await ensureChartOfAccounts();
      const user = await prisma.user.create({
        data: { email: `${stamp}@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
      });
      const token = jwt.sign({ sub: user.id, email: user.email, role: "ADMIN" }, process.env.JWT_SECRET);
      const supplier = await prisma.supplier.create({ data: { name: stamp } });
      const customer = await prisma.customer.create({ data: { name: stamp } });
      const normal = await makeItem(token, "normal", "1");
      const tiny = await makeItem(token, "tiny", "0.000001");
      const convert = await makeItem(token, "convert", "1.000001");

      async function purchase(item: { itemId: string; unitId: string }, quantity: string, unitPrice: string, sequence: number, extra: Record<string, unknown> = {}) {
        return call("/api/purchases/lines", token, {
          supplierId: supplier.id,
          purchaseDate: "2026-09-01",
          sequence,
          itemId: item.itemId,
          unitId: item.unitId,
          quantity,
          unitPrice,
          locationId: "loc_main",
          ...extra,
        });
      }

      const belowCent = await purchase(normal, "1", "0.004999", 1);
      assert.equal(belowCent.status, 400);
      assert.match(String(belowCent.body.error), /0\.00/);
      assert.match(String(belowCent.body.error), new RegExp(stamp));
      assert.equal(await prisma.purchaseTransaction.count({ where: { supplierId: supplier.id, sequence: 1 } }), 0);

      const halfCent = await purchase(normal, "1", "0.005", 2);
      assert.equal(halfCent.status, 201, JSON.stringify(halfCent.body));
      const halfLine = await prisma.purchaseLine.findUniqueOrThrow({ where: { id: String(halfCent.body.id) } });
      purchaseIds.push(halfLine.transactionId);
      assert.equal(halfLine.lineAmount.toFixed(2), "0.01");

      const ordinary = await purchase(normal, "1", "10", 3);
      assert.equal(ordinary.status, 201);
      const ordinaryLine = await prisma.purchaseLine.findUniqueOrThrow({ where: { id: String(ordinary.body.id) } });
      purchaseIds.push(ordinaryLine.transactionId);

      const free = await purchase(normal, "1", "0", 4);
      assert.equal(free.status, 400);
      assert.match(String(free.body.error), /0\.00/);
      const fullDiscount = await purchase(normal, "1", "10", 5, { discountPercent: "100" });
      assert.equal(fullDiscount.status, 400);
      assert.match(String(fullDiscount.body.error), /0\.00/);
      for (const quantity of ["-1", "Infinity", "1e-7", "abc"]) {
        const malformed = await purchase(normal, quantity, "10", 6);
        assert.equal(malformed.status, 400, quantity);
        assert.equal(await prisma.purchaseTransaction.count({ where: { supplierId: supplier.id, sequence: 6 } }), 0);
      }

      const vanished = await purchase(tiny, "0.000001", "10000000", 7);
      assert.equal(vanished.status, 400);
      assert.match(String(vanished.body.error), /0 ဖြစ်သွားသည်/);
      assert.equal(await prisma.purchaseLine.count({ where: { itemId: tiny.itemId } }), 0);
      assert.equal(await prisma.inventoryCostLayer.count({ where: { itemId: tiny.itemId } }), 0);
      assert.equal(await prisma.stockLedgerEntry.count({ where: { itemId: tiny.itemId } }), 0);

      const representable = await purchase(normal, "0.000001", "5000", 8);
      assert.equal(representable.status, 201, JSON.stringify(representable.body));
      const representableLine = await prisma.purchaseLine.findUniqueOrThrow({ where: { id: String(representable.body.id) } });
      purchaseIds.push(representableLine.transactionId);
      assert.equal(representableLine.quantity.toFixed(6), "0.000001");

      const converted = await purchase(convert, "1.000001", "10", 9);
      assert.equal(converted.status, 201, JSON.stringify(converted.body));
      const convertedLine = await prisma.purchaseLine.findUniqueOrThrow({ where: { id: String(converted.body.id) } });
      purchaseIds.push(convertedLine.transactionId);
      const convertedLayer = await prisma.inventoryCostLayer.findFirstOrThrow({ where: { itemId: convert.itemId } });
      assert.equal(convertedLayer.qtyRemaining.toFixed(6), "1.000002");
      assert.equal(convertedLayer.costRemaining.toFixed(2), "10.00");

      const zeroSale = await call("/api/sales/lines", token, {
        customerId: customer.id,
        saleDate: "2026-09-02",
        sequence: 1,
        itemId: normal.itemId,
        unitId: normal.unitId,
        quantity: "1",
        unitPrice: "0",
        locationId: "loc_main",
      });
      assert.equal(zeroSale.status, 400);
      assert.equal(await prisma.saleTransaction.count({ where: { customerId: customer.id } }), 0);

      const sale = await call("/api/sales/lines", token, {
        customerId: customer.id,
        saleDate: "2026-09-02",
        sequence: 2,
        itemId: normal.itemId,
        unitId: normal.unitId,
        quantity: "1",
        unitPrice: "15",
        locationId: "loc_main",
      });
      assert.equal(sale.status, 201, JSON.stringify(sale.body));
      const saleLine = await prisma.saleLine.findUniqueOrThrow({ where: { id: String(sale.body.id) } });
      saleIds.push(saleLine.transactionId);
      const microReturn = await call("/api/returns/sales", token, {
        saleId: saleLine.transactionId,
        returnDate: "2026-09-03",
        reason: "micro",
        locationId: "loc_main",
        lines: [{ sourceLineId: saleLine.id, quantity: "0.000001" }],
      });
      assert.equal(microReturn.status, 400);
      assert.match(String(microReturn.body.error), /0\.00/);
      assert.equal(await prisma.salesReturn.count({ where: { saleId: saleLine.transactionId } }), 0);

      const opening = await call("/api/opening-stock", token, {
        voucherDate: "2026-09-04",
        locationId: "loc_main",
        lines: [{ itemId: normal.itemId, unitId: normal.unitId, quantity: "1", unitCost: "0" }],
      });
      assert.equal(opening.status, 400);
      assert.equal(await prisma.openingStockVoucher.count({ where: { lines: { some: { itemId: normal.itemId } } } }), 0);

      const adjustment = await call("/api/stock/adjustments", token, {
        itemId: normal.itemId,
        unitId: normal.unitId,
        adjustmentDate: "2026-09-05",
        adjustmentType: "MANUAL_PLUS",
        quantity: "1",
        locationId: "loc_main",
        unitCost: "0.004999",
        costConfirmed: true,
      });
      assert.equal(adjustment.status, 400);
      assert.equal(await prisma.stockAdjustment.count({ where: { itemId: normal.itemId } }), 0);

      const locations = await prisma.inventoryLocation.findMany({ where: { active: true }, select: { id: true } });
      const other = locations.find((location) => location.id !== "loc_main");
      assert.ok(other);
      const transfer = await call("/api/inventory/transfers", token, {
        transferDate: "2026-09-06",
        fromLocationId: "loc_main",
        toLocationId: other.id,
        lines: [{ itemId: tiny.itemId, unitId: tiny.unitId, quantity: "0.000001" }],
      });
      assert.equal(transfer.status, 400);
      assert.match(String(transfer.body.error), /0 ဖြစ်သွားသည်/);
      assert.equal(await prisma.stockTransferLine.count({ where: { itemId: tiny.itemId } }), 0);

      const entries = await prisma.journalEntry.findMany({
        where: { sourceId: { in: [...purchaseIds, ...saleIds] } },
        include: { lines: true },
      });
      const bySource = new Map<string, number>();
      let debit = new Prisma.Decimal(0);
      let credit = new Prisma.Decimal(0);
      for (const entry of entries) {
        bySource.set(`${entry.sourceType}:${entry.sourceId}`, (bySource.get(`${entry.sourceType}:${entry.sourceId}`) ?? 0) + 1);
        for (const line of entry.lines) {
          debit = debit.add(line.debit);
          credit = credit.add(line.credit);
        }
      }
      assert.equal(debit.toFixed(2), credit.toFixed(2));
      for (const count of bySource.values()) assert.equal(count, 1);

      const inventory = await prisma.account.findUniqueOrThrow({ where: { systemRole: "INVENTORY" } });
      let inventoryNet = new Prisma.Decimal(0);
      for (const entry of entries) {
        for (const line of entry.lines) {
          if (line.accountId === inventory.id) inventoryNet = inventoryNet.add(line.debit).sub(line.credit);
        }
      }
      const layers = await prisma.inventoryCostLayer.findMany({
        where: { itemId: { in: [normal.itemId, convert.itemId] } },
      });
      const fifo = layers.reduce((sum, layer) => sum.add(layer.costRemaining), new Prisma.Decimal(0));
      assert.equal(inventoryNet.toFixed(2), fifo.toFixed(2));

      const purchasesAccount = await prisma.account.findUniqueOrThrow({ where: { code: "5000" } });
      assert.equal(purchasesAccount.name, "အဝယ်ကုန်ကျစရိတ်");
      assert.equal(purchasesAccount.systemRole, "PURCHASES");
      assert.equal(purchasesAccount.type, "EXPENSE");
      const varianceAccount = await prisma.account.findUniqueOrThrow({ where: { code: "5300" } });
      assert.equal(varianceAccount.name, "အဝယ်ပြန်အမ်းကွာခြားချက်");
      assert.equal(varianceAccount.systemRole, "PURCHASE_RETURN_VARIANCE");
      assert.equal(varianceAccount.type, "EXPENSE");
      assert.equal(await prisma.account.count({ where: { code: "5300" } }), 1);

      const openPurchase = await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: ordinaryLine.transactionId } });
      const ap = openPurchase.totalAmount.sub(openPurchase.paidAmount).sub(openPurchase.returnCredit);
      assert.equal(ap.toFixed(2), "10.00");
      const openSale = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: saleLine.transactionId } });
      const ar = openSale.totalAmount.sub(openSale.receivedAmount).sub(openSale.returnCredit);
      assert.equal(ar.toFixed(2), "15.00");
    } finally {
      server.close();
      const sourceIds = [...purchaseIds, ...saleIds];
      if (sourceIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: sourceIds } } });
      if (saleIds.length) await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
      if (purchaseIds.length) await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
      if (itemIds.length) {
        await prisma.stockLedgerEntry.deleteMany({ where: { itemId: { in: itemIds } } });
        await prisma.inventoryCostAllocation.deleteMany({ where: { itemId: { in: itemIds } } });
        await prisma.inventoryCostLayer.deleteMany({ where: { itemId: { in: itemIds } } });
        await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
      }
      await prisma.customer.deleteMany({ where: { name: stamp } });
      await prisma.supplier.deleteMany({ where: { name: stamp } });
      await prisma.user.deleteMany({ where: { email: `${stamp}@example.com` } });
      await prisma.$disconnect();
    }
  },
);
