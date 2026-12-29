import { Prisma } from "@prisma/client";
import { RequestError } from "./http.js";
import { lockKey, type Db } from "./prisma.js";

export type BankMatchType =
  | "EXPENSE"
  | "SALE_PAYMENT"
  | "PURCHASE_PAYMENT"
  | "OPENING_STOCK_PAYMENT"
  | "SALES_RETURN"
  | "PURCHASE_RETURN"
  | "JOURNAL";

export type BankMatchTarget = { moneyAccountId: string | null; direction: "IN" | "OUT"; amount: Prisma.Decimal };

/** Matching and deleting the same record take this lock, so they cannot cross each other. */
export async function lockBankMatch(db: Db, type: BankMatchType, id: string): Promise<void> {
  await lockKey(db, `bank-match:${type}:${id}`);
}

export async function findBankMatchTarget(
  db: Db,
  type: BankMatchType,
  id: string,
  /** The account being reconciled. A journal can touch two money accounts. */
  moneyAccountId?: string,
): Promise<BankMatchTarget | null> {
  const where = { id };
  const of = (direction: "IN" | "OUT", row: { moneyAccountId: string | null } | null, amount?: Prisma.Decimal) =>
    row && amount ? { moneyAccountId: row.moneyAccountId, direction, amount } : null;
  switch (type) {
    case "EXPENSE": {
      const row = await db.expenseVoucher.findUnique({ where });
      return of("OUT", row, row?.amount);
    }
    case "SALE_PAYMENT": {
      const row = await db.salePayment.findUnique({ where });
      return of("IN", row, row?.amount);
    }
    case "PURCHASE_PAYMENT": {
      const row = await db.purchasePayment.findUnique({ where });
      return of("OUT", row, row?.amount);
    }
    case "OPENING_STOCK_PAYMENT": {
      const row = await db.openingStockPayment.findUnique({ where });
      return of("OUT", row, row?.amount);
    }
    case "SALES_RETURN": {
      const row = await db.salesReturn.findUnique({ where });
      return of("OUT", row, row?.refundAmount);
    }
    case "PURCHASE_RETURN": {
      const row = await db.purchaseReturn.findUnique({ where });
      return of("IN", row, row?.refundAmount);
    }
    case "JOURNAL": {
      const account = await db.moneyAccount.findUnique({ where: { id: moneyAccountId ?? "" } });
      if (!account) return null;
      const entry = await db.journalEntry.findFirst({
        where: { id, sourceType: "MANUAL" },
        include: { lines: { where: { accountId: account.accountId } } },
      });
      const net = entry?.lines.reduce((sum, line) => sum.add(line.debit).sub(line.credit), new Prisma.Decimal(0));
      if (!net || net.eq(0)) return null;
      return { moneyAccountId: account.id, direction: net.gt(0) ? "IN" : "OUT", amount: net.abs() };
    }
  }
}

/** Why a statement line cannot be matched to this record, or null when it can. */
export function bankMatchProblem(
  statement: { moneyAccountId: string; direction: string; amount: Prisma.Decimal },
  target: BankMatchTarget,
): string | null {
  if (target.moneyAccountId !== statement.moneyAccountId) return "ငွေအကောင့် မတူပါ";
  if (target.direction !== statement.direction) return "ငွေဝင်/ငွေထွက် မတူပါ";
  if (!target.amount.eq(statement.amount)) return "ပမာဏ မတူပါ";
  return null;
}

/** Call inside the delete transaction, before the records are removed. */
export async function assertNotBankMatched(db: Db, type: BankMatchType, ids: string[]): Promise<void> {
  if (!ids.length) return;
  for (const id of [...ids].sort()) await lockBankMatch(db, type, id);
  const matched = await db.bankStatementLine.findFirst({
    where: { matchedType: type, matchedId: { in: ids } },
    select: { id: true },
  });
  if (matched) {
    throw new RequestError(409, "ဘဏ်စာရင်းနှင့် တွဲထား၍ ဖျက်/ပြင်၍ မရပါ။ ငွေသား/ဘဏ် စာမျက်နှာတွင် အတွဲကို အရင်ဖြုတ်ပါ။");
  }
}
