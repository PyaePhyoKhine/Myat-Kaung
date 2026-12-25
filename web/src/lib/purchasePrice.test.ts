import { expect, test } from "vitest";
import { rescaleUnitPrice } from "./decimalText";
import { latestPriceForCurrentUnit, voucherPriceAfterEdit, type VoucherPriceUnit } from "./purchasePrice";

const units: VoucherPriceUnit[] = [
  { id: "pc", quantityInBase: "1", purchasePrice: "99" },
  { id: "pk", quantityInBase: "6", purchasePrice: "500" },
  { id: "ctn", quantityInBase: "48", purchasePrice: "4000" },
];

test("unit price rescales across piece, pack, and carton without using the catalog price", () => {
  expect(rescaleUnitPrice("10.00", "1", "48")).toBe("480.00");
  expect(rescaleUnitPrice("480", "48", "1")).toBe("10.00");
  expect(rescaleUnitPrice("10.00", "6", "1")).toBe("1.67");
  expect(rescaleUnitPrice("10.00", "6", "48")).toBe("80.00");
  expect(rescaleUnitPrice("", "1", "48")).toBeNull();
  expect(rescaleUnitPrice("10", "0", "1")).toBeNull();
});

test("a newly selected voucher item asks for the latest price and keeps the catalog price until that returns", () => {
  const next = voucherPriceAfterEdit({
    previous: { itemId: "", unitId: "", unitPrice: "" },
    patch: { itemId: "item-1" },
    units,
  });
  expect(next).toEqual({ itemId: "item-1", unitId: "pc", unitPrice: "99", fillLatest: true });
});

test("changing the voucher unit rescales the current price and does not ask for the catalog price", () => {
  const next = voucherPriceAfterEdit({
    previous: { itemId: "item-1", unitId: "pc", unitPrice: "10.00" },
    patch: { unitId: "ctn" },
    units,
  });
  expect(next).toEqual({ itemId: "item-1", unitId: "ctn", unitPrice: "480.00", fillLatest: false });
});

const piecePurchase = { sourceUnitPrice: "10.00", sourceQuantityInBase: "1" };

test("a late latest-price response converts into the unit selected while the request was in flight", () => {
  const price = latestPriceForCurrentUnit({
    requestedItemId: "item-1",
    requestedEpoch: 1,
    latest: piecePurchase,
    liveItemId: "item-1",
    liveUnitQuantityInBase: "48",
    liveEpoch: 1,
    priceEdited: false,
    savedLine: false,
    imported: false,
  });
  expect(price).toBe("480.00");
  expect(rescaleUnitPrice("10.00", "1", "6")).toBe("60.00");
  expect(
    latestPriceForCurrentUnit({
      requestedItemId: "item-1",
      requestedEpoch: 1,
      latest: { sourceUnitPrice: "480.00", sourceQuantityInBase: "48" },
      liveItemId: "item-1",
      liveUnitQuantityInBase: "6",
      liveEpoch: 1,
      priceEdited: false,
      savedLine: false,
      imported: false,
    }),
  ).toBe("60.00");
});

test("a late latest-price response does not replace a typed, saved, or imported price", () => {
  const base = {
    requestedItemId: "item-1",
    requestedEpoch: 1,
    latest: piecePurchase,
    liveItemId: "item-1",
    liveUnitQuantityInBase: "48",
    liveEpoch: 1,
  };
  expect(latestPriceForCurrentUnit({ ...base, priceEdited: true, savedLine: false, imported: false })).toBeNull();
  expect(latestPriceForCurrentUnit({ ...base, priceEdited: false, savedLine: true, imported: false })).toBeNull();
  expect(latestPriceForCurrentUnit({ ...base, priceEdited: false, savedLine: false, imported: true })).toBeNull();
});

test("an older latest-price response cannot replace a newer item selection", () => {
  expect(
    latestPriceForCurrentUnit({
      requestedItemId: "item-1",
      requestedEpoch: 1,
      latest: piecePurchase,
      liveItemId: "item-2",
      liveUnitQuantityInBase: "1",
      liveEpoch: 2,
      priceEdited: false,
      savedLine: false,
      imported: false,
    }),
  ).toBeNull();
  expect(
    latestPriceForCurrentUnit({
      requestedItemId: "item-2",
      requestedEpoch: 1,
      latest: piecePurchase,
      liveItemId: "item-2",
      liveUnitQuantityInBase: "1",
      liveEpoch: 2,
      priceEdited: false,
      savedLine: false,
      imported: false,
    }),
  ).toBeNull();
});

test("a typed unit price and a repeated unit selection stay as entered", () => {
  expect(
    voucherPriceAfterEdit({
      previous: { itemId: "item-1", unitId: "pc", unitPrice: "10.00" },
      patch: { unitPrice: "11.50" },
      units,
    }).unitPrice,
  ).toBe("11.50");
  expect(
    voucherPriceAfterEdit({
      previous: { itemId: "item-1", unitId: "pc", unitPrice: "11.50" },
      patch: { unitId: "pc" },
      units,
    }),
  ).toEqual({ itemId: "item-1", unitId: "pc", unitPrice: "11.50", fillLatest: false });
});
