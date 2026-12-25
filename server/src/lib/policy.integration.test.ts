import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import { Prisma } from "@prisma/client";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

function money(value: Prisma.Decimal | string | number): string {
  return new Prisma.Decimal(value).toDecimalPlaces(2).toFixed(2);
}

function day(iso: string): Date {
  return new Date(`${iso}T12:00:00.000Z`);
}

test(
  "opening equity, returns, adjustments, and expenses post without changing transfers",
  {},
  async () => {
    assignDisposableDatabase();
    const { prisma } = await import("./prisma.js");
    const {
      ensureChartOfAccounts,
      syncOpeningStockJournal,
      syncPurchaseJournal,
      syncSaleJournal,
      syncAdjustmentJournal,
      syncExpenseJournal,
      syncSalesReturnJournal,
      syncPurchaseReturnJournal,
    } = await import("./accounting.js");
    const { ensureInventoryLocations } = await import("./inventory.js");
    const { replayItems } = await import("./fifo.js");
    const { syncOpeningLineToLedger, syncPurchaseLineToLedger, syncSaleLineToLedger, syncStockAdjustmentToLedger } = await import("./stockLedger.js");
    const stamp = `policy-${Date.now()}`;

    async function valueOf(itemId: string) {
      const rows = await prisma.inventoryCostLayer.findMany({ where: { itemId } });
      return rows.reduce((sum, row) => sum.add(row.costRemaining), new Prisma.Decimal(0));
    }

    async function roles(sourceType: string, sourceId: string) {
      const entry = await prisma.journalEntry.findUnique({
        where: { sourceType_sourceId: { sourceType, sourceId } },
        include: { lines: { include: { account: { select: { systemRole: true, code: true } } } } },
      });
      return entry?.lines.map((line) => line.account.systemRole ?? line.account.code).sort() ?? [];
    }

    try {
      await ensureInventoryLocations();
      await ensureChartOfAccounts();
      const supplier = await prisma.supplier.create({ data: { name: stamp } });
      const customer = await prisma.customer.create({ data: { name: stamp } });
      const item = await prisma.item.create({
        data: { name: stamp, units: { create: { code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" } } },
        include: { units: true },
      });
      const unit = item.units[0]!;

      const plain = await prisma.$transaction(async (tx) => {
        const voucher = await tx.openingStockVoucher.create({
          data: {
            voucherDate: day("2026-02-01"),
            sequence: 1,
            locationId: "loc_main",
            totalAmount: "40",
            payableAmount: "0",
            lines: { create: [{ itemId: item.id, unitId: unit.id, quantity: "4", qtyBase: "4", unitCost: "10", lineAmount: "40", sortOrder: 0 }] },
          },
          include: { lines: true },
        });
        await syncOpeningLineToLedger(voucher.lines[0]!.id, tx);
        await syncOpeningStockJournal(voucher.id, tx);
        return voucher;
      });
      assert.deepEqual(await roles("OPENING_STOCK", plain.id), ["INVENTORY", "OPENING_EQUITY"]);

      const split = await prisma.$transaction(async (tx) => {
        const voucher = await tx.openingStockVoucher.create({
          data: {
            voucherDate: day("2026-02-02"),
            sequence: 1,
            locationId: "loc_main",
            supplierId: supplier.id,
            totalAmount: "30",
            payableAmount: "10",
            lines: { create: [{ itemId: item.id, unitId: unit.id, quantity: "3", qtyBase: "3", unitCost: "10", lineAmount: "30", sortOrder: 0 }] },
          },
          include: { lines: true },
        });
        await syncOpeningLineToLedger(voucher.lines[0]!.id, tx);
        await syncOpeningStockJournal(voucher.id, tx);
        return voucher;
      });
      assert.deepEqual(await roles("OPENING_STOCK", split.id), ["AP", "INVENTORY", "OPENING_EQUITY"]);
      assert.equal(money(await valueOf(item.id)), "70.00");

      const purchase = await prisma.$transaction(async (tx) => {
        const row = await tx.purchaseTransaction.create({
          data: {
            supplierId: supplier.id,
            purchaseDate: day("2026-02-03"),
            sequence: 1,
            totalAmount: "20",
            locationId: "loc_main",
            lines: { create: [{ itemId: item.id, unitId: unit.id, quantity: "2", unitPrice: "10", lineAmount: "20", sortOrder: 0 }] },
          },
          include: { lines: true },
        });
        await syncPurchaseLineToLedger(row.lines[0]!.id, tx);
        await syncPurchaseJournal(row.id, tx);
        return row;
      });
      const purchaseReturn = await prisma.$transaction(async (tx) => {
        const row = await tx.purchaseReturn.create({
          data: {
            purchaseId: purchase.id,
            returnDate: day("2026-02-04"),
            sequence: 1,
            reason: "ပြန်ပို့",
            locationId: "loc_main",
            totalAmount: "10",
            refundAmount: "0",
            apReduction: "10",
            lines: {
              create: [{
                purchaseLineId: purchase.lines[0]!.id,
                itemId: item.id,
                unitId: unit.id,
                quantity: "1",
                unitPrice: "10",
                lineAmount: "10",
              }],
            },
          },
          include: { lines: true },
        });
        await replayItems(tx, [item.id]);
        await syncPurchaseReturnJournal(row.id, tx);
        return row;
      });
      assert.deepEqual(await roles("PURCHASE_RETURN", purchaseReturn.id), ["AP", "INVENTORY"]);
      assert.equal(money(await valueOf(item.id)), "80.00");

      const sale = await prisma.$transaction(async (tx) => {
        const row = await tx.saleTransaction.create({
          data: {
            customerId: customer.id,
            saleDate: day("2026-02-05"),
            sequence: 1,
            totalAmount: "20",
            locationId: "loc_main",
            lines: { create: [{ itemId: item.id, unitId: unit.id, quantity: "1", unitPrice: "20", lineAmount: "20", sortOrder: 0 }] },
          },
          include: { lines: true },
        });
        await syncSaleLineToLedger(row.lines[0]!.id, tx);
        await syncSaleJournal(row.id, tx);
        return row;
      });
      assert.equal(money(await valueOf(item.id)), "70.00");
      const returned = await prisma.$transaction(async (tx) => {
        const row = await tx.salesReturn.create({
          data: {
            saleId: sale.id,
            returnDate: day("2026-02-06"),
            sequence: 1,
            reason: "ပြန်ရောင်းနိုင်",
            locationId: "loc_main",
            totalAmount: "20",
            refundAmount: "0",
            arReduction: "20",
            lines: {
              create: [{
                saleLineId: sale.lines[0]!.id,
                itemId: item.id,
                unitId: unit.id,
                quantity: "1",
                unitPrice: "20",
                lineAmount: "20",
                costConfirmed: false,
              }],
            },
          },
        });
        await replayItems(tx, [item.id]);
        await syncSalesReturnJournal(row.id, tx);
        return row;
      });
      const returnRoles = await roles("SALES_RETURN", returned.id);
      assert.ok(returnRoles.includes("INVENTORY"));
      assert.ok(returnRoles.includes("COGS"));
      assert.ok(returnRoles.includes("SALES"));
      assert.equal(money(await valueOf(item.id)), "80.00");

      const other = await prisma.item.create({
        data: { name: `${stamp}-b`, units: { create: { code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "5", salePrice: "8" } } },
        include: { units: true },
      });
      const otherSale = await prisma.saleTransaction.create({
        data: {
          customerId: customer.id,
          saleDate: day("2026-03-02"),
          sequence: 1,
          totalAmount: "8",
          locationId: "loc_main",
          lines: { create: [{ itemId: other.id, unitId: other.units[0]!.id, quantity: "1", unitPrice: "8", lineAmount: "8", sortOrder: 0 }] },
        },
        include: { lines: true },
      });
      const missing = await prisma.salesReturn.create({
        data: {
          saleId: otherSale.id,
          returnDate: day("2026-03-01"),
          sequence: 2,
          reason: "မူရင်းမတွေ့",
          locationId: "loc_main",
          totalAmount: "8",
          arReduction: "8",
          lines: {
            create: [{
              saleLineId: otherSale.lines[0]!.id,
              itemId: other.id,
              unitId: other.units[0]!.id,
              quantity: "1",
              unitPrice: "8",
              lineAmount: "8",
              costConfirmed: false,
            }],
          },
        },
      });
      await assert.rejects(() => prisma.$transaction((tx) => replayItems(tx, [other.id])), /FIFO ကုန်ကျတန်ဖိုး မတွေ့ပါ/);
      await prisma.salesReturnLine.updateMany({ where: { returnId: missing.id }, data: { costConfirmed: true, confirmedUnitCost: "5" } });
      await prisma.$transaction((tx) => replayItems(tx, [other.id]));

      const loss = await prisma.$transaction(async (tx) => {
        const row = await tx.stockAdjustment.create({
          data: {
            itemId: item.id,
            unitId: unit.id,
            adjustmentDate: day("2026-02-06"),
            adjustmentType: "LOSS",
            quantity: "1",
            qtyBaseSigned: "-1",
            locationId: "loc_main",
          },
        });
        await syncStockAdjustmentToLedger(row.id, tx);
        await replayItems(tx, [item.id]);
        await syncAdjustmentJournal(row.id, tx);
        return row;
      });
      assert.deepEqual(await roles("ADJUSTMENT", loss.id), ["INVENTORY", "INVENTORY_LOSS"]);

      const unconfirmed = await prisma.$transaction(async (tx) => {
        const row = await tx.stockAdjustment.create({
          data: {
            itemId: item.id,
            unitId: unit.id,
            adjustmentDate: day("2026-02-07"),
            adjustmentType: "MANUAL_PLUS",
            quantity: "1",
            qtyBaseSigned: "1",
            locationId: "loc_main",
            unitCost: "10",
            costConfirmed: false,
          },
        });
        await replayItems(tx, [item.id]);
        await syncAdjustmentJournal(row.id, tx);
        return row;
      });
      assert.equal(await prisma.journalEntry.count({ where: { sourceType: "ADJUSTMENT", sourceId: unconfirmed.id } }), 0);

      const gain = await prisma.$transaction(async (tx) => {
        const row = await tx.stockAdjustment.create({
          data: {
            itemId: item.id,
            unitId: unit.id,
            adjustmentDate: day("2026-02-08"),
            adjustmentType: "MANUAL_PLUS",
            quantity: "1",
            qtyBaseSigned: "1",
            locationId: "loc_main",
            unitCost: "10",
            costConfirmed: true,
          },
        });
        await syncStockAdjustmentToLedger(row.id, tx);
        await replayItems(tx, [item.id]);
        await syncAdjustmentJournal(row.id, tx);
        return row;
      });
      assert.deepEqual(await roles("ADJUSTMENT", gain.id), ["INVENTORY", "STOCK_GAIN"]);

      const bankAccount = await prisma.account.create({
        data: { code: `P${Date.now()}`, name: stamp, type: "ASSET", sortOrder: 19 },
      });
      const bank = await prisma.moneyAccount.create({ data: { name: stamp, kind: "BANK", accountId: bankAccount.id } });
      const expenseAccount = await prisma.account.findFirst({ where: { code: "6100" } });
      assert.ok(expenseAccount);
      const expense = await prisma.$transaction(async (tx) => {
        const row = await tx.expenseVoucher.create({
          data: {
            expenseDate: day("2026-02-09"),
            sequence: 1,
            accountId: expenseAccount.id,
            moneyAccountId: bank.id,
            amount: "15",
          },
        });
        await syncExpenseJournal(row.id, tx);
        return row;
      });
      const expenseJournal = await prisma.journalEntry.findUnique({
        where: { sourceType_sourceId: { sourceType: "EXPENSE", sourceId: expense.id } },
        include: { lines: true },
      });
      assert.equal(expenseJournal?.lines.some((line) => line.accountId === bankAccount.id && line.credit.toFixed(2) === "15.00"), true);
      assert.equal(await roles("EXPENSE", expense.id).then((list) => list.includes("AP")), false);
    } finally {
      await prisma.journalEntry.deleteMany({ where: { memo: { contains: stamp } } });
      await prisma.expenseVoucher.deleteMany({ where: { moneyAccount: { name: stamp } } });
      await prisma.moneyAccount.deleteMany({ where: { name: stamp } });
      await prisma.account.deleteMany({ where: { name: stamp } });
      await prisma.salesReturn.deleteMany({ where: { sale: { customer: { name: stamp } } } });
      await prisma.purchaseReturn.deleteMany({ where: { purchase: { supplier: { name: stamp } } } });
      await prisma.stockAdjustment.deleteMany({ where: { item: { name: stamp } } });
      await prisma.saleTransaction.deleteMany({ where: { customer: { name: stamp } } });
      await prisma.purchaseTransaction.deleteMany({ where: { supplier: { name: stamp } } });
      await prisma.openingStockVoucher.deleteMany({ where: { lines: { some: { item: { name: { startsWith: stamp } } } } } });
      const stamped = await prisma.item.findMany({ where: { name: { startsWith: stamp } }, select: { id: true } });
      const itemIds = stamped.map((row) => row.id);
      await prisma.stockLedgerEntry.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostAllocation.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.inventoryCostLayer.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.item.deleteMany({ where: { name: { startsWith: stamp } } });
      await prisma.customer.deleteMany({ where: { name: stamp } });
      await prisma.supplier.deleteMany({ where: { name: stamp } });
      await prisma.$disconnect();
    }
  },
);
