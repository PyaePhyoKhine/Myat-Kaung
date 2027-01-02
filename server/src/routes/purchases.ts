import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { coercedIntegerNumber, integerNumber } from "../lib/zod3Compatibility.js";
import { PAYMENT_LIST_LIMIT_DEFAULT, moneyText, paymentRangeWhere, queryPaymentDatePartyGroups, summarizeAccounts } from "../lib/paymentList.js";
import { assertWithinOutstanding, outstandingBalance, parsePositivePaymentAmount, sessionMoney } from "../lib/outstanding.js";
import { lockKey, prisma, runTx, type Db } from "../lib/prisma.js";
import { assertNotBankMatched } from "../lib/bankMatch.js";
import { dateOnlySchema, parseDateOnly } from "../lib/dates.js";
import { RequestError, oneParam } from "../lib/http.js";
import { parseStockQuantity } from "../lib/stockQuantity.js";
import { assertPostableBaseQuantity, assertPostableMoney, discountedMoney } from "../lib/postingGuard.js";
import { comparableBasePrice, convertUnitPrice, latestPriceChanges } from "../lib/purchasePriceHistory.js";
import { recalcPurchaseTransactionTotal } from "../lib/totals.js";
import {
  removeJournal,
  syncPurchaseJournal,
  syncPurchasePayment,
  syncPurchasePaymentsForTransaction,
} from "../lib/accounting.js";
import {
  removePurchaseLineLedger,
  syncPurchaseLineToLedger,
} from "../lib/stockLedger.js";
import { replayItems } from "../lib/fifo.js";
import { assertInboundRemoval, lockStockKeys, sendStockError } from "../lib/negativeStock.js";
import { adjustLoanForConvertedQtyChange, assertLoanLinkedItemLocked, restoreLoanFromConvertedLine } from "../lib/loanSync.js";
import { loadShopSettings, rememberVoucherDate, resolveMoneyAccountId } from "../lib/shopSettings.js";
import { resyncChangedSaleJournalsForItems, resyncSaleJournalsForItems } from "../lib/accounting.js";
import { resolveLocationId } from "../lib/inventory.js";
import { auditFromRequest } from "../lib/auditLog.js";
import { applyBookOrder } from "../lib/bookOrder.js";
import {
  APPLIED_RETURN_DELETE_BLOCK,
  APPLIED_RETURN_EDIT_BLOCK,
  assertPurchaseAppliedDelete,
  assertPurchaseAppliedEdit,
  assertPurchaseTotalCoversAppliedCredit,
  countPurchaseAppliedReturns,
  projectPurchaseTotal,
} from "../lib/appliedReturnGuard.js";
import { assignOwnBuyer, hidesRow, scopedBuyerId } from "../lib/permissions.js";
import { forbidReadOnlyWrites, getAuth, requireAuth, requireModule } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);
router.use(requireModule("purchases"));
router.use(forbidReadOnlyWrites);

function dateKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** Move an existing purchase onto another date / sequence / supplier. Null when nothing changed. */
async function relocatePurchase(
  id: string,
  next: { purchaseDate?: string; sequence?: number; supplierId?: string },
): Promise<{ status: number; error: string } | null> {
  if (next.purchaseDate == null && next.sequence == null && next.supplierId == null) return null;
  const existing = await prisma.purchaseTransaction.findUnique({ where: { id } });
  if (!existing) return { status: 404, error: "Not found" };
  const date = next.purchaseDate != null ? parseDateOnly(next.purchaseDate) : existing.purchaseDate;
  const sequence = next.sequence ?? existing.sequence;
  const supplierId = next.supplierId ?? existing.supplierId;
  if (
    supplierId === existing.supplierId &&
    sequence === existing.sequence &&
    dateKey(date) === dateKey(existing.purchaseDate)
  ) {
    return null;
  }
  if ((await countPurchaseAppliedReturns(prisma, id)) > 0) {
    return { status: 409, error: APPLIED_RETURN_EDIT_BLOCK };
  }
  const clash = await prisma.purchaseTransaction.findFirst({
    where: { supplierId, purchaseDate: date, sequence, NOT: { id } },
    select: { id: true },
  });
  if (clash) {
    return { status: 409, error: "ဒီ ဖြန့်ဖြူးသူ၊ ရက်စွဲ၊ အမှတ်စဉ် နဲ့ စာရင်းရှိပြီးသားပါ။" };
  }
  try {
    await runTx(prisma, async (tx) => {
      await lockKey(tx, `purchase:${supplierId}:${dateKey(date)}:${sequence}`);
      const again = await tx.purchaseTransaction.findFirst({
        where: { supplierId, purchaseDate: date, sequence, NOT: { id } },
        select: { id: true },
      });
      if (again) throw new RequestError(409, "ဒီ ဖြန့်ဖြူးသူ၊ ရက်စွဲ၊ အမှတ်စဉ် နဲ့ စာရင်းရှိပြီးသားပါ။");
      await tx.purchaseTransaction.update({
        where: { id },
        data: { supplierId, purchaseDate: date, sequence },
      });
      await syncPurchaseJournal(id, tx);
    });
  } catch (e) {
    if (e instanceof RequestError) return { status: e.status, error: e.message };
    throw e;
  }
  return null;
}

const PURCHASE_SLOT_TAKEN = "ဒီရက်စွဲမှာ တစ်ခြားအဝယ်ရှိပြီးသားပါ။ Sequence ပြောင်းပါ။";
const SUPPLIER_MISSING = "ဖြန့်ဖြူးရောင်းချသူ မတွေ့ပါ။";
const SUPPLIER_PAYMENT_BLOCK = "ငွေပေးမှတ်တမ်းရှိလို့ ဖြန့်ဖြူးရောင်းချသူ မပြောင်းနိုင်ပါ";
const SUPPLIER_RETURN_BLOCK = "ပြန်အမ်းစာရင်းရှိလို့ ဖြန့်ဖြူးရောင်းချသူ မပြောင်းနိုင်ပါ";
const WAREHOUSE_MISMATCH = "ဂိုဒေါင်မတူလို့ ဖြန့်ဖြူးရောင်းချသူ မပြောင်းနိုင်ပါ";

type MoveBlock = { status: number; error: string };

async function placePurchaseLineOnTransaction(db: Db, lineId: string, sourceId: string, targetId: string): Promise<void> {
  if (targetId === sourceId) return;
  const maxSort = await db.purchaseLine.aggregate({
    where: { transactionId: targetId },
    _max: { sortOrder: true },
  });
  await db.purchaseLine.update({
    where: { id: lineId },
    data: { transactionId: targetId, sortOrder: (maxSort._max.sortOrder ?? -1) + 1 },
  });
  await recalcPurchaseTransactionTotal(sourceId, db);
  await refreshPayableStatus(sourceId, db);
  await recalcPurchaseTransactionTotal(targetId, db);
  await refreshPayableStatus(targetId, db);
  await syncPurchaseLineToLedger(lineId, db);
}

async function deleteEmptyPurchaseTransaction(db: Db, transactionId: string): Promise<void> {
  const [lines, payments, returns, appliedReturns] = await Promise.all([
    db.purchaseLine.count({ where: { transactionId } }),
    db.purchasePayment.count({ where: { transactionId } }),
    db.purchaseReturn.count({ where: { purchaseId: transactionId } }),
    countPurchaseAppliedReturns(db, transactionId),
  ]);
  if (lines > 0 || payments > 0 || returns > 0 || appliedReturns > 0) return;
  await removeJournal("PURCHASE", transactionId, db);
  await db.purchaseTransaction.delete({ where: { id: transactionId } });
}

