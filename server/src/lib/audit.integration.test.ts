import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@prisma/client";
import type { Request } from "express";
import { RequestError } from "./http.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

function day(iso: string): Date {
  return new Date(`${iso}T12:00:00.000Z`);
}

function fixed(value: Prisma.Decimal | string | number, places = 2): string {
  return new Prisma.Decimal(value).toDecimalPlaces(places).toFixed(places);
}

test(
  "accounting audit: payments, FIFO, journals, replay, adjustments, and receipts",
  {},
  async () => {
    assignDisposableDatabase();
    process.env.JWT_SECRET = "audit-disposable-secret";
    const { prisma } = await import("./prisma.js");
    const { createManualJournal, resyncOperationalJournals } = await import("./accounting.js");
    const { ensureChartOfAccounts } = await import("./accounting.js");
    const { ensureInventoryLocations } = await import("./inventory.js");
    const { replayItems } = await import("./fifo.js");
    const { syncPurchaseLineToLedger, syncSaleLineToLedger, syncTransferLineToLedger } = await import("./stockLedger.js");
    const { recordPurchasePayment } = await import("../routes/purchases.js");
    const { recordSalePayment } = await import("../routes/sales.js");
    const { savePurchaseReturn, saveSalesReturn } = await import("../routes/returns.js");
    const stockRoutes = (await import("../routes/stock.js")).default;
    const cashRoutes = (await import("../routes/cash.js")).default;
    const stamp = `audit-${Date.now()}`;
    const itemIds: string[] = [];
    const saleIds: string[] = [];
    const purchaseIds: string[] = [];
    const transferIds: string[] = [];
    let userId = "";

    const app = express();
    app.use(express.json({ limit: "4mb" }));
    app.use("/api/stock", stockRoutes);
    app.use("/api/cash", cashRoutes);
    const server: Server = await new Promise((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    async function call(pathName: string, token: string, body: unknown, method = "POST") {
      const response = await fetch(`${base}${pathName}`, {
        method,
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: body == null ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) as Record<string, unknown> : {} };
    }

    async function stockOf(itemId: string) {
      const rows = await prisma.inventoryCostLayer.findMany({ where: { itemId } });
      return {
        qty: rows.reduce((sum, row) => sum.add(row.qtyRemaining), new Prisma.Decimal(0)),
        value: rows.reduce((sum, row) => sum.add(row.costRemaining), new Prisma.Decimal(0)),
      };
    }

    async function fingerprint() {
      const layers = await prisma.inventoryCostLayer.findMany({
        where: { itemId: { in: itemIds } },
        orderBy: [{ itemId: "asc" }, { locationId: "asc" }, { sortKey: "asc" }],
      });
      const lines = await prisma.journalLine.findMany({
        where: { entry: { sourceType: { not: "MANUAL" } } },
        orderBy: [{ entryId: "asc" }, { sortOrder: "asc" }],
      });
      return JSON.stringify({
        layers: layers.map((row) => [row.itemId, row.locationId, row.sortKey, fixed(row.qtyRemaining, 6), fixed(row.costRemaining)]),
        lines: lines.map((row) => [row.entryId, row.accountId, fixed(row.debit), fixed(row.credit)]),
      });
    }

    try {
      await ensureInventoryLocations();
      await ensureChartOfAccounts();
      const user = await prisma.user.create({
        data: { email: `${stamp}@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
      });
      userId = user.id;
      const token = jwt.sign({ sub: user.id, email: user.email, role: "ADMIN" }, process.env.JWT_SECRET);
      const req = { auth: { sub: user.id, email: user.email, role: "ADMIN", buyerId: null, permissions: {} } } as unknown as Request;
      const supplier = await prisma.supplier.create({ data: { name: stamp } });
      const customer = await prisma.customer.create({ data: { name: stamp } });
      const item = await prisma.item.create({
        data: { name: `${stamp}-a`, units: { create: { code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" } } },
        include: { units: true },
      });
      itemIds.push(item.id);
      const unit = item.units[0]!;
      let purchaseSeq = 1;
      let saleSeq = 1;

      const firstBuy = await prisma.purchaseTransaction.create({
        data: {
          supplierId: supplier.id,
          purchaseDate: day("2026-08-01"),
          sequence: purchaseSeq++,
          totalAmount: "40",
          locationId: "loc_main",
          lines: { create: [{ itemId: item.id, unitId: unit.id, quantity: "4", unitPrice: "10", lineAmount: "40", sortOrder: 0 }] },
        },
        include: { lines: true },
      });
      const secondBuy = await prisma.purchaseTransaction.create({
        data: {
          supplierId: supplier.id,
          purchaseDate: day("2026-08-02"),
          sequence: purchaseSeq++,
          totalAmount: "150",
          locationId: "loc_main",
          lines: { create: [{ itemId: item.id, unitId: unit.id, quantity: "6", unitPrice: "25", lineAmount: "150", sortOrder: 0 }] },
        },
        include: { lines: true },
      });
      purchaseIds.push(firstBuy.id, secondBuy.id);
      await assert.rejects(
        () => recordPurchasePayment({ transactionId: firstBuy.id, paymentDate: day("2026-08-01"), amount: new Prisma.Decimal("40.01"), note: null, moneyAccountId: null }),
        (error: unknown) => error instanceof RequestError && error.status === 400,
      );
      await recordPurchasePayment({ transactionId: firstBuy.id, paymentDate: day("2026-08-01"), amount: new Prisma.Decimal("15.00"), note: null, moneyAccountId: null });
      await recordPurchasePayment({ transactionId: firstBuy.id, paymentDate: day("2026-08-01"), amount: new Prisma.Decimal("25.00"), note: null, moneyAccountId: null });
      assert.equal((await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: firstBuy.id } })).apStatus, "PAID");
      await prisma.$transaction(async (tx) => {
        await syncPurchaseLineToLedger(firstBuy.lines[0]!.id, tx);
        await syncPurchaseLineToLedger(secondBuy.lines[0]!.id, tx);
        await replayItems(tx, [item.id]);
      });
      assert.equal(fixed((await stockOf(item.id)).qty, 6), "10.000000");
      assert.equal(fixed((await stockOf(item.id)).value), "190.00");

      const transfer = await prisma.$transaction(async (tx) => {
        const row = await tx.stockTransfer.create({
          data: {
            transferDate: day("2026-08-03"),
            sequence: 1,
            fromLocationId: "loc_main",
            toLocationId: "loc_wh01",
            lines: { create: [{ itemId: item.id, unitId: unit.id, quantity: "2", qtyBase: "2", sortOrder: 0 }] },
          },
          include: { lines: true },
        });
        await syncTransferLineToLedger(row.lines[0]!.id, tx);
        await replayItems(tx, [item.id]);
        return row;
      });
      transferIds.push(transfer.id);
      const warehouse = await prisma.inventoryCostLayer.findMany({ where: { itemId: item.id, locationId: "loc_wh01" } });
      assert.equal(fixed(warehouse.reduce((sum, row) => sum.add(row.qtyRemaining), new Prisma.Decimal(0)), 6), "2.000000");
      assert.equal(fixed(warehouse.reduce((sum, row) => sum.add(row.costRemaining), new Prisma.Decimal(0))), "20.00");
      assert.equal(fixed((await stockOf(item.id)).value), "190.00");

      const sale = await prisma.$transaction(async (tx) => {
        const row = await tx.saleTransaction.create({
          data: {
            customerId: customer.id,
            saleDate: day("2026-08-04"),
            sequence: saleSeq++,
            totalAmount: "100.00",
            locationId: "loc_main",
            lines: { create: [{ itemId: item.id, unitId: unit.id, quantity: "3", unitPrice: "40", lineAmount: "100.00", sortOrder: 0 }] },
          },
          include: { lines: true },
        });
        await syncSaleLineToLedger(row.lines[0]!.id, tx);
        await replayItems(tx, [item.id]);
        return row;
      });
      saleIds.push(sale.id);
      const sold = await prisma.inventoryCostAllocation.findFirstOrThrow({ where: { sourceType: "SALE_LINE", sourceId: sale.lines[0]!.id } });
      assert.equal(fixed(sold.cost), "45.00");

      const openSale = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: sale.id } });
      assert.equal(openSale.arStatus, "OPEN");
      await assert.rejects(
        () => recordSalePayment({ transactionId: sale.id, paymentDate: day("2026-08-05"), amount: new Prisma.Decimal("100.01"), note: null, moneyAccountId: null }),
        (error: unknown) => error instanceof RequestError && error.status === 400,
      );
      await recordSalePayment({ transactionId: sale.id, paymentDate: day("2026-08-05"), amount: new Prisma.Decimal("40.00"), note: null, moneyAccountId: null });
      await recordSalePayment({ transactionId: sale.id, paymentDate: day("2026-08-05"), amount: new Prisma.Decimal("60.00"), note: null, moneyAccountId: null });
      assert.equal((await prisma.saleTransaction.findUniqueOrThrow({ where: { id: sale.id } })).arStatus, "PAID");
      await assert.rejects(
        () => recordSalePayment({ transactionId: sale.id, paymentDate: day("2026-08-05"), amount: new Prisma.Decimal("0.01"), note: null, moneyAccountId: null }),
        (error: unknown) => error instanceof RequestError && error.status === 400,
      );

      const refundAccount = await prisma.moneyAccount.findFirstOrThrow({ where: { account: { systemRole: "CASH" } } });
      const returned = await saveSalesReturn(req, sale.id, {
        returnDate: "2026-08-06",
        reason: "ငွေရှင်းပြီးမှ ပြန်",
        locationId: "loc_main",
        refundAmount: "33.33",
        moneyAccountId: refundAccount.id,
        lines: [{ sourceLineId: sale.lines[0]!.id, quantity: "1" }],
      });
      const returnRow = await prisma.salesReturn.findUniqueOrThrow({ where: { id: returned }, include: { lines: true } });
      assert.equal(fixed(returnRow.totalAmount), "33.33");
      assert.equal(fixed(returnRow.refundAmount), "33.33");
      assert.equal(fixed(returnRow.arReduction), "0.00");
      const restored = await prisma.inventoryCostAllocation.findFirstOrThrow({ where: { sourceType: "SALES_RETURN", sourceId: returnRow.lines[0]!.id } });
      assert.equal(fixed(restored.cost), "10.00");
      const afterReturn = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: sale.id } });
      assert.equal(fixed(afterReturn.returnCredit), "0.00");
      await assert.rejects(
        () => recordSalePayment({ transactionId: sale.id, paymentDate: day("2026-08-07"), amount: new Prisma.Decimal("0.01"), note: null, moneyAccountId: null }),
        (error: unknown) => error instanceof RequestError && error.message === "ကျန်ငွေထက် မပိုရပါ",
      );

      const diffItem = await prisma.item.create({
        data: { name: `${stamp}-diff`, units: { create: { code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" } } },
        include: { units: true },
      });
      itemIds.push(diffItem.id);
      const diffUnit = diffItem.units[0]!;
      const diffBuy = await prisma.purchaseTransaction.create({
        data: {
          supplierId: supplier.id,
          purchaseDate: day("2026-08-08"),
          sequence: purchaseSeq++,
          totalAmount: "10.00",
          locationId: "loc_main",
          lines: { create: [{ itemId: diffItem.id, unitId: diffUnit.id, quantity: "3", unitPrice: "10", lineAmount: "10.00", sortOrder: 0 }] },
        },
        include: { lines: true },
      });
      purchaseIds.push(diffBuy.id);
      const diffSale = await prisma.saleTransaction.create({
        data: {
          customerId: customer.id,
          saleDate: day("2026-08-09"),
          sequence: saleSeq++,
          totalAmount: "8",
          locationId: "loc_main",
          lines: { create: [{ itemId: diffItem.id, unitId: diffUnit.id, quantity: "1", unitPrice: "8", lineAmount: "8", sortOrder: 0 }] },
        },
        include: { lines: true },
      });
      saleIds.push(diffSale.id);
      await prisma.$transaction(async (tx) => {
        await syncPurchaseLineToLedger(diffBuy.lines[0]!.id, tx);
        await syncSaleLineToLedger(diffSale.lines[0]!.id, tx);
        await replayItems(tx, [diffItem.id]);
      });
      const diffReturn = await savePurchaseReturn(req, diffBuy.id, {
        returnDate: "2026-08-10",
        reason: "စျေးကွာ",
        locationId: "loc_main",
        lines: [{ sourceLineId: diffBuy.lines[0]!.id, quantity: "1" }],
      });
      const diffSaved = await prisma.purchaseReturn.findUniqueOrThrow({ where: { id: diffReturn }, include: { lines: true } });
      const diffCost = await prisma.inventoryCostAllocation.findFirstOrThrow({
        where: { sourceType: "PURCHASE_RETURN", sourceId: diffSaved.lines[0]!.id },
      });
      assert.equal(fixed(diffSaved.totalAmount), "3.33");
      assert.equal(fixed(diffSaved.apReduction), "3.33");
      assert.equal(fixed(diffCost.cost), "3.34");

      const accounts = await prisma.account.findMany({ where: { systemRole: { in: ["CASH", "EQUITY"] } } });
      const cash = accounts.find((row) => row.systemRole === "CASH");
      const equity = accounts.find((row) => row.systemRole === "EQUITY");
      assert.ok(cash && equity);
      const manual = await createManualJournal({
        entryDate: "2026-08-11",
        memo: `${stamp} လက်ဂျာနယ်`,
        lines: [
          { accountId: cash.id, debit: "5.00" },
          { accountId: equity.id, credit: "5.00" },
        ],
      });

      await resyncOperationalJournals();
      const first = await fingerprint();
      const journalCount = await prisma.journalEntry.count();
      await resyncOperationalJournals();
      await resyncOperationalJournals();
      assert.equal(await fingerprint(), first);
      assert.equal(await prisma.journalEntry.count(), journalCount);
      assert.equal(typeof manual.sourceId, "string");
      const manualSourceId = String(manual.sourceId);
      const manualAfter = await prisma.journalEntry.findUnique({
        where: { sourceType_sourceId: { sourceType: "MANUAL", sourceId: manualSourceId } },
        include: { lines: true },
      });
      assert.equal(manualAfter?.lines.length, 2);
      assert.equal(fixed(manualAfter?.lines.find((line) => line.accountId === cash.id)?.debit ?? 0), "5.00");

      const sums = await prisma.journalLine.aggregate({ _sum: { debit: true, credit: true } });
      assert.equal(fixed(sums._sum.debit ?? 0), fixed(sums._sum.credit ?? 0));
      const inventory = await prisma.account.findUniqueOrThrow({ where: { systemRole: "INVENTORY" } });
      const salesReturnIds = saleIds.length
        ? (await prisma.salesReturn.findMany({ where: { saleId: { in: saleIds } }, select: { id: true } })).map((row) => row.id)
        : [];
      const purchaseReturnIds = purchaseIds.length
        ? (await prisma.purchaseReturn.findMany({ where: { purchaseId: { in: purchaseIds } }, select: { id: true } })).map((row) => row.id)
        : [];
      const ownedSources = [
        ...(purchaseIds.length ? [{ sourceType: "PURCHASE" as const, sourceId: { in: purchaseIds } }] : []),
        ...(saleIds.length ? [{ sourceType: "SALE" as const, sourceId: { in: saleIds } }] : []),
        ...(salesReturnIds.length ? [{ sourceType: "SALES_RETURN" as const, sourceId: { in: salesReturnIds } }] : []),
        ...(purchaseReturnIds.length ? [{ sourceType: "PURCHASE_RETURN" as const, sourceId: { in: purchaseReturnIds } }] : []),
      ];
      const inventoryLines = ownedSources.length
        ? await prisma.journalLine.findMany({
            where: { accountId: inventory.id, entry: { OR: ownedSources } },
          })
        : [];
      const inventoryNet = inventoryLines.reduce((sum, line) => sum.add(line.debit).sub(line.credit), new Prisma.Decimal(0));
      const layerValue = itemIds.length
        ? (await prisma.inventoryCostLayer.findMany({ where: { itemId: { in: itemIds } } })).reduce((sum, row) => sum.add(row.costRemaining), new Prisma.Decimal(0))
        : new Prisma.Decimal(0);
      assert.equal(fixed(inventoryNet), fixed(layerValue));

      const bad = await prisma.saleTransaction.create({
        data: {
          customerId: customer.id,
          saleDate: day("2026-08-12"),
          sequence: saleSeq++,
          totalAmount: "9",
          locationId: "loc_main",
          lines: { create: [{ itemId: item.id, unitId: unit.id, quantity: "999", unitPrice: "9", lineAmount: "9", sortOrder: 0 }] },
        },
      });
      saleIds.push(bad.id);
      const beforeFailure = await fingerprint();
      await assert.rejects(() => resyncOperationalJournals(), /FIFO|မလုံလောက်/);
      assert.equal(await fingerprint(), beforeFailure);
      assert.equal(await prisma.journalEntry.count({ where: { sourceType: "MANUAL", sourceId: manualSourceId } }), 1);
      await prisma.saleLine.deleteMany({ where: { transactionId: bad.id } });
      await prisma.saleTransaction.delete({ where: { id: bad.id } });
      saleIds.pop();

      const negative = await call("/api/stock/adjustments", token, {
        itemId: item.id,
        unitId: unit.id,
        adjustmentDate: "2026-08-13",
        adjustmentType: "MANUAL_PLUS",
        quantity: 1,
        locationId: "loc_main",
        unitCost: "-5",
        costConfirmed: true,
      });
      assert.equal(negative.status, 400);
      const zero = await call("/api/stock/adjustments", token, {
        itemId: item.id,
        unitId: unit.id,
        adjustmentDate: "2026-08-13",
        adjustmentType: "MANUAL_PLUS",
        quantity: 1,
        locationId: "loc_main",
        unitCost: "0",
        costConfirmed: true,
      });
      assert.equal(zero.status, 400);
      const priced = await call("/api/stock/adjustments", token, {
        itemId: item.id,
        unitId: unit.id,
        adjustmentDate: "2026-08-13",
        adjustmentType: "MANUAL_PLUS",
        quantity: "1.5",
        locationId: "loc_main",
        unitCost: "2.50",
        costConfirmed: true,
      });
      assert.equal(priced.status, 201);
      const pricedJournal = await prisma.journalEntry.findUniqueOrThrow({
        where: { sourceType_sourceId: { sourceType: "ADJUSTMENT", sourceId: String(priced.body.id) } },
        include: { lines: { include: { account: true } } },
      });
      const pricedDebit = pricedJournal.lines.reduce((sum, line) => sum.add(line.debit), new Prisma.Decimal(0));
      const pricedCredit = pricedJournal.lines.reduce((sum, line) => sum.add(line.credit), new Prisma.Decimal(0));
      assert.equal(fixed(pricedDebit), "3.75");
      assert.equal(fixed(pricedCredit), "3.75");
      const tooPrecise = await call("/api/stock/adjustments", token, {
        itemId: item.id,
        unitId: unit.id,
        adjustmentDate: "2026-08-13",
        adjustmentType: "MANUAL_MINUS",
        quantity: "1.1234567",
        locationId: "loc_main",
      });
      assert.equal(tooPrecise.status, 400);
      const tooMuch = await call("/api/stock/adjustments", token, {
        itemId: item.id,
        unitId: unit.id,
        adjustmentDate: "2026-08-14",
        adjustmentType: "MANUAL_MINUS",
        quantity: 100000,
        locationId: "loc_wh01",
      });
      assert.equal(tooMuch.status, 400);

      const expenseAccount = await prisma.account.findFirstOrThrow({ where: { code: "6100" } });
      const moneyAccount = await prisma.moneyAccount.findFirstOrThrow({ where: { account: { systemRole: "CASH" } } });
      const receiptDir = path.resolve("var", "receipts");
      const jpeg = { fileName: "..\\receipt.jpg", mimeType: "image/jpeg", dataBase64: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64") };
      const beforeFiles = await readdir(receiptDir).catch(() => [] as string[]);
      const orphan = await call("/api/cash/expenses", token, {
        expenseDate: "2026-08-15",
        accountId: expenseAccount.id,
        moneyAccountId: moneyAccount.id,
        amount: "10000000000000000",
        receipts: [jpeg],
      });
      assert.notEqual(orphan.status, 201);
      assert.equal(typeof orphan.body.error, "string");
      assert.equal(/prisma|sql|stack|invalid `/i.test(String(orphan.body.error)), false);
      const afterFiles = await readdir(receiptDir).catch(() => [] as string[]);
      assert.deepEqual(afterFiles.filter((name) => !beforeFiles.includes(name)), []);
      const savedExpense = await call("/api/cash/expenses", token, {
        expenseDate: "2026-08-16",
        accountId: expenseAccount.id,
        moneyAccountId: moneyAccount.id,
        amount: "12.50",
        receipts: [jpeg, { ...jpeg, fileName: "receipt.jpg" }],
      });
      assert.equal(savedExpense.status, 201);
      const savedExpenseId = String(savedExpense.body.id);
      const storedReceipts = await prisma.expenseReceipt.findMany({ where: { expenseId: savedExpenseId }, orderBy: { originalName: "asc" } });
      assert.equal(storedReceipts.length, 2);
      assert.notEqual(storedReceipts[0]?.storedName, storedReceipts[1]?.storedName);
      const receiptHeaders = { authorization: `Bearer ${token}` };
      const opened = await fetch(`${base}/api/cash/expenses/${savedExpenseId}/receipts/${storedReceipts[0]?.id}`, { headers: receiptHeaders });
      assert.equal(opened.status, 200);
      assert.equal(opened.headers.get("content-type"), "image/jpeg");
      assert.equal((opened.headers.get("content-disposition") ?? "").includes("receipt"), true);
      assert.equal(/[\\/]/.test(opened.headers.get("content-disposition") ?? ""), false);
      const openedBytes = Buffer.from(await opened.arrayBuffer());
      assert.equal(openedBytes[0], 0xff);
      const crossed = await fetch(`${base}/api/cash/expenses/other-expense/receipts/${storedReceipts[0]?.id}`, { headers: receiptHeaders });
      assert.equal(crossed.status, 404);
      const invalidReceipt = await fetch(`${base}/api/cash/expenses/${savedExpenseId}/receipts/not-a-receipt`, { headers: receiptHeaders });
      assert.equal(invalidReceipt.status, 404);
      const entryUser = await prisma.user.create({
        data: { email: `${stamp}-entry@example.com`, passwordHash: "x", name: `${stamp}-entry`, role: "ENTRY" },
      });
      const entryToken = jwt.sign({ sub: entryUser.id, email: entryUser.email, role: "ENTRY" }, process.env.JWT_SECRET!);
      const denied = await fetch(`${base}/api/cash/expenses/${savedExpenseId}/receipts/${storedReceipts[0]?.id}`, {
        headers: { authorization: `Bearer ${entryToken}` },
      });
      assert.equal(denied.status, 403);
      await unlink(path.join(receiptDir, storedReceipts[0]!.storedName));
      const missing = await fetch(`${base}/api/cash/expenses/${savedExpenseId}/receipts/${storedReceipts[0]?.id}`, { headers: receiptHeaders });
      const missingBody = await missing.json() as { error?: string };
      assert.equal(missing.status, 404);
      assert.equal(missingBody.error, "ပြေစာဖိုင် မတွေ့ပါ");
      assert.equal(JSON.stringify(missingBody).includes(storedReceipts[0]!.storedName), false);
      const plainExpense = await call("/api/cash/expenses", token, {
        expenseDate: "2026-08-16",
        accountId: expenseAccount.id,
        moneyAccountId: moneyAccount.id,
        amount: "3.00",
      });
      assert.equal(plainExpense.status, 201);
      const listed = await call("/api/cash/expenses", token, null, "GET");
      const plainRow = (listed.body as unknown as Array<{ id: string; receipts: unknown[] }>).find((row) => row.id === String(plainExpense.body.id));
      assert.deepEqual(plainRow?.receipts, []);
      const expenseJournal = await prisma.journalEntry.findUniqueOrThrow({
        where: { sourceType_sourceId: { sourceType: "EXPENSE", sourceId: savedExpenseId } },
        include: { lines: true },
      });
      assert.equal(fixed(expenseJournal.lines.reduce((sum, line) => sum.add(line.debit), new Prisma.Decimal(0))), "12.50");
      assert.equal(fixed(expenseJournal.lines.reduce((sum, line) => sum.add(line.credit), new Prisma.Decimal(0))), "12.50");
      const removed = await call(`/api/cash/expenses/${savedExpenseId}`, token, null, "DELETE");
      assert.equal(removed.status, 200);
      assert.equal(await prisma.expenseVoucher.count({ where: { id: savedExpenseId } }), 0);
      assert.equal(await prisma.journalEntry.count({ where: { sourceType: "EXPENSE", sourceId: savedExpenseId } }), 0);
      const kept = await call("/api/cash/expenses", token, {
        expenseDate: "2026-08-17",
        accountId: expenseAccount.id,
        moneyAccountId: moneyAccount.id,
        amount: "8.00",
        receipts: [jpeg],
      });
      assert.equal(kept.status, 201);
      const keptId = String(kept.body.id);
      const reconciliation = await prisma.bankReconciliation.create({
        data: {
          moneyAccountId: moneyAccount.id,
          periodStart: day("2026-08-01"),
          periodEnd: day("2026-08-31"),
          openingBalance: "0",
          closingBalance: "0",
          lines: { create: [{ lineDate: day("2026-08-17"), direction: "OUT", amount: "8.00", description: stamp, matchedType: "EXPENSE", matchedId: keptId }] },
        },
      });
      const blocked = await call(`/api/cash/expenses/${keptId}`, token, null, "DELETE");
      assert.equal(blocked.status, 409);
      assert.equal(await prisma.expenseVoucher.count({ where: { id: keptId } }), 1);
      await prisma.bankStatementLine.deleteMany({ where: { reconciliationId: reconciliation.id } });
      await prisma.bankReconciliation.delete({ where: { id: reconciliation.id } });
      const removedKept = await call(`/api/cash/expenses/${keptId}`, token, null, "DELETE");
      assert.equal(removedKept.status, 200);
      const finalFiles = await readdir(receiptDir).catch(() => [] as string[]);
      assert.deepEqual(finalFiles.filter((name) => !beforeFiles.includes(name)), []);
    } finally {
      server.close();
      const saleReturns = saleIds.length ? await prisma.salesReturn.findMany({ where: { saleId: { in: saleIds } }, select: { id: true } }) : [];
      const purchaseReturns = purchaseIds.length ? await prisma.purchaseReturn.findMany({ where: { purchaseId: { in: purchaseIds } }, select: { id: true } }) : [];
      const payments = saleIds.length ? await prisma.salePayment.findMany({ where: { transactionId: { in: saleIds } }, select: { id: true } }) : [];
      const purchasePayments = purchaseIds.length ? await prisma.purchasePayment.findMany({ where: { transactionId: { in: purchaseIds } }, select: { id: true } }) : [];
      const adjustments = itemIds.length ? await prisma.stockAdjustment.findMany({ where: { itemId: { in: itemIds } }, select: { id: true } }) : [];
      const sourceIds = [
        ...saleReturns.map((row) => row.id),
        ...purchaseReturns.map((row) => row.id),
        ...payments.map((row) => row.id),
        ...purchasePayments.map((row) => row.id),
        ...adjustments.map((row) => row.id),
        ...saleIds,
        ...purchaseIds,
      ];
      if (sourceIds.length) await prisma.journalEntry.deleteMany({ where: { OR: [{ sourceId: { in: sourceIds } }, { memo: { contains: stamp } }] } });
      await prisma.journalEntry.deleteMany({ where: { memo: { contains: stamp } } });
      if (saleIds.length) await prisma.salesReturn.deleteMany({ where: { saleId: { in: saleIds } } });
      if (purchaseIds.length) await prisma.purchaseReturn.deleteMany({ where: { purchaseId: { in: purchaseIds } } });
      await prisma.stockAdjustment.deleteMany({ where: { itemId: { in: itemIds } } });
      if (transferIds.length) await prisma.stockTransfer.deleteMany({ where: { id: { in: transferIds } } });
      if (itemIds.length) {
        await prisma.stockLedgerEntry.deleteMany({ where: { itemId: { in: itemIds } } });
        await prisma.inventoryCostAllocation.deleteMany({ where: { itemId: { in: itemIds } } });
        await prisma.inventoryCostLayer.deleteMany({ where: { itemId: { in: itemIds } } });
      }
      if (saleIds.length) await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
      if (purchaseIds.length) await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
      if (userId) await prisma.expenseVoucher.deleteMany({ where: { createdById: userId } });
      if (itemIds.length) await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
      await prisma.customer.deleteMany({ where: { name: stamp } });
      await prisma.supplier.deleteMany({ where: { name: stamp } });
      await prisma.user.deleteMany({ where: { email: { in: [`${stamp}@example.com`, `${stamp}-entry@example.com`] } } });
      await prisma.$disconnect();
    }
  },
);
