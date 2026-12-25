export type CustomerParty = { id: string; name: string; code?: string };

export type CustomerLineRow = {
  customerId: string;
  customerText: string;
  lineId?: string;
  transactionId?: string;
};

export type SaleWriteRow = CustomerLineRow & {
  itemId: string;
  unitId: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  saleDate: string;
  buyerId?: string;
};

export type SaleLineWrite = {
  method: "PATCH" | "POST";
  path: string;
  json: Record<string, unknown>;
};

function normalizeText(value: string): string {
  return value.trim().toLowerCase();
}

function displayLabel(party: { name: string; code?: string }): string {
  return party.code?.trim() ? `${party.code} - ${party.name}` : party.name;
}

function findBestMatch<T extends { name: string; code?: string }>(list: T[], raw: string): T | undefined {
  const query = normalizeText(raw);
  if (!query) return undefined;
  return (
    list.find((row) => normalizeText(row.code ?? "") === query) ??
    list.find((row) => normalizeText(row.name) === query) ??
    list.find((row) => normalizeText(displayLabel(row)) === query) ??
    list.find((row) => normalizeText(row.code ?? "").includes(query) || normalizeText(row.name).includes(query))
  );
}

/**
 * Typing updates the visible text. A non-empty draft keeps the current customer id so a selection
 * can tell what changed. Clearing the cell drops only that id; the saved line id stays.
 */
export function draftCustomerText<T extends CustomerLineRow>(row: T, text: string): T {
  if (!text.trim()) {
    return { ...row, customerText: text, customerId: "", lineId: row.lineId, transactionId: row.transactionId };
  }
  return { ...row, customerText: text, lineId: row.lineId, transactionId: row.transactionId };
}

/** Point a saved row at another item without turning it into a new sale line. */
export function assignSaleItem<T extends { lineId?: string; transactionId?: string; importKey?: string }>(
  row: T,
  item: { itemId: string; itemName: string; unitId: string; unitPrice: string },
): T {
  return {
    ...row,
    ...item,
    discountPercent: "0",
    lineId: row.lineId,
    transactionId: row.transactionId,
    importKey: row.importKey,
  };
}

/** Point a saved row at another customer without turning it into a new sale line. */
export function assignCustomer<T extends CustomerLineRow>(row: T, customer: CustomerParty): T {
  return {
    ...row,
    customerId: customer.id,
    customerText: displayLabel(customer),
    lineId: row.lineId,
    transactionId: row.transactionId,
  };
}

export function matchCustomerText<T extends CustomerLineRow>(
  row: T,
  typed: string,
  customers: CustomerParty[],
): { row: T; createName: string | null } {
  const text = typed.trim();
  if (!text) {
    return {
      row: { ...row, customerId: "", customerText: "", lineId: row.lineId, transactionId: row.transactionId },
      createName: null,
    };
  }
  const found = findBestMatch(customers, text);
  if (!found) {
    return {
      row: { ...row, customerText: text, lineId: row.lineId, transactionId: row.transactionId },
      createName: text,
    };
  }
  return { row: assignCustomer(row, found), createName: null };
}

function customerTextMatches(customer: CustomerParty, text: string): boolean {
  const typed = normalizeText(text);
  if (!typed) return false;
  return (
    typed === normalizeText(displayLabel(customer)) ||
    typed === normalizeText(customer.name) ||
    (Boolean(customer.code) && typed === normalizeText(customer.code ?? ""))
  );
}

/** Resolve the customer that Save should persist from the row the user is looking at. */
function resolveCustomerForSave(
  row: CustomerLineRow,
  customers: CustomerParty[],
): { id: string; text: string } | null {
  const text = row.customerText.trim();
  const current = row.customerId ? customers.find((customer) => customer.id === row.customerId) : undefined;
  if (current && (!text || customerTextMatches(current, text))) {
    return { id: current.id, text: displayLabel(current) };
  }
  if (!text) return current ? { id: current.id, text: displayLabel(current) } : null;
  const found = findBestMatch(customers, text);
  if (!found) return null;
  return { id: found.id, text: displayLabel(found) };
}

export function prepareSaleRow<T extends CustomerLineRow>(row: T, customers: CustomerParty[]): T {
  const resolved = resolveCustomerForSave(row, customers);
  if (!resolved) return { ...row, customerId: "", lineId: row.lineId, transactionId: row.transactionId };
  return {
    ...row,
    customerId: resolved.id,
    customerText: resolved.text,
    lineId: row.lineId,
    transactionId: row.transactionId,
  };
}

export function transactionAfterSave(current: string | undefined, saved: { transactionId?: unknown }): string | undefined {
  return typeof saved.transactionId === "string" && saved.transactionId.length > 0 ? saved.transactionId : current;
}

function linePayload(row: SaleWriteRow): {
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  unitId: string;
} {
  const discount = String(row.discountPercent ?? "").trim().replace(/,/g, "");
  return {
    quantity: row.quantity.trim(),
    unitPrice: row.unitPrice.trim(),
    discountPercent: discount === "" ? "0" : discount,
    unitId: row.unitId,
  };
}

export function saleLineWrite(
  row: SaleWriteRow,
  ctx: { sequence: number; locationId?: string; entrySource?: string; confirmNegativeStock?: boolean },
): SaleLineWrite {
  const payload = linePayload(row);
  if (row.lineId) {
    return {
      method: "PATCH",
      path: `/api/sales/lines/${row.lineId}`,
      json: {
        quantity: payload.quantity,
        unitPrice: payload.unitPrice,
        discountPercent: payload.discountPercent,
        unitId: payload.unitId,
        saleDate: row.saleDate,
        sequence: ctx.sequence,
        customerId: row.customerId,
        itemId: row.itemId,
        ...(ctx.confirmNegativeStock ? { confirmNegativeStock: true } : {}),
      },
    };
  }
  const json: Record<string, unknown> = {
    customerId: row.customerId,
    saleDate: row.saleDate,
    sequence: ctx.sequence,
    itemId: row.itemId,
    unitId: row.unitId,
    quantity: payload.quantity,
    unitPrice: payload.unitPrice,
    discountPercent: payload.discountPercent,
  };
  if (ctx.entrySource) json.entrySource = ctx.entrySource;
  if (ctx.locationId) json.locationId = ctx.locationId;
  if (row.buyerId) json.buyerId = row.buyerId;
  if (ctx.confirmNegativeStock) json.confirmNegativeStock = true;
  return { method: "POST", path: "/api/sales/lines", json };
}

/** Save button. Existing lines patch; new lines post as a grid voucher. */
export function saveAllSaleWrite(
  row: SaleWriteRow,
  ctx: { sequence: number; locationId?: string; confirmNegativeStock?: boolean },
): SaleLineWrite {
  return saleLineWrite(row, { ...ctx, entrySource: "GRID" });
}

/** Ctrl+Enter. Same customer update as Save, without forcing an entry source on a brand-new line. */
export function commitRowSaleWrite(
  row: SaleWriteRow,
  ctx: { sequence: number; locationId?: string; confirmNegativeStock?: boolean },
): SaleLineWrite {
  return saleLineWrite(row, ctx);
}
