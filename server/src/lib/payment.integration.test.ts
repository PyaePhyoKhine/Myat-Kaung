import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { RequestError } from "./http.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

function day(iso: string): Date {
  return new Date(`${iso}T12:00:00.000Z`);
}

test(
  "sale and purchase payments cannot exceed outstanding, including concurrent attempts",
  {},
  async () => {
    assignDisposableDatabase();
    const { prisma } = await import("./prisma.js");
    const { ensureChartOfAccounts } = await import("./accounting.js");
    const { recordSalePayment } = await import("../routes/sales.js");
    const { recordPurchasePayment } = await import("../routes/purchases.js");
    const stamp = `pay-${Date.now()}`;
    const saleIds: string[] = [];
    const purchaseIds: string[] = [];

    async function rejectOverpay(run: () => Promise<unknown>) {
      await assert.rejects(run, (error: unknown) => {
        assert.ok(error instanceof RequestError);
        assert.equal(error.status, 400);
        assert.equal(error.message, "ကျန်ငွေထက် မပိုရပါ");
        return true;
      });
    }

    try {
      await ensureChartOfAccounts();
      const customer = await prisma.customer.create({ data: { name: stamp } });
      const supplier = await prisma.supplier.create({ data: { name: stamp } });
      let saleSeq = 1;
      let purchaseSeq = 1;

      async function sale(total: string, returnCredit = "0") {
        const row = await prisma.saleTransaction.create({
          data: {
            customerId: customer.id,
            saleDate: day("2026-03-01"),
            sequence: saleSeq++,
            totalAmount: total,
            returnCredit,
          },
        });
        saleIds.push(row.id);
        return row;
      }

      async function purchase(total: string, returnCredit = "0") {
        const row = await prisma.purchaseTransaction.create({
          data: {
            supplierId: supplier.id,
            purchaseDate: day("2026-03-01"),
            sequence: purchaseSeq++,
            totalAmount: total,
            returnCredit,
          },
        });
        purchaseIds.push(row.id);
        return row;
      }

      function paySale(id: string, amount: string) {
        return recordSalePayment({
          transactionId: id,
          paymentDate: day("2026-03-02"),
          amount: new Prisma.Decimal(amount),
          note: null,
          moneyAccountId: null,
        });
      }

      function payPurchase(id: string, amount: string) {
        return recordPurchasePayment({
          transactionId: id,
          paymentDate: day("2026-03-02"),
          amount: new Prisma.Decimal(amount),
          note: null,
          moneyAccountId: null,
        });
      }

      const plainSale = await sale("100.00");
      await paySale(plainSale.id, "100.00");
      assert.equal((await prisma.saleTransaction.findUniqueOrThrow({ where: { id: plainSale.id } })).arStatus, "PAID");

      const partialSale = await sale("100.00");
      await paySale(partialSale.id, "40.00");
      const partialSaleRow = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: partialSale.id } });
      assert.equal(partialSaleRow.receivedAmount.toFixed(2), "40.00");
      assert.equal(partialSaleRow.arStatus, "PARTIAL");

      const returnedSale = await sale("100.00", "30.00");
      await paySale(returnedSale.id, "70.00");
      assert.equal((await prisma.saleTransaction.findUniqueOrThrow({ where: { id: returnedSale.id } })).arStatus, "PAID");
      await rejectOverpay(() => paySale(returnedSale.id, "0.01"));

      const exactSale = await sale("80.00", "25.00");
      await paySale(exactSale.id, "55.00");
      assert.equal((await prisma.saleTransaction.findUniqueOrThrow({ where: { id: exactSale.id } })).receivedAmount.toFixed(2), "55.00");
      await rejectOverpay(() => paySale(exactSale.id, "0.01"));

      const overSale = await sale("50.00");
      await rejectOverpay(() => paySale(overSale.id, "50.01"));
      assert.equal((await prisma.saleTransaction.findUniqueOrThrow({ where: { id: overSale.id } })).receivedAmount.toFixed(2), "0.00");

      const fullReturnSale = await sale("40.00", "40.00");
      await rejectOverpay(() => paySale(fullReturnSale.id, "0.01"));

      const manySale = await sale("100.00");
      await paySale(manySale.id, "30.00");
      await paySale(manySale.id, "20.00");
      await paySale(manySale.id, "50.00");
      const manySaleRow = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: manySale.id } });
      assert.equal(manySaleRow.receivedAmount.toFixed(2), "100.00");
      assert.equal(manySaleRow.arStatus, "PAID");
      await rejectOverpay(() => paySale(manySale.id, "1.00"));

      const raceSale = await sale("100.00");
      const race = await Promise.allSettled([paySale(raceSale.id, "80.00"), paySale(raceSale.id, "80.00")]);
      assert.equal(race.filter((item) => item.status === "fulfilled").length, 1);
      const rejected = race.find((item) => item.status === "rejected");
      assert.ok(rejected && rejected.status === "rejected");
      assert.ok(rejected.reason instanceof RequestError);
      assert.equal(rejected.reason.status, 400);
      const raceRow = await prisma.saleTransaction.findUniqueOrThrow({ where: { id: raceSale.id } });
      assert.equal(raceRow.receivedAmount.toFixed(2), "80.00");
      assert.equal(raceRow.arStatus, "PARTIAL");

      const plainPurchase = await purchase("100.00");
      await payPurchase(plainPurchase.id, "100.00");
      assert.equal((await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: plainPurchase.id } })).apStatus, "PAID");

      const partialPurchase = await purchase("100.00");
      await payPurchase(partialPurchase.id, "25.00");
      const partialPurchaseRow = await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: partialPurchase.id } });
      assert.equal(partialPurchaseRow.paidAmount.toFixed(2), "25.00");
      assert.equal(partialPurchaseRow.apStatus, "PARTIAL");

      const returnedPurchase = await purchase("100.00", "40.00");
      await payPurchase(returnedPurchase.id, "60.00");
      assert.equal((await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: returnedPurchase.id } })).apStatus, "PAID");
      await rejectOverpay(() => payPurchase(returnedPurchase.id, "0.01"));

      const exactPurchase = await purchase("90.00", "15.00");
      await payPurchase(exactPurchase.id, "75.00");
      await rejectOverpay(() => payPurchase(exactPurchase.id, "0.01"));

      const overPurchase = await purchase("50.00");
      await rejectOverpay(() => payPurchase(overPurchase.id, "50.01"));
      assert.equal((await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: overPurchase.id } })).paidAmount.toFixed(2), "0.00");

      const fullReturnPurchase = await purchase("40.00", "40.00");
      await rejectOverpay(() => payPurchase(fullReturnPurchase.id, "1"));

      const manyPurchase = await purchase("100.00");
      await payPurchase(manyPurchase.id, "10.00");
      await payPurchase(manyPurchase.id, "20.00");
      await payPurchase(manyPurchase.id, "70.00");
      const manyPurchaseRow = await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: manyPurchase.id } });
      assert.equal(manyPurchaseRow.paidAmount.toFixed(2), "100.00");
      assert.equal(manyPurchaseRow.apStatus, "PAID");

      const racePurchase = await purchase("100.00");
      const purchaseRace = await Promise.allSettled([
        payPurchase(racePurchase.id, "60.00"),
        payPurchase(racePurchase.id, "60.00"),
      ]);
      assert.equal(purchaseRace.filter((item) => item.status === "fulfilled").length, 1);
      const purchaseRejected = purchaseRace.find((item) => item.status === "rejected");
      assert.ok(purchaseRejected && purchaseRejected.status === "rejected");
      assert.ok(purchaseRejected.reason instanceof RequestError);
      const racePurchaseRow = await prisma.purchaseTransaction.findUniqueOrThrow({ where: { id: racePurchase.id } });
      assert.equal(racePurchaseRow.paidAmount.toFixed(2), "60.00");
      assert.equal(racePurchaseRow.apStatus, "PARTIAL");
    } finally {
      const payments = await prisma.salePayment.findMany({ where: { transactionId: { in: saleIds } }, select: { id: true } });
      const purchasePayments = await prisma.purchasePayment.findMany({
        where: { transactionId: { in: purchaseIds } },
        select: { id: true },
      });
      const sourceIds = [...payments, ...purchasePayments].map((row) => row.id);
      if (sourceIds.length > 0) {
        await prisma.journalEntry.deleteMany({ where: { sourceId: { in: sourceIds } } });
      }
      if (saleIds.length > 0) await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
      if (purchaseIds.length > 0) await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
      await prisma.customer.deleteMany({ where: { name: stamp } });
      await prisma.supplier.deleteMany({ where: { name: stamp } });
      await prisma.$disconnect();
    }
  },
);
