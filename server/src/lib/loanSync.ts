import { Prisma } from "@prisma/client";
import { RequestError } from "./http.js";
import { lockKey, type Db } from "./prisma.js";
import { syncLoanLineToLedger } from "./stockLedger.js";

export function loanStatusOf(
  remaining: Prisma.Decimal,
  converted: Prisma.Decimal,
  returned: Prisma.Decimal,
  original: Prisma.Decimal,
) {
  if (remaining.lte(0) && converted.gte(original)) return "CONVERTED";
  if (remaining.lte(0) && returned.gte(original)) return "RETURNED";
  if (remaining.lt(original)) return "PARTIAL";
  return "OPEN";
}

async function loanQtyFromLine(db: Db, loanLineId: string, quantity: Prisma.Decimal, unitId: string) {
  await lockKey(db, `loan-line:${loanLineId}`);
  const loan = await db.loanLine.findUnique({
    where: { id: loanLineId },
    include: { unit: { select: { quantityInBase: true } } },
  });
  if (!loan) throw new RequestError(400, "ချေးလိုင်း မတွေ့ပါ");
  const unit = await db.itemUnit.findUnique({ where: { id: unitId }, select: { quantityInBase: true } });
  if (!unit || unit.quantityInBase.lte(0) || loan.unit.quantityInBase.lte(0)) {
    throw new RequestError(400, "ယူနစ် မကိုက်ပါ");
  }
  const qtyBase = quantity.mul(unit.quantityInBase);
  return { loan, loanQty: qtyBase.div(loan.unit.quantityInBase) };
}

export function assertLoanLinkedItemLocked(loanLineId: string | null | undefined, itemChanged: boolean, unitChanged: boolean) {
  if (!loanLineId) return;
  if (itemChanged || unitChanged) {
    throw new RequestError(400, "ချေးမှပြောင်းထားသော စာကြောင်း၏ ပစ္စည်း သို့မဟုတ် ယူနစ်ကို ပြင်၍မရပါ");
  }
}

export async function restoreLoanFromConvertedLine(
  db: Db,
  input: { loanLineId: string | null | undefined; quantity: Prisma.Decimal; unitId: string },
) {
  if (!input.loanLineId) return null;
  const { loan, loanQty } = await loanQtyFromLine(db, input.loanLineId, input.quantity, input.unitId);
  const convertedQty = Prisma.Decimal.max(loan.convertedQty.sub(loanQty), new Prisma.Decimal(0));
  const remainingQty = loan.quantity.sub(convertedQty).sub(loan.returnedQty);
  const remainingQtyBase = remainingQty.mul(loan.unit.quantityInBase);
  await db.loanLine.update({
    where: { id: loan.id },
    data: {
      convertedQty,
      remainingQty,
      remainingQtyBase,
      status: loanStatusOf(remainingQty, convertedQty, loan.returnedQty, loan.quantity),
    },
  });
  await syncLoanLineToLedger(loan.id, db);
  return loan.itemId;
}

export async function adjustLoanForConvertedQtyChange(
  db: Db,
  input: {
    loanLineId: string | null | undefined;
    oldQuantity: Prisma.Decimal;
    newQuantity: Prisma.Decimal;
    unitId: string;
  },
) {
  if (!input.loanLineId) return null;
  if (input.oldQuantity.eq(input.newQuantity)) return null;
  const { loan, loanQty: oldLoanQty } = await loanQtyFromLine(db, input.loanLineId, input.oldQuantity, input.unitId);
  const { loanQty: newLoanQty } = await loanQtyFromLine(db, input.loanLineId, input.newQuantity, input.unitId);
  const delta = newLoanQty.sub(oldLoanQty);
  if (delta.gt(loan.remainingQty)) {
    throw new RequestError(400, "ချေးကျန်အရေအတွက်ထက် များနေသည်");
  }
  const convertedQty = loan.convertedQty.add(delta);
  const remainingQty = loan.remainingQty.sub(delta);
  const remainingQtyBase = remainingQty.mul(loan.unit.quantityInBase);
  await db.loanLine.update({
    where: { id: loan.id },
    data: {
      convertedQty,
      remainingQty,
      remainingQtyBase,
      status: loanStatusOf(remainingQty, convertedQty, loan.returnedQty, loan.quantity),
    },
  });
  await syncLoanLineToLedger(loan.id, db);
  return loan.itemId;
}
