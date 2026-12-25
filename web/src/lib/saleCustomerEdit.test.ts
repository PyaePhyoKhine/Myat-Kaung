import { expect, test } from "vitest";
import {
  assignCustomer,
  assignSaleItem,
  commitRowSaleWrite,
  draftCustomerText,
  matchCustomerText,
  prepareSaleRow,
  saveAllSaleWrite,
  transactionAfterSave,
  type SaleWriteRow,
} from "./saleCustomerEdit";

const customers = [
  { id: "cust-a", name: "Alpha" },
  { id: "cust-b", name: "Beta" },
];

function savedRow(): SaleWriteRow {
  return {
    customerId: "cust-a",
    customerText: "Alpha",
    itemId: "item-1",
    unitId: "unit-1",
    quantity: "2",
    unitPrice: "10",
    discountPercent: "0",
    saleDate: "2026-07-15",
    lineId: "line-1",
    transactionId: "tx-1",
    buyerId: "buyer-1",
  };
}

test("autocomplete selection keeps the saved line and switches customer", () => {
  const drafted = draftCustomerText(savedRow(), "Beta");
  expect(drafted.customerId).toBe("cust-a");
  expect(drafted.lineId).toBe("line-1");
  expect(drafted.transactionId).toBe("tx-1");

  const selected = assignCustomer(drafted, customers[1]!);
  expect(selected.customerId).toBe("cust-b");
  expect(selected.customerText).toBe("Beta");
  expect(selected.lineId).toBe("line-1");
  expect(selected.transactionId).toBe("tx-1");
  expect(selected.quantity).toBe("2");
});

test("typed text followed by blur matching keeps the saved line", () => {
  const drafted = draftCustomerText(savedRow(), "beta");
  const matched = matchCustomerText(drafted, "beta", customers);
  expect(matched.createName).toBeNull();
  expect(matched.row.customerId).toBe("cust-b");
  expect(matched.row.lineId).toBe("line-1");
  expect(matched.row.transactionId).toBe("tx-1");

  const ready = prepareSaleRow(drafted, customers);
  expect(ready.customerId).toBe("cust-b");
  expect(ready.lineId).toBe("line-1");
});

test("a newly created customer stays on the existing line", () => {
  const typed = matchCustomerText(savedRow(), "Gamma Traders", customers);
  expect(typed.createName).toBe("Gamma Traders");
  expect(typed.row.lineId).toBe("line-1");
  expect(typed.row.transactionId).toBe("tx-1");

  const created = assignCustomer(typed.row, { id: "cust-c", name: "Gamma Traders" });
  expect(created.customerId).toBe("cust-c");
  expect(created.customerText).toBe("Gamma Traders");
  expect(created.lineId).toBe("line-1");
  expect(created.transactionId).toBe("tx-1");
});

test("saveAll and Ctrl+Enter both patch the saved line with the new customer", () => {
  const row = assignCustomer(draftCustomerText(savedRow(), "Beta"), customers[1]!);
  const saveAll = saveAllSaleWrite(row, { sequence: 3, locationId: "loc-1" });
  const commitRow = commitRowSaleWrite(row, { sequence: 3, locationId: "loc-1" });

  expect(saveAll.method).toBe("PATCH");
  expect(commitRow.method).toBe("PATCH");
  expect(saveAll.path).toBe("/api/sales/lines/line-1");
  expect(commitRow.path).toBe("/api/sales/lines/line-1");
  expect(saveAll.json.customerId).toBe("cust-b");
  expect(commitRow.json.customerId).toBe("cust-b");
  expect(saveAll.json.itemId).toBe("item-1");
  expect(commitRow.json.itemId).toBe("item-1");
  expect(saveAll.json.sequence).toBe(3);
  expect(commitRow.json.sequence).toBe(3);
  expect(saveAll.json).not.toHaveProperty("entrySource");
  expect(commitRow.json).not.toHaveProperty("entrySource");
  expect(transactionAfterSave("tx-1", { transactionId: "tx-9" })).toBe("tx-9");
  expect(transactionAfterSave("tx-1", {})).toBe("tx-1");
});

test("changing the item keeps the saved line and patches that item", () => {
  const changed = assignSaleItem(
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
  expect(changed.customerId).toBe("cust-a");

  const saveAll = saveAllSaleWrite(changed, { sequence: 1, locationId: "loc-1" });
  const commitRow = commitRowSaleWrite(changed, { sequence: 1, locationId: "loc-1" });
  expect(saveAll.method).toBe("PATCH");
  expect(commitRow.method).toBe("PATCH");
  expect(saveAll.path).toBe("/api/sales/lines/line-1");
  expect(saveAll.json.itemId).toBe("item-2");
  expect(commitRow.json.itemId).toBe("item-2");
  expect(saveAll.json.customerId).toBe("cust-a");
  expect(commitRow.json.customerId).toBe("cust-a");
  expect(saveAll.json.unitId).toBe("unit-2");
  expect(saveAll.json).not.toHaveProperty("entrySource");
});

test("a row without a saved line still posts once and does not reuse another line id", () => {
  const row = { ...savedRow(), lineId: undefined, transactionId: undefined, customerId: "cust-b", customerText: "Beta" };
  const saveAll = saveAllSaleWrite(row, { sequence: 3, locationId: "loc-1" });
  const commitRow = commitRowSaleWrite(row, { sequence: 3, locationId: "loc-1" });
  expect(saveAll.method).toBe("POST");
  expect(commitRow.method).toBe("POST");
  expect(saveAll.json.customerId).toBe("cust-b");
  expect(saveAll.json.entrySource).toBe("GRID");
  expect(commitRow.json.entrySource).toBeUndefined();
  expect(commitRow.json.buyerId).toBe("buyer-1");
});
