import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AccountingError, removeJournal, syncPurchaseReturnJournal, syncSalesReturnJournal } from "../lib/accounting.js";
import { replayItems } from "../lib/fifo.js";
import { dateOnlySchema, parseDateOnly } from "../lib/dates.js";
import { RequestError, oneParam } from "../lib/http.js";
import { parseStockQuantity } from "../lib/stockQuantity.js";
import { assertPostableBaseQuantity, assertPostableMoney } from "../lib/postingGuard.js";
import { invoiceReturnAmounts } from "../lib/returnAmount.js";
import { resolveLocationId } from "../lib/inventory.js";
import { resolveMoneyAccountId } from "../lib/shopSettings.js";
import { lockKey, prisma, type Db } from "../lib/prisma.js";
import { assertNotBankMatched } from "../lib/bankMatch.js";
import { syncPurchaseReturnLineToLedger, syncSalesReturnLineToLedger } from "../lib/stockLedger.js";
import { auditFromRequest } from "../lib/auditLog.js";
import { hidesRow, scopedBuyerId } from "../lib/permissions.js";
import { getAuth, forbidReadOnlyWrites, requireAuth, requireModule } from "../middleware/auth.js";
import { refreshPayableStatus } from "./purchases.js";
import { refreshReceivableStatus } from "./sales.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);
router.use(forbidReadOnlyWrites);

const lineSchema = z.object({
  sourceLineId: z.string().min(1),
  unitId: z.string().min(1).optional(),
  quantity: z.union([z.number().positive(), z.string()]),
  confirmedUnitCost: z.union([z.number().nonnegative(), z.string()]).optional().nullable(),
  costConfirmed: z.boolean().optional(),
});

const bodySchema = z.object({
  returnDate: dateOnlySchema,
  reason: z.string().trim().min(1).max(500),
  locationId: z.string().min(1),
  refundAmount: z.union([z.number().nonnegative(), z.string()]).optional(),
  refundDate: dateOnlySchema.optional(),
  moneyAccountId: z.string().optional().nullable(),
  appliedToTransactionId: z.string().min(1).optional(),
  lines: z.array(lineSchema).min(1),
});

function money(value: Prisma.Decimal | string | number): Prisma.Decimal {
  return new Prisma.Decimal(new Prisma.Decimal(String(value)).toDecimalPlaces(2).toString());
}

function assertRefundDate(returnDate: string, refundDate: string | undefined) {
  if (!refundDate) return;
  if (refundDate < returnDate) throw new RequestError(400, "ငွေပြန်ရက်သည် ပစ္စည်းလက်ခံရက်ထက် မစောရပါ");
  const start = parseDateOnly(returnDate).getTime();
  const refund = parseDateOnly(refundDate).getTime();
  if (refund - start > 366 * 24 * 60 * 60 * 1000) {
    throw new RequestError(400, "ငွေပြန်ရက်သည် လက်ခံရက်မှ တစ်နှစ်ထက် မကျော်ရပါ");
  }
}

function returnListQuery(req: Request) {
  const from = typeof req.query.from === "string" ? req.query.from.trim() : "";
  const to = typeof req.query.to === "string" ? req.query.to.trim() : "";
  const limitRaw = typeof req.query.limit === "string" ? Number(req.query.limit) : NaN;
  const offsetRaw = typeof req.query.offset === "string" ? Number(req.query.offset) : 0;
  const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 500) : undefined;
  const offset = Number.isInteger(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0;
  return { from, to, limit, offset };
}

function confirmedUnitCost(input: z.infer<typeof lineSchema>): Prisma.Decimal | null {
  if (!input.costConfirmed) return null;
  if (input.confirmedUnitCost == null || String(input.confirmedUnitCost).trim() === "") {
    throw new RequestError(400, "အတည်ပြုကုန်ကျတန်ဖိုး လိုအပ်သည်");
  }
  let value: Prisma.Decimal;
  try {
    value = money(input.confirmedUnitCost);
  } catch {
    throw new RequestError(400, "အတည်ပြုကုန်ကျတန်ဖိုး မမှန်ပါ");
  }
  if (value.lt(0)) throw new RequestError(400, "အတည်ပြုကုန်ကျတန်ဖိုး မမှန်ပါ");
  return value;
}

function saleOutstanding(row: { totalAmount: Prisma.Decimal; receivedAmount: Prisma.Decimal; returnCredit: Prisma.Decimal }) {
  return row.totalAmount.sub(row.receivedAmount).sub(row.returnCredit);
}

