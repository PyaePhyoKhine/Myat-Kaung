import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import express from "express";
import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test("loan patch, unique sequence, convert discount, return precision, list filters, and refund date", { timeout: 120_000 }, async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "disposable-loan-return-secret-32ch";
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const loanRoutes = (await import("../routes/loans.js")).default;
  const saleRoutes = (await import("../routes/sales.js")).default;
  const purchaseRoutes = (await import("../routes/purchases.js")).default;
  const returnRoutes = (await import("../routes/returns.js")).default;
  const reportRoutes = (await import("../routes/reports.js")).default;
  const authRoutes = (await import("../routes/auth.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  app.use("/api/loans", loanRoutes);
  app.use("/api/sales", saleRoutes);
  app.use("/api/purchases", purchaseRoutes);
  app.use("/api/returns", returnRoutes);
  app.use("/api/reports", reportRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `lrf-${Date.now()}`;
  const password = "correct-horse";
  let adminId = "";
  let itemId = "";

  async function call(path: string, options: { method?: string; token?: string; body?: unknown } = {}) {
    const response = await fetch(`${base}${path}`, {
      method: options.method ?? "GET",
      headers: {
        "content-type": "application/json",
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    const text = await response.text();
    const json = text && (text.startsWith("{") || text.startsWith("[")) ? JSON.parse(text) : text;
    return { status: response.status, body: json as Record<string, unknown> | unknown[] | string };
  }

  try {
    await ensureInventoryLocations();
    await ensureChartOfAccounts();
    const admin = await prisma.user.create({
      data: { email: `${stamp}@example.test`, passwordHash: await bcrypt.hash(password, 4), role: "ADMIN" },
    });
    adminId = admin.id;
    const login = await call("/api/auth/login", { method: "POST", body: { email: admin.email, password } });
    const token = String((login.body as { token: string }).token);
    const customer = await prisma.customer.create({ data: { name: `${stamp}-c` } });
    const supplier = await prisma.supplier.create({ data: { name: `${stamp}-s` } });
    const item = await prisma.item.create({
      data: {
        name: `${stamp}-item`,
        units: {
          create: [
            { code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" },
            { code: "pk", label: "ဖာ", quantityInBase: "6", purchasePrice: "60", salePrice: "1000" },
          ],
        },
      },
      include: { units: true },
    });
    itemId = item.id;
    const piece = item.units.find((unit) => unit.code === "pcs")!;
    const pack = item.units.find((unit) => unit.code === "pk")!;

    await prisma.shopSetting.upsert({
      where: { id: "shop" },
      update: { negativeStockMode: "ALLOW" },
      create: { id: "shop", negativeStockMode: "ALLOW" },
    });
    await prisma.purchaseTransaction.create({
      data: {
        supplierId: supplier.id,
        purchaseDate: new Date("2026-09-01T12:00:00.000Z"),
        sequence: 1,
        locationId: "loc_main",
        totalAmount: "200",
        lines: { create: { itemId: item.id, unitId: piece.id, quantity: "20", unitPrice: "10", lineAmount: "200" } },
      },
    });
    const { replayItems } = await import("./fifo.js");
    await prisma.$transaction((tx) => replayItems(tx, [item.id]));

    const loan = await call("/api/loans", {
      method: "POST",
      token,
      body: {
        partyType: "CUSTOMER",
        customerId: customer.id,
        loanDate: "2026-09-02",
        locationId: "loc_main",
        sequence: 1,
        lines: [{ itemId: item.id, unitId: piece.id, quantity: "5" }],
      },
    });
    assert.equal(loan.status, 201, JSON.stringify(loan.body));
    const loanLineId = String((((loan.body as { lines: Array<{ id: string }> }).lines)[0]!).id);

    const dup = await call("/api/loans", {
      method: "POST",
      token,
      body: {
        partyType: "CUSTOMER",
        customerId: customer.id,
        loanDate: "2026-09-02",
        locationId: "loc_main",
        sequence: 1,
        lines: [{ itemId: item.id, unitId: piece.id, quantity: "1" }],
      },
    });
    assert.equal(dup.status, 400);

    const patched = await call(`/api/loans/lines/${loanLineId}`, {
      method: "PATCH",
      token,
      body: { quantity: "3" },
    });
    assert.equal(patched.status, 200, JSON.stringify(patched.body));
    const afterPatch = await prisma.loanLine.findUniqueOrThrow({ where: { id: loanLineId } });
    assert.equal(afterPatch.quantity.toString(), "3");
    assert.equal(afterPatch.remainingQty.toString(), "3");

    const converted = await call(`/api/loans/lines/${loanLineId}/convert`, {
      method: "POST",
      token,
      body: { quantity: "1", unitPrice: "100", discountPercent: "10", date: "2026-09-04" },
    });
    assert.equal(converted.status, 200, JSON.stringify(converted.body));
    const sale = await prisma.saleTransaction.findUniqueOrThrow({
      where: { id: String((converted.body as { transactionId: string }).transactionId) },
      include: { lines: true },
    });
    assert.equal(sale.saleDate.toISOString().slice(0, 10), "2026-09-04");
    assert.equal(sale.lines[0]?.discountPercent.toString(), "10");
    assert.equal(new Prisma.Decimal(sale.totalAmount).toFixed(2), "90.00");

    const blockedPatch = await call(`/api/loans/lines/${loanLineId}`, {
      method: "PATCH",
      token,
      body: { quantity: "0.5" },
    });
    assert.equal(blockedPatch.status, 400);

    const packSale = await prisma.saleTransaction.create({
      data: {
        customerId: customer.id,
        saleDate: new Date("2026-09-05T12:00:00.000Z"),
        sequence: 20,
        locationId: "loc_main",
        totalAmount: "1000",
        lines: { create: { itemId: item.id, unitId: pack.id, quantity: "1", unitPrice: "1000", lineAmount: "1000" } },
      },
      include: { lines: true },
    });
    await prisma.$transaction((tx) => replayItems(tx, [item.id]));
    const packSaleId = packSale.id;
    const packLine = packSale.lines[0]!;
    const returned = await call("/api/returns/sales", {
      method: "POST",
      token,
      body: {
        saleId: packSaleId,
        returnDate: "2026-09-06",
        reason: "တစ်လုံးပြန်",
        locationId: "loc_main",
        refundDate: "2026-09-05",
        lines: [{ sourceLineId: packLine.id, unitId: piece.id, quantity: "1" }],
      },
    });
    assert.equal(returned.status, 400);

    const okReturn = await call("/api/returns/sales", {
      method: "POST",
      token,
      body: {
        saleId: packSaleId,
        returnDate: "2026-09-06",
        reason: "တစ်လုံးပြန်",
        locationId: "loc_main",
        lines: [{ sourceLineId: packLine.id, unitId: piece.id, quantity: "1" }],
      },
    });
    assert.equal(okReturn.status, 201, JSON.stringify(okReturn.body));
    const returnLine = await prisma.salesReturnLine.findFirstOrThrow({
      where: { saleLineId: packLine.id },
    });
    assert.ok(returnLine.unitPrice.decimalPlaces() >= 4 || returnLine.unitPrice.toFixed(6) === "166.666667");
    assert.equal(returnLine.unitPrice.toDecimalPlaces(6).toFixed(6), new Prisma.Decimal(1000).div(6).toDecimalPlaces(6).toFixed(6));

    const listed = await call(`/api/returns/sales?from=2026-09-06&to=2026-09-06&customerId=${customer.id}&limit=1`, { token });
    assert.equal(listed.status, 200);
    assert.equal(Array.isArray(listed.body), true);
    assert.equal((listed.body as unknown[]).length, 1);
    const outside = await call(`/api/returns/sales?from=2026-09-01&to=2026-09-01&customerId=${customer.id}`, { token });
    assert.equal((outside.body as unknown[]).length, 0);

    const csv = await fetch(`${base}/api/reports/inventory-value.csv`, { headers: { authorization: `Bearer ${token}` } });
    const csvText = await csv.text();
    assert.equal(csv.status, 200);
    assert.match(csvText, /ချေးထုတ်/);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    if (itemId) {
      await prisma.salesReturnLine.deleteMany({ where: { itemId } });
      await prisma.salesReturn.deleteMany({ where: { sale: { customer: { name: { startsWith: stamp } } } } });
      await prisma.salePayment.deleteMany({ where: { transaction: { customer: { name: { startsWith: stamp } } } } });
      await prisma.saleLine.deleteMany({ where: { itemId } });
      await prisma.saleTransaction.deleteMany({ where: { customer: { name: { startsWith: stamp } } } });
      await prisma.loanLine.deleteMany({ where: { itemId } });
      await prisma.loanVoucher.deleteMany({ where: { customer: { name: { startsWith: stamp } } } });
      await prisma.purchaseLine.deleteMany({ where: { itemId } });
      await prisma.purchaseTransaction.deleteMany({ where: { supplier: { name: { startsWith: stamp } } } });
      await prisma.inventoryCostAllocation.deleteMany({ where: { itemId } });
      await prisma.inventoryCostLayer.deleteMany({ where: { itemId } });
      await prisma.stockLedgerEntry.deleteMany({ where: { itemId } });
      await prisma.itemUnit.deleteMany({ where: { itemId } });
      await prisma.item.deleteMany({ where: { id: itemId } });
    }
    await prisma.customer.deleteMany({ where: { name: { startsWith: stamp } } });
    await prisma.supplier.deleteMany({ where: { name: { startsWith: stamp } } });
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } });
    await prisma.$disconnect();
  }
});
