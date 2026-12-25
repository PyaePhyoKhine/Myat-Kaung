import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import { Prisma } from "@prisma/client";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

function day(iso: string): Date {
  return new Date(`${iso}T12:00:00.000Z`);
}

function isCheckViolation(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  const meta = error.meta as { code?: string } | undefined;
  if (meta?.code === "23514" || error.code === "23514") return true;
  return /23514|check constraint/i.test(error.message);
}

test("CHECK constraints reject invalid sale/purchase lines, payments, and journal lines", async () => {
  assignDisposableDatabase();
  const { prisma } = await import("./prisma.js");
  const { ensureChartOfAccounts } = await import("./accounting.js");
  const { defaultCashMoneyAccountId } = await import("./shopSettings.js");
  const stamp = `chk-${Date.now()}`;
  const saleIds: string[] = [];
  const purchaseIds: string[] = [];
  const itemIds: string[] = [];
  const userIds: string[] = [];

  try {
    await ensureChartOfAccounts();
    const cashId = await defaultCashMoneyAccountId();
    const customer = await prisma.customer.create({ data: { name: stamp } });
    const supplier = await prisma.supplier.create({ data: { name: stamp } });
    const item = await prisma.item.create({
      data: {
        name: stamp,
        units: {
          create: {
            code: "pcs",
            label: "ခု",
            quantityInBase: "1",
            purchasePrice: "10",
            salePrice: "20",
          },
        },
      },
      include: { units: true },
    });
    itemIds.push(item.id);
    const unitId = item.units[0]!.id;

    const sale = await prisma.saleTransaction.create({
      data: {
        customerId: customer.id,
        saleDate: day("2026-05-01"),
        sequence: 1,
        totalAmount: "20",
      },
    });
    saleIds.push(sale.id);

    const purchase = await prisma.purchaseTransaction.create({
      data: {
        supplierId: supplier.id,
        purchaseDate: day("2026-05-01"),
        sequence: 1,
        totalAmount: "10",
      },
    });
    purchaseIds.push(purchase.id);

    await assert.rejects(
      () =>
        prisma.saleLine.create({
          data: {
            transactionId: sale.id,
            itemId: item.id,
            unitId,
            quantity: "0",
            unitPrice: "20",
            discountPercent: "0",
            lineAmount: "0",
          },
        }),
      isCheckViolation,
    );

    await assert.rejects(
      () =>
        prisma.saleLine.create({
          data: {
            transactionId: sale.id,
            itemId: item.id,
            unitId,
            quantity: "1",
            unitPrice: "20",
            discountPercent: "101",
            lineAmount: "20",
          },
        }),
      isCheckViolation,
    );

    await assert.rejects(
      () =>
        prisma.saleLine.create({
          data: {
            transactionId: sale.id,
            itemId: item.id,
            unitId,
            quantity: "1",
            unitPrice: "-1",
            discountPercent: "0",
            lineAmount: "-1",
          },
        }),
      isCheckViolation,
    );

    await assert.rejects(
      () =>
        prisma.purchaseLine.create({
          data: {
            transactionId: purchase.id,
            itemId: item.id,
            unitId,
            quantity: "-1",
            unitPrice: "10",
            discountPercent: "0",
            lineAmount: "-10",
          },
        }),
      isCheckViolation,
    );

    await assert.rejects(
      () =>
        prisma.salePayment.create({
          data: {
            transactionId: sale.id,
            paymentDate: day("2026-05-02"),
            amount: "0",
            moneyAccountId: cashId,
          },
        }),
      isCheckViolation,
    );

    await assert.rejects(
      () =>
        prisma.purchasePayment.create({
          data: {
            transactionId: purchase.id,
            paymentDate: day("2026-05-02"),
            amount: "-5",
            moneyAccountId: cashId,
          },
        }),
      isCheckViolation,
    );

    const account = await prisma.account.findFirstOrThrow({ where: { active: true } });
    const entry = await prisma.journalEntry.create({
      data: {
        number: 9_000_000 + (Date.now() % 100_000),
        entryDate: day("2026-05-01"),
        memo: stamp,
        sourceType: "MANUAL",
        sourceId: stamp,
      },
    });

    await assert.rejects(
      () =>
        prisma.journalLine.create({
          data: {
            entryId: entry.id,
            accountId: account.id,
            debit: "1",
            credit: "1",
          },
        }),
      isCheckViolation,
    );

    await assert.rejects(
      () =>
        prisma.journalLine.create({
          data: {
            entryId: entry.id,
            accountId: account.id,
            debit: "-1",
            credit: "0",
          },
        }),
      isCheckViolation,
    );

    const okLine = await prisma.saleLine.create({
      data: {
        transactionId: sale.id,
        itemId: item.id,
        unitId,
        quantity: "1",
        unitPrice: "20",
        discountPercent: "0",
        lineAmount: "20",
      },
    });
    assert.ok(okLine.id);

    const user = await prisma.user.create({
      data: { email: `${stamp}@example.com`, passwordHash: "x", name: stamp, role: "ADMIN" },
    });
    userIds.push(user.id);
    const audit = await prisma.auditLog.create({
      data: {
        userId: user.id,
        userEmail: user.email,
        action: "CREATE",
        resource: "check_constraints_test",
        resourceId: okLine.id,
      },
    });
    await prisma.user.delete({ where: { id: user.id } });
    userIds.length = 0;
    const kept = await prisma.auditLog.findUniqueOrThrow({ where: { id: audit.id } });
    assert.equal(kept.userId, null);
    assert.equal(kept.userEmail, user.email);

    await prisma.journalEntry.delete({ where: { id: entry.id } });
  } finally {
    if (saleIds.length) {
      await prisma.salePayment.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleLine.deleteMany({ where: { transactionId: { in: saleIds } } });
      await prisma.saleTransaction.deleteMany({ where: { id: { in: saleIds } } });
    }
    if (purchaseIds.length) {
      await prisma.purchasePayment.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseLine.deleteMany({ where: { transactionId: { in: purchaseIds } } });
      await prisma.purchaseTransaction.deleteMany({ where: { id: { in: purchaseIds } } });
    }
    if (itemIds.length) {
      await prisma.itemUnit.deleteMany({ where: { itemId: { in: itemIds } } });
      await prisma.item.deleteMany({ where: { id: { in: itemIds } } });
    }
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.customer.deleteMany({ where: { name: stamp } });
    await prisma.supplier.deleteMany({ where: { name: stamp } });
    await prisma.auditLog.deleteMany({ where: { resource: "check_constraints_test" } });
  }
});