function splitCreditAgainstOutstanding(total: Prisma.Decimal, refund: Prisma.Decimal, open: Prisma.Decimal) {
  const available = open.lt(0) ? new Prisma.Decimal(0) : money(open);
  let nextRefund = money(refund);
  let reduction = money(total.sub(nextRefund));
  if (reduction.gt(available)) {
    nextRefund = money(nextRefund.add(reduction.sub(available)));
    reduction = money(total.sub(nextRefund));
  }
  return { refund: nextRefund, reduction };
}

function purchaseOutstanding(row: { totalAmount: Prisma.Decimal; paidAmount: Prisma.Decimal; returnCredit: Prisma.Decimal }) {
  return row.totalAmount.sub(row.paidAmount).sub(row.returnCredit);
}

async function nearestSaleTransactionId(tx: Db, customerId: string, returnDate: Date, fallbackId: string): Promise<string> {
  const rows = await tx.saleTransaction.findMany({
    where: { customerId, saleDate: { lte: returnDate }, arStatus: { in: ["OPEN", "PARTIAL"] } },
    select: { id: true, saleDate: true, createdAt: true, totalAmount: true, receivedAmount: true, returnCredit: true },
    orderBy: [{ saleDate: "desc" }, { createdAt: "desc" }],
    take: 40,
  });
  const open = rows.find((row) => saleOutstanding(row).gt(0));
  return open?.id ?? fallbackId;
}

async function nearestPurchaseTransactionId(tx: Db, supplierId: string, returnDate: Date, fallbackId: string): Promise<string> {
  const rows = await tx.purchaseTransaction.findMany({
    where: { supplierId, purchaseDate: { lte: returnDate }, apStatus: { in: ["OPEN", "PARTIAL"] } },
    select: { id: true, purchaseDate: true, createdAt: true, totalAmount: true, paidAmount: true, returnCredit: true },
    orderBy: [{ purchaseDate: "desc" }, { createdAt: "desc" }],
    take: 40,
  });
  const open = rows.find((row) => purchaseOutstanding(row).gt(0));
  return open?.id ?? fallbackId;
}

async function resolveAppliedSaleId(
  tx: Db,
  sale: { id: string; customerId: string },
  returnDate: Date,
  requested?: string,
): Promise<string> {
  if (requested) {
    const row = await tx.saleTransaction.findUnique({
      where: { id: requested },
      select: { id: true, customerId: true },
    });
    if (!row || row.customerId !== sale.customerId) throw new RequestError(400, "နှုတ်ပေးမည့် ဘောက်ချာ မမှန်ပါ");
    return row.id;
  }
  return nearestSaleTransactionId(tx, sale.customerId, returnDate, sale.id);
}

async function resolveAppliedPurchaseId(
  tx: Db,
  purchase: { id: string; supplierId: string },
  returnDate: Date,
  requested?: string,
): Promise<string> {
  if (requested) {
    const row = await tx.purchaseTransaction.findUnique({
      where: { id: requested },
      select: { id: true, supplierId: true },
    });
    if (!row || row.supplierId !== purchase.supplierId) throw new RequestError(400, "နှုတ်ပေးမည့် ဘောက်ချာ မမှန်ပါ");
    return row.id;
  }
  return nearestPurchaseTransactionId(tx, purchase.supplierId, returnDate, purchase.id);
}

function sendError(res: Response, error: unknown, fallback: string) {
  if (error instanceof RequestError || error instanceof AccountingError) {
    return res.status(error.status).json({ error: error.message });
  }
  console.error(error);
  return res.status(400).json({ error: error instanceof Error ? error.message : fallback });
}

router.get("/sales/apply-vouchers", requireModule("sales"), async (req: Request, res: Response) => {
  const saleId = typeof req.query.saleId === "string" ? req.query.saleId.trim() : "";
  const returnDateRaw = typeof req.query.returnDate === "string" ? req.query.returnDate.trim() : "";
  if (!saleId) return res.status(400).json({ error: "အရောင်း voucher လိုအပ်သည်" });
  try {
    const sale = await prisma.saleTransaction.findUnique({
      where: { id: saleId },
      select: { id: true, customerId: true, buyerId: true },
    });
    if (!sale || hidesRow(getAuth(req), "sales", sale.buyerId)) return res.status(404).json({ error: "မတွေ့ပါ" });
    const returnDate = returnDateRaw ? parseDateOnly(returnDateRaw) : new Date();
    const rows = await prisma.saleTransaction.findMany({
      where: { customerId: sale.customerId, saleDate: { lte: returnDate } },
      select: { id: true, sequence: true, saleDate: true, totalAmount: true, receivedAmount: true, returnCredit: true, arStatus: true },
      orderBy: [{ saleDate: "desc" }, { createdAt: "desc" }],
      take: 40,
    });
    const suggestedId = await nearestSaleTransactionId(prisma, sale.customerId, returnDate, sale.id);
    return res.json({
      suggestedId,
      vouchers: rows.map((row) => ({
        id: row.id,
        sequence: row.sequence,
        date: row.saleDate.toISOString().slice(0, 10),
        outstanding: saleOutstanding(row).toFixed(2),
        arStatus: row.arStatus,
      })),
    });
  } catch (error) {
    return sendError(res, error, "ဘောက်ချာစာရင်း မဖွင့်နိုင်ပါ");
  }
});

