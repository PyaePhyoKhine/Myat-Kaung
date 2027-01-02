import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { coercedIntegerNumber, integerNumber } from "../lib/zod3Compatibility.js";
import { PAYMENT_LIST_LIMIT_DEFAULT, moneyText, paymentRangeWhere, queryPaymentDatePartyGroups, summarizeAccounts } from "../lib/paymentList.js";
import { cashDownReceiptAmount } from "../lib/cashDownReceipt.js";
import { assertWithinOutstanding, outstandingBalance, parsePositivePaymentAmount, sessionMoney } from "../lib/outstanding.js";
import { lockKey, prisma, runTx, type Db } from "../lib/prisma.js";
import { assertNotBankMatched } from "../lib/bankMatch.js";
import { dateOnlySchema, parseDateOnly } from "../lib/dates.js";
import { RequestError, oneParam } from "../lib/http.js";
import { parseStockQuantity } from "../lib/stockQuantity.js";
import { assertPostableBaseQuantity, assertPostableMoney, discountedMoney } from "../lib/postingGuard.js";
import { comparableBasePrice, convertUnitPrice, latestPriceChanges } from "../lib/purchasePriceHistory.js";
import { recalcSaleTransactionTotal } from "../lib/totals.js";
import {
  removeJournal,
  syncSaleJournal,
  syncSalePayment,
  syncSalePaymentsForTransaction,
} from "../lib/accounting.js";
import {
  removeSaleLineLedger,
  syncSaleLineToLedger,
} from "../lib/stockLedger.js";
import { replayItems } from "../lib/fifo.js";
import { adjustLoanForConvertedQtyChange, assertLoanLinkedItemLocked, restoreLoanFromConvertedLine } from "../lib/loanSync.js";
import { assertOutboundStock, assertOutboundStockLines, lockStockKeys, sendStockError } from "../lib/negativeStock.js";
import { loadShopSettings, rememberVoucherDate, resolveMoneyAccountId } from "../lib/shopSettings.js";
import { resolveLocationId } from "../lib/inventory.js";
import { auditFromRequest } from "../lib/auditLog.js";
import { applyBookOrder } from "../lib/bookOrder.js";
import {
  APPLIED_RETURN_DELETE_BLOCK,
  APPLIED_RETURN_EDIT_BLOCK,
  assertSaleAppliedDelete,
  assertSaleAppliedEdit,
  assertSaleTotalCoversAppliedCredit,
  countSaleAppliedReturns,
  projectSaleTotal,
} from "../lib/appliedReturnGuard.js";
import { assignOwnBuyer, hidesRow, scopedBuyerId } from "../lib/permissions.js";
import { forbidReadOnlyWrites, getAuth, requireAuth, requireModule } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);
router.use(requireModule("sales"));
router.use(forbidReadOnlyWrites);

function dateKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** Move an existing sale onto another date / sequence / customer. Null when nothing changed. */
async function relocateSale(
  id: string,
  next: { saleDate?: string; sequence?: number; customerId?: string },
): Promise<{ status: number; error: string } | null> {
  if (next.saleDate == null && next.sequence == null && next.customerId == null) return null;
  const existing = await prisma.saleTransaction.findUnique({ where: { id } });
  if (!existing) return { status: 404, error: "Not found" };
  const date = next.saleDate != null ? parseDateOnly(next.saleDate) : existing.saleDate;
  const sequence = next.sequence ?? existing.sequence;
  const customerId = next.customerId ?? existing.customerId;
  if (
    customerId === existing.customerId &&
    sequence === existing.sequence &&
    dateKey(date) === dateKey(existing.saleDate)
  ) {
    return null;
  }
  if ((await countSaleAppliedReturns(prisma, id)) > 0) {
    return { status: 409, error: APPLIED_RETURN_EDIT_BLOCK };
  }
  const clash = await prisma.saleTransaction.findFirst({
    where: { customerId, saleDate: date, sequence, NOT: { id } },
    select: { id: true },
  });
  if (clash) {
    return { status: 409, error: "ဒီ ဝယ်သူ၊ ရက်စွဲ၊ အမှတ်စဉ် နဲ့ စာရင်းရှိပြီးသားပါ။" };
  }
  try {
    await runTx(prisma, async (tx) => {
      await lockKey(tx, `sale:${customerId}:${dateKey(date)}:${sequence}`);
      const again = await tx.saleTransaction.findFirst({
        where: { customerId, saleDate: date, sequence, NOT: { id } },
        select: { id: true },
      });
      if (again) throw new RequestError(409, "ဒီ ဝယ်သူ၊ ရက်စွဲ၊ အမှတ်စဉ် နဲ့ စာရင်းရှိပြီးသားပါ။");
      await tx.saleTransaction.update({
        where: { id },
        data: { customerId, saleDate: date, sequence },
      });
      await syncSaleJournal(id, tx);
    });
  } catch (e) {
    if (e instanceof RequestError) return { status: e.status, error: e.message };
    throw e;
  }
  return null;
}

const SALE_SLOT_TAKEN = "ဒီရက်စွဲမှာ တစ်ခြားအရောင်းရှိပြီးသားပါ။ Sequence ပြောင်းပါ။";
const CUSTOMER_MISSING = "ဝယ်သူ/ဖောက်သည် မတွေ့ပါ။";
const CUSTOMER_RECEIPT_BLOCK = "ငွေရစာရင်းရှိလို့ ဝယ်သူ/ဖောက်သည် မပြောင်းနိုင်ပါ";
const CUSTOMER_RETURN_BLOCK = "ပြန်အမ်းစာရင်းရှိလို့ ဝယ်သူ/ဖောက်သည် မပြောင်းနိုင်ပါ";
const WAREHOUSE_MISMATCH = "ဂိုဒေါင်မတူလို့ ဝယ်သူ/ဖောက်သည် မပြောင်းနိုင်ပါ";

type MoveBlock = { status: number; error: string };

async function placeSaleLineOnTransaction(db: Db, lineId: string, sourceId: string, targetId: string): Promise<void> {
  if (targetId === sourceId) return;
  const maxSort = await db.saleLine.aggregate({
    where: { transactionId: targetId },
    _max: { sortOrder: true },
  });
  await db.saleLine.update({
    where: { id: lineId },
    data: { transactionId: targetId, sortOrder: (maxSort._max.sortOrder ?? -1) + 1 },
  });
  await recalcSaleTransactionTotal(sourceId, db);
  await refreshReceivableStatus(sourceId, db);
  await recalcSaleTransactionTotal(targetId, db);
  await refreshReceivableStatus(targetId, db);
  await syncSaleLineToLedger(lineId, db);
}

async function deleteEmptySaleTransaction(db: Db, transactionId: string): Promise<void> {
  const [lines, payments, returns, appliedReturns] = await Promise.all([
    db.saleLine.count({ where: { transactionId } }),
    db.salePayment.count({ where: { transactionId } }),
    db.salesReturn.count({ where: { saleId: transactionId } }),
    countSaleAppliedReturns(db, transactionId),
  ]);
  if (lines > 0 || payments > 0 || returns > 0 || appliedReturns > 0) return;
  await removeJournal("SALE", transactionId, db);
  await db.saleTransaction.delete({ where: { id: transactionId } });
}

/** Move one line to another date, sequence, or customer. Sibling lines stay on the original voucher. */
async function moveSaleLine(
  lineId: string,
  next: { saleDate?: string; sequence?: number; customerId?: string },
  db: Db,
  blockTarget?: (buyerId: string | null) => MoveBlock | null,
): Promise<MoveBlock | null> {
  if (next.saleDate == null && next.sequence == null && next.customerId == null) return null;
  const line = await db.saleLine.findUnique({
    where: { id: lineId },
    include: { transaction: true },
  });
  if (!line) return { status: 404, error: "Not found" };
  const date = next.saleDate != null ? parseDateOnly(next.saleDate) : line.transaction.saleDate;
  const sequence = next.sequence ?? line.transaction.sequence;
  const customerId = next.customerId ?? line.transaction.customerId;
  const customerChanges = customerId !== line.transaction.customerId;
  const placementChanges =
    sequence !== line.transaction.sequence || dateKey(date) !== dateKey(line.transaction.saleDate);
  if (!customerChanges && !placementChanges) return null;

  if (!customerChanges) {
    await lockKey(db, `sale:${line.transaction.customerId}:${dateKey(date)}:${sequence}`);
    const sourceId = line.transactionId;
    let target = await db.saleTransaction.findUnique({
      where: {
        customerId_saleDate_sequence: {
          customerId: line.transaction.customerId,
          saleDate: date,
          sequence,
        },
      },
    });
    if (target && target.id !== sourceId && target.entrySource !== line.transaction.entrySource) {
      return { status: 409, error: SALE_SLOT_TAKEN };
    }
    if (!target) {
      target = await db.saleTransaction.create({
        data: {
          customerId: line.transaction.customerId,
          saleDate: date,
          sequence,
          buyerId: line.transaction.buyerId,
          locationId: line.transaction.locationId,
          entrySource: line.transaction.entrySource,
          saleSubtotalDiscountPercent: line.transaction.saleSubtotalDiscountPercent,
          totalAmount: new Prisma.Decimal(0),
        },
      });
    }
    if (target.id === sourceId) return null;
    const remainingAfterMove = await projectSaleTotal(db, sourceId, { omitLineId: lineId });
    const siblingsAfterMove = await db.saleLine.count({ where: { transactionId: sourceId, NOT: { id: lineId } } });
    if (siblingsAfterMove > 0) await assertSaleTotalCoversAppliedCredit(db, sourceId, remainingAfterMove);
    await placeSaleLineOnTransaction(db, lineId, sourceId, target.id);
    await deleteEmptySaleTransaction(db, sourceId);
    return null;
  }

  const customer = await db.customer.findUnique({ where: { id: customerId }, select: { id: true } });
  if (!customer) return { status: 400, error: CUSTOMER_MISSING };
  const sourceId = line.transactionId;
  const sourceKey = `sale:${line.transaction.customerId}:${dateKey(line.transaction.saleDate)}:${line.transaction.sequence}`;
  const destKey = `sale:${customerId}:${dateKey(date)}:${sequence}`;
  for (const key of [...new Set([sourceKey, destKey])].sort()) await lockKey(db, key);
  const [payments, returns, appliedReturns] = await Promise.all([
    db.salePayment.count({ where: { transactionId: sourceId } }),
    db.salesReturn.count({ where: { saleId: sourceId } }),
    countSaleAppliedReturns(db, sourceId),
  ]);
  if (payments > 0) return { status: 409, error: CUSTOMER_RECEIPT_BLOCK };
  if (returns > 0) return { status: 409, error: CUSTOMER_RETURN_BLOCK };
  if (appliedReturns > 0) return { status: 409, error: APPLIED_RETURN_EDIT_BLOCK };

  let target = await db.saleTransaction.findUnique({
    where: { customerId_saleDate_sequence: { customerId, saleDate: date, sequence } },
  });
  if (target && target.id !== sourceId && target.entrySource !== line.transaction.entrySource) {
    return { status: 409, error: SALE_SLOT_TAKEN };
  }
  if (target && target.id !== sourceId) {
    const blocked = blockTarget?.(target.buyerId) ?? null;
    if (blocked) return blocked;
    if (target.locationId !== line.transaction.locationId) {
      return { status: 409, error: WAREHOUSE_MISMATCH };
    }
  }
  const siblings = await db.saleLine.count({
    where: { transactionId: sourceId, NOT: { id: lineId } },
  });
  if (!target && siblings === 0) {
    await db.saleTransaction.update({
      where: { id: sourceId },
      data: {
        customerId,
        ...(placementChanges ? { saleDate: date, sequence } : {}),
      },
    });
    await recalcSaleTransactionTotal(sourceId, db);
    await refreshReceivableStatus(sourceId, db);
    await syncSaleLineToLedger(lineId, db);
    return null;
  }
  if (!target) {
    target = await db.saleTransaction.create({
      data: {
        customerId,
        saleDate: date,
        sequence,
        buyerId: line.transaction.buyerId,
        locationId: line.transaction.locationId,
        entrySource: line.transaction.entrySource,
        saleSubtotalDiscountPercent: line.transaction.saleSubtotalDiscountPercent,
        totalAmount: new Prisma.Decimal(0),
      },
    });
  }
  if (target.id === sourceId) return null;
  await placeSaleLineOnTransaction(db, lineId, sourceId, target.id);
  await deleteEmptySaleTransaction(db, sourceId);
  return null;
}

