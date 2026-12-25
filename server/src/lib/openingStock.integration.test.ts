import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { Prisma } from "@prisma/client";
import { assignDisposableDatabase } from "./disposableDatabase.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

const EVIDENCE = ["line-1796332700979", "line-1796334079803", "wf-1796332757944", "wf-1796334133051"];

function day(iso: string): Date {
  return new Date(`${iso}T12:00:00.000Z`);
}

function fixed(value: Prisma.Decimal | string | number | null | undefined, places = 2): string {
  return new Prisma.Decimal(value ?? 0).toDecimalPlaces(places).toFixed(places);
}

type Client = typeof import("./prisma.js").prisma;
type Item = { id: string; units: { id: string }[] };
type Bag = {
  itemIds: string[];
  purchaseIds: string[];
  saleIds: string[];
  salePaymentIds: string[];
  purchasePaymentIds: string[];
  salesReturnIds: string[];
  purchaseReturnIds: string[];
  adjustmentIds: string[];
  openingIds: string[];
  manualSourceIds: string[];
  supplierId?: string;
  customerId?: string;
  userId?: string;
};

function bag(): Bag {
  return {
    itemIds: [],
    purchaseIds: [],
    saleIds: [],
    salePaymentIds: [],
    purchasePaymentIds: [],
    salesReturnIds: [],
    purchaseReturnIds: [],
    adjustmentIds: [],
    openingIds: [],
    manualSourceIds: [],
  };
}