router.get("/sales", requireModule("sales"), async (req: Request, res: Response) => {
  const saleScope = scopedBuyerId(getAuth(req), "sales");
  const saleId = typeof req.query.saleId === "string" ? req.query.saleId.trim() : "";
  const customerId = typeof req.query.customerId === "string" ? req.query.customerId.trim() : "";
  const list = returnListQuery(req);
  const where: Prisma.SalesReturnWhereInput = {};
  if (saleId) where.OR = [{ saleId }, { appliedToTransactionId: saleId }];
  if (list.from || list.to) {
    where.returnDate = {};
    if (list.from) where.returnDate.gte = parseDateOnly(list.from);
    if (list.to) where.returnDate.lte = parseDateOnly(list.to);
  }
  if (saleScope !== undefined || customerId) {
    where.sale = {
      ...(saleScope !== undefined ? { buyerId: saleScope } : {}),
      ...(customerId ? { customerId } : {}),
    };
  }
  const rows = await prisma.salesReturn.findMany({
    where,
    orderBy: [{ returnDate: "desc" }, { sequence: "desc" }],
    take: list.limit,
    skip: list.offset || undefined,
    include: {
      sale: { select: { id: true, sequence: true, buyerId: true, saleDate: true, customer: { select: { id: true, name: true } } } },
      moneyAccount: { select: { id: true, name: true, kind: true } },
      lines: { include: { item: { select: { name: true } }, unit: { select: { label: true } } } },
    },
  });
  return res.json(rows);
});

router.post("/sales", requireModule("sales"), async (req: Request, res: Response) => {
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const saleId = String(req.body.saleId ?? "");
  if (!saleId) return res.status(400).json({ error: "အရောင်း voucher လိုအပ်သည်" });
  try {
    const createdId = await saveSalesReturn(req, saleId, parsed.data);
    const full = await prisma.salesReturn.findUnique({
      where: { id: createdId },
      include: { lines: true },
    });
    return res.status(201).json(full);
  } catch (error) {
    return sendError(res, error, "အရောင်းပြန်အမ်း မသိမ်းနိုင်ပါ");
  }
});

router.delete("/sales/:id", requireModule("sales"), async (req: Request, res: Response) => {
  const id = oneParam(req.params.id);
  const existing = await prisma.salesReturn.findUnique({
    where: { id },
    include: {
      sale: { select: { buyerId: true } },
      lines: { select: { id: true, itemId: true } },
    },
  });
  if (!existing || hidesRow(getAuth(req), "sales", existing.sale.buyerId)) {
    return res.status(404).json({ error: "မတွေ့ပါ" });
  }
  try {
    await prisma.$transaction(async (tx) => {
      // Same key as payments. Sorted, so two deletes cannot wait on each other.
      const appliedVoucherId = existing.appliedToTransactionId ?? existing.saleId;
      for (const voucherId of [...new Set([existing.saleId, appliedVoucherId])].sort()) {
        await lockKey(tx, `sale-voucher:${voucherId}`);
      }
      await assertNotBankMatched(tx, "SALES_RETURN", [id]);
      await tx.stockLedgerEntry.deleteMany({ where: { sourceType: "SALES_RETURN", sourceId: { in: existing.lines.map((line) => line.id) } } });
      await removeJournal("SALES_RETURN", id, tx);
      await tx.salesReturn.delete({ where: { id } });
      const appliedId = existing.appliedToTransactionId ?? existing.saleId;
      await applySaleCredit(appliedId, tx);
      if (appliedId !== existing.saleId) await applySaleCredit(existing.saleId, tx);
      await refreshReceivableStatus(existing.saleId, tx);
      await replayItems(tx, existing.lines.map((line) => line.itemId));
      await auditFromRequest(req, "DELETE", "sales_return", id, {}, tx);
    });
    return res.json({ ok: true });
  } catch (error) {
    return sendError(res, error, "ဖျက်မရပါ");
  }
});