function computeSaleLineAmount(
  qty: Prisma.Decimal,
  unitPrice: Prisma.Decimal,
  discountPercent: Prisma.Decimal,
): Prisma.Decimal {
  const gross = qty.mul(unitPrice);
  const factor = new Prisma.Decimal(1).sub(discountPercent.div(new Prisma.Decimal(100)));
  return new Prisma.Decimal(gross.mul(factor).toDecimalPlaces(2).toString());
}

function parseMoneyDecimal(value: unknown, message: string): Prisma.Decimal {
  let amount: Prisma.Decimal;
  try {
    amount = new Prisma.Decimal(String(value).trim());
  } catch {
    throw new RequestError(400, message);
  }
  if (!amount.isFinite() || amount.lt(0)) throw new RequestError(400, message);
  return amount;
}

function parseDiscountPercentValue(value: unknown, message: string): Prisma.Decimal {
  let discount: Prisma.Decimal;
  try {
    discount = new Prisma.Decimal(String(value).trim());
  } catch {
    throw new RequestError(400, message);
  }
  if (!discount.isFinite() || discount.lt(0) || discount.gt(100)) throw new RequestError(400, message);
  return discount;
}

/** Returns may use another unit than the voucher line, so the sum is in base units. */
async function returnedSaleBase(saleLineId: string, db: Db = prisma): Promise<Prisma.Decimal> {
  const rows = await db.salesReturnLine.findMany({
    where: { saleLineId },
    select: { quantity: true, unit: { select: { quantityInBase: true } } },
  });
  return rows.reduce((sum, row) => sum.add(row.quantity.mul(row.unit.quantityInBase)), new Prisma.Decimal(0));
}

async function prepareSaleLines(
  lines: Array<{ itemId: string; unitId: string; quantity: unknown; unitPrice: unknown; discountPercent?: unknown }>,
  headerDiscount?: Prisma.Decimal,
) {
  const prepared = [];
  let gross = new Prisma.Decimal(0);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const unit = await prisma.itemUnit.findFirst({
      where: { id: line.unitId, itemId: line.itemId },
      include: { item: { select: { name: true } } },
    });
    const label = `လိုင်း ${i + 1} · ${unit?.item.name ?? "ပစ္စည်း"}`;
    if (!unit) throw new RequestError(400, `${label}: ယူနစ်နှင့် ပစ္စည်း မကိုက်ညီပါ`);
    const quantity = parseStockQuantity(line.quantity);
    const unitPrice = parseMoneyDecimal(line.unitPrice, `${label}: ဈေးနှုန်း မမှန်ပါ`);
    let discount = new Prisma.Decimal(0);
    if (line.discountPercent != null && String(line.discountPercent).trim() !== "") {
      discount = parseDiscountPercentValue(line.discountPercent, `${label}: လျှော့ဈေး မမှန်ပါ`);
    }
    const lineAmount = computeSaleLineAmount(quantity, unitPrice, discount);
    assertPostableBaseQuantity(quantity, unit.quantityInBase, label);
    assertPostableMoney(lineAmount, label);
    gross = gross.add(lineAmount);
    prepared.push({ itemId: line.itemId, unitId: line.unitId, quantity, unitPrice, discount, lineAmount });
  }
  if (headerDiscount != null) assertPostableMoney(discountedMoney(gross, headerDiscount), "ဘောက်ချာ");
  return prepared;
}

const ENTRY_SOURCE_CUSTOMER_INVOICE_T1 = "CUSTOMER_INVOICE_T1";
const NOTE_CASH_DOWN_T1 = "CASH_DOWN:CUSTOMER_INVOICE_T1";
const NOTE_PARTIAL_T1 = "PARTIAL_PAY:CUSTOMER_INVOICE_T1";
const NOTE_CASH_DOWN_PCT_T1 = "CASH_DOWN_PCT:CUSTOMER_INVOICE_T1";

export async function refreshReceivableStatus(transactionId: string, db: Db = prisma): Promise<void> {
  const [tx, pay] = await Promise.all([
    db.saleTransaction.findUnique({
      where: { id: transactionId },
      select: { totalAmount: true, returnCredit: true },
    }),
    db.salePayment.aggregate({
      where: { transactionId },
      _sum: { amount: true },
    }),
  ]);
  if (!tx) return;
  const received = pay._sum.amount ?? new Prisma.Decimal(0);
  const owed = tx.totalAmount.sub(tx.returnCredit);
  const arStatus = owed.lte(0) || received.gte(owed) ? "PAID" : received.lte(0) ? "OPEN" : "PARTIAL";
  await db.saleTransaction.update({
    where: { id: transactionId },
    data: {
      receivedAmount: received,
      arStatus,
    },
  });
}

const bookOrderSchema = z.object({
  saleDate: dateOnlySchema,
  sequence: integerNumber().positive(),
  lineIds: z.array(z.string().min(1)).max(5000),
});

router.put("/book-order", async (req: Request, res: Response) => {
  const parsed = bookOrderSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const date = parseDateOnly(parsed.data.saleDate);
  try {
    const result = await prisma.$transaction(async (tx) => {
      const applied = await applyBookOrder(tx, {
        kind: "sale",
        date,
        sequence: parsed.data.sequence,
        lineIds: parsed.data.lineIds,
        isVisible: (buyerId) => !hidesRow(getAuth(req), "sales", buyerId),
      });
      if (applied.updated > 0) {
        await auditFromRequest(
          req,
          "UPDATE",
          "sale_book_order",
          `${dateKey(date)}:${parsed.data.sequence}`,
          { updated: applied.updated, ignored: applied.ignored },
          tx,
        );
      }
      return applied;
    });
    return res.json({ ok: true, updated: result.updated, ignored: result.ignored });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "Failed" });
  }
});

router.get("/transactions", async (req: Request, res: Response) => {
  const q = z
    .object({
      from: dateOnlySchema.optional(),
      to: dateOnlySchema.optional(),
      customerId: z.string().optional(),
      arStatus: z.enum(["OPEN", "PARTIAL", "PAID"]).optional(),
    })
    .safeParse(req.query);
  if (!q.success) {
    return res.status(400).json({ error: q.error.flatten() });
  }
  const where: Prisma.SaleTransactionWhereInput = {};
  if (q.data.customerId) where.customerId = q.data.customerId;
  if (q.data.arStatus) where.arStatus = q.data.arStatus;
  if (q.data.from || q.data.to) {
    where.saleDate = {};
    if (q.data.from) where.saleDate.gte = parseDateOnly(q.data.from);
    if (q.data.to) where.saleDate.lte = parseDateOnly(q.data.to);
  }
  const saleScope = scopedBuyerId(getAuth(req), "sales");
  if (saleScope !== undefined) where.buyerId = saleScope;
  const rows = await prisma.saleTransaction.findMany({
    where,
    include: {
      customer: true,
      buyer: true,
      _count: { select: { lines: true, returns: true } },
      payments: {
        orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
        include: { moneyAccount: { select: { id: true, name: true, kind: true } } },
      },
    },
    orderBy: [{ saleDate: "desc" }, { sequence: "asc" }],
  });
  return res.json(rows);
});

router.get("/transactions/:id", async (req: Request, res: Response) => {
  const row = await prisma.saleTransaction.findUnique({
    where: { id: oneParam(req.params.id) },
    include: {
      customer: true,
      buyer: true,
      location: { select: { id: true, name: true, kind: true } },
      payments: {
        orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
      },
      lines: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        include: { item: true, unit: true },
      },
    },
  });
  if (!row || hidesRow(getAuth(req), "sales", row.buyerId)) return res.status(404).json({ error: "Not found" });
  return res.json(row);
});