/** Move one line to another date, sequence, or supplier. Sibling lines stay on the original voucher. */
async function movePurchaseLine(
  lineId: string,
  next: { purchaseDate?: string; sequence?: number; supplierId?: string },
  db: Db,
  blockTarget?: (buyerId: string | null) => MoveBlock | null,
): Promise<MoveBlock | null> {
  if (next.purchaseDate == null && next.sequence == null && next.supplierId == null) return null;
  const line = await db.purchaseLine.findUnique({
    where: { id: lineId },
    include: { transaction: true },
  });
  if (!line) return { status: 404, error: "Not found" };
  const date = next.purchaseDate != null ? parseDateOnly(next.purchaseDate) : line.transaction.purchaseDate;
  const sequence = next.sequence ?? line.transaction.sequence;
  const supplierId = next.supplierId ?? line.transaction.supplierId;
  const supplierChanges = supplierId !== line.transaction.supplierId;
  const placementChanges =
    sequence !== line.transaction.sequence || dateKey(date) !== dateKey(line.transaction.purchaseDate);
  if (!supplierChanges && !placementChanges) return null;

  if (!supplierChanges) {
    await lockKey(db, `purchase:${line.transaction.supplierId}:${dateKey(date)}:${sequence}`);
    const sourceId = line.transactionId;
    let target = await db.purchaseTransaction.findUnique({
      where: {
        supplierId_purchaseDate_sequence: {
          supplierId: line.transaction.supplierId,
          purchaseDate: date,
          sequence,
        },
      },
    });
    if (target && target.id !== sourceId && target.entrySource !== line.transaction.entrySource) {
      return { status: 409, error: PURCHASE_SLOT_TAKEN };
    }
    if (!target) {
      target = await db.purchaseTransaction.create({
        data: {
          supplierId: line.transaction.supplierId,
          purchaseDate: date,
          sequence,
          buyerId: line.transaction.buyerId,
          locationId: line.transaction.locationId,
          entrySource: line.transaction.entrySource,
          supplierSubtotalDiscountPercent: line.transaction.supplierSubtotalDiscountPercent,
          totalAmount: new Prisma.Decimal(0),
        },
      });
    }
    if (target.id === sourceId) return null;
    const remainingAfterMove = await projectPurchaseTotal(db, sourceId, { omitLineId: lineId });
    const siblingsAfterMove = await db.purchaseLine.count({ where: { transactionId: sourceId, NOT: { id: lineId } } });
    if (siblingsAfterMove > 0) await assertPurchaseTotalCoversAppliedCredit(db, sourceId, remainingAfterMove);
    await placePurchaseLineOnTransaction(db, lineId, sourceId, target.id);
    await deleteEmptyPurchaseTransaction(db, sourceId);
    return null;
  }

  const supplier = await db.supplier.findUnique({ where: { id: supplierId }, select: { id: true } });
  if (!supplier) return { status: 400, error: SUPPLIER_MISSING };
  const sourceId = line.transactionId;
  const sourceKey = `purchase:${line.transaction.supplierId}:${dateKey(line.transaction.purchaseDate)}:${line.transaction.sequence}`;
  const destKey = `purchase:${supplierId}:${dateKey(date)}:${sequence}`;
  for (const key of [...new Set([sourceKey, destKey])].sort()) await lockKey(db, key);
  const [payments, returns, appliedReturns] = await Promise.all([
    db.purchasePayment.count({ where: { transactionId: sourceId } }),
    db.purchaseReturn.count({ where: { purchaseId: sourceId } }),
    countPurchaseAppliedReturns(db, sourceId),
  ]);
  if (payments > 0) return { status: 409, error: SUPPLIER_PAYMENT_BLOCK };
  if (returns > 0) return { status: 409, error: SUPPLIER_RETURN_BLOCK };
  if (appliedReturns > 0) return { status: 409, error: APPLIED_RETURN_EDIT_BLOCK };

  let target = await db.purchaseTransaction.findUnique({
    where: { supplierId_purchaseDate_sequence: { supplierId, purchaseDate: date, sequence } },
  });
  if (target && target.id !== sourceId && target.entrySource !== line.transaction.entrySource) {
    return { status: 409, error: PURCHASE_SLOT_TAKEN };
  }
  if (target && target.id !== sourceId) {
    const blocked = blockTarget?.(target.buyerId) ?? null;
    if (blocked) return blocked;
    if (target.locationId !== line.transaction.locationId) {
      return { status: 409, error: WAREHOUSE_MISMATCH };
    }
  }
  const siblings = await db.purchaseLine.count({
    where: { transactionId: sourceId, NOT: { id: lineId } },
  });
  if (!target && siblings === 0) {
    await db.purchaseTransaction.update({
      where: { id: sourceId },
      data: {
        supplierId,
        ...(placementChanges ? { purchaseDate: date, sequence } : {}),
      },
    });
    await recalcPurchaseTransactionTotal(sourceId, db);
    await refreshPayableStatus(sourceId, db);
    await syncPurchaseLineToLedger(lineId, db);
    return null;
  }
  if (!target) {
    target = await db.purchaseTransaction.create({
      data: {
        supplierId,
        purchaseDate: date,
        sequence,
        buyerId: line.transaction.buyerId,
        locationId: line.transaction.locationId,
        entrySource: line.transaction.entrySource,
        supplierSubtotalDiscountPercent: line.transaction.supplierSubtotalDiscountPercent,
        totalAmount: new Prisma.Decimal(0),
      },
    });
  }
  if (target.id === sourceId) return null;
  await placePurchaseLineOnTransaction(db, lineId, sourceId, target.id);
  await deleteEmptyPurchaseTransaction(db, sourceId);
  return null;
}

/** Net line amount: qty × unitPrice × (1 − discount%/100), money rounded to 2 dp. */
function computePurchaseLineAmount(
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
async function returnedPurchaseBase(purchaseLineId: string, db: Db = prisma): Promise<Prisma.Decimal> {
  const rows = await db.purchaseReturnLine.findMany({
    where: { purchaseLineId },
    select: { quantity: true, unit: { select: { quantityInBase: true } } },
  });
  return rows.reduce((sum, row) => sum.add(row.quantity.mul(row.unit.quantityInBase)), new Prisma.Decimal(0));
}

async function preparePurchaseLines(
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
    const lineAmount = computePurchaseLineAmount(quantity, unitPrice, discount);
    assertPostableBaseQuantity(quantity, unit.quantityInBase, label);
    assertPostableMoney(lineAmount, label);
    gross = gross.add(lineAmount);
    prepared.push({ itemId: line.itemId, unitId: line.unitId, quantity, unitPrice, discount, lineAmount });
  }
  if (headerDiscount != null) assertPostableMoney(discountedMoney(gross, headerDiscount), "ဘောက်ချာ");
  return prepared;
}

const ENTRY_SOURCE_COMPANY_INVOICE_T3 = "COMPANY_INVOICE_T3";
const PAYMENT_NOTE_CASH_DOWN_COMPANY_T3 = "CASH_DOWN:COMPANY_INVOICE_T3";
const PAYMENT_NOTE_PARTIAL_COMPANY_T3 = "PARTIAL_PAY:COMPANY_INVOICE_T3";
const PAYMENT_NOTE_CASH_DOWN_PCT_COMPANY_T3 = "CASH_DOWN_PCT:COMPANY_INVOICE_T3";

export async function refreshPayableStatus(transactionId: string, db: Db = prisma): Promise<void> {
  const [tx, pay] = await Promise.all([
    db.purchaseTransaction.findUnique({
      where: { id: transactionId },
      select: { totalAmount: true, returnCredit: true },
    }),
    db.purchasePayment.aggregate({
      where: { transactionId },
      _sum: { amount: true },
    }),
  ]);
  if (!tx) return;
  const paid = pay._sum.amount ?? new Prisma.Decimal(0);
  const owed = tx.totalAmount.sub(tx.returnCredit);
  const status = owed.lte(0) || paid.gte(owed) ? "PAID" : paid.lte(0) ? "OPEN" : "PARTIAL";
  await db.purchaseTransaction.update({
    where: { id: transactionId },
    data: { paidAmount: paid, apStatus: status },
  });
}

router.get("/transactions", async (req: Request, res: Response) => {
  const q = z
    .object({
      from: dateOnlySchema.optional(),
      to: dateOnlySchema.optional(),
      supplierId: z.string().optional(),
      apStatus: z.enum(["OPEN", "PARTIAL", "PAID"]).optional(),
    })
    .safeParse(req.query);
  if (!q.success) {
    return res.status(400).json({ error: q.error.flatten() });
  }
  const where: Prisma.PurchaseTransactionWhereInput = {};
  if (q.data.supplierId) where.supplierId = q.data.supplierId;
  if (q.data.apStatus) where.apStatus = q.data.apStatus;
  if (q.data.from || q.data.to) {
    where.purchaseDate = {};
    if (q.data.from) where.purchaseDate.gte = parseDateOnly(q.data.from);
    if (q.data.to) where.purchaseDate.lte = parseDateOnly(q.data.to);
  }
  const purchaseScope = scopedBuyerId(getAuth(req), "purchases");
  if (purchaseScope !== undefined) where.buyerId = purchaseScope;
  const rows = await prisma.purchaseTransaction.findMany({
    where,
    include: {
      supplier: true,
      buyer: true,
      _count: { select: { lines: true, returns: true } },
      payments: {
        orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
        include: { moneyAccount: { select: { id: true, name: true, kind: true } } },
      },
    },
    orderBy: [{ purchaseDate: "desc" }, { sequence: "asc" }],
  });
  return res.json(rows);
});

const bookOrderSchema = z.object({
  purchaseDate: dateOnlySchema,
  sequence: integerNumber().positive(),
  lineIds: z.array(z.string().min(1)).max(5000),
});