router.get("/purchases/apply-vouchers", requireModule("purchases"), async (req: Request, res: Response) => {
  const purchaseId = typeof req.query.purchaseId === "string" ? req.query.purchaseId.trim() : "";
  const returnDateRaw = typeof req.query.returnDate === "string" ? req.query.returnDate.trim() : "";
  if (!purchaseId) return res.status(400).json({ error: "အဝယ် voucher လိုအပ်သည်" });
  try {
    const purchase = await prisma.purchaseTransaction.findUnique({
      where: { id: purchaseId },
      select: { id: true, supplierId: true, buyerId: true },
    });
    if (!purchase || hidesRow(getAuth(req), "purchases", purchase.buyerId)) return res.status(404).json({ error: "မတွေ့ပါ" });
    const returnDate = returnDateRaw ? parseDateOnly(returnDateRaw) : new Date();
    const rows = await prisma.purchaseTransaction.findMany({
      where: { supplierId: purchase.supplierId, purchaseDate: { lte: returnDate } },
      select: { id: true, sequence: true, purchaseDate: true, totalAmount: true, paidAmount: true, returnCredit: true, apStatus: true },
      orderBy: [{ purchaseDate: "desc" }, { createdAt: "desc" }],
      take: 40,
    });
    const suggestedId = await nearestPurchaseTransactionId(prisma, purchase.supplierId, returnDate, purchase.id);
    return res.json({
      suggestedId,
      vouchers: rows.map((row) => ({
        id: row.id,
        sequence: row.sequence,
        date: row.purchaseDate.toISOString().slice(0, 10),
        outstanding: purchaseOutstanding(row).toFixed(2),
        apStatus: row.apStatus,
      })),
    });
  } catch (error) {
    return sendError(res, error, "ဘောက်ချာစာရင်း မဖွင့်နိုင်ပါ");
  }
});

router.get("/purchases", requireModule("purchases"), async (req: Request, res: Response) => {
  const purchaseScope = scopedBuyerId(getAuth(req), "purchases");
  const purchaseId = typeof req.query.purchaseId === "string" ? req.query.purchaseId.trim() : "";
  const supplierId = typeof req.query.supplierId === "string" ? req.query.supplierId.trim() : "";
  const list = returnListQuery(req);
  const where: Prisma.PurchaseReturnWhereInput = {};
  if (purchaseId) where.OR = [{ purchaseId }, { appliedToTransactionId: purchaseId }];
  if (list.from || list.to) {
    where.returnDate = {};
    if (list.from) where.returnDate.gte = parseDateOnly(list.from);
    if (list.to) where.returnDate.lte = parseDateOnly(list.to);
  }
  if (purchaseScope !== undefined || supplierId) {
    where.purchase = {
      ...(purchaseScope !== undefined ? { buyerId: purchaseScope } : {}),
      ...(supplierId ? { supplierId } : {}),
    };
  }
  const rows = await prisma.purchaseReturn.findMany({
    where,
    orderBy: [{ returnDate: "desc" }, { sequence: "desc" }],
    take: list.limit,
    skip: list.offset || undefined,
    include: {
      purchase: { select: { id: true, sequence: true, buyerId: true, purchaseDate: true, supplier: { select: { id: true, name: true } } } },
      moneyAccount: { select: { id: true, name: true, kind: true } },
      lines: { include: { item: { select: { name: true } }, unit: { select: { label: true } } } },
    },
  });
  return res.json(rows);
});

router.post("/purchases", requireModule("purchases"), async (req: Request, res: Response) => {
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const purchaseId = String(req.body.purchaseId ?? "");
  if (!purchaseId) return res.status(400).json({ error: "အဝယ် voucher လိုအပ်သည်" });
  try {
    const createdId = await savePurchaseReturn(req, purchaseId, parsed.data);
    const full = await prisma.purchaseReturn.findUnique({ where: { id: createdId }, include: { lines: true } });
    return res.status(201).json(full);
  } catch (error) {
    return sendError(res, error, "အဝယ်ပြန်အမ်း မသိမ်းနိုင်ပါ");
  }
});

