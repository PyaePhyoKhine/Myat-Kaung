import { rescaleUnitPrice } from "./decimalText";

export type SalePricePoint = {
  lineId: string;
  saleDate: string;
  customerId: string;
  customerName: string;
  sourceUnitId: string;
  sourceUnitLabel: string;
  sourceUnitPrice: string;
  sourceQuantityInBase: string;
  unitPrice: string;
};

export type SalePriceHistory = {
  latest: SalePricePoint | null;
  changes: SalePricePoint[];
};

/** Catalog sale price, else the current price rescaled onto the new unit, else blank. Never the purchase price. */
export function salePriceOnUnitChange(
  currentPrice: string,
  previousUnit: { quantityInBase: string } | undefined,
  nextUnit: { salePrice: string; quantityInBase: string },
): string {
  if (Number(nextUnit.salePrice) > 0) return String(nextUnit.salePrice);
  if (!previousUnit || !currentPrice.trim()) return "";
  return rescaleUnitPrice(currentPrice, previousUnit.quantityInBase, nextUnit.quantityInBase) ?? "";
}

/** Catalog sale price of the selected unit if it is above zero, else the customer's last price, else blank. Never a purchase price. */
export function salePriceOnItemPick(
  catalogSalePrice: string | number | null | undefined,
  customerLastPrice?: string | number | null,
): string {
  if (Number(catalogSalePrice) > 0) return String(catalogSalePrice);
  if (customerLastPrice == null || !String(customerLastPrice).trim()) return "";
  return String(customerLastPrice);
}
