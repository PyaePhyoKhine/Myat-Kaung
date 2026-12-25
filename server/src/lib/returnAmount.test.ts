import assert from "node:assert/strict";
import test from "node:test";
import { invoiceReturnAmounts } from "./returnAmount.js";

const webModule = "../../../web/src/lib/returnAmount.ts";
const web = (await import(webModule)) as {
  invoiceReturnAmounts: (
    voucherTotal: string | number,
    lines: { lineAmount: string; quantity: string; returnQuantity: string }[],
  ) => { total: number; lineAmounts: number[] };
};

const samples = [
  {
    total: "20.00",
    lines: [
      { lineAmount: "10.00", quantity: "3", returnQuantity: "1" },
      { lineAmount: "10.00", quantity: "1", returnQuantity: "0" },
    ],
  },
  {
    total: "15.00",
    lines: [
      { lineAmount: "10.00", quantity: "3", returnQuantity: "2" },
      { lineAmount: "10.00", quantity: "3", returnQuantity: "0" },
    ],
  },
  {
    total: "30.00",
    lines: [
      { lineAmount: "10.00", quantity: "1", returnQuantity: "1" },
      { lineAmount: "20.00", quantity: "2", returnQuantity: "1" },
    ],
  },
  {
    total: "10.00",
    lines: [{ lineAmount: "10.00", quantity: "3", returnQuantity: "3" }],
  },
];

test("preview invoice credit matches the saved return split", () => {
  for (const sample of samples) {
    const server = invoiceReturnAmounts(sample.total, sample.lines);
    const browser = web.invoiceReturnAmounts(sample.total, sample.lines);
    assert.equal(browser.total.toFixed(2), server.total.toFixed(2));
    assert.deepEqual(
      browser.lineAmounts.map((amount) => amount.toFixed(2)),
      server.lineAmounts.map((amount) => amount.toFixed(2)),
    );
  }
  const partial = invoiceReturnAmounts("10.00", [{ lineAmount: "10.00", quantity: "3", returnQuantity: "1" }]);
  assert.equal(partial.total.toFixed(2), "3.33");
  const full = invoiceReturnAmounts("20.00", [{ lineAmount: "20.00", quantity: "4", returnQuantity: "4" }]);
  assert.equal(full.total.toFixed(2), "20.00");
  const pack = invoiceReturnAmounts("60.00", [{ lineAmount: "60.00", quantity: "6", returnQuantity: "2" }]);
  assert.equal(pack.total.toFixed(2), "20.00");
});