router.delete("/purchases/:id", requireModule("purchases"), async (req: Request, res: Response) => {
  const id = oneParam(req.params.id);
  const existing = await prisma.purchaseReturn.findUnique({
    where: { id },
    include: {
      purchase: { select: { buyerId: true } },
      lines: { select: { id: true, itemId: true } },
    },
  });
  if (!existing || hidesRow(getAuth(req), "purchases", existing.purchase.buyerId)) {
    return res.status(404).json({ error: "မတွေ့ပါ" });
  }
  try {
    await prisma.$transaction(async (tx) => {
      // Same key as payments. Sorted, so two deletes cannot wait on each other.
      const appliedVoucherId = existing.appliedToTransactionId ?? existing.purchaseId;
      for (const voucherId of [...new Set([existing.purchaseId, appliedVoucherId])].sort()) {
        await lockKey(tx, `purchase-voucher:${voucherId}`);
      }
      await assertNotBankMatched(tx, "PURCHASE_RETURN", [id]);
      await tx.stockLedgerEntry.deleteMany({
        where: { sourceType: "PURCHASE_RETURN", sourceId: { in: existing.lines.map((line) => line.id) } },
      });
      await removeJournal("PURCHASE_RETURN", id, tx);
      await tx.purchaseReturn.delete({ where: { id } });
      const appliedId = existing.appliedToTransactionId ?? existing.purchaseId;
      await applyPurchaseCredit(appliedId, tx);
      if (appliedId !== existing.purchaseId) await applyPurchaseCredit(existing.purchaseId, tx);
      await refreshPayableStatus(existing.purchaseId, tx);
      await replayItems(tx, existing.lines.map((line) => line.itemId));
      await auditFromRequest(req, "DELETE", "purchase_return", id, {}, tx);
    });
    return res.json({ ok: true });
  } catch (error) {
    return sendError(res, error, "ဖျက်မရပါ");
  }
});

