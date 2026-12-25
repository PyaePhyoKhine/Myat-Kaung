import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import { Prisma } from "@prisma/client";
import type { Request } from "express";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

function day(iso: string): Date {
  return new Date(`${iso}T12:00:00.000Z`);
}

function fixed(value: Prisma.Decimal | string | number, places = 2): string {
  return new Prisma.Decimal(value).toDecimalPlaces(places).toFixed(places);
}

function qty(value: Prisma.Decimal | string | number): string {
  return new Prisma.Decimal(value).toFixed(6);
}

test(
  "micro returns, unit-conversion rounding, and purchase variance stay explicit",
  {},
  async () => {
    assignDisposableDatabase();
    const { prisma } = await import("./prisma.js");
    const { ensureChartOfAccounts, syncPurchaseJournal, syncSaleJournal } = await import("./accounting.js");
    const { ensureInventoryLocations } = await import("./inventory.js");
    const { replayItems } = await import("./fifo.js");
    const { syncPurchaseLineToLedger, syncSaleLineToLedger } = await import("./stockLedger.js");
    const { savePurchaseReturn, saveSalesReturn } = await import("../routes/returns.js");
    const stamp = `prec-${Date.now()}`;
    const itemIds: string[] = [];
    const saleIds: string[] = [];
    const purchaseIds: string[] = [];

    async function layers(itemId: string) {
      return prisma.inventoryCostLayer.findMany({
        where: { itemId },
        orderBy: { sortKey: "asc" },
        select: { qtyRemaining: true, costRemaining: true, sourceType: true },
      });
    }

    async function layerSnapshot(itemId: string) {
      return (await layers(itemId)).map((row) => `${row.sourceType}:${qty(row.qtyRemaining)}:${fixed(row.costRemaining)}`);
    }

    async function journal(sourceType: string, sourceId: string) {
      return prisma.journalEntry.findUnique({
        where: { sourceType_sourceId: { sourceType, sourceId } },
        include: { lines: { include: { account: { select: { code: true, systemRole: true } } } } },
      });
    }

    try {
      await ensureInventoryLocations();
      await ensureChartOfAccounts();
      const user = await prisma.user.create({
        data: { email: `${stamp}@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
      });
      const req = { auth: { sub: user.id, email: user.email, role: "ADMIN", buyerId: null, permissions: {} } } as unknown as Request;
      const supplier = await prisma.supplier.create({ data: { name: stamp } });
      const customer = await prisma.customer.create({ data: { name: stamp } });
      let purchaseSeq = 1;
      let saleSeq = 1;

      async function makeItem(name: string, quantityInBase: string, purchasePrice: string, salePrice: string) {
        const item = await prisma.item.create({
          data: {
            name: `${stamp}-${name}`,
            units: { create: { code: "pcs", label: "ခု", quantityInBase, purchasePrice, salePrice } },
          },
          include: { units: true },
        });
        itemIds.push(item.id);
        return item;
      }

      async function buy(itemId: string, unitId: string, quantity: string, unitPrice: string, date: string, total?: string) {
        const lineAmount = total ?? new Prisma.Decimal(quantity).mul(unitPrice).toDecimalPlaces(2).toFixed(2);
        const row = await prisma.purchaseTransaction.create({
          data: {
            supplierId: supplier.id,
            purchaseDate: day(date),
            sequence: purchaseSeq++,
            totalAmount: lineAmount,
            locationId: "loc_main",
            lines: { create: [{ itemId, unitId, quantity, unitPrice, lineAmount, sortOrder: 0 }] },
          },
          include: { lines: true },
        });
        purchaseIds.push(row.id);
        await syncPurchaseLineToLedger(row.lines[0]!.id);
        await syncPurchaseJournal(row.id);
        return row;
      }

      async function sell(itemId: string, unitId: string, quantity: string, unitPrice: string, date: string) {
        const lineAmount = new Prisma.Decimal(quantity).mul(unitPrice).toDecimalPlaces(2).toFixed(2);
        const row = await prisma.saleTransaction.create({
          data: {
            customerId: customer.id,
            saleDate: day(date),
            sequence: saleSeq++,
            totalAmount: lineAmount,
            locationId: "loc_main",
            lines: { create: [{ itemId, unitId, quantity, unitPrice, lineAmount, sortOrder: 0 }] },
          },
          include: { lines: true },
        });
        saleIds.push(row.id);
        await syncSaleLineToLedger(row.lines[0]!.id);
        await syncSaleJournal(row.id);
        return row;
      }

      const zeroItem = await makeItem("zero", "1", "20", "20");
      const zeroBuy = await buy(zeroItem.id, zeroItem.units[0]!.id, "0.000001", "20", "2026-08-01");
      assert.equal(fixed(zeroBuy.totalAmount), "0.00");
      assert.equal(await journal("PURCHASE", zeroBuy.id), null);
      assert.equal(qty((await layers(zeroItem.id))[0]!.qtyRemaining), "0.000001");
      assert.equal(fixed((await layers(zeroItem.id))[0]!.costRemaining), "0.00");
      const zeroLedger = await prisma.stockLedgerEntry.findUniqueOrThrow({
        where: { sourceType_sourceId: { sourceType: "PURCHASE_LINE", sourceId: zeroBuy.lines[0]!.id } },
      });
      assert.equal(qty(zeroLedger.qtyBase), "0.000001");
      const zeroSale = await sell(zeroItem.id, zeroItem.units[0]!.id, "0.000001", "20", "2026-08-02");
      assert.equal(await journal("SALE", zeroSale.id), null);
      assert.equal((await layers(zeroItem.id)).length, 0);
      await assert.rejects(
        () => saveSalesReturn(req, zeroSale.id, {
          returnDate: "2026-08-03",
          reason: "sub-cent",
          locationId: "loc_main",
          lines: [{ sourceLineId: zeroSale.lines[0]!.id, quantity: "0.000001" }],
        }),
        (error: unknown) => error instanceof Error && error.message.includes("0.00"),
      );
      assert.equal(await prisma.salesReturn.count({ where: { saleId: zeroSale.id } }), 0);

      const centItem = await makeItem("cent", "1", "5000", "5000");
      const centBuy = await buy(centItem.id, centItem.units[0]!.id, "0.000001", "5000", "2026-08-05");
      assert.equal(fixed(centBuy.totalAmount), "0.01");
      const centPurchase = await journal("PURCHASE", centBuy.id);
      assert.ok(centPurchase);
      assert.equal(fixed(centPurchase.lines.find((line) => line.account.systemRole === "INVENTORY")?.debit ?? 0), "0.01");
      const below = await makeItem("below", "1", "4999", "4999");
      const belowBuy = await buy(below.id, below.units[0]!.id, "0.000001", "4999", "2026-08-06");
      assert.equal(fixed(belowBuy.totalAmount), "0.00");
      assert.equal(await journal("PURCHASE", belowBuy.id), null);
      assert.equal(qty((await layers(below.id))[0]!.qtyRemaining), "0.000001");

      const convert = await makeItem("convert", "1.000001", "10", "10");
      const convertBuy = await buy(convert.id, convert.units[0]!.id, "1.000001", "10", "2026-08-07");
      assert.equal(fixed(convertBuy.totalAmount), "10.00");
      assert.equal(qty((await layers(convert.id))[0]!.qtyRemaining), "1.000002");
      const firstSnapshot = await layerSnapshot(convert.id);
      await replayItems(prisma, [convert.id]);
      assert.deepEqual(await layerSnapshot(convert.id), firstSnapshot);
      await replayItems(prisma, [convert.id]);
      assert.deepEqual(await layerSnapshot(convert.id), firstSnapshot);

      const vanished = await makeItem("vanished", "0.000001", "10000000", "10000000");
      const vanishedBuy = await buy(vanished.id, vanished.units[0]!.id, "0.000001", "10000000", "2026-08-08");
      assert.equal(fixed(vanishedBuy.totalAmount), "10.00");
      assert.equal((await layers(vanished.id)).length, 0);
      const vanishedJournal = await journal("PURCHASE", vanishedBuy.id);
      assert.ok(vanishedJournal);
      assert.equal(fixed(vanishedJournal.lines.find((line) => line.account.systemRole === "INVENTORY")?.debit ?? 0), "10.00");
      const vanishedLedger = await prisma.stockLedgerEntry.findUniqueOrThrow({
        where: { sourceType_sourceId: { sourceType: "PURCHASE_LINE", sourceId: vanishedBuy.lines[0]!.id } },
      });
      assert.equal(qty(vanishedLedger.qtyBase), "0.000000");

      const oldLayer = await makeItem("layers", "1", "4", "9");
      await buy(oldLayer.id, oldLayer.units[0]!.id, "1", "4", "2026-08-09");
      await buy(oldLayer.id, oldLayer.units[0]!.id, "1", "6", "2026-08-10");
      const mixedSale = await sell(oldLayer.id, oldLayer.units[0]!.id, "1", "9", "2026-08-11");
      await saveSalesReturn(req, mixedSale.id, {
        returnDate: "2026-08-12",
        reason: "half",
        locationId: "loc_main",
        lines: [{ sourceLineId: mixedSale.lines[0]!.id, quantity: "0.5" }],
      });
      const afterReturn = await layerSnapshot(oldLayer.id);
      await replayItems(prisma, [oldLayer.id]);
      assert.deepEqual(await layerSnapshot(oldLayer.id), afterReturn);
      const laterSale = await sell(oldLayer.id, oldLayer.units[0]!.id, "0.5", "9", "2026-08-13");
      assert.equal(fixed((await journal("SALE", laterSale.id))!.lines.find((line) => line.account.systemRole === "COGS")?.debit ?? 0), "2.00");
      const afterLater = await layerSnapshot(oldLayer.id);
      await replayItems(prisma, [oldLayer.id]);
      await replayItems(prisma, [oldLayer.id]);
      assert.deepEqual(await layerSnapshot(oldLayer.id), afterLater);

      const varianceItem = await makeItem("variance", "1", "10", "15");
      const varianceBuy = await buy(varianceItem.id, varianceItem.units[0]!.id, "3", "10", "2026-08-14", "10.00");
      await sell(varianceItem.id, varianceItem.units[0]!.id, "1", "15", "2026-08-15");
      const varianceReturn = await savePurchaseReturn(req, varianceBuy.id, {
        returnDate: "2026-08-16",
        reason: "price difference",
        locationId: "loc_main",
        lines: [{ sourceLineId: varianceBuy.lines[0]!.id, quantity: "1" }],
      });
      const varianceJournal = await journal("PURCHASE_RETURN", varianceReturn);
      assert.ok(varianceJournal);
      assert.equal(fixed(varianceJournal.lines.find((line) => line.account.systemRole === "AP")?.debit ?? 0), "3.33");
      assert.equal(fixed(varianceJournal.lines.find((line) => line.account.systemRole === "INVENTORY")?.credit ?? 0), "3.34");
      assert.equal(fixed(varianceJournal.lines.find((line) => line.account.code === "5300")?.debit ?? 0), "0.01");
      assert.equal(fixed(varianceJournal.lines.find((line) => line.account.code === "5000")?.debit ?? 0), "0.00");
      const varianceDebit = varianceJournal.lines.reduce((sum, line) => sum.add(line.debit), new Prisma.Decimal(0));
      const varianceCredit = varianceJournal.lines.reduce((sum, line) => sum.add(line.credit), new Prisma.Decimal(0));
      assert.equal(fixed(varianceDebit), fixed(varianceCredit));

      const returnIds = [
        ...(await prisma.salesReturn.findMany({ where: { saleId: { in: saleIds } }, select: { id: true } })),
        ...(await prisma.purchaseReturn.findMany({ where: { purchaseId: { in: purchaseIds } }, select: { id: true } })),
      ].map((row) => row.id);
      const entries = await prisma.journalEntry.findMany({
        where: { sourceId: { in: [...purchaseIds, ...saleIds, ...returnIds] } },
        include: { lines: true },
      });
      let debit = new Prisma.Decimal(0);
      let credit = new Prisma.Decimal(0);
      for (const entry of entries) {
        for (const line of entry.lines) {
          debit = debit.add(line.debit);
          credit = credit.add(line.credit);
        }
      }
      assert.equal(fixed(debit), fixed(credit));
    } finally {
      const saleReturns = saleIds.length ? await prisma.salesReturn.findMany({ where: { saleId: { in: saleIds } }, select: { id: true, lines: { select: { id: true } } } }) : [];
      const purchaseReturns = purchaseIds.length ? await prisma.purchaseReturn.findMany({ where: { purchaseId: { in: purchaseIds } }, select: { id: true, lines: { select: { id: true } } } }) : [];
      const returnIds = [...saleReturns, ...purchaseReturns].map((row) => row.id);
      const returnLineIds = [...saleReturns, ...purchaseReturns].flatMap((row) => row.lines.map((line) => line.id));
      if (returnIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: returnIds } } });
      if (saleIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: saleIds } } });
      if (purchaseIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: purchaseIds } } });
      const salePayments = saleIds.length ? await prisma.salePayment.findMany({ where: { transactionId: { in: saleIds } }, select: { id: true } }) : [];
      if (salePayments.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: salePayments.map((row) => row.id) } } });
      if (returnLineIds.length) await prisma.stockLedgerEntry.deleteMany({ where: { sourceId: { in: returnLineIds } } });
      if (saleIds.length) await prisma.salesReturn.deleteMany({ where: { saleId: { in: saleIds } } });
      if (purchaseIds.length) await prisma.purchaseReturn.deleteMany({ where: { purchaseId: { in: purchaseIds } } });
      if (itemIds.length) {
        await prisma.stockLedgerEntry.deleteMany({ where: { itemId: { in: itemIds } } });
        await prisma.inventoryCostAllocation.deleteMany({ where: { itemId: { in: itemIds } } });
        await prisma.inventoryCostLayer.deleteMany({ where: { itemId: { in: itemIds } } });
      }
      if (saleIds.length) await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
      if (purchaseIds.length) await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
      if (itemIds.length) await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
      await prisma.customer.deleteMany({ where: { name: stamp } });
      await prisma.supplier.deleteMany({ where: { name: stamp } });
      await prisma.user.deleteMany({ where: { email: `${stamp}@example.com` } });
      await prisma.$disconnect();
    }
  },
);
