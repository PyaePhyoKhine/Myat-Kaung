import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { integerNumber } from "../lib/zod3Compatibility.js";
import { dateOnlySchema, parseDateOnly } from "../lib/dates.js";
import { RequestError, oneParam } from "../lib/http.js";
import { parseStockQuantity } from "../lib/stockQuantity.js";
import { resolveLocationId } from "../lib/inventory.js";
import { lockKey, prisma } from "../lib/prisma.js";
import { replayItems } from "../lib/fifo.js";
import { syncLoanLineToLedger, removeLoanLineLedger, syncSaleLineToLedger, syncPurchaseLineToLedger } from "../lib/stockLedger.js";
import { recalcPurchaseTransactionTotal, recalcSaleTransactionTotal } from "../lib/totals.js";
import { auditFromRequest } from "../lib/auditLog.js";
import { assignOwnBuyer, hidesRow, scopedBuyerId } from "../lib/permissions.js";
import { getAuth, forbidReadOnlyWrites, requireAuth } from "../middleware/auth.js";
import { assertOutboundStockLines, lockStockKeys, sendStockError } from "../lib/negativeStock.js";
import { provisionalBaseCost } from "../lib/negativeStock.js";
import { assertPostableBaseQuantity, discountedMoney } from "../lib/postingGuard.js";
import { defaultVoucherDate, rememberVoucherDate } from "../lib/shopSettings.js";
import { refreshPayableStatus } from "./purchases.js";
import { refreshReceivableStatus } from "./sales.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);
router.use(forbidReadOnlyWrites);

const lineSchema = z.object({
  itemId: z.string().min(1),
  unitId: z.string().min(1),
  quantity: z.union([z.number().positive(), z.string()]),
  buyerId: z.string().min(1).nullable().optional(),
});

const createSchema = z.object({
  partyType: z.enum(["CUSTOMER", "SUPPLIER"]),
  customerId: z.string().min(1).optional(),
  supplierId: z.string().min(1).optional(),
  loanDate: dateOnlySchema,
  locationId: z.string().optional(),
  buyerId: z.string().min(1).nullable().optional(),
  sequence: integerNumber().positive().optional(),
  note: z.string().max(500).nullable().optional(),
  confirmNegativeStock: z.boolean().optional(),
  lines: z.array(lineSchema).min(1),
});

function statusOf(remaining: Prisma.Decimal, converted: Prisma.Decimal, returned: Prisma.Decimal, original: Prisma.Decimal) {
  if (remaining.lte(0) && converted.gte(original)) return "CONVERTED";
  if (remaining.lte(0) && returned.gte(original)) return "RETURNED";
  if (remaining.lt(original)) return "PARTIAL";
  return "OPEN";
}

function moduleOf(partyType: string) {
  return partyType === "SUPPLIER" ? "purchases" : "sales";
}

router.get("/report", async (req: Request, res: Response) => {
  const partyType = req.query.partyType === "SUPPLIER" ? "SUPPLIER" : "CUSTOMER";
  const auth = getAuth(req);
  const module = moduleOf(partyType);
  if (auth.role !== "ADMIN" && auth.permissions.modules[module] === "none" && auth.permissions.modules.reports === "none") {
    return res.status(403).json({ error: "ခွင့်မရှိပါ" });
  }
  const lines = await prisma.loanLine.findMany({
    where: { remainingQty: { gt: 0 }, voucher: { partyType } },
    include: {
      item: { select: { id: true, name: true } },
      unit: { select: { id: true, label: true } },
      buyer: { select: { id: true, name: true } },
      voucher: {
        select: {
          loanDate: true,
          sequence: true,
          buyerId: true,
          buyer: { select: { id: true, name: true } },
          customer: { select: { id: true, name: true } },
          supplier: { select: { id: true, name: true } },
        },
      },
    },
    orderBy: [{ voucher: { loanDate: "desc" } }],
  });
  const moduleKind = partyType === "SUPPLIER" ? "purchases" : "sales";
  return res.json(
    lines
      .filter((line) => !hidesRow(auth, moduleKind, line.buyerId ?? line.voucher.buyerId))
      .map((line) => ({
        id: line.id,
        loanDate: line.voucher.loanDate.toISOString().slice(0, 10),
        sequence: line.voucher.sequence,
        party: partyType === "CUSTOMER" ? line.voucher.customer : line.voucher.supplier,
        buyer: line.buyer ?? line.voucher.buyer,
        item: line.item,
        unit: line.unit,
        remainingQty: line.remainingQty.toString(),
        remainingQtyBase: line.remainingQtyBase.toString(),
        provisionalUnitCost: line.provisionalUnitCost?.toString() ?? null,
        value: line.provisionalUnitCost ? line.remainingQtyBase.mul(line.provisionalUnitCost).toFixed(2) : null,
      })),
  );
});

