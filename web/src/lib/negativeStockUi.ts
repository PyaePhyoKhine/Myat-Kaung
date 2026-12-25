import { ApiError } from "../api";

export type StockShortage = {
  itemName: string;
  onHandBase: string;
  requestedQty: string;
  unitLabel: string;
  requestedBase: string;
  baseUnitLabel: string;
};

export function isNegativeStockWarn(error: unknown): error is ApiError & { shortages: StockShortage[] } {
  return error instanceof ApiError && error.status === 409 && Array.isArray((error as ApiError & { shortages?: unknown }).shortages);
}

export function shortageMessage(shortages: StockShortage[]): string {
  return shortages
    .map(
      (row) =>
        `${row.itemName}: လက်ကျန် ${row.onHandBase} ${row.baseUnitLabel}၊ ရောင်းမည် ${row.requestedQty} ${row.unitLabel} (${row.requestedBase} ${row.baseUnitLabel})`,
    )
    .join("။ ");
}
