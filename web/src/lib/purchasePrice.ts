import { rescaleUnitPrice } from "./decimalText";

export type PurchasePricePoint = {
  lineId: string;
  purchaseDate: string;
  supplierId: string;
  supplierName: string;
  sourceUnitId: string;
  sourceUnitLabel: string;
  sourceUnitPrice: string;
  sourceQuantityInBase: string;
  unitPrice: string;
};

export type PurchasePriceHistory = {
  latest: PurchasePricePoint | null;
  changes: PurchasePricePoint[];
};

export type VoucherPriceUnit = {
  id: string;
  quantityInBase: string;
  purchasePrice: string;
};

export function voucherPriceAfterEdit(input: {
  previous: { itemId: string; unitId: string; unitPrice: string };
  patch: { itemId?: string; unitId?: string; unitPrice?: string };
  units: VoucherPriceUnit[];
}): { itemId: string; unitId: string; unitPrice: string; fillLatest: boolean } {
  const itemChanged = input.patch.itemId != null && input.patch.itemId !== input.previous.itemId;
  if (itemChanged) {
    const unit = input.units[0];
    return {
      itemId: input.patch.itemId ?? input.previous.itemId,
      unitId: unit?.id ?? "",
      unitPrice: unit ? String(unit.purchasePrice) : "",
      fillLatest: Boolean(unit),
    };
  }
  const unitChanged = input.patch.unitId != null && input.patch.unitId !== input.previous.unitId;
  if (unitChanged) {
    const oldUnit = input.units.find((unit) => unit.id === input.previous.unitId);
    const nextUnit = input.units.find((unit) => unit.id === input.patch.unitId);
    const scaled =
      oldUnit && nextUnit && input.previous.unitPrice.trim()
        ? rescaleUnitPrice(input.previous.unitPrice, oldUnit.quantityInBase, nextUnit.quantityInBase)
        : null;
    return {
      itemId: input.previous.itemId,
      unitId: input.patch.unitId ?? input.previous.unitId,
      unitPrice: scaled ?? input.previous.unitPrice,
      fillLatest: false,
    };
  }
  return {
    itemId: input.patch.itemId ?? input.previous.itemId,
    unitId: input.patch.unitId ?? input.previous.unitId,
    unitPrice: input.patch.unitPrice ?? input.previous.unitPrice,
    fillLatest: false,
  };
}

/**
 * Apply one in-flight latest-price response to the unit now on the row.
 * The item and unit stay as the user left them. A newer item selection, a typed
 * price, a saved voucher line, or an imported price produces no replacement.
 */
export function latestPriceForCurrentUnit(input: {
  requestedItemId: string;
  requestedEpoch: number;
  latest: { sourceUnitPrice: string; sourceQuantityInBase: string } | null;
  liveItemId: string;
  liveUnitQuantityInBase: string;
  liveEpoch: number;
  priceEdited: boolean;
  savedLine: boolean;
  imported: boolean;
}): string | null {
  if (input.priceEdited || input.savedLine || input.imported) return null;
  if (input.liveItemId !== input.requestedItemId) return null;
  if (input.liveEpoch !== input.requestedEpoch) return null;
  if (!input.latest) return null;
  return rescaleUnitPrice(input.latest.sourceUnitPrice, input.latest.sourceQuantityInBase, input.liveUnitQuantityInBase);
}
