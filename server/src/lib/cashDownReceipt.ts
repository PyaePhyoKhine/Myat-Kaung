import { Prisma } from "@prisma/client";

/** Half-up cash-down percent of an invoice total. Rounding must not exceed the total. */
export function cashDownReceiptAmount(total: Prisma.Decimal, percent: Prisma.Decimal): Prisma.Decimal {
  if (percent.gte(100)) return total;
  let payAmt = new Prisma.Decimal(total.mul(percent).div(100).toDecimalPlaces(2).toString());
  if (payAmt.gt(total)) payAmt = total;
  return payAmt;
}
