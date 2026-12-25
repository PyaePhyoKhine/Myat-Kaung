import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import express from "express";
import bcrypt from "bcryptjs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test("loan buyer is stored and copied onto converted sale and purchase", { timeout: 120_000 }, async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "disposable-loan-buyer-secret-32chars";
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const loanRoutes = (await import("../routes/loans.js")).default;
  const authRoutes = (await import("../routes/auth.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  app.use("/api/loans", loanRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `loan-buyer-${Date.now()}`;
  const password = "correct-horse";
  let adminId = "";
  let itemId = "";
  let buyerId = "";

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
    return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
  }

  try {
    await ensureInventoryLocations();
    await ensureChartOfAccounts();
    const admin = await prisma.user.create({
      data: { email: `${stamp}@example.test`, passwordHash: await bcrypt.hash(password, 4), role: "ADMIN" },
    });
    adminId = admin.id;
    const login = await call("/api/auth/login", { method: "POST", body: { email: admin.email, password } });
    const token = String(login.body.token);
    const buyer = await prisma.buyer.create({ data: { name: `${stamp}-buyer` } });
    buyerId = buyer.id;
    const customer = await prisma.customer.create({ data: { name: `${stamp}-c` } });
    const supplier = await prisma.supplier.create({ data: { name: `${stamp}-s` } });
    const item = await prisma.item.create({
      data: {
        name: `${stamp}-item`,
        units: { create: { code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" } },
      },
      include: { units: true },
    });
    itemId = item.id;
    const unit = item.units[0]!;

    await prisma.shopSetting.upsert({
      where: { id: "shop" },
      update: { negativeStockMode: "ALLOW" },
      create: { id: "shop", negativeStockMode: "ALLOW" },
    });
    await prisma.purchaseTransaction.create({
      data: {
        supplierId: supplier.id,
        purchaseDate: new Date("2026-07-01T12:00:00.000Z"),
        sequence: 1,
        locationId: "loc_main",
        lines: { create: { itemId: item.id, unitId: unit.id, quantity: "20", unitPrice: "10", lineAmount: "200" } },
      },
    });

    const loan = await call("/api/loans", {
      method: "POST",
      token,
      body: {
        partyType: "CUSTOMER",
        customerId: customer.id,
        loanDate: "2026-07-02",
        locationId: "loc_main",
        buyerId: buyer.id,
        lines: [{ itemId: item.id, unitId: unit.id, quantity: "2", buyerId: buyer.id }],
      },
    });
    assert.equal(loan.status, 201);
    assert.equal((loan.body.buyer as { id: string } | null)?.id, buyer.id);
    const loanLineId = String(((loan.body.lines as Array<{ id: string; buyerId: string | null }>)[0]!).id);
    assert.equal(((loan.body.lines as Array<{ buyerId: string | null }>)[0]!).buyerId, buyer.id);

    const converted = await call(`/api/loans/lines/${loanLineId}/convert`, {
      method: "POST",
      token,
      body: { quantity: "1", unitPrice: "25", date: "2026-07-03" },
    });
    assert.equal(converted.status, 200);
    const sale = await prisma.saleTransaction.findUnique({ where: { id: String(converted.body.transactionId) } });
    assert.equal(sale?.buyerId, buyer.id);

    const purchaseLoan = await call("/api/loans", {
      method: "POST",
      token,
      body: {
        partyType: "SUPPLIER",
        supplierId: supplier.id,
        loanDate: "2026-07-02",
        locationId: "loc_main",
        buyerId: buyer.id,
        lines: [{ itemId: item.id, unitId: unit.id, quantity: "2", buyerId: buyer.id }],
      },
    });
    assert.equal(purchaseLoan.status, 201);
    const purchaseLineId = String(((purchaseLoan.body.lines as Array<{ id: string }>)[0]!).id);
    const purchaseConverted = await call(`/api/loans/lines/${purchaseLineId}/convert`, {
      method: "POST",
      token,
      body: { quantity: "1", unitPrice: "12", date: "2026-07-03" },
    });
    assert.equal(purchaseConverted.status, 200);
    const purchase = await prisma.purchaseTransaction.findUnique({
      where: { id: String(purchaseConverted.body.transactionId) },
    });
    assert.equal(purchase?.buyerId, buyer.id);

    const legacy = await prisma.loanVoucher.create({
      data: {
        partyType: "CUSTOMER",
        customerId: customer.id,
        loanDate: new Date("2026-07-04T12:00:00.000Z"),
        sequence: 9,
        locationId: "loc_main",
        lines: {
          create: {
            itemId: item.id,
            unitId: unit.id,
            quantity: "1",
            qtyBase: "1",
            remainingQty: "1",
            remainingQtyBase: "1",
          },
        },
      },
      include: { lines: true },
    });
    const { syncLoanLineToLedger } = await import("./stockLedger.js");
    const { replayItems } = await import("./fifo.js");
    await syncLoanLineToLedger(legacy.lines[0]!.id);
    await replayItems(prisma, [item.id]);
    const legacyConvert = await call(`/api/loans/lines/${legacy.lines[0]!.id}/convert`, {
      method: "POST",
      token,
      body: { quantity: "1", unitPrice: "20", date: "2026-07-04" },
    });
    assert.equal(legacyConvert.status, 200);
  } finally {
    await prisma.shopSetting.updateMany({ data: { negativeStockMode: "BLOCK" } });
    const sales = await prisma.saleTransaction.findMany({
      where: { customer: { name: { contains: stamp } } },
      select: { id: true, lines: { select: { id: true } } },
    });
    const saleIds = sales.map((row) => row.id);
    const purchases = await prisma.purchaseTransaction.findMany({
      where: { supplier: { name: { contains: stamp } } },
      select: { id: true, lines: { select: { id: true } } },
    });
    const purchaseIds = purchases.map((row) => row.id);
    const loans = await prisma.loanVoucher.findMany({
      where: { OR: [{ customer: { name: { contains: stamp } } }, { supplier: { name: { contains: stamp } } }] },
      select: { id: true },
    });
    const loanIds = loans.map((row) => row.id);
    if (itemId) {
      await prisma.stockLedgerEntry.deleteMany({ where: { itemId } });
      await prisma.inventoryCostAllocation.deleteMany({ where: { itemId } });
      await prisma.inventoryCostLayer.deleteMany({ where: { itemId } });
    }
    const sourceIds = [
      ...saleIds,
      ...sales.flatMap((row) => row.lines.map((line) => line.id)),
      ...purchaseIds,
      ...purchases.flatMap((row) => row.lines.map((line) => line.id)),
    ];
    if (sourceIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: sourceIds } } });
    if (saleIds.length) {
      await prisma.saleLine.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
    }
    if (purchaseIds.length) {
      await prisma.purchaseLine.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
    }
    if (loanIds.length) {
      await prisma.loanLine.deleteMany({ where: { voucherId: { in: loanIds } } });
      await prisma.loanVoucher.deleteMany({ where: { id: { in: loanIds } } });
    }
    if (itemId) await prisma.item.deleteMany({ where: { id: itemId } });
    await prisma.customer.deleteMany({ where: { name: { contains: stamp } } });
    await prisma.supplier.deleteMany({ where: { name: { contains: stamp } } });
    if (buyerId) await prisma.buyer.deleteMany({ where: { id: buyerId } });
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } });
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});
