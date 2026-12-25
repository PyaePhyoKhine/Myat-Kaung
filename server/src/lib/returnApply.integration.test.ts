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

function money(value: Prisma.Decimal | string | number | null | undefined): string {
  return new Prisma.Decimal(value ?? 0).toDecimalPlaces(2).toFixed(2);
}

test("return credit applies to the nearest outstanding voucher and leaves party AR/AP unchanged", { timeout: 120_000 }, async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "disposable-return-apply-secret-32ch";
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const saleRoutes = (await import("../routes/sales.js")).default;
  const purchaseRoutes = (await import("../routes/purchases.js")).default;
  const itemRoutes = (await import("../routes/items.js")).default;
  const returnRoutes = (await import("../routes/returns.js")).default;
  const authRoutes = (await import("../routes/auth.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  app.use("/api/items", itemRoutes);
  app.use("/api/purchases", purchaseRoutes);
  app.use("/api/sales", saleRoutes);
  app.use("/api/returns", returnRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `ret-apply-${Date.now()}`;
  const password = "correct-horse";
  let priorMode = "BLOCK";

  async function call(pathName: string, options: { method?: string; token?: string; body?: unknown } = {}) {
    const response = await fetch(`${base}${pathName}`, {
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

  async function customerAr(customerId: string) {
    const rows = await prisma.saleTransaction.findMany({
      where: { customerId },
      select: { totalAmount: true, receivedAmount: true, returnCredit: true },
    });
    return rows.reduce(
      (sum, row) => sum.add(row.totalAmount).sub(row.receivedAmount).sub(row.returnCredit),
      new Prisma.Decimal(0),
    );
  }

  async function supplierAp(supplierId: string) {
    const rows = await prisma.purchaseTransaction.findMany({
      where: { supplierId },
      select: { totalAmount: true, paidAmount: true, returnCredit: true },
    });
    return rows.reduce(
      (sum, row) => sum.add(row.totalAmount).sub(row.paidAmount).sub(row.returnCredit),
      new Prisma.Decimal(0),
    );
  }

  async function journalBalanced(sourceType: string, sourceId: string) {
    const entry = await prisma.journalEntry.findUnique({
      where: { sourceType_sourceId: { sourceType, sourceId } },
      include: { lines: true },
    });
    assert.ok(entry, `${sourceType} journal missing`);
    const debit = entry.lines.reduce((sum, line) => sum.add(line.debit), new Prisma.Decimal(0));
    const credit = entry.lines.reduce((sum, line) => sum.add(line.credit), new Prisma.Decimal(0));
    assert.equal(money(debit), money(credit));
  }

  try {
    await ensureInventoryLocations();
    await ensureChartOfAccounts();
    const admin = await prisma.user.create({
      data: { email: `${stamp}@example.test`, passwordHash: await bcrypt.hash(password, 4), role: "ADMIN" },
    });
    const login = await call("/api/auth/login", { method: "POST", body: { email: admin.email, password } });
    const token = String(login.body.token);
    const customer = await prisma.customer.create({ data: { name: `${stamp}-c` } });
    const supplier = await prisma.supplier.create({ data: { name: `${stamp}-s` } });
    const cash = await prisma.moneyAccount.findFirst({
      where: { active: true, account: { systemRole: "CASH" } },
      select: { id: true },
    });
    assert.ok(cash);
    priorMode = (await prisma.shopSetting.findUnique({ where: { id: "shop" } }))?.negativeStockMode ?? "BLOCK";
    await prisma.shopSetting.upsert({
      where: { id: "shop" },
      update: { negativeStockMode: "ALLOW" },
      create: { id: "shop", negativeStockMode: "ALLOW" },
    });

    const item = await call("/api/items", {
      method: "POST",
      token,
      body: {
        name: `${stamp}-item`,
        units: [{ code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" }],
      },
    });
    assert.equal(item.status, 201, JSON.stringify(item.body));
    const itemId = String(item.body.id);
    const unitId = String(((item.body.units as Array<{ id: string }>)[0]!).id);

    const buyOld = await call("/api/purchases/lines", {
      method: "POST",
      token,
      body: {
        supplierId: supplier.id,
        purchaseDate: "2026-09-01",
        sequence: 1,
        itemId,
        unitId,
        quantity: "20",
        unitPrice: "10",
        discountPercent: "0",
        locationId: "loc_main",
        entrySource: "GRID",
      },
    });
    assert.equal(buyOld.status, 201, JSON.stringify(buyOld.body));
    const buyNew = await call("/api/purchases/lines", {
      method: "POST",
      token,
      body: {
        supplierId: supplier.id,
        purchaseDate: "2026-09-10",
        sequence: 1,
        itemId,
        unitId,
        quantity: "10",
        unitPrice: "10",
        discountPercent: "0",
        locationId: "loc_main",
        entrySource: "GRID",
      },
    });
    assert.equal(buyNew.status, 201, JSON.stringify(buyNew.body));
    const oldPurchaseId = String(buyOld.body.transactionId);
    const newPurchaseId = String(buyNew.body.transactionId);
    const newPurchaseLineId = String(buyNew.body.id);

    const payNewBuy = await call(`/api/purchases/transactions/${newPurchaseId}/payments`, {
      method: "POST",
      token,
      body: { paymentDate: "2026-09-10", amount: "100", moneyAccountId: cash.id },
    });
    assert.equal(payNewBuy.status, 201, JSON.stringify(payNewBuy.body));

    const saleOld = await call("/api/sales/lines", {
      method: "POST",
      token,
      body: {
        customerId: customer.id,
        saleDate: "2026-09-02",
        sequence: 1,
        itemId,
        unitId,
        quantity: "5",
        unitPrice: "20",
        discountPercent: "0",
        locationId: "loc_main",
        entrySource: "GRID",
      },
    });
    assert.equal(saleOld.status, 201, JSON.stringify(saleOld.body));
    const saleNew = await call("/api/sales/lines", {
      method: "POST",
      token,
      body: {
        customerId: customer.id,
        saleDate: "2026-09-11",
        sequence: 1,
        itemId,
        unitId,
        quantity: "4",
        unitPrice: "20",
        discountPercent: "0",
        locationId: "loc_main",
        entrySource: "GRID",
      },
    });
    assert.equal(saleNew.status, 201, JSON.stringify(saleNew.body));
    const oldSaleId = String(saleOld.body.transactionId);
    const newSaleId = String(saleNew.body.transactionId);
    const newSaleLineId = String(saleNew.body.id);

    const payNewSale = await call(`/api/sales/transactions/${newSaleId}/payments`, {
      method: "POST",
      token,
      body: { paymentDate: "2026-09-11", amount: "80", moneyAccountId: cash.id },
    });
    assert.equal(payNewSale.status, 201, JSON.stringify(payNewSale.body));

    const saleCandidates = await call(
      `/api/returns/sales/apply-vouchers?saleId=${newSaleId}&returnDate=2026-09-12`,
      { token },
    );
    assert.equal(saleCandidates.status, 200, JSON.stringify(saleCandidates.body));
    assert.equal(saleCandidates.body.suggestedId, oldSaleId);

    const arBefore = await customerAr(customer.id);
    const saleReturn = await call("/api/returns/sales", {
      method: "POST",
      token,
      body: {
        saleId: newSaleId,
        returnDate: "2026-09-12",
        reason: `${stamp} sale return`,
        locationId: "loc_main",
        lines: [{ sourceLineId: newSaleLineId, quantity: "1" }],
      },
    });
    assert.equal(saleReturn.status, 201, JSON.stringify(saleReturn.body));
    assert.equal(saleReturn.body.appliedToTransactionId, oldSaleId);
    const saleReturnId = String(saleReturn.body.id);

    const oldSaleAfter = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: oldSaleId } });
    const newSaleAfter = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: newSaleId } });
    assert.equal(money(oldSaleAfter.returnCredit), "20.00");
    assert.equal(money(newSaleAfter.returnCredit), "0.00");
    assert.equal(money(await customerAr(customer.id)), money(arBefore.sub(20)));
    await journalBalanced("SALES_RETURN", saleReturnId);

    const appliedList = await call(`/api/returns/sales?saleId=${oldSaleId}`, { token });
    assert.equal(appliedList.status, 200);
    assert.equal((appliedList.body as unknown as Array<{ id: string }>).some((row) => row.id === saleReturnId), true);
    const sourceList = await call(`/api/returns/sales?saleId=${newSaleId}`, { token });
    assert.equal((sourceList.body as unknown as Array<{ id: string }>).some((row) => row.id === saleReturnId), true);

    const deletedSaleReturn = await call(`/api/returns/sales/${saleReturnId}`, { method: "DELETE", token });
    assert.equal(deletedSaleReturn.status, 200, JSON.stringify(deletedSaleReturn.body));
    assert.equal(money((await prisma.saleTransaction.findUniqueOrThrow({ where: { id: oldSaleId } })).returnCredit), "0.00");
    assert.equal(money(await customerAr(customer.id)), money(arBefore));

    const purchaseCandidates = await call(
      `/api/returns/purchases/apply-vouchers?purchaseId=${newPurchaseId}&returnDate=2026-09-12`,
      { token },
    );
    assert.equal(purchaseCandidates.status, 200, JSON.stringify(purchaseCandidates.body));
    assert.equal(purchaseCandidates.body.suggestedId, oldPurchaseId);

    const apBefore = await supplierAp(supplier.id);
    const purchaseReturn = await call("/api/returns/purchases", {
      method: "POST",
      token,
      body: {
        purchaseId: newPurchaseId,
        returnDate: "2026-09-12",
        reason: `${stamp} purchase return`,
        locationId: "loc_main",
        lines: [{ sourceLineId: newPurchaseLineId, quantity: "1" }],
      },
    });
    assert.equal(purchaseReturn.status, 201, JSON.stringify(purchaseReturn.body));
    assert.equal(purchaseReturn.body.appliedToTransactionId, oldPurchaseId);
    const purchaseReturnId = String(purchaseReturn.body.id);
    assert.equal(money((await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: oldPurchaseId } })).returnCredit), "10.00");
    assert.equal(money((await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: newPurchaseId } })).returnCredit), "0.00");
    assert.equal(money(await supplierAp(supplier.id)), money(apBefore.sub(10)));
    await journalBalanced("PURCHASE_RETURN", purchaseReturnId);

    const deletedPurchaseReturn = await call(`/api/returns/purchases/${purchaseReturnId}`, { method: "DELETE", token });
    assert.equal(deletedPurchaseReturn.status, 200, JSON.stringify(deletedPurchaseReturn.body));
    assert.equal(money((await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: oldPurchaseId } })).returnCredit), "0.00");
    assert.equal(money(await supplierAp(supplier.id)), money(apBefore));
  } finally {
    await prisma.shopSetting.updateMany({ data: { negativeStockMode: priorMode } });
    const sales = await prisma.saleTransaction.findMany({
      where: { customer: { name: { contains: stamp } } },
      select: { id: true, returns: { select: { id: true } }, lines: { select: { id: true } }, payments: { select: { id: true } } },
    });
    const purchases = await prisma.purchaseTransaction.findMany({
      where: { supplier: { name: { contains: stamp } } },
      select: { id: true, returns: { select: { id: true } }, lines: { select: { id: true } }, payments: { select: { id: true } } },
    });
    const saleIds = sales.map((row) => row.id);
    const purchaseIds = purchases.map((row) => row.id);
    const items = await prisma.item.findMany({ where: { name: { contains: stamp } }, select: { id: true } });
    const itemIds = items.map((row) => row.id);
    const sourceIds = [
      ...saleIds,
      ...purchaseIds,
      ...sales.flatMap((row) => row.returns.map((entry) => entry.id)),
      ...purchases.flatMap((row) => row.returns.map((entry) => entry.id)),
      ...sales.flatMap((row) => row.lines.map((line) => line.id)),
      ...purchases.flatMap((row) => row.lines.map((line) => line.id)),
      ...sales.flatMap((row) => row.payments.map((payment) => payment.id)),
      ...purchases.flatMap((row) => row.payments.map((payment) => payment.id)),
    ];
    if (itemIds.length) {
      await prisma.stockLedgerEntry.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostAllocation.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostLayer.deleteMany({ where: { itemId: { in: itemIds } } });
    }
    if (sourceIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: sourceIds } } });
    if (itemIds.length) {
      await prisma.salesReturnLine.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.purchaseReturnLine.deleteMany({ where: { itemId: { in: itemIds } } });
    }
    if (saleIds.length) {
      await prisma.salesReturn.deleteMany({ where: { saleId: { in: saleIds } } });
      await prisma.salePayment.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleLine.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
    }
    if (purchaseIds.length) {
      await prisma.purchaseReturn.deleteMany({ where: { purchaseId: { in: purchaseIds } } });
      await prisma.purchasePayment.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseLine.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
    }
    if (itemIds.length) await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
    await prisma.customer.deleteMany({ where: { name: { contains: stamp } } });
    await prisma.supplier.deleteMany({ where: { name: { contains: stamp } } });
    await prisma.user.deleteMany({ where: { email: { contains: stamp } } });
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    await prisma.$disconnect();
  }
});