router.put("/book-order", async (req: Request, res: Response) => {
  const parsed = bookOrderSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const date = parseDateOnly(parsed.data.purchaseDate);
  try {
    const result = await prisma.$transaction(async (tx) => {
      const applied = await applyBookOrder(tx, {
        kind: "purchase",
        date,
        sequence: parsed.data.sequence,
        lineIds: parsed.data.lineIds,
        isVisible: (buyerId) => !hidesRow(getAuth(req), "purchases", buyerId),
      });
      if (applied.updated > 0) {
        await auditFromRequest(
          req,
          "UPDATE",
          "purchase_book_order",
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

/** Same purchaseDate + sequence as anchor tx — grid တွင် supplier မတူသော လိုင်းများ သိမ်းထားသည့်အခါ ခွဲသိမ်းထားသော txs အားလုံး။ */
router.get("/transactions/:id/session", async (req: Request, res: Response) => {
  const anchor = await prisma.purchaseTransaction.findUnique({
    where: { id: oneParam(req.params.id) },
    select: {
      id: true,
      purchaseDate: true,
      sequence: true,
      buyerId: true,
    },
  });
  if (!anchor || hidesRow(getAuth(req), "purchases", anchor.buyerId)) return res.status(404).json({ error: "Not found" });
  const purchaseScope = scopedBuyerId(getAuth(req), "purchases");

  const transactions = await prisma.purchaseTransaction.findMany({
    where: {
      purchaseDate: anchor.purchaseDate,
      sequence: anchor.sequence,
      ...(purchaseScope !== undefined ? { buyerId: purchaseScope } : {}),
    },
    include: {
      supplier: true,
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
      _count: { select: { lines: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  const ids = transactions.map((tx) => tx.id);
  const paidRows =
    ids.length === 0
      ? []
      : await prisma.purchasePayment.groupBy({
          by: ["transactionId"],
          where: { transactionId: { in: ids } },
          _sum: { amount: true },
        });
  const paidById = new Map(paidRows.map((row) => [row.transactionId, row._sum.amount ?? 0]));

  return res.json({
    purchaseDate: anchor.purchaseDate,
    sequence: anchor.sequence,
    anchorId: anchor.id,
    transactions: transactions.map((tx) => ({
      ...tx,
      ...sessionMoney(tx.totalAmount, tx.returnCredit, paidById.get(tx.id) ?? 0),
    })),
  });
});

router.get("/transactions/:id", async (req: Request, res: Response) => {
  const row = await prisma.purchaseTransaction.findUnique({
    where: { id: oneParam(req.params.id) },
    include: {
      supplier: true,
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
  if (!row || hidesRow(getAuth(req), "purchases", row.buyerId)) return res.status(404).json({ error: "Not found" });
  return res.json(row);
});

router.get("/lines/present", async (req: Request, res: Response) => {
  const raw = typeof req.query.ids === "string" ? req.query.ids : "";
  const ids = [...new Set(raw.split(",").map((id) => id.trim()).filter(Boolean))].slice(0, 150);
  if (ids.length === 0) return res.json({ ids: [] });
  const rows = await prisma.purchaseLine.findMany({
    where: { id: { in: ids } },
    select: { id: true, transaction: { select: { buyerId: true } } },
  });
  const auth = getAuth(req);
  return res.json({
    ids: rows.filter((row) => !hidesRow(auth, "purchases", row.transaction.buyerId)).map((row) => row.id),
  });
});

router.get("/last-line", async (req: Request, res: Response) => {
  const q = z
    .object({
      supplierId: z.string().min(1),
      itemId: z.string().min(1),
    })
    .safeParse(req.query);
  if (!q.success) {
    return res.status(400).json({ error: q.error.flatten() });
  }

  const purchaseScope = scopedBuyerId(getAuth(req), "purchases");
  const last = await prisma.purchaseLine.findFirst({
    where: {
      itemId: q.data.itemId,
      transaction: {
        supplierId: q.data.supplierId,
        ...(purchaseScope !== undefined ? { buyerId: purchaseScope } : {}),
      },
    },
    include: {
      unit: true,
      transaction: { select: { purchaseDate: true, sequence: true } },
    },
    orderBy: [
      { transaction: { purchaseDate: "desc" } },
      { transaction: { sequence: "desc" } },
      { sortOrder: "desc" },
      { createdAt: "desc" },
    ],
  });

  if (!last) {
    return res.json({ found: false });
  }
  return res.json({
    found: true,
    unitId: last.unitId,
    unitLabel: last.unit.label,
    unitPrice: last.unitPrice,
    purchaseDate: last.transaction.purchaseDate,
    sequence: last.transaction.sequence,
  });
});

const priceHistoryQuery = z.object({
  itemId: z.string().min(1),
  unitId: z.string().min(1),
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

  const purchaseScope = scopedBuyerId(getAuth(req), "purchases");
  const lines = await prisma.purchaseLine.findMany({
    where: {
      itemId: q.data.itemId,
      ...(q.data.excludeTransactionId ? { transactionId: { not: q.data.excludeTransactionId } } : {}),
      ...(purchaseScope !== undefined ? { transaction: { buyerId: purchaseScope } } : {}),
    },
    select: {
      id: true,
      unitPrice: true,
      sortOrder: true,
      createdAt: true,
      unit: { select: { id: true, label: true, quantityInBase: true } },
      transaction: {
        select: {
          purchaseDate: true,
          sequence: true,
          supplier: { select: { id: true, name: true } },
        },
      },
    },
    orderBy: [
      { transaction: { purchaseDate: "asc" } },
      { transaction: { sequence: "asc" } },
      { sortOrder: "asc" },
      { createdAt: "asc" },
      { id: "asc" },
    ],
  });
  const usable = lines.filter((line) => line.unit.quantityInBase.gt(0));
  const present = (line: (typeof usable)[number]) => ({
    lineId: line.id,
    purchaseDate: dateKey(line.transaction.purchaseDate),
    supplierId: line.transaction.supplier.id,
    supplierName: line.transaction.supplier.name,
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
  supplierId: z.string().min(1).optional(),
  buyerId: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  purchaseDate: dateOnlySchema.optional(),
  sequence: integerNumber().positive().optional(),
  supplierInvoiceRef: z.string().max(200).nullable().optional(),
  supplierSubtotalDiscountPercent: z.union([z.number(), z.string()]).optional(),
});

const DATE_TAKEN = "ဒီ ဖြန့်ဖြူးရောင်းချသူ၊ ရက်စွဲ၊ အမှတ်စဉ် နဲ့ အဝယ် ရှိပြီးသားပါ။";

router.patch("/transactions/:id", async (req: Request, res: Response) => {
  const parsed = patchTxSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!id) return res.status(404).json({ error: "Not found" });
  const existing = await prisma.purchaseTransaction.findUnique({ where: { id } });
  if (!existing || hidesRow(getAuth(req), "purchases", existing.buyerId)) return res.status(404).json({ error: "Not found" });
  const assignedBuyer = assignOwnBuyer(getAuth(req), "purchases", parsed.data.buyerId);
  if (!assignedBuyer.ok) return res.status(403).json({ error: assignedBuyer.error });
  if (parsed.data.supplierId && parsed.data.supplierId !== existing.supplierId) {
    const [payments, returns, appliedReturns] = await Promise.all([
      prisma.purchasePayment.count({ where: { transactionId: id } }),
      prisma.purchaseReturn.count({ where: { purchaseId: id } }),
      countPurchaseAppliedReturns(prisma, id),
    ]);
    if (payments > 0) return res.status(409).json({ error: SUPPLIER_PAYMENT_BLOCK });
    if (returns > 0) return res.status(409).json({ error: SUPPLIER_RETURN_BLOCK });
    if (appliedReturns > 0) return res.status(409).json({ error: APPLIED_RETURN_EDIT_BLOCK });
  }

  const purchaseDate = parsed.data.purchaseDate
    ? parseDateOnly(parsed.data.purchaseDate)
    : existing.purchaseDate;
  const sequence = parsed.data.sequence ?? existing.sequence;
  const supplierId = parsed.data.supplierId ?? existing.supplierId;
  const dateChanged = dateKey(purchaseDate) !== dateKey(existing.purchaseDate);
  const sequenceChanged = sequence !== existing.sequence;
  if (dateChanged || sequenceChanged) {
    try {
      await assertPurchaseAppliedEdit(prisma, id);
    } catch (error) {
      if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
      throw error;
    }
  }
  let discount: Prisma.Decimal | undefined;
  if (parsed.data.supplierSubtotalDiscountPercent != null) {
    discount = new Prisma.Decimal(String(parsed.data.supplierSubtotalDiscountPercent));
    if (discount.lt(0) || !discount.lt(100)) {
      return res.status(400).json({ error: "နှုတ် % ကို 0 မှ 100 မတိုင်ခင် ဖြည့်ပါ။" });
    }
    try {
      const nextTotal = await projectPurchaseTotal(prisma, id, { headerDiscount: discount });
      await assertPurchaseTotalCoversAppliedCredit(prisma, id, nextTotal);
    } catch (error) {
      if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
      throw error;
    }
  }
  if (parsed.data.purchaseDate || parsed.data.sequence != null || parsed.data.supplierId) {
    const clash = await prisma.purchaseTransaction.findFirst({
      where: {
        supplierId,
        purchaseDate,
        sequence,
        NOT: { id },
      },
      select: { id: true },
    });
    if (clash) return res.status(409).json({ error: DATE_TAKEN });
  }

  try {
    if (discount != null && existing.entrySource === ENTRY_SOURCE_COMPANY_INVOICE_T3) {
      const agg = await prisma.purchaseLine.aggregate({
        where: { transactionId: id },
        _sum: { lineAmount: true },
      });
      const gross = new Prisma.Decimal(agg._sum.lineAmount ?? 0);
      if (gross.gt(0)) assertPostableMoney(discountedMoney(gross, discount), "ဘောက်ချာ");
    }
    const row = await prisma.$transaction(async (tx) => {
      await lockKey(tx, `purchase-voucher:${id}`);
      if (parsed.data.purchaseDate || parsed.data.sequence != null || parsed.data.supplierId) {
        await lockKey(tx, `purchase:${supplierId}:${dateKey(purchaseDate)}:${sequence}`);
        const again = await tx.purchaseTransaction.findFirst({
          where: { supplierId, purchaseDate, sequence, NOT: { id } },
          select: { id: true },
        });
        if (again) throw new RequestError(409, DATE_TAKEN);
      }
      const updated = await tx.purchaseTransaction.update({
        where: { id },
        data: {
          ...(parsed.data.supplierId ? { supplierId: parsed.data.supplierId } : {}),
          ...(parsed.data.buyerId !== undefined || assignedBuyer.buyerId !== undefined
            ? { buyerId: assignedBuyer.buyerId }
            : {}),
          ...(parsed.data.note !== undefined ? { note: parsed.data.note } : {}),
          ...(parsed.data.purchaseDate ? { purchaseDate } : {}),
          ...(parsed.data.sequence != null ? { sequence } : {}),
          ...(parsed.data.supplierInvoiceRef !== undefined
            ? { supplierInvoiceRef: parsed.data.supplierInvoiceRef?.trim() || null }
            : {}),
          ...(discount != null ? { supplierSubtotalDiscountPercent: discount } : {}),
        },
        include: { supplier: true, buyer: true },
      });
      if (discount != null) {
        const nextTotal = await recalcPurchaseTransactionTotal(updated.id, tx);
        await assertPurchaseTotalCoversAppliedCredit(tx, updated.id, nextTotal);
      } else await syncPurchaseJournal(updated.id, tx);
      await refreshPayableStatus(updated.id, tx);
      await auditFromRequest(req, "UPDATE", "purchase_transaction", updated.id, {}, tx);
      return updated;
    });
    return res.json(row);
  } catch (e) {
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message });
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return res.status(409).json({ error: DATE_TAKEN });
    }
    return res.status(404).json({ error: "Not found" });
  }
});

const splitSchema = z.object({
  supplierId: z.string().min(1),
  purchaseDate: dateOnlySchema,
});

router.post("/transactions/split", async (req: Request, res: Response) => {
  const parsed = splitSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const { supplierId, purchaseDate } = parsed.data;
  const date = parseDateOnly(purchaseDate);
  const locationId = await resolveLocationId(null);
  const tx = await prisma.$transaction(async (db) => {
    await lockKey(db, `purchase-seq:${supplierId}:${dateKey(date)}`);
    const last = await db.purchaseTransaction.findFirst({
      where: { supplierId, purchaseDate: date },
      orderBy: { sequence: "desc" },
      select: { sequence: true },
    });
    const created = await db.purchaseTransaction.create({
      data: {
        supplierId,
        purchaseDate: date,
        sequence: (last?.sequence ?? 0) + 1,
        totalAmount: new Prisma.Decimal(0),
        entrySource: "GRID",
        locationId,
      },
      include: { supplier: true, buyer: true },
    });
    await auditFromRequest(req, "CREATE", "purchase_transaction", created.id, {
      sequence: created.sequence,
    }, db);
    return created;
  });
  return res.status(201).json(tx);
});

const companyInvoiceT3Schema = z.object({
  supplierId: z.string().min(1),
  purchaseDate: dateOnlySchema,
  sequence: integerNumber().positive().optional(),
  supplierInvoiceRef: z.string().max(200).nullable().optional(),
  buyerId: z.string().nullable().optional(),
  locationId: z.string().optional(),
  paymentDate: dateOnlySchema.optional(),
  paymentAmount: z.union([z.number().positive(), z.string()]).optional(),
  cashDownPercent: z.union([z.number(), z.string()]).optional(),
  /** Supplier % off sum of line amounts (subtotal); payable = subtotal × (1 − pct/100). */
  supplierSubtotalDiscountPercent: z.union([z.number(), z.string()]),
  settlement: z
    .enum(["CASH_DOWN", "FULL_CREDIT", "PARTIAL_PAY", "CASH_DOWN_PCT"])
    .optional(),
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

router.post("/company-invoice-t3", async (req: Request, res: Response) => {
  const parsed = companyInvoiceT3Schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const {
    supplierId,
    purchaseDate,
    sequence: seqIn,
    supplierInvoiceRef,
    buyerId: buyerIdIn,
    locationId: locationIdIn,
    paymentDate: paymentDateIn,
    paymentAmount: paymentAmountIn,
    cashDownPercent: cashDownPercentIn,
    supplierSubtotalDiscountPercent: supplierSubtotalDiscountPctIn,
    settlement: settlementIn,
    lines: lineInputs,
  } = parsed.data;
  const assignedInvoiceBuyer = assignOwnBuyer(getAuth(req), "purchases", buyerIdIn);
  if (!assignedInvoiceBuyer.ok) return res.status(403).json({ error: assignedInvoiceBuyer.error });
  const buyerId = assignedInvoiceBuyer.buyerId;
  const settlement = settlementIn ?? (await loadShopSettings()).defaultSettlement;
  const discDecForTx = new Prisma.Decimal(String(supplierSubtotalDiscountPctIn));
  if (discDecForTx.lt(0) || !discDecForTx.lt(100)) {
    return res.status(400).json({
      error: "supplierSubtotalDiscountPercent must be at least 0 and less than 100",
    });
  }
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
  const date = parseDateOnly(purchaseDate);
  const locationId = await resolveLocationId(locationIdIn);
  const payDate = paymentDateIn ? parseDateOnly(paymentDateIn) : date;
  const partialPayDec =
    settlement === "PARTIAL_PAY" && paymentAmountIn != null
      ? new Prisma.Decimal(String(paymentAmountIn))
      : null;

  let sequence = seqIn;
  if (sequence == null) {
    const last = await prisma.purchaseTransaction.findFirst({
      where: { supplierId, purchaseDate: date },
      orderBy: { sequence: "desc" },
      select: { sequence: true },
    });
    sequence = (last?.sequence ?? 0) + 1;
  }

  const existingTx = await prisma.purchaseTransaction.findUnique({
    where: {
      supplierId_purchaseDate_sequence: {
        supplierId,
        purchaseDate: date,
        sequence,
      },
    },
  });
  if (existingTx) {
    return res.status(409).json({
      error: `Transaction already exists for this supplier, date, and sequence (${sequence}).`,
    });
  }

  try {
    const prepared = await preparePurchaseLines(lineInputs, discDecForTx);
    const { transactionId, lineIds } = await prisma.$transaction(async (tx) => {
      await lockKey(tx, `purchase-seq:${supplierId}:${dateKey(date)}`);
      if (seqIn == null) {
        const lastInside = await tx.purchaseTransaction.findFirst({
          where: { supplierId, purchaseDate: date },
          orderBy: { sequence: "desc" },
          select: { sequence: true },
        });
        sequence = (lastInside?.sequence ?? 0) + 1;
      }
      const clash = await tx.purchaseTransaction.findUnique({
        where: { supplierId_purchaseDate_sequence: { supplierId, purchaseDate: date, sequence: sequence! } },
        select: { id: true },
      });
      if (clash) {
        throw new RequestError(409, `Transaction already exists for this supplier, date, and sequence (${sequence}).`);
      }
      const transaction = await tx.purchaseTransaction.create({
        data: {
          supplierId,
          purchaseDate: date,
          sequence,
          totalAmount: new Prisma.Decimal(0),
          paidAmount: new Prisma.Decimal(0),
          apStatus: "OPEN",
          entrySource: ENTRY_SOURCE_COMPANY_INVOICE_T3,
          supplierInvoiceRef: supplierInvoiceRef?.trim() || null,
          supplierSubtotalDiscountPercent: discDecForTx,
          locationId,
          ...(buyerId !== undefined ? { buyerId } : {}),
        },
      });

      const lineIds: string[] = [];
      for (let i = 0; i < prepared.length; i += 1) {
        const ready = prepared[i]!;
        const row = await tx.purchaseLine.create({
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
        lineIds.push(row.id);
      }

      const agg = await tx.purchaseLine.aggregate({
        where: { transactionId: transaction.id },
        _sum: { lineAmount: true },
      });
      const gross = agg._sum.lineAmount ?? new Prisma.Decimal(0);
      const factor = new Prisma.Decimal(1).sub(discDecForTx.div(new Prisma.Decimal(100)));
      const total = new Prisma.Decimal(gross.mul(factor).toDecimalPlaces(2).toString());
      await tx.purchaseTransaction.update({
        where: { id: transaction.id },
        data: { totalAmount: total },
      });

      if (settlement === "CASH_DOWN") {
        const payNote =
          supplierInvoiceRef?.trim() != null && supplierInvoiceRef.trim().length > 0
            ? `${PAYMENT_NOTE_CASH_DOWN_COMPANY_T3}|invoice:${supplierInvoiceRef.trim()}`
            : PAYMENT_NOTE_CASH_DOWN_COMPANY_T3;

        await tx.purchasePayment.create({
          data: {
            transactionId: transaction.id,
            paymentDate: payDate,
            amount: total,
            note: payNote,
            moneyAccountId: await resolveMoneyAccountId(tx, null),
          },
        });

        await tx.purchaseTransaction.update({
          where: { id: transaction.id },
          data: { paidAmount: total, apStatus: "PAID" },
        });
      } else if (settlement === "PARTIAL_PAY" && partialPayDec) {
        const payAmt = partialPayDec;
        if (payAmt.lte(0)) {
          throw new Error("Partial payment amount must be greater than 0");
        }
        if (!payAmt.lt(total)) {
          throw new Error("Partial payment amount must be less than invoice total; use cash down for full pay");
        }
        const payNote =
          supplierInvoiceRef?.trim() != null && supplierInvoiceRef.trim().length > 0
            ? `${PAYMENT_NOTE_PARTIAL_COMPANY_T3}|invoice:${supplierInvoiceRef.trim()}`
            : PAYMENT_NOTE_PARTIAL_COMPANY_T3;

        await tx.purchasePayment.create({
          data: {
            transactionId: transaction.id,
            paymentDate: payDate,
            amount: payAmt,
            note: payNote,
            moneyAccountId: await resolveMoneyAccountId(tx, null),
          },
        });

        const payAgg = await tx.purchasePayment.aggregate({
          where: { transactionId: transaction.id },
          _sum: { amount: true },
        });
        const paid = payAgg._sum.amount ?? new Prisma.Decimal(0);
        const apStatus = paid.gte(total) ? "PAID" : "PARTIAL";
        await tx.purchaseTransaction.update({
          where: { id: transaction.id },
          data: { paidAmount: paid, apStatus },
        });
      } else if (settlement === "CASH_DOWN_PCT") {
        const pctDec = new Prisma.Decimal(String(cashDownPercentIn));
        if (pctDec.lte(0) || pctDec.gt(100)) {
          throw new Error("Cash down percent must be greater than 0 and at most 100");
        }
        let payAmt: Prisma.Decimal;
        if (pctDec.gte(100)) {
          payAmt = total;
        } else {
          payAmt = new Prisma.Decimal(
            total.mul(pctDec).div(new Prisma.Decimal(100)).toDecimalPlaces(2).toString(),
          );
        }
        if (payAmt.gt(total)) {
          payAmt = total;
        }
        if (payAmt.lte(0)) {
          throw new Error("Cash down payment amount must be positive (check invoice total and percent)");
        }
        const pctTag = pctDec.toDecimalPlaces(4).toString();
        const payNoteBase = `${PAYMENT_NOTE_CASH_DOWN_PCT_COMPANY_T3}|pct:${pctTag}`;
        const payNote =
          supplierInvoiceRef?.trim() != null && supplierInvoiceRef.trim().length > 0
            ? `${payNoteBase}|invoice:${supplierInvoiceRef.trim()}`
            : payNoteBase;

        await tx.purchasePayment.create({
          data: {
            transactionId: transaction.id,
            paymentDate: payDate,
            amount: payAmt,
            note: payNote,
            moneyAccountId: await resolveMoneyAccountId(tx, null),
          },
        });

        const payAgg = await tx.purchasePayment.aggregate({
          where: { transactionId: transaction.id },
          _sum: { amount: true },
        });
        const paid = payAgg._sum.amount ?? new Prisma.Decimal(0);
        const apStatus = paid.gte(total) ? "PAID" : "PARTIAL";
        await tx.purchaseTransaction.update({
          where: { id: transaction.id },
          data: { paidAmount: paid, apStatus },
        });
      }

      for (const lid of lineIds) await syncPurchaseLineToLedger(lid, tx);
      const savedItemIds = prepared.map((line) => line.itemId);
      await replayItems(tx, savedItemIds);
      await syncPurchaseJournal(transaction.id, tx, true);
      await syncPurchasePaymentsForTransaction(transaction.id, tx);
      await auditFromRequest(
        req,
        "CREATE",
        "purchase_transaction",
        transaction.id,
        {
          entrySource: ENTRY_SOURCE_COMPANY_INVOICE_T3,
          lines: lineIds.length,
          settlement,
          supplierSubtotalDiscountPercent: discDecForTx.toString(),
        },
        tx,
      );
      await resyncChangedSaleJournalsForItems(tx, savedItemIds);
      await rememberVoucherDate(getAuth(req).sub, dateKey(date), tx);
      return { transactionId: transaction.id, lineIds };
    });

    const full = await prisma.purchaseTransaction.findUnique({
      where: { id: transactionId },
      include: {
        supplier: true,
        buyer: true,
        location: { select: { id: true, name: true, kind: true } },
        payments: { orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }] },
        lines: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], include: { item: true, unit: true } },
      },
    });
    return res.status(201).json(full);
  } catch (e) {
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message });
    const msg = e instanceof Error ? e.message : "Failed";
    if (msg.startsWith("Line ") || msg.startsWith("Partial payment") || msg.startsWith("Cash down")) {
      return res.status(400).json({ error: msg });
    }
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return res.status(409).json({ error: "Transaction already exists for this supplier, date, and sequence." });
    }
    console.error(e);
    return res.status(500).json({ error: msg });
  }
});

const paymentListSchema = z.object({
  from: dateOnlySchema.optional(),
  to: dateOnlySchema.optional(),
  moneyAccountId: z.string().min(1).optional(),
  supplierId: z.string().min(1).optional(),
  limit: coercedIntegerNumber().positive().max(2000).optional(),
});

router.get("/payments", async (req: Request, res: Response) => {
  const parsed = paymentListSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const where: Prisma.PurchasePaymentWhereInput = { ...paymentRangeWhere(parsed.data) };
  const purchaseScope = scopedBuyerId(getAuth(req), "purchases");
  if (purchaseScope !== undefined || parsed.data.supplierId) {
    where.transaction = {
      ...(purchaseScope !== undefined ? { buyerId: purchaseScope } : {}),
      ...(parsed.data.supplierId ? { supplierId: parsed.data.supplierId } : {}),
    };
  }
  const limit = parsed.data.limit ?? PAYMENT_LIST_LIMIT_DEFAULT;
  const [found, totals, accountGroups, datePartyGroups] = await Promise.all([
    prisma.purchasePayment.findMany({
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
            purchaseDate: true,
            totalAmount: true,
            supplier: { select: { id: true, name: true } },
          },
        },
      },
    }),
    prisma.purchasePayment.aggregate({ where, _sum: { amount: true }, _count: true }),
    prisma.purchasePayment.groupBy({
      by: ["moneyAccountId"],
      where,
      _sum: { amount: true },
      _count: { _all: true },
    }),
    queryPaymentDatePartyGroups({
      kind: "purchase",
      from: parsed.data.from,
      to: parsed.data.to,
      moneyAccountId: parsed.data.moneyAccountId,
      partyId: parsed.data.supplierId,
      buyerId: purchaseScope,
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
        purchaseDate: dateKey(row.transaction.purchaseDate),
        totalAmount: moneyText(row.transaction.totalAmount),
        party: row.transaction.supplier,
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

export async function recordPurchasePayment(input: {
  transactionId: string;
  paymentDate: Date;
  amount: Prisma.Decimal;
  note: string | null;
  moneyAccountId: string | null;
  audit?: (db: Db, paymentId: string) => Promise<void>;
}) {
  return prisma.$transaction(async (db) => {
    await lockKey(db, `purchase-voucher:${input.transactionId}`);
    const tx = await db.purchaseTransaction.findUnique({
      where: { id: input.transactionId },
      select: { id: true, totalAmount: true, returnCredit: true },
    });
    if (!tx) throw new RequestError(404, "Not found");
    const settled = await db.purchasePayment.aggregate({
      where: { transactionId: tx.id },
      _sum: { amount: true },
    });
    const due = outstandingBalance(tx.totalAmount, tx.returnCredit, settled._sum.amount ?? 0);
    assertWithinOutstanding(input.amount, due);
    const created = await db.purchasePayment.create({
      data: {
        transactionId: tx.id,
        paymentDate: input.paymentDate,
        amount: input.amount,
        note: input.note,
        moneyAccountId: input.moneyAccountId ?? (await resolveMoneyAccountId(db, null)),
      },
    });
    await refreshPayableStatus(tx.id, db);
    await syncPurchasePayment(created.id, db);
    if (input.audit) await input.audit(db, created.id);
    return created;
  });
}

router.post("/transactions/:id/payments", async (req: Request, res: Response) => {
  const parsed = paymentSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const tx = await prisma.purchaseTransaction.findUnique({
    where: { id: oneParam(req.params.id) },
    select: { id: true, buyerId: true },
  });
  if (!tx || hidesRow(getAuth(req), "purchases", tx.buyerId)) return res.status(404).json({ error: "Not found" });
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
    const payment = await recordPurchasePayment({
      transactionId: tx.id,
      paymentDate: parseDateOnly(parsed.data.paymentDate),
      amount,
      note: parsed.data.note ?? null,
      moneyAccountId,
      audit: (db, paymentId) =>
        auditFromRequest(req, "CREATE", "purchase_payment", paymentId, { transactionId: tx.id, amount: amount.toString() }, db),
    });
    return res.status(201).json(payment);
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

/** Drop a voucher, its stock movements, and its journals. Lines and payments cascade. */
async function purgePurchaseTransaction(
  id: string,
  db: Db = prisma,
  confirmNegativeStock = false,
): Promise<{ lineIds: string[]; paymentCount: number } | null> {
  const run = async (tx: Db) => {
    const existing = await tx.purchaseTransaction.findUnique({
      where: { id },
      include: {
        lines: { select: { id: true, itemId: true, loanLineId: true, quantity: true, unitId: true } },
        payments: { select: { id: true } },
      },
    });
    if (!existing) return null;
    await assertNotBankMatched(tx, "PURCHASE_PAYMENT", existing.payments.map((payment) => payment.id));
    const itemIds = existing.lines.map((line) => line.itemId);
    for (const line of existing.lines) {
      await restoreLoanFromConvertedLine(tx, { loanLineId: line.loanLineId, quantity: line.quantity, unitId: line.unitId });
      await removePurchaseLineLedger(line.id, tx);
    }
    await removeJournal("PURCHASE", existing.id, tx);
    for (const payment of existing.payments) {
      await removeJournal("PURCHASE_PAYMENT", payment.id, tx);
    }
    await tx.purchaseTransaction.delete({ where: { id: existing.id } });
    await replayItems(tx, itemIds, confirmNegativeStock);
    await resyncSaleJournalsForItems(tx, itemIds);
    return { lineIds: existing.lines.map((line) => line.id), paymentCount: existing.payments.length };
  };
  return runTx(db, run);
}

router.delete("/transactions/:id", async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const existing = await prisma.purchaseTransaction.findUnique({
    where: { id },
    select: {
      id: true,
      buyerId: true,
      supplierId: true,
      _count: { select: { payments: true, returns: true } },
    },
  });
  if (!existing || hidesRow(getAuth(req), "purchases", existing.buyerId)) {
    return res.status(404).json({ error: "Not found" });
  }
  if (existing._count.returns > 0) {
    return res.status(409).json({ error: "ပြန်အမ်းစာရင်းရှိလို့ မဖျက်နိုင်ပါ" });
  }
  if ((await countPurchaseAppliedReturns(prisma, existing.id)) > 0) {
    return res.status(409).json({ error: APPLIED_RETURN_DELETE_BLOCK });
  }
  if (existing._count.payments > 0) {
    return res.status(409).json({ error: "ငွေရစာရင်းအရင်ဖျက်ပါ" });
  }
  try {
    const voucher = await prisma.purchaseTransaction.findUnique({
      where: { id: existing.id },
      include: { lines: { include: { unit: { select: { quantityInBase: true } } } } },
    });
    if (voucher) {
      const locationId = voucher.locationId ?? "loc_main";
      await prisma.$transaction(async (tx) => {
        await lockStockKeys(
          tx,
          voucher.lines.map((line) => ({ itemId: line.itemId, locationId })),
        );
        await assertInboundRemoval({
          db: tx,
          locationId,
          confirmNegativeStock: req.query.confirmNegativeStock === "1" || req.query.confirmNegativeStock === "true",
          lines: voucher.lines.map((line) => ({ itemId: line.itemId, unitId: line.unitId, quantity: line.quantity })),
        });
      });
    }
    const purged = await prisma.$transaction(async (tx) => {
      await lockKey(tx, `purchase-voucher:${existing.id}`);
      if ((await tx.purchaseReturn.count({ where: { purchaseId: existing.id } })) > 0) {
        throw new RequestError(409, "ပြန်အမ်းစာရင်းရှိလို့ မဖျက်နိုင်ပါ");
      }
      if ((await tx.purchasePayment.count({ where: { transactionId: existing.id } })) > 0) {
        throw new RequestError(409, "ငွေရစာရင်းအရင်ဖျက်ပါ");
      }
      await assertPurchaseAppliedDelete(tx, existing.id);
      const result = await purgePurchaseTransaction(
        existing.id,
        tx,
        req.query.confirmNegativeStock === "1" || req.query.confirmNegativeStock === "true",
      );
      if (!result) return null;
      await auditFromRequest(
        req,
        "DELETE",
        "purchase_transaction",
        existing.id,
        { supplierId: existing.supplierId, lineCount: result.lineIds.length, paymentCount: result.paymentCount },
        tx,
      );
      return result;
    });
    if (!purged) return res.status(404).json({ error: "Not found" });
    return res.json({ lineIds: purged.lineIds });
  } catch (error) {
    if (sendStockError(res, error)) return;
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

router.delete("/payments/:id", async (req: Request, res: Response) => {
  const paymentId = String(req.params.id);
  const existing = await prisma.purchasePayment.findUnique({
    where: { id: paymentId },
    include: { transaction: { select: { buyerId: true } } },
  });
  if (!existing || hidesRow(getAuth(req), "purchases", existing.transaction.buyerId)) {
    return res.status(404).json({ error: "Not found" });
  }
  await prisma.$transaction(async (tx) => {
    await lockKey(tx, `purchase-voucher:${existing.transactionId}`);
    await assertNotBankMatched(tx, "PURCHASE_PAYMENT", [existing.id]);
    await tx.purchasePayment.delete({ where: { id: existing.id } });
    await removeJournal("PURCHASE_PAYMENT", existing.id, tx);
    await refreshPayableStatus(existing.transactionId, tx);
    await auditFromRequest(
      req,
      "DELETE",
      "purchase_payment",
      existing.id,
      { transactionId: existing.transactionId, amount: existing.amount.toString() },
      tx,
    );
  });
  return res.status(204).send();
});

const lineSchema = z.object({
  supplierId: z.string().min(1),
  purchaseDate: dateOnlySchema,
  sequence: integerNumber().positive().optional(),
  itemId: z.string().min(1),
  unitId: z.string().min(1),
  quantity: z.union([z.number().positive(), z.string()]),
  unitPrice: z.union([z.number().nonnegative(), z.string()]).optional(),
  discountPercent: z.union([z.number().min(0).max(100), z.string()]).optional(),
  sortOrder: integerNumber().optional(),
  buyerId: z.string().nullable().optional(),
  locationId: z.string().optional(),
  entrySource: z.enum(["GRID", "COMPANY_INVOICE_T2", "COMPANY_INVOICE_T3"]).optional(),
  supplierSubtotalDiscountPercent: z.union([z.number(), z.string()]).optional(),
});

type LinePurchaseInput = z.infer<typeof lineSchema>;

/** Validates one new line outside the write transaction. */
async function preparePurchaseLine(req: Request, data: LinePurchaseInput) {
  const {
    supplierId,
    purchaseDate,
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
    supplierSubtotalDiscountPercent,
  } = data;
  const assignedLineBuyer = assignOwnBuyer(getAuth(req), "purchases", buyerIdIn);
  if (!assignedLineBuyer.ok) throw new RequestError(403, assignedLineBuyer.error);
  const buyerId = assignedLineBuyer.buyerId;
  const date = parseDateOnly(purchaseDate);
  const sequence = seqIn ?? 1;

  const unit = await prisma.itemUnit.findFirst({
    where: { id: unitId, itemId },
    include: { item: { select: { name: true } } },
  });
  if (!unit) {
    throw new RequestError(400, "Unit does not belong to item");
  }

  let qtyDec: Prisma.Decimal;
  qtyDec = parseStockQuantity(quantity);
  let priceDec: Prisma.Decimal;
  priceDec = priceIn != null ? parseMoneyDecimal(priceIn, "ဈေးနှုန်း မမှန်ပါ") : unit.purchasePrice;
  let discDec = new Prisma.Decimal(0);
  if (discIn != null) discDec = parseDiscountPercentValue(discIn, "လျှော့ဈေး မမှန်ပါ");
  const lineAmount = computePurchaseLineAmount(qtyDec, priceDec, discDec);
  let headerDisc = new Prisma.Decimal(0);
  if (supplierSubtotalDiscountPercent != null) {
    headerDisc = new Prisma.Decimal(String(supplierSubtotalDiscountPercent));
    if (headerDisc.lt(0) || !headerDisc.lt(100)) {
      throw new RequestError(400, "နှုတ် % ကို 0 မှ 100 မတိုင်ခင် ဖြည့်ပါ။");
    }
  }
  assertPostableBaseQuantity(qtyDec, unit.quantityInBase, unit.item.name);
  assertPostableMoney(lineAmount, unit.item.name);
  if (entrySource === ENTRY_SOURCE_COMPANY_INVOICE_T3) {
    assertPostableMoney(discountedMoney(lineAmount, headerDisc), unit.item.name);
  }

  const requestedLocation = locationIdIn ? await resolveLocationId(locationIdIn) : null;
  const fallbackLocation = requestedLocation ?? (await resolveLocationId(null));
  return { data, supplierId, purchaseDate, date, sequence, itemId, unitId, qtyDec, priceDec, discDec, headerDisc, lineAmount, buyerId, entrySource, sortOrder, requestedLocation, fallbackLocation };
}

type PreparedPurchaseLine = Awaited<ReturnType<typeof preparePurchaseLine>>;
type PendingPurchase = { itemIds: Set<string>; transactionIds: Set<string> };

/** Writes one line and its stock ledger rows. FIFO and journals wait for finishPurchaseLines. */
async function insertPurchaseLine(tx: Prisma.TransactionClient, req: Request, line: PreparedPurchaseLine, pending: PendingPurchase) {
  const { supplierId, purchaseDate, date, sequence, itemId, unitId, qtyDec, priceDec, discDec, headerDisc, lineAmount, buyerId, entrySource, sortOrder, requestedLocation, fallbackLocation } = line;
      // Items whose FIFO must be rebuilt: the new line, plus any lines moved to another location.
      const replayIds = [itemId];
      let transaction = await tx.purchaseTransaction.findUnique({
        where: {
          supplierId_purchaseDate_sequence: {
            supplierId,
            purchaseDate: date,
            sequence,
          },
        },
      });
      if (transaction && hidesRow(getAuth(req), "purchases", transaction.buyerId)) {
        throw new RequestError(403, "ကိုယ့်စာကြောင်းပဲ ရိုက်လို့ရပါတယ်");
      }
      if (transaction && entrySource && transaction.entrySource !== entrySource) {
        throw new RequestError(409, "ဒီရက်စွဲမှာ တစ်ခြားအဝယ်ရှိပြီးသားပါ။ Sequence ပြောင်းပါ။");
      }
      if (!transaction) {
        transaction = await tx.purchaseTransaction.create({
          data: {
            supplierId,
            purchaseDate: date,
            sequence,
            totalAmount: new Prisma.Decimal(0),
            entrySource: entrySource ?? "GRID",
            supplierSubtotalDiscountPercent: headerDisc,
            locationId: fallbackLocation,
            ...(buyerId !== undefined ? { buyerId } : {}),
          },
        });
      } else if (buyerId !== undefined || (requestedLocation && transaction.locationId !== requestedLocation)) {
        const previousLocation = transaction.locationId;
        await tx.purchaseTransaction.update({
          where: { id: transaction.id },
          data: {
            ...(buyerId !== undefined ? { buyerId } : {}),
            ...(requestedLocation ? { locationId: requestedLocation } : {}),
          },
        });
        if (requestedLocation && previousLocation !== requestedLocation) {
          const existingLines = await tx.purchaseLine.findMany({
            where: { transactionId: transaction.id },
            select: { id: true, itemId: true },
          });
          for (const existingLine of existingLines) {
            await syncPurchaseLineToLedger(existingLine.id, tx);
            replayIds.push(existingLine.itemId);
          }
        }
      }

      const maxSort = await tx.purchaseLine.aggregate({
        where: { transactionId: transaction.id },
        _max: { sortOrder: true },
      });
      const nextOrder = sortOrder ?? (maxSort._max.sortOrder ?? -1) + 1;
      const created = await tx.purchaseLine.create({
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
      await recalcPurchaseTransactionTotal(transaction.id, tx, false, false);
      await refreshPayableStatus(transaction.id, tx);
      await syncPurchaseLineToLedger(created.id, tx);
      for (const id of replayIds) pending.itemIds.add(id);
      pending.transactionIds.add(transaction.id);
      await auditFromRequest(req, "CREATE", "purchase_line", created.id, { transactionId: transaction.id }, tx);
      await rememberVoucherDate(getAuth(req).sub, purchaseDate, tx);
      return created;
}

/** Rebuilds FIFO once per item, then posts each touched voucher once. */
async function finishPurchaseLines(tx: Prisma.TransactionClient, pending: PendingPurchase) {
  const itemIds = [...pending.itemIds];
  await replayItems(tx, itemIds);
  for (const id of pending.transactionIds) await syncPurchaseJournal(id, tx, true);
  await resyncChangedSaleJournalsForItems(tx, itemIds);
}

router.post("/lines", async (req: Request, res: Response) => {
  const parsed = lineSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  try {
    const line = await preparePurchaseLine(req, parsed.data);
    const created = await prisma.$transaction(async (tx) => {
      await lockKey(tx, `purchase:${line.supplierId}:${dateKey(line.date)}:${line.sequence}`);
      const pending: PendingPurchase = { itemIds: new Set(), transactionIds: new Set() };
      const row = await insertPurchaseLine(tx, req, line, pending);
      await finishPurchaseLines(tx, pending);
      return row;
    });
    return res.status(201).json(created);
  } catch (e) {
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message });
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return res.status(409).json({ error: "ဒီရက်စွဲမှာ တစ်ခြားအဝယ်ရှိပြီးသားပါ။ Sequence ပြောင်းပါ။" });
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
    const lines: PreparedPurchaseLine[] = [];
    for (const data of parsed.data.lines) lines.push(await preparePurchaseLine(req, data));
    const created = await prisma.$transaction(async (tx) => {
      for (const key of [...new Set(lines.map((line) => `purchase:${line.supplierId}:${dateKey(line.date)}:${line.sequence}`))].sort()) await lockKey(tx, key);
      const pending: PendingPurchase = { itemIds: new Set(), transactionIds: new Set() };
      const rows = [];
      for (const line of lines) rows.push(await insertPurchaseLine(tx, req, line, pending));
      await finishPurchaseLines(tx, pending);
      return rows;
    }, { timeout: 150_000, maxWait: 10_000 });
    return res.status(201).json({ lines: created });
  } catch (e) {
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message });
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return res.status(409).json({ error: "ဒီရက်စွဲမှာ တစ်ခြားအဝယ်ရှိပြီးသားပါ။ Sequence ပြောင်းပါ။" });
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
  purchaseDate: dateOnlySchema.optional(),
  sequence: integerNumber().positive().optional(),
  supplierId: z.string().min(1).optional(),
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
  const existing = await prisma.purchaseLine.findUnique({
    where: { id: lineId },
    include: {
      transaction: { select: { buyerId: true, locationId: true, purchaseDate: true, sequence: true, supplierId: true } },
      unit: { select: { quantityInBase: true } },
    },
  });
  if (!existing || hidesRow(getAuth(req), "purchases", existing.transaction.buyerId)) {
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
  const nextItemId = parsed.data.itemId ?? existing.itemId;
  const itemChanges = nextItemId !== existing.itemId;
  try {
    assertLoanLinkedItemLocked(existing.loanLineId, itemChanges, unitId !== existing.unitId);
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
  const returnedBase = await returnedPurchaseBase(lineId);
  if (returnedBase.gt(0)) {
    const priceChanged = parsed.data.unitPrice != null && !unitPrice.eq(existing.unitPrice);
    const discountChanged = parsed.data.discountPercent != null && !discountPercent.eq(existing.discountPercent);
    const nextUnit = await prisma.itemUnit.findUnique({ where: { id: unitId }, select: { quantityInBase: true } });
    const quantityTooLow = !nextUnit || quantity.mul(nextUnit.quantityInBase).lt(returnedBase);
    if (itemChanges || unitId !== existing.unitId || priceChanged || discountChanged || quantityTooLow) {
      return res.status(409).json({ error: "ပြန်အမ်းစာရင်းရှိလို့ မပြင်နိုင်ပါ" });
    }
  }
  const unitRow = await prisma.itemUnit.findUnique({
    where: { id: unitId },
    include: { item: { select: { name: true } } },
  });
  if (!unitRow || unitRow.itemId !== nextItemId) {
    return res.status(400).json({ error: "Invalid unit for item" });
  }
  const lineAmount = computePurchaseLineAmount(quantity, unitPrice, discountPercent);
  try {
    assertPostableBaseQuantity(quantity, unitRow.quantityInBase, unitRow.item.name);
    assertPostableMoney(lineAmount, unitRow.item.name);
    const head = await prisma.purchaseTransaction.findUnique({
      where: { id: existing.transactionId },
      select: { entrySource: true, supplierSubtotalDiscountPercent: true },
    });
    if (head?.entrySource === ENTRY_SOURCE_COMPANY_INVOICE_T3) {
      const others = await prisma.purchaseLine.aggregate({
        where: { transactionId: existing.transactionId, NOT: { id: existing.id } },
        _sum: { lineAmount: true },
      });
      const gross = new Prisma.Decimal(others._sum.lineAmount ?? 0).add(lineAmount);
      assertPostableMoney(discountedMoney(gross, head.supplierSubtotalDiscountPercent), unitRow.item.name);
    }
    const movingOff =
      (parsed.data.purchaseDate != null && parsed.data.purchaseDate !== dateKey(existing.transaction.purchaseDate)) ||
      (parsed.data.sequence != null && parsed.data.sequence !== existing.transaction.sequence) ||
      (parsed.data.supplierId != null && parsed.data.supplierId !== existing.transaction.supplierId);
    if (!movingOff) {
      const nextTotal = await projectPurchaseTotal(prisma, existing.transactionId, {
        replaceLineId: existing.id,
        replaceAmount: lineAmount,
      });
      await assertPurchaseTotalCoversAppliedCredit(prisma, existing.transactionId, nextTotal);
    }
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }

  try {
    // A line that stays on its voucher rebuilds only its own item. A move keeps the full rebuild.
    const moving = parsed.data.purchaseDate != null || parsed.data.sequence != null || parsed.data.supplierId != null;
    const line = await prisma.$transaction(async (tx) => {
      await lockKey(tx, `purchase-voucher:${existing.transactionId}`);
      if (existing.loanLineId) await lockKey(tx, `loan-line:${existing.loanLineId}`);
      const current = await tx.purchaseLine.findUnique({ where: { id: lineId }, select: { updatedAt: true } });
      if (!current || current.updatedAt.getTime() !== existing.updatedAt.getTime()) {
        throw new RequestError(409, "ဒီစာကြောင်းကို တခြားတစ်ယောက် ပြင်လိုက်ပါပြီ။ ပြန်ဖွင့်ပြီး ထပ်ကြိုးစားပါ");
      }
      const returnedNow = await returnedPurchaseBase(lineId, tx);
      if (returnedNow.gt(0)) {
        const unitNow = await tx.itemUnit.findUnique({ where: { id: unitId }, select: { quantityInBase: true } });
        const changed = !unitPrice.eq(existing.unitPrice) || !discountPercent.eq(existing.discountPercent) || unitId !== existing.unitId ||
          (parsed.data.itemId != null && parsed.data.itemId !== existing.itemId);
        if (changed || !unitNow || quantity.mul(unitNow.quantityInBase).lt(returnedNow)) {
          throw new RequestError(409, "ပြန်အမ်းစာရင်းရှိလို့ မပြင်နိုင်ပါ");
        }
      }
      const locationId = existing.transaction.locationId ?? "loc_main";
      const nextBase = quantity.mul(unitRow.quantityInBase);
      const oldBase = existing.quantity.mul(existing.unit.quantityInBase);
      if (itemChanges || nextBase.lt(oldBase)) {
        await lockStockKeys(tx, [{ itemId: existing.itemId, locationId }]);
        const removed = itemChanges ? existing.quantity : existing.quantity.sub(quantity.mul(unitRow.quantityInBase).div(existing.unit.quantityInBase));
        await assertInboundRemoval({
          db: tx,
          locationId,
          confirmNegativeStock: parsed.data.confirmNegativeStock,
          lines: [{ itemId: existing.itemId, unitId: existing.unitId, quantity: removed.gt(0) ? removed : existing.quantity }],
        });
      }
      if (parsed.data.purchaseDate != null || parsed.data.sequence != null || parsed.data.supplierId != null) {
        const moved = await movePurchaseLine(
          existing.id,
          {
            purchaseDate: parsed.data.purchaseDate,
            sequence: parsed.data.sequence,
            supplierId: parsed.data.supplierId,
          },
          tx,
          (buyerId) =>
            hidesRow(getAuth(req), "purchases", buyerId)
              ? { status: 403, error: "ကိုယ့်စာကြောင်းပဲ ရိုက်လို့ရပါတယ်" }
              : null,
        );
        if (moved) throw new RequestError(moved.status, moved.error);
      }
      const placed = await tx.purchaseLine.findUnique({
        where: { id: existing.id },
        select: { transactionId: true },
      });
      const transactionId = placed?.transactionId ?? existing.transactionId;
      const updated = await tx.purchaseLine.update({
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
      const nextTotal = await recalcPurchaseTransactionTotal(transactionId, tx, confirmNegative, moving);
      await assertPurchaseTotalCoversAppliedCredit(tx, transactionId, nextTotal);
      await refreshPayableStatus(transactionId, tx);
      await syncPurchaseLineToLedger(updated.id, tx);
      await adjustLoanForConvertedQtyChange(tx, {
        loanLineId: existing.loanLineId,
        oldQuantity: existing.quantity,
        newQuantity: quantity,
        unitId,
      });
      const changedItems = itemChanges ? [existing.itemId, nextItemId] : [existing.itemId];
      await replayItems(tx, changedItems, confirmNegative);
      if (!moving) await syncPurchaseJournal(transactionId, tx, true);
      await resyncChangedSaleJournalsForItems(tx, changedItems);
      await auditFromRequest(req, "UPDATE", "purchase_line", updated.id, {}, tx);
      return updated;
    });
    return res.json(line);
  } catch (e) {
    if (sendStockError(res, e)) return;
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message });
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return res.status(409).json({ error: PURCHASE_SLOT_TAKEN });
    }
    console.error(e);
    return res.status(500).json({ error: "Failed" });
  }
});

router.delete("/lines/:id", async (req: Request, res: Response) => {
  const lid = String(req.params.id);
  const existing = await prisma.purchaseLine.findUnique({
    where: { id: lid },
    include: { transaction: { select: { buyerId: true, locationId: true } } },
  });
  if (!existing || hidesRow(getAuth(req), "purchases", existing.transaction.buyerId)) {
    return res.status(404).json({ error: "Not found" });
  }
  const returnCount = await prisma.purchaseReturnLine.count({ where: { purchaseLineId: lid } });
  if (returnCount > 0) {
    return res.status(409).json({ error: "ပြန်အမ်းစာရင်းရှိလို့ မဖျက်နိုင်ပါ" });
  }
  const purgeIfEmpty = req.query.purgeIfEmpty === "1";
  try {
    const remainingLines = await prisma.purchaseLine.count({
      where: { transactionId: existing.transactionId, NOT: { id: lid } },
    });
    if (remainingLines === 0 && purgeIfEmpty) await assertPurchaseAppliedDelete(prisma, existing.transactionId);
    else {
      const nextTotal = await projectPurchaseTotal(prisma, existing.transactionId, { omitLineId: lid });
      await assertPurchaseTotalCoversAppliedCredit(prisma, existing.transactionId, nextTotal);
    }
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
  try {
  const result = await prisma.$transaction(async (tx) => {
    await lockKey(tx, `purchase-voucher:${existing.transactionId}`);
    if (existing.loanLineId) await lockKey(tx, `loan-line:${existing.loanLineId}`);
    if ((await tx.purchaseReturnLine.count({ where: { purchaseLineId: lid } })) > 0) {
      throw new RequestError(409, "ပြန်အမ်းစာရင်းရှိလို့ မဖျက်နိုင်ပါ");
    }
    if (purgeIfEmpty && (await tx.purchaseLine.count({ where: { transactionId: existing.transactionId, NOT: { id: lid } } })) === 0) {
      await assertPurchaseAppliedDelete(tx, existing.transactionId);
    }
    const locationId = existing.transaction.locationId ?? "loc_main";
    await lockStockKeys(tx, [{ itemId: existing.itemId, locationId }]);
    await assertInboundRemoval({
      db: tx,
      locationId,
      confirmNegativeStock: req.query.confirmNegativeStock === "1" || req.query.confirmNegativeStock === "true",
      lines: [{ itemId: existing.itemId, unitId: existing.unitId, quantity: existing.quantity }],
    });
    await restoreLoanFromConvertedLine(tx, { loanLineId: existing.loanLineId, quantity: existing.quantity, unitId: existing.unitId });
    await removePurchaseLineLedger(lid, tx);
    await tx.purchaseLine.delete({ where: { id: lid } });
    await replayItems(
      tx,
      [existing.itemId],
      req.query.confirmNegativeStock === "1" || req.query.confirmNegativeStock === "true",
    );
    await resyncSaleJournalsForItems(tx, [existing.itemId]);
    await auditFromRequest(req, "DELETE", "purchase_line", lid, { transactionId: existing.transactionId }, tx);
    const left = await tx.purchaseLine.count({ where: { transactionId: existing.transactionId } });
    if (left > 0 || !purgeIfEmpty) {
      const nextTotal = await recalcPurchaseTransactionTotal(
        existing.transactionId,
        tx,
        req.query.confirmNegativeStock === "1" || req.query.confirmNegativeStock === "true",
      );
      await assertPurchaseTotalCoversAppliedCredit(tx, existing.transactionId, nextTotal);
      await refreshPayableStatus(existing.transactionId, tx);
      return { transactionDeleted: false as const, lineIds: [lid] };
    }
    const purged = await purgePurchaseTransaction(
      existing.transactionId,
      tx,
      req.query.confirmNegativeStock === "1" || req.query.confirmNegativeStock === "true",
    );
    await auditFromRequest(
      req,
      "DELETE",
      "purchase_transaction",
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
    if (sendStockError(res, error)) return;
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

export default router;
