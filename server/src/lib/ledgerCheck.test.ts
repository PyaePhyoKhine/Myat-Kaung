import assert from "node:assert/strict";
import test from "node:test";
import { diffLedger } from "./ledgerDiff.js";

test("ledger diff reports missing, extra, and mismatched rows", () => {
  const expected = new Map([
    ["PURCHASE_LINE:a", { itemId: "item", locationId: "loc", qty: "1.000000" }],
    ["SALE_LINE:b", { itemId: "item", locationId: "loc", qty: "-1.000000" }],
  ]);
  const actual = new Map([
    ["PURCHASE_LINE:a", { itemId: "item", locationId: "other", qty: "1.000000" }],
    ["SALE_LINE:c", { itemId: "item", locationId: "loc", qty: "-1.000000" }],
  ]);
  const check = diffLedger(expected, actual);
  assert.equal(check.ok, false);
  assert.deepEqual(check.missing, ["SALE_LINE:b"]);
  assert.deepEqual(check.extra, ["SALE_LINE:c"]);
  assert.deepEqual(check.mismatch, ["PURCHASE_LINE:a"]);
});
