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

test("moving a sale line to another date or sequence deletes an empty source voucher", async () => {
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
  const stamp = `sdate-${Date.now()}`;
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

  async function receivable(customerId: string): Promise<Prisma.Decimal> {
    const grouped = await prisma.saleTransaction.aggregate({
      where: { customerId },
      _sum: { totalAmount: true, receivedAmount: true, returnCredit: true },
    });
    return new Prisma.Decimal(grouped._sum.totalAmount ?? 0)
      .sub(grouped._sum.receivedAmount ?? 0)
      .sub(grouped._sum.returnCredit ?? 0);
  }

  async function fifoTotals(itemId: string) {
    const layers = await prisma.inventoryCostLayer.findMany({ where: { itemId } });
    return {
      qty: layers.reduce((sum, row) => sum.add(row.qtyRemaining), new Prisma.Decimal(0)).toFixed(6),
      cost: layers.reduce((sum, row) => sum.add(row.costRemaining), new Prisma.Decimal(0)).toFixed(2),
    };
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
    const customer = await prisma.customer.create({ data: { name: `${stamp}-alpha` } });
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

    async function postLine(date: string, quantity: string, sequence = 1) {
      const response = await call("/api/sales/lines", token, {
        customerId: customer.id,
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

    async function moveLine(lineId: string, date: string, quantity: string, sequence = 1) {
      return call(
        `/api/sales/lines/${lineId}`,
        token,
        { quantity, unitPrice: "10", discountPercent: "0", unitId, saleDate: date, sequence },
        "PATCH",
      );
    }

    const sole = await postLine("2026-08-01", "10");
    const soleLedger = await prisma.stockLedgerEntry.findMany({
      where: { sourceType: "SALE_LINE", sourceId: sole.lineId },
    });
    assert.equal(soleLedger.length, 1);
    const fifoBeforeDate = await fifoTotals(itemId);
    const receivableBeforeDate = await receivable(customer.id);
    const arBeforeDate = await arNet();
    const dateMoved = await moveLine(sole.lineId, "2026-08-02", "10");
    assert.equal(dateMoved.status, 200, JSON.stringify(dateMoved.body));
    const dateMovedTxId = String(dateMoved.body.transactionId);
    assert.notEqual(dateMovedTxId, sole.transactionId);
    trackedSourceIds.push(dateMovedTxId);
    assert.equal(await prisma.saleTransaction.count({ where: { id: sole.transactionId } }), 0);
    assert.equal(await prisma.journalEntry.count({ where: { sourceType: "SALE", sourceId: sole.transactionId } }), 0);
    const dateMovedTx = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: dateMovedTxId } });
    assert.equal(dateMovedTx.saleDate.toISOString().slice(0, 10), "2026-08-02");
    assert.equal(dateMovedTx.totalAmount.toFixed(2), "100.00");
    assert.equal((await receivable(customer.id)).toFixed(2), receivableBeforeDate.toFixed(2));
    assert.equal((await arNet()).toFixed(2), arBeforeDate.toFixed(2));
    const dateMovedJournal = await prisma.journalEntry.findUniqueOrThrow({
      where: { sourceType_sourceId: { sourceType: "SALE", sourceId: dateMovedTxId } },
    });
    assert.ok(dateMovedJournal);
    const oldDateList = await call("/api/sales/transactions?from=2026-08-01&to=2026-08-01", token, undefined, "GET");
    assert.equal(oldDateList.status, 200, JSON.stringify(oldDateList.body));
    const oldDateRows = oldDateList.body as unknown as Array<{ id: string; totalAmount: string }>;
    assert.equal(oldDateRows.some((row) => row.id === sole.transactionId), false);
    const soleLedgerAfter = await prisma.stockLedgerEntry.findMany({
      where: { sourceType: "SALE_LINE", sourceId: sole.lineId },
    });
    assert.equal(soleLedgerAfter.length, 1);
    assert.equal(soleLedgerAfter[0]!.id, soleLedger[0]!.id);
    assert.equal(soleLedgerAfter[0]!.qtyBase.toFixed(6), soleLedger[0]!.qtyBase.toFixed(6));
    assert.deepEqual(await fifoTotals(itemId), fifoBeforeDate);

    const seqSole = await postLine("2026-08-03", "4");
    const seqLedger = await prisma.stockLedgerEntry.findMany({
      where: { sourceType: "SALE_LINE", sourceId: seqSole.lineId },
    });
    const fifoBeforeSeq = await fifoTotals(itemId);
    const seqMoved = await moveLine(seqSole.lineId, "2026-08-03", "4", 2);
    assert.equal(seqMoved.status, 200, JSON.stringify(seqMoved.body));
    const seqMovedTxId = String(seqMoved.body.transactionId);
    assert.notEqual(seqMovedTxId, seqSole.transactionId);
    trackedSourceIds.push(seqMovedTxId);
    assert.equal(await prisma.saleTransaction.count({ where: { id: seqSole.transactionId } }), 0);
    assert.equal(await prisma.journalEntry.count({ where: { sourceType: "SALE", sourceId: seqSole.transactionId } }), 0);
    const seqMovedTx = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: seqMovedTxId } });
    assert.equal(seqMovedTx.sequence, 2);
    assert.equal(seqMovedTx.totalAmount.toFixed(2), "40.00");
    const seqLedgerAfter = await prisma.stockLedgerEntry.findMany({
      where: { sourceType: "SALE_LINE", sourceId: seqSole.lineId },
    });
    assert.equal(seqLedgerAfter.length, 1);
    assert.equal(seqLedgerAfter[0]!.id, seqLedger[0]!.id);
    assert.equal(seqLedgerAfter[0]!.qtyBase.toFixed(6), seqLedger[0]!.qtyBase.toFixed(6));
    assert.deepEqual(await fifoTotals(itemId), fifoBeforeSeq);

    const siblingHost = await postLine("2026-08-04", "6");
    const siblingLine = await postLine("2026-08-04", "2");
    assert.equal(siblingLine.transactionId, siblingHost.transactionId);
    const siblingMoved = await moveLine(siblingHost.lineId, "2026-08-05", "6");
    assert.equal(siblingMoved.status, 200, JSON.stringify(siblingMoved.body));
    trackedSourceIds.push(String(siblingMoved.body.transactionId));
    const kept = await prisma.saleTransaction.findUniqueOrThrow({
      where: { id: siblingHost.transactionId },
      include: { lines: true },
    });
    assert.equal(kept.lines.length, 1);
    assert.equal(kept.lines[0]!.id, siblingLine.lineId);
    assert.equal(kept.totalAmount.toFixed(2), "20.00");
    assert.equal(await prisma.journalEntry.count({ where: { sourceType: "SALE", sourceId: siblingHost.transactionId } }), 1);

    const paid = await postLine("2026-08-06", "8");
    const payment = await call(`/api/sales/transactions/${paid.transactionId}/payments`, token, {
      paymentDate: "2026-08-06",
      amount: "20",
    });
    assert.equal(payment.status, 201, JSON.stringify(payment.body));
    trackedSourceIds.push(String(payment.body.id));
    const paidMoved = await moveLine(paid.lineId, "2026-08-07", "8");
    assert.equal(paidMoved.status, 200, JSON.stringify(paidMoved.body));
    trackedSourceIds.push(String(paidMoved.body.transactionId));
    const paidAfter = await prisma.saleTransaction.findUniqueOrThrow({
      where: { id: paid.transactionId },
      include: { payments: true, lines: true },
    });
    assert.equal(paidAfter.lines.length, 0);
    assert.equal(paidAfter.payments.length, 1);
    assert.equal(paidAfter.payments[0]!.amount.toFixed(2), "20.00");
    assert.equal(paidAfter.totalAmount.toFixed(2), "0.00");

    const returned = await postLine("2026-08-08", "6");
    const saleReturn = await call("/api/returns/sales", token, {
      saleId: returned.transactionId,
      returnDate: "2026-08-09",
      reason: `${stamp} return`,
      locationId: location.id,
      lines: [{ sourceLineId: returned.lineId, quantity: "1" }],
    });
    assert.equal(saleReturn.status, 201, JSON.stringify(saleReturn.body));
    trackedSourceIds.push(String(saleReturn.body.id));
    const returnMoved = await moveLine(returned.lineId, "2026-08-08", "6", 2);
    assert.equal(returnMoved.status, 200, JSON.stringify(returnMoved.body));
    trackedSourceIds.push(String(returnMoved.body.transactionId));
    const returnedAfter = await prisma.saleTransaction.findUniqueOrThrow({
      where: { id: returned.transactionId },
      include: { returns: true, lines: true },
    });
    assert.equal(returnedAfter.lines.length, 0);
    assert.equal(returnedAfter.returns.length, 1);
    assert.equal(returnedAfter.returns[0]!.id, String(saleReturn.body.id));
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
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});