test(
  "opening stock create, update, and delete keep FIFO allocations and journals in one transaction",
  { timeout: 180_000 },
  async () => {
    assignDisposableDatabase();
    process.env.JWT_SECRET = process.env.JWT_SECRET || "opening-journal-secret";
    const { prisma } = await import("./prisma.js");
    const accounting = await import("./accounting.js");
    const { replayItems } = await import("./fifo.js");
    const { ensureInventoryLocations } = await import("./inventory.js");
    const { recordPurchasePayment } = await import("../routes/purchases.js");
    const {
      syncPurchaseLineToLedger,
      syncPurchaseReturnLineToLedger,
      syncSaleLineToLedger,
      syncSalesReturnLineToLedger,
      syncStockAdjustmentToLedger,
    } = await import("./stockLedger.js");
    const openingRoutes = (await import("../routes/openingStock.js")).default;
    await accounting.ensureChartOfAccounts();
    await ensureInventoryLocations();

    const evidenceBefore = await evidenceFingerprint(prisma);
    const app = express();
    app.use(express.json());
    app.use("/api/opening-stock", openingRoutes);
    const server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      await postedDocumentsStayWithAllocations();
      await insufficientStockRollsBack();
      await journalSyncFailureRollsBack();
      await purchaseReturnConsumesItsPurchaseLayer();
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
      assert.equal(await evidenceFingerprint(prisma), evidenceBefore, "prior evidence layers changed");
    }

    async function postedDocumentsStayWithAllocations() {
      const owned = bag();
      const stamp = `osj-${Date.now()}-keep`;
      try {
        const actor = await signIn(owned, stamp);
        const supplierId = await party(owned, "supplier", stamp);
        const customerId = await party(owned, "customer", stamp);
        const itemA = await makeItem(owned, `${stamp}-a`);
        const itemB = await makeItem(owned, `${stamp}-b`);
        const itemC = await makeItem(owned, `${stamp}-c`);
        const itemU = await makeItem(owned, `${stamp}-u`);
        const purchaseA = await makePurchase(owned, supplierId, itemA, "10", "10", "100", 1);
        const purchaseB = await makePurchase(owned, supplierId, itemB, "4", "6", "24", 2);
        const purchaseC = await makePurchase(owned, supplierId, itemC, "4", "5", "20", 3);
        const purchaseU = await makePurchase(owned, supplierId, itemU, "3", "7", "21", 4);
        const adjustment = await prisma.stockAdjustment.create({
          data: {
            itemId: itemA.id,
            unitId: itemA.units[0]!.id,
            locationId: "loc_main",
            adjustmentDate: day("2026-11-03"),
            adjustmentType: "MANUAL_MINUS",
            quantity: "1",
            qtyBaseSigned: "-1",
            note: `${stamp} loss`,
          },
        });
        owned.adjustmentIds.push(adjustment.id);
        await syncStockAdjustmentToLedger(adjustment.id);
        await prisma.$transaction((tx) => replayItems(tx, [itemA.id]));
        await accounting.syncAdjustmentJournal(adjustment.id);

        const multi = await makeSale(owned, customerId, day("2026-11-04"), 1, "40", [
          line(itemA, "20", 0),
          line(itemC, "20", 1),
        ]);
        const saleB = await makeSale(owned, customerId, day("2026-11-04"), 2, "20", [line(itemB, "20", 0)]);
        const saleU = await makeSale(owned, customerId, day("2026-11-04"), 3, "20", [line(itemU, "20", 0)]);
        const salePayment = await prisma.salePayment.create({
          data: {
            transactionId: saleU.id,
            paymentDate: day("2026-11-04"),
            amount: "5.00",
            note: stamp,
            moneyAccountId: await (await import("./shopSettings.js")).defaultCashMoneyAccountId(),
          },
        });
        owned.salePaymentIds.push(salePayment.id);
        await accounting.syncSalePayment(salePayment.id);
        const purchasePayment = await recordPurchasePayment({
          transactionId: purchaseU.id,
          paymentDate: day("2026-11-02"),
          amount: new Prisma.Decimal("5.00"),
          note: stamp,
          moneyAccountId: null,
        });
        owned.purchasePaymentIds.push(purchasePayment.id);

        const cash = await prisma.account.findUniqueOrThrow({ where: { systemRole: "CASH" }, select: { id: true } });
        const equity = await prisma.account.findUniqueOrThrow({ where: { systemRole: "EQUITY" }, select: { id: true } });
        await accounting.createManualJournal({
          entryDate: "2026-11-01",
          memo: `${stamp} manual`,
          lines: [
            { accountId: cash.id, debit: "3.00" },
            { accountId: equity.id, credit: "3.00" },
          ],
        });
        const manual = await prisma.journalEntry.findFirstOrThrow({
          where: { sourceType: "MANUAL", memo: `${stamp} manual` },
          select: { sourceId: true },
        });
        owned.manualSourceIds.push(manual.sourceId!);

        const aLine = multi.lines.find((row) => row.itemId === itemA.id)!;
        const cLine = multi.lines.find((row) => row.itemId === itemC.id)!;
        const bLine = saleB.lines[0]!;
        const itemCLedger = [
          ["PURCHASE_LINE", purchaseC.lines[0]!.id, "4.000000"],
          ["SALE_LINE", cLine.id, "-1.000000"],
        ];
        assert.equal(await inventory("SALE", multi.id, "credit"), "15.00", "sale before opening");
        assert.equal(await alloc("SALE_LINE", [aLine.id]), "10.00");
        assert.equal(await alloc("SALE_LINE", [cLine.id]), "5.00");
        assert.equal(await inventory("ADJUSTMENT", adjustment.id, "credit"), "10.00");
        assert.equal(await inventory("SALE", saleB.id, "credit"), "6.00");
        assert.equal(await inventory("SALE", saleU.id, "credit"), "7.00");

        const stable = await stableKeys();
        const counts = await untouchedCounts();
        const layersA = await layerKey(itemA.id);
        const layersB = await layerKey(itemB.id);
        const layersC = await layerKey(itemC.id);
        const multiJournal = await journalId("SALE", multi.id);

        const created = await call(actor.token, "POST", "/api/opening-stock", {
          voucherDate: "2026-11-01",
          locationId: "loc_main",
          note: `${stamp} opening`,
          lines: [{ itemId: itemA.id, unitId: itemA.units[0]!.id, quantity: "2", unitCost: "8" }],
        });
        assert.equal(created.status, 201, errorText(created.body));
        const openingId = String(created.body.id);
        owned.openingIds.push(openingId);
        const createdOpeningLine = await prisma.openingStockLine.findFirstOrThrow({
          where: { voucherId: openingId, itemId: itemA.id },
          select: { id: true },
        });
        assert.notEqual(await layerKey(itemA.id), layersA, "opening create replays the edited item");
        assert.equal(await layerKey(itemB.id), layersB, "item B layers stay through A's opening");
        assert.equal(await layerKey(itemC.id), layersC, "other line on the same sale is not replayed");
        assert.equal(await journalId("SALE", multi.id), multiJournal, "multi-item sale journal is updated in place");
        await assertJournal("SALE", multi.id, saleJournal("40.00", "13.00"), "multi sale after create");
        await assertJournal("OPENING_STOCK", openingId, openingJournal("16.00"), "opening after create");
        await assertJournal("ADJUSTMENT", adjustment.id, lossJournal("8.00"), "adjustment after create");
        await assertSale(multi.id, aLine.id, cLine.id, "8.00", "5.00", "13.00", "after create");
        await assertStockOut("ADJUSTMENT", adjustment.id, "8.00", "adjustment after create");
        assert.equal(await inventory("OPENING_STOCK", openingId, "debit"), "16.00");
        assert.equal(await inventory("SALE", saleB.id, "credit"), "6.00");
        assert.deepEqual(await stableKeys(), stable, "unrelated journals changed on create");
        assert.equal(await untouchedCounts(), counts);
        assert.deepEqual(await ledgerRows(itemA.id), [
          ["OPENING_LINE", createdOpeningLine.id, "2.000000"],
          ["PURCHASE_LINE", purchaseA.lines[0]!.id, "10.000000"],
          ["SALE_LINE", aLine.id, "-1.000000"],
          ["STOCK_ADJUSTMENT", adjustment.id, "-1.000000"],
        ], "item A ledger after create");
        assert.deepEqual(await ledgerRows(itemC.id), itemCLedger, "item C ledger after create");

        const salesReturn = await makeSalesReturn(owned, multi.id, aLine.id, itemA, "2026-11-05");
        const purchaseReturn = await makePurchaseReturn(owned, purchaseA.id, purchaseA.lines[0]!.id, itemA, "2026-11-06");
        await prisma.$transaction((tx) => replayItems(tx, [itemA.id]));
        await accounting.syncSalesReturnJournal(salesReturn.id);
        await accounting.syncPurchaseReturnJournal(purchaseReturn.id);
        await assertStockIn("SALES_RETURN", salesReturn.id, salesReturn.lines[0]!.id, "8.00", "sales return before cost edit");
        await assertJournal("SALES_RETURN", salesReturn.id, salesReturnJournal("8.00"), "sales return before cost edit");
        const purchaseReturnKey = await journalKey("PURCHASE_RETURN", purchaseReturn.id);
        await assertStockOut("PURCHASE_RETURN", purchaseReturn.id, "10.00", "purchase return before cost edit", purchaseReturn.lines[0]!.id);
        assert.equal(await layerKey(itemC.id), layersC);
        assert.equal(await layerKey(itemB.id), layersB);

        const raised = await call(actor.token, "PATCH", `/api/opening-stock/${openingId}`, {
          voucherDate: "2026-11-01",
          locationId: "loc_main",
          note: `${stamp} opening`,
          lines: [{ itemId: itemA.id, unitId: itemA.units[0]!.id, quantity: "2", unitCost: "10" }],
        });
        assert.equal(raised.status, 200, errorText(raised.body));
        const raisedOpeningLine = await prisma.openingStockLine.findFirstOrThrow({
          where: { voucherId: openingId, itemId: itemA.id },
          select: { id: true },
        });
        await assertSale(multi.id, aLine.id, cLine.id, "10.00", "5.00", "15.00", "after cost update");
        await assertStockOut("ADJUSTMENT", adjustment.id, "10.00", "adjustment after cost update");
        await assertStockIn("SALES_RETURN", salesReturn.id, salesReturn.lines[0]!.id, "10.00", "sales return after cost update");
        assert.equal(await inventory("OPENING_STOCK", openingId, "debit"), "20.00");
        await assertJournal("SALE", multi.id, saleJournal("40.00", "15.00"), "multi sale after cost update");
        await assertJournal("OPENING_STOCK", openingId, openingJournal("20.00"), "opening after cost update");
        await assertJournal("ADJUSTMENT", adjustment.id, lossJournal("10.00"), "adjustment after cost update");
        await assertJournal("SALES_RETURN", salesReturn.id, salesReturnJournal("10.00"), "sales return after cost update");
        assert.equal(await journalId("SALE", multi.id), multiJournal, "multi sale journal id stays through cost update");
        assert.equal(await journalKey("PURCHASE_RETURN", purchaseReturn.id), purchaseReturnKey);
        assert.equal(await layerKey(itemB.id), layersB, "cost edit on A does not rebuild B");
        assert.equal(await layerKey(itemC.id), layersC);
        assert.deepEqual(await stableKeys(), stable, "unrelated journals changed on cost update");
        assert.deepEqual(await layersOf(itemA.id), [
          { sourceType: "SALES_RETURN", sourceId: salesReturn.lines[0]!.id, qtyRemaining: "1.000000", costRemaining: "10.00" },
          { sourceType: "PURCHASE_LINE", sourceId: purchaseA.lines[0]!.id, qtyRemaining: "9.000000", costRemaining: "90.00" },
        ], "item A layers before swap");
        assert.deepEqual(await ledgerRows(itemA.id), [
          ["OPENING_LINE", raisedOpeningLine.id, "2.000000"],
          ["PURCHASE_LINE", purchaseA.lines[0]!.id, "10.000000"],
          ["PURCHASE_RETURN", purchaseReturn.lines[0]!.id, "-1.000000"],
          ["SALES_RETURN", salesReturn.lines[0]!.id, "1.000000"],
          ["SALE_LINE", aLine.id, "-1.000000"],
          ["STOCK_ADJUSTMENT", adjustment.id, "-1.000000"],
        ], "item A ledger before swap");
        assert.deepEqual(await ledgerRows(itemC.id), itemCLedger, "item C ledger after cost update");
        const layersAfterOpeningLeavesA = [
          { sourceType: "PURCHASE_LINE", sourceId: purchaseA.lines[0]!.id, qtyRemaining: "7.000000", costRemaining: "70.00" },
          { sourceType: "SALES_RETURN", sourceId: salesReturn.lines[0]!.id, qtyRemaining: "1.000000", costRemaining: "10.00" },
        ];
        const ledgerAfterOpeningLeavesA = [
          ["PURCHASE_LINE", purchaseA.lines[0]!.id, "10.000000"],
          ["PURCHASE_RETURN", purchaseReturn.lines[0]!.id, "-1.000000"],
          ["SALES_RETURN", salesReturn.lines[0]!.id, "1.000000"],
          ["SALE_LINE", aLine.id, "-1.000000"],
          ["STOCK_ADJUSTMENT", adjustment.id, "-1.000000"],
        ];

        const swapped = await call(actor.token, "PATCH", `/api/opening-stock/${openingId}`, {
          voucherDate: "2026-11-01",
          locationId: "loc_main",
          note: `${stamp} opening`,
          lines: [{ itemId: itemB.id, unitId: itemB.units[0]!.id, quantity: "2", unitCost: "4" }],
        });
        assert.equal(swapped.status, 200, errorText(swapped.body));
        await assertSale(multi.id, aLine.id, cLine.id, "10.00", "5.00", "15.00", "after item swap");
        assert.equal(await alloc("SALE_LINE", [bLine.id]), "4.00");
        assert.equal(await inventory("SALE", saleB.id, "credit"), "4.00", "item B sale follows the moved opening");
        await assertStockOut("ADJUSTMENT", adjustment.id, "10.00", "adjustment after item swap");
        await assertStockIn("SALES_RETURN", salesReturn.id, salesReturn.lines[0]!.id, "10.00", "sales return after item swap");
        assert.equal(await inventory("OPENING_STOCK", openingId, "debit"), "8.00");
        await assertJournal("SALE", multi.id, saleJournal("40.00", "15.00"), "multi sale after item swap");
        await assertJournal("SALE", saleB.id, saleJournal("20.00", "4.00"), "item B sale after item swap");
        await assertJournal("OPENING_STOCK", openingId, openingJournal("8.00"), "opening after item swap");
        await assertJournal("ADJUSTMENT", adjustment.id, lossJournal("10.00"), "adjustment after item swap");
        await assertJournal("SALES_RETURN", salesReturn.id, salesReturnJournal("10.00"), "sales return after item swap");
        assert.equal(await journalId("SALE", multi.id), multiJournal, "multi sale journal id stays through item swap");
        assert.equal(await journalKey("PURCHASE_RETURN", purchaseReturn.id), purchaseReturnKey);
        assert.notEqual(await layerKey(itemB.id), layersB, "new item is replayed");
        assert.equal(await layerKey(itemC.id), layersC);
        assert.deepEqual(await stableKeys(), stable, "unrelated journals changed on item swap");
        assert.equal(await prisma.openingStockLine.count({ where: { voucherId: openingId, itemId: itemA.id } }), 0);
        assert.equal(await prisma.openingStockLine.count({ where: { voucherId: openingId, itemId: itemB.id } }), 1);
        assert.deepEqual(await layersOf(itemA.id), layersAfterOpeningLeavesA, "item A layers after swap");
        assert.deepEqual(await ledgerRows(itemA.id), ledgerAfterOpeningLeavesA, "item A ledger after swap");
        assert.deepEqual(await ledgerRows(itemC.id), itemCLedger, "item C ledger after swap");

        const removed = await call(actor.token, "DELETE", `/api/opening-stock/${openingId}`);
        assert.equal(removed.status, 204, errorText(removed.body));
        assert.equal(await prisma.openingStockVoucher.count({ where: { id: openingId } }), 0);
        assert.equal(await journalKey("OPENING_STOCK", openingId), "missing");
        assert.equal(await prisma.journalEntry.count({ where: { sourceType: "OPENING_STOCK", sourceId: openingId } }), 0, "opening journal removed");
        await assertSale(multi.id, aLine.id, cLine.id, "10.00", "5.00", "15.00", "after delete");
        assert.equal(await alloc("SALE_LINE", [bLine.id]), "6.00");
        assert.equal(await inventory("SALE", saleB.id, "credit"), "6.00", "deleted opening restores B to its purchase cost");
        await assertStockOut("ADJUSTMENT", adjustment.id, "10.00", "adjustment after delete");
        await assertStockIn("SALES_RETURN", salesReturn.id, salesReturn.lines[0]!.id, "10.00", "sales return after delete");
        await assertStockOut("PURCHASE_RETURN", purchaseReturn.id, "10.00", "purchase return after delete", purchaseReturn.lines[0]!.id);
        await assertJournal("SALE", multi.id, saleJournal("40.00", "15.00"), "multi sale after delete");
        await assertJournal("SALE", saleB.id, saleJournal("20.00", "6.00"), "item B sale after delete");
        await assertJournal("ADJUSTMENT", adjustment.id, lossJournal("10.00"), "adjustment after delete");
        await assertJournal("SALES_RETURN", salesReturn.id, salesReturnJournal("10.00"), "sales return after delete");
        assert.equal(await journalId("SALE", multi.id), multiJournal, "multi sale journal id stays through delete");
        assert.equal(await journalKey("PURCHASE", purchaseA.id), stable.purchaseA);
        assert.equal(await journalKey("PURCHASE", purchaseB.id), stable.purchaseB);
        assert.equal(await journalKey("PURCHASE", purchaseC.id), stable.purchaseC);
        assert.equal(await layerKey(itemC.id), layersC);
        assert.equal(await layerKey(itemU.id), stable.layersU);
        assert.deepEqual(await stableKeys(), stable, "unrelated journals changed on delete");
        assert.equal(await untouchedCounts(), counts);
        assert.equal(await inventory("SALE", saleU.id, "credit"), "7.00");
        assert.deepEqual(await layersOf(itemA.id), layersAfterOpeningLeavesA, "item A layers after delete");
        assert.deepEqual(await ledgerRows(itemA.id), ledgerAfterOpeningLeavesA, "item A ledger after delete");
        assert.deepEqual(await ledgerRows(itemC.id), itemCLedger, "item C ledger after delete");
      } finally {
        await cleanup(owned);
      }

      async function stableKeys() {
        return {
          purchaseA: await journalKey("PURCHASE", purchaseIdsOf(owned)[0]!),
          purchaseB: await journalKey("PURCHASE", purchaseIdsOf(owned)[1]!),
          purchaseC: await journalKey("PURCHASE", purchaseIdsOf(owned)[2]!),
          purchaseU: await journalKey("PURCHASE", purchaseIdsOf(owned)[3]!),
          purchasePayment: await journalKey("PURCHASE_PAYMENT", owned.purchasePaymentIds[0]!),
          salePayment: await journalKey("SALE_PAYMENT", owned.salePaymentIds[0]!),
          manual: await journalKey("MANUAL", owned.manualSourceIds[0]!),
          saleU: await journalKey("SALE", owned.saleIds[2]!),
          layersU: await layerKey(owned.itemIds[3]!),
        };
      }
    }

    async function insufficientStockRollsBack() {
      const owned = bag();
      const stamp = `osj-${Date.now()}-short`;
      try {
        const actor = await signIn(owned, stamp);
        const customerId = await party(owned, "customer", stamp);
        const item = await makeItem(owned, `${stamp}-a`);
        const created = await call(actor.token, "POST", "/api/opening-stock", {
          voucherDate: "2026-11-15",
          locationId: "loc_main",
          note: `${stamp} opening`,
          lines: [{ itemId: item.id, unitId: item.units[0]!.id, quantity: "2", unitCost: "8" }],
        });
        assert.equal(created.status, 201, errorText(created.body));
        const openingId = String(created.body.id);
        owned.openingIds.push(openingId);
        const sale = await makeSale(owned, customerId, day("2026-11-16"), 1, "40", [line(item, "20", 0), line(item, "20", 1)]);
        assert.equal(await inventory("SALE", sale.id, "credit"), "16.00");
        const openingKey = await journalKey("OPENING_STOCK", openingId);
        const saleKey = await journalKey("SALE", sale.id);
        const layers = await layerKey(item.id);
        const allocationsBeforeDelete = await allocationFingerprint();

        const removed = await call(actor.token, "DELETE", `/api/opening-stock/${openingId}`);
        assert.equal(removed.status, 409, errorText(removed.body));
        assert.match(errorText(removed.body), /FIFO ကုန်လက်ကျန် မလုံလောက်ပါ/);
        const voucher = await prisma.openingStockVoucher.findUniqueOrThrow({
          where: { id: openingId },
          include: { lines: true },
        });
        assert.equal(fixed(voucher.totalAmount), "16.00");
        assert.equal(fixed(voucher.lines[0]!.quantity, 6), "2.000000");
        assert.equal(await journalKey("OPENING_STOCK", openingId), openingKey, "opening journal rolled back");
        assert.equal(await journalKey("SALE", sale.id), saleKey, "sale journal rolled back");
        assert.equal(await inventory("SALE", sale.id, "credit"), "16.00");
        assert.equal(await layerKey(item.id), layers, "FIFO layers rolled back");
        assert.deepEqual(await allocationFingerprint(), allocationsBeforeDelete, "delete rolled allocations back");
      } finally {
        await cleanup(owned);
      }
    }

    async function journalSyncFailureRollsBack() {
      const owned = bag();
      const stamp = `osj-${Date.now()}-sync`;
      try {
        const actor = await signIn(owned, stamp);
        const supplierId = await party(owned, "supplier", stamp);
        const customerId = await party(owned, "customer", stamp);
        const item = await makeItem(owned, `${stamp}-a`);
        const purchase = await makePurchase(owned, supplierId, item, "5", "10", "50", 1, "2026-11-21");
        const sale = await makeSale(owned, customerId, day("2026-11-22"), 1, "20", [line(item, "20", 0)]);
        assert.equal(await inventory("SALE", sale.id, "credit"), "10.00");
        const badReturn = await insertPurchaseReturn(owned, purchase.id, purchase.lines[0]!.id, item, "2026-11-23", "10.00", "4.00", "0.00");
        const layersBeforeCreate = await layerKey(item.id);
        const saleBeforeCreate = await journalKey("SALE", sale.id);
        const purchaseBeforeCreate = await journalKey("PURCHASE", purchase.id);
        const allocationsBeforeCreate = await allocationFingerprint();

        const created = await call(actor.token, "POST", "/api/opening-stock", {
          voucherDate: "2026-11-20",
          locationId: "loc_main",
          note: `${stamp} opening`,
          lines: [{ itemId: item.id, unitId: item.units[0]!.id, quantity: "2", unitCost: "8" }],
        });
        assert.equal(created.status, 409, errorText(created.body));
        assert.match(errorText(created.body), /ပေးရန်လျှော့ပမာဏ/);
        assert.equal(await prisma.openingStockVoucher.count({ where: { note: `${stamp} opening` } }), 0);
        assert.equal(await journalKey("SALE", sale.id), saleBeforeCreate, "create rolled the sale journal back");
        assert.equal(await journalKey("PURCHASE", purchase.id), purchaseBeforeCreate);
        assert.equal(await layerKey(item.id), layersBeforeCreate, "create rolled FIFO back");
        assert.equal(await inventory("SALE", sale.id, "credit"), "10.00");
        assert.equal(await prisma.journalEntry.count({ where: { sourceType: "PURCHASE_RETURN", sourceId: badReturn.id } }), 0);
        assert.deepEqual(await allocationFingerprint(), allocationsBeforeCreate, "create rolled allocations back");

        const allocationsBeforeSecondCreate = await allocationFingerprint();
        const opening = await call(actor.token, "POST", "/api/opening-stock", {
          voucherDate: "2026-11-20",
          locationId: "loc_main",
          note: `${stamp} opening`,
          lines: [{ itemId: item.id, unitId: item.units[0]!.id, quantity: "2", unitCost: "8" }],
        });
        assert.equal(opening.status, 409, "the inconsistent return still blocks a second create");
        assert.deepEqual(await allocationFingerprint(), allocationsBeforeSecondCreate, "second create rolled allocations back");
        await prisma.purchaseReturn.delete({ where: { id: badReturn.id } });
        owned.purchaseReturnIds = owned.purchaseReturnIds.filter((id) => id !== badReturn.id);

        const posted = await call(actor.token, "POST", "/api/opening-stock", {
          voucherDate: "2026-11-20",
          locationId: "loc_main",
          note: `${stamp} opening`,
          lines: [{ itemId: item.id, unitId: item.units[0]!.id, quantity: "2", unitCost: "8" }],
        });
        assert.equal(posted.status, 201, errorText(posted.body));
        const openingId = String(posted.body.id);
        owned.openingIds.push(openingId);
        assert.equal(await inventory("SALE", sale.id, "credit"), "8.00");
        const again = await insertPurchaseReturn(owned, purchase.id, purchase.lines[0]!.id, item, "2026-11-23", "10.00", "4.00", "0.00");
        const openingKey = await journalKey("OPENING_STOCK", openingId);
        const saleKey = await journalKey("SALE", sale.id);
        const layers = await layerKey(item.id);
        const allocationsBeforeUpdate = await allocationFingerprint();
        const returnBefore = await prisma.purchaseReturn.findUniqueOrThrow({
          where: { id: again.id },
          select: { totalAmount: true, refundAmount: true, apReduction: true },
        });

        const updated = await call(actor.token, "PATCH", `/api/opening-stock/${openingId}`, {
          voucherDate: "2026-11-20",
          locationId: "loc_main",
          note: `${stamp} opening`,
          lines: [{ itemId: item.id, unitId: item.units[0]!.id, quantity: "2", unitCost: "12" }],
        });
        assert.equal(updated.status, 409, errorText(updated.body));
        assert.match(errorText(updated.body), /ပေးရန်လျှော့ပမာဏ/);
        const voucher = await prisma.openingStockVoucher.findUniqueOrThrow({
          where: { id: openingId },
          include: { lines: true },
        });
        assert.equal(fixed(voucher.totalAmount), "16.00");
        assert.equal(fixed(voucher.lines[0]!.unitCost), "8.00");
        assert.equal(await journalKey("OPENING_STOCK", openingId), openingKey, "update rolled the opening journal back");
        assert.equal(await journalKey("SALE", sale.id), saleKey, "update rolled the sale journal back");
        assert.equal(await inventory("SALE", sale.id, "credit"), "8.00");
        assert.equal(await layerKey(item.id), layers, "update rolled FIFO back");
        assert.equal(await prisma.journalEntry.count({ where: { sourceType: "PURCHASE_RETURN", sourceId: again.id } }), 0);
        assert.equal(await prisma.purchaseReturn.count({ where: { id: again.id } }), 1);
        assert.deepEqual(await allocationFingerprint(), allocationsBeforeUpdate, "update rolled allocations back");
        const returnAfter = await prisma.purchaseReturn.findUniqueOrThrow({
          where: { id: again.id },
          select: { totalAmount: true, refundAmount: true, apReduction: true },
        });
        assert.equal(fixed(returnBefore.totalAmount), "10.00");
        assert.equal(fixed(returnBefore.refundAmount), "4.00");
        assert.equal(fixed(returnBefore.apReduction), "0.00");
        assert.equal(fixed(returnAfter.totalAmount), fixed(returnBefore.totalAmount), "purchase return total rolled back");
        assert.equal(fixed(returnAfter.refundAmount), fixed(returnBefore.refundAmount), "purchase return refund rolled back");
        assert.equal(fixed(returnAfter.apReduction), fixed(returnBefore.apReduction), "purchase return ap reduction rolled back");
      } finally {
        await cleanup(owned);
      }
    }

    async function purchaseReturnConsumesItsPurchaseLayer() {
      const owned = bag();
      const stamp = `osj-${Date.now()}-origin`;
      try {
        const actor = await signIn(owned, stamp);
        const supplierId = await party(owned, "supplier", stamp);
        const item = await makeItem(owned, `${stamp}-p`);
        const created = await call(actor.token, "POST", "/api/opening-stock", {
          voucherDate: "2026-11-25",
          locationId: "loc_main",
          note: `${stamp} opening`,
          lines: [{ itemId: item.id, unitId: item.units[0]!.id, quantity: "2", unitCost: "4" }],
        });
        assert.equal(created.status, 201, errorText(created.body));
        const openingId = String(created.body.id);
        owned.openingIds.push(openingId);
        const purchase = await makePurchase(owned, supplierId, item, "5", "10", "50", 1, "2026-11-26");
        const purchaseLineId = purchase.lines[0]!.id;
        const purchaseReturn = await insertPurchaseReturn(
          owned,
          purchase.id,
          purchaseLineId,
          item,
          "2026-11-27",
          "10.00",
          "0.00",
          "10.00",
        );
        const patched = await call(actor.token, "PATCH", `/api/opening-stock/${openingId}`, {
          voucherDate: "2026-11-25",
          locationId: "loc_main",
          note: `${stamp} opening`,
          lines: [{ itemId: item.id, unitId: item.units[0]!.id, quantity: "2", unitCost: "4" }],
        });
        assert.equal(patched.status, 200, errorText(patched.body));
        const openingLine = await prisma.openingStockLine.findFirstOrThrow({
          where: { voucherId: openingId },
          select: { id: true },
        });
        const layers = await prisma.inventoryCostLayer.findMany({
          where: { itemId: item.id },
          select: { locationId: true },
        });
        assert.equal(layers.length, 2);
        assert.ok(layers.every((row) => row.locationId === "loc_main"), "origin layers stay at loc_main");
        assert.equal(purchase.locationId, "loc_main");
        assert.equal(purchaseReturn.locationId, "loc_main");
        assert.deepEqual(await layersOf(item.id), [
          { sourceType: "OPENING_LINE", sourceId: openingLine.id, qtyRemaining: "2.000000", costRemaining: "8.00" },
          { sourceType: "PURCHASE_LINE", sourceId: purchaseLineId, qtyRemaining: "4.000000", costRemaining: "40.00" },
        ], "purchase return consumes its purchase layer");
        assert.equal(await alloc("PURCHASE_RETURN", [purchaseReturn.lines[0]!.id]), "10.00");
        await assertJournal("PURCHASE_RETURN", purchaseReturn.id, [
          ["AP", "10.00", "0.00"],
          ["INVENTORY", "0.00", "10.00"],
        ], "purchase return origin journal");
        await assertJournal("OPENING_STOCK", openingId, openingJournal("8.00"), "opening beside purchase return");
      } finally {
        await cleanup(owned);
      }
    }

    async function signIn(owned: Bag, stamp: string) {
      const user = await prisma.user.create({
        data: { email: `${stamp}@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
      });
      owned.userId = user.id;
      const token = jwt.sign({ sub: user.id, email: user.email, role: "ADMIN" }, process.env.JWT_SECRET!);
      return { token };
    }

    async function party(owned: Bag, kind: "supplier" | "customer", stamp: string) {
      if (kind === "supplier") {
        const row = await prisma.supplier.create({ data: { name: stamp } });
        owned.supplierId = row.id;
        return row.id;
      }
      const row = await prisma.customer.create({ data: { name: stamp } });
      owned.customerId = row.id;
      return row.id;
    }

    async function makeItem(owned: Bag, name: string): Promise<Item> {
      const item = await prisma.item.create({
        data: {
          name,
          units: { create: { code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" } },
        },
        include: { units: true },
      });
      owned.itemIds.push(item.id);
      return item;
    }

    function line(item: Item, amount: string, sortOrder: number) {
      return {
        itemId: item.id,
        unitId: item.units[0]!.id,
        quantity: "1",
        unitPrice: amount,
        lineAmount: amount,
        sortOrder,
      };
    }

    async function makePurchase(
      owned: Bag,
      supplierId: string,
      item: Item,
      qty: string,
      price: string,
      total: string,
      sequence: number,
      purchaseDate = "2026-11-02",
    ) {
      const row = await prisma.purchaseTransaction.create({
        data: {
          supplierId,
          purchaseDate: day(purchaseDate),
          sequence,
          totalAmount: total,
          locationId: "loc_main",
          lines: {
            create: [{ itemId: item.id, unitId: item.units[0]!.id, quantity: qty, unitPrice: price, lineAmount: total, sortOrder: 0 }],
          },
        },
        include: { lines: true },
      });
      owned.purchaseIds.push(row.id);
      await syncPurchaseLineToLedger(row.lines[0]!.id);
      await prisma.$transaction((tx) => replayItems(tx, [item.id]));
      await accounting.syncPurchaseJournal(row.id);
      return row;
    }

    async function makeSale(
      owned: Bag,
      customerId: string,
      saleDate: Date,
      sequence: number,
      total: string,
      lines: ReturnType<typeof line>[],
    ) {
      const row = await prisma.saleTransaction.create({
        data: {
          customerId,
          saleDate,
          sequence,
          totalAmount: total,
          locationId: "loc_main",
          note: owned.userId,
          lines: { create: lines },
        },
        include: { lines: true },
      });
      owned.saleIds.push(row.id);
      for (const entry of row.lines) await syncSaleLineToLedger(entry.id);
      await prisma.$transaction((tx) => replayItems(tx, [...new Set(lines.map((entry) => entry.itemId))]));
      await accounting.syncSaleJournal(row.id);
      return row;
    }

    async function makeSalesReturn(owned: Bag, saleId: string, saleLineId: string, item: Item, iso: string) {
      const returnDate = day(iso);
      const last = await prisma.salesReturn.findFirst({
        where: { returnDate },
        orderBy: { sequence: "desc" },
        select: { sequence: true },
      });
      const row = await prisma.salesReturn.create({
        data: {
          saleId,
          returnDate,
          sequence: (last?.sequence ?? 0) + 1,
          reason: iso,
          locationId: "loc_main",
          totalAmount: "20",
          refundAmount: "0",
          arReduction: "20",
          lines: {
            create: [{
              saleLineId,
              itemId: item.id,
              unitId: item.units[0]!.id,
              quantity: "1",
              unitPrice: "20",
              lineAmount: "20",
              sortOrder: 0,
            }],
          },
        },
        include: { lines: true },
      });
      owned.salesReturnIds.push(row.id);
      await syncSalesReturnLineToLedger(row.lines[0]!.id);
      return row;
    }

    async function makePurchaseReturn(owned: Bag, purchaseId: string, purchaseLineId: string, item: Item, iso: string) {
      return insertPurchaseReturn(owned, purchaseId, purchaseLineId, item, iso, "10.00", "0.00", "10.00");
    }

    async function insertPurchaseReturn(
      owned: Bag,
      purchaseId: string,
      purchaseLineId: string,
      item: Item,
      iso: string,
      total: string,
      refund: string,
      apReduction: string,
    ) {
      const returnDate = day(iso);
      const last = await prisma.purchaseReturn.findFirst({
        where: { returnDate },
        orderBy: { sequence: "desc" },
        select: { sequence: true },
      });
      const row = await prisma.purchaseReturn.create({
        data: {
          purchaseId,
          returnDate,
          sequence: (last?.sequence ?? 0) + 1,
          reason: iso,
          locationId: "loc_main",
          totalAmount: total,
          refundAmount: refund,
          apReduction,
          lines: {
            create: [{
              purchaseLineId,
              itemId: item.id,
              unitId: item.units[0]!.id,
              quantity: "1",
              unitPrice: "10",
              lineAmount: total,
              sortOrder: 0,
            }],
          },
        },
        include: { lines: true },
      });
      owned.purchaseReturnIds.push(row.id);
      await syncPurchaseReturnLineToLedger(row.lines[0]!.id);
      return row;
    }

    async function inventory(sourceType: string, sourceId: string, side: "debit" | "credit") {
      const entry = await prisma.journalEntry.findUnique({
        where: { sourceType_sourceId: { sourceType, sourceId } },
        include: { lines: { include: { account: { select: { systemRole: true } } } } },
      });
      const total = (entry?.lines ?? [])
        .filter((row) => row.account.systemRole === "INVENTORY")
        .reduce((sum, row) => sum.add(row[side]), new Prisma.Decimal(0));
      return fixed(total);
    }

    async function alloc(sourceType: string, sourceIds: string[]) {
      const sum = await prisma.inventoryCostAllocation.aggregate({
        where: { sourceType, sourceId: { in: sourceIds } },
        _sum: { cost: true },
      });
      return fixed(sum._sum.cost ?? 0);
    }

    type JournalLine = [string, string, string];

    function saleJournal(total: string, cogs: string): JournalLine[] {
      return [
        ["AR", total, "0.00"],
        ["SALES", "0.00", total],
        ["COGS", cogs, "0.00"],
        ["INVENTORY", "0.00", cogs],
      ];
    }

    function openingJournal(amount: string): JournalLine[] {
      return [
        ["INVENTORY", amount, "0.00"],
        ["OPENING_EQUITY", "0.00", amount],
      ];
    }

    function lossJournal(amount: string): JournalLine[] {
      return [
        ["INVENTORY_LOSS", amount, "0.00"],
        ["INVENTORY", "0.00", amount],
      ];
    }

    function salesReturnJournal(cogs: string): JournalLine[] {
      return [
        ["SALES", "20.00", "0.00"],
        ["AR", "0.00", "20.00"],
        ["INVENTORY", cogs, "0.00"],
        ["COGS", "0.00", cogs],
      ];
    }

    async function assertJournal(sourceType: string, sourceId: string, expected: JournalLine[], label: string) {
      const count = await prisma.journalEntry.count({ where: { sourceType, sourceId } });
      assert.equal(count, 1, `${label} journal count`);
      const entry = await prisma.journalEntry.findUniqueOrThrow({
        where: { sourceType_sourceId: { sourceType, sourceId } },
        include: {
          lines: { orderBy: { sortOrder: "asc" }, include: { account: { select: { systemRole: true } } } },
        },
      });
      const lines: JournalLine[] = entry.lines.map((row) => [row.account.systemRole ?? "", fixed(row.debit), fixed(row.credit)]);
      const roles = lines.map((row) => row[0]);
      const debit = entry.lines.reduce((sum, row) => sum.add(row.debit), new Prisma.Decimal(0));
      const credit = entry.lines.reduce((sum, row) => sum.add(row.credit), new Prisma.Decimal(0));
      assert.equal(lines.length, expected.length, `${label} line count`);
      assert.equal(new Set(roles).size, expected.length, `${label} role count`);
      assert.ok(roles.every((role) => role.length > 0), `${label} systemRole`);
      assert.equal(fixed(debit), fixed(credit), `${label} balance`);
      assert.deepEqual(lines, expected, label);
    }

    async function layersOf(itemId: string) {
      const rows = await prisma.inventoryCostLayer.findMany({
        where: { itemId },
        select: { sortKey: true, sourceType: true, sourceId: true, qtyRemaining: true, costRemaining: true },
      });
      return [...rows]
        .sort((a, b) => {
          if (a.sortKey < b.sortKey) return -1;
          if (a.sortKey > b.sortKey) return 1;
          if (a.sourceType < b.sourceType) return -1;
          if (a.sourceType > b.sourceType) return 1;
          if (a.sourceId < b.sourceId) return -1;
          if (a.sourceId > b.sourceId) return 1;
          return 0;
        })
        .map((row) => ({
          sourceType: row.sourceType,
          sourceId: row.sourceId,
          qtyRemaining: fixed(row.qtyRemaining, 6),
          costRemaining: fixed(row.costRemaining),
        }));
    }

    async function ledgerRows(itemId: string) {
      const rows = await prisma.stockLedgerEntry.findMany({
        where: { itemId },
        select: { sourceType: true, sourceId: true, qtyBase: true },
      });
      return rows
        .map((row) => [row.sourceType, row.sourceId, fixed(row.qtyBase, 6)] as [string, string, string])
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
    }

    async function allocationFingerprint() {
      const rows = await prisma.inventoryCostAllocation.findMany({
        orderBy: [{ itemId: "asc" }, { sourceType: "asc" }, { sourceId: "asc" }, { id: "asc" }],
        select: { id: true, itemId: true, sourceType: true, sourceId: true, qty: true, cost: true },
      });
      return rows.map((row) => [row.id, row.itemId, row.sourceType, row.sourceId, fixed(row.qty, 6), fixed(row.cost)]);
    }

    async function assertSale(
      saleId: string,
      aLineId: string,
      cLineId: string,
      aCost: string,
      cCost: string,
      combined: string,
      label: string,
    ) {
      assert.equal(await alloc("SALE_LINE", [aLineId]), aCost, `${label} item A allocation`);
      assert.equal(await alloc("SALE_LINE", [cLineId]), cCost, `${label} item C allocation`);
      assert.equal(await inventory("SALE", saleId, "credit"), combined, `${label} sale inventory credit`);
      const lines = await prisma.saleLine.findMany({ where: { transactionId: saleId }, select: { id: true } });
      assert.equal(await alloc("SALE_LINE", lines.map((row) => row.id)), combined, `${label} voucher allocation`);
    }

    async function assertStockOut(sourceType: string, sourceId: string, expected: string, label: string, allocationId = sourceId) {
      assert.equal(await inventory(sourceType, sourceId, "credit"), expected, `${label} journal`);
      assert.equal(await alloc(sourceType, [allocationId]), expected, `${label} allocation`);
    }

    async function assertStockIn(sourceType: string, sourceId: string, allocationId: string, expected: string, label: string) {
      assert.equal(await inventory(sourceType, sourceId, "debit"), expected, `${label} journal`);
      assert.equal(await alloc(sourceType, [allocationId]), expected, `${label} allocation`);
    }

    async function journalKey(sourceType: string, sourceId: string) {
      const entry = await prisma.journalEntry.findUnique({
        where: { sourceType_sourceId: { sourceType, sourceId } },
        include: { lines: { orderBy: { sortOrder: "asc" } } },
      });
      if (!entry) return "missing";
      return JSON.stringify({
        id: entry.id,
        updatedAt: entry.updatedAt.toISOString(),
        memo: entry.memo,
        lines: entry.lines.map((row) => [row.accountId, fixed(row.debit), fixed(row.credit), row.sortOrder]),
      });
    }

    async function journalId(sourceType: string, sourceId: string) {
      const entry = await prisma.journalEntry.findUnique({
        where: { sourceType_sourceId: { sourceType, sourceId } },
        select: { id: true },
      });
      return entry?.id ?? "missing";
    }

    async function layerKey(itemId: string) {
      const rows = await prisma.inventoryCostLayer.findMany({
        where: { itemId },
        orderBy: [{ sortKey: "asc" }, { id: "asc" }],
        select: { id: true, qtyRemaining: true, costRemaining: true, sourceType: true },
      });
      return rows.map((row) => `${row.id}:${row.sourceType}:${fixed(row.qtyRemaining, 6)}:${fixed(row.costRemaining)}`).join("|");
    }

    async function untouchedCounts() {
      const types = ["MANUAL", "PURCHASE", "PURCHASE_PAYMENT", "SALE_PAYMENT", "EXPENSE", "SALE"];
      const counts = await Promise.all(types.map((sourceType) => prisma.journalEntry.count({ where: { sourceType } })));
      return counts.join(",");
    }

    async function evidenceFingerprint(client: Client) {
      const items = await client.item.findMany({
        where: { OR: EVIDENCE.map((name) => ({ name: { contains: name } })) },
        select: { id: true, name: true },
      });
      const layers = items.length
        ? await client.inventoryCostLayer.findMany({
          where: { itemId: { in: items.map((item) => item.id) } },
          select: { itemId: true, costRemaining: true },
        })
        : [];
      const totals = new Map<string, Prisma.Decimal>();
      for (const layer of layers) totals.set(layer.itemId, (totals.get(layer.itemId) ?? new Prisma.Decimal(0)).add(layer.costRemaining));
      return items.map((item) => `${item.name}:${fixed(totals.get(item.id) ?? 0)}`).sort().join("|");
    }

    async function call(token: string, method: string, path: string, body?: unknown) {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) as Record<string, unknown> : {} };
    }

    function errorText(body: Record<string, unknown>) {
      return typeof body.error === "string" ? body.error : JSON.stringify(body);
    }

    async function cleanup(owned: Bag) {
      if (owned.itemIds.length) {
        await prisma.stockLedgerEntry.deleteMany({ where: { itemId: { in: owned.itemIds } } });
        await prisma.inventoryCostAllocation.deleteMany({ where: { itemId: { in: owned.itemIds } } });
        await prisma.inventoryCostLayer.deleteMany({ where: { itemId: { in: owned.itemIds } } });
      }
      const sourceIds = [
        ...owned.purchaseIds,
        ...owned.saleIds,
        ...owned.salePaymentIds,
        ...owned.purchasePaymentIds,
        ...owned.salesReturnIds,
        ...owned.purchaseReturnIds,
        ...owned.adjustmentIds,
        ...owned.openingIds,
        ...owned.manualSourceIds,
      ];
      if (sourceIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: sourceIds } } });
      if (owned.salesReturnIds.length) await prisma.salesReturn.deleteMany({ where: { id: { in: owned.salesReturnIds } } });
      if (owned.purchaseReturnIds.length) await prisma.purchaseReturn.deleteMany({ where: { id: { in: owned.purchaseReturnIds } } });
      if (owned.salePaymentIds.length) await prisma.salePayment.deleteMany({ where: { id: { in: owned.salePaymentIds } } });
      if (owned.purchasePaymentIds.length) await prisma.purchasePayment.deleteMany({ where: { id: { in: owned.purchasePaymentIds } } });
      if (owned.saleIds.length) await prisma.saleTransaction.deleteMany({ where: { id: { in: owned.saleIds } } });
      if (owned.purchaseIds.length) await prisma.purchaseTransaction.deleteMany({ where: { id: { in: owned.purchaseIds } } });
      if (owned.adjustmentIds.length) await prisma.stockAdjustment.deleteMany({ where: { id: { in: owned.adjustmentIds } } });
      if (owned.openingIds.length) await prisma.openingStockVoucher.deleteMany({ where: { id: { in: owned.openingIds } } });
      if (owned.itemIds.length) await prisma.item.deleteMany({ where: { id: { in: owned.itemIds } } });
      if (owned.supplierId) await prisma.supplier.delete({ where: { id: owned.supplierId } });
      if (owned.customerId) await prisma.customer.delete({ where: { id: owned.customerId } });
      if (owned.userId) await prisma.user.delete({ where: { id: owned.userId } });
    }
  },
);

function purchaseIdsOf(owned: Bag) {
  return owned.purchaseIds;
}