router.get("/lines/present", async (req: Request, res: Response) => {
  const raw = typeof req.query.ids === "string" ? req.query.ids : "";
  const ids = [...new Set(raw.split(",").map((id) => id.trim()).filter(Boolean))].slice(0, 150);
  if (ids.length === 0) return res.json({ ids: [] });
  const rows = await prisma.saleLine.findMany({
    where: { id: { in: ids } },
    select: { id: true, transaction: { select: { buyerId: true } } },
  });
  const auth = getAuth(req);
  return res.json({
    ids: rows.filter((row) => !hidesRow(auth, "sales", row.transaction.buyerId)).map((row) => row.id),
  });
});

/** Same saleDate + sequence as the anchor — book lines saved under different customers. */
router.get("/transactions/:id/session", async (req: Request, res: Response) => {
  const anchor = await prisma.saleTransaction.findUnique({
    where: { id: oneParam(req.params.id) },
    select: { id: true, saleDate: true, sequence: true, buyerId: true },
  });
  if (!anchor || hidesRow(getAuth(req), "sales", anchor.buyerId)) return res.status(404).json({ error: "Not found" });
  const saleScope = scopedBuyerId(getAuth(req), "sales");

  const transactions = await prisma.saleTransaction.findMany({
    where: {
      saleDate: anchor.saleDate,
      sequence: anchor.sequence,
      ...(saleScope !== undefined ? { buyerId: saleScope } : {}),
    },
    include: {
      customer: true,
      buyer: true,
      lines: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          itemId: true,
          unitId: true,
          quantity: true,
          unitPrice: true,
          discountPercent: true,
          sortOrder: true,
          bookOrder: true,
          createdAt: true,
        },
      },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  const ids = transactions.map((tx) => tx.id);
  const paidRows =
    ids.length === 0
      ? []
      : await prisma.salePayment.groupBy({
          by: ["transactionId"],
          where: { transactionId: { in: ids } },
          _sum: { amount: true },
        });
  const paidById = new Map(paidRows.map((row) => [row.transactionId, row._sum.amount ?? 0]));

  return res.json({
    saleDate: anchor.saleDate,
    sequence: anchor.sequence,
    anchorId: anchor.id,
    transactions: transactions.map((tx) => ({
      ...tx,
      ...sessionMoney(tx.totalAmount, tx.returnCredit, paidById.get(tx.id) ?? 0),
    })),
  });
});

router.get("/last-line", async (req: Request, res: Response) => {
  const q = z
    .object({
      customerId: z.string().min(1),
      itemId: z.string().min(1),
    })
    .safeParse(req.query);
  if (!q.success) {
    return res.status(400).json({ error: q.error.flatten() });
  }
  const saleScope = scopedBuyerId(getAuth(req), "sales");
  const last = await prisma.saleLine.findFirst({
    where: {
      itemId: q.data.itemId,
      transaction: {
        customerId: q.data.customerId,
        ...(saleScope !== undefined ? { buyerId: saleScope } : {}),
      },
    },
    include: {
      unit: true,
      transaction: { select: { saleDate: true, sequence: true } },
    },
    orderBy: [
      { transaction: { saleDate: "desc" } },
      { transaction: { sequence: "desc" } },
      { sortOrder: "desc" },
      { createdAt: "desc" },
    ],
  });
  if (!last) return res.json({ found: false });
  return res.json({
    found: true,
    unitId: last.unitId,
    unitLabel: last.unit.label,
    unitPrice: last.unitPrice,
    saleDate: last.transaction.saleDate,
    sequence: last.transaction.sequence,
  });
});

const priceHistoryQuery = z.object({
  itemId: z.string().min(1),
  unitId: z.string().min(1),
  customerId: z.string().min(1),
  excludeTransactionId: z.string().min(1).optional(),
});

function queryText(value: unknown): string | undefined {
  if (Array.isArray(value)) return queryText(value[0]);
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

router.get("/price-history", async (req: Request, res: Response) => {
  const q = priceHistoryQuery.safeParse({
    itemId: queryText(req.query.itemId),
    unitId: queryText(req.query.unitId),
    customerId: queryText(req.query.customerId),
    excludeTransactionId: queryText(req.query.excludeTransactionId),
  });
  if (!q.success) return res.status(400).json({ error: q.error.flatten() });

  const target = await prisma.itemUnit.findFirst({
    where: { id: q.data.unitId, itemId: q.data.itemId },
    select: { quantityInBase: true },
  });
  if (!target || !target.quantityInBase.gt(0)) {
    return res.status(400).json({ error: "ယူနစ်နှင့် ပစ္စည်း မကိုက်ညီပါ" });
  }

  const saleScope = scopedBuyerId(getAuth(req), "sales");
  const lines = await prisma.saleLine.findMany({
    where: {
      itemId: q.data.itemId,
      ...(q.data.excludeTransactionId ? { transactionId: { not: q.data.excludeTransactionId } } : {}),
      transaction: {
        customerId: q.data.customerId,
        ...(saleScope !== undefined ? { buyerId: saleScope } : {}),
      },
    },
    select: {
      id: true,
      unitPrice: true,
      sortOrder: true,
      createdAt: true,
      unit: { select: { id: true, label: true, quantityInBase: true } },
      transaction: {
        select: {
          saleDate: true,
          sequence: true,
          customer: { select: { id: true, name: true } },
        },
      },
    },
    orderBy: [
      { transaction: { saleDate: "asc" } },
      { transaction: { sequence: "asc" } },
      { sortOrder: "asc" },
      { createdAt: "asc" },
      { id: "asc" },
    ],
  });
  const usable = lines.filter((line) => line.unit.quantityInBase.gt(0));
  const present = (line: (typeof usable)[number]) => ({
    lineId: line.id,
    saleDate: dateKey(line.transaction.saleDate),
    customerId: line.transaction.customer.id,
    customerName: line.transaction.customer.name,
    sourceUnitId: line.unit.id,
    sourceUnitLabel: line.unit.label,
    sourceUnitPrice: line.unitPrice.toFixed(2),
    sourceQuantityInBase: line.unit.quantityInBase.toString(),
    unitPrice: convertUnitPrice(line.unitPrice, line.unit.quantityInBase, target.quantityInBase).toFixed(2),
  });
  const latest = usable.at(-1);
  return res.json({
    latest: latest ? present(latest) : null,
    changes: latestPriceChanges(usable, (line) => comparableBasePrice(line.unitPrice, line.unit.quantityInBase)).map(present),
  });
});

const patchTxSchema = z.object({
  customerId: z.string().min(1).optional(),
  buyerId: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  saleDate: dateOnlySchema.optional(),
  sequence: integerNumber().positive().optional(),
  customerInvoiceRef: z.string().max(200).nullable().optional(),
  saleSubtotalDiscountPercent: z.union([z.number(), z.string()]).optional(),
});

const DATE_TAKEN = "ဒီ ဝယ်သူ/ဖောက်သည်၊ ရက်စွဲ၊ အမှတ်စဉ် နဲ့ အရောင်း ရှိပြီးသားပါ။";

router.patch("/transactions/:id", async (req: Request, res: Response) => {
  const parsed = patchTxSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!id) return res.status(404).json({ error: "Not found" });
  const existing = await prisma.saleTransaction.findUnique({ where: { id } });
  if (!existing || hidesRow(getAuth(req), "sales", existing.buyerId)) return res.status(404).json({ error: "Not found" });
  const assignedBuyer = assignOwnBuyer(getAuth(req), "sales", parsed.data.buyerId);
  if (!assignedBuyer.ok) return res.status(403).json({ error: assignedBuyer.error });
  if (parsed.data.customerId && parsed.data.customerId !== existing.customerId) {
    const [payments, returns, appliedReturns] = await Promise.all([
      prisma.salePayment.count({ where: { transactionId: id } }),
      prisma.salesReturn.count({ where: { saleId: id } }),
      countSaleAppliedReturns(prisma, id),
    ]);
    if (payments > 0) return res.status(409).json({ error: CUSTOMER_RECEIPT_BLOCK });
    if (returns > 0) return res.status(409).json({ error: CUSTOMER_RETURN_BLOCK });
    if (appliedReturns > 0) return res.status(409).json({ error: APPLIED_RETURN_EDIT_BLOCK });
  }

  const saleDate = parsed.data.saleDate ? parseDateOnly(parsed.data.saleDate) : existing.saleDate;
  const sequence = parsed.data.sequence ?? existing.sequence;
  const customerId = parsed.data.customerId ?? existing.customerId;
  const dateChanged = dateKey(saleDate) !== dateKey(existing.saleDate);
  const sequenceChanged = sequence !== existing.sequence;
  if (dateChanged || sequenceChanged) {
    try {
      await assertSaleAppliedEdit(prisma, id);
    } catch (error) {
      if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
      throw error;
    }
  }
  let discount: Prisma.Decimal | undefined;
  if (parsed.data.saleSubtotalDiscountPercent != null) {
    discount = new Prisma.Decimal(String(parsed.data.saleSubtotalDiscountPercent));
    if (discount.lt(0) || !discount.lt(100)) {
      return res.status(400).json({ error: "နှုတ် % ကို 0 မှ 100 မတိုင်ခင် ဖြည့်ပါ။" });
    }
    try {
      const nextTotal = await projectSaleTotal(prisma, id, { headerDiscount: discount });
      await assertSaleTotalCoversAppliedCredit(prisma, id, nextTotal);
    } catch (error) {
      if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
      throw error;
    }
  }
  if (parsed.data.saleDate || parsed.data.sequence != null || parsed.data.customerId) {
    const clash = await prisma.saleTransaction.findFirst({
      where: {
        customerId,
        saleDate,
        sequence,
        NOT: { id },
      },
      select: { id: true },
    });
    if (clash) return res.status(409).json({ error: DATE_TAKEN });
  }

  try {
    if (discount != null && existing.entrySource === ENTRY_SOURCE_CUSTOMER_INVOICE_T1) {
      const agg = await prisma.saleLine.aggregate({
        where: { transactionId: id },
        _sum: { lineAmount: true },
      });
      const gross = new Prisma.Decimal(agg._sum.lineAmount ?? 0);
      if (gross.gt(0)) assertPostableMoney(discountedMoney(gross, discount), "ဘောက်ချာ");
    }
    const row = await prisma.$transaction(async (tx) => {
      await lockKey(tx, `sale-voucher:${id}`);
      if (parsed.data.saleDate || parsed.data.sequence != null || parsed.data.customerId) {
        await lockKey(tx, `sale:${customerId}:${dateKey(saleDate)}:${sequence}`);
        const again = await tx.saleTransaction.findFirst({
          where: { customerId, saleDate, sequence, NOT: { id } },
          select: { id: true },
        });
        if (again) throw new RequestError(409, DATE_TAKEN);
      }
      const updated = await tx.saleTransaction.update({
        where: { id },
        data: {
          ...(parsed.data.customerId ? { customerId: parsed.data.customerId } : {}),
          ...(parsed.data.buyerId !== undefined || assignedBuyer.buyerId !== undefined
            ? { buyerId: assignedBuyer.buyerId }
            : {}),
          ...(parsed.data.note !== undefined ? { note: parsed.data.note } : {}),
          ...(parsed.data.saleDate ? { saleDate } : {}),
          ...(parsed.data.sequence != null ? { sequence } : {}),
          ...(parsed.data.customerInvoiceRef !== undefined
            ? { customerInvoiceRef: parsed.data.customerInvoiceRef?.trim() || null }
            : {}),
          ...(discount != null ? { saleSubtotalDiscountPercent: discount } : {}),
        },
        include: { customer: true, buyer: true },
      });
      if (discount != null) {
        const nextTotal = await recalcSaleTransactionTotal(updated.id, tx);
        await assertSaleTotalCoversAppliedCredit(tx, updated.id, nextTotal);
      } else await syncSaleJournal(updated.id, tx);
      await refreshReceivableStatus(updated.id, tx);
      await auditFromRequest(req, "UPDATE", "sale_transaction", updated.id, {}, tx);
      return updated;
    });
    return res.json(row);
  } catch (e) {
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message });
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return res.status(409).json({ error: DATE_TAKEN });
    }
    throw e;
  }
});

