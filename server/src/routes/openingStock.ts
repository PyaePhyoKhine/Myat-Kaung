import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AccountingError, removeJournal, resyncAllocationJournals, syncOpeningStockJournal, syncOpeningStockPayment } from "../lib/accounting.js";
import { replayItems } from "../lib/fifo.js";
import { dateOnlySchema, parseDateOnly } from "../lib/dates.js";
import { RequestError, oneParam } from "../lib/http.js";
import { parseStockQuantity } from "../lib/stockQuantity.js";
import { assertPostableBaseQuantity, assertPostableMoney } from "../lib/postingGuard.js";
import { resolveLocationId } from "../lib/inventory.js";
import { resolveMoneyAccountId } from "../lib/shopSettings.js";
import { lockKey, prisma } from "../lib/prisma.js";
import { assertNotBankMatched } from "../lib/bankMatch.js";
import { removeOpeningLineLedger, syncOpeningLineToLedger } from "../lib/stockLedger.js";
import { auditFromRequest } from "../lib/auditLog.js";
import { forbidReadOnlyWrites, requireAuth, requireModule } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);
router.use(requireModule("stock"));
router.use(forbidReadOnlyWrites);

const lineSchema = z.object({
  itemId: z.string().min(1),
  unitId: z.string().min(1),
  quantity: z.union([z.number().positive(), z.string()]),
  unitCost: z.union([z.number().nonnegative(), z.string()]),
});

const voucherSchema = z.object({
  voucherDate: dateOnlySchema,
  locationId: z.string().min(1),
  supplierId: z.string().optional().nullable(),
  payableAmount: z.union([z.number().nonnegative(), z.string()]).optional(),
  note: z.string().max(500).optional().nullable(),
  lines: z.array(lineSchema).min(1),
});

function money(value: Prisma.Decimal): Prisma.Decimal {
  return new Prisma.Decimal(value.toDecimalPlaces(2).toString());
}

function payableOf(total: Prisma.Decimal, supplierId: string | null, raw: string | number | undefined): Prisma.Decimal {
  const payable = money(new Prisma.Decimal(raw ?? 0));
  if (payable.lt(0)) throw new RequestError(400, "ပေးရန်ပမာဏ အနုတ်မဖြစ်ရ");
  if (payable.gt(total)) throw new RequestError(400, "ပေးရန်ပမာဏသည် အဖွင့်လက်ကျန်တန်ဖိုးထက် မများရ");
  if (payable.gt(0) && !supplierId) throw new RequestError(400, "ပေးရန်ကျန်ကို တင်ရန် supplier လိုအပ်သည်");
  return payable;
}

async function preparedLines(lines: z.infer<typeof lineSchema>[]) {
  const prepared = [];
  for (const [index, line] of lines.entries()) {
    const unit = await prisma.itemUnit.findFirst({
      where: { id: line.unitId, itemId: line.itemId },
      include: { item: { select: { name: true } } },
    });
    const label = `လိုင်း ${index + 1} · ${unit?.item.name ?? "ပစ္စည်း"}`;
    if (!unit) throw new RequestError(400, `${label}: ယူနစ်နှင့် ပစ္စည်း မကိုက်ညီပါ`);
    const quantity = parseStockQuantity(line.quantity);
    let unitCost: Prisma.Decimal;
    try {
      unitCost = new Prisma.Decimal(String(line.unitCost).trim());
    } catch {
      throw new RequestError(400, `${label}: ဈေးနှုန်း မမှန်ပါ`);
    }
    if (!unitCost.isFinite() || unitCost.lt(0)) throw new RequestError(400, `${label}: ဈေးနှုန်း အနုတ်မဖြစ်ရ`);
    const qtyBase = assertPostableBaseQuantity(quantity, unit.quantityInBase, label);
    const lineAmount = assertPostableMoney(money(quantity.mul(unitCost)), label);
    prepared.push({
      itemId: line.itemId,
      unitId: line.unitId,
      quantity,
      qtyBase,
      unitCost: money(unitCost),
      lineAmount,
      sortOrder: index,
    });
  }
  return prepared;
}

router.get("/meta", async (_req: Request, res: Response) => {
  const [locations, suppliers, items] = await Promise.all([
    prisma.inventoryLocation.findMany({
      where: { active: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true },
    }),
    prisma.supplier.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.item.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        units: { orderBy: { sortOrder: "asc" }, select: { id: true, label: true } },
      },
    }),
  ]);
  return res.json({ locations, suppliers, items });
});

