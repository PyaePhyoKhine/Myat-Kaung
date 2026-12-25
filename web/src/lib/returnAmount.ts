import { formatCents, isPositiveDecimal, moneyShareCents } from "./decimalText";

export type ReturnShare = {
  lineAmount: string | number;
  quantity: string | number;
  returnQuantity: string | number;
};

function text(value: string | number): string {
  return typeof value === "number" ? String(value) : String(value).replace(/,/g, "");
}

function centsOf(value: string | number): bigint {
  return moneyShareCents(text(value), "1", "1") ?? 0n;
}

function fromCents(cents: bigint): number {
  return Number(formatCents(cents));
}

/** Same invoice-credit split the API saves. Amounts stay aligned with `lines`. */
export function invoiceReturnAmounts(
  voucherTotal: string | number,
  lines: ReturnShare[],
): { total: number; lineAmounts: number[] } {
  const shares = lines.map((line) => {
    const quantity = text(line.quantity);
    const returning = text(line.returnQuantity);
    if (!isPositiveDecimal(returning) || !isPositiveDecimal(quantity)) {
      return { included: isPositiveDecimal(returning), share: 0n };
    }
    return { included: true, share: moneyShareCents(text(line.lineAmount), returning, quantity) ?? 0n };
  });
  const returned = shares.filter((row) => row.included);
  const returnedGross = returned.reduce((sum, row) => sum + row.share, 0n);
  const gross = lines.reduce((sum, line) => sum + centsOf(line.lineAmount), 0n);
  const total = gross > 0n ? moneyShareCents(text(voucherTotal), formatCents(returnedGross), formatCents(gross)) ?? 0n : 0n;
  let used = 0n;
  const allocated = returned.map((row, index) => {
    const lineAmount =
      index === returned.length - 1
        ? total - used
        : returnedGross > 0n
          ? moneyShareCents(formatCents(total), formatCents(row.share), formatCents(returnedGross)) ?? 0n
          : 0n;
    used += lineAmount;
    return lineAmount;
  });
  let cursor = 0;
  return {
    total: fromCents(total),
    lineAmounts: shares.map((row) => (row.included ? fromCents(allocated[cursor++] ?? 0n) : 0)),
  };
}
