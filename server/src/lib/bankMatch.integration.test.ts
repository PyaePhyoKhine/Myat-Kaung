import assert from "node:assert/strict";
import test from "node:test";
import { assignDisposableDatabase } from "./disposableDatabase.js";

test("a manual journal transfer matches both money accounts and is then protected", async () => {
  assignDisposableDatabase();
  const { prisma } = await import("./prisma.js");
  const { findBankMatchTarget } = await import("./bankMatch.js");
  const { createManualJournal, updateManualJournal, deleteManualJournal } = await import("./accounting.js");
  const tag = `bm${Date.now()}`;
  const make = (suffix: string) =>
    prisma.moneyAccount.create({
      data: { name: `${tag}-${suffix}`, kind: "BANK", account: { create: { code: `${tag}-${suffix}`, name: suffix, type: "ASSET" } } },
    });
  const from = await make("from");
  const to = await make("to");
  const input = {
    entryDate: "2026-01-15",
    memo: tag,
    lines: [
      { accountId: to.accountId, debit: "250" },
      { accountId: from.accountId, credit: "250" },
    ],
  };
  const journal = await createManualJournal(input);
  const day = new Date("2026-01-15T00:00:00.000Z");
  const reconciliation = await prisma.bankReconciliation.create({
    data: {
      moneyAccountId: to.id,
      periodStart: day,
      periodEnd: day,
      openingBalance: 0,
      closingBalance: 250,
      lines: { create: { lineDate: day, direction: "IN", amount: 250, description: tag } },
    },
  });
  try {
    const incoming = await findBankMatchTarget(prisma, "JOURNAL", journal.id, to.id);
    assert.equal(incoming?.direction, "IN");
    assert.equal(incoming?.amount.toFixed(2), "250.00");
    const outgoing = await findBankMatchTarget(prisma, "JOURNAL", journal.id, from.id);
    assert.equal(outgoing?.direction, "OUT");

    await prisma.bankStatementLine.updateMany({
      where: { reconciliationId: reconciliation.id },
      data: { matchedType: "JOURNAL", matchedId: journal.id },
    });
    await assert.rejects(updateManualJournal(journal.id, input));
    await assert.rejects(deleteManualJournal(journal.id));

    await prisma.bankReconciliation.delete({ where: { id: reconciliation.id } });
    await deleteManualJournal(journal.id);
  } finally {
    await prisma.bankReconciliation.deleteMany({ where: { id: reconciliation.id } });
    await prisma.journalEntry.deleteMany({ where: { id: journal.id } });
    await prisma.moneyAccount.deleteMany({ where: { id: { in: [from.id, to.id] } } });
    await prisma.account.deleteMany({ where: { id: { in: [from.accountId, to.accountId] } } });
    await prisma.$disconnect();
  }
});
