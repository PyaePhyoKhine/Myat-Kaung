import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import { Prisma } from "@prisma/client";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

function money(value: Prisma.Decimal | string | number): string {
  return new Prisma.Decimal(value).toDecimalPlaces(2).toFixed(2);
}

test(
  "FIFO opening stock, sale, transfer, edit, delete, and rollback",
  {},
  async () => {
    assignDisposableDatabase();
    const { prisma } = await import("./prisma.js");
    const { ensureChartOfAccounts, syncOpeningStockJournal, syncPurchaseJournal, syncPurchasePayment, syncSaleJournal, removeJournal } =
      await import("./accounting.js");
    const { ensureInventoryLocations } = await import("./inventory.js");
    const { replayItems } = await import("./fifo.js");
    const { removeOpeningLineLedger, removeSaleLineLedger, removeTransferLineLedger, syncOpeningLineToLedger, syncPurchaseLineToLedger, syncSaleLineToLedger, syncTransferLineToLedger } =
      await import("./stockLedger.js");
    const stamp = `fifo-${Date.now()}`;
    const day = (iso: string) => new Date(`${iso}T12:00:00.000Z`);
    const journalSourceIds: string[] = [];
    let openingId: string | undefined;
    let transferId: string | undefined;

    async function valueOf(itemId: string) {
      const rows = await prisma.inventoryCostLayer.findMany({ where: { itemId } });
      return rows.reduce((sum, row) => sum.add(row.costRemaining), new Prisma.Decimal(0));
    }

    async function journalRoles(sourceType: string, sourceId: string) {
      const entry = await prisma.journalEntry.findUnique({
        where: { sourceType_sourceId: { sourceType, sourceId } },
        include: { lines: { include: { account: { select: { systemRole: true } } } } },
      });
      return entry;
    }

    try {
      await ensureInventoryLocations();
      await ensureChartOfAccounts();
      const supplier = await prisma.supplier.create({ data: { name: stamp } });
      const customer = await prisma.customer.create({ data: { name: stamp } });
      const item = await prisma.item.create({
        data: {
          name: stamp,
          units: { create: { code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "8", salePrice: "50" } },
        },
        include: { units: true },
      });
      const unit = item.units[0]!;

      const opening = await prisma.$transaction(async (tx) => {
        const voucher = await tx.openingStockVoucher.create({
          data: {
            voucherDate: day("2026-01-01"),
            sequence: 1,
            locationId: "loc_main",
            totalAmount: "160",
            lines: {
              create: [
                { itemId: item.id, unitId: unit.id, quantity: "4", qtyBase: "4", unitCost: "10", lineAmount: "40", sortOrder: 0 },
                { itemId: item.id, unitId: unit.id, quantity: "6", qtyBase: "6", unitCost: "20", lineAmount: "120", sortOrder: 1 },
              ],
            },
          },
          include: { lines: { orderBy: { sortOrder: "asc" } } },
        });
        for (const line of voucher.lines) await syncOpeningLineToLedger(line.id, tx);
        await syncOpeningStockJournal(voucher.id, tx);
        return voucher;
      });
      openingId = opening.id;
      journalSourceIds.push(opening.id);
      assert.equal(money(await valueOf(item.id)), "160.00");
      const openingJournal = await journalRoles("OPENING_STOCK", opening.id);
      assert.ok(openingJournal);
      const openingRoles = openingJournal.lines.map((line) => line.account.systemRole).sort();
      assert.deepEqual(openingRoles, ["INVENTORY", "OPENING_EQUITY"]);
      assert.equal(openingJournal.lines.some((line) => line.account.systemRole === "AP"), false);
      assert.equal(openingJournal.lines.some((line) => line.account.systemRole === "PURCHASES"), false);

      const transfer = await prisma.$transaction(async (tx) => {
        const row = await tx.stockTransfer.create({
          data: {
            transferDate: day("2026-01-02"),
            sequence: 1,
            fromLocationId: "loc_main",
            toLocationId: "loc_br01",
            lines: { create: [{ itemId: item.id, unitId: unit.id, quantity: "5", qtyBase: "5", sortOrder: 0 }] },
          },
          include: { lines: true },
        });
        for (const line of row.lines) await syncTransferLineToLedger(line.id, tx);
        await replayItems(tx, [item.id]);
        return row;
      });
      transferId = transfer.id;
      assert.equal(money(await valueOf(item.id)), "160.00");
      assert.equal(await prisma.journalEntry.count({ where: { sourceType: { startsWith: "TRANSFER" } } }), 0);
      const branch = await prisma.inventoryCostLayer.findMany({ where: { itemId: item.id, locationId: "loc_br01" } });
      const branchValue = branch.reduce((sum, row) => sum.add(row.costRemaining), new Prisma.Decimal(0));
      assert.equal(money(branchValue), "60.00");

      const sale = await prisma.$transaction(async (tx) => {
        const row = await tx.saleTransaction.create({
          data: {
            customerId: customer.id,
            saleDate: day("2026-01-03"),
            sequence: 1,
            totalAmount: "100",
            locationId: "loc_br01",
            lines: {
              create: [{ itemId: item.id, unitId: unit.id, quantity: "2", unitPrice: "50", lineAmount: "100" }],
            },
          },
          include: { lines: true },
        });
        for (const line of row.lines) await syncSaleLineToLedger(line.id, tx);
        await syncSaleJournal(row.id, tx);
        return row;
      });
      journalSourceIds.push(sale.id);
      assert.equal(money(await valueOf(item.id)), "140.00");
      const saleJournal = await journalRoles("SALE", sale.id);
      assert.ok(saleJournal);
      const cogs = saleJournal.lines.find((line) => line.account.systemRole === "COGS");
      const inventoryCredit = saleJournal.lines.find((line) => line.account.systemRole === "INVENTORY");
      assert.equal(cogs?.debit.toFixed(2), "20.00");
      assert.equal(inventoryCredit?.credit.toFixed(2), "20.00");

      const second = opening.lines[1]!;
      await prisma.$transaction(async (tx) => {
        await tx.openingStockLine.update({
          where: { id: second.id },
          data: { unitCost: "30", lineAmount: "180" },
        });
        await tx.openingStockVoucher.update({ where: { id: opening.id }, data: { totalAmount: "220" } });
        await syncOpeningLineToLedger(second.id, tx);
        await syncOpeningStockJournal(opening.id, tx);
      });
      assert.equal(money(await valueOf(item.id)), "200.00");
      const edited = await journalRoles("OPENING_STOCK", opening.id);
      const equity = edited?.lines.find((line) => line.account.systemRole === "OPENING_EQUITY");
      assert.equal(equity?.credit.toFixed(2), "220.00");
      const saleAfterEdit = await journalRoles("SALE", sale.id);
      assert.equal(saleAfterEdit?.lines.find((line) => line.account.systemRole === "COGS")?.debit.toFixed(2), "20.00");

      await assert.rejects(
        () =>
          prisma.$transaction(async (tx) => {
            for (const line of opening.lines) await removeOpeningLineLedger(line.id, tx);
            await removeJournal("OPENING_STOCK", opening.id, tx);
            await tx.openingStockVoucher.delete({ where: { id: opening.id } });
            await replayItems(tx, [item.id]);
          }),
        /FIFO ကုန်လက်ကျန် မလုံလောက်ပါ/,
      );
      assert.equal(await prisma.openingStockVoucher.count({ where: { id: opening.id } }), 1);

      await prisma.$transaction(async (tx) => {
        for (const line of sale.lines) await removeSaleLineLedger(line.id, tx);
        await removeJournal("SALE", sale.id, tx);
        await tx.saleTransaction.delete({ where: { id: sale.id } });
        await replayItems(tx, [item.id]);
      });
      assert.equal(await prisma.journalEntry.count({ where: { sourceType: "SALE", sourceId: sale.id } }), 0);
      assert.equal(money(await valueOf(item.id)), "220.00");

      await prisma.$transaction(async (tx) => {
        for (const line of transfer.lines) await removeTransferLineLedger(line.id, tx);
        await tx.stockTransfer.delete({ where: { id: transfer.id } });
        await replayItems(tx, [item.id]);
      });
      await prisma.$transaction(async (tx) => {
        for (const line of opening.lines) await removeOpeningLineLedger(line.id, tx);
        await removeJournal("OPENING_STOCK", opening.id, tx);
        await tx.openingStockVoucher.delete({ where: { id: opening.id } });
        await replayItems(tx, [item.id]);
      });
      assert.equal(money(await valueOf(item.id)), "0.00");
      assert.equal(await prisma.journalEntry.count({ where: { sourceType: "OPENING_STOCK", sourceId: opening.id } }), 0);

      const purchase = await prisma.$transaction(async (tx) => {
        const row = await tx.purchaseTransaction.create({
          data: {
            supplierId: supplier.id,
            purchaseDate: day("2026-01-04"),
            sequence: 1,
            totalAmount: "16",
            locationId: "loc_main",
            lines: {
              create: [{ itemId: item.id, unitId: unit.id, quantity: "2", unitPrice: "8", lineAmount: "16" }],
            },
          },
          include: { lines: true },
        });
        for (const line of row.lines) await syncPurchaseLineToLedger(line.id, tx);
        await syncPurchaseJournal(row.id, tx);
        const { defaultCashMoneyAccountId } = await import("./shopSettings.js");
        const payment = await tx.purchasePayment.create({
          data: {
            transactionId: row.id,
            paymentDate: day("2026-01-04"),
            amount: "16",
            moneyAccountId: await defaultCashMoneyAccountId(tx),
          },
        });
        journalSourceIds.push(payment.id);
        await syncPurchasePayment(payment.id, tx);
        return row;
      });
      journalSourceIds.push(purchase.id);
      const purchaseJournal = await journalRoles("PURCHASE", purchase.id);
      assert.deepEqual(
        purchaseJournal?.lines.map((line) => line.account.systemRole).sort(),
        ["AP", "INVENTORY"],
      );
      const paymentJournal = await prisma.journalEntry.findFirst({
        where: { sourceType: "PURCHASE_PAYMENT" },
        include: { lines: { include: { account: { select: { systemRole: true } } } } },
      });
      assert.deepEqual(paymentJournal?.lines.map((line) => line.account.systemRole).sort(), ["AP", "CASH"]);
      assert.equal(money(await valueOf(item.id)), "16.00");

      await assert.rejects(
        () =>
          prisma.$transaction(async (tx) => {
            const voucher = await tx.openingStockVoucher.create({
              data: {
                voucherDate: day("2026-02-01"),
                sequence: 1,
                locationId: "loc_main",
                totalAmount: "5",
                lines: {
                  create: [{ itemId: item.id, unitId: unit.id, quantity: "1", qtyBase: "1", unitCost: "5", lineAmount: "5" }],
                },
              },
              include: { lines: true },
            });
            for (const line of voucher.lines) await syncOpeningLineToLedger(line.id, tx);
            await syncOpeningStockJournal(voucher.id, tx);
            throw new Error("boom");
          }),
        /boom/,
      );
      assert.equal(await prisma.openingStockVoucher.count({ where: { voucherDate: day("2026-02-01") } }), 0);
      assert.equal(await prisma.stockLedgerEntry.count({ where: { sourceType: "OPENING_LINE", itemId: item.id } }), 0);
      assert.equal(money(await valueOf(item.id)), "16.00");
    } finally {
      await prisma.inventoryCostAllocation.deleteMany({ where: { itemId: { in: (await prisma.item.findMany({ where: { name: stamp }, select: { id: true } })).map((row) => row.id) } } });
      await prisma.inventoryCostLayer.deleteMany({ where: { item: { name: stamp } } });
      await prisma.stockLedgerEntry.deleteMany({ where: { item: { name: stamp } } });
      if (journalSourceIds.length) {
        await prisma.journalEntry.deleteMany({ where: { sourceId: { in: journalSourceIds } } });
      }
      await prisma.purchasePayment.deleteMany({ where: { transaction: { supplier: { name: stamp } } } });
      await prisma.purchaseLine.deleteMany({ where: { item: { name: stamp } } });
      await prisma.purchaseTransaction.deleteMany({ where: { supplier: { name: stamp } } });
      await prisma.salePayment.deleteMany({ where: { transaction: { customer: { name: stamp } } } });
      await prisma.saleLine.deleteMany({ where: { item: { name: stamp } } });
      await prisma.saleTransaction.deleteMany({ where: { customer: { name: stamp } } });
      await prisma.stockTransferLine.deleteMany({ where: { item: { name: stamp } } });
      if (transferId) await prisma.stockTransfer.deleteMany({ where: { id: transferId } });
      await prisma.openingStockLine.deleteMany({ where: { item: { name: stamp } } });
      if (openingId) await prisma.openingStockVoucher.deleteMany({ where: { id: openingId } });
      await prisma.item.deleteMany({ where: { name: stamp } });
      await prisma.customer.deleteMany({ where: { name: stamp } });
      await prisma.supplier.deleteMany({ where: { name: stamp } });
      await prisma.$disconnect();
    }
  },
);
