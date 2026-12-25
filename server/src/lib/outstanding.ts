import { Prisma } from "@prisma/client";
import { RequestError } from "./http.js";

/** Money is stored as Decimal(18,2). */
export function money2(value: Prisma.Decimal | string | number): Prisma.Decimal {
  return new Prisma.Decimal(new Prisma.Decimal(String(value)).toDecimalPlaces(2).toString());
}

/** Outstanding = totalAmount − returnCredit − settled (received or paid). */
export function outstandingBalance(
  totalAmount: Prisma.Decimal | string | number,
  returnCredit: Prisma.Decimal | string | number,
  settledAmount: Prisma.Decimal | string | number,
): Prisma.Decimal {
  return money2(totalAmount).sub(money2(returnCredit)).sub(money2(settledAmount));
}

/** Payment sum and outstanding for a session row. Ignores the stored paid/received column. */
export function sessionMoney(
  totalAmount: Prisma.Decimal | string | number,
  returnCredit: Prisma.Decimal | string | number,
  paid: Prisma.Decimal | string | number,
): { paidAmount: string; outstanding: string } {
  const settled = money2(paid);
  return {
    paidAmount: settled.toFixed(2),
    outstanding: outstandingBalance(totalAmount, returnCredit, settled).toFixed(2),
  };
}

export function parsePositivePaymentAmount(raw: number | string): Prisma.Decimal {
  let amount: Prisma.Decimal;
  try {
    amount = new Prisma.Decimal(String(raw).trim());
  } catch {
    throw new RequestError(400, "Amount must be positive");
  }
  if (!amount.isFinite() || amount.lte(0)) {
    throw new RequestError(400, "Amount must be positive");
  }
  return money2(amount);
}

export function assertWithinOutstanding(amount: Prisma.Decimal, due: Prisma.Decimal): void {
  if (amount.gt(money2(due))) {
    throw new RequestError(400, "ကျန်ငွေထက် မပိုရပါ");
  }
}