router.get("/", async (_req: Request, res: Response) => {
  const rows = await prisma.openingStockVoucher.findMany({
    orderBy: [{ voucherDate: "desc" }, { sequence: "desc" }],
    include: {
      location: { select: { id: true, name: true } },
      supplier: { select: { id: true, name: true } },
      lines: {
        orderBy: { sortOrder: "asc" },
        include: {
          item: { select: { id: true, name: true } },
          unit: { select: { id: true, label: true } },
        },
      },
    },
  });
  return res.json(rows);
});

router.post("/", async (req: Request, res: Response) => {
  const parsed = voucherSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const locationId = await resolveLocationId(parsed.data.locationId);
    const lines = await preparedLines(parsed.data.lines);
    const date = parseDateOnly(parsed.data.voucherDate);
    const totalAmount = lines.reduce((sum, line) => sum.add(line.lineAmount), new Prisma.Decimal(0));
    const payableAmount = payableOf(totalAmount, parsed.data.supplierId ?? null, parsed.data.payableAmount);
    const created = await prisma.$transaction(async (tx) => {
      await lockKey(tx, `opening-seq:${parsed.data.voucherDate}`);
      const last = await tx.openingStockVoucher.findFirst({
        where: { voucherDate: date },
        orderBy: { sequence: "desc" },
        select: { sequence: true },
      });
      const voucher = await tx.openingStockVoucher.create({
        data: {
          voucherDate: date,
          sequence: (last?.sequence ?? 0) + 1,
          locationId,
          supplierId: parsed.data.supplierId || null,
          note: parsed.data.note?.trim() || null,
          totalAmount,
          payableAmount,
          lines: { create: lines },
        },
        include: { lines: { select: { id: true, itemId: true } } },
      });
      for (const line of voucher.lines) await syncOpeningLineToLedger(line.id, tx);
      const itemIds = [...new Set(voucher.lines.map((line) => line.itemId))];
      await replayItems(tx, itemIds);
      await syncOpeningStockJournal(voucher.id, tx, true);
      await resyncAllocationJournals(tx, itemIds);
      await auditFromRequest(req, "CREATE", "opening_stock", voucher.id, { lines: lines.length }, tx);
      return voucher;
    });
    const full = await prisma.openingStockVoucher.findUnique({
      where: { id: created.id },
      include: {
        location: { select: { id: true, name: true } },
      supplier: { select: { id: true, name: true } },
        lines: { include: { item: { select: { name: true } }, unit: { select: { label: true } } } },
      },
    });
    return res.status(201).json(full);
  } catch (error) {
    if (error instanceof RequestError || error instanceof AccountingError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error(error);
    return res.status(400).json({ error: error instanceof Error ? error.message : "သိမ်းမရပါ" });
  }
});

