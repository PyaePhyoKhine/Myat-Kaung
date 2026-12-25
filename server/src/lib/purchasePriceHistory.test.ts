import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { comparableBasePrice, convertUnitPrice, latestPriceChanges } from "./purchasePriceHistory.js";

const piece = new Prisma.Decimal(1);
const pack = new Prisma.Decimal(6);
const carton = new Prisma.Decimal(48);

test("base prices use the same half-up 2-decimal rounding as roundedMoney", () => {
  assert.equal(comparableBasePrice(new Prisma.Decimal("10.00"), piece).toFixed(2), "10.00");
  assert.equal(comparableBasePrice(new Prisma.Decimal("480.00"), carton).toFixed(2), "10.00");
  assert.equal(comparableBasePrice(new Prisma.Decimal("10.00"), pack).toFixed(2), "1.67");
  assert.equal(comparableBasePrice(new Prisma.Decimal("1.67"), piece).toFixed(2), "1.67");
  assert.equal(comparableBasePrice(new Prisma.Decimal("481.00"), carton).toFixed(2), "10.02");
  assert.equal(comparableBasePrice(new Prisma.Decimal("1.005"), piece).toFixed(2), "1.01");
});

test("unit conversion keeps full precision until the final unit price", () => {
  assert.equal(convertUnitPrice(new Prisma.Decimal("10.00"), piece, carton).toFixed(2), "480.00");
  assert.equal(convertUnitPrice(new Prisma.Decimal("480.00"), carton, piece).toFixed(2), "10.00");
  assert.equal(convertUnitPrice(new Prisma.Decimal("10.00"), pack, piece).toFixed(2), "1.67");
  assert.equal(convertUnitPrice(new Prisma.Decimal("10.00"), pack, carton).toFixed(2), "80.00");
});

test("price changes are the purchases that differ from the previous purchase, newest five first", () => {
  const lines = [
    { id: "jan", base: "10.00" },
    { id: "feb", base: "10.00" },
    { id: "mar", base: "12.00" },
    { id: "apr", base: "12.00" },
    { id: "may", base: "10.00" },
    { id: "extra", base: "11.00" },
  ];
  const selected = latestPriceChanges(lines, (line) => new Prisma.Decimal(line.base));
  assert.deepEqual(selected.map((line) => line.id), ["extra", "may", "mar", "jan"]);

  const seven = ["1", "2", "3", "4", "5", "6", "7"].map((id) => ({ id }));
  const newest = latestPriceChanges(seven, (line) => new Prisma.Decimal(line.id));
  assert.deepEqual(newest.map((line) => line.id), ["7", "6", "5", "4", "3"]);
});
