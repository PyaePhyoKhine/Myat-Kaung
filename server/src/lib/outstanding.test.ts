import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { RequestError } from "./http.js";
import { assertWithinOutstanding, outstandingBalance, parsePositivePaymentAmount, sessionMoney } from "./outstanding.js";

const payStatusModule = "../../../web/src/lib/payStatus.ts";
const frontend = (await import(payStatusModule)) as {
  outstandingAmount: (
    totalAmount: string | number,
    returnCredit: string | number | null | undefined,
    settledAmount: string | number | null | undefined,
  ) => number;
};
const { outstandingAmount } = frontend;

const cases: Array<[string, string, string, string]> = [
  ["100.00", "0.00", "0.00", "100.00"],
  ["100.00", "0.00", "40.00", "60.00"],
  ["100.00", "30.00", "20.00", "50.00"],
  ["100.00", "30.00", "70.00", "0.00"],
  ["100.00", "100.00", "0.00", "0.00"],
  ["80.00", "25.50", "10.25", "44.25"],
];

test("outstanding subtracts return credit and settled amount at currency precision", () => {
  for (const [total, credit, settled, expected] of cases) {
    assert.equal(outstandingBalance(total, credit, settled).toFixed(2), expected);
    assert.equal(outstandingAmount(total, credit, settled).toFixed(2), expected);
  }
});

test("session money uses the payment sum, not a stored paid column", () => {
  assert.deepEqual(sessionMoney("100.10", "0.20", "0.40"), { paidAmount: "0.40", outstanding: "99.50" });
  assert.deepEqual(sessionMoney("40.00", "0", 0), { paidAmount: "0.00", outstanding: "40.00" });
  assert.deepEqual(sessionMoney("0.10", "0.00", "0.20"), { paidAmount: "0.20", outstanding: "-0.10" });
});

test("frontend outstanding matches the server formula", () => {
  for (const [total, credit, settled] of cases) {
    const server = outstandingBalance(total, credit, settled).toFixed(2);
    const browser = outstandingAmount(total, credit, settled).toFixed(2);
    assert.equal(browser, server);
  }
});

test("payment amount rejects zero, negative, and invalid values", () => {
  assert.equal(parsePositivePaymentAmount("10.5").toFixed(2), "10.50");
  assert.equal(parsePositivePaymentAmount(1).toFixed(2), "1.00");
  for (const raw of [0, -1, "0", "-5", "abc", "", "  "]) {
    assert.throws(() => parsePositivePaymentAmount(raw as number), (error: unknown) => {
      assert.ok(error instanceof RequestError);
      assert.equal(error.status, 400);
      assert.equal(error.message, "Amount must be positive");
      return true;
    });
  }
});

test("payment above outstanding is rejected and an exact remainder is allowed", () => {
  const due = outstandingBalance("100", "30", "20");
  assert.equal(due.toFixed(2), "50.00");
  assert.doesNotThrow(() => assertWithinOutstanding(new Prisma.Decimal("50.00"), due));
  assert.throws(() => assertWithinOutstanding(new Prisma.Decimal("50.01"), due), (error: unknown) => {
    assert.ok(error instanceof RequestError);
    assert.equal(error.status, 400);
    return true;
  });
  assert.throws(() => assertWithinOutstanding(parsePositivePaymentAmount("1"), outstandingBalance("100", "100", "0")));
});
