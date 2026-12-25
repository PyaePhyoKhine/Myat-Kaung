import { Prisma } from "@prisma/client";
import { RequestError } from "./http.js";
import type { Db } from "./prisma.js";

const ENTRY_SOURCE_CUSTOMER_INVOICE_T1 = "CUSTOMER_INVOICE_T1";
const ENTRY_SOURCE_COMPANY_INVOICE_T3 = "COMPANY_INVOICE_T3";

export const APPLIED_RETURN_DELETE_BLOCK =
  "ဒီဘောက်ချာမှာ ပြန်အမ်းနှုတ်ထားသည့်စာရင်း ရှိနေလို့ ဖျက်၍မရပါ";
export const APPLIED_RETURN_EDIT_BLOCK =
  "ဒီဘောက်ချာမှာ ပြန်အမ်းနှုတ်ထားသည့်စာရင်း ရှိနေလို့ ပြင်၍မရပါ";

function money(value: Prisma.Decimal | string | number | null | undefined): Prisma.Decimal {
  return new Prisma.Decimal(new Prisma.Decimal(String(value ?? 0)).toDecimalPlaces(2).toString());
}

function discountedTotal(gross: Prisma.Decimal, percent: Prisma.Decimal | string | number | null | undefined): Prisma.Decimal {
  let discount = new Prisma.Decimal(String(percent ?? 0));
  if (discount.lt(0)) discount = new Prisma.Decimal(0);
  if (discount.gt(100)) discount = new Prisma.Decimal(100);
  const factor = new Prisma.Decimal(1).sub(discount.div(100));
  return money(gross.mul(factor));
}

export async function countSaleAppliedReturns(db: Db, transactionId: string): Promise<number> {
  return db.salesReturn.count({ where: { appliedToTransactionId: transactionId } });
}

export async function countPurchaseAppliedReturns(db: Db, transactionId: string): Promise<number> {
  return db.purchaseReturn.count({ where: { appliedToTransactionId: transactionId } });
}

export async function assertSaleAppliedDelete(db: Db, transactionId: string): Promise<void> {
  if ((await countSaleAppliedReturns(db, transactionId)) > 0) {
    throw new RequestError(409, APPLIED_RETURN_DELETE_BLOCK);
  }
}

export async function assertPurchaseAppliedDelete(db: Db, transactionId: string): Promise<void> {
  if ((await countPurchaseAppliedReturns(db, transactionId)) > 0) {
    throw new RequestError(409, APPLIED_RETURN_DELETE_BLOCK);
  }
}

export async function assertSaleAppliedEdit(db: Db, transactionId: string): Promise<void> {
  if ((await countSaleAppliedReturns(db, transactionId)) > 0) {
    throw new RequestError(409, APPLIED_RETURN_EDIT_BLOCK);
  }
}

export async function assertPurchaseAppliedEdit(db: Db, transactionId: string): Promise<void> {
  if ((await countPurchaseAppliedReturns(db, transactionId)) > 0) {
    throw new RequestError(409, APPLIED_RETURN_EDIT_BLOCK);
  }
}

export async function projectSaleTotal(
  db: Db,
  transactionId: string,
  opts: {
    omitLineId?: string;
    replaceLineId?: string;
    replaceAmount?: Prisma.Decimal;
    headerDiscount?: Prisma.Decimal | string | number | null;
  } = {},
): Promise<Prisma.Decimal> {
  const tx = await db.saleTransaction.findUnique({
    where: { id: transactionId },
    select: { entrySource: true, saleSubtotalDiscountPercent: true },
  });
  const lines = await db.saleLine.findMany({
    where: { transactionId },
    select: { id: true, lineAmount: true },
  });
  let gross = new Prisma.Decimal(0);
  for (const line of lines) {
    if (opts.omitLineId && line.id === opts.omitLineId) continue;
    if (opts.replaceLineId && line.id === opts.replaceLineId && opts.replaceAmount != null) {
      gross = gross.add(opts.replaceAmount);
    } else {
      gross = gross.add(line.lineAmount);
    }
  }
  if (tx?.entrySource === ENTRY_SOURCE_CUSTOMER_INVOICE_T1) {
    return discountedTotal(gross, opts.headerDiscount ?? tx.saleSubtotalDiscountPercent);
  }
  return money(gross);
}

export async function projectPurchaseTotal(
  db: Db,
  transactionId: string,
  opts: {
    omitLineId?: string;
    replaceLineId?: string;
    replaceAmount?: Prisma.Decimal;
    headerDiscount?: Prisma.Decimal | string | number | null;
  } = {},
): Promise<Prisma.Decimal> {
  const tx = await db.purchaseTransaction.findUnique({
    where: { id: transactionId },
    select: { entrySource: true, supplierSubtotalDiscountPercent: true },
  });
  const lines = await db.purchaseLine.findMany({
    where: { transactionId },
    select: { id: true, lineAmount: true },
  });
  let gross = new Prisma.Decimal(0);
  for (const line of lines) {
    if (opts.omitLineId && line.id === opts.omitLineId) continue;
    if (opts.replaceLineId && line.id === opts.replaceLineId && opts.replaceAmount != null) {
      gross = gross.add(opts.replaceAmount);
    } else {
      gross = gross.add(line.lineAmount);
    }
  }
  if (tx?.entrySource === ENTRY_SOURCE_COMPANY_INVOICE_T3) {
    return discountedTotal(gross, opts.headerDiscount ?? tx.supplierSubtotalDiscountPercent);
  }
  return money(gross);
}

export async function assertSaleTotalCoversAppliedCredit(
  db: Db,
  transactionId: string,
  nextTotal: Prisma.Decimal,
): Promise<void> {
  if ((await countSaleAppliedReturns(db, transactionId)) === 0) return;
  const [tx, paid] = await Promise.all([
    db.saleTransaction.findUnique({
      where: { id: transactionId },
      select: { returnCredit: true, receivedAmount: true },
    }),
    db.salePayment.aggregate({ where: { transactionId }, _sum: { amount: true } }),
  ]);
  if (!tx) return;
  const settled = money(paid._sum.amount ?? tx.receivedAmount);
  const floor = settled.add(money(tx.returnCredit));
  if (money(nextTotal).lt(floor)) {
    throw new RequestError(409, APPLIED_RETURN_EDIT_BLOCK);
  }
}

export async function assertPurchaseTotalCoversAppliedCredit(
  db: Db,
  transactionId: string,
  nextTotal: Prisma.Decimal,
): Promise<void> {
  if ((await countPurchaseAppliedReturns(db, transactionId)) === 0) return;
  const [tx, paid] = await Promise.all([
    db.purchaseTransaction.findUnique({
      where: { id: transactionId },
      select: { returnCredit: true, paidAmount: true },
    }),
    db.purchasePayment.aggregate({ where: { transactionId }, _sum: { amount: true } }),
  ]);
  if (!tx) return;
  const settled = money(paid._sum.amount ?? tx.paidAmount);
  const floor = settled.add(money(tx.returnCredit));
  if (money(nextTotal).lt(floor)) {
    throw new RequestError(409, APPLIED_RETURN_EDIT_BLOCK);
  }
}
