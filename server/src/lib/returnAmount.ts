import { Prisma } from "@prisma/client";

export function money2(value: Prisma.Decimal | string | number): Prisma.Decimal {
  return new Prisma.Decimal(new Prisma.Decimal(String(value)).toDecimalPlaces(2).toString());
}

export type ReturnShare = {
  lineAmount: Prisma.Decimal | string | number;
  quantity: Prisma.Decimal | string | number;
  returnQuantity: Prisma.Decimal | string | number;
};

/** Invoice credit for a return. Amounts stay aligned with `lines`. Zero means that line is not returned. */
export function invoiceReturnAmounts(
  voucherTotal: Prisma.Decimal | string | number,
  lines: ReturnShare[],
): { total: Prisma.Decimal; lineAmounts: Prisma.Decimal[] } {
  const gross = lines.reduce((sum, line) => sum.add(new Prisma.Decimal(String(line.lineAmount))), new Prisma.Decimal(0));
  const shares = lines.map((line) => {
    const quantity = new Prisma.Decimal(String(line.quantity));
    const returning = new Prisma.Decimal(String(line.returnQuantity));
    if (!returning.gt(0) || !quantity.gt(0)) return { included: returning.gt(0), share: new Prisma.Decimal(0) };
    return { included: true, share: money2(new Prisma.Decimal(String(line.lineAmount)).mul(returning).div(quantity)) };
  });
  const returned = shares.filter((row) => row.included);
  const returnedGross = returned.reduce((sum, row) => sum.add(row.share), new Prisma.Decimal(0));
  const total = gross.gt(0) ? money2(new Prisma.Decimal(String(voucherTotal)).mul(returnedGross).div(gross)) : new Prisma.Decimal(0);
  let used = new Prisma.Decimal(0);
  const allocated = returned.map((row, index) => {
    const lineAmount =
      index === returned.length - 1
        ? money2(total.sub(used))
        : money2(returnedGross.gt(0) ? total.mul(row.share).div(returnedGross) : 0);
    used = used.add(lineAmount);
    return lineAmount;
  });
  let cursor = 0;
  return {
    total,
    lineAmounts: shares.map((row) => (row.included ? allocated[cursor++] ?? new Prisma.Decimal(0) : new Prisma.Decimal(0))),
  };
}
