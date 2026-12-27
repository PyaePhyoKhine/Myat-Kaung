import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { assignDisposableDatabase } from "./disposableDatabase.js";

test("a statement line only matches the same account, direction, and amount", async () => {
  assignDisposableDatabase();
  const { bankMatchProblem } = await import("./bankMatch.js");
  const amount = new Prisma.Decimal("100.00");
  const statement = { moneyAccountId: "bank", direction: "IN", amount };
  const target = { moneyAccountId: "bank", direction: "IN" as const, amount };
  assert.equal(bankMatchProblem(statement, target), null);
  assert.ok(bankMatchProblem(statement, { ...target, moneyAccountId: "cash" }));
  assert.ok(bankMatchProblem(statement, { ...target, direction: "OUT" }));
  assert.ok(bankMatchProblem(statement, { ...target, amount: new Prisma.Decimal("100.01") }));
});
