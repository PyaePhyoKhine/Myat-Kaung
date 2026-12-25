import { Router } from "express";
import { z } from "zod";
import { coercedIntegerNumber } from "../lib/zod3Compatibility.js";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { onHandBase, resolveLocationId } from "../lib/inventory.js";
import {
  rebuildStockLedger,
  syncStockAdjustmentToLedger,
  verifyStockLedger,
} from "../lib/stockLedger.js";
import { replayItems } from "../lib/fifo.js";
import { dateOnlySchema, parseDateOnly } from "../lib/dates.js";
import { RequestError } from "../lib/http.js";
import { parseStockQuantity } from "../lib/stockQuantity.js";
import { assertPostableBaseQuantity, assertPostableMoney, roundedMoney } from "../lib/postingGuard.js";
import { syncAdjustmentJournal } from "../lib/accounting.js";
import { auditFromRequest } from "../lib/auditLog.js";
import { forbidReadOnlyWrites, requireAdmin, requireAuth, requireModule } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);
router.use(requireModule("stock"));
router.use(forbidReadOnlyWrites);

router.get("/balances", async (req: Request, res: Response) => {
  const q = z
    .object({ itemId: z.string().optional(), locationId: z.string().optional() })
    .safeParse(req.query);
  if (!q.success) {
    return res.status(400).json({ error: q.error.flatten() });
  }
  const where: Prisma.StockLedgerEntryWhereInput = {};
  if (q.data.itemId) where.itemId = q.data.itemId;
  if (q.data.locationId) where.locationId = q.data.locationId;

  const grouped = await prisma.stockLedgerEntry.groupBy({
    by: ["itemId"],
    where,
    _sum: { qtyBase: true },
  });
  const sums = new Map(grouped.map((g) => [g.itemId, g._sum.qtyBase]));
  const items = await prisma.item.findMany({
    where: q.data.itemId ? { id: q.data.itemId } : {},
    select: {
      id: true,
      name: true,
      code: true,
      units: { select: { label: true, quantityInBase: true }, orderBy: { sortOrder: "asc" } },
    },
    orderBy: { name: "asc" },
  });
  return res.json(
    items.map((it) => {
      const base = it.units.find((u) => u.quantityInBase.eq(1)) ?? it.units[0];
      return {
        itemId: it.id,
        item: { id: it.id, name: it.name, code: it.code },
        baseUnitLabel: base?.label ?? "",
        onHandBase: (sums.get(it.id) ?? new Prisma.Decimal(0)).toString(),
      };
    }),
  );
});

