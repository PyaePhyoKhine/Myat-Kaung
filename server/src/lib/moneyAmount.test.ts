import assert from "node:assert/strict";
import test from "node:test";
import { RequestError } from "./http.js";
import { parseExpenseAmount } from "./moneyAmount.js";

function accepted(value: unknown, expected: string) {
  assert.equal(parseExpenseAmount(value).toFixed(2), expected);
}

function rejected(value: unknown) {
  assert.throws(() => parseExpenseAmount(value), (error: unknown) => {
    assert.ok(error instanceof RequestError);
    assert.equal(error.status, 400);
    assert.equal(/prisma|sql|stack/i.test(error.message), false);
    return true;
  });
}

test("expense amount keeps exact positive money within Decimal(18,2)", () => {
  accepted("15", "15.00");
  accepted("15.1", "15.10");
  accepted("15.10", "15.10");
  accepted("0.01", "0.01");
  accepted(12.5, "12.50");
  accepted("9999999999999999.99", "9999999999999999.99");
});

test("expense amount rejects overflow, extra precision, and malformed values before insert", () => {
  for (const value of ["0", "-1", "15.129", "10000000000000000", "1e2", "1E-3", "NaN", "Infinity", "12abc", "", ".5", "01"]) {
    rejected(value);
  }
  rejected(Number.NaN);
  rejected(Number.POSITIVE_INFINITY);
});