const splitSchema = z.object({
  customerId: z.string().min(1),
  saleDate: dateOnlySchema,
});

router.post("/transactions/split", async (req: Request, res: Response) => {
  const parsed = splitSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const { customerId, saleDate } = parsed.data;
  const date = parseDateOnly(saleDate);
  const locationId = await resolveLocationId(null);
  const tx = await prisma.$transaction(async (db) => {
    await lockKey(db, `sale-seq:${customerId}:${dateKey(date)}`);
    const last = await db.saleTransaction.findFirst({
      where: { customerId, saleDate: date },
      orderBy: { sequence: "desc" },
      select: { sequence: true },
    });
    const created = await db.saleTransaction.create({
      data: {
        customerId,
        saleDate: date,
        sequence: (last?.sequence ?? 0) + 1,
        totalAmount: new Prisma.Decimal(0),
        locationId,
      },
      include: { customer: true, buyer: true },
    });
    await auditFromRequest(req, "CREATE", "sale_transaction", created.id, {
      sequence: created.sequence,
    }, db);
    return created;
  });
  return res.status(201).json(tx);
});

const lineSchema = z.object({
  customerId: z.string().min(1),
  saleDate: dateOnlySchema,
  sequence: integerNumber().positive().optional(),
  itemId: z.string().min(1),
  unitId: z.string().min(1),
  quantity: z.union([z.number().positive(), z.string()]),
  unitPrice: z.union([z.number().nonnegative(), z.string()]).optional(),
  discountPercent: z.union([z.number().min(0).max(100), z.string()]).optional(),
  sortOrder: integerNumber().optional(),
  buyerId: z.string().nullable().optional(),
  locationId: z.string().optional(),
  entrySource: z.enum(["GRID", "CUSTOMER_INVOICE_T1", "CUSTOMER_INVOICE_T2"]).optional(),
  saleSubtotalDiscountPercent: z.union([z.number(), z.string()]).optional(),
  confirmNegativeStock: z.boolean().optional(),
});

type LineSaleInput = z.infer<typeof lineSchema>;

/** Validates one new line outside the write transaction. */
async function prepareSaleLine(req: Request, data: LineSaleInput) {
  const {
    customerId,
    saleDate,
    sequence: seqIn,
    itemId,
    unitId,
    quantity,
    unitPrice: priceIn,
    discountPercent: discIn,
    sortOrder,
    buyerId: buyerIdIn,
    locationId: locationIdIn,
    entrySource,
    saleSubtotalDiscountPercent,
  } = data;
  const assignedBuyer = assignOwnBuyer(getAuth(req), "sales", buyerIdIn);
  if (!assignedBuyer.ok) throw new RequestError(403, assignedBuyer.error);
  const buyerId = assignedBuyer.buyerId;
  const date = parseDateOnly(saleDate);
  const sequence = seqIn ?? 1;

  const unit = await prisma.itemUnit.findFirst({
    where: { id: unitId, itemId },
    include: { item: { select: { name: true } } },
  });
  if (!unit) {
    throw new RequestError(400, "Unit does not belong to item");
  }

  const saleP = Number(unit.salePrice);
  let qtyDec: Prisma.Decimal;
  qtyDec = parseStockQuantity(quantity);
  let priceDec: Prisma.Decimal;
  priceDec =
    priceIn != null
      ? parseMoneyDecimal(priceIn, "ဈေးနှုန်း မမှန်ပါ")
      : saleP > 0
        ? unit.salePrice
        : unit.purchasePrice;
  let discDec = new Prisma.Decimal(0);
  if (discIn != null) discDec = parseDiscountPercentValue(discIn, "လျှော့ဈေး မမှန်ပါ");
  let headerDisc = new Prisma.Decimal(0);
  if (saleSubtotalDiscountPercent != null) {
    headerDisc = new Prisma.Decimal(String(saleSubtotalDiscountPercent));
    if (headerDisc.lt(0) || !headerDisc.lt(100)) {
      throw new RequestError(400, "နှုတ် % ကို 0 မှ 100 မတိုင်ခင် ဖြည့်ပါ။");
    }
  }
  const lineAmount = computeSaleLineAmount(qtyDec, priceDec, discDec);
  assertPostableBaseQuantity(qtyDec, unit.quantityInBase, unit.item.name);
  assertPostableMoney(lineAmount, unit.item.name);
  if (entrySource === ENTRY_SOURCE_CUSTOMER_INVOICE_T1) {
    assertPostableMoney(discountedMoney(lineAmount, headerDisc), unit.item.name);
  }

  const requestedLocation = locationIdIn ? await resolveLocationId(locationIdIn) : null;
  const existingForStock = requestedLocation
    ? null
    : await prisma.saleTransaction.findUnique({
        where: { customerId_saleDate_sequence: { customerId, saleDate: date, sequence } },
        select: { locationId: true },
      });
  const fallbackLocation = requestedLocation ?? existingForStock?.locationId ?? (await resolveLocationId(null));
  return { data, customerId, saleDate, date, sequence, itemId, unitId, qtyDec, priceDec, discDec, headerDisc, lineAmount, buyerId, entrySource, sortOrder, requestedLocation, fallbackLocation };
}

type PreparedSaleLine = Awaited<ReturnType<typeof prepareSaleLine>>;
type PendingSale = { itemIds: Set<string>; transactionIds: Set<string>; confirmNegative: boolean };

/** Writes one line and its stock ledger rows. FIFO and journals wait for finishSaleLines. */
async function insertSaleLine(tx: Prisma.TransactionClient, req: Request, line: PreparedSaleLine, pending: PendingSale) {
  const { data, customerId, saleDate, date, sequence, itemId, unitId, qtyDec, priceDec, discDec, headerDisc, lineAmount, buyerId, entrySource, sortOrder, requestedLocation, fallbackLocation } = line;
      // Items whose FIFO must be rebuilt: the new line, plus any lines moved to another location.
      const replayIds = [itemId];
      let transaction = await tx.saleTransaction.findUnique({
        where: {
          customerId_saleDate_sequence: { customerId, saleDate: date, sequence },
        },
      });
      if (transaction && hidesRow(getAuth(req), "sales", transaction.buyerId)) {
        throw new RequestError(403, "ကိုယ့်စာကြောင်းပဲ ရိုက်လို့ရပါတယ်");
      }
      if (transaction && entrySource && transaction.entrySource !== entrySource) {
        throw new RequestError(409, "ဒီရက်စွဲမှာ တစ်ခြားအရောင်းရှိပြီးသားပါ။ Sequence ပြောင်းပါ။");
      }
      if (!transaction) {
        transaction = await tx.saleTransaction.create({
          data: {
            customerId,
            saleDate: date,
            sequence,
            totalAmount: new Prisma.Decimal(0),
            entrySource: entrySource ?? "GRID",
            saleSubtotalDiscountPercent: headerDisc,
            locationId: fallbackLocation,
            ...(buyerId !== undefined ? { buyerId } : {}),
          },
        });
      } else if (buyerId !== undefined || (requestedLocation && transaction.locationId !== requestedLocation)) {
        const previousLocation = transaction.locationId;
        await tx.saleTransaction.update({
          where: { id: transaction.id },
          data: {
            ...(buyerId !== undefined ? { buyerId } : {}),
            ...(requestedLocation ? { locationId: requestedLocation } : {}),
          },
        });
        if (requestedLocation && previousLocation !== requestedLocation) {
          const existingLines = await tx.saleLine.findMany({
            where: { transactionId: transaction.id },
            select: { id: true, itemId: true },
          });
          for (const existingLine of existingLines) {
            await syncSaleLineToLedger(existingLine.id, tx);
            replayIds.push(existingLine.itemId);
          }
        }
      }
      const maxSort = await tx.saleLine.aggregate({
        where: { transactionId: transaction.id },
        _max: { sortOrder: true },
      });
      const nextOrder = sortOrder ?? (maxSort._max.sortOrder ?? -1) + 1;
      const created = await tx.saleLine.create({
        data: {
          transactionId: transaction.id,
          itemId,
          unitId,
          quantity: qtyDec,
          unitPrice: priceDec,
          discountPercent: discDec,
          lineAmount,
          sortOrder: nextOrder,
        },
        include: { item: true, unit: true },
      });
      const confirmNegative = Boolean(data.confirmNegativeStock);
      await recalcSaleTransactionTotal(transaction.id, tx, Boolean(data.confirmNegativeStock), false);
      await refreshReceivableStatus(transaction.id, tx);
      await syncSaleLineToLedger(created.id, tx);
      for (const id of replayIds) pending.itemIds.add(id);
      pending.transactionIds.add(transaction.id);
      if (data.confirmNegativeStock) pending.confirmNegative = true;
      await auditFromRequest(req, "CREATE", "sale_line", created.id, { transactionId: transaction.id }, tx);
      await rememberVoucherDate(getAuth(req).sub, saleDate, tx);
      return created;
}

