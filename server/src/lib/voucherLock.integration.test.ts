import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { assignDisposableDatabase } from "./disposableDatabase.js";

if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test("a sale payment waits for the voucher lock that returns hold", async () => {
  assignDisposableDatabase();
  const { prisma, lockKey } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { recordSalePayment } = await import("../routes/sales.js");
  const day = new Date("2026-03-01T12:00:00.000Z");
  await ensureChartOfAccounts();
  const customer = await prisma.customer.create({ data: { name: `lock-${Date.now()}` } });
  const sale = await prisma.saleTransaction.create({
    data: { customerId: customer.id, saleDate: day, sequence: 1, totalAmount: "100" },
  });
  let payment: Promise<{ id: string }> | undefined;
  try {
    let settled = false;
    await prisma.$transaction(async (tx) => {
      await lockKey(tx, `sale-voucher:${sale.id}`);
      payment = recordSalePayment({
        transactionId: sale.id, paymentDate: day, amount: new Prisma.Decimal("100"), note: null, moneyAccountId: null,
      });
      void payment.finally(() => { settled = true; }).catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.equal(settled, false, "payment must wait while the voucher is locked");
    });
    await payment;
  } finally {
    await payment?.catch(() => undefined);
    const rows = await prisma.salePayment.findMany({ where: { transactionId: sale.id }, select: { id: true } });
    await prisma.journalEntry.deleteMany({ where: { sourceType: "SALE_PAYMENT", sourceId: { in: rows.map((row) => row.id) } } });
    await prisma.salePayment.deleteMany({ where: { transactionId: sale.id } });
    await prisma.saleTransaction.delete({ where: { id: sale.id } });
    await prisma.customer.delete({ where: { id: customer.id } });
  }
});