router.get("/", async (req: Request, res: Response) => {
  const partyType = req.query.partyType === "SUPPLIER" ? "SUPPLIER" : req.query.partyType === "CUSTOMER" ? "CUSTOMER" : "";
  if (!partyType) return res.status(400).json({ error: "partyType လိုအပ်သည်" });
  const module = moduleOf(partyType);
  const auth = getAuth(req);
  const allowed = auth.role === "ADMIN" || auth.permissions.modules[module] !== "none";
  if (!allowed) return res.status(403).json({ error: "ခွင့်မရှိပါ" });
  const from = typeof req.query.from === "string" ? req.query.from.trim() : "";
  const to = typeof req.query.to === "string" ? req.query.to.trim() : "";
  const partyId = typeof req.query.partyId === "string" ? req.query.partyId.trim() : "";
  const where: Prisma.LoanVoucherWhereInput = { partyType };
  if (from || to) {
    try {
      where.loanDate = {
        ...(from ? { gte: parseDateOnly(from) } : {}),
        ...(to ? { lte: parseDateOnly(to) } : {}),
      };
    } catch (error) {
      if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
      throw error;
    }
  }
  if (partyId) {
    if (partyType === "CUSTOMER") where.customerId = partyId;
    else where.supplierId = partyId;
  }
  const scope = scopedBuyerId(auth, module);
  if (scope !== undefined) where.buyerId = scope;
  const rows = await prisma.loanVoucher.findMany({
    where,
    orderBy: [{ loanDate: "desc" }, { sequence: "desc" }],
    include: {
      customer: { select: { id: true, name: true } },
      supplier: { select: { id: true, name: true } },
      buyer: { select: { id: true, name: true } },
      location: { select: { id: true, name: true } },
      lines: {
        include: {
          item: { select: { id: true, name: true } },
          unit: { select: { id: true, label: true, quantityInBase: true } },
          buyer: { select: { id: true, name: true } },
          saleLines: { select: { id: true, transactionId: true, transaction: { select: { id: true, saleDate: true, sequence: true } } } },
          purchaseLines: { select: { id: true, transactionId: true, transaction: { select: { id: true, purchaseDate: true, sequence: true } } } },
        },
        orderBy: { sortOrder: "asc" },
      },
    },
  });
  return res.json(rows);
});