router.patch("/:id", async (req: Request, res: Response) => {
  const id = oneParam(req.params.id);
  const parsed = voucherSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const existing = await prisma.openingStockVoucher.findUnique({
    where: { id },
    include: { lines: { select: { id: true, itemId: true } } },
  });
  if (!existing) return res.status(404).json({ error: "မတွေ့ပါ" });
  try {
    const locationId = await resolveLocationId(parsed.data.locationId);
    const lines = await preparedLines(parsed.data.lines);
    const date = parseDateOnly(parsed.data.voucherDate);
    const totalAmount = lines.reduce((sum, line) => sum.add(line.lineAmount), new Prisma.Decimal(0));
    const payableAmount = payableOf(totalAmount, parsed.data.supplierId ?? null, parsed.data.payableAmount);
    if (payableAmount.lt(existing.paidAmount)) throw new RequestError(400, "ပေးပြီးသားပမာဏထက် ပေးရန်ကို လျှော့လို့ မရပါ");
    await prisma.$transaction(async (tx) => {
      await lockKey(tx, `opening-seq:${parsed.data.voucherDate}`);
      const sameDay = date.toISOString().slice(0, 10) === existing.voucherDate.toISOString().slice(0, 10);
      if (!sameDay) {
        const taken = await tx.openingStockVoucher.findFirst({
          where: { voucherDate: date, sequence: existing.sequence, id: { not: id } },
          select: { id: true },
        });
        if (taken) throw new RequestError(409, "ဒီရက်စွဲမှာ ဒီအမှတ်စဉ် ရှိပြီးသားပါ");
      }
      for (const line of existing.lines) await removeOpeningLineLedger(line.id, tx);
      await tx.openingStockLine.deleteMany({ where: { voucherId: id } });
      await tx.openingStockVoucher.update({
        where: { id },
        data: {
          voucherDate: date,
          locationId,
          supplierId: parsed.data.supplierId || null,
          note: parsed.data.note?.trim() || null,
          totalAmount,
          payableAmount,
          lines: { create: lines },
        },
      });
      const saved = await tx.openingStockLine.findMany({ where: { voucherId: id }, select: { id: true, itemId: true } });
      for (const line of saved) await syncOpeningLineToLedger(line.id, tx);
      const itemIds = [...new Set([...existing.lines.map((line) => line.itemId), ...saved.map((line) => line.itemId)])];
      await replayItems(tx, itemIds);
      await syncOpeningStockJournal(id, tx, true);
      await resyncAllocationJournals(tx, itemIds);
      await auditFromRequest(req, "UPDATE", "opening_stock", id, { lines: lines.length }, tx);
    });
    const full = await prisma.openingStockVoucher.findUnique({
      where: { id },
      include: {
        location: { select: { id: true, name: true } },
      supplier: { select: { id: true, name: true } },
        lines: { include: { item: { select: { name: true } }, unit: { select: { label: true } } } },
      },
    });
    return res.json(full);
  } catch (error) {
    if (error instanceof RequestError || error instanceof AccountingError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error(error);
    return res.status(400).json({ error: error instanceof Error ? error.message : "ပြင်မရပါ" });
  }
});

router.delete("/:id", async (req: Request, res: Response) => {
  const id = oneParam(req.params.id);
  const existing = await prisma.openingStockVoucher.findUnique({
    where: { id },
    include: { lines: { select: { id: true, itemId: true } } },
  });
  if (!existing) return res.status(404).json({ error: "မတွေ့ပါ" });
  try {
    await prisma.$transaction(async (tx) => {
      const itemIds = existing.lines.map((line) => line.itemId);
      const payments = await tx.openingStockPayment.findMany({ where: { voucherId: id }, select: { id: true } });
      await assertNotBankMatched(tx, "OPENING_STOCK_PAYMENT", payments.map((payment) => payment.id));
      for (const line of existing.lines) await removeOpeningLineLedger(line.id, tx);
      await removeJournal("OPENING_STOCK", id, tx);
      await tx.openingStockVoucher.delete({ where: { id } });
      await replayItems(tx, itemIds);
      await resyncAllocationJournals(tx, itemIds);
      await auditFromRequest(req, "DELETE", "opening_stock", id, {}, tx);
    });
    return res.status(204).send();
  } catch (error) {
    if (error instanceof RequestError || error instanceof AccountingError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error(error);
    return res.status(400).json({ error: error instanceof Error ? error.message : "ဖျက်မရပါ" });
  }
});

router.post("/:id/payments", async (req: Request, res: Response) => {
  const id = oneParam(req.params.id);
  const parsed = z.object({
    paymentDate: dateOnlySchema,
    amount: z.union([z.number().positive(), z.string()]),
    moneyAccountId: z.string().optional().nullable(),
    note: z.string().max(300).optional().nullable(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "ငွေပေးအချက်အလက် မပြည့်ပါ" });
  try {
    const payment = await prisma.$transaction(async (tx) => {
      const voucher = await tx.openingStockVoucher.findUnique({ where: { id } });
      if (!voucher) throw new RequestError(404, "မတွေ့ပါ");
      const amount = money(new Prisma.Decimal(String(parsed.data.amount)));
      const paid = await tx.openingStockPayment.aggregate({ where: { voucherId: id }, _sum: { amount: true } });
      const next = money(new Prisma.Decimal(paid._sum.amount ?? 0)).add(amount);
      if (next.gt(voucher.payableAmount)) throw new RequestError(400, "ပေးရန်ကျန်ထက် များနေသည်");
      const row = await tx.openingStockPayment.create({
        data: {
          voucherId: id,
          paymentDate: parseDateOnly(parsed.data.paymentDate),
          amount,
          moneyAccountId: parsed.data.moneyAccountId || (await resolveMoneyAccountId(tx, null)),
          note: parsed.data.note?.trim() || null,
        },
      });
      await tx.openingStockVoucher.update({ where: { id }, data: { paidAmount: next } });
      await syncOpeningStockPayment(row.id, tx);
      await auditFromRequest(req, "CREATE", "opening_stock_payment", row.id, { amount: amount.toString() }, tx);
      return row;
    });
    return res.status(201).json(payment);
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    console.error(error);
    return res.status(400).json({ error: error instanceof Error ? error.message : "ငွေပေး မသိမ်းနိုင်ပါ" });
  }
});

export default router;
