import assert from "node:assert/strict";
import test from "node:test";
import { assignDisposableDatabase } from "./disposableDatabase.js";

test("dated entry routes report the date to remember", async () => {
  assignDisposableDatabase();
  const { entryDateOf } = await import("./rememberDate.js");
  assert.equal(entryDateOf("/api/cash/expenses", { expenseDate: "2026-01-05" }), "2026-01-05");
  assert.equal(entryDateOf("/api/sales/transactions/a1/payments", { paymentDate: "2026-01-06" }), "2026-01-06");
  assert.equal(entryDateOf("/api/returns/purchases/?x=1", { returnDate: "2026-01-07" }), "2026-01-07");
  assert.equal(entryDateOf("/api/reports", { expenseDate: "2026-01-05" }), null);
  assert.equal(entryDateOf("/api/cash/expenses", { expenseDate: "today" }), null);
});
