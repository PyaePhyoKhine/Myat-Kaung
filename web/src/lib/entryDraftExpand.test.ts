import { expect, test } from "vitest";
import { expandRowsForEditing, PURCHASE_ENTRY_MIN_INITIAL_ROWS, type RowSnapshot } from "./purchaseDraft";
import { expandSaleRowsForEditing, SALE_ENTRY_MIN_INITIAL_ROWS, type SaleRowSnapshot } from "./salesDraft";

const purchaseEmpty: RowSnapshot = {
  supplierId: "",
  supplierText: "",
  itemId: "",
  itemName: "",
  unitId: "",
  quantity: "",
  unitPrice: "",
  discountPercent: "0",
  buyerId: "",
  buyerText: "",
};

const saleEmpty: SaleRowSnapshot = {
  customerId: "",
  customerText: "",
  itemId: "",
  itemName: "",
  unitId: "",
  quantity: "",
  unitPrice: "",
  buyerId: "",
  buyerText: "",
};

function purchaseFilled(lineId: string): RowSnapshot {
  return {
    supplierId: "sup-1",
    supplierText: "Alpha",
    itemId: "item-1",
    itemName: "Rice",
    unitId: "unit-1",
    quantity: "2",
    unitPrice: "10",
    discountPercent: "0",
    lineId,
    buyerId: "old-1",
    buyerText: "Old Seller",
    purchaseDate: "2026-01-15",
  };
}

function saleFilled(lineId: string): SaleRowSnapshot {
  return {
    customerId: "cust-1",
    customerText: "Beta",
    itemId: "item-1",
    itemName: "Rice",
    unitId: "unit-1",
    quantity: "2",
    unitPrice: "10",
    lineId,
    buyerId: "old-1",
    buyerText: "Old Seller",
    saleDate: "2026-01-15",
  };
}

test("expandRowsForEditing pads like today when blank is omitted", () => {
  const filled = purchaseFilled("line-1");
  const gap: RowSnapshot = { ...purchaseEmpty, buyerId: "gap-buyer", buyerText: "Gap", purchaseDate: "2020-01-01" };
  const tail = purchaseFilled("line-2");
  const rows = expandRowsForEditing([filled, gap, tail]);

  expect(rows).toHaveLength(PURCHASE_ENTRY_MIN_INITIAL_ROWS);
  expect(rows[0]).toBe(filled);
  expect(rows[1]).toBe(gap);
  expect(rows[2]).toBe(tail);
  expect(rows[3]).toEqual(purchaseEmpty);
  expect(rows[3]).not.toHaveProperty("purchaseDate");
  expect(rows[4]).toEqual(rows[3]);
  expect(rows[4]).not.toBe(rows[3]);
});

test("expandRowsForEditing puts the given date and buyer only on padded rows", () => {
  const filled = purchaseFilled("line-1");
  const gap: RowSnapshot = { ...purchaseEmpty, buyerId: "gap-buyer", buyerText: "Gap", purchaseDate: "2020-01-01" };
  const tail = purchaseFilled("line-2");
  const blank = { purchaseDate: "2026-11-02", buyerId: "me-1", buyerText: "Aye Aye" };
  const rows = expandRowsForEditing([filled, gap, tail], blank);

  expect(rows[0]).toBe(filled);
  expect(rows[0]).toMatchObject({ purchaseDate: "2026-01-15", buyerId: "old-1", buyerText: "Old Seller" });
  expect(rows[1]).toBe(gap);
  expect(rows[2]).toBe(tail);
  for (const row of rows.slice(3)) {
    expect(row).toMatchObject(blank);
    expect(row.supplierId).toBe("");
    expect(row.lineId).toBeUndefined();
  }

  const again = expandRowsForEditing([filled]);
  expect(again[1]).toEqual(purchaseEmpty);
  expect(again[1]).not.toHaveProperty("purchaseDate");
});

test("expandSaleRowsForEditing pads like today when blank is omitted", () => {
  const filled = saleFilled("line-1");
  const gap: SaleRowSnapshot = { ...saleEmpty, buyerId: "gap-buyer", buyerText: "Gap", saleDate: "2020-01-01" };
  const tail = saleFilled("line-2");
  const rows = expandSaleRowsForEditing([filled, gap, tail]);

  expect(rows).toHaveLength(SALE_ENTRY_MIN_INITIAL_ROWS);
  expect(rows[0]).toBe(filled);
  expect(rows[1]).toBe(gap);
  expect(rows[2]).toBe(tail);
  expect(rows[3]).toEqual(saleEmpty);
  expect(rows[3]).not.toHaveProperty("saleDate");
  expect(rows[4]).toEqual(rows[3]);
  expect(rows[4]).not.toBe(rows[3]);
});

test("expandSaleRowsForEditing puts the given date and buyer only on padded rows", () => {
  const filled = saleFilled("line-1");
  const gap: SaleRowSnapshot = { ...saleEmpty, buyerId: "gap-buyer", buyerText: "Gap", saleDate: "2020-01-01" };
  const tail = saleFilled("line-2");
  const blank = { saleDate: "2026-11-02", buyerId: "me-1", buyerText: "Aye Aye" };
  const rows = expandSaleRowsForEditing([filled, gap, tail], blank);

  expect(rows[0]).toBe(filled);
  expect(rows[0]).toMatchObject({ saleDate: "2026-01-15", buyerId: "old-1", buyerText: "Old Seller" });
  expect(rows[1]).toBe(gap);
  expect(rows[2]).toBe(tail);
  for (const row of rows.slice(3)) {
    expect(row).toMatchObject(blank);
    expect(row.customerId).toBe("");
    expect(row.lineId).toBeUndefined();
  }

  const again = expandSaleRowsForEditing([filled]);
  expect(again[1]).toEqual(saleEmpty);
  expect(again[1]).not.toHaveProperty("saleDate");
});
