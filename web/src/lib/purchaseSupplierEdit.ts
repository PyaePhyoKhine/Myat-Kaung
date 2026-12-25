export type SupplierParty = { id: string; name: string; code?: string };

export type SupplierLineRow = {
  supplierId: string;
  supplierText: string;
  lineId?: string;
  transactionId?: string;
};

export type PurchaseWriteRow = SupplierLineRow & {
  itemId: string;
  unitId: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  purchaseDate: string;
  buyerId?: string;
};

export type PurchaseLineWrite = {
  method: "PATCH" | "POST";
  path: string;
  json: Record<string, unknown>;
};

export function normalizeText(value: string): string {
  return value.trim().toLowerCase();
}

export function displayLabel(party: { name: string; code?: string }): string {
  return party.code?.trim() ? `${party.code} - ${party.name}` : party.name;
}

export function findBestMatch<T extends { name: string; code?: string }>(list: T[], raw: string): T | undefined {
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
 * Typing updates the visible text. A non-empty draft keeps the current supplier id so a selection
 * can tell what changed. Clearing the cell drops only that id; the saved line id stays.
 */
export function draftSupplierText<T extends SupplierLineRow>(row: T, text: string): T {
  if (!text.trim()) {
    return { ...row, supplierText: text, supplierId: "", lineId: row.lineId, transactionId: row.transactionId };
  }
  return { ...row, supplierText: text, lineId: row.lineId, transactionId: row.transactionId };
}

/** Point a saved row at another item without turning it into a new purchase line. */
export function assignPurchaseItem<T extends { lineId?: string; transactionId?: string; importKey?: string }>(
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

/** Point a saved row at another supplier without turning it into a new purchase line. */
export function assignSupplier<T extends SupplierLineRow>(row: T, supplier: SupplierParty): T {
  return {
    ...row,
    supplierId: supplier.id,
    supplierText: displayLabel(supplier),
    lineId: row.lineId,
    transactionId: row.transactionId,
  };
}

export function matchSupplierText<T extends SupplierLineRow>(
  row: T,
  typed: string,
  suppliers: SupplierParty[],
): { row: T; createName: string | null } {
  const text = typed.trim();
  if (!text) {
    return {
      row: { ...row, supplierId: "", supplierText: "", lineId: row.lineId, transactionId: row.transactionId },
      createName: null,
    };
  }
  const found = findBestMatch(suppliers, text);
  if (!found) {
    return {
      row: { ...row, supplierText: text, lineId: row.lineId, transactionId: row.transactionId },
      createName: text,
    };
  }
  return { row: assignSupplier(row, found), createName: null };
}

function supplierTextMatches(supplier: SupplierParty, text: string): boolean {
  const typed = normalizeText(text);
  if (!typed) return false;
  return (
    typed === normalizeText(displayLabel(supplier)) ||
    typed === normalizeText(supplier.name) ||
    (Boolean(supplier.code) && typed === normalizeText(supplier.code ?? ""))
  );
}

/** Resolve the supplier that Save should persist from the row the user is looking at. */
export function resolveSupplierForSave(
  row: SupplierLineRow,
  suppliers: SupplierParty[],
): { id: string; text: string } | null {
  const text = row.supplierText.trim();
  const current = row.supplierId ? suppliers.find((supplier) => supplier.id === row.supplierId) : undefined;
  if (current && (!text || supplierTextMatches(current, text))) {
    return { id: current.id, text: displayLabel(current) };
  }
  if (!text) return current ? { id: current.id, text: displayLabel(current) } : null;
  const found = findBestMatch(suppliers, text);
  if (!found) return null;
  return { id: found.id, text: displayLabel(found) };
}

export function preparePurchaseRow<T extends SupplierLineRow>(row: T, suppliers: SupplierParty[]): T {
  const resolved = resolveSupplierForSave(row, suppliers);
  if (!resolved) return { ...row, supplierId: "", lineId: row.lineId, transactionId: row.transactionId };
  return {
    ...row,
    supplierId: resolved.id,
    supplierText: resolved.text,
    lineId: row.lineId,
    transactionId: row.transactionId,
  };
}

export function transactionAfterSave(current: string | undefined, saved: { transactionId?: unknown }): string | undefined {
  return typeof saved.transactionId === "string" && saved.transactionId.length > 0 ? saved.transactionId : current;
}

function linePayload(row: PurchaseWriteRow): {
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

export function purchaseLineWrite(
  row: PurchaseWriteRow,
  ctx: { sequence: number; locationId?: string; entrySource?: string },
): PurchaseLineWrite {
  const payload = linePayload(row);
  if (row.lineId) {
    return {
      method: "PATCH",
      path: `/api/purchases/lines/${row.lineId}`,
      json: {
        quantity: payload.quantity,
        unitPrice: payload.unitPrice,
        discountPercent: payload.discountPercent,
        unitId: payload.unitId,
        purchaseDate: row.purchaseDate,
        sequence: ctx.sequence,
        supplierId: row.supplierId,
        itemId: row.itemId,
      },
    };
  }
  const json: Record<string, unknown> = {
    supplierId: row.supplierId,
    purchaseDate: row.purchaseDate,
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
  return { method: "POST", path: "/api/purchases/lines", json };
}

/** Save button. Existing lines patch; new lines post as a grid voucher. */
export function saveAllPurchaseWrite(
  row: PurchaseWriteRow,
  ctx: { sequence: number; locationId?: string },
): PurchaseLineWrite {
  return purchaseLineWrite(row, { ...ctx, entrySource: "GRID" });
}

/** Ctrl+Enter. Same supplier update as Save, without forcing an entry source on a brand-new line. */
export function commitRowPurchaseWrite(
  row: PurchaseWriteRow,
  ctx: { sequence: number; locationId?: string },
): PurchaseLineWrite {
  return purchaseLineWrite(row, ctx);
}