/** Rebuilds FIFO once per item, then posts each touched voucher once. */
async function finishSaleLines(tx: Prisma.TransactionClient, pending: PendingSale) {
  const itemIds = [...pending.itemIds];
  await replayItems(tx, itemIds, pending.confirmNegative);
  for (const id of pending.transactionIds) await syncSaleJournal(id, tx, true, pending.confirmNegative);
}

router.post("/lines", async (req: Request, res: Response) => {
  const parsed = lineSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  try {
    const line = await prepareSaleLine(req, parsed.data);
    await assertOutboundStock({
      itemId: line.itemId,
      unitId: line.unitId,
      quantity: line.qtyDec,
      locationId: line.fallbackLocation,
      confirmNegativeStock: line.data.confirmNegativeStock,
    });
    const created = await prisma.$transaction(async (tx) => {
      await lockKey(tx, `sale:${line.customerId}:${dateKey(line.date)}:${line.sequence}`);
      await lockStockKeys(tx, [{ itemId: line.itemId, locationId: line.fallbackLocation }]);
      await assertOutboundStock({
        db: tx,
        itemId: line.itemId,
        unitId: line.unitId,
        quantity: line.qtyDec,
        locationId: line.fallbackLocation,
        confirmNegativeStock: line.data.confirmNegativeStock,
      });
      const pending: PendingSale = { itemIds: new Set(), transactionIds: new Set(), confirmNegative: false };
      const row = await insertSaleLine(tx, req, line, pending);
      await finishSaleLines(tx, pending);
      return row;
    });
    return res.status(201).json(created);
  } catch (e) {
    if (sendStockError(res, e)) return;
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message });
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return res.status(409).json({ error: "ဒီရက်စွဲမှာ တစ်ခြားအရောင်းရှိပြီးသားပါ။ Sequence ပြောင်းပါ။" });
    }
    console.error(e);
    return res.status(500).json({ error: "Failed" });
  }
});

const lineBatchSchema = z.object({ lines: z.array(lineSchema).min(1).max(500) });

/** Grid Save: all new lines commit together, or none do. */
router.post("/lines/batch", async (req: Request, res: Response) => {
  const parsed = lineBatchSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  try {
    const lines: PreparedSaleLine[] = [];
    for (const data of parsed.data.lines) lines.push(await prepareSaleLine(req, data));
    const created = await prisma.$transaction(async (tx) => {
      for (const key of [...new Set(lines.map((line) => `sale:${line.customerId}:${dateKey(line.date)}:${line.sequence}`))].sort()) await lockKey(tx, key);
      await lockStockKeys(tx, lines.map((line) => ({ itemId: line.itemId, locationId: line.fallbackLocation })));
      // Check the summed quantity per warehouse before writing anything.
      for (const locationId of new Set(lines.map((line) => line.fallbackLocation))) {
        const here = lines.filter((line) => line.fallbackLocation === locationId);
        await assertOutboundStockLines({
          db: tx,
          locationId,
          confirmNegativeStock: here.every((line) => line.data.confirmNegativeStock),
          lines: here.map((line) => ({ itemId: line.itemId, unitId: line.unitId, quantity: line.qtyDec })),
        });
      }
      const pending: PendingSale = { itemIds: new Set(), transactionIds: new Set(), confirmNegative: false };
      const rows = [];
      for (const line of lines) rows.push(await insertSaleLine(tx, req, line, pending));
      await finishSaleLines(tx, pending);
      return rows;
    }, { timeout: 150_000, maxWait: 10_000 });
    return res.status(201).json({ lines: created });
  } catch (e) {
    if (sendStockError(res, e)) return;
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message });
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return res.status(409).json({ error: "ဒီရက်စွဲမှာ တစ်ခြားအရောင်းရှိပြီးသားပါ။ Sequence ပြောင်းပါ။" });
    }
    console.error(e);
    return res.status(500).json({ error: "Failed" });
  }
});

const patchLineSchema = z.object({
  quantity: z.union([z.number().positive(), z.string()]).optional(),
  unitPrice: z.union([z.number().nonnegative(), z.string()]).optional(),
  discountPercent: z.union([z.number().min(0).max(100), z.string()]).optional(),
  unitId: z.string().optional(),
  sortOrder: integerNumber().optional(),
  saleDate: dateOnlySchema.optional(),
  sequence: integerNumber().positive().optional(),
  customerId: z.string().min(1).optional(),
  itemId: z.string().min(1).optional(),
  confirmNegativeStock: z.boolean().optional(),
});

router.patch("/lines/:id", async (req: Request, res: Response) => {
  const parsed = patchLineSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const lineId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!lineId) return res.status(404).json({ error: "Not found" });
  const existing = await prisma.saleLine.findUnique({
    where: { id: lineId },
    include: {
      transaction: { select: { buyerId: true, locationId: true, saleDate: true, sequence: true, customerId: true } },
      unit: { select: { quantityInBase: true } },
    },
  });
  if (!existing || hidesRow(getAuth(req), "sales", existing.transaction.buyerId)) {
    return res.status(404).json({ error: "Not found" });
  }

  let unitId = existing.unitId;
  let unitPrice = existing.unitPrice;
  let quantity = existing.quantity;
  let discountPercent = existing.discountPercent;
  try {
    if (parsed.data.quantity != null) quantity = parseStockQuantity(parsed.data.quantity);
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
  try {
    if (parsed.data.unitPrice != null) unitPrice = parseMoneyDecimal(parsed.data.unitPrice, "ဈေးနှုန်း မမှန်ပါ");
    if (parsed.data.discountPercent != null) {
      discountPercent = parseDiscountPercentValue(parsed.data.discountPercent, "လျှော့ဈေး မမှန်ပါ");
    }
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
  if (parsed.data.unitId) unitId = parsed.data.unitId;
  try {
    await assertOutboundStock({
      itemId: parsed.data.itemId ?? existing.itemId,
      unitId,
      quantity,
      locationId: existing.transaction.locationId,
      extraOnHandBase: existing.quantity.mul(existing.unit.quantityInBase),
      confirmNegativeStock: parsed.data.confirmNegativeStock,
    });
  } catch (error) {
    if (sendStockError(res, error)) return;
    throw error;
  }
  const nextItemId = parsed.data.itemId ?? existing.itemId;
  const itemChanges = nextItemId !== existing.itemId;
  const returnedBase = await returnedSaleBase(lineId);
  if (returnedBase.gt(0)) {
    const priceChanged = parsed.data.unitPrice != null && !unitPrice.eq(existing.unitPrice);
    const discountChanged = parsed.data.discountPercent != null && !discountPercent.eq(existing.discountPercent);
    const nextUnit = await prisma.itemUnit.findUnique({ where: { id: unitId }, select: { quantityInBase: true } });
    const quantityTooLow = !nextUnit || quantity.mul(nextUnit.quantityInBase).lt(returnedBase);
    if (itemChanges || unitId !== existing.unitId || priceChanged || discountChanged || quantityTooLow) {
      return res.status(409).json({ error: "ပြန်အမ်းစာရင်းရှိလို့ မပြင်နိုင်ပါ" });
    }
  }
  try {
    assertLoanLinkedItemLocked(existing.loanLineId, itemChanges, unitId !== existing.unitId);
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
  const unitRow = await prisma.itemUnit.findUnique({
    where: { id: unitId },
    include: { item: { select: { name: true } } },
  });
  if (!unitRow || unitRow.itemId !== nextItemId) return res.status(400).json({ error: "Invalid unit for item" });
  const lineAmount = computeSaleLineAmount(quantity, unitPrice, discountPercent);
  try {
    assertPostableBaseQuantity(quantity, unitRow.quantityInBase, unitRow.item.name);
    assertPostableMoney(lineAmount, unitRow.item.name);
    const head = await prisma.saleTransaction.findUnique({
      where: { id: existing.transactionId },
      select: { entrySource: true, saleSubtotalDiscountPercent: true },
    });
    if (head?.entrySource === ENTRY_SOURCE_CUSTOMER_INVOICE_T1) {
      const others = await prisma.saleLine.aggregate({
        where: { transactionId: existing.transactionId, NOT: { id: existing.id } },
        _sum: { lineAmount: true },
      });
      const gross = new Prisma.Decimal(others._sum.lineAmount ?? 0).add(lineAmount);
      assertPostableMoney(discountedMoney(gross, head.saleSubtotalDiscountPercent), unitRow.item.name);
    }
    const movingOff =
      (parsed.data.saleDate != null && parsed.data.saleDate !== dateKey(existing.transaction.saleDate)) ||
      (parsed.data.sequence != null && parsed.data.sequence !== existing.transaction.sequence) ||
      (parsed.data.customerId != null && parsed.data.customerId !== existing.transaction.customerId);
    if (!movingOff) {
      const nextTotal = await projectSaleTotal(prisma, existing.transactionId, {
        replaceLineId: existing.id,
        replaceAmount: lineAmount,
      });
      await assertSaleTotalCoversAppliedCredit(prisma, existing.transactionId, nextTotal);
    }
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
  try {
    // A line that stays on its voucher rebuilds only its own item. A move keeps the full rebuild.
    const moving = parsed.data.saleDate != null || parsed.data.sequence != null || parsed.data.customerId != null;
    const line = await prisma.$transaction(async (tx) => {
      await lockKey(tx, `sale-voucher:${existing.transactionId}`);
      if (existing.loanLineId) await lockKey(tx, `loan-line:${existing.loanLineId}`);
      const current = await tx.saleLine.findUnique({ where: { id: lineId }, select: { updatedAt: true } });
      if (!current || current.updatedAt.getTime() !== existing.updatedAt.getTime()) {
        throw new RequestError(409, "ဒီစာကြောင်းကို တခြားတစ်ယောက် ပြင်လိုက်ပါပြီ။ ပြန်ဖွင့်ပြီး ထပ်ကြိုးစားပါ");
      }
      const returnedNow = await returnedSaleBase(lineId, tx);
      if (returnedNow.gt(0)) {
        const unitNow = await tx.itemUnit.findUnique({ where: { id: unitId }, select: { quantityInBase: true } });
        const changed = !unitPrice.eq(existing.unitPrice) || !discountPercent.eq(existing.discountPercent) || unitId !== existing.unitId ||
          (parsed.data.itemId != null && parsed.data.itemId !== existing.itemId);
        if (changed || !unitNow || quantity.mul(unitNow.quantityInBase).lt(returnedNow)) {
          throw new RequestError(409, "ပြန်အမ်းစာရင်းရှိလို့ မပြင်နိုင်ပါ");
        }
      }
      if (parsed.data.saleDate != null || parsed.data.sequence != null || parsed.data.customerId != null) {
        const moved = await moveSaleLine(
          existing.id,
          {
            saleDate: parsed.data.saleDate,
            sequence: parsed.data.sequence,
            customerId: parsed.data.customerId,
          },
          tx,
          (buyerId) =>
            hidesRow(getAuth(req), "sales", buyerId)
              ? { status: 403, error: "ကိုယ့်စာကြောင်းပဲ ရိုက်လို့ရပါတယ်" }
              : null,
        );
        if (moved) throw new RequestError(moved.status, moved.error);
      }
      const placed = await tx.saleLine.findUnique({
        where: { id: existing.id },
        select: { transactionId: true },
      });
      const transactionId = placed?.transactionId ?? existing.transactionId;
      const updated = await tx.saleLine.update({
        where: { id: lineId },
        data: {
          quantity,
          unitPrice,
          discountPercent,
          unitId,
          lineAmount,
          ...(itemChanges ? { itemId: nextItemId } : {}),
          ...(parsed.data.sortOrder != null ? { sortOrder: parsed.data.sortOrder } : {}),
        },
        include: { item: true, unit: true },
      });
      const confirmNegative = Boolean(parsed.data.confirmNegativeStock);
      const nextTotal = await recalcSaleTransactionTotal(transactionId, tx, confirmNegative, moving);
      await assertSaleTotalCoversAppliedCredit(tx, transactionId, nextTotal);
      await refreshReceivableStatus(transactionId, tx);
      await syncSaleLineToLedger(updated.id, tx);
      await adjustLoanForConvertedQtyChange(tx, {
        loanLineId: existing.loanLineId,
        oldQuantity: existing.quantity,
        newQuantity: quantity,
        unitId,
      });
      // A date change reorders FIFO even when the quantity is the same, so always replay this item.
      await replayItems(tx, itemChanges ? [existing.itemId, nextItemId] : [existing.itemId], confirmNegative);
      if (!moving) await syncSaleJournal(transactionId, tx, true, confirmNegative);
      await auditFromRequest(req, "UPDATE", "sale_line", updated.id, {}, tx);
      return updated;
    });
    return res.json(line);
  } catch (e) {
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message });
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return res.status(409).json({ error: SALE_SLOT_TAKEN });
    }
    console.error(e);
    return res.status(500).json({ error: "Failed" });
  }
});

