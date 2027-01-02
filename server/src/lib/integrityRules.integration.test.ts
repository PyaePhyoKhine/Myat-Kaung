import assert from "node:assert/strict";
import test from "node:test";
import { assignDisposableDatabase } from "./disposableDatabase.js";

if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test("the database rejects unbalanced journals, foreign units, and wrong loan parties", async () => {
  assignDisposableDatabase();
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const stamp = `rules-${Date.now()}`;
  const day = new Date("2026-05-01T12:00:00.000Z");
  const unit = { code: "pcs", label: "ခု", quantityInBase: "1", purchasePrice: "1", salePrice: "1" };
  await ensureChartOfAccounts();
  const account = await prisma.account.findFirstOrThrow({ where: { active: true } });
  const customer = await prisma.customer.create({ data: { name: stamp } });
  const first = await prisma.item.create({ data: { name: `${stamp}-a`, units: { create: unit } }, include: { units: true } });
  const second = await prisma.item.create({ data: { name: `${stamp}-b`, units: { create: unit } }, include: { units: true } });
  const sale = await prisma.saleTransaction.create({
    data: { customerId: customer.id, saleDate: day, sequence: 1, totalAmount: "1" },
  });
  try {
    await assert.rejects(prisma.journalEntry.create({
      data: {
        number: 8_000_000 + (Date.now() % 100_000), entryDate: day, memo: stamp, sourceType: "MANUAL", sourceId: stamp,
        lines: { create: [{ accountId: account.id, debit: "1", credit: "0" }] },
      },
    }));
    assert.equal(await prisma.journalEntry.count({ where: { sourceId: stamp } }), 0);

    await assert.rejects(prisma.saleLine.create({
      data: {
        transactionId: sale.id, itemId: first.id, unitId: second.units[0]!.id,
        quantity: "1", unitPrice: "1", discountPercent: "0", lineAmount: "1",
      },
    }));

    await assert.rejects(prisma.loanVoucher.create({
      data: { partyType: "CUSTOMER", loanDate: day, sequence: 9999, locationId: "loc_main" },
    }));
  } finally {
    await prisma.saleTransaction.delete({ where: { id: sale.id } });
    await prisma.item.deleteMany({ where: { id: { in: [first.id, second.id] } } });
    await prisma.customer.delete({ where: { id: customer.id } });
  }
});
