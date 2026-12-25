import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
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
  "FIFO restore, sales-return line costs, and purchase-return supplier credit",
  {},
  async () => {
    assignDisposableDatabase();
    const { prisma } = await import("./prisma.js");
    const { ensureChartOfAccounts } = await import("./accounting.js");
    const { ensureInventoryLocations } = await import("./inventory.js");
    const { replayItems } = await import("./fifo.js");
    const { invoiceReturnAmounts } = await import("./returnAmount.js");
    const { savePurchaseReturn, saveSalesReturn } = await import("../routes/returns.js");
    const stamp = `ret-${Date.now()}`;
    const itemIds: string[] = [];
    const saleIds: string[] = [];
    const purchaseIds: string[] = [];

    async function stock(itemId: string) {
      const rows = await prisma.inventoryCostLayer.findMany({ where: { itemId } });
      return {
        qty: rows.reduce((sum, row) => sum.add(row.qtyRemaining), new Prisma.Decimal(0)),
        value: rows.reduce((sum, row) => sum.add(row.costRemaining), new Prisma.Decimal(0)),
      };
    }

    async function allocation(sourceType: string, sourceId: string) {
      const row = await prisma.inventoryCostAllocation.findFirst({ where: { sourceType, sourceId } });
      assert.ok(row);
      return row;
    }

    async function balanced(sourceType: string, sourceId: string) {
      const entry = await prisma.journalEntry.findUnique({
        where: { sourceType_sourceId: { sourceType, sourceId } },
        include: { lines: { include: { account: { select: { systemRole: true } } } } },
      });
      assert.ok(entry);
      const debit = entry.lines.reduce((sum, line) => sum.add(line.debit), new Prisma.Decimal(0));
      const credit = entry.lines.reduce((sum, line) => sum.add(line.credit), new Prisma.Decimal(0));
      assert.equal(fixed(debit), fixed(credit));
      return entry;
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

      async function makeItem(name: string) {
        const item = await prisma.item.create({
          data: {
            name: `${stamp}-${name}`,
            units: { create: { code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "20" } },
          },
          include: { units: true },
        });
        itemIds.push(item.id);
        return item;
      }

      async function buy(itemId: string, unitId: string, quantity: string, unitPrice: string, date: string, total = new Prisma.Decimal(quantity).mul(unitPrice).toFixed(2)) {
        const row = await prisma.purchaseTransaction.create({
          data: {
            supplierId: supplier.id,
            purchaseDate: day(date),
            sequence: purchaseSeq++,
            totalAmount: total,
            locationId: "loc_main",
            lines: {
              create: [{ itemId, unitId, quantity, unitPrice, lineAmount: total, sortOrder: 0 }],
            },
          },
          include: { lines: true },
        });
        purchaseIds.push(row.id);
        return row;
      }

      async function sell(itemId: string, unitId: string, quantity: string, date: string, total: string) {
        const row = await prisma.saleTransaction.create({
          data: {
            customerId: customer.id,
            saleDate: day(date),
            sequence: saleSeq++,
            totalAmount: total,
            locationId: "loc_main",
            lines: { create: [{ itemId, unitId, quantity, unitPrice: total, lineAmount: total, sortOrder: 0 }] },
          },
          include: { lines: true },
        });
        saleIds.push(row.id);
        return row;
      }

      const fullItem = await makeItem("full");
      const fullBuy = await buy(fullItem.id, fullItem.units[0]!.id, "5", "10", "2026-06-01");
      const fullSale = await sell(fullItem.id, fullItem.units[0]!.id, "5", "2026-06-02", "100");
      const fullReturn = await saveSalesReturn(req, fullSale.id, {
        returnDate: "2026-06-03",
        reason: "အကုန်ပြန်",
        locationId: "loc_main",
        lines: [{ sourceLineId: fullSale.lines[0]!.id, quantity: "5" }],
      });
      const fullRow = await prisma.salesReturn.findUniqueOrThrow({ where: { id: fullReturn }, include: { lines: true } });
      assert.equal(fixed(fullRow.totalAmount), "100.00");
      const fullCost = await allocation("SALES_RETURN", fullRow.lines[0]!.id);
      assert.equal(fixed(fullCost.cost), "50.00");
      assert.equal(fixed(fullCost.qty, 6), "5.000000");
      const fullStock = await stock(fullItem.id);
      assert.equal(fixed(fullStock.qty, 6), "5.000000");
      assert.equal(fixed(fullStock.value), "50.00");
      const fullJournal = await balanced("SALES_RETURN", fullReturn);
      assert.equal(fixed(fullJournal.lines.find((line) => line.account.systemRole === "COGS")?.credit ?? 0), "50.00");
      assert.equal(fixed(fullJournal.lines.find((line) => line.account.systemRole === "INVENTORY")?.debit ?? 0), "50.00");
      const fullLayers = await prisma.inventoryCostLayer.findMany({ where: { itemId: fullItem.id, sourceType: "SALES_RETURN" } });
      assert.equal(fullLayers.length, 1);
      assert.equal(fullLayers[0]?.sourceId, fullRow.lines[0]!.id);
      assert.equal(fullLayers[0]?.sortKey.includes(fullBuy.lines[0]!.id), true);
      assert.equal(fullLayers.some((layer) => layer.sortKey.endsWith("|c")), false);

      const partItem = await makeItem("part");
      await buy(partItem.id, partItem.units[0]!.id, "5", "10", "2026-06-01");
      const partSale = await sell(partItem.id, partItem.units[0]!.id, "5", "2026-06-02", "80");
      const partReturn = await saveSalesReturn(req, partSale.id, {
        returnDate: "2026-06-04",
        reason: "တစ်စိတ်",
        locationId: "loc_main",
        lines: [{ sourceLineId: partSale.lines[0]!.id, quantity: "2" }],
      });
      const partRow = await prisma.salesReturn.findUniqueOrThrow({ where: { id: partReturn }, include: { lines: true } });
      assert.equal(fixed((await allocation("SALES_RETURN", partRow.lines[0]!.id)).cost), "20.00");
      const partStock = await stock(partItem.id);
      assert.equal(fixed(partStock.qty, 6), "2.000000");
      assert.equal(fixed(partStock.value), "20.00");
      assert.equal(fixed((await balanced("SALES_RETURN", partReturn)).lines.find((line) => line.account.systemRole === "COGS")?.credit ?? 0), "20.00");

      const batchItem = await makeItem("batch");
      await buy(batchItem.id, batchItem.units[0]!.id, "4", "10", "2026-06-01", "40.00");
      await buy(batchItem.id, batchItem.units[0]!.id, "6", "25", "2026-06-02", "150.00");
      const batchSale = await sell(batchItem.id, batchItem.units[0]!.id, "7", "2026-06-03", "140");
      const batchReturn = await saveSalesReturn(req, batchSale.id, {
        returnDate: "2026-06-05",
        reason: "အလွှာများ",
        locationId: "loc_main",
        lines: [{ sourceLineId: batchSale.lines[0]!.id, quantity: "5" }],
      });
      const batchRow = await prisma.salesReturn.findUniqueOrThrow({ where: { id: batchReturn }, include: { lines: true } });
      assert.equal(fixed((await allocation("SALES_RETURN", batchRow.lines[0]!.id)).cost), "65.00");
      const batchLayers = await prisma.inventoryCostLayer.findMany({ where: { sourceId: batchRow.lines[0]!.id }, orderBy: { sortKey: "asc" } });
      assert.equal(batchLayers.length, 2);
      assert.equal(fixed(batchLayers[0]!.qtyRemaining, 6), "4.000000");
      assert.equal(fixed(batchLayers[0]!.costRemaining), "40.00");
      assert.equal(fixed(batchLayers[1]!.qtyRemaining, 6), "1.000000");
      assert.equal(fixed(batchLayers[1]!.costRemaining), "25.00");
      const batchStock = await stock(batchItem.id);
      assert.equal(fixed(batchStock.qty, 6), "8.000000");
      assert.equal(fixed(batchStock.value), "140.00");

      const ignoreItem = await makeItem("ignore");
      await buy(ignoreItem.id, ignoreItem.units[0]!.id, "5", "10", "2026-06-01");
      const ignoreSale = await sell(ignoreItem.id, ignoreItem.units[0]!.id, "5", "2026-06-02", "90");
      const ignoreReturn = await saveSalesReturn(req, ignoreSale.id, {
        returnDate: "2026-06-06",
        reason: "အတည်ပြုထားပေမဲ့ မူရင်းရှိ",
        locationId: "loc_main",
        lines: [{ sourceLineId: ignoreSale.lines[0]!.id, quantity: "5", costConfirmed: true, confirmedUnitCost: "99" }],
      });
      const ignoreRow = await prisma.salesReturn.findUniqueOrThrow({ where: { id: ignoreReturn }, include: { lines: true } });
      assert.equal(fixed((await allocation("SALES_RETURN", ignoreRow.lines[0]!.id)).cost), "50.00");
      assert.equal((await prisma.inventoryCostLayer.findMany({ where: { sourceId: ignoreRow.lines[0]!.id } })).some((layer) => layer.sortKey.endsWith("|c")), false);

      const gapItem = await makeItem("gap");
      await buy(gapItem.id, gapItem.units[0]!.id, "10", "10", "2026-06-01");
      const gapSale = await prisma.saleTransaction.create({
        data: {
          customerId: customer.id,
          saleDate: day("2026-06-02"),
          sequence: saleSeq++,
          totalAmount: "200",
          locationId: "loc_main",
          lines: { create: [{ itemId: gapItem.id, unitId: gapItem.units[0]!.id, quantity: "10", unitPrice: "20", lineAmount: "200", sortOrder: 0 }] },
        },
        include: { lines: true },
      });
      saleIds.push(gapSale.id);
      const firstGap = await prisma.salesReturn.create({
        data: {
          saleId: gapSale.id,
          returnDate: day("2026-06-07"),
          sequence: 1,
          reason: "ပထမ",
          locationId: "loc_main",
          totalAmount: "120",
          arReduction: "120",
          lines: {
            create: [{
              saleLineId: gapSale.lines[0]!.id,
              itemId: gapItem.id,
              unitId: gapItem.units[0]!.id,
              quantity: "6",
              unitPrice: "20",
              lineAmount: "120",
              sortOrder: 0,
            }],
          },
        },
        include: { lines: true },
      });
      const secondGap = await prisma.salesReturn.create({
        data: {
          saleId: gapSale.id,
          returnDate: day("2026-06-08"),
          sequence: 1,
          reason: "ဒုတိယ",
          locationId: "loc_main",
          totalAmount: "120",
          arReduction: "120",
          lines: {
            create: [{
              saleLineId: gapSale.lines[0]!.id,
              itemId: gapItem.id,
              unitId: gapItem.units[0]!.id,
              quantity: "6",
              unitPrice: "20",
              lineAmount: "120",
              confirmedUnitCost: "8",
              costConfirmed: true,
              sortOrder: 0,
            }],
          },
        },
        include: { lines: true },
      });
      await prisma.$transaction((tx) => replayItems(tx, [gapItem.id]));
      assert.equal(fixed((await allocation("SALES_RETURN", firstGap.lines[0]!.id)).cost), "60.00");
      assert.equal(fixed((await allocation("SALES_RETURN", secondGap.lines[0]!.id)).cost), "56.00");
      const gapLayers = await prisma.inventoryCostLayer.findMany({ where: { sourceId: secondGap.lines[0]!.id } });
      const originalPiece = gapLayers.find((layer) => !layer.sortKey.endsWith("|c"));
      const confirmedPiece = gapLayers.find((layer) => layer.sortKey.endsWith("|c"));
      assert.equal(fixed(originalPiece?.qtyRemaining ?? 0, 6), "4.000000");
      assert.equal(fixed(originalPiece?.costRemaining ?? 0), "40.00");
      assert.equal(fixed(confirmedPiece?.qtyRemaining ?? 0, 6), "2.000000");
      assert.equal(fixed(confirmedPiece?.costRemaining ?? 0), "16.00");
      const gapBefore = await stock(gapItem.id);
      await prisma.$transaction((tx) => replayItems(tx, [gapItem.id]));
      const gapAfter = await stock(gapItem.id);
      assert.equal(fixed(gapAfter.qty, 6), fixed(gapBefore.qty, 6));
      assert.equal(fixed(gapAfter.value), fixed(gapBefore.value));
      assert.equal(fixed(gapAfter.value), "116.00");

      const missingItem = await makeItem("missing");
      const missingSale = await sell(missingItem.id, missingItem.units[0]!.id, "1", "2026-06-10", "8");
      const missingReturn = await prisma.salesReturn.create({
        data: {
          saleId: missingSale.id,
          returnDate: day("2026-06-09"),
          sequence: 1,
          reason: "မူရင်းမရှိ",
          locationId: "loc_main",
          totalAmount: "8",
          arReduction: "8",
          lines: {
            create: [{
              saleLineId: missingSale.lines[0]!.id,
              itemId: missingItem.id,
              unitId: missingItem.units[0]!.id,
              quantity: "1",
              unitPrice: "8",
              lineAmount: "8",
            }],
          },
        },
      });
      await assert.rejects(() => prisma.$transaction((tx) => replayItems(tx, [missingItem.id])), /မူရင်း FIFO/);
      await prisma.salesReturnLine.updateMany({ where: { returnId: missingReturn.id }, data: { costConfirmed: true, confirmedUnitCost: "7" } });
      await prisma.$transaction((tx) => replayItems(tx, [missingItem.id]));
      const missingLine = await prisma.salesReturnLine.findFirstOrThrow({ where: { returnId: missingReturn.id } });
      assert.equal(fixed((await allocation("SALES_RETURN", missingLine.id)).cost), "7.00");

      const dupItem = await makeItem("dup");
      await buy(dupItem.id, dupItem.units[0]!.id, "2", "10", "2026-06-01");
      const dupSale = await sell(dupItem.id, dupItem.units[0]!.id, "2", "2026-06-02", "40");
      await saveSalesReturn(req, dupSale.id, {
        returnDate: "2026-06-11",
        reason: "ပထမအကြိမ်",
        locationId: "loc_main",
        lines: [{ sourceLineId: dupSale.lines[0]!.id, quantity: "2" }],
      });
      await assert.rejects(
        () => saveSalesReturn(req, dupSale.id, {
          returnDate: "2026-06-12",
          reason: "ထပ်ကြိုးစား",
          locationId: "loc_main",
          lines: [{ sourceLineId: dupSale.lines[0]!.id, quantity: "2" }],
        }),
        (error: unknown) => error instanceof RequestError && error.status === 400,
      );
      assert.equal(fixed((await stock(dupItem.id)).qty, 6), "2.000000");
      assert.equal(fixed((await stock(dupItem.id)).value), "20.00");

      const mixed = await makeItem("mixed-a");
      const mixedB = await makeItem("mixed-b");
      const mixedSale = await prisma.saleTransaction.create({
        data: {
          customerId: customer.id,
          saleDate: day("2026-06-20"),
          sequence: saleSeq++,
          totalAmount: "50",
          locationId: "loc_main",
          lines: {
            create: [
              { itemId: mixed.id, unitId: mixed.units[0]!.id, quantity: "2", unitPrice: "10", lineAmount: "20", sortOrder: 0 },
              { itemId: mixedB.id, unitId: mixedB.units[0]!.id, quantity: "3", unitPrice: "10", lineAmount: "30", sortOrder: 1 },
            ],
          },
        },
        include: { lines: true },
      });
      saleIds.push(mixedSale.id);
      const mixedReturn = await saveSalesReturn(req, mixedSale.id, {
        returnDate: "2026-06-19",
        reason: "လိုင်းချင်း အတည်ပြု",
        locationId: "loc_main",
        lines: [
          { sourceLineId: mixedSale.lines[0]!.id, quantity: "2", costConfirmed: true, confirmedUnitCost: "5" },
          { sourceLineId: mixedSale.lines[1]!.id, quantity: "3", costConfirmed: true, confirmedUnitCost: "9" },
        ],
      });
      const mixedRow = await prisma.salesReturn.findUniqueOrThrow({ where: { id: mixedReturn }, include: { lines: { orderBy: { sortOrder: "asc" } } } });
      assert.equal(fixed((await allocation("SALES_RETURN", mixedRow.lines[0]!.id)).cost), "10.00");
      assert.equal(fixed((await allocation("SALES_RETURN", mixedRow.lines[1]!.id)).cost), "27.00");

      const plainItem = await makeItem("pret");
      const plainPurchase = await buy(plainItem.id, plainItem.units[0]!.id, "2", "10", "2026-07-01");
      const plainItemId = plainItem.id;
      const plainPreview = invoiceReturnAmounts(plainPurchase.totalAmount, [{ lineAmount: "20.00", quantity: "2", returnQuantity: "1" }]);
      const plainReturn = await savePurchaseReturn(req, plainPurchase.id, {
        returnDate: "2026-07-02",
        reason: "တစ်ဝက်",
        locationId: "loc_main",
        lines: [{ sourceLineId: plainPurchase.lines[0]!.id, quantity: "1" }],
      });
      const plainSaved = await prisma.purchaseReturn.findUniqueOrThrow({ where: { id: plainReturn }, include: { lines: true } });
      assert.equal(fixed(plainSaved.totalAmount), fixed(plainPreview.total));
      assert.equal(fixed(plainSaved.apReduction), "10.00");
      assert.equal(fixed(plainSaved.lines[0]!.lineAmount), "10.00");
      assert.equal(fixed((await allocation("PURCHASE_RETURN", plainSaved.lines[0]!.id)).cost), "10.00");
      const plainJournal = await balanced("PURCHASE_RETURN", plainReturn);
      assert.equal(plainJournal.lines.some((line) => line.account.systemRole === "PURCHASES"), false);
      assert.equal(fixed(plainJournal.lines.find((line) => line.account.systemRole === "AP")?.debit ?? 0), "10.00");
      assert.equal(fixed(plainJournal.lines.find((line) => line.account.systemRole === "INVENTORY")?.credit ?? 0), "10.00");
      assert.equal(fixed((await stock(plainItemId)).value), "10.00");

      const diffItem = await makeItem("diff");
      const diffBuy = await buy(diffItem.id, diffItem.units[0]!.id, "3", "10", "2026-07-03", "10.00");
      const diffSale = await sell(diffItem.id, diffItem.units[0]!.id, "1", "2026-07-04", "15");
      const diffPreview = invoiceReturnAmounts("10.00", [{ lineAmount: "10.00", quantity: "3", returnQuantity: "1" }]);
      const diffReturn = await savePurchaseReturn(req, diffBuy.id, {
        returnDate: "2026-07-05",
        reason: "စျေးကွာ",
        locationId: "loc_main",
        lines: [{ sourceLineId: diffBuy.lines[0]!.id, quantity: "1" }],
      });
      const diffSaved = await prisma.purchaseReturn.findUniqueOrThrow({ where: { id: diffReturn }, include: { lines: true } });
      assert.equal(fixed(diffSaved.totalAmount), "3.33");
      assert.equal(fixed(diffSaved.totalAmount), fixed(diffPreview.total));
      assert.equal(fixed(diffSaved.lines[0]!.lineAmount), "3.33");
      assert.equal(fixed(diffSaved.apReduction), "3.33");
      assert.equal(fixed((await allocation("PURCHASE_RETURN", diffSaved.lines[0]!.id)).cost), "3.34");
      const diffJournal = await balanced("PURCHASE_RETURN", diffReturn);
      assert.equal(fixed(diffJournal.lines.find((line) => line.account.systemRole === "AP")?.debit ?? 0), "3.33");
      assert.equal(fixed(diffJournal.lines.find((line) => line.account.systemRole === "INVENTORY")?.credit ?? 0), "3.34");
      assert.equal(fixed(diffJournal.lines.find((line) => line.account.systemRole === "PURCHASE_RETURN_VARIANCE")?.debit ?? 0), "0.01");
      assert.equal(diffJournal.lines.some((line) => line.account.systemRole === "PURCHASES"), false);
      assert.equal(fixed((await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: diffBuy.id } })).returnCredit), "3.33");
      assert.ok(diffSale.id);

      const multiItemA = await makeItem("multi-a");
      const multiItemB = await makeItem("multi-b");
      const multiBuy = await prisma.purchaseTransaction.create({
        data: {
          supplierId: supplier.id,
          purchaseDate: day("2026-07-06"),
          sequence: purchaseSeq++,
          totalAmount: "30",
          locationId: "loc_main",
          lines: {
            create: [
              { itemId: multiItemA.id, unitId: multiItemA.units[0]!.id, quantity: "1", unitPrice: "10", lineAmount: "10", sortOrder: 0 },
              { itemId: multiItemB.id, unitId: multiItemB.units[0]!.id, quantity: "2", unitPrice: "10", lineAmount: "20", sortOrder: 1 },
            ],
          },
        },
        include: { lines: true },
      });
      purchaseIds.push(multiBuy.id);
      const multiPreview = invoiceReturnAmounts("30.00", [
        { lineAmount: "10.00", quantity: "1", returnQuantity: "1" },
        { lineAmount: "20.00", quantity: "2", returnQuantity: "1" },
      ]);
      const multiReturn = await savePurchaseReturn(req, multiBuy.id, {
        returnDate: "2026-07-07",
        reason: "နှစ်မျိုး",
        locationId: "loc_main",
        lines: [
          { sourceLineId: multiBuy.lines[0]!.id, quantity: "1" },
          { sourceLineId: multiBuy.lines[1]!.id, quantity: "1" },
        ],
      });
      const multiSaved = await prisma.purchaseReturn.findUniqueOrThrow({
        where: { id: multiReturn },
        include: { lines: { orderBy: { sortOrder: "asc" } } },
      });
      assert.equal(fixed(multiSaved.totalAmount), fixed(multiPreview.total));
      assert.equal(fixed(multiSaved.totalAmount), "20.00");
      assert.deepEqual(multiSaved.lines.map((line) => fixed(line.lineAmount)), multiPreview.lineAmounts.filter((amount) => amount.gt(0)).map((amount) => fixed(amount)));
      assert.equal(fixed((await allocation("PURCHASE_RETURN", multiSaved.lines[0]!.id)).cost), "10.00");
      assert.equal(fixed((await allocation("PURCHASE_RETURN", multiSaved.lines[1]!.id)).cost), "10.00");
      const multiJournal = await balanced("PURCHASE_RETURN", multiReturn);
      assert.equal(multiJournal.lines.some((line) => line.account.systemRole === "PURCHASES"), false);

      const wholeItem = await makeItem("whole");
      const wholeBuy = await buy(wholeItem.id, wholeItem.units[0]!.id, "4", "5", "2026-07-08", "20.00");
      const cashAccount = await prisma.moneyAccount.findFirstOrThrow({ where: { account: { systemRole: "CASH" } } });
      const wholeReturn = await savePurchaseReturn(req, wholeBuy.id, {
        returnDate: "2026-07-09",
        reason: "အကုန်ပြန်",
        locationId: "loc_main",
        refundAmount: "4",
        moneyAccountId: cashAccount.id,
        lines: [{ sourceLineId: wholeBuy.lines[0]!.id, quantity: "4" }],
      });
      const wholeSaved = await prisma.purchaseReturn.findUniqueOrThrow({ where: { id: wholeReturn }, include: { lines: true } });
      assert.equal(fixed(wholeSaved.totalAmount), "20.00");
      assert.equal(fixed(wholeSaved.refundAmount), "4.00");
      assert.equal(fixed(wholeSaved.apReduction), "16.00");
      assert.equal(fixed((await allocation("PURCHASE_RETURN", wholeSaved.lines[0]!.id)).cost), "20.00");
      const wholeJournal = await balanced("PURCHASE_RETURN", wholeReturn);
      assert.equal(fixed(wholeJournal.lines.find((line) => line.account.systemRole === "AP")?.debit ?? 0), "16.00");
      assert.equal(fixed(wholeJournal.lines.find((line) => line.account.systemRole === "CASH")?.debit ?? 0), "4.00");
      assert.equal(fixed(wholeJournal.lines.find((line) => line.account.systemRole === "INVENTORY")?.credit ?? 0), "20.00");
      assert.equal(fixed((await stock(wholeItem.id)).qty, 6), "0.000000");
      assert.equal(fixed((await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: wholeBuy.id } })).returnCredit), "16.00");
    } finally {
      const saleReturns = saleIds.length ? await prisma.salesReturn.findMany({ where: { saleId: { in: saleIds } }, select: { id: true } }) : [];
      const purchaseReturns = purchaseIds.length ? await prisma.purchaseReturn.findMany({ where: { purchaseId: { in: purchaseIds } }, select: { id: true } }) : [];
      const sourceIds = [...saleReturns, ...purchaseReturns].map((row) => row.id);
      if (sourceIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: sourceIds } } });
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
