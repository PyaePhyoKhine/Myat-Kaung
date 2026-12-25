import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { invoiceReturnAmounts } from "./returnAmount.js";

const decimalModule = "../../../web/src/lib/decimalText.ts";
const excelModule = "../../../web/src/lib/entryExcel.ts";
const webReturnModule = "../../../web/src/lib/returnAmount.ts";
const decimalText = (await import(decimalModule)) as {
  formatCents: (cents: bigint) => string;
  lineAmountCents: (qty: string, price: string, discount?: string) => bigint | null;
};
const entryExcel = (await import(excelModule)) as {
  parseSaleBookWorkbook: (data: ArrayBuffer) => { rows: { quantity: string | number | null; unitPrice: string | number | null }[] };
  saleBookWorkbookBytes: (rows: {
    date: string;
    customer: string;
    item: string;
    quantity: string;
    unit: string;
    unitPrice: string;
    discountPercent: string;
    buyer: string;
  }[]) => Uint8Array;
};
const webReturn = (await import(webReturnModule)) as {
  invoiceReturnAmounts: (
    voucherTotal: string,
    lines: { lineAmount: string; quantity: string; returnQuantity: string }[],
  ) => { total: number };
};

function serverLineAmount(qty: string, price: string, discount = "0"): string {
  const gross = new Prisma.Decimal(qty).mul(price);
  let rate = new Prisma.Decimal(discount || "0");
  if (rate.gt(100)) rate = new Prisma.Decimal(100);
  if (rate.lt(0)) rate = new Prisma.Decimal(0);
  const factor = new Prisma.Decimal(1).sub(rate.div(100));
  return new Prisma.Decimal(gross.mul(factor).toDecimalPlaces(2).toString()).toFixed(2);
}

const samples: [string, string, string][] = [
  ["1.005", "1", "0"],
  ["0.000001", "20", "0"],
  ["0.000001", "5000", "0"],
  ["0.000001", "4999", "0"],
  ["1", "10", "10"],
  ["3", "10", "0"],
  ["1.000001", "10.01", "0"],
  ["999999999999.999999", "0.01", "0"],
];

test("frontend line preview matches Prisma half-up money", () => {
  for (const [qty, price, discount] of samples) {
    const cents = decimalText.lineAmountCents(qty, price, discount);
    assert.ok(cents != null);
    assert.equal(decimalText.formatCents(cents), serverLineAmount(qty, price, discount));
  }
  assert.equal(serverLineAmount("1.005", "1"), "1.01");
  assert.equal(serverLineAmount("0.000001", "5000"), "0.01");
  assert.equal(serverLineAmount("0.000001", "4999"), "0.00");
});

test("frontend return split matches the server at the cent boundary", () => {
  const lines = [{ lineAmount: "0.01", quantity: "0.000001", returnQuantity: "0.000001" }];
  const server = invoiceReturnAmounts("0.01", lines);
  const browser = webReturn.invoiceReturnAmounts("0.01", lines);
  assert.equal(browser.total.toFixed(2), server.total.toFixed(2));
  assert.equal(browser.total.toFixed(2), "0.01");
});

test("sale workbook keeps a 6-decimal quantity that JavaScript number cannot round-trip", () => {
  const quantity = "999999999999.999999";
  assert.notEqual(String(Number(quantity)), quantity);
  const bytes = entryExcel.saleBookWorkbookBytes([
    {
      date: "2026-11-28",
      customer: "Precision",
      item: "Tea",
      quantity,
      unit: "ခု",
      unitPrice: "0.01",
      discountPercent: "0",
      buyer: "",
    },
  ]);
  const parsed = entryExcel.parseSaleBookWorkbook(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  assert.equal(parsed.rows[0]?.quantity, quantity);
  assert.equal(parsed.rows[0]?.unitPrice, "0.01");
});