/** Drop the voucher, its stock movements, and its journals. Lines and payments cascade. */
async function purgeSaleTransaction(id: string, db: Db = prisma): Promise<{ lineIds: string[]; paymentCount: number } | null> {
  const run = async (tx: Db) => {
    const existing = await tx.saleTransaction.findUnique({
      where: { id },
      include: {
        lines: { select: { id: true, itemId: true, loanLineId: true, quantity: true, unitId: true } },
        payments: { select: { id: true } },
      },
    });
    if (!existing) return null;
    await assertNotBankMatched(tx, "SALE_PAYMENT", existing.payments.map((payment) => payment.id));
    const itemIds = existing.lines.map((line) => line.itemId);
    for (const line of existing.lines) {
      await restoreLoanFromConvertedLine(tx, { loanLineId: line.loanLineId, quantity: line.quantity, unitId: line.unitId });
      await removeSaleLineLedger(line.id, tx);
    }
    await removeJournal("SALE", existing.id, tx);
    for (const payment of existing.payments) await removeJournal("SALE_PAYMENT", payment.id, tx);
    await tx.saleTransaction.delete({ where: { id: existing.id } });
    await replayItems(tx, itemIds);
    return { lineIds: existing.lines.map((line) => line.id), paymentCount: existing.payments.length };
  };
  return runTx(db, run);
}

