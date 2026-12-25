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

test("changing a sale line customer rehomes that line and keeps stock and receivables consistent", async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { ensureInventoryLocations } = await import("./inventory.js");
  const saleRoutes = (await import("../routes/sales.js")).default;
  const purchaseRoutes = (await import("../routes/purchases.js")).default;
  const itemRoutes = (await import("../routes/items.js")).default;
  const returnRoutes = (await import("../routes/returns.js")).default;

  const app = express();
  app.use(express.json());
  app.use("/api/items", itemRoutes);
  app.use("/api/purchases", purchaseRoutes);
  app.use("/api/sales", saleRoutes);
  app.use("/api/returns", returnRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stamp = `scust-${Date.now()}`;
  const itemIds: string[] = [];
  const userIds: string[] = [];
  const trackedSourceIds: string[] = [];
  const purchaseIds: string[] = [];

  async function call(pathName: string, token: string, body?: unknown, method = "POST") {
    const response = await fetch(`${base}${pathName}`, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
  }

  async function arNet(): Promise<Prisma.Decimal> {
    const ar = await prisma.account.findUniqueOrThrow({ where: { systemRole: "AR" } });
    const sum = await prisma.journalLine.aggregate({
      where: { accountId: ar.id },
      _sum: { debit: true, credit: true },
    });
    return new Prisma.Decimal(sum._sum.debit ?? 0).sub(new Prisma.Decimal(sum._sum.credit ?? 0));
  }

  async function arDebit(sourceId: string): Promise<string> {
    const ar = await prisma.account.findUniqueOrThrow({ where: { systemRole: "AR" } });
    const entry = await prisma.journalEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "SALE", sourceId } },
      include: { lines: true },
    });
    return entry.lines
      .filter((line) => line.accountId === ar.id)
      .reduce((sum, line) => sum.add(line.debit), new Prisma.Decimal(0))
      .toFixed(2);
  }

  async function receivable(customerId: string): Promise<Prisma.Decimal> {
    const grouped = await prisma.saleTransaction.aggregate({
      where: { customerId },
      _sum: { totalAmount: true, receivedAmount: true, returnCredit: true },
    });
    return new Prisma.Decimal(grouped._sum.totalAmount ?? 0)
      .sub(grouped._sum.receivedAmount ?? 0)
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
    const supplier = await prisma.supplier.create({ data: { name: `${stamp}-stock` } });
    const customerA = await prisma.customer.create({ data: { name: `${stamp}-alpha` } });
    const customerB = await prisma.customer.create({ data: { name: `${stamp}-beta` } });
    const customerC = await prisma.customer.create({ data: { name: `${stamp}-gamma` } });
    const created = await call("/api/items", token, {
      name: stamp,
      units: [{ code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" }],
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const itemId = String(created.body.id);
    itemIds.push(itemId);
    const unitId = String((created.body.units as Array<{ id: string }>)[0]!.id);
    const location = await prisma.inventoryLocation.findFirstOrThrow({ select: { id: true } });
    const stocked = await call("/api/purchases/lines", token, {
      supplierId: supplier.id,
      purchaseDate: "2026-01-01",
      sequence: 1,
      itemId,
      unitId,
      quantity: "200",
      unitPrice: "10",
      discountPercent: "0",
      locationId: location.id,
      entrySource: "GRID",
    });
    assert.equal(stocked.status, 201, JSON.stringify(stocked.body));
    purchaseIds.push(String(stocked.body.transactionId));

    async function postLine(customerId: string, date: string, quantity: string, sequence = 1) {
      const response = await call("/api/sales/lines", token, {
        customerId,
        saleDate: date,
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

    const first = await postLine(customerA.id, "2026-07-15", "10");
    const second = await postLine(customerA.id, "2026-07-15", "4");
    assert.equal(second.transactionId, first.transactionId);
    const siblingBefore = await prisma.saleLine.findUniqueOrThrow({
      where: { id: second.lineId },
      select: { transactionId: true, quantity: true, unitPrice: true },
    });
    const ledgerBefore = await prisma.stockLedgerEntry.findMany({
      where: { sourceType: "SALE_LINE", sourceId: first.lineId },
    });
    assert.equal(ledgerBefore.length, 1);
    const linesBefore = await prisma.saleLine.count({ where: { itemId } });
    const receivableABefore = await receivable(customerA.id);
    const receivableBBefore = await receivable(customerB.id);
    const arBefore = await arNet();
    assert.equal(receivableABefore.toFixed(2), "140.00");
    assert.equal(receivableBBefore.toFixed(2), "0.00");

    const moved = await call(
      `/api/sales/lines/${first.lineId}`,
      token,
      {
        quantity: "10",
        unitPrice: "10",
        discountPercent: "0",
        unitId,
        saleDate: "2026-07-15",
        sequence: 1,
        customerId: customerB.id,
      },
      "PATCH",
    );
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(String(moved.body.id), first.lineId);
    const movedTransactionId = String(moved.body.transactionId);
    assert.notEqual(movedTransactionId, first.transactionId);
    trackedSourceIds.push(movedTransactionId);

    const movedLine = await prisma.saleLine.findUniqueOrThrow({
      where: { id: first.lineId },
      include: { transaction: { select: { id: true, customerId: true, totalAmount: true } } },
    });
    assert.equal(movedLine.transaction.customerId, customerB.id);
    assert.equal(movedLine.transaction.totalAmount.toFixed(2), "100.00");
    const siblingAfter = await prisma.saleLine.findUniqueOrThrow({
      where: { id: second.lineId },
      include: { transaction: { select: { customerId: true, totalAmount: true } } },
    });
    assert.equal(siblingAfter.transactionId, siblingBefore.transactionId);
    assert.equal(siblingAfter.quantity.toFixed(6), siblingBefore.quantity.toFixed(6));
    assert.equal(siblingAfter.unitPrice.toFixed(2), siblingBefore.unitPrice.toFixed(2));
    assert.equal(siblingAfter.transaction.customerId, customerA.id);
    assert.equal(siblingAfter.transaction.totalAmount.toFixed(2), "40.00");
    assert.equal(await prisma.saleLine.count({ where: { itemId } }), linesBefore);

    assert.equal((await receivable(customerA.id)).toFixed(2), "40.00");
    assert.equal((await receivable(customerB.id)).toFixed(2), "100.00");
    assert.equal((await arNet()).toFixed(2), arBefore.toFixed(2));

    const journals = await prisma.journalEntry.findMany({
      where: { sourceType: "SALE", sourceId: { in: [first.transactionId, movedTransactionId] } },
      include: { lines: true },
    });
    assert.equal(journals.length, 2);
    const oldJournal = journals.find((entry) => entry.sourceId === first.transactionId);
    const newJournal = journals.find((entry) => entry.sourceId === movedTransactionId);
    assert.ok(oldJournal);
    assert.ok(newJournal);
    assert.match(oldJournal.memo, /alpha/);
    assert.match(newJournal.memo, /beta/);
    assert.equal(await arDebit(first.transactionId), "40.00");
    assert.equal(await arDebit(movedTransactionId), "100.00");

    const ledgerAfter = await prisma.stockLedgerEntry.findMany({
      where: { sourceType: "SALE_LINE", sourceId: first.lineId },
    });
    assert.equal(ledgerAfter.length, 1);
    assert.equal(ledgerAfter[0]!.id, ledgerBefore[0]!.id);
    assert.equal(ledgerAfter[0]!.qtyBase.toFixed(6), ledgerBefore[0]!.qtyBase.toFixed(6));

    const txCountBeforeSameSupplier = await prisma.saleTransaction.count({
      where: { customerId: customerA.id },
    });
    const sameSupplier = await call(
      `/api/sales/lines/${second.lineId}`,
      token,
      { quantity: "4", unitPrice: "10", discountPercent: "0", unitId, saleDate: "2026-07-15", sequence: 1, customerId: customerA.id },
      "PATCH",
    );
    assert.equal(sameSupplier.status, 200, JSON.stringify(sameSupplier.body));
    assert.equal(String(sameSupplier.body.transactionId), second.transactionId);
    assert.equal(await prisma.saleTransaction.count({ where: { customerId: customerA.id } }), txCountBeforeSameSupplier);

    const omitted = await call(
      `/api/sales/lines/${second.lineId}`,
      token,
      { quantity: "5", unitPrice: "10", discountPercent: "0", unitId },
      "PATCH",
    );
    assert.equal(omitted.status, 200, JSON.stringify(omitted.body));
    const omittedLine = await prisma.saleLine.findUniqueOrThrow({
      where: { id: second.lineId },
      include: { transaction: { select: { customerId: true, id: true } } },
    });
    assert.equal(omittedLine.quantity.toFixed(6), "5.000000");
    assert.equal(omittedLine.transaction.customerId, customerA.id);
    assert.equal(omittedLine.transaction.id, second.transactionId);

    const session = await call(`/api/sales/transactions/${first.transactionId}/session`, token, undefined, "GET");
    assert.equal(session.status, 200, JSON.stringify(session.body));
    const sessionTxs = session.body.transactions as Array<{
      customer: { id: string };
      lines: Array<{ id: string }>;
    }>;
    const movedHome = sessionTxs.find((tx) => tx.lines.some((line) => line.id === first.lineId));
    const siblingHome = sessionTxs.find((tx) => tx.lines.some((line) => line.id === second.lineId));
    assert.equal(movedHome?.customer.id, customerB.id);
    assert.equal(siblingHome?.customer.id, customerA.id);

    const sole = await postLine(customerA.id, "2026-07-16", "3");
    const soleMoved = await call(
      `/api/sales/lines/${sole.lineId}`,
      token,
      { customerId: customerB.id, saleDate: "2026-07-16", sequence: 1, quantity: "3", unitPrice: "10", unitId },
      "PATCH",
    );
    assert.equal(soleMoved.status, 200, JSON.stringify(soleMoved.body));
    assert.equal(String(soleMoved.body.transactionId), sole.transactionId);
    const soleTx = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: sole.transactionId } });
    assert.equal(soleTx.customerId, customerB.id);
    const soleSession = await call(`/api/sales/transactions/${sole.transactionId}/session`, token, undefined, "GET");
    assert.equal(soleSession.status, 200, JSON.stringify(soleSession.body));
    const soleTxs = soleSession.body.transactions as Array<{ customer: { id: string }; lines: Array<{ id: string }> }>;
    assert.equal(soleTxs.find((tx) => tx.lines.some((line) => line.id === sole.lineId))?.customer.id, customerB.id);
    assert.equal(
      await prisma.saleTransaction.count({ where: { id: sole.transactionId } }),
      1,
    );

    const clashLine = await postLine(customerA.id, "2026-07-17", "2");
    const clashHead = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: clashLine.transactionId } });
    const blocker = await prisma.saleTransaction.create({
      data: {
        customerId: customerC.id,
        saleDate: clashHead.saleDate,
        sequence: clashHead.sequence,
        entrySource: "CUSTOMER_INVOICE_T2",
        locationId: location.id,
        totalAmount: new Prisma.Decimal("10.00"),
      },
    });
    trackedSourceIds.push(blocker.id);
    const arBeforeClash = await arNet();
    const clash = await call(
      `/api/sales/lines/${clashLine.lineId}`,
      token,
      { customerId: customerC.id, saleDate: "2026-07-17", sequence: 1, quantity: "2", unitPrice: "10", unitId },
      "PATCH",
    );
    assert.equal(clash.status, 409);
    assert.equal(clash.body.error, "ဒီရက်စွဲမှာ တစ်ခြားအရောင်းရှိပြီးသားပါ။ Sequence ပြောင်းပါ။");
    const clashAfter = await prisma.saleLine.findUniqueOrThrow({
      where: { id: clashLine.lineId },
      include: { transaction: true },
    });
    assert.equal(clashAfter.transactionId, clashLine.transactionId);
    assert.equal(clashAfter.transaction.customerId, customerA.id);
    assert.equal(clashAfter.transaction.entrySource, "GRID");
    assert.equal((await prisma.saleTransaction.findUniqueOrThrow({ where: { id: blocker.id } })).entrySource, "CUSTOMER_INVOICE_T2");
    assert.equal((await arNet()).toFixed(2), arBeforeClash.toFixed(2));

    const paid = await postLine(customerA.id, "2026-07-18", "8");
    const payment = await call(`/api/sales/transactions/${paid.transactionId}/payments`, token, {
      paymentDate: "2026-07-18",
      amount: "20",
    });
    assert.equal(payment.status, 201, JSON.stringify(payment.body));
    trackedSourceIds.push(String(payment.body.id));
    const paidAttempt = await call(
      `/api/sales/lines/${paid.lineId}`,
      token,
      { customerId: customerB.id, saleDate: "2026-07-18", sequence: 1, quantity: "8", unitPrice: "10", unitId },
      "PATCH",
    );
    assert.equal(paidAttempt.status, 409);
    assert.equal(paidAttempt.body.error, "ငွေရစာရင်းရှိလို့ ဝယ်သူ/ဖောက်သည် မပြောင်းနိုင်ပါ");
    const paidAfter = await prisma.saleTransaction.findUniqueOrThrow({
      where: { id: paid.transactionId },
      include: { payments: true, lines: true },
    });
    assert.equal(paidAfter.customerId, customerA.id);
    assert.equal(paidAfter.payments.length, 1);
    assert.equal(paidAfter.payments[0]!.amount.toFixed(2), "20.00");
    assert.equal(paidAfter.lines.length, 1);
    assert.equal(paidAfter.lines[0]!.id, paid.lineId);

    const returned = await postLine(customerA.id, "2026-07-19", "6");
    const saleReturn = await call("/api/returns/sales", token, {
      saleId: returned.transactionId,
      returnDate: "2026-07-21",
      reason: `${stamp} return`,
      locationId: location.id,
      lines: [{ sourceLineId: returned.lineId, quantity: "1" }],
    });
    assert.equal(saleReturn.status, 201, JSON.stringify(saleReturn.body));
    trackedSourceIds.push(String(saleReturn.body.id));
    const returnAttempt = await call(
      `/api/sales/lines/${returned.lineId}`,
      token,
      { customerId: customerB.id, saleDate: "2026-07-19", sequence: 1, quantity: "6", unitPrice: "10", unitId },
      "PATCH",
    );
    assert.equal(returnAttempt.status, 409);
    assert.equal(returnAttempt.body.error, "ပြန်အမ်းစာရင်းရှိလို့ ဝယ်သူ/ဖောက်သည် မပြောင်းနိုင်ပါ");
    const returnedAfter = await prisma.saleTransaction.findUniqueOrThrow({
      where: { id: returned.transactionId },
      include: { returns: true },
    });
    assert.equal(returnedAfter.customerId, customerA.id);
    assert.equal(returnedAfter.returns.length, 1);
    assert.equal(returnedAfter.returns[0]!.id, String(saleReturn.body.id));

    const siblingHost = await postLine(customerA.id, "2026-07-20", "6");
    const siblingLine = await postLine(customerA.id, "2026-07-20", "2");
    assert.equal(siblingLine.transactionId, siblingHost.transactionId);
    const siblingReturn = await call("/api/returns/sales", token, {
      saleId: siblingHost.transactionId,
      returnDate: "2026-07-24",
      reason: `${stamp} sibling return`,
      locationId: location.id,
      lines: [{ sourceLineId: siblingLine.lineId, quantity: "1" }],
    });
    assert.equal(siblingReturn.status, 201, JSON.stringify(siblingReturn.body));
    trackedSourceIds.push(String(siblingReturn.body.id));
    const siblingAttempt = await call(
      `/api/sales/lines/${siblingHost.lineId}`,
      token,
      { customerId: customerB.id, saleDate: "2026-07-20", sequence: 1, quantity: "6", unitPrice: "10", unitId },
      "PATCH",
    );
    assert.equal(siblingAttempt.status, 409);
    assert.equal(siblingAttempt.body.error, "ပြန်အမ်းစာရင်းရှိလို့ ဝယ်သူ/ဖောက်သည် မပြောင်းနိုင်ပါ");
    const siblingHostAfter = await prisma.saleLine.findUniqueOrThrow({
      where: { id: siblingHost.lineId },
      select: { transactionId: true, transaction: { select: { customerId: true } } },
    });
    assert.equal(siblingHostAfter.transactionId, siblingHost.transactionId);
    assert.equal(siblingHostAfter.transaction.customerId, customerA.id);

    const mergeSource = await postLine(customerA.id, "2026-07-22", "7");
    const mergeTarget = await postLine(customerB.id, "2026-07-22", "1", 1);
    const mergeLedger = await prisma.stockLedgerEntry.findMany({
      where: { sourceType: "SALE_LINE", sourceId: mergeSource.lineId },
    });
    assert.equal(mergeLedger.length, 1);
    const merged = await call(
      `/api/sales/lines/${mergeSource.lineId}`,
      token,
      { customerId: customerB.id, saleDate: "2026-07-22", sequence: 1, quantity: "7", unitPrice: "10", unitId },
      "PATCH",
    );
    assert.equal(merged.status, 200, JSON.stringify(merged.body));
    assert.equal(String(merged.body.id), mergeSource.lineId);
    assert.equal(String(merged.body.transactionId), mergeTarget.transactionId);
    assert.equal(await prisma.saleTransaction.count({ where: { id: mergeSource.transactionId } }), 0);
    const mergedLines = await prisma.saleLine.findMany({
      where: { transactionId: mergeTarget.transactionId },
      select: { id: true },
    });
    assert.deepEqual(mergedLines.map((line) => line.id).sort(), [mergeSource.lineId, mergeTarget.lineId].sort());
    const mergeLedgerAfter = await prisma.stockLedgerEntry.findMany({
      where: { sourceType: "SALE_LINE", sourceId: mergeSource.lineId },
    });
    assert.equal(mergeLedgerAfter.length, 1);
    assert.equal(mergeLedgerAfter[0]!.id, mergeLedger[0]!.id);
    assert.equal(await prisma.journalEntry.count({ where: { sourceType: "SALE", sourceId: mergeSource.transactionId } }), 0);
    assert.equal(await arDebit(mergeTarget.transactionId), "80.00");

    const missing = await call(
      `/api/sales/lines/${clashLine.lineId}`,
      token,
      { customerId: "missing-customer", saleDate: "2026-07-17", sequence: 1, quantity: "2", unitPrice: "10", unitId },
      "PATCH",
    );
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error, "ဝယ်သူ/ဖောက်သည် မတွေ့ပါ။");
    assert.equal(
      (await prisma.saleTransaction.findUniqueOrThrow({ where: { id: clashLine.transactionId } })).customerId,
      customerA.id,
    );

    const entry = await prisma.user.create({
      data: {
        email: `${stamp}-entry@example.com`,
        passwordHash: "x",
        name: `${stamp}-entry`,
        role: "ENTRY",
        permissions: { rows: { sales: "own" } },
      },
    });
    userIds.push(entry.id);
    const buyerOwn = await prisma.buyer.create({ data: { name: `${stamp}-own`, userId: entry.id } });
    const buyerOther = await prisma.buyer.create({ data: { name: `${stamp}-other` } });
    const entryToken = jwt.sign(
      { sub: entry.id, email: entry.email, role: "ENTRY", tokenVersion: 0 },
      process.env.JWT_SECRET!,
    );
    const own = await postLine(customerA.id, "2026-07-25", "3");
    await prisma.saleTransaction.update({ where: { id: own.transactionId }, data: { buyerId: buyerOwn.id } });
    const other = await postLine(customerB.id, "2026-07-25", "2");
    await prisma.saleTransaction.update({ where: { id: other.transactionId }, data: { buyerId: buyerOther.id } });
    const hidden = await call(`/api/sales/transactions/${other.transactionId}`, entryToken, undefined, "GET");
    assert.equal(hidden.status, 404);
    const blocked = await call(
      `/api/sales/lines/${own.lineId}`,
      entryToken,
      { customerId: customerB.id, saleDate: "2026-07-25", sequence: 1, quantity: "3", unitPrice: "10", unitId },
      "PATCH",
    );
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.error, "ကိုယ့်စာကြောင်းပဲ ရိုက်လို့ရပါတယ်");
    const ownAfter = await prisma.saleLine.findUniqueOrThrow({
      where: { id: own.lineId },
      include: { transaction: { select: { customerId: true, buyerId: true } } },
    });
    assert.equal(ownAfter.transactionId, own.transactionId);
    assert.equal(ownAfter.transaction.customerId, customerA.id);
    assert.equal(ownAfter.transaction.buyerId, buyerOwn.id);
  } finally {
    server.close();
    const sales = await prisma.saleTransaction.findMany({
      where: { customer: { name: { contains: stamp } } },
      select: { id: true, payments: { select: { id: true } }, returns: { select: { id: true } } },
    });
    const saleIds = [...new Set([...sales.map((row) => row.id), ...trackedSourceIds])];
    const sourceIds = [
      ...saleIds,
      ...sales.flatMap((row) => [...row.payments.map((payment) => payment.id), ...row.returns.map((entry) => entry.id)]),
    ];
    if (itemIds.length) {
      await prisma.stockLedgerEntry.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostAllocation.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostLayer.deleteMany({ where: { itemId: { in: itemIds } } });
    }
    const journalIds = [...sourceIds, ...purchaseIds];
    if (journalIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: journalIds } } });
    if (itemIds.length) await prisma.salesReturnLine.deleteMany({ where: { itemId: { in: itemIds } } });
    if (saleIds.length) {
      await prisma.salesReturn.deleteMany({ where: { saleId: { in: saleIds } } });
      await prisma.salePayment.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleLine.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
    }
    if (purchaseIds.length) {
      await prisma.purchaseLine.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
    }
    if (itemIds.length) await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
    await prisma.customer.deleteMany({ where: { name: { contains: stamp } } });
    await prisma.supplier.deleteMany({ where: { name: { contains: stamp } } });
    await prisma.buyer.deleteMany({ where: { name: { contains: stamp } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});