export async function saveSalesReturn(req: Request, saleId: string, data: z.infer<typeof bodySchema>): Promise<string> {
  assertRefundDate(data.returnDate, data.refundDate);
  const auth = getAuth(req);
  if (data.lines.some((line) => line.costConfirmed) && auth.role !== "ADMIN") {
    throw new RequestError(403, "မူရင်းကုန်ကျတန်ဖိုး မရှိလျှင် Admin ကသာ အတည်ပြုနိုင်သည်");
  }
  const locationId = await resolveLocationId(data.locationId);
  return prisma.$transaction(async (tx) => {
    await lockKey(tx, `sale-voucher:${saleId}`);
    const sale = await tx.saleTransaction.findUnique({
      where: { id: saleId },
      include: { lines: true },
    });
    if (!sale || hidesRow(auth, "sales", sale.buyerId)) throw new RequestError(404, "အရောင်း voucher မတွေ့ပါ");
    const seenSaleLines = new Set<string>();
    const prepared: {
      saleLineId: string;
      itemId: string;
      unitId: string;
      quantity: Prisma.Decimal;
      unitPrice: Prisma.Decimal;
      discountPercent: Prisma.Decimal;
      confirmedUnitCost: Prisma.Decimal | null;
      costConfirmed: boolean;
      returnBase: Prisma.Decimal;
      sourceBase: Prisma.Decimal;
    }[] = [];
    for (const input of data.lines) {
      const source = sale.lines.find((line) => line.id === input.sourceLineId);
      if (!source) throw new RequestError(400, "အရောင်းလိုင်း မကိုက်ပါ");
      if (seenSaleLines.has(source.id)) throw new RequestError(400, "တူညီသော လိုင်းကို တစ်ကြိမ်သာ ပြန်အမ်းပါ");
      seenSaleLines.add(source.id);
      const quantity = parseStockQuantity(input.quantity);
      const sourceUnit = await tx.itemUnit.findUnique({ where: { id: source.unitId } });
      const returnUnit = await tx.itemUnit.findFirst({
        where: { id: input.unitId ?? source.unitId, itemId: source.itemId },
      });
      if (!sourceUnit || !returnUnit) throw new RequestError(400, "ယူနစ် မကိုက်ပါ");
      const prior = await tx.salesReturnLine.findMany({
        where: { saleLineId: source.id },
        include: { unit: { select: { quantityInBase: true } } },
      });
      const usedBase = prior.reduce((sum, row) => sum.add(row.quantity.mul(row.unit.quantityInBase)), new Prisma.Decimal(0));
      const returnBase = quantity.mul(returnUnit.quantityInBase);
      const sourceBase = source.quantity.mul(sourceUnit.quantityInBase);
      if (usedBase.add(returnBase).gt(sourceBase)) throw new RequestError(400, "ပြန်အမ်းအရေအတွက်သည် မူရင်းထက် များနေသည်");
      const unitPrice = source.unitPrice.mul(returnUnit.quantityInBase).div(sourceUnit.quantityInBase).toDecimalPlaces(6);
      prepared.push({
        saleLineId: source.id,
        itemId: source.itemId,
        unitId: returnUnit.id,
        quantity,
        unitPrice,
        discountPercent: source.discountPercent,
        confirmedUnitCost: confirmedUnitCost(input),
        costConfirmed: Boolean(input.costConfirmed),
        returnBase,
        sourceBase,
      });
    }
    const allocated = invoiceReturnAmounts(
      sale.totalAmount,
      sale.lines.map((line) => {
        const hit = prepared.find((row) => row.saleLineId === line.id);
        return {
          lineAmount: line.lineAmount,
          quantity: hit?.sourceBase ?? line.quantity,
          returnQuantity: hit?.returnBase ?? 0,
        };
      }),
    );
    const total = allocated.total;
    const lines = prepared.map((line, index) => {
      const sourceIndex = sale.lines.findIndex((row) => row.id === line.saleLineId);
      return { ...line, lineAmount: allocated.lineAmounts[sourceIndex] ?? new Prisma.Decimal(0), sortOrder: index };
    });
    for (const line of lines) {
      const unit = await tx.itemUnit.findUnique({
        where: { id: line.unitId },
        include: { item: { select: { name: true } } },
      });
      if (!unit) throw new RequestError(400, "ယူနစ် မတွေ့ပါ");
      assertPostableBaseQuantity(line.quantity, unit.quantityInBase, unit.item.name);
      assertPostableMoney(line.lineAmount, unit.item.name);
    }
    let refund = money(data.refundAmount ?? 0);
    if (refund.gt(total)) throw new RequestError(400, "ငွေပြန်အမ်းပမာဏသည် ပြန်အမ်းတန်ဖိုးထက် များနေသည်");
    const appliedToTransactionId = await resolveAppliedSaleId(tx, sale, parseDateOnly(data.returnDate), data.appliedToTransactionId);
    if (appliedToTransactionId !== saleId) await lockKey(tx, `sale-voucher:${appliedToTransactionId}`);
    const applied = await tx.saleTransaction.findUnique({
      where: { id: appliedToTransactionId },
      select: { totalAmount: true, receivedAmount: true, returnCredit: true },
    });
    if (!applied) throw new RequestError(400, "နှုတ်ပေးမည့် ဘောက်ချာ မတွေ့ပါ");
    const split = splitCreditAgainstOutstanding(total, refund, saleOutstanding(applied));
    refund = split.refund;
    const arReduction = split.reduction;
    const moneyAccountId = refund.gt(0) ? await resolveMoneyAccountId(tx, data.moneyAccountId) : data.moneyAccountId || null;
    if (refund.gt(0)) await requireRefundAccount(tx, moneyAccountId);
    await lockKey(tx, `sales-return-seq:${data.returnDate}`);
    const last = await tx.salesReturn.findFirst({
      where: { returnDate: parseDateOnly(data.returnDate) },
      orderBy: { sequence: "desc" },
      select: { sequence: true },
    });
    const created = await tx.salesReturn.create({
      data: {
        saleId,
        returnDate: parseDateOnly(data.returnDate),
        sequence: (last?.sequence ?? 0) + 1,
        reason: data.reason,
        locationId,
        totalAmount: total,
        refundAmount: refund,
        arReduction,
        refundDate: refund.gt(0) ? parseDateOnly(data.refundDate ?? data.returnDate) : null,
        appliedToTransactionId,
        moneyAccountId,
        createdById: auth.sub,
        lines: {
          create: lines.map((line) => ({
            saleLineId: line.saleLineId,
            itemId: line.itemId,
            unitId: line.unitId,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            discountPercent: line.discountPercent,
            lineAmount: line.lineAmount,
            confirmedUnitCost: line.confirmedUnitCost,
            costConfirmed: line.costConfirmed,
            sortOrder: line.sortOrder,
          })),
        },
      },
      include: { lines: true },
    });
    for (const line of created.lines) await syncSalesReturnLineToLedger(line.id, tx);
    await applySaleCredit(appliedToTransactionId, tx);
    if (appliedToTransactionId !== saleId) await applySaleCredit(saleId, tx);
    await refreshReceivableStatus(saleId, tx);
    await replayItems(tx, created.lines.map((line) => line.itemId));
    await syncSalesReturnJournal(created.id, tx);
    await auditFromRequest(req, "CREATE", "sales_return", created.id, {
      saleId,
      confirmed: lines.filter((line) => line.costConfirmed).map((line) => ({
        saleLineId: line.saleLineId,
        confirmedUnitCost: line.confirmedUnitCost?.toString() ?? null,
      })),
    }, tx);
    return created.id;
  });
}