router.post("/", async (req: Request, res: Response) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "ချေးစာရင်း မမှန်ပါ" });
  const data = parsed.data;
  const module = moduleOf(data.partyType);
  const auth = getAuth(req);
  if (auth.role !== "ADMIN" && auth.permissions.modules[module] !== "edit") {
    return res.status(403).json({ error: "ခွင့်မရှိပါ" });
  }
  if (data.partyType === "CUSTOMER" && !data.customerId) return res.status(400).json({ error: "ဖောက်သည် ရွေးပါ" });
  if (data.partyType === "SUPPLIER" && !data.supplierId) return res.status(400).json({ error: "ဖြန့်ဖြူးရောင်းချသူ ရွေးပါ" });
  try {
    const locationId = await resolveLocationId(data.locationId);
    const assignedBuyer = assignOwnBuyer(auth, module, data.buyerId);
    if (!assignedBuyer.ok) return res.status(403).json({ error: assignedBuyer.error });
    const outboundLines =
      data.partyType === "CUSTOMER"
        ? data.lines.map((line) => ({
            itemId: line.itemId,
            unitId: line.unitId,
            quantity: parseStockQuantity(line.quantity),
          }))
        : [];
    if (outboundLines.length) {
      await assertOutboundStockLines({
        locationId,
        confirmNegativeStock: data.confirmNegativeStock,
        lines: outboundLines,
      });
    }
    const created = await prisma.$transaction(async (tx) => {
      await lockKey(tx, `loan-seq:${data.partyType}:${data.loanDate}`);
      if (outboundLines.length) {
        await lockStockKeys(
          tx,
          outboundLines.map((line) => ({ itemId: line.itemId, locationId })),
        );
        await assertOutboundStockLines({
          db: tx,
          locationId,
          confirmNegativeStock: data.confirmNegativeStock,
          lines: outboundLines,
        });
      }
      const last = await tx.loanVoucher.findFirst({
        where: { partyType: data.partyType, loanDate: parseDateOnly(data.loanDate) },
        orderBy: { sequence: "desc" },
        select: { sequence: true },
      });
      const sequence = data.sequence ?? (last?.sequence ?? 0) + 1;
      const clash = await tx.loanVoucher.findFirst({
        where: { partyType: data.partyType, loanDate: parseDateOnly(data.loanDate), sequence },
        select: { id: true },
      });
      if (clash) throw new RequestError(400, "ဒီရက်စွဲမှာ အမှတ်စဉ် တူနေပါသည်");
      const voucher = await tx.loanVoucher.create({
        data: {
          partyType: data.partyType,
          customerId: data.partyType === "CUSTOMER" ? data.customerId : null,
          supplierId: data.partyType === "SUPPLIER" ? data.supplierId : null,
          loanDate: parseDateOnly(data.loanDate),
          sequence,
          locationId,
          buyerId: assignedBuyer.buyerId ?? null,
          note: data.note ?? null,
        },
      });
      const itemIds: string[] = [];
      for (const [index, input] of data.lines.entries()) {
        const unit = await tx.itemUnit.findFirst({ where: { id: input.unitId, itemId: input.itemId } });
        if (!unit) throw new RequestError(400, "ယူနစ် မကိုက်ပါ");
        const quantity = parseStockQuantity(input.quantity);
        const qtyBase = quantity.mul(unit.quantityInBase);
        assertPostableBaseQuantity(quantity, unit.quantityInBase, "ချေးအရေအတွက်");
        const unitCost = await provisionalBaseCost(tx, input.itemId);
        const lineBuyer = assignOwnBuyer(auth, module, input.buyerId ?? assignedBuyer.buyerId);
        if (!lineBuyer.ok) throw new RequestError(403, lineBuyer.error);
        const line = await tx.loanLine.create({
          data: {
            voucherId: voucher.id,
            itemId: input.itemId,
            unitId: input.unitId,
            quantity,
            qtyBase,
            remainingQty: quantity,
            remainingQtyBase: qtyBase,
            provisionalUnitCost: unitCost,
            costConfirmed: data.partyType === "SUPPLIER" ? false : true,
            buyerId: lineBuyer.buyerId ?? null,
            sortOrder: index,
          },
        });
        await syncLoanLineToLedger(line.id, tx);
        itemIds.push(input.itemId);
      }
      await replayItems(tx, itemIds, Boolean(data.confirmNegativeStock));
      await rememberVoucherDate(auth.sub, data.loanDate, tx);
      await auditFromRequest(req, "CREATE", "loan_voucher", voucher.id, { partyType: data.partyType }, tx);
      return voucher.id;
    });
    const full = await prisma.loanVoucher.findUnique({
      where: { id: created },
      include: { lines: { include: { buyer: true } }, customer: true, supplier: true, buyer: true },
    });
    return res.status(201).json(full);
  } catch (error) {
    if (sendStockError(res, error)) return;
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

router.patch("/lines/:id", async (req: Request, res: Response) => {
  const parsed = z.object({
    quantity: z.union([z.number().positive(), z.string()]).optional(),
    remainingQty: z.union([z.number().nonnegative(), z.string()]).optional(),
    itemId: z.string().min(1).optional(),
    unitId: z.string().min(1).optional(),
    confirmNegativeStock: z.boolean().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "ပြင်မည့် ချေးလိုင်း မမှန်ပါ" });
  try {
    const updated = await prisma.$transaction(async (tx) => {
      await lockKey(tx, `loan-line:${oneParam(req.params.id)}`);
      const line = await tx.loanLine.findUnique({
        where: { id: oneParam(req.params.id) },
        include: { voucher: true, unit: true },
      });
      if (!line) throw new RequestError(404, "ချေးလိုင်း မတွေ့ပါ");
      const auth = getAuth(req);
      const module = moduleOf(line.voucher.partyType);
      if (auth.role !== "ADMIN" && auth.permissions.modules[module] !== "edit") throw new RequestError(403, "ခွင့်မရှိပါ");
      const used = line.convertedQty.add(line.returnedQty);
      if ((parsed.data.itemId || parsed.data.unitId) && used.gt(0)) {
        throw new RequestError(400, "ပြောင်းပြီး သို့မဟုတ် ပြန်အပ်ပြီးသော ချေးလိုင်း၏ ပစ္စည်း/ယူနစ်ကို မပြင်နိုင်ပါ");
      }
      const itemId = parsed.data.itemId ?? line.itemId;
      const unitId = parsed.data.unitId ?? line.unitId;
      const unit = await tx.itemUnit.findFirst({ where: { id: unitId, itemId } });
      if (!unit) throw new RequestError(400, "ယူနစ် မကိုက်ပါ");
      const remainingInput = parsed.data.remainingQty != null ? parseStockQuantity(parsed.data.remainingQty, { allowZero: true }) : null;
      const quantity = remainingInput
        ? used.add(remainingInput)
        : parsed.data.quantity != null
          ? parseStockQuantity(parsed.data.quantity)
          : line.quantity;
      if (quantity.lte(0) || quantity.lt(used)) throw new RequestError(400, "ပြောင်းပြီး/ပြန်အပ်ပြီး ပမာဏထက် မလျော့ရပါ");
      const qtyBase = quantity.mul(unit.quantityInBase);
      const remainingQty = quantity.sub(used);
      const remainingQtyBase = remainingQty.mul(unit.quantityInBase);
      assertPostableBaseQuantity(quantity, unit.quantityInBase, "ချေးအရေအတွက်");
      if (remainingQty.gt(0)) assertPostableBaseQuantity(remainingQty, unit.quantityInBase, "ကျန်အရေအတွက်");
      if (line.voucher.partyType === "CUSTOMER" && remainingQtyBase.gt(line.remainingQtyBase)) {
        await lockStockKeys(tx, [{ itemId, locationId: line.voucher.locationId }]);
        await assertOutboundStockLines({
          db: tx,
          locationId: line.voucher.locationId,
          confirmNegativeStock: parsed.data.confirmNegativeStock,
          lines: [{ itemId, unitId, quantity: remainingQty }],
        });
      }
      const row = await tx.loanLine.update({
        where: { id: line.id },
        data: {
          itemId,
          unitId,
          quantity,
          qtyBase,
          remainingQty,
          remainingQtyBase,
          status: statusOf(remainingQty, line.convertedQty, line.returnedQty, quantity),
        },
      });
      await syncLoanLineToLedger(line.id, tx);
      await replayItems(tx, [...new Set([line.itemId, itemId])], Boolean(parsed.data.confirmNegativeStock));
      await auditFromRequest(req, "UPDATE", "loan_line", line.id, { quantity: quantity.toString() }, tx);
      return row;
    });
    return res.json(updated);
  } catch (error) {
    if (sendStockError(res, error)) return;
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

router.post("/lines/:id/convert", async (req: Request, res: Response) => {
  const parsed = z.object({
    quantity: z.union([z.number().positive(), z.string()]),
    unitPrice: z.union([z.number().nonnegative(), z.string()]),
    discountPercent: z.union([z.number().nonnegative(), z.string()]).optional(),
    date: dateOnlySchema.optional(),
    confirmNegativeStock: z.boolean().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "ပြောင်းမည့် အရေအတွက်နှင့် ဈေး လိုအပ်သည်" });
  try {
    const result = await prisma.$transaction(async (tx) => {
      await lockKey(tx, `loan-line:${oneParam(req.params.id)}`);
      const line = await tx.loanLine.findUnique({
        where: { id: oneParam(req.params.id) },
        include: { voucher: true, unit: true },
      });
      if (!line) throw new RequestError(404, "ချေးလိုင်း မတွေ့ပါ");
      const auth = getAuth(req);
      const module = moduleOf(line.voucher.partyType);
      if (auth.role !== "ADMIN" && auth.permissions.modules[module] !== "edit") throw new RequestError(403, "ခွင့်မရှိပါ");
      const quantity = parseStockQuantity(parsed.data.quantity);
      if (quantity.gt(line.remainingQty)) throw new RequestError(400, "ကျန်အရေအတွက်ထက် များနေသည်");
      const qtyBase = quantity.mul(line.unit.quantityInBase);
      assertPostableBaseQuantity(quantity, line.unit.quantityInBase, "ချေးအရေအတွက်");
      const unitPrice = new Prisma.Decimal(String(parsed.data.unitPrice));
      const discountPercent = new Prisma.Decimal(String(parsed.data.discountPercent ?? 0));
      if (discountPercent.lt(0) || discountPercent.gt(100)) throw new RequestError(400, "ဈေးလျော့ % ကို 0 မှ 100 အတွင်း ဖြည့်ပါ");
      const lineAmount = discountedMoney(quantity.mul(unitPrice), discountPercent);
      const date = parsed.data.date ?? (await defaultVoucherDate(auth.sub, tx));
      const remainingQty = line.remainingQty.sub(quantity);
      const remainingQtyBase = line.remainingQtyBase.sub(qtyBase);
      const convertedQty = line.convertedQty.add(quantity);
      await tx.loanLine.update({
        where: { id: line.id },
        data: {
          remainingQty,
          remainingQtyBase,
          convertedQty,
          status: statusOf(remainingQty, convertedQty, line.returnedQty, line.quantity),
        },
      });
      await syncLoanLineToLedger(line.id, tx);
      if (line.voucher.partyType === "CUSTOMER") {
        if (!line.voucher.customerId) throw new RequestError(400, "ဖောက်သည် မရှိပါ");
        const storedBuyer = line.buyerId ?? line.voucher.buyerId;
        const assigned = storedBuyer
          ? { ok: true as const, buyerId: storedBuyer }
          : assignOwnBuyer(auth, "sales", null);
        if (!assigned.ok) throw new RequestError(403, assigned.error);
        const lastSale = await tx.saleTransaction.findFirst({
          where: { customerId: line.voucher.customerId, saleDate: parseDateOnly(date) },
          orderBy: { sequence: "desc" },
          select: { sequence: true },
        });
        const sale = await tx.saleTransaction.create({
          data: {
            customerId: line.voucher.customerId,
            buyerId: assigned.ok ? assigned.buyerId : null,
            saleDate: parseDateOnly(date),
            sequence: (lastSale?.sequence ?? 0) + 1,
            locationId: line.voucher.locationId,
            entrySource: "GRID",
          },
        });
        const saleLine = await tx.saleLine.create({
          data: {
            transactionId: sale.id,
            itemId: line.itemId,
            unitId: line.unitId,
            quantity,
            unitPrice,
            discountPercent,
            lineAmount,
            loanLineId: line.id,
          },
        });
        await syncSaleLineToLedger(saleLine.id, tx);
        await replayItems(tx, [line.itemId]);
        await recalcSaleTransactionTotal(sale.id, tx);
        await refreshReceivableStatus(sale.id, tx);
        await rememberVoucherDate(auth.sub, date, tx);
        await auditFromRequest(req, "UPDATE", "loan_line", line.id, { convert: "sale", saleId: sale.id }, tx);
        return { kind: "sale", transactionId: sale.id };
      }
      if (!line.voucher.supplierId) throw new RequestError(400, "ဖြန့်ဖြူးရောင်းချသူ မရှိပါ");
      const lastPurchase = await tx.purchaseTransaction.findFirst({
        where: { supplierId: line.voucher.supplierId, purchaseDate: parseDateOnly(date) },
        orderBy: { sequence: "desc" },
        select: { sequence: true },
      });
      const storedBuyer = line.buyerId ?? line.voucher.buyerId;
      const assigned = storedBuyer
        ? { ok: true as const, buyerId: storedBuyer }
        : assignOwnBuyer(auth, "purchases", null);
      if (!assigned.ok) throw new RequestError(403, assigned.error);
      const purchase = await tx.purchaseTransaction.create({
        data: {
          supplierId: line.voucher.supplierId,
          buyerId: assigned.buyerId ?? null,
          purchaseDate: parseDateOnly(date),
          sequence: (lastPurchase?.sequence ?? 0) + 1,
          locationId: line.voucher.locationId,
          entrySource: "GRID",
        },
      });
      const purchaseLine = await tx.purchaseLine.create({
        data: {
          transactionId: purchase.id,
          itemId: line.itemId,
          unitId: line.unitId,
          quantity,
          unitPrice,
          discountPercent,
          lineAmount,
          loanLineId: line.id,
        },
      });
      await syncPurchaseLineToLedger(purchaseLine.id, tx);
      await replayItems(tx, [line.itemId]);
      await recalcPurchaseTransactionTotal(purchase.id, tx);
      await refreshPayableStatus(purchase.id, tx);
      await rememberVoucherDate(auth.sub, date, tx);
      await auditFromRequest(req, "UPDATE", "loan_line", line.id, { convert: "purchase", purchaseId: purchase.id }, tx);
      return { kind: "purchase", transactionId: purchase.id };
    });
    return res.json(result);
  } catch (error) {
    if (sendStockError(res, error)) return;
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

router.post("/lines/:id/return", async (req: Request, res: Response) => {
  const parsed = z.object({
    quantity: z.union([z.number().positive(), z.string()]),
    confirmNegativeStock: z.boolean().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "ပြန်အပ်မည့် အရေအတွက် လိုအပ်သည်" });
  try {
    await prisma.$transaction(async (tx) => {
      await lockKey(tx, `loan-line:${oneParam(req.params.id)}`);
      const line = await tx.loanLine.findUnique({
        where: { id: oneParam(req.params.id) },
        include: { voucher: true, unit: true },
      });
      if (!line) throw new RequestError(404, "ချေးလိုင်း မတွေ့ပါ");
      const auth = getAuth(req);
      const module = moduleOf(line.voucher.partyType);
      if (auth.role !== "ADMIN" && auth.permissions.modules[module] !== "edit") throw new RequestError(403, "ခွင့်မရှိပါ");
      const quantity = parseStockQuantity(parsed.data.quantity);
      if (quantity.gt(line.remainingQty)) throw new RequestError(400, "ကျန်အရေအတွက်ထက် များနေသည်");
      if (line.voucher.partyType === "SUPPLIER") {
        const locationId = line.voucher.locationId ?? "loc_main";
        await lockStockKeys(tx, [{ itemId: line.itemId, locationId }]);
        await assertOutboundStockLines({
          db: tx,
          locationId,
          confirmNegativeStock: parsed.data.confirmNegativeStock,
          lines: [{ itemId: line.itemId, unitId: line.unitId, quantity }],
        });
      }
      const qtyBase = quantity.mul(line.unit.quantityInBase);
      assertPostableBaseQuantity(quantity, line.unit.quantityInBase, "ချေးအရေအတွက်");
      const remainingQty = line.remainingQty.sub(quantity);
      const remainingQtyBase = line.remainingQtyBase.sub(qtyBase);
      const returnedQty = line.returnedQty.add(quantity);
      await tx.loanLine.update({
        where: { id: line.id },
        data: {
          remainingQty,
          remainingQtyBase,
          returnedQty,
          status: statusOf(remainingQty, line.convertedQty, returnedQty, line.quantity),
        },
      });
      await syncLoanLineToLedger(line.id, tx);
      await replayItems(tx, [line.itemId], Boolean(parsed.data.confirmNegativeStock));
      await auditFromRequest(req, "UPDATE", "loan_line", line.id, { returned: quantity.toString() }, tx);
    });
    return res.json({ ok: true });
  } catch (error) {
    if (sendStockError(res, error)) return;
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

router.delete("/:id", async (req: Request, res: Response) => {
  try {
    await prisma.$transaction(async (tx) => {
      const voucher = await tx.loanVoucher.findUnique({
        where: { id: oneParam(req.params.id) },
        include: { lines: true },
      });
      if (!voucher) throw new RequestError(404, "ချေးစာရင်း မတွေ့ပါ");
      // Lock every line, then read again: a convert may have run while we waited.
      for (const lineId of voucher.lines.map((line) => line.id).sort()) await lockKey(tx, `loan-line:${lineId}`);
      voucher.lines = await tx.loanLine.findMany({ where: { voucherId: voucher.id } });
      const auth = getAuth(req);
      const module = moduleOf(voucher.partyType);
      if (auth.role !== "ADMIN" && auth.permissions.modules[module] !== "edit") throw new RequestError(403, "ခွင့်မရှိပါ");
      if (voucher.lines.some((line) => line.convertedQty.gt(0) || line.returnedQty.gt(0))) {
        throw new RequestError(400, "ပြောင်းပြီး သို့မဟုတ် ပြန်အပ်ပြီးသော ချေးကို ဖျက်၍မရပါ");
      }
      for (const line of voucher.lines) await removeLoanLineLedger(line.id, tx);
      await tx.loanVoucher.delete({ where: { id: voucher.id } });
      await replayItems(tx, voucher.lines.map((line) => line.itemId));
      await auditFromRequest(req, "DELETE", "loan_voucher", voucher.id, {}, tx);
    });
    return res.json({ ok: true });
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

export default router;