router.get("/ledger", async (req: Request, res: Response) => {
  const q = z
    .object({
      itemId: z.string().optional(),
      locationId: z.string().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      take: coercedIntegerNumber().positive().max(500).optional(),
    })
    .safeParse(req.query);
  if (!q.success) {
    return res.status(400).json({ error: q.error.flatten() });
  }
  const where: Prisma.StockLedgerEntryWhereInput = {};
  if (q.data.itemId) where.itemId = q.data.itemId;
  if (q.data.locationId) where.locationId = q.data.locationId;
  if (q.data.from || q.data.to) {
    where.createdAt = {};
    if (q.data.from) where.createdAt.gte = new Date(q.data.from);
    if (q.data.to) {
      const t = new Date(q.data.to);
      t.setUTCHours(23, 59, 59, 999);
      where.createdAt.lte = t;
    }
  }
  const rows = await prisma.stockLedgerEntry.findMany({
    where,
    include: {
      item: { select: { id: true, name: true, code: true } },
      location: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
    take: q.data.take ?? 200,
  });
  return res.json(rows);
});

const adjustmentTypeEnum = z.enum([
  "OPENING",
  "DAMAGE",
  "LOSS",
  "MANUAL_PLUS",
  "MANUAL_MINUS",
]);

const createAdjustmentSchema = z.object({
  itemId: z.string().min(1),
  unitId: z.string().min(1),
  adjustmentDate: dateOnlySchema,
  adjustmentType: adjustmentTypeEnum,
  quantity: z.union([z.string(), z.number()]),
  locationId: z.string().optional(),
  note: z.string().max(500).optional().nullable(),
  unitCost: z.union([z.number().nonnegative(), z.string()]).optional(),
  costConfirmed: z.boolean().optional(),
});

router.get("/adjustments", async (req: Request, res: Response) => {
  const q = z
    .object({
      itemId: z.string().optional(),
      locationId: z.string().optional(),
      from: dateOnlySchema.optional(),
      to: dateOnlySchema.optional(),
      take: coercedIntegerNumber().positive().max(500).optional(),
    })
    .safeParse(req.query);
  if (!q.success) {
    return res.status(400).json({ error: q.error.flatten() });
  }
  const where: Prisma.StockAdjustmentWhereInput = {};
  if (q.data.itemId) where.itemId = q.data.itemId;
  if (q.data.locationId) where.locationId = q.data.locationId;
  if (q.data.from || q.data.to) {
    where.adjustmentDate = {};
    if (q.data.from) where.adjustmentDate.gte = parseDateOnly(q.data.from);
    if (q.data.to) where.adjustmentDate.lte = parseDateOnly(q.data.to);
  }
  const rows = await prisma.stockAdjustment.findMany({
    where,
    include: {
      item: { select: { id: true, name: true, code: true } },
      unit: { select: { id: true, label: true, code: true } },
      location: { select: { id: true, name: true } },
    },
    orderBy: [{ adjustmentDate: "desc" }, { createdAt: "desc" }],
    take: q.data.take ?? 200,
  });
  return res.json(rows);
});

router.post("/adjustments", async (req: Request, res: Response) => {
  const parsed = createAdjustmentSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const data = parsed.data;
  if (data.adjustmentType === "OPENING") {
    return res.status(400).json({ error: "စတင်နေ့လက်ကျန်ကို အဖွင့်ကုန်လက်ကျန် voucher ဖြင့်သာ သွင်းပါ" });
  }
  const sign = data.adjustmentType === "MANUAL_PLUS" ? 1 : -1;
  if (sign > 0 && data.costConfirmed !== true) {
    return res.status(400).json({ error: "တစ်ယူနစ်ကုန်ကျတန်ဖိုးကို အတည်ပြုပြီးမှ သိမ်းပါ။ နောက်ဆုံးဝယ်ဈေးကို အလိုအလျောက် မတင်ပါ" });
  }
  let quantity: Prisma.Decimal;
  try {
    quantity = parseStockQuantity(data.quantity);
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
  if (sign > 0) {
    let unitCost: Prisma.Decimal;
    try {
      unitCost = new Prisma.Decimal(String(data.unitCost ?? ""));
    } catch {
      return res.status(400).json({ error: "တစ်ယူနစ်ကုန်ကျတန်ဖိုး မမှန်ပါ" });
    }
    if (!unitCost.isFinite() || unitCost.lte(0)) {
      return res.status(400).json({ error: "တစ်ယူနစ်ကုန်ကျတန်ဖိုးသည် ၀ ထက်များရမည်" });
    }
  }
  try {
    const locationId = await resolveLocationId(data.locationId);
    const created = await prisma.$transaction(async (tx) => {
      const unit = await tx.itemUnit.findUnique({
        where: { id: data.unitId },
        include: { item: { select: { name: true } } },
      });
      if (!unit || unit.itemId !== data.itemId) {
        throw new RequestError(400, "ယူနစ်နှင့် ပစ္စည်း မကိုက်ညီပါ");
      }
      const qtyBase = assertPostableBaseQuantity(quantity, unit.quantityInBase, unit.item.name);
      if (sign > 0) {
        assertPostableMoney(roundedMoney(quantity.mul(new Prisma.Decimal(String(data.unitCost)))), unit.item.name);
      }
      const qtyBaseSigned = qtyBase.mul(sign);
      if (sign < 0) {
        const onHand = await onHandBase(tx, data.itemId, locationId);
        if (onHand.add(qtyBaseSigned).lt(0)) {
          throw new Error("ဒီဂိုဒေါင်မှာ လက်ကျန် stock မလုံလောက်ပါ");
        }
      }

      const adj = await tx.stockAdjustment.create({
        data: {
          itemId: data.itemId,
          unitId: data.unitId,
          locationId,
          adjustmentDate: parseDateOnly(data.adjustmentDate),
          adjustmentType: data.adjustmentType,
          quantity,
          qtyBaseSigned,
          note: data.note ?? null,
          unitCost: sign > 0 ? new Prisma.Decimal(String(data.unitCost ?? 0)) : null,
          costConfirmed: sign > 0,
        },
      });
      await syncStockAdjustmentToLedger(adj.id, tx);
      await replayItems(tx, [data.itemId]);
      await syncAdjustmentJournal(adj.id, tx);
      await auditFromRequest(req, "CREATE", "stock_adjustment", adj.id, {
        adjustmentType: data.adjustmentType,
        unitCost: sign > 0 ? String(data.unitCost ?? 0) : null,
        costConfirmed: sign > 0,
      }, tx);
      return adj;
    });
    return res.status(201).json(created);
  } catch (e) {
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message });
    const msg = e instanceof Error ? e.message : "Stock adjustment failed";
    return res.status(400).json({ error: msg });
  }
});

router.get("/last-cost", async (req: Request, res: Response) => {
  const itemId = String(req.query.itemId ?? "");
  if (!itemId) return res.status(400).json({ error: "ပစ္စည်း လိုအပ်သည်" });
  const line = await prisma.purchaseLine.findFirst({
    where: { itemId },
    orderBy: [{ transaction: { purchaseDate: "desc" } }, { sortOrder: "desc" }],
    select: { unitPrice: true },
  });
  return res.json({ suggestedUnitCost: line ? line.unitPrice.toString() : null });
});

router.get("/ledger-check", requireAdmin, async (_req: Request, res: Response) => {
  const check = await verifyStockLedger();
  return res.status(check.ok ? 200 : 409).json(check);
});

const rebuildSchema = z.object({ confirm: z.literal(true) });

router.post("/rebuild-ledger", requireAdmin, async (req: Request, res: Response) => {
  const parsed = rebuildSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "confirm: true ထည့်ပေးပါ" });
  }
  try {
    const counts = await rebuildStockLedger();
    await auditFromRequest(req, "UPDATE", "stock_ledger_rebuild", "all", counts);
    return res.json({ ok: true, ...counts });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "Rebuild failed" });
  }
});

export default router;