export async function savePurchaseReturn(req: Request, purchaseId: string, data: z.infer<typeof bodySchema>): Promise<string> {
  assertRefundDate(data.returnDate, data.refundDate);
  const locationId = await resolveLocationId(data.locationId);
  const auth = getAuth(req);
  return prisma.$transaction(async (tx) => {
    await lockKey(tx, `purchase-voucher:${purchaseId}`);
    const purchase = await tx.purchaseTransaction.findUnique({ where: { id: purchaseId }, include: { lines: true } });
    if (!purchase || hidesRow(auth, "purchases", purchase.buyerId)) throw new RequestError(404, "အဝယ် voucher မတွေ့ပါ");
    const seenPurchaseLines = new Set<string>();
    const prepared: {
      purchaseLineId: string;
      itemId: string;
      unitId: string;
      quantity: Prisma.Decimal;
      unitPrice: Prisma.Decimal;
      discountPercent: Prisma.Decimal;
      returnBase: Prisma.Decimal;
      sourceBase: Prisma.Decimal;
    }[] = [];
    for (const input of data.lines) {
      const source = purchase.lines.find((line) => line.id === input.sourceLineId);
      if (!source) throw new RequestError(400, "အဝယ်လိုင်း မကိုက်ပါ");
      if (seenPurchaseLines.has(source.id)) throw new RequestError(400, "တူညီသော လိုင်းကို တစ်ကြိမ်သာ ပြန်အမ်းပါ");
      seenPurchaseLines.add(source.id);
      const quantity = parseStockQuantity(input.quantity);
      const sourceUnit = await tx.itemUnit.findUnique({ where: { id: source.unitId } });
      const returnUnit = await tx.itemUnit.findFirst({
        where: { id: input.unitId ?? source.unitId, itemId: source.itemId },
      });
      if (!sourceUnit || !returnUnit) throw new RequestError(400, "ယူနစ် မကိုက်ပါ");
      const prior = await tx.purchaseReturnLine.findMany({
        where: { purchaseLineId: source.id },
        include: { unit: { select: { quantityInBase: true } } },
      });
      const usedBase = prior.reduce((sum, row) => sum.add(row.quantity.mul(row.unit.quantityInBase)), new Prisma.Decimal(0));
      const returnBase = quantity.mul(returnUnit.quantityInBase);
      const sourceBase = source.quantity.mul(sourceUnit.quantityInBase);
      if (usedBase.add(returnBase).gt(sourceBase)) throw new RequestError(400, "ပြန်အမ်းအရေအတွက်သည် မူရင်းထက် များနေသည်");
      const unitPrice = source.unitPrice.mul(returnUnit.quantityInBase).div(sourceUnit.quantityInBase).toDecimalPlaces(6);
      prepared.push({
        purchaseLineId: source.id,
        itemId: source.itemId,
        unitId: returnUnit.id,
        quantity,
        unitPrice,
        discountPercent: source.discountPercent,
        returnBase,
        sourceBase,
      });
    }
    const allocated = invoiceReturnAmounts(
      purchase.totalAmount,
      purchase.lines.map((line) => {
        const hit = prepared.find((row) => row.purchaseLineId === line.id);
        return {
          lineAmount: line.lineAmount,
          quantity: hit?.sourceBase ?? line.quantity,
          returnQuantity: hit?.returnBase ?? 0,
        };
      }),
    );
    const total = allocated.total;
    const lines = prepared.map((line, index) => {
      const sourceIndex = purchase.lines.findIndex((row) => row.id === line.purchaseLineId);
      return {
        ...line,
        lineAmount: allocated.lineAmounts[sourceIndex] ?? new Prisma.Decimal(0),
        sortOrder: index,
      };
    });
    for (const line of lines) {
      const unit = await tx.itemUnit.findUnique({
        where: { id: line.unitId },
        include: { item: { select: { name: true } } },
      });
      if (!unit) throw new RequestError(400, "ယူနစ် မတွေ့ပါ");
      assertPostableBaseQuantity(line.quantity, unit.quantityInBase, unit.item.name);
      assertPostableMoney(line.lineAmount, unit.item.name);
    }
    let refund = money(data.refundAmount ?? 0);
    if (refund.gt(total)) throw new RequestError(400, "ငွေပြန်အမ်းပမာဏသည် ပြန်အမ်းတန်ဖိုးထက် များနေသည်");
    const appliedToTransactionId = await resolveAppliedPurchaseId(tx, purchase, parseDateOnly(data.returnDate), data.appliedToTransactionId);
    if (appliedToTransactionId !== purchaseId) await lockKey(tx, `purchase-voucher:${appliedToTransactionId}`);
    const applied = await tx.purchaseTransaction.findUnique({
      where: { id: appliedToTransactionId },
      select: { totalAmount: true, paidAmount: true, returnCredit: true },
    });
    if (!applied) throw new RequestError(400, "နှုတ်ပေးမည့် ဘောက်ချာ မတွေ့ပါ");
    const split = splitCreditAgainstOutstanding(total, refund, purchaseOutstanding(applied));
    refund = split.refund;
    const apReduction = split.reduction;
    const moneyAccountId = refund.gt(0) ? await resolveMoneyAccountId(tx, data.moneyAccountId) : data.moneyAccountId || null;
    if (refund.gt(0)) await requireRefundAccount(tx, moneyAccountId);
    await lockKey(tx, `purchase-return-seq:${data.returnDate}`);
    const last = await tx.purchaseReturn.findFirst({
      where: { returnDate: parseDateOnly(data.returnDate) },
      orderBy: { sequence: "desc" },
      select: { sequence: true },
    });
    const created = await tx.purchaseReturn.create({
      data: {
        purchaseId,
        returnDate: parseDateOnly(data.returnDate),
        sequence: (last?.sequence ?? 0) + 1,
        reason: data.reason,
        locationId,
        totalAmount: total,
        refundAmount: refund,
        apReduction,
        refundDate: refund.gt(0) ? parseDateOnly(data.refundDate ?? data.returnDate) : null,
        appliedToTransactionId,
        moneyAccountId,
        createdById: auth.sub,
        lines: {
          create: lines.map((line) => ({
            purchaseLineId: line.purchaseLineId,
            itemId: line.itemId,
            unitId: line.unitId,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            discountPercent: line.discountPercent,
            lineAmount: line.lineAmount,
            sortOrder: line.sortOrder,
          })),
        },
      },
      include: { lines: true },
    });
    for (const line of created.lines) await syncPurchaseReturnLineToLedger(line.id, tx);
    await replayItems(tx, created.lines.map((line) => line.itemId));
    await applyPurchaseCredit(appliedToTransactionId, tx);
    if (appliedToTransactionId !== purchaseId) await applyPurchaseCredit(purchaseId, tx);
    await refreshPayableStatus(purchaseId, tx);
    await syncPurchaseReturnJournal(created.id, tx);
    await auditFromRequest(req, "CREATE", "purchase_return", created.id, { purchaseId, totalAmount: total.toString() }, tx);
    return created.id;
  });
}

