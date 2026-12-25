import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { Prisma } from "@prisma/client";
import { assignDisposableDatabase } from "./disposableDatabase.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");
assignDisposableDatabase();
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";

const database = new URL(testDatabaseUrl);
console.log(
  `disposable database ${decodeURIComponent(database.pathname.replace(/^\//, ""))} @ ${database.hostname}:${database.port || "5432"}`,
);

test("moving a sale line onto a GRID voucher that already has receipts, returns, or another warehouse", async (t) => {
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
  const stamp = `scust-edge-${Date.now()}`;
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

  function fixed(value: Prisma.Decimal | string | number | null | undefined): string {
    return new Prisma.Decimal(value ?? 0).toFixed(2);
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

  async function voucher(id: string) {
    const row = await prisma.saleTransaction.findUnique({ where: { id } });
    if (!row) return null;
    return {
      totalAmount: fixed(row.totalAmount),
      receivedAmount: fixed(row.receivedAmount),
      returnCredit: fixed(row.returnCredit),
      locationId: row.locationId,
    };
  }

  async function journalFingerprint(sourceType: string, sourceId: string) {
    const entry = await prisma.journalEntry.findUnique({
      where: { sourceType_sourceId: { sourceType, sourceId } },
      include: { lines: { orderBy: { sortOrder: "asc" } } },
    });
    if (!entry) return null;
    return {
      id: entry.id,
      memo: entry.memo,
      entryDate: entry.entryDate.toISOString().slice(0, 10),
      lines: entry.lines.map((line) => ({
        id: line.id,
        accountId: line.accountId,
        debit: fixed(line.debit),
        credit: fixed(line.credit),
      })),
    };
  }

  async function saleCredit(sourceId: string): Promise<string> {
    const ar = await prisma.account.findUniqueOrThrow({ where: { systemRole: "AR" } });
    const entry = await journalFingerprint("SALE", sourceId);
    assert.ok(entry, `missing sale journal ${sourceId}`);
    return entry.lines
      .filter((line) => line.accountId === ar.id)
      .reduce((sum, line) => sum.add(line.debit), new Prisma.Decimal(0))
      .toFixed(2);
  }

  async function ledgerRow(sourceType: string, sourceId: string) {
    const row = await prisma.stockLedgerEntry.findUnique({
      where: { sourceType_sourceId: { sourceType, sourceId } },
    });
    assert.ok(row, `missing stock ledger ${sourceType}:${sourceId}`);
    return { id: row.id, qty: row.qtyBase.toFixed(6), locationId: row.locationId };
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
    const warehouseA = await prisma.inventoryLocation.findUniqueOrThrow({ where: { code: "WH01" } });
    const warehouseB = await prisma.inventoryLocation.findUniqueOrThrow({ where: { code: "WH02" } });

    async function makeItem(label: string) {
      const created = await call("/api/items", token, {
        name: `${stamp}-${label}`,
        units: [{ code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" }],
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const itemId = String(created.body.id);
      itemIds.push(itemId);
      return { itemId, unitId: String((created.body.units as Array<{ id: string }>)[0]!.id) };
    }

    let stockSequence = 1;
    async function postLine(
      item: { itemId: string; unitId: string },
      customerId: string,
      date: string,
      quantity: string,
      locationId: string,
    ) {
      const stocked = await call("/api/purchases/lines", token, {
        supplierId: supplier.id,
        purchaseDate: "2026-01-01",
        sequence: stockSequence,
        itemId: item.itemId,
        unitId: item.unitId,
        quantity,
        unitPrice: "10",
        discountPercent: "0",
        locationId,
        entrySource: "GRID",
      });
      stockSequence += 1;
      assert.equal(stocked.status, 201, JSON.stringify(stocked.body));
      purchaseIds.push(String(stocked.body.transactionId));
      const response = await call("/api/sales/lines", token, {
        customerId,
        saleDate: date,
        sequence: 1,
        itemId: item.itemId,
        unitId: item.unitId,
        quantity,
        unitPrice: "10",
        discountPercent: "0",
        locationId,
        entrySource: "GRID",
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      const transactionId = String(response.body.transactionId);
      trackedSourceIds.push(transactionId);
      return { lineId: String(response.body.id), transactionId };
    }

    async function pay(transactionId: string, date: string, amount: string) {
      const response = await call(`/api/sales/transactions/${transactionId}/payments`, token, {
        paymentDate: date,
        amount,
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      const paymentId = String(response.body.id);
      trackedSourceIds.push(paymentId);
      return paymentId;
    }

    async function purchaseReturn(transactionId: string, lineId: string, date: string, locationId: string) {
      const response = await call("/api/returns/sales", token, {
        saleId: transactionId,
        returnDate: date,
        reason: `${stamp} return`,
        locationId,
        lines: [{ sourceLineId: lineId, quantity: "1" }],
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      const returnId = String(response.body.id);
      trackedSourceIds.push(returnId);
      const lines = (response.body.lines as Array<{ id: string }>) ?? [];
      return { returnId, returnLineIds: lines.map((line) => line.id) };
    }

    async function patchSupplier(lineId: string, customerId: string, date: string, quantity: string, unitId: string) {
      return call(
        `/api/sales/lines/${lineId}`,
        token,
        {
          customerId,
          saleDate: date,
          sequence: 1,
          quantity,
          unitPrice: "10",
          discountPercent: "0",
          unitId,
        },
        "PATCH",
      );
    }

    async function moveLine(lineId: string, customerId: string, date: string, quantity: string, unitId: string) {
      const response = await patchSupplier(lineId, customerId, date, quantity, unitId);
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.equal(String(response.body.id), lineId);
      return String(response.body.transactionId);
    }

    async function accountSnapshot(input: {
      sourceTransactionId: string;
      targetTransactionId: string;
      sourceLineId: string;
      siblingLineId: string | null;
      paymentId: string | null;
      returnId: string | null;
      returnLineId: string | null;
    }) {
      const sourceLine = await prisma.saleLine.findUniqueOrThrow({
        where: { id: input.sourceLineId },
        select: { transactionId: true, transaction: { select: { customerId: true } } },
      });
      const siblingLine = input.siblingLineId
        ? await prisma.saleLine.findUniqueOrThrow({
            where: { id: input.siblingLineId },
            select: { transactionId: true },
          })
        : null;
      return {
        source: await voucher(input.sourceTransactionId),
        target: await voucher(input.targetTransactionId),
        payableA: (await receivable(customerA.id)).toFixed(2),
        payableB: (await receivable(customerB.id)).toFixed(2),
        sourcePurchase: await journalFingerprint("SALE", input.sourceTransactionId),
        targetPurchase: await journalFingerprint("SALE", input.targetTransactionId),
        payment: input.paymentId ? await journalFingerprint("SALE_PAYMENT", input.paymentId) : null,
        purchaseReturn: input.returnId ? await journalFingerprint("SALES_RETURN", input.returnId) : null,
        ledger: await ledgerRow("SALE_LINE", input.sourceLineId),
        siblingLedger: input.siblingLineId ? await ledgerRow("SALE_LINE", input.siblingLineId) : null,
        returnLedger: input.returnLineId ? await ledgerRow("SALES_RETURN", input.returnLineId) : null,
        sourceCustomerId: sourceLine.transaction.customerId,
        sourceLineTransactionId: sourceLine.transactionId,
        siblingTransactionId: siblingLine?.transactionId ?? null,
      };
    }

    async function scenario(input: {
      label: string;
      date: string;
      payTarget: boolean;
      returnTarget: boolean;
      sourceLocationId: string;
      targetLocationId: string;
    }) {
      const item = await makeItem(input.label);
      const target = await postLine(item, customerB.id, input.date, "4", input.targetLocationId);
      const source = await postLine(item, customerA.id, input.date, "2", input.sourceLocationId);
      let paymentId: string | null = null;
      let returnLineIds: string[] = [];
      if (input.payTarget) paymentId = await pay(target.transactionId, input.date, "15");
      if (input.returnTarget) {
        const created = await purchaseReturn(target.transactionId, target.lineId, input.date, input.targetLocationId);
        returnLineIds = created.returnLineIds;
      }

      const line = await prisma.saleLine.findUniqueOrThrow({ where: { id: source.lineId } });
      const lineAmount = line.lineAmount;
      const targetBefore = await voucher(target.transactionId);
      const sourceBefore = await voucher(source.transactionId);
      assert.ok(targetBefore);
      assert.ok(sourceBefore);
      const receivableABefore = await receivable(customerA.id);
      const receivableBBefore = await receivable(customerB.id);
      const paymentBefore = paymentId ? await journalFingerprint("SALE_PAYMENT", paymentId) : null;
      const returnBefore = returnLineIds.length
        ? await journalFingerprint(
            "SALES_RETURN",
            String(
              (
                await prisma.salesReturnLine.findUniqueOrThrow({
                  where: { id: returnLineIds[0] },
                  select: { returnId: true },
                })
              ).returnId,
            ),
          )
        : null;
      const purchaseBefore = await journalFingerprint("SALE", target.transactionId);
      const ledgerBefore = await ledgerRow("SALE_LINE", source.lineId);
      const returnLedgersBefore = [];
      for (const returnLineId of returnLineIds) {
        returnLedgersBefore.push(await ledgerRow("SALES_RETURN", returnLineId));
      }
      const transfersBefore = await prisma.stockTransferLine.count({ where: { itemId: item.itemId } });

      const landedOn = await moveLine(source.lineId, customerB.id, input.date, "2", item.unitId);
      assert.equal(landedOn, target.transactionId);

      const targetAfter = await voucher(target.transactionId);
      const sourceAfter = await voucher(source.transactionId);
      assert.ok(targetAfter);
      assert.equal(sourceAfter, null);
      assert.equal(
        targetAfter.totalAmount,
        new Prisma.Decimal(targetBefore.totalAmount).add(lineAmount).toFixed(2),
        `${input.label}: target totalAmount`,
      );
      assert.equal(targetAfter.receivedAmount, targetBefore.receivedAmount, `${input.label}: target receivedAmount`);
      assert.equal(targetAfter.returnCredit, targetBefore.returnCredit, `${input.label}: target returnCredit`);
      if (input.payTarget) assert.equal(targetAfter.receivedAmount, "15.00");
      if (input.returnTarget) assert.notEqual(targetAfter.returnCredit, "0.00");
      if (!input.payTarget) assert.equal(targetAfter.receivedAmount, "0.00");
      if (!input.returnTarget) assert.equal(targetAfter.returnCredit, "0.00");

      assert.equal(
        (await receivable(customerA.id)).toFixed(2),
        receivableABefore.sub(lineAmount).toFixed(2),
        `${input.label}: customer A receivable`,
      );
      assert.equal(
        (await receivable(customerB.id)).toFixed(2),
        receivableBBefore.add(lineAmount).toFixed(2),
        `${input.label}: customer B receivable`,
      );

      assert.equal(await prisma.journalEntry.count({ where: { sourceType: "SALE", sourceId: source.transactionId } }), 0);
      const purchaseAfter = await journalFingerprint("SALE", target.transactionId);
      assert.ok(purchaseBefore);
      assert.ok(purchaseAfter);
      assert.equal(purchaseAfter.id, purchaseBefore.id, `${input.label}: sale journal replaced instead of updated`);
      assert.equal(await saleCredit(target.transactionId), targetAfter.totalAmount, `${input.label}: sale journal credit`);

      const paymentAfter = paymentId ? await journalFingerprint("SALE_PAYMENT", paymentId) : null;
      assert.deepEqual(paymentAfter, paymentBefore, `${input.label}: payment journal changed`);
      const returnAfter = returnLineIds.length
        ? await journalFingerprint(
            "SALES_RETURN",
            String(
              (
                await prisma.salesReturnLine.findUniqueOrThrow({
                  where: { id: returnLineIds[0] },
                  select: { returnId: true },
                })
              ).returnId,
            ),
          )
        : null;
      assert.deepEqual(returnAfter, returnBefore, `${input.label}: return journal changed`);

      const ledgerAfter = await ledgerRow("SALE_LINE", source.lineId);
      assert.equal(ledgerAfter.id, ledgerBefore.id, `${input.label}: stock ledger id`);
      assert.equal(ledgerAfter.qty, ledgerBefore.qty, `${input.label}: stock quantity`);
      assert.equal(
        ledgerAfter.locationId,
        ledgerBefore.locationId,
        `${input.label}: stock location changed from ${ledgerBefore.locationId} to ${ledgerAfter.locationId} without a warehouse transfer`,
      );
      for (let i = 0; i < returnLedgersBefore.length; i += 1) {
        const after = await ledgerRow("SALES_RETURN", returnLineIds[i]!);
        assert.deepEqual(after, returnLedgersBefore[i], `${input.label}: return stock ledger`);
      }
      assert.equal(await prisma.stockTransferLine.count({ where: { itemId: item.itemId } }), transfersBefore);
    }

    await t.test("target GRID voucher already has a payment", async () => {
      await scenario({
        label: "payment",
        date: "2026-08-01",
        payTarget: true,
        returnTarget: false,
        sourceLocationId: warehouseA.id,
        targetLocationId: warehouseA.id,
      });
    });

    await t.test("target GRID voucher already has a purchase return", async () => {
      await scenario({
        label: "return",
        date: "2026-08-02",
        payTarget: false,
        returnTarget: true,
        sourceLocationId: warehouseA.id,
        targetLocationId: warehouseA.id,
      });
    });

    await t.test("target GRID voucher already has a payment and a purchase return", async () => {
      await scenario({
        label: "payment-and-return",
        date: "2026-08-03",
        payTarget: true,
        returnTarget: true,
        sourceLocationId: warehouseA.id,
        targetLocationId: warehouseA.id,
      });
    });

    async function rejectDifferentWarehouse(input: { label: string; date: string; withSibling: boolean }) {
      const item = await makeItem(input.label);
      const siblingItem = input.withSibling ? await makeItem(`${input.label}-sibling`) : null;
      const target = await postLine(item, customerB.id, input.date, "4", warehouseB.id);
      const source = await postLine(item, customerA.id, input.date, "2", warehouseA.id);
      const sibling = siblingItem ? await postLine(siblingItem, customerA.id, input.date, "1", warehouseA.id) : null;
      if (sibling) assert.equal(sibling.transactionId, source.transactionId);
      const paymentId = await pay(target.transactionId, input.date, "15");
      const createdReturn = await purchaseReturn(target.transactionId, target.lineId, input.date, warehouseB.id);
      const transfersBefore = await prisma.stockTransferLine.count({ where: { itemId: item.itemId } });
      const before = await accountSnapshot({
        sourceTransactionId: source.transactionId,
        targetTransactionId: target.transactionId,
        sourceLineId: source.lineId,
        siblingLineId: sibling?.lineId ?? null,
        paymentId,
        returnId: createdReturn.returnId,
        returnLineId: createdReturn.returnLineIds[0] ?? null,
      });
      assert.equal(before.ledger.locationId, warehouseA.id);
      assert.equal(before.source?.locationId, warehouseA.id);
      assert.equal(before.target?.locationId, warehouseB.id);

      const rejected = await patchSupplier(source.lineId, customerB.id, input.date, "2", item.unitId);
      assert.equal(rejected.status, 409, JSON.stringify(rejected.body));
      assert.equal(rejected.body.error, "ဂိုဒေါင်မတူလို့ ဝယ်သူ/ဖောက်သည် မပြောင်းနိုင်ပါ");

      const after = await accountSnapshot({
        sourceTransactionId: source.transactionId,
        targetTransactionId: target.transactionId,
        sourceLineId: source.lineId,
        siblingLineId: sibling?.lineId ?? null,
        paymentId,
        returnId: createdReturn.returnId,
        returnLineId: createdReturn.returnLineIds[0] ?? null,
      });
      assert.deepEqual(after, before, `${input.label}: rejected customer change altered records`);
      assert.equal(after.source?.totalAmount, before.source?.totalAmount);
      assert.equal(after.target?.totalAmount, before.target?.totalAmount);
      assert.equal(after.payableA, before.payableA);
      assert.equal(after.payableB, before.payableB);
      assert.deepEqual(after.sourcePurchase, before.sourcePurchase);
      assert.deepEqual(after.targetPurchase, before.targetPurchase);
      assert.deepEqual(after.payment, before.payment);
      assert.deepEqual(after.purchaseReturn, before.purchaseReturn);
      assert.equal(after.ledger.id, before.ledger.id);
      assert.equal(after.ledger.qty, before.ledger.qty);
      assert.equal(after.ledger.locationId, before.ledger.locationId);
      assert.equal(after.sourceCustomerId, customerA.id);
      assert.equal(after.sourceLineTransactionId, source.transactionId);
      if (sibling) assert.equal(after.siblingTransactionId, source.transactionId);
      assert.equal(await prisma.stockTransferLine.count({ where: { itemId: item.itemId } }), transfersBefore);
    }

    await t.test("different warehouses reject a sole source line", async () => {
      await rejectDifferentWarehouse({ label: "warehouse-sole", date: "2026-08-04", withSibling: false });
    });

    await t.test("different warehouses reject a source line that has a sibling", async () => {
      await rejectDifferentWarehouse({ label: "warehouse-sibling", date: "2026-08-05", withSibling: true });
    });

    await t.test("same warehouse customer change leaves the sibling on the source voucher", async () => {
      const date = "2026-08-06";
      const item = await makeItem("same-warehouse");
      const siblingItem = await makeItem("same-warehouse-sibling");
      const target = await postLine(item, customerB.id, date, "4", warehouseA.id);
      const source = await postLine(item, customerA.id, date, "2", warehouseA.id);
      const sibling = await postLine(siblingItem, customerA.id, date, "1", warehouseA.id);
      assert.equal(sibling.transactionId, source.transactionId);
      const receivableABefore = await receivable(customerA.id);
      const receivableBBefore = await receivable(customerB.id);
      const ledgerBefore = await ledgerRow("SALE_LINE", source.lineId);
      const siblingLedgerBefore = await ledgerRow("SALE_LINE", sibling.lineId);

      const landedOn = await moveLine(source.lineId, customerB.id, date, "2", item.unitId);
      assert.equal(landedOn, target.transactionId);

      const sourceAfter = await voucher(source.transactionId);
      const targetAfter = await voucher(target.transactionId);
      assert.ok(sourceAfter);
      assert.ok(targetAfter);
      assert.equal(sourceAfter.totalAmount, "10.00");
      assert.equal(sourceAfter.receivedAmount, "0.00");
      assert.equal(sourceAfter.returnCredit, "0.00");
      assert.equal(sourceAfter.locationId, warehouseA.id);
      assert.equal(targetAfter.totalAmount, "60.00");
      assert.equal(targetAfter.locationId, warehouseA.id);
      const siblingLine = await prisma.saleLine.findUniqueOrThrow({
        where: { id: sibling.lineId },
        select: { transactionId: true },
      });
      assert.equal(siblingLine.transactionId, source.transactionId);
      assert.equal((await receivable(customerA.id)).toFixed(2), receivableABefore.sub(20).toFixed(2));
      assert.equal((await receivable(customerB.id)).toFixed(2), receivableBBefore.add(20).toFixed(2));
      assert.equal(await saleCredit(source.transactionId), "10.00");
      assert.equal(await saleCredit(target.transactionId), "60.00");
      const ledgerAfter = await ledgerRow("SALE_LINE", source.lineId);
      const siblingLedgerAfter = await ledgerRow("SALE_LINE", sibling.lineId);
      assert.equal(ledgerAfter.id, ledgerBefore.id);
      assert.equal(ledgerAfter.qty, ledgerBefore.qty);
      assert.equal(ledgerAfter.locationId, warehouseA.id);
      assert.deepEqual(siblingLedgerAfter, siblingLedgerBefore);
    });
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
