import assert from "node:assert/strict";
import test from "node:test";
import { parseStockQuantity } from "./stockQuantity.js";

function accepted(value: unknown, expected: string) {
  assert.equal(parseStockQuantity(value).toFixed(), expected);
}

function rejected(value: unknown) {
  assert.throws(() => parseStockQuantity(value));
}

test("stock quantity accepts exact positive decimals inside Decimal(18,6)", () => {
  accepted("1", "1");
  accepted("1.5", "1.5");
  accepted("0.000001", "0.000001");
  accepted(1, "1");
  accepted("999999999999.999999", "999999999999.999999");
});

test("minimum quantity may be zero and still rejects negative or excess precision", () => {
  assert.equal(parseStockQuantity("0", { allowZero: true }).toFixed(), "0");
  assert.equal(parseStockQuantity("1.5", { allowZero: true }).toFixed(), "1.5");
  rejected("0");
  rejected("-1");
});

test("stock quantity rejects zero, negative, oversized, and malformed values", () => {
  for (const value of ["0", "-1", "1.1234567", "1000000000000", "1".repeat(40), "12abc", "", "1e2", "1E-3", "NaN", "Infinity", " 1.2.3 ", ".5", "01"]) {
    rejected(value);
  }
  rejected(Number.NaN);
  rejected(Number.POSITIVE_INFINITY);
  rejected(1e21);
});