async function requireRefundAccount(db: Db, moneyAccountId: string | null | undefined) {
  if (!moneyAccountId) throw new RequestError(400, "ငွေပြန်အမ်းရန် ငွေသား သို့မဟုတ် ဘဏ်အကောင့် ရွေးပါ");
  const account = await db.moneyAccount.findUnique({ where: { id: moneyAccountId }, select: { active: true } });
  if (!account?.active) throw new RequestError(400, "ငွေသား သို့မဟုတ် ဘဏ်အကောင့် မတွေ့ပါ");
}

async function applySaleCredit(saleId: string, db: Db) {
  const sum = await db.salesReturn.aggregate({
    where: { OR: [{ appliedToTransactionId: saleId }, { appliedToTransactionId: null, saleId }] },
    _sum: { arReduction: true },
  });
  await db.saleTransaction.update({
    where: { id: saleId },
    data: { returnCredit: money(sum._sum.arReduction ?? 0) },
  });
  await refreshReceivableStatus(saleId, db);
}

async function applyPurchaseCredit(purchaseId: string, db: Db) {
  const sum = await db.purchaseReturn.aggregate({
    where: { OR: [{ appliedToTransactionId: purchaseId }, { appliedToTransactionId: null, purchaseId }] },
    _sum: { apReduction: true },
  });
  await db.purchaseTransaction.update({
    where: { id: purchaseId },
    data: { returnCredit: money(sum._sum.apReduction ?? 0) },
  });
  await refreshPayableStatus(purchaseId, db);
}

export default router;
