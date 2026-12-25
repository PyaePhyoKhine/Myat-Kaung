import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { cashDownReceiptAmount } from "./cashDownReceipt.js";

test("cash-down percent rounding cannot exceed the invoice total", () => {
  const total = new Prisma.Decimal("10.009");
  const percent = new Prisma.Decimal("99.99");
  const uncapped = new Prisma.Decimal(total.mul(percent).div(100).toDecimalPlaces(2).toString());
  assert.equal(uncapped.toFixed(2), "10.01");
  assert.equal(uncapped.gt(total), true);
  assert.equal(cashDownReceiptAmount(total, percent).toString(), "10.009");
  assert.equal(cashDownReceiptAmount(new Prisma.Decimal("10.00"), new Prisma.Decimal("99.99")).toFixed(2), "10.00");
  assert.equal(cashDownReceiptAmount(new Prisma.Decimal("10.00"), new Prisma.Decimal("50")).toFixed(2), "5.00");
  assert.equal(cashDownReceiptAmount(new Prisma.Decimal("10.00"), new Prisma.Decimal("100")).toFixed(2), "10.00");
});
