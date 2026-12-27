import { Prisma } from "@prisma/client";
import { syncPurchaseJournal, syncSaleJournal } from "./accounting.js";
import { prisma, type Db } from "./prisma.js";

const ENTRY_COMPANY_INVOICE_T3 = "COMPANY_INVOICE_T3";
const ENTRY_CUSTOMER_INVOICE_T1 = "CUSTOMER_INVOICE_T1";

export async function recalcPurchaseTransactionTotal(
  transactionId: string,
  db: Db = prisma,
  confirmNegativeStock = false,
  /** false: the caller replays FIFO first, then posts the journal itself. */
  syncJournal = true,
) {
  const tx = await db.purchaseTransaction.findUnique({
    where: { id: transactionId },
    select: { entrySource: true, supplierSubtotalDiscountPercent: true },
  });
  const agg = await db.purchaseLine.aggregate({
    where: { transactionId },
    _sum: { lineAmount: true },
  });
  const gross = new Prisma.Decimal(String(agg._sum.lineAmount ?? 0));
  let total: Prisma.Decimal = gross;
  if (tx?.entrySource === ENTRY_COMPANY_INVOICE_T3) {
    let d = new Prisma.Decimal(String(tx.supplierSubtotalDiscountPercent ?? 0));
    if (d.lt(0)) d = new Prisma.Decimal(0);
    if (d.gt(100)) d = new Prisma.Decimal(100);
    const factor = new Prisma.Decimal(1).sub(d.div(100));
    total = new Prisma.Decimal(gross.mul(factor).toDecimalPlaces(2).toString());
  }
  await db.purchaseTransaction.update({
    where: { id: transactionId },
    data: { totalAmount: total },
  });
  if (syncJournal) await syncPurchaseJournal(transactionId, db, false, confirmNegativeStock);
  return total;
}

export async function recalcSaleTransactionTotal(
  transactionId: string,
  db: Db = prisma,
  confirmNegativeStock = false,
  /** false: the caller replays FIFO first, then posts the journal itself. */
  syncJournal = true,
) {
  const tx = await db.saleTransaction.findUnique({
    where: { id: transactionId },
    select: { entrySource: true, saleSubtotalDiscountPercent: true },
  });
  const agg = await db.saleLine.aggregate({
    where: { transactionId },
    _sum: { lineAmount: true },
  });
  const gross = new Prisma.Decimal(String(agg._sum.lineAmount ?? 0));
  let total: Prisma.Decimal = gross;
  if (tx?.entrySource === ENTRY_CUSTOMER_INVOICE_T1) {
    let d = new Prisma.Decimal(String(tx.saleSubtotalDiscountPercent ?? 0));
    if (d.lt(0)) d = new Prisma.Decimal(0);
    if (d.gt(100)) d = new Prisma.Decimal(100);
    const factor = new Prisma.Decimal(1).sub(d.div(100));
    total = new Prisma.Decimal(gross.mul(factor).toDecimalPlaces(2).toString());
  }
  await db.saleTransaction.update({
    where: { id: transactionId },
    data: { totalAmount: total },
  });
  if (syncJournal) await syncSaleJournal(transactionId, db, false, confirmNegativeStock);
  return total;
}
