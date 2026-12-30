import { expect, test } from "vitest";
import { salePriceOnItemPick, salePriceOnUnitChange } from "./salePrice";

const piece = { salePrice: "10", purchasePrice: "8", quantityInBase: "1" };
const pack = { salePrice: "70", purchasePrice: "40", quantityInBase: "6" };
const carton = { salePrice: "0", purchasePrice: "500", quantityInBase: "48" };
const dust = { salePrice: "0", purchasePrice: "9", quantityInBase: "0" };

test("a catalog sale price replaces the current price", () => {
  expect(salePriceOnUnitChange("12", piece, pack)).toBe("70");
});

test("no catalog sale price rescales the current price", () => {
  expect(salePriceOnUnitChange("10.00", piece, carton)).toBe("480.00");
  // Named first: the catalog unit also carries a purchase price that must be ignored.
  const noSalePrice = { salePrice: "0.00", purchasePrice: "500", quantityInBase: "48" };
  expect(salePriceOnUnitChange("70", pack, noSalePrice)).toBe("560.00");
});

test("no sale price and no rescale -> empty", () => {
  expect(salePriceOnUnitChange("10.00", piece, dust)).toBe("");
  expect(salePriceOnUnitChange("", piece, carton)).toBe("");
  expect(salePriceOnUnitChange("   ", piece, carton)).toBe("");
  expect(salePriceOnUnitChange("10.00", undefined, carton)).toBe("");
});

test("purchase price is never used", () => {
  expect(salePriceOnUnitChange("12", piece, pack)).not.toBe(pack.purchasePrice);
  expect(salePriceOnUnitChange("10.00", piece, carton)).not.toBe(carton.purchasePrice);
  expect(salePriceOnUnitChange("10.00", piece, dust)).not.toBe(dust.purchasePrice);
  const onlyPurchase = { salePrice: "0", purchasePrice: "99", quantityInBase: "1" };
  expect(salePriceOnUnitChange("", undefined, onlyPurchase)).toBe("");
});

test("catalog sale price wins even when the customer has a last price", () => {
  expect(salePriceOnItemPick("10", "77")).toBe("10");
  expect(salePriceOnItemPick("10.50", "1")).toBe("10.50");
  expect(salePriceOnItemPick(pack.salePrice, "15")).not.toBe(pack.purchasePrice);
});

test("customer price is used only when the catalog sale price is 0 or missing", () => {
  expect(salePriceOnItemPick("0", "77")).toBe("77");
  expect(salePriceOnItemPick("0.00", "77")).toBe("77");
  expect(salePriceOnItemPick("", "15")).toBe("15");
  expect(salePriceOnItemPick(undefined, "15")).toBe("15");
  expect(salePriceOnItemPick(null, "15")).toBe("15");
});

test("price stays empty when neither a catalog sale price nor a customer price exists", () => {
  expect(salePriceOnItemPick("0", null)).toBe("");
  expect(salePriceOnItemPick("0", "")).toBe("");
  expect(salePriceOnItemPick("0", "   ")).toBe("");
  expect(salePriceOnItemPick(undefined, undefined)).toBe("");
  expect(salePriceOnItemPick(null, null)).toBe("");
  expect(salePriceOnItemPick("0", null)).not.toBe(carton.purchasePrice);
});
