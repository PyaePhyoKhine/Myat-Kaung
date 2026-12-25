import { expect, test } from "vitest";
import {
  assignPurchaseItem,
  assignSupplier,
  commitRowPurchaseWrite,
  draftSupplierText,
  matchSupplierText,
  preparePurchaseRow,
  saveAllPurchaseWrite,
  transactionAfterSave,
  type PurchaseWriteRow,
} from "./purchaseSupplierEdit";

const suppliers = [
  { id: "sup-a", name: "Alpha" },
  { id: "sup-b", name: "Beta" },
];

function savedRow(): PurchaseWriteRow {
  return {
    supplierId: "sup-a",
    supplierText: "Alpha",
    itemId: "item-1",
    unitId: "unit-1",
    quantity: "2",
    unitPrice: "10",
    discountPercent: "0",
    purchaseDate: "2026-07-15",
    lineId: "line-1",
    transactionId: "tx-1",
    buyerId: "buyer-1",
  };
}

test("autocomplete selection keeps the saved line and switches supplier", () => {
  const drafted = draftSupplierText(savedRow(), "Beta");
  expect(drafted.supplierId).toBe("sup-a");
  expect(drafted.lineId).toBe("line-1");
  expect(drafted.transactionId).toBe("tx-1");

  const selected = assignSupplier(drafted, suppliers[1]!);
  expect(selected.supplierId).toBe("sup-b");
  expect(selected.supplierText).toBe("Beta");
  expect(selected.lineId).toBe("line-1");
  expect(selected.transactionId).toBe("tx-1");
  expect(selected.quantity).toBe("2");
});

test("typed text followed by blur matching keeps the saved line", () => {
  const drafted = draftSupplierText(savedRow(), "beta");
  const matched = matchSupplierText(drafted, "beta", suppliers);
  expect(matched.createName).toBeNull();
  expect(matched.row.supplierId).toBe("sup-b");
  expect(matched.row.lineId).toBe("line-1");
  expect(matched.row.transactionId).toBe("tx-1");

  const ready = preparePurchaseRow(drafted, suppliers);
  expect(ready.supplierId).toBe("sup-b");
  expect(ready.lineId).toBe("line-1");
});

test("a newly created supplier stays on the existing line", () => {
  const typed = matchSupplierText(savedRow(), "Gamma Traders", suppliers);
  expect(typed.createName).toBe("Gamma Traders");
  expect(typed.row.lineId).toBe("line-1");
  expect(typed.row.transactionId).toBe("tx-1");

  const created = assignSupplier(typed.row, { id: "sup-c", name: "Gamma Traders" });
  expect(created.supplierId).toBe("sup-c");
  expect(created.supplierText).toBe("Gamma Traders");
  expect(created.lineId).toBe("line-1");
  expect(created.transactionId).toBe("tx-1");
});

test("saveAll and Ctrl+Enter both patch the saved line with the new supplier", () => {
  const row = assignSupplier(draftSupplierText(savedRow(), "Beta"), suppliers[1]!);
  const saveAll = saveAllPurchaseWrite(row, { sequence: 3, locationId: "loc-1" });
  const commitRow = commitRowPurchaseWrite(row, { sequence: 3, locationId: "loc-1" });

  expect(saveAll.method).toBe("PATCH");
  expect(commitRow.method).toBe("PATCH");
  expect(saveAll.path).toBe("/api/purchases/lines/line-1");
  expect(commitRow.path).toBe("/api/purchases/lines/line-1");
  expect(saveAll.json.supplierId).toBe("sup-b");
  expect(commitRow.json.supplierId).toBe("sup-b");
  expect(saveAll.json.sequence).toBe(3);
  expect(commitRow.json.sequence).toBe(3);
  expect(saveAll.json).not.toHaveProperty("entrySource");
  expect(commitRow.json).not.toHaveProperty("entrySource");
  expect(transactionAfterSave("tx-1", { transactionId: "tx-9" })).toBe("tx-9");
  expect(transactionAfterSave("tx-1", {})).toBe("tx-1");
});

test("changing the item keeps the saved line and patches that item", () => {
  const changed = assignPurchaseItem(
    { ...savedRow(), importKey: "import-1" },
    { itemId: "item-2", itemName: "Soap", unitId: "unit-2", unitPrice: "15" },
  );
  expect(changed.itemId).toBe("item-2");
  expect(changed.unitId).toBe("unit-2");
  expect(changed.unitPrice).toBe("15");
  expect(changed.discountPercent).toBe("0");
  expect(changed.lineId).toBe("line-1");
  expect(changed.transactionId).toBe("tx-1");
  expect(changed.importKey).toBe("import-1");
  expect(changed.supplierId).toBe("sup-a");

  const saveAll = saveAllPurchaseWrite(changed, { sequence: 1, locationId: "loc-1" });
  const commitRow = commitRowPurchaseWrite(changed, { sequence: 1, locationId: "loc-1" });
  expect(saveAll.method).toBe("PATCH");
  expect(commitRow.method).toBe("PATCH");
  expect(saveAll.path).toBe("/api/purchases/lines/line-1");
  expect(saveAll.json.itemId).toBe("item-2");
  expect(commitRow.json.itemId).toBe("item-2");
  expect(saveAll.json.unitId).toBe("unit-2");
  expect(saveAll.json).not.toHaveProperty("entrySource");
});

test("a row without a saved line still posts once and does not reuse another line id", () => {
  const row = { ...savedRow(), lineId: undefined, transactionId: undefined, supplierId: "sup-b", supplierText: "Beta" };
  const saveAll = saveAllPurchaseWrite(row, { sequence: 3, locationId: "loc-1" });
  const commitRow = commitRowPurchaseWrite(row, { sequence: 3, locationId: "loc-1" });
  expect(saveAll.method).toBe("POST");
  expect(commitRow.method).toBe("POST");
  expect(saveAll.json.supplierId).toBe("sup-b");
  expect(saveAll.json.entrySource).toBe("GRID");
  expect(commitRow.json.entrySource).toBeUndefined();
  expect(commitRow.json.buyerId).toBe("buyer-1");
});
