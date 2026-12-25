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

function fixed(value: Prisma.Decimal | string | number): string {
  return new Prisma.Decimal(value).toDecimalPlaces(2).toFixed(2);
}

test(
  "purchase-return variance posts to account 5300 and keeps historical 5000 journals",
  {},
  async () => {
    assignDisposableDatabase();
    const { prisma } = await import("./prisma.js");
    const { ensureChartOfAccounts, ensurePurchaseReturnVarianceAccount, resyncOperationalJournals } = await import("./accounting.js");
    const { ensureInventoryLocations } = await import("./inventory.js");
    const { savePurchaseReturn } = await import("../routes/returns.js");
    const stamp = `var-${Date.now()}`;
    const itemIds: string[] = [];
    const saleIds: string[] = [];
    const purchaseIds: string[] = [];
    let manualJournalId = "";
    let varianceRole = "PURCHASE_RETURN_VARIANCE";

    async function journal(sourceId: string) {
      const entry = await prisma.journalEntry.findUnique({
        where: { sourceType_sourceId: { sourceType: "PURCHASE_RETURN", sourceId } },
        include: { lines: { orderBy: { sortOrder: "asc" }, include: { account: { select: { code: true, systemRole: true } } } } },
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
      await ensurePurchaseReturnVarianceAccount();
      assert.equal(await prisma.account.count({ where: { code: "5300" } }), 1);
      const created = await prisma.account.findUniqueOrThrow({ where: { code: "5300" } });
      assert.equal(created.name, "အဝယ်ပြန်အမ်းကွာခြားချက်");
      assert.equal(created.type, "EXPENSE");
      assert.equal(created.systemRole, "PURCHASE_RETURN_VARIANCE");
      assert.equal(created.active, true);
      const purchases = await prisma.account.findUniqueOrThrow({ where: { code: "5000" } });
      assert.equal(purchases.name, "အဝယ်ကုန်ကျစရိတ်");
      assert.equal(purchases.systemRole, "PURCHASES");

      await assert.rejects(
        () =>
          prisma.$transaction(async (tx) => {
            await tx.account.update({ where: { code: "5300" }, data: { name: "မကိုက်သောအမည်" } });
            await ensurePurchaseReturnVarianceAccount(tx);
          }),
        (error: unknown) => error instanceof Error && error.message.includes("မကိုက်ပါ"),
      );
      assert.equal((await prisma.account.findUniqueOrThrow({ where: { code: "5300" } })).name, "အဝယ်ပြန်အမ်းကွာခြားချက်");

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

      async function buy(itemId: string, unitId: string, quantity: string, total: string, date: string) {
        const row = await prisma.purchaseTransaction.create({
          data: {
            supplierId: supplier.id,
            purchaseDate: day(date),
            sequence: purchaseSeq++,
            totalAmount: total,
            locationId: "loc_main",
            lines: { create: [{ itemId, unitId, quantity, unitPrice: total, lineAmount: total, sortOrder: 0 }] },
          },
          include: { lines: true },
        });
        purchaseIds.push(row.id);
        return row;
      }

      async function sell(itemId: string, unitId: string, quantity: string, date: string) {
        const row = await prisma.saleTransaction.create({
          data: {
            customerId: customer.id,
            saleDate: day(date),
            sequence: saleSeq++,
            totalAmount: "5.00",
            locationId: "loc_main",
            lines: { create: [{ itemId, unitId, quantity, unitPrice: "5.00", lineAmount: "5.00", sortOrder: 0 }] },
          },
          include: { lines: true },
        });
        saleIds.push(row.id);
        return row;
      }

      assert.equal(new Prisma.Decimal("0.004").toDecimalPlaces(2).toFixed(2), "0.00");

      const missingItem = await makeItem("missing");
      const missingBuy = await buy(missingItem.id, missingItem.units[0]!.id, "1", "5.00", "2026-09-01");
      await prisma.account.update({ where: { code: "5300" }, data: { systemRole: null } });
      varianceRole = "";
      await assert.rejects(
        () =>
          savePurchaseReturn(req, missingBuy.id, {
            returnDate: "2026-09-02",
            reason: "စာရင်းမရှိ",
            locationId: "loc_main",
            lines: [{ sourceLineId: missingBuy.lines[0]!.id, quantity: "1" }],
          }),
        (error: unknown) => error instanceof Error && error.message.includes("PURCHASE_RETURN_VARIANCE"),
      );
      assert.equal(await prisma.purchaseReturn.count({ where: { purchaseId: missingBuy.id } }), 0);
      assert.equal(await prisma.inventoryCostLayer.count({ where: { itemId: missingItem.id } }), 0);
      assert.equal(await prisma.stockLedgerEntry.count({ where: { itemId: missingItem.id } }), 0);
      await prisma.account.update({ where: { code: "5300" }, data: { systemRole: "PURCHASE_RETURN_VARIANCE" } });
      varianceRole = "PURCHASE_RETURN_VARIANCE";

      const debitItem = await makeItem("debit");
      const debitBuy = await buy(debitItem.id, debitItem.units[0]!.id, "3", "10.00", "2026-09-03");
      await sell(debitItem.id, debitItem.units[0]!.id, "1", "2026-09-04");
      const debitReturn = await savePurchaseReturn(req, debitBuy.id, {
        returnDate: "2026-09-05",
        reason: "FIFO ပိုများ",
        locationId: "loc_main",
        lines: [{ sourceLineId: debitBuy.lines[0]!.id, quantity: "1" }],
      });
      const debitJournal = await journal(debitReturn);
      assert.equal(fixed(debitJournal.lines.find((line) => line.account.systemRole === "AP")?.debit ?? 0), "3.33");
      assert.equal(fixed(debitJournal.lines.find((line) => line.account.systemRole === "INVENTORY")?.credit ?? 0), "3.34");
      assert.equal(fixed(debitJournal.lines.find((line) => line.account.code === "5300")?.debit ?? 0), "0.01");
      assert.equal(debitJournal.lines.some((line) => line.account.code === "5000"), false);
      const debitSaved = await prisma.purchaseReturn.findUniqueOrThrow({ where: { id: debitReturn }, include: { lines: true } });
      assert.equal(fixed(debitSaved.apReduction), "3.33");
      assert.equal(fixed(debitSaved.totalAmount), "3.33");

      const creditItem = await makeItem("credit");
      const creditBuy = await buy(creditItem.id, creditItem.units[0]!.id, "2", "3.33", "2026-09-06");
      await sell(creditItem.id, creditItem.units[0]!.id, "1", "2026-09-07");
      const creditReturn = await savePurchaseReturn(req, creditBuy.id, {
        returnDate: "2026-09-08",
        reason: "ပေးရန်ပိုများ",
        locationId: "loc_main",
        lines: [{ sourceLineId: creditBuy.lines[0]!.id, quantity: "1" }],
      });
      const creditJournal = await journal(creditReturn);
      assert.equal(fixed(creditJournal.lines.find((line) => line.account.systemRole === "AP")?.debit ?? 0), "1.67");
      assert.equal(fixed(creditJournal.lines.find((line) => line.account.systemRole === "INVENTORY")?.credit ?? 0), "1.66");
      assert.equal(fixed(creditJournal.lines.find((line) => line.account.code === "5300")?.credit ?? 0), "0.01");
      assert.equal(creditJournal.lines.some((line) => line.account.code === "5000"), false);

      const equalItem = await makeItem("equal");
      const equalBuy = await buy(equalItem.id, equalItem.units[0]!.id, "3", "10.00", "2026-09-09");
      const equalReturn = await savePurchaseReturn(req, equalBuy.id, {
        returnDate: "2026-09-10",
        reason: "တူညီ",
        locationId: "loc_main",
        lines: [{ sourceLineId: equalBuy.lines[0]!.id, quantity: "1" }],
      });
      const equalJournal = await journal(equalReturn);
      assert.equal(fixed(equalJournal.lines.find((line) => line.account.systemRole === "AP")?.debit ?? 0), "3.33");
      assert.equal(fixed(equalJournal.lines.find((line) => line.account.systemRole === "INVENTORY")?.credit ?? 0), "3.33");
      assert.equal(equalJournal.lines.some((line) => line.account.code === "5300" || line.account.code === "5000"), false);

      const historicalLines = debitJournal.lines.map((line) => ({
        id: line.id,
        code: line.account.code === "5300" ? "5000" : line.account.code,
        debit: fixed(line.debit),
        credit: fixed(line.credit),
      }));
      const varianceLine = debitJournal.lines.find((line) => line.account.code === "5300");
      assert.ok(varianceLine);
      await prisma.journalLine.update({ where: { id: varianceLine.id }, data: { accountId: purchases.id } });
      const cash = await prisma.account.findUniqueOrThrow({ where: { systemRole: "CASH" } });
      const maxNumber = await prisma.journalEntry.aggregate({ _max: { number: true } });
      const manual = await prisma.journalEntry.create({
        data: {
          number: (maxNumber._max.number ?? 0) + 1,
          entryDate: day("2026-09-01"),
          memo: `${stamp}-historical`,
          sourceType: "MANUAL",
          sourceId: stamp,
          lines: {
            create: [
              { accountId: purchases.id, debit: "0.01", credit: "0.00", sortOrder: 0 },
              { accountId: cash.id, debit: "0.00", credit: "0.01", sortOrder: 1 },
            ],
          },
        },
      });
      manualJournalId = manual.id;

      await resyncOperationalJournals();

      const kept = await journal(debitReturn);
      assert.deepEqual(
        kept.lines.map((line) => ({ code: line.account.code, debit: fixed(line.debit), credit: fixed(line.credit) })),
        historicalLines.map((line) => ({ code: line.code, debit: line.debit, credit: line.credit })),
      );
      assert.equal(kept.lines.some((line) => line.account.code === "5000"), true);
      assert.equal(kept.lines.some((line) => line.account.code === "5300"), false);
      const manualAfter = await prisma.journalEntry.findUniqueOrThrow({
        where: { id: manual.id },
        include: { lines: { include: { account: { select: { code: true } } } } },
      });
      assert.equal(manualAfter.memo, `${stamp}-historical`);
      assert.equal(fixed(manualAfter.lines.find((line) => line.account.code === "5000")?.debit ?? 0), "0.01");
      const fresh = await journal(creditReturn);
      assert.equal(fixed(fresh.lines.find((line) => line.account.code === "5300")?.credit ?? 0), "0.01");
      assert.equal(fresh.lines.some((line) => line.account.code === "5000"), false);
    } finally {
      if (varianceRole !== "PURCHASE_RETURN_VARIANCE") {
        await prisma.account.update({ where: { code: "5300" }, data: { systemRole: "PURCHASE_RETURN_VARIANCE", name: "အဝယ်ပြန်အမ်းကွာခြားချက်", type: "EXPENSE", active: true } }).catch(() => undefined);
      }
      if (manualJournalId) await prisma.journalEntry.delete({ where: { id: manualJournalId } }).catch(() => undefined);
      const purchaseReturns = purchaseIds.length ? await prisma.purchaseReturn.findMany({ where: { purchaseId: { in: purchaseIds } }, select: { id: true } }) : [];
      const sourceIds = purchaseReturns.map((row) => row.id);
      if (sourceIds.length) await prisma.journalEntry.deleteMany({ where: { sourceId: { in: sourceIds } } });
      await prisma.journalEntry.deleteMany({ where: { memo: { contains: stamp } } });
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
