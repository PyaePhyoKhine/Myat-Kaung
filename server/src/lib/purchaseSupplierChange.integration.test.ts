import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { Prisma } from "@prisma/client";
import { assignDisposableDatabase } from "./disposableDatabase.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test("changing a purchase line supplier rehomes that line and keeps stock and payables consistent", async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const purchaseRoutes = (await import("../routes/purchases.js")).default;
  const itemRoutes = (await import("../routes/items.js")).default;
  const returnRoutes = (await import("../routes/returns.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/items", itemRoutes);
  app.use("/api/purchases", purchaseRoutes);
  app.use("/api/returns", returnRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `psup-${Date.now()}`;
  const itemIds: string[] = [];
  const userIds: string[] = [];
  const trackedSourceIds: string[] = [];

  async function call(pathName: string, token: string, body?: unknown, method = "POST") {
    const response = await fetch(`${base}${pathName}`, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
  }

  async function apNet(): Promise<Prisma.Decimal> {
    const ap = await prisma.account.findUniqueOrThrow({ where: { systemRole: "AP" } });
    const sum = await prisma.journalLine.aggregate({
      where: { accountId: ap.id },
      _sum: { debit: true, credit: true },
    });
    return new Prisma.Decimal(sum._sum.credit ?? 0).sub(new Prisma.Decimal(sum._sum.debit ?? 0));
  }

  async function payable(supplierId: string): Promise<Prisma.Decimal> {
    const grouped = await prisma.purchaseTransaction.aggregate({
      where: { supplierId },
      _sum: { totalAmount: true, paidAmount: true, returnCredit: true },
    });
    return new Prisma.Decimal(grouped._sum.totalAmount ?? 0)
      .sub(grouped._sum.paidAmount ?? 0)
      .sub(grouped._sum.returnCredit ?? 0);
  }

  try {
    await ensureInventoryLocations();
    await ensureChartOfAccounts();
    const user = await prisma.user.create({
      data: { email: `${stamp}@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
    });
    userIds.push(user.id);
    const token = jwt.sign(
      { sub: user.id, email: user.email, role: "ADMIN", tokenVersion: 0 },
      process.env.JWT_SECRET!,
    );
    const supplierA = await prisma.supplier.create({ data: { name: `${stamp}-alpha` } });
    const supplierB = await prisma.supplier.create({ data: { name: `${stamp}-beta` } });
    const supplierC = await prisma.supplier.create({ data: { name: `${stamp}-gamma` } });
    const created = await call("/api/items", token, {
      name: stamp,
      units: [{ code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" }],
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const itemId = String(created.body.id);
    itemIds.push(itemId);
    const unitId = String((created.body.units as Array<{ id: string }>)[0]!.id);
    const location = await prisma.inventoryLocation.findFirstOrThrow({ select: { id: true } });

    async function postLine(supplierId: string, date: string, quantity: string, sequence = 1) {
      const response = await call("/api/purchases/lines", token, {
        supplierId,
        purchaseDate: date,
        sequence,
        itemId,
        unitId,
        quantity,
        unitPrice: "10",
        discountPercent: "0",
        locationId: location.id,
        entrySource: "GRID",
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      const lineId = String(response.body.id);
      const transactionId = String(response.body.transactionId);
      trackedSourceIds.push(transactionId);
      return { lineId, transactionId };
    }

    const first = await postLine(supplierA.id, "2026-07-15", "10");
    const second = await postLine(supplierA.id, "2026-07-15", "4");
    assert.equal(second.transactionId, first.transactionId);
    const siblingBefore = await prisma.purchaseLine.findUniqueOrThrow({
      where: { id: second.lineId },
      select: { transactionId: true, quantity: true, unitPrice: true },
    });
    const ledgerBefore = await prisma.stockLedgerEntry.findMany({
      where: { sourceType: "PURCHASE_LINE", sourceId: first.lineId },
    });
    assert.equal(ledgerBefore.length, 1);
    const linesBefore = await prisma.purchaseLine.count({ where: { itemId } });
    const payableABefore = await payable(supplierA.id);
    const payableBBefore = await payable(supplierB.id);
    const apBefore = await apNet();
    assert.equal(payableABefore.toFixed(2), "140.00");
    assert.equal(payableBBefore.toFixed(2), "0.00");

    const moved = await call(
      `/api/purchases/lines/${first.lineId}`,
      token,
      {
        quantity: "10",
        unitPrice: "10",
        discountPercent: "0",
        unitId,
        purchaseDate: "2026-07-15",
        sequence: 1,
        supplierId: supplierB.id,
      },
      "PATCH",
    );
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(String(moved.body.id), first.lineId);
    const movedTransactionId = String(moved.body.transactionId);
    assert.notEqual(movedTransactionId, first.transactionId);
    trackedSourceIds.push(movedTransactionId);

    const movedLine = await prisma.purchaseLine.findUniqueOrThrow({
      where: { id: first.lineId },
      include: { transaction: { select: { id: true, supplierId: true, totalAmount: true } } },
    });
    assert.equal(movedLine.transaction.supplierId, supplierB.id);
    assert.equal(movedLine.transaction.totalAmount.toFixed(2), "100.00");
    const siblingAfter = await prisma.purchaseLine.findUniqueOrThrow({
      where: { id: second.lineId },
      include: { transaction: { select: { supplierId: true, totalAmount: true } } },
    });
    assert.equal(siblingAfter.transactionId, siblingBefore.transactionId);
    assert.equal(siblingAfter.quantity.toFixed(6), siblingBefore.quantity.toFixed(6));
    assert.equal(siblingAfter.unitPrice.toFixed(2), siblingBefore.unitPrice.toFixed(2));
    assert.equal(siblingAfter.transaction.supplierId, supplierA.id);
    assert.equal(siblingAfter.transaction.totalAmount.toFixed(2), "40.00");
    assert.equal(await prisma.purchaseLine.count({ where: { itemId } }), linesBefore);

    assert.equal((await payable(supplierA.id)).toFixed(2), "40.00");
    assert.equal((await payable(supplierB.id)).toFixed(2), "100.00");
    assert.equal((await apNet()).toFixed(2), apBefore.toFixed(2));

    const journals = await prisma.journalEntry.findMany({
      where: { sourceType: "PURCHASE", sourceId: { in: [first.transactionId, movedTransactionId] } },
      include: { lines: true },
    });
    assert.equal(journals.length, 2);
    const oldJournal = journals.find((entry) => entry.sourceId === first.transactionId);
    const newJournal = journals.find((entry) => entry.sourceId === movedTransactionId);
    assert.ok(oldJournal);
    assert.ok(newJournal);
    assert.match(oldJournal.memo, /alpha/);
    assert.match(newJournal.memo, /beta/);
    const creditOf = (entry: { lines: Array<{ credit: Prisma.Decimal }> }) =>
      entry.lines.reduce((sum, line) => sum.add(line.credit), new Prisma.Decimal(0));
    assert.equal(creditOf(oldJournal).toFixed(2), "40.00");
    assert.equal(creditOf(newJournal).toFixed(2), "100.00");

    const ledgerAfter = await prisma.stockLedgerEntry.findMany({
      where: { sourceType: "PURCHASE_LINE", sourceId: first.lineId },
    });
    assert.equal(ledgerAfter.length, 1);
    assert.equal(ledgerAfter[0]!.id, ledgerBefore[0]!.id);
    assert.equal(ledgerAfter[0]!.qtyBase.toFixed(6), ledgerBefore[0]!.qtyBase.toFixed(6));

    const txCountBeforeSameSupplier = await prisma.purchaseTransaction.count({
      where: { supplierId: supplierA.id },
    });
    const sameSupplier = await call(
      `/api/purchases/lines/${second.lineId}`,
      token,
      { quantity: "4", unitPrice: "10", discountPercent: "0", unitId, purchaseDate: "2026-07-15", sequence: 1, supplierId: supplierA.id },
      "PATCH",
    );
    assert.equal(sameSupplier.status, 200, JSON.stringify(sameSupplier.body));
    assert.equal(String(sameSupplier.body.transactionId), second.transactionId);
    assert.equal(await prisma.purchaseTransaction.count({ where: { supplierId: supplierA.id } }), txCountBeforeSameSupplier);

    const omitted = await call(
      `/api/purchases/lines/${second.lineId}`,
      token,
      { quantity: "5", unitPrice: "10", discountPercent: "0", unitId },
      "PATCH",
    );
    assert.equal(omitted.status, 200, JSON.stringify(omitted.body));
    const omittedLine = await prisma.purchaseLine.findUniqueOrThrow({
      where: { id: second.lineId },
      include: { transaction: { select: { supplierId: true, id: true } } },
    });
    assert.equal(omittedLine.quantity.toFixed(6), "5.000000");
    assert.equal(omittedLine.transaction.supplierId, supplierA.id);
    assert.equal(omittedLine.transaction.id, second.transactionId);

    const session = await call(`/api/purchases/transactions/${first.transactionId}/session`, token, undefined, "GET");
    assert.equal(session.status, 200, JSON.stringify(session.body));
    const sessionTxs = session.body.transactions as Array<{
      supplier: { id: string };
      lines: Array<{ id: string }>;
    }>;
    const movedHome = sessionTxs.find((tx) => tx.lines.some((line) => line.id === first.lineId));
    const siblingHome = sessionTxs.find((tx) => tx.lines.some((line) => line.id === second.lineId));
    assert.equal(movedHome?.supplier.id, supplierB.id);
    assert.equal(siblingHome?.supplier.id, supplierA.id);

    const sole = await postLine(supplierA.id, "2026-07-16", "3");
    const soleMoved = await call(
      `/api/purchases/lines/${sole.lineId}`,
      token,
      { supplierId: supplierB.id, purchaseDate: "2026-07-16", sequence: 1, quantity: "3", unitPrice: "10", unitId },
      "PATCH",
    );
    assert.equal(soleMoved.status, 200, JSON.stringify(soleMoved.body));
    assert.equal(String(soleMoved.body.transactionId), sole.transactionId);
    const soleTx = await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: sole.transactionId } });
    assert.equal(soleTx.supplierId, supplierB.id);
    const soleSession = await call(`/api/purchases/transactions/${sole.transactionId}/session`, token, undefined, "GET");
    assert.equal(soleSession.status, 200, JSON.stringify(soleSession.body));
    const soleTxs = soleSession.body.transactions as Array<{ supplier: { id: string }; lines: Array<{ id: string }> }>;
    assert.equal(soleTxs.find((tx) => tx.lines.some((line) => line.id === sole.lineId))?.supplier.id, supplierB.id);
    assert.equal(
      await prisma.purchaseTransaction.count({ where: { id: sole.transactionId } }),
      1,
    );

    const clashLine = await postLine(supplierA.id, "2026-07-17", "2");
    const clashHead = await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: clashLine.transactionId } });
    const blocker = await prisma.purchaseTransaction.create({
      data: {
        supplierId: supplierC.id,
        purchaseDate: clashHead.purchaseDate,
        sequence: clashHead.sequence,
        entrySource: "COMPANY_INVOICE_T2",
        locationId: location.id,
        totalAmount: new Prisma.Decimal("10.00"),
      },
    });
    trackedSourceIds.push(blocker.id);
    const apBeforeClash = await apNet();
    const clash = await call(
      `/api/purchases/lines/${clashLine.lineId}`,
      token,
      { supplierId: supplierC.id, purchaseDate: "2026-07-17", sequence: 1, quantity: "2", unitPrice: "10", unitId },
      "PATCH",
    );
    assert.equal(clash.status, 409);
    assert.equal(clash.body.error, "ဒီရက်စွဲမှာ တစ်ခြားအဝယ်ရှိပြီးသားပါ။ Sequence ပြောင်းပါ။");
    const clashAfter = await prisma.purchaseLine.findUniqueOrThrow({
      where: { id: clashLine.lineId },
      include: { transaction: true },
    });
    assert.equal(clashAfter.transactionId, clashLine.transactionId);
    assert.equal(clashAfter.transaction.supplierId, supplierA.id);
    assert.equal(clashAfter.transaction.entrySource, "GRID");
    assert.equal((await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: blocker.id } })).entrySource, "COMPANY_INVOICE_T2");
    assert.equal((await apNet()).toFixed(2), apBeforeClash.toFixed(2));

    const paid = await postLine(supplierA.id, "2026-07-18", "8");
    const payment = await call(`/api/purchases/transactions/${paid.transactionId}/payments`, token, {
      paymentDate: "2026-07-18",
      amount: "20",
    });
    assert.equal(payment.status, 201, JSON.stringify(payment.body));
    trackedSourceIds.push(String(payment.body.id));
    const paidAttempt = await call(
      `/api/purchases/lines/${paid.lineId}`,
      token,
      { supplierId: supplierB.id, purchaseDate: "2026-07-18", sequence: 1, quantity: "8", unitPrice: "10", unitId },
      "PATCH",
    );
    assert.equal(paidAttempt.status, 409);
    assert.equal(paidAttempt.body.error, "ငွေပေးမှတ်တမ်းရှိလို့ ဖြန့်ဖြူးရောင်းချသူ မပြောင်းနိုင်ပါ");
    const paidAfter = await prisma.purchaseTransaction.findUniqueOrThrow({
      where: { id: paid.transactionId },
      include: { payments: true, lines: true },
    });
    assert.equal(paidAfter.supplierId, supplierA.id);
    assert.equal(paidAfter.payments.length, 1);
    assert.equal(paidAfter.payments[0]!.amount.toFixed(2), "20.00");
    assert.equal(paidAfter.lines.length, 1);
    assert.equal(paidAfter.lines[0]!.id, paid.lineId);

    const returned = await postLine(supplierA.id, "2026-07-19", "6");
    const purchaseReturn = await call("/api/returns/purchases", token, {
      purchaseId: returned.transactionId,
      returnDate: "2026-07-21",
      reason: `${stamp} return`,
      locationId: location.id,
      lines: [{ sourceLineId: returned.lineId, quantity: "1" }],
    });
    assert.equal(purchaseReturn.status, 201, JSON.stringify(purchaseReturn.body));
    trackedSourceIds.push(String(purchaseReturn.body.id));
    const returnAttempt = await call(
      `/api/purchases/lines/${returned.lineId}`,
      token,
      { supplierId: supplierB.id, purchaseDate: "2026-07-19", sequence: 1, quantity: "6", unitPrice: "10", unitId },
      "PATCH",
    );
    assert.equal(returnAttempt.status, 409);
    assert.equal(returnAttempt.body.error, "ပြန်အမ်းစာရင်းရှိလို့ ဖြန့်ဖြူးရောင်းချသူ မပြောင်းနိုင်ပါ");
    const returnedAfter = await prisma.purchaseTransaction.findUniqueOrThrow({
      where: { id: returned.transactionId },
      include: { returns: true },
    });
    assert.equal(returnedAfter.supplierId, supplierA.id);
    assert.equal(returnedAfter.returns.length, 1);
    assert.equal(returnedAfter.returns[0]!.id, String(purchaseReturn.body.id));

    const mergeSource = await postLine(supplierA.id, "2026-07-22", "7");
    const mergeTarget = await postLine(supplierB.id, "2026-07-22", "1", 1);
    const mergeLedger = await prisma.stockLedgerEntry.findMany({
      where: { sourceType: "PURCHASE_LINE", sourceId: mergeSource.lineId },
    });
    assert.equal(mergeLedger.length, 1);
    const merged = await call(
      `/api/purchases/lines/${mergeSource.lineId}`,
      token,
      { supplierId: supplierB.id, purchaseDate: "2026-07-22", sequence: 1, quantity: "7", unitPrice: "10", unitId },
      "PATCH",
    );
    assert.equal(merged.status, 200, JSON.stringify(merged.body));
    assert.equal(String(merged.body.id), mergeSource.lineId);
    assert.equal(String(merged.body.transactionId), mergeTarget.transactionId);
    assert.equal(await prisma.purchaseTransaction.count({ where: { id: mergeSource.transactionId } }), 0);
    const mergedLines = await prisma.purchaseLine.findMany({
      where: { transactionId: mergeTarget.transactionId },
      select: { id: true },
    });
    assert.deepEqual(mergedLines.map((line) => line.id).sort(), [mergeSource.lineId, mergeTarget.lineId].sort());
    const mergeLedgerAfter = await prisma.stockLedgerEntry.findMany({
      where: { sourceType: "PURCHASE_LINE", sourceId: mergeSource.lineId },
    });
    assert.equal(mergeLedgerAfter.length, 1);
    assert.equal(mergeLedgerAfter[0]!.id, mergeLedger[0]!.id);
    assert.equal(await prisma.journalEntry.count({ where: { sourceType: "PURCHASE", sourceId: mergeSource.transactionId } }), 0);
    const keptJournal = await prisma.journalEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "PURCHASE", sourceId: mergeTarget.transactionId } },
      include: { lines: true },
    });
    const keptCredit = keptJournal.lines.reduce((sum, line) => sum.add(line.credit), new Prisma.Decimal(0));
    assert.equal(keptCredit.toFixed(2), "80.00");

    const missing = await call(
      `/api/purchases/lines/${clashLine.lineId}`,
      token,
      { supplierId: "missing-supplier", purchaseDate: "2026-07-17", sequence: 1, quantity: "2", unitPrice: "10", unitId },
      "PATCH",
    );
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error, "ဖြန့်ဖြူးရောင်းချသူ မတွေ့ပါ။");
    assert.equal(
      (await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: clashLine.transactionId } })).supplierId,
      supplierA.id,
    );
  } finally {
    server.close();
    const purchases = await prisma.purchaseTransaction.findMany({
      where: { supplier: { name: { contains: stamp } } },
      select: { id: true, payments: { select: { id: true } }, returns: { select: { id: true } } },
    });
    const purchaseIds = [...new Set([...purchases.map((row) => row.id), ...trackedSourceIds])];
    const sourceIds = [
      ...purchaseIds,
      ...purchases.flatMap((row) => [...row.payments.map((payment) => payment.id), ...row.returns.map((entry) => entry.id)]),
    ];
    if (itemIds.length) {
      await prisma.stockLedgerEntry.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostAllocation.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostLayer.deleteMany({ where: { itemId: { in: itemIds } } });
    }
    if (sourceIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: sourceIds } } });
    if (itemIds.length) await prisma.purchaseReturnLine.deleteMany({ where: { itemId: { in: itemIds } } });
    if (purchaseIds.length) {
      await prisma.purchaseReturn.deleteMany({ where: { purchaseId: { in: purchaseIds } } });
      await prisma.purchasePayment.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseLine.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
    }
    if (itemIds.length) await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
    await prisma.supplier.deleteMany({ where: { name: { contains: stamp } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});
