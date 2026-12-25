import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import express from "express";
import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { APPLIED_RETURN_DELETE_BLOCK, APPLIED_RETURN_EDIT_BLOCK } from "./appliedReturnGuard.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

function money(value: Prisma.Decimal | string | number | null | undefined): string {
  return new Prisma.Decimal(value ?? 0).toDecimalPlaces(2).toFixed(2);
}

test("applied return blocks mutating the voucher that received the credit", { timeout: 180_000 }, async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "disposable-applied-return-guard-32ch";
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
  const stamp = `applied-guard-${Date.now()}`;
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

  try {
    await ensureInventoryLocations();
    await ensureChartOfAccounts();
    const admin = await prisma.user.create({
      data: { email: `${stamp}@example.test`, passwordHash: await bcrypt.hash(password, 4), role: "ADMIN" },
    });
    const login = await call("/api/auth/login", { method: "POST", body: { email: admin.email, password } });
    const token = String(login.body.token);
    const customer = await prisma.customer.create({ data: { name: `${stamp}-c` } });
    const otherCustomer = await prisma.customer.create({ data: { name: `${stamp}-c2` } });
    const supplier = await prisma.supplier.create({ data: { name: `${stamp}-s` } });
    const otherSupplier = await prisma.supplier.create({ data: { name: `${stamp}-s2` } });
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

    const buyStock = await call("/api/purchases/lines", {
      method: "POST",
      token,
      body: {
        supplierId: supplier.id,
        purchaseDate: "2026-08-01",
        sequence: 1,
        itemId,
        unitId,
        quantity: "80",
        unitPrice: "10",
        discountPercent: "0",
        locationId: "loc_main",
        entrySource: "GRID",
      },
    });
    assert.equal(buyStock.status, 201, JSON.stringify(buyStock.body));

    const saleYLineA = await call("/api/sales/lines", {
      method: "POST",
      token,
      body: {
        customerId: customer.id,
        saleDate: "2026-09-02",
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
    assert.equal(saleYLineA.status, 201, JSON.stringify(saleYLineA.body));
    const saleYId = String(saleYLineA.body.transactionId);
    const saleYLineAId = String(saleYLineA.body.id);
    const saleYLineB = await call("/api/sales/lines", {
      method: "POST",
      token,
      body: {
        customerId: customer.id,
        saleDate: "2026-09-02",
        sequence: 1,
        itemId,
        unitId,
        quantity: "0.5",
        unitPrice: "20",
        discountPercent: "0",
        locationId: "loc_main",
        entrySource: "GRID",
      },
    });
    assert.equal(saleYLineB.status, 201, JSON.stringify(saleYLineB.body));
    assert.ok(saleYLineB.body.id);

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
    const saleNewId = String(saleNew.body.transactionId);
    const saleNewLineId = String(saleNew.body.id);
    const payNewSale = await call(`/api/sales/transactions/${saleNewId}/payments`, {
      method: "POST",
      token,
      body: { paymentDate: "2026-09-11", amount: "80", moneyAccountId: cash.id },
    });
    assert.equal(payNewSale.status, 201, JSON.stringify(payNewSale.body));

    const saleReturn = await call("/api/returns/sales", {
      method: "POST",
      token,
      body: {
        saleId: saleNewId,
        appliedToTransactionId: saleYId,
        returnDate: "2026-09-12",
        reason: `${stamp} sale return`,
        locationId: "loc_main",
        lines: [{ sourceLineId: saleNewLineId, quantity: "1" }],
      },
    });
    assert.equal(saleReturn.status, 201, JSON.stringify(saleReturn.body));
    assert.equal(saleReturn.body.appliedToTransactionId, saleYId);
    const saleReturnId = String(saleReturn.body.id);
    assert.equal(money((await prisma.saleTransaction.findUniqueOrThrow({ where: { id: saleYId } })).returnCredit), "20.00");

    const deleteSaleY = await call(`/api/sales/transactions/${saleYId}`, { method: "DELETE", token });
    assert.equal(deleteSaleY.status, 409, JSON.stringify(deleteSaleY.body));
    assert.equal(deleteSaleY.body.error, APPLIED_RETURN_DELETE_BLOCK);
    assert.ok(await prisma.saleTransaction.findUnique({ where: { id: saleYId } }));
    assert.equal(money((await prisma.saleTransaction.findUniqueOrThrow({ where: { id: saleYId } })).returnCredit), "20.00");
    const saleYLineCount = await prisma.saleLine.count({ where: { transactionId: saleYId } });
    let saleFkRestricted = false;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.saleLine.deleteMany({ where: { transactionId: saleYId } });
        await tx.salePayment.deleteMany({ where: { transactionId: saleYId } });
        try {
          await tx.saleTransaction.delete({ where: { id: saleYId } });
        } catch (error) {
          saleFkRestricted = (error as { code?: string }).code === "P2003";
          throw error;
        }
        throw new Error("applied sale voucher delete was not restricted by FK");
      });
    } catch {
      // Transaction rolls back so later assertions still see the voucher lines.
    }
    assert.equal(saleFkRestricted, true);
    assert.ok(await prisma.saleTransaction.findUnique({ where: { id: saleYId } }));
    assert.equal(await prisma.saleLine.count({ where: { transactionId: saleYId } }), saleYLineCount);

    const deleteSaleYLineA = await call(`/api/sales/lines/${saleYLineAId}`, { method: "DELETE", token });
    assert.equal(deleteSaleYLineA.status, 409, JSON.stringify(deleteSaleYLineA.body));
    assert.equal(deleteSaleYLineA.body.error, APPLIED_RETURN_EDIT_BLOCK);
    assert.equal(money((await prisma.saleTransaction.findUniqueOrThrow({ where: { id: saleYId } })).totalAmount), "90.00");

    const patchSaleYQty = await call(`/api/sales/lines/${saleYLineAId}`, {
      method: "PATCH",
      token,
      body: { quantity: "0.4", unitPrice: "20", discountPercent: "0" },
    });
    assert.equal(patchSaleYQty.status, 409, JSON.stringify(patchSaleYQty.body));
    assert.equal(patchSaleYQty.body.error, APPLIED_RETURN_EDIT_BLOCK);

    const patchSaleYPrice = await call(`/api/sales/lines/${saleYLineAId}`, {
      method: "PATCH",
      token,
      body: { quantity: "4", unitPrice: "1", discountPercent: "0" },
    });
    assert.equal(patchSaleYPrice.status, 409, JSON.stringify(patchSaleYPrice.body));

    const patchSaleYDisc = await call(`/api/sales/lines/${saleYLineAId}`, {
      method: "PATCH",
      token,
      body: { quantity: "4", unitPrice: "20", discountPercent: "90" },
    });
    assert.equal(patchSaleYDisc.status, 409, JSON.stringify(patchSaleYDisc.body));

    const moveSaleYLine = await call(`/api/sales/lines/${saleYLineAId}`, {
      method: "PATCH",
      token,
      body: { saleDate: "2026-09-20", sequence: 1 },
    });
    assert.equal(moveSaleYLine.status, 409, JSON.stringify(moveSaleYLine.body));
    assert.equal(moveSaleYLine.body.error, APPLIED_RETURN_EDIT_BLOCK);

    const changeSaleCustomer = await call(`/api/sales/transactions/${saleYId}`, {
      method: "PATCH",
      token,
      body: { customerId: otherCustomer.id },
    });
    assert.equal(changeSaleCustomer.status, 409, JSON.stringify(changeSaleCustomer.body));
    assert.equal(changeSaleCustomer.body.error, APPLIED_RETURN_EDIT_BLOCK);

    const moveSaleDate = await call(`/api/sales/transactions/${saleYId}`, {
      method: "PATCH",
      token,
      body: { saleDate: "2026-09-21" },
    });
    assert.equal(moveSaleDate.status, 409, JSON.stringify(moveSaleDate.body));

    const t1 = await call("/api/sales/customer-invoice-t1", {
      method: "POST",
      token,
      body: {
        customerId: customer.id,
        saleDate: "2026-09-03",
        sequence: 1,
        settlement: "FULL_CREDIT",
        saleSubtotalDiscountPercent: "0",
        lines: [{ itemId, unitId, quantity: "5", unitPrice: "20", discountPercent: "0" }],
      },
    });
    assert.equal(t1.status, 201, JSON.stringify(t1.body));
    const t1Id = String(t1.body.id);
    const t1Source = await call("/api/sales/lines", {
      method: "POST",
      token,
      body: {
        customerId: customer.id,
        saleDate: "2026-09-13",
        sequence: 1,
        itemId,
        unitId,
        quantity: "2",
        unitPrice: "20",
        discountPercent: "0",
        locationId: "loc_main",
        entrySource: "GRID",
      },
    });
    assert.equal(t1Source.status, 201, JSON.stringify(t1Source.body));
    const t1SourceId = String(t1Source.body.transactionId);
    const payT1Source = await call(`/api/sales/transactions/${t1SourceId}/payments`, {
      method: "POST",
      token,
      body: { paymentDate: "2026-09-13", amount: "40", moneyAccountId: cash.id },
    });
    assert.equal(payT1Source.status, 201, JSON.stringify(payT1Source.body));
    const t1Return = await call("/api/returns/sales", {
      method: "POST",
      token,
      body: {
        saleId: t1SourceId,
        appliedToTransactionId: t1Id,
        returnDate: "2026-09-14",
        reason: `${stamp} t1 return`,
        locationId: "loc_main",
        lines: [{ sourceLineId: String(t1Source.body.id), quantity: "1" }],
      },
    });
    assert.equal(t1Return.status, 201, JSON.stringify(t1Return.body));
    const t1Discount = await call(`/api/sales/transactions/${t1Id}`, {
      method: "PATCH",
      token,
      body: { saleSubtotalDiscountPercent: "90" },
    });
    assert.equal(t1Discount.status, 409, JSON.stringify(t1Discount.body));
    assert.equal(t1Discount.body.error, APPLIED_RETURN_EDIT_BLOCK);
    assert.equal(money((await prisma.saleTransaction.findUniqueOrThrow({ where: { id: t1Id } })).totalAmount), "100.00");

    const deletedSaleReturn = await call(`/api/returns/sales/${saleReturnId}`, { method: "DELETE", token });
    assert.equal(deletedSaleReturn.status, 200, JSON.stringify(deletedSaleReturn.body));
    const saleYAfterReturnDelete = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: saleYId } });
    const saleNewAfterReturnDelete = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: saleNewId } });
    assert.equal(money(saleYAfterReturnDelete.returnCredit), "0.00");
    assert.equal(money(saleNewAfterReturnDelete.returnCredit), "0.00");
    assert.equal(saleYAfterReturnDelete.arStatus, "OPEN");

    const deleteSaleYAfter = await call(`/api/sales/transactions/${saleYId}`, { method: "DELETE", token });
    assert.equal(deleteSaleYAfter.status, 200, JSON.stringify(deleteSaleYAfter.body));
    assert.equal(await prisma.saleTransaction.findUnique({ where: { id: saleYId } }), null);

    const purchaseYLineA = await call("/api/purchases/lines", {
      method: "POST",
      token,
      body: {
        supplierId: supplier.id,
        purchaseDate: "2026-09-02",
        sequence: 1,
        itemId,
        unitId,
        quantity: "8",
        unitPrice: "10",
        discountPercent: "0",
        locationId: "loc_main",
        entrySource: "GRID",
      },
    });
    assert.equal(purchaseYLineA.status, 201, JSON.stringify(purchaseYLineA.body));
    const purchaseYId = String(purchaseYLineA.body.transactionId);
    const purchaseYLineAId = String(purchaseYLineA.body.id);
    const purchaseYLineB = await call("/api/purchases/lines", {
      method: "POST",
      token,
      body: {
        supplierId: supplier.id,
        purchaseDate: "2026-09-02",
        sequence: 1,
        itemId,
        unitId,
        quantity: "0.5",
        unitPrice: "10",
        discountPercent: "0",
        locationId: "loc_main",
        entrySource: "GRID",
      },
    });
    assert.equal(purchaseYLineB.status, 201, JSON.stringify(purchaseYLineB.body));
    assert.ok(purchaseYLineB.body.id);

    const purchaseNew = await call("/api/purchases/lines", {
      method: "POST",
      token,
      body: {
        supplierId: supplier.id,
        purchaseDate: "2026-09-11",
        sequence: 1,
        itemId,
        unitId,
        quantity: "6",
        unitPrice: "10",
        discountPercent: "0",
        locationId: "loc_main",
        entrySource: "GRID",
      },
    });
    assert.equal(purchaseNew.status, 201, JSON.stringify(purchaseNew.body));
    const purchaseNewId = String(purchaseNew.body.transactionId);
    const purchaseNewLineId = String(purchaseNew.body.id);
    const payNewBuy = await call(`/api/purchases/transactions/${purchaseNewId}/payments`, {
      method: "POST",
      token,
      body: { paymentDate: "2026-09-11", amount: "60", moneyAccountId: cash.id },
    });
    assert.equal(payNewBuy.status, 201, JSON.stringify(payNewBuy.body));

    const purchaseReturn = await call("/api/returns/purchases", {
      method: "POST",
      token,
      body: {
        purchaseId: purchaseNewId,
        appliedToTransactionId: purchaseYId,
        returnDate: "2026-09-12",
        reason: `${stamp} purchase return`,
        locationId: "loc_main",
        lines: [{ sourceLineId: purchaseNewLineId, quantity: "1" }],
      },
    });
    assert.equal(purchaseReturn.status, 201, JSON.stringify(purchaseReturn.body));
    assert.equal(purchaseReturn.body.appliedToTransactionId, purchaseYId);
    const purchaseReturnId = String(purchaseReturn.body.id);
    assert.equal(money((await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: purchaseYId } })).returnCredit), "10.00");

    const deletePurchaseY = await call(`/api/purchases/transactions/${purchaseYId}`, { method: "DELETE", token });
    assert.equal(deletePurchaseY.status, 409, JSON.stringify(deletePurchaseY.body));
    assert.equal(deletePurchaseY.body.error, APPLIED_RETURN_DELETE_BLOCK);
    assert.ok(await prisma.purchaseTransaction.findUnique({ where: { id: purchaseYId } }));
    assert.equal(money((await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: purchaseYId } })).returnCredit), "10.00");
    const purchaseYLineCount = await prisma.purchaseLine.count({ where: { transactionId: purchaseYId } });
    let purchaseFkRestricted = false;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.purchaseLine.deleteMany({ where: { transactionId: purchaseYId } });
        await tx.purchasePayment.deleteMany({ where: { transactionId: purchaseYId } });
        try {
          await tx.purchaseTransaction.delete({ where: { id: purchaseYId } });
        } catch (error) {
          purchaseFkRestricted = (error as { code?: string }).code === "P2003";
          throw error;
        }
        throw new Error("applied purchase voucher delete was not restricted by FK");
      });
    } catch {
      // Transaction rolls back so later assertions still see the voucher lines.
    }
    assert.equal(purchaseFkRestricted, true);
    assert.ok(await prisma.purchaseTransaction.findUnique({ where: { id: purchaseYId } }));
    assert.equal(await prisma.purchaseLine.count({ where: { transactionId: purchaseYId } }), purchaseYLineCount);

    const deletePurchaseYLineA = await call(`/api/purchases/lines/${purchaseYLineAId}`, { method: "DELETE", token });
    assert.equal(deletePurchaseYLineA.status, 409, JSON.stringify(deletePurchaseYLineA.body));
    assert.equal(deletePurchaseYLineA.body.error, APPLIED_RETURN_EDIT_BLOCK);

    const patchPurchaseYQty = await call(`/api/purchases/lines/${purchaseYLineAId}`, {
      method: "PATCH",
      token,
      body: { quantity: "0.4", unitPrice: "10", discountPercent: "0" },
    });
    assert.equal(patchPurchaseYQty.status, 409, JSON.stringify(patchPurchaseYQty.body));

    const movePurchaseYLine = await call(`/api/purchases/lines/${purchaseYLineAId}`, {
      method: "PATCH",
      token,
      body: { purchaseDate: "2026-09-20", sequence: 1 },
    });
    assert.equal(movePurchaseYLine.status, 409, JSON.stringify(movePurchaseYLine.body));

    const changeSupplier = await call(`/api/purchases/transactions/${purchaseYId}`, {
      method: "PATCH",
      token,
      body: { supplierId: otherSupplier.id },
    });
    assert.equal(changeSupplier.status, 409, JSON.stringify(changeSupplier.body));
    assert.equal(changeSupplier.body.error, APPLIED_RETURN_EDIT_BLOCK);

    const t3 = await call("/api/purchases/company-invoice-t3", {
      method: "POST",
      token,
      body: {
        supplierId: supplier.id,
        purchaseDate: "2026-09-03",
        sequence: 1,
        settlement: "FULL_CREDIT",
        supplierSubtotalDiscountPercent: "0",
        lines: [{ itemId, unitId, quantity: "10", unitPrice: "10", discountPercent: "0" }],
      },
    });
    assert.equal(t3.status, 201, JSON.stringify(t3.body));
    const t3Id = String(t3.body.id);
    const t3Source = await call("/api/purchases/lines", {
      method: "POST",
      token,
      body: {
        supplierId: supplier.id,
        purchaseDate: "2026-09-13",
        sequence: 1,
        itemId,
        unitId,
        quantity: "4",
        unitPrice: "10",
        discountPercent: "0",
        locationId: "loc_main",
        entrySource: "GRID",
      },
    });
    assert.equal(t3Source.status, 201, JSON.stringify(t3Source.body));
    const t3SourceId = String(t3Source.body.transactionId);
    const payT3Source = await call(`/api/purchases/transactions/${t3SourceId}/payments`, {
      method: "POST",
      token,
      body: { paymentDate: "2026-09-13", amount: "40", moneyAccountId: cash.id },
    });
    assert.equal(payT3Source.status, 201, JSON.stringify(payT3Source.body));
    const t3Return = await call("/api/returns/purchases", {
      method: "POST",
      token,
      body: {
        purchaseId: t3SourceId,
        appliedToTransactionId: t3Id,
        returnDate: "2026-09-14",
        reason: `${stamp} t3 return`,
        locationId: "loc_main",
        lines: [{ sourceLineId: String(t3Source.body.id), quantity: "1" }],
      },
    });
    assert.equal(t3Return.status, 201, JSON.stringify(t3Return.body));
    const t3Discount = await call(`/api/purchases/transactions/${t3Id}`, {
      method: "PATCH",
      token,
      body: { supplierSubtotalDiscountPercent: "95" },
    });
    assert.equal(t3Discount.status, 409, JSON.stringify(t3Discount.body));
    assert.equal(money((await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: t3Id } })).totalAmount), "100.00");

    const deletedPurchaseReturn = await call(`/api/returns/purchases/${purchaseReturnId}`, { method: "DELETE", token });
    assert.equal(deletedPurchaseReturn.status, 200, JSON.stringify(deletedPurchaseReturn.body));
    const purchaseYAfter = await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: purchaseYId } });
    const purchaseNewAfter = await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: purchaseNewId } });
    assert.equal(money(purchaseYAfter.returnCredit), "0.00");
    assert.equal(money(purchaseNewAfter.returnCredit), "0.00");
    assert.equal(purchaseYAfter.apStatus, "OPEN");

    const deletePurchaseYAfter = await call(`/api/purchases/transactions/${purchaseYId}`, { method: "DELETE", token });
    assert.equal(deletePurchaseYAfter.status, 200, JSON.stringify(deletePurchaseYAfter.body));
    assert.equal(await prisma.purchaseTransaction.findUnique({ where: { id: purchaseYId } }), null);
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
      await prisma.salesReturn.deleteMany({ where: { OR: [{ saleId: { in: saleIds } }, { appliedToTransactionId: { in: saleIds } }] } });
      await prisma.salePayment.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleLine.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
    }
    if (purchaseIds.length) {
      await prisma.purchaseReturn.deleteMany({
        where: { OR: [{ purchaseId: { in: purchaseIds } }, { appliedToTransactionId: { in: purchaseIds } }] },
      });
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
