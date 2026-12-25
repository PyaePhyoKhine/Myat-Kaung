import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test(
  "voucher writes roll back together and a failed rebuild keeps the old ledger",
  {},
  async () => {
    assignDisposableDatabase();
    const { PrismaClient } = await import("@prisma/client");
    const { PrismaPg } = await import("@prisma/adapter-pg");
    const { prisma } = await import("./prisma.js");
    const { ensureChartOfAccounts } = await import("./accounting.js");
    const { ensureInventoryLocations } = await import("./inventory.js");
    const { recalcPurchaseTransactionTotal } = await import("./totals.js");
    const { rebuildStockLedger, syncPurchaseLineToLedger } = await import("./stockLedger.js");
    const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 10, connectionTimeoutMillis: 5_000, idleTimeoutMillis: 300_000 }) });
    const stamp = `consistency-${Date.now()}`;
    try {
      await ensureInventoryLocations();
      await ensureChartOfAccounts();
      const supplier = await db.supplier.create({ data: { name: stamp } });
      const item = await db.item.create({
        data: {
          name: stamp,
          units: { create: { code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "10", salePrice: "12" } },
        },
        include: { units: true },
      });
      const unit = item.units[0]!;
      await assert.rejects(
        () =>
          db.$transaction(async (tx) => {
            const purchase = await tx.purchaseTransaction.create({
              data: {
                supplierId: supplier.id,
                purchaseDate: new Date("2026-11-27T12:00:00.000Z"),
                sequence: 1,
                totalAmount: "0",
                locationId: "loc_main",
              },
            });
            const line = await tx.purchaseLine.create({
              data: {
                transactionId: purchase.id,
                itemId: item.id,
                unitId: unit.id,
                quantity: "2",
                unitPrice: "10",
                lineAmount: "20",
              },
            });
            await recalcPurchaseTransactionTotal(purchase.id, tx);
            await syncPurchaseLineToLedger(line.id, tx);
            throw new Error("boom");
          }),
        /boom/,
      );
      assert.equal(await db.purchaseTransaction.count({ where: { supplierId: supplier.id } }), 0);
      assert.equal(await db.stockLedgerEntry.count({ where: { itemId: item.id } }), 0);
      assert.equal(await db.journalEntry.count({ where: { memo: { contains: stamp } } }), 0);

      const kept = await db.stockLedgerEntry.create({
        data: { itemId: item.id, locationId: "loc_main", qtyBase: "7", sourceType: "STOCK_ADJUSTMENT", sourceId: stamp },
      });
      await assert.rejects(() => rebuildStockLedger({ failAfterDelete: true }), /injected rebuild failure/);
      const after = await db.stockLedgerEntry.findUnique({ where: { id: kept.id } });
      assert.equal(after?.qtyBase.toString(), "7");
    } finally {
      await db.stockLedgerEntry.deleteMany({ where: { item: { name: stamp } } });
      await db.purchaseLine.deleteMany({ where: { item: { name: stamp } } });
      await db.purchaseTransaction.deleteMany({ where: { supplier: { name: stamp } } });
      await db.item.deleteMany({ where: { name: stamp } });
      await db.supplier.deleteMany({ where: { name: stamp } });
      await db.$disconnect();
      await prisma.$disconnect();
    }
  },
);