router.delete("/transactions/:id", async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const existing = await prisma.saleTransaction.findUnique({
    where: { id },
    select: {
      id: true,
      buyerId: true,
      customerId: true,
      _count: { select: { payments: true, returns: true } },
    },
  });
  if (!existing || hidesRow(getAuth(req), "sales", existing.buyerId)) {
    return res.status(404).json({ error: "Not found" });
  }
  if (existing._count.returns > 0) {
    return res.status(409).json({ error: "ပြန်အမ်းစာရင်းရှိလို့ မဖျက်နိုင်ပါ" });
  }
  if ((await countSaleAppliedReturns(prisma, existing.id)) > 0) {
    return res.status(409).json({ error: APPLIED_RETURN_DELETE_BLOCK });
  }
  if (existing._count.payments > 0) {
    return res.status(409).json({ error: "ငွေရစာရင်းအရင်ဖျက်ပါ" });
  }
  try {
    const purged = await prisma.$transaction(async (tx) => {
      await lockKey(tx, `sale-voucher:${existing.id}`);
      if ((await tx.salesReturn.count({ where: { saleId: existing.id } })) > 0) {
        throw new RequestError(409, "ပြန်အမ်းစာရင်းရှိလို့ မဖျက်နိုင်ပါ");
      }
      if ((await tx.salePayment.count({ where: { transactionId: existing.id } })) > 0) {
        throw new RequestError(409, "ငွေရစာရင်းအရင်ဖျက်ပါ");
      }
      await assertSaleAppliedDelete(tx, existing.id);
      const result = await purgeSaleTransaction(existing.id, tx);
      if (!result) return null;
      await auditFromRequest(
        req,
        "DELETE",
        "sale_transaction",
        existing.id,
        { customerId: existing.customerId, lineCount: result.lineIds.length, paymentCount: result.paymentCount },
        tx,
      );
      return result;
    });
    if (!purged) return res.status(404).json({ error: "Not found" });
    return res.json({ lineIds: purged.lineIds });
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

router.delete("/lines/:id", async (req: Request, res: Response) => {
  const lid = String(req.params.id);
  const existing = await prisma.saleLine.findUnique({
    where: { id: lid },
    include: { transaction: { select: { buyerId: true } } },
  });
  if (!existing || hidesRow(getAuth(req), "sales", existing.transaction.buyerId)) {
    return res.status(404).json({ error: "Not found" });
  }
  const returnCount = await prisma.salesReturnLine.count({ where: { saleLineId: lid } });
  if (returnCount > 0) {
    return res.status(409).json({ error: "ပြန်အမ်းစာရင်းရှိလို့ မဖျက်နိုင်ပါ" });
  }
  const purgeIfEmpty = req.query.purgeIfEmpty === "1";
  try {
    const remainingLines = await prisma.saleLine.count({
      where: { transactionId: existing.transactionId, NOT: { id: lid } },
    });
    if (remainingLines === 0 && purgeIfEmpty) await assertSaleAppliedDelete(prisma, existing.transactionId);
    else {
      const nextTotal = await projectSaleTotal(prisma, existing.transactionId, { omitLineId: lid });
      await assertSaleTotalCoversAppliedCredit(prisma, existing.transactionId, nextTotal);
    }
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
  try {
  const result = await prisma.$transaction(async (tx) => {
    await lockKey(tx, `sale-voucher:${existing.transactionId}`);
    if (existing.loanLineId) await lockKey(tx, `loan-line:${existing.loanLineId}`);
    if ((await tx.salesReturnLine.count({ where: { saleLineId: lid } })) > 0) {
      throw new RequestError(409, "ပြန်အမ်းစာရင်းရှိလို့ မဖျက်နိုင်ပါ");
    }
    if (purgeIfEmpty && (await tx.saleLine.count({ where: { transactionId: existing.transactionId, NOT: { id: lid } } })) === 0) {
      await assertSaleAppliedDelete(tx, existing.transactionId);
    }
    await restoreLoanFromConvertedLine(tx, { loanLineId: existing.loanLineId, quantity: existing.quantity, unitId: existing.unitId });
    await removeSaleLineLedger(lid, tx);
    await tx.saleLine.delete({ where: { id: lid } });
    await replayItems(tx, [existing.itemId]);
    await auditFromRequest(req, "DELETE", "sale_line", lid, { transactionId: existing.transactionId }, tx);
    const left = await tx.saleLine.count({ where: { transactionId: existing.transactionId } });
    if (left > 0 || !purgeIfEmpty) {
      const nextTotal = await recalcSaleTransactionTotal(existing.transactionId, tx);
      await assertSaleTotalCoversAppliedCredit(tx, existing.transactionId, nextTotal);
      await refreshReceivableStatus(existing.transactionId, tx);
      return { transactionDeleted: false as const, lineIds: [lid] };
    }
    const purged = await purgeSaleTransaction(existing.transactionId, tx);
    await auditFromRequest(
      req,
      "DELETE",
      "sale_transaction",
      existing.transactionId,
      { reason: "last_line", paymentCount: purged?.paymentCount ?? 0 },
      tx,
    );
    return {
      transactionDeleted: true as const,
      transactionId: existing.transactionId,
      lineIds: purged?.lineIds.length ? purged.lineIds : [lid],
    };
  });
  return res.json(result);
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

const paymentListSchema = z.object({
  from: dateOnlySchema.optional(),
  to: dateOnlySchema.optional(),
  moneyAccountId: z.string().min(1).optional(),
  customerId: z.string().min(1).optional(),
  limit: coercedIntegerNumber().positive().max(2000).optional(),
});

router.get("/payments", async (req: Request, res: Response) => {
  const parsed = paymentListSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const where: Prisma.SalePaymentWhereInput = { ...paymentRangeWhere(parsed.data) };
  const saleScope = scopedBuyerId(getAuth(req), "sales");
  if (saleScope !== undefined || parsed.data.customerId) {
    where.transaction = {
      ...(saleScope !== undefined ? { buyerId: saleScope } : {}),
      ...(parsed.data.customerId ? { customerId: parsed.data.customerId } : {}),
    };
  }
  const limit = parsed.data.limit ?? PAYMENT_LIST_LIMIT_DEFAULT;
  const [found, totals, accountGroups, datePartyGroups] = await Promise.all([
    prisma.salePayment.findMany({
      where,
      orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
      take: limit,
      select: {
        id: true,
        paymentDate: true,
        amount: true,
        note: true,
        createdAt: true,
        moneyAccount: { select: { id: true, name: true, kind: true } },
        transaction: {
          select: {
            id: true,
            sequence: true,
            saleDate: true,
            totalAmount: true,
            customer: { select: { id: true, name: true } },
          },
        },
      },
    }),
    prisma.salePayment.aggregate({ where, _sum: { amount: true }, _count: true }),
    prisma.salePayment.groupBy({
      by: ["moneyAccountId"],
      where,
      _sum: { amount: true },
      _count: { _all: true },
    }),
    queryPaymentDatePartyGroups({
      kind: "sale",
      from: parsed.data.from,
      to: parsed.data.to,
      moneyAccountId: parsed.data.moneyAccountId,
      partyId: parsed.data.customerId,
      buyerId: saleScope,
    }),
  ]);
  const accountIds = accountGroups.flatMap((group) => (group.moneyAccountId ? [group.moneyAccountId] : []));
  const accounts = accountIds.length
    ? await prisma.moneyAccount.findMany({
        where: { id: { in: accountIds } },
        select: { id: true, name: true, kind: true },
      })
    : [];
  const count = totals._count;
  return res.json({
    rows: found.map((row) => ({
      id: row.id,
      paymentDate: dateKey(row.paymentDate),
      amount: moneyText(row.amount),
      note: row.note,
      createdAt: row.createdAt.toISOString(),
      moneyAccount: row.moneyAccount,
      transaction: {
        id: row.transaction.id,
        sequence: row.transaction.sequence,
        saleDate: dateKey(row.transaction.saleDate),
        totalAmount: moneyText(row.transaction.totalAmount),
        party: row.transaction.customer,
      },
    })),
    groups: datePartyGroups,
    summary: {
      count,
      total: moneyText(totals._sum.amount),
      byAccount: summarizeAccounts(accountGroups, accounts),
    },
    truncated: count > limit,
  });
});

const paymentSchema = z.object({
  paymentDate: dateOnlySchema,
  amount: z.union([z.number().positive(), z.string()]),
  note: z.string().nullable().optional(),
  moneyAccountId: z.string().min(1).nullable().optional(),
});

export async function recordSalePayment(input: {
  transactionId: string;
  paymentDate: Date;
  amount: Prisma.Decimal;
  note: string | null;
  moneyAccountId: string | null;
  audit?: (db: Db, paymentId: string) => Promise<void>;
}) {
  return prisma.$transaction(async (db) => {
    await lockKey(db, `sale-voucher:${input.transactionId}`);
    const tx = await db.saleTransaction.findUnique({
      where: { id: input.transactionId },
      select: { id: true, totalAmount: true, returnCredit: true },
    });
    if (!tx) throw new RequestError(404, "Not found");
    const settled = await db.salePayment.aggregate({
      where: { transactionId: tx.id },
      _sum: { amount: true },
    });
    const due = outstandingBalance(tx.totalAmount, tx.returnCredit, settled._sum.amount ?? 0);
    assertWithinOutstanding(input.amount, due);
    const created = await db.salePayment.create({
      data: {
        transactionId: tx.id,
        paymentDate: input.paymentDate,
        amount: input.amount,
        note: input.note,
        moneyAccountId: input.moneyAccountId ?? (await resolveMoneyAccountId(db, null)),
      },
    });
    await refreshReceivableStatus(tx.id, db);
    await syncSalePayment(created.id, db);
    if (input.audit) await input.audit(db, created.id);
    return created;
  });
}

router.post("/transactions/:id/payments", async (req: Request, res: Response) => {
  const parsed = paymentSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const txRow = await prisma.saleTransaction.findUnique({
    where: { id: oneParam(req.params.id) },
    select: { id: true, buyerId: true },
  });
  if (!txRow || hidesRow(getAuth(req), "sales", txRow.buyerId)) return res.status(404).json({ error: "Not found" });
  let amount: Prisma.Decimal;
  try {
    amount = parsePositivePaymentAmount(parsed.data.amount);
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
  let moneyAccountId: string | null = null;
  try {
    moneyAccountId = await resolveMoneyAccountId(prisma, parsed.data.moneyAccountId);
  } catch {
    return res.status(400).json({ error: "ငွေသား/ဘဏ်အကောင့် မတွေ့ပါ" });
  }
  try {
    const payment = await recordSalePayment({
      transactionId: txRow.id,
      paymentDate: parseDateOnly(parsed.data.paymentDate),
      amount,
      note: parsed.data.note ?? null,
      moneyAccountId,
      audit: (db, paymentId) =>
        auditFromRequest(req, "CREATE", "sale_payment", paymentId, { transactionId: txRow.id, amount: amount.toString() }, db),
    });
    return res.status(201).json(payment);
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

router.delete("/payments/:id", async (req: Request, res: Response) => {
  const paymentId = String(req.params.id);
  const existing = await prisma.salePayment.findUnique({
    where: { id: paymentId },
    include: { transaction: { select: { buyerId: true } } },
  });
  if (!existing || hidesRow(getAuth(req), "sales", existing.transaction.buyerId)) {
    return res.status(404).json({ error: "Not found" });
  }
  await prisma.$transaction(async (tx) => {
    await lockKey(tx, `sale-voucher:${existing.transactionId}`);
    await assertNotBankMatched(tx, "SALE_PAYMENT", [existing.id]);
    await tx.salePayment.delete({ where: { id: existing.id } });
    await removeJournal("SALE_PAYMENT", existing.id, tx);
    await refreshReceivableStatus(existing.transactionId, tx);
    await auditFromRequest(
      req,
      "DELETE",
      "sale_payment",
      existing.id,
      { transactionId: existing.transactionId, amount: existing.amount.toString() },
      tx,
    );
  });
  return res.status(204).send();
});

const saleInvoiceSchema = z.object({
  customerId: z.string().min(1),
  saleDate: dateOnlySchema,
  sequence: integerNumber().positive().optional(),
  customerInvoiceRef: z.string().max(200).nullable().optional(),
  buyerId: z.string().nullable().optional(),
  locationId: z.string().optional(),
  paymentDate: dateOnlySchema.optional(),
  paymentAmount: z.union([z.number().positive(), z.string()]).optional(),
  cashDownPercent: z.union([z.number(), z.string()]).optional(),
  settlement: z
    .enum(["CASH_DOWN", "FULL_CREDIT", "PARTIAL_PAY", "CASH_DOWN_PCT"])
    .optional(),
  confirmNegativeStock: z.boolean().optional(),
  lines: z
    .array(
      z.object({
        itemId: z.string().min(1),
        unitId: z.string().min(1),
        quantity: z.union([z.number().positive(), z.string()]),
        unitPrice: z.union([z.number().nonnegative(), z.string()]),
        discountPercent: z.union([z.number().min(0).max(100), z.string()]).optional(),
      }),
    )
    .min(1),
});

const saleInvoiceT1Schema = saleInvoiceSchema.extend({
  saleSubtotalDiscountPercent: z.union([z.number(), z.string()]),
});

async function createSaleInvoiceWithSettlement(
  req: Request,
  res: Response,
  args: {
    entrySource: string;
    noteCashDown: string;
    notePartial: string;
    noteCashDownPct: string;
    saleSubtotalDiscountPercent?: Prisma.Decimal;
    payload: z.infer<typeof saleInvoiceSchema>;
  },
) {
  const {
    entrySource,
    noteCashDown,
    notePartial,
    noteCashDownPct,
    saleSubtotalDiscountPercent,
    payload,
  } = args;
  const {
    customerId,
    saleDate,
    sequence: seqIn,
    customerInvoiceRef,
    buyerId: buyerIdIn,
    locationId: locationIdIn,
    paymentDate: paymentDateIn,
    paymentAmount: paymentAmountIn,
    cashDownPercent: cashDownPercentIn,
    settlement: settlementIn,
    lines: lineInputs,
  } = payload;
  const assignedBuyer = assignOwnBuyer(getAuth(req), "sales", buyerIdIn);
  if (!assignedBuyer.ok) return res.status(403).json({ error: assignedBuyer.error });
  const buyerId = assignedBuyer.buyerId;
  const settlement = settlementIn ?? (await loadShopSettings()).defaultSettlement;
  if (settlement === "CASH_DOWN" && (!paymentDateIn || !paymentDateIn.trim())) {
    return res.status(400).json({ error: "paymentDate is required for cash down settlement" });
  }
  if (settlement === "PARTIAL_PAY") {
    if (!paymentDateIn || !paymentDateIn.trim()) {
      return res.status(400).json({ error: "paymentDate is required for partial pay settlement" });
    }
    if (paymentAmountIn == null || (typeof paymentAmountIn === "string" && !String(paymentAmountIn).trim())) {
      return res.status(400).json({ error: "paymentAmount is required for partial pay settlement" });
    }
  }
  if (settlement === "CASH_DOWN_PCT") {
    if (!paymentDateIn || !paymentDateIn.trim()) {
      return res.status(400).json({ error: "paymentDate is required for cash down percent settlement" });
    }
    if (
      cashDownPercentIn == null ||
      (typeof cashDownPercentIn === "string" && !String(cashDownPercentIn).trim())
    ) {
      return res.status(400).json({ error: "cashDownPercent is required for cash down percent settlement" });
    }
  }

  const date = parseDateOnly(saleDate);
  const locationId = await resolveLocationId(locationIdIn);
  const payDate = paymentDateIn ? parseDateOnly(paymentDateIn) : date;
  const partialPayDec =
    settlement === "PARTIAL_PAY" && paymentAmountIn != null
      ? new Prisma.Decimal(String(paymentAmountIn))
      : null;
  let sequence = seqIn;
  if (sequence == null) {
    const last = await prisma.saleTransaction.findFirst({
      where: { customerId, saleDate: date },
      orderBy: { sequence: "desc" },
      select: { sequence: true },
    });
    sequence = (last?.sequence ?? 0) + 1;
  }
  const existing = await prisma.saleTransaction.findUnique({
    where: { customerId_saleDate_sequence: { customerId, saleDate: date, sequence } },
  });
  if (existing) {
    return res.status(409).json({
      error: `Transaction already exists for this customer, date, and sequence (${sequence}).`,
    });
  }

  try {
    const outboundLines = lineInputs.map((line) => ({
      itemId: line.itemId,
      unitId: line.unitId,
      quantity: parseStockQuantity(line.quantity),
    }));
    await assertOutboundStockLines({
      locationId,
      confirmNegativeStock: payload.confirmNegativeStock,
      lines: outboundLines,
    });
    const prepared = await prepareSaleLines(lineInputs, saleSubtotalDiscountPercent);
    const { transactionId, lineIds } = await prisma.$transaction(async (tx) => {
      await lockKey(tx, `sale-seq:${customerId}:${dateKey(date)}`);
      await lockStockKeys(
        tx,
        outboundLines.map((line) => ({ itemId: line.itemId, locationId })),
      );
      await assertOutboundStockLines({
        db: tx,
        locationId,
        confirmNegativeStock: payload.confirmNegativeStock,
        lines: outboundLines,
      });
      if (seqIn == null) {
        const lastInside = await tx.saleTransaction.findFirst({
          where: { customerId, saleDate: date },
          orderBy: { sequence: "desc" },
          select: { sequence: true },
        });
        sequence = (lastInside?.sequence ?? 0) + 1;
      }
      const clash = await tx.saleTransaction.findUnique({
        where: { customerId_saleDate_sequence: { customerId, saleDate: date, sequence: sequence! } },
        select: { id: true },
      });
      if (clash) {
        throw new RequestError(409, `Transaction already exists for this customer, date, and sequence (${sequence}).`);
      }
      const transaction = await tx.saleTransaction.create({
        data: {
          customerId,
          saleDate: date,
          sequence,
          totalAmount: new Prisma.Decimal(0),
          receivedAmount: new Prisma.Decimal(0),
          arStatus: "OPEN",
          entrySource,
          customerInvoiceRef: customerInvoiceRef?.trim() || null,
          saleSubtotalDiscountPercent:
            saleSubtotalDiscountPercent ?? new Prisma.Decimal(0),
          locationId,
          ...(buyerId !== undefined ? { buyerId } : {}),
        },
      });

      const lineIds: string[] = [];
      for (let i = 0; i < prepared.length; i += 1) {
        const ready = prepared[i]!;
        const created = await tx.saleLine.create({
          data: {
            transactionId: transaction.id,
            itemId: ready.itemId,
            unitId: ready.unitId,
            quantity: ready.quantity,
            unitPrice: ready.unitPrice,
            discountPercent: ready.discount,
            lineAmount: ready.lineAmount,
            sortOrder: i,
          },
        });
        lineIds.push(created.id);
      }

      const agg = await tx.saleLine.aggregate({
        where: { transactionId: transaction.id },
        _sum: { lineAmount: true },
      });
      const gross = agg._sum.lineAmount ?? new Prisma.Decimal(0);
      let total = gross;
      if (saleSubtotalDiscountPercent != null) {
        const factor = new Prisma.Decimal(1).sub(saleSubtotalDiscountPercent.div(100));
        total = new Prisma.Decimal(gross.mul(factor).toDecimalPlaces(2).toString());
      }
      await tx.saleTransaction.update({
        where: { id: transaction.id },
        data: { totalAmount: total },
      });

      if (settlement === "CASH_DOWN") {
        const payNote =
          customerInvoiceRef?.trim() != null && customerInvoiceRef.trim().length > 0
            ? `${noteCashDown}|invoice:${customerInvoiceRef.trim()}`
            : noteCashDown;
        await tx.salePayment.create({
          data: {
            transactionId: transaction.id,
            paymentDate: payDate,
            amount: total,
            note: payNote,
            moneyAccountId: await resolveMoneyAccountId(tx, null),
          },
        });
        await tx.saleTransaction.update({
          where: { id: transaction.id },
          data: { receivedAmount: total, arStatus: "PAID" },
        });
      } else if (settlement === "PARTIAL_PAY" && partialPayDec) {
        if (partialPayDec.lte(0)) throw new Error("Partial payment amount must be greater than 0");
        if (!partialPayDec.lt(total)) {
          throw new Error("Partial payment amount must be less than invoice total; use cash down for full pay");
        }
        const payNote =
          customerInvoiceRef?.trim() != null && customerInvoiceRef.trim().length > 0
            ? `${notePartial}|invoice:${customerInvoiceRef.trim()}`
            : notePartial;
        await tx.salePayment.create({
          data: {
            transactionId: transaction.id,
            paymentDate: payDate,
            amount: partialPayDec,
            note: payNote,
            moneyAccountId: await resolveMoneyAccountId(tx, null),
          },
        });
        const recvAgg = await tx.salePayment.aggregate({
          where: { transactionId: transaction.id },
          _sum: { amount: true },
        });
        const received = recvAgg._sum.amount ?? new Prisma.Decimal(0);
        const arStatus = received.gte(total) ? "PAID" : "PARTIAL";
        await tx.saleTransaction.update({
          where: { id: transaction.id },
          data: { receivedAmount: received, arStatus },
        });
      } else if (settlement === "CASH_DOWN_PCT") {
        const pctDec = new Prisma.Decimal(String(cashDownPercentIn));
        if (pctDec.lte(0) || pctDec.gt(100)) {
          throw new Error("Cash down percent must be greater than 0 and at most 100");
        }
        const payAmt = cashDownReceiptAmount(total, pctDec);
        if (payAmt.lte(0)) {
          throw new Error("Cash down payment amount must be positive (check invoice total and percent)");
        }
        const pctTag = pctDec.toDecimalPlaces(4).toString();
        const payNoteBase = `${noteCashDownPct}|pct:${pctTag}`;
        const payNote =
          customerInvoiceRef?.trim() != null && customerInvoiceRef.trim().length > 0
            ? `${payNoteBase}|invoice:${customerInvoiceRef.trim()}`
            : payNoteBase;
        await tx.salePayment.create({
          data: {
            transactionId: transaction.id,
            paymentDate: payDate,
            amount: payAmt,
            note: payNote,
            moneyAccountId: await resolveMoneyAccountId(tx, null),
          },
        });
        const recvAgg = await tx.salePayment.aggregate({
          where: { transactionId: transaction.id },
          _sum: { amount: true },
        });
        const received = recvAgg._sum.amount ?? new Prisma.Decimal(0);
        const arStatus = received.gte(total) ? "PAID" : "PARTIAL";
        await tx.saleTransaction.update({
          where: { id: transaction.id },
          data: { receivedAmount: received, arStatus },
        });
      }

      for (const lineId of lineIds) await syncSaleLineToLedger(lineId, tx);
      await replayItems(tx, outboundLines.map((line) => line.itemId), Boolean(payload.confirmNegativeStock));
      await syncSaleJournal(transaction.id, tx, true);
      await syncSalePaymentsForTransaction(transaction.id, tx);
      await auditFromRequest(req, "CREATE", "sale_transaction", transaction.id, { entrySource, settlement }, tx);
      await rememberVoucherDate(getAuth(req).sub, payload.saleDate, tx);
      return { transactionId: transaction.id, lineIds };
    });

    const full = await prisma.saleTransaction.findUnique({
      where: { id: transactionId },
      include: {
        customer: true,
        buyer: true,
        location: { select: { id: true, name: true, kind: true } },
        payments: { orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }] },
        lines: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], include: { item: true, unit: true } },
      },
    });
    return res.status(201).json(full);
  } catch (e) {
    if (sendStockError(res, e)) return;
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message });
    const msg = e instanceof Error ? e.message : "Failed";
    if (msg.startsWith("Line ") || msg.startsWith("Partial payment") || msg.startsWith("Cash down")) {
      return res.status(400).json({ error: msg });
    }
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return res.status(409).json({ error: "Transaction already exists for this customer, date, and sequence." });
    }
    console.error(e);
    return res.status(500).json({ error: msg });
  }
}

router.post("/customer-invoice-t1", async (req: Request, res: Response) => {
  const parsed = saleInvoiceT1Schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const disc = new Prisma.Decimal(String(parsed.data.saleSubtotalDiscountPercent));
  if (disc.lt(0) || !disc.lt(100)) {
    return res.status(400).json({
      error: "saleSubtotalDiscountPercent must be at least 0 and less than 100",
    });
  }
  return createSaleInvoiceWithSettlement(req, res, {
    entrySource: ENTRY_SOURCE_CUSTOMER_INVOICE_T1,
    noteCashDown: NOTE_CASH_DOWN_T1,
    notePartial: NOTE_PARTIAL_T1,
    noteCashDownPct: NOTE_CASH_DOWN_PCT_T1,
    saleSubtotalDiscountPercent: disc,
    payload: parsed.data,
  });
});

export default router;
