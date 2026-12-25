import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import express from "express";
import bcrypt from "bcryptjs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test("negative stock modes, item price edit, cash rename, loan convert", { timeout: 120_000 }, async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "disposable-update-features-secret-32";
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const saleRoutes = (await import("../routes/sales.js")).default;
  const itemRoutes = (await import("../routes/items.js")).default;
  const cashRoutes = (await import("../routes/cash.js")).default;
  const loanRoutes = (await import("../routes/loans.js")).default;
  const shopSettingRoutes = (await import("../routes/shopSettings.js")).default;
  const authRoutes = (await import("../routes/auth.js")).default;
  const purchaseRoutes = (await import("../routes/purchases.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  app.use("/api/sales", saleRoutes);
  app.use("/api/purchases", purchaseRoutes);
  app.use("/api/items", itemRoutes);
  app.use("/api/cash", cashRoutes);
  app.use("/api/loans", loanRoutes);
  app.use("/api/shop-settings", shopSettingRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `upd-${Date.now()}`;
  const password = "correct-horse";
  let adminId = "";
  let itemId = "";
  let cashId = "";
  let cashName = "";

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
    return { status: response.status, body: text ? JSON.parse(text) as Record<string, unknown> : {} };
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
    const customer = await prisma.customer.create({ data: { name: `${stamp}-c` } });
    const supplier = await prisma.supplier.create({ data: { name: `${stamp}-s` } });
    const item = await prisma.item.create({
      data: {
        name: `${stamp}-item`,
        units: { create: { code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" } },
      },
      include: { units: true },
    });
    const unit = item.units[0]!;
    itemId = item.id;

    await prisma.shopSetting.upsert({
      where: { id: "shop" },
      create: { id: "shop", negativeStockMode: "BLOCK" },
      update: { negativeStockMode: "BLOCK" },
    });
    const blocked = await call("/api/sales/lines", {
      method: "POST",
      token,
      body: {
        customerId: customer.id,
        saleDate: "2026-07-01",
        itemId: item.id,
        unitId: unit.id,
        quantity: "1",
        unitPrice: "20",
        locationId: "loc_main",
      },
    });
    assert.equal(blocked.status, 409);

    await call("/api/shop-settings", { method: "PATCH", token, body: { negativeStockMode: "WARN" } });
    const warned = await call("/api/sales/lines", {
      method: "POST",
      token,
      body: {
        customerId: customer.id,
        saleDate: "2026-07-01",
        itemId: item.id,
        unitId: unit.id,
        quantity: "1",
        unitPrice: "20",
        locationId: "loc_main",
      },
    });
    assert.equal(warned.status, 409);
    assert.equal(warned.body.code, "NEGATIVE_STOCK_WARN");

    const allowed = await call("/api/sales/lines", {
      method: "POST",
      token,
      body: {
        customerId: customer.id,
        saleDate: "2026-07-01",
        itemId: item.id,
        unitId: unit.id,
        quantity: "1",
        unitPrice: "20",
        locationId: "loc_main",
        confirmNegativeStock: true,
      },
    });
    assert.equal(allowed.status, 201);
    const saleLine = await prisma.saleLine.findFirst({ where: { itemId: item.id } });
    assert.equal(saleLine?.costConfirmed, false);

    const price = await call(`/api/items/${item.id}/units/${unit.id}`, {
      method: "PATCH",
      token,
      body: { salePrice: "25", purchasePrice: "11" },
    });
    assert.equal(price.status, 200);
    const kept = await prisma.saleLine.findFirst({ where: { id: String(allowed.body.id) } });
    assert.equal(kept?.unitPrice.toString(), "20");

    const accounts = await call("/api/cash/money-accounts", { token });
    const cash = (accounts.body as unknown as Array<{ id: string; kind: string; name: string }>).find((row) => row.kind === "CASH");
    assert.ok(cash);
    cashId = cash!.id;
    cashName = cash!.name;
    const renamed = await call(`/api/cash/money-accounts/${cash!.id}`, {
      method: "PATCH",
      token,
      body: { name: `${stamp}-cash` },
    });
    assert.equal(renamed.status, 200);

    await prisma.shopSetting.update({ where: { id: "shop" }, data: { negativeStockMode: "ALLOW" } });
    const loan = await call("/api/loans", {
      method: "POST",
      token,
      body: {
        partyType: "CUSTOMER",
        customerId: customer.id,
        loanDate: "2026-07-02",
        locationId: "loc_main",
        lines: [{ itemId: item.id, unitId: unit.id, quantity: "2" }],
      },
    });
    assert.equal(loan.status, 201);
    const loanLineId = String(((loan.body.lines as Array<{ id: string }>)[0]!).id);
    const converted = await call(`/api/loans/lines/${loanLineId}/convert`, {
      method: "POST",
      token,
      body: { quantity: "1", unitPrice: "25", date: "2026-07-03" },
    });
    assert.equal(converted.status, 200);
    const remaining = await prisma.loanLine.findUnique({ where: { id: loanLineId } });
    assert.equal(remaining?.remainingQty.toString(), "1");
    const saleLedgers = await prisma.stockLedgerEntry.count({ where: { itemId: item.id, sourceType: "SALE_LINE" } });
    const loanLedgers = await prisma.stockLedgerEntry.findMany({ where: { itemId: item.id, sourceType: "LOAN_OUT" } });
    assert.equal(saleLedgers >= 1, true);
    assert.equal(loanLedgers[0]?.qtyBase.toString(), "-1");

    await prisma.shopSetting.update({ where: { id: "shop" }, data: { negativeStockMode: "BLOCK", defaultSettlement: "FULL_CREDIT" } });
  } finally {
    await prisma.shopSetting.updateMany({ data: { negativeStockMode: "BLOCK", defaultSettlement: "FULL_CREDIT" } });
    if (cashId && cashName) {
      await prisma.moneyAccount.update({ where: { id: cashId }, data: { name: cashName } }).catch(() => undefined);
    }
    const sales = await prisma.saleTransaction.findMany({
      where: { customer: { name: { contains: stamp } } },
      select: { id: true, lines: { select: { id: true } }, payments: { select: { id: true } } },
    });
    const saleIds = sales.map((row) => row.id);
    const saleSourceIds = [
      ...saleIds,
      ...sales.flatMap((row) => row.lines.map((line) => line.id)),
      ...sales.flatMap((row) => row.payments.map((payment) => payment.id)),
    ];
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
    if (saleSourceIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: saleSourceIds } } });
    if (saleIds.length) {
      await prisma.salePayment.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleLine.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
    }
    if (loanIds.length) {
      await prisma.loanLine.deleteMany({ where: { voucherId: { in: loanIds } } });
      await prisma.loanVoucher.deleteMany({ where: { id: { in: loanIds } } });
    }
    if (itemId) await prisma.item.deleteMany({ where: { id: itemId } });
    await prisma.customer.deleteMany({ where: { name: { contains: stamp } } });
    await prisma.supplier.deleteMany({ where: { name: { contains: stamp } } });
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } });
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});
