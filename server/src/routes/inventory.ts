import { randomBytes } from "node:crypto";
import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { coercedIntegerNumber } from "../lib/zod3Compatibility.js";
import { lockKey, prisma } from "../lib/prisma.js";
import { onHandBase, resolveLocationId } from "../lib/inventory.js";
import { parseStockQuantity } from "../lib/stockQuantity.js";
import { assertPostableBaseQuantity } from "../lib/postingGuard.js";
import { dateOnlySchema, parseDateOnly } from "../lib/dates.js";
import { RequestError } from "../lib/http.js";
import { replayItems } from "../lib/fifo.js";
import { removeTransferLineLedger, syncTransferLineToLedger } from "../lib/stockLedger.js";
import { auditFromRequest } from "../lib/auditLog.js";
import { forbidReadOnlyWrites, requireAuth, requireModule } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);
router.use(requireModule("inventory"));
router.use(forbidReadOnlyWrites);

const locationSelect = {
  id: true,
  code: true,
  name: true,
  kind: true,
  isDefault: true,
  active: true,
  sortOrder: true,
} as const;

router.get("/locations", async (_req: Request, res: Response) => {
  const rows = await prisma.inventoryLocation.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: locationSelect,
  });
  return res.json(rows);
});

async function nameTaken(name: string, exceptId?: string) {
  const rows = await prisma.inventoryLocation.findMany({
    where: { active: true },
    select: { id: true, name: true },
  });
  return rows.some((row) => row.id !== exceptId && row.name.trim() === name);
}

const renameSchema = z.object({
  name: z.string().trim().min(1).max(80),
});

router.patch("/locations/:id", async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const parsed = renameSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "နာမည် ဖြည့်ပါ" });
  const existing = await prisma.inventoryLocation.findUnique({ where: { id } });
  if (!existing || !existing.active) return res.status(404).json({ error: "ဂိုဒေါင် မတွေ့ပါ" });
  if (await nameTaken(parsed.data.name, id)) {
    return res.status(400).json({ error: "ဒီနာမည် ရှိပြီးသားပါ" });
  }
  const row = await prisma.inventoryLocation.update({
    where: { id },
    data: { name: parsed.data.name },
    select: locationSelect,
  });
  await auditFromRequest(req, "UPDATE", "inventory_location", id, {
    from: existing.name,
    to: row.name,
  });
  return res.json(row);
});

const createLocationSchema = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(["SHOP", "WAREHOUSE"]),
});

router.post("/locations", async (req: Request, res: Response) => {
  const parsed = createLocationSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "နာမည်နဲ့ အမျိုးအစား ဖြည့်ပါ" });
  if (await nameTaken(parsed.data.name)) {
    return res.status(400).json({ error: "ဒီနာမည် ရှိပြီးသားပါ" });
  }
  const last = await prisma.inventoryLocation.aggregate({ _max: { sortOrder: true } });
  const row = await prisma.inventoryLocation.create({
    data: {
      id: `loc_${randomBytes(8).toString("hex")}`,
      code: `L${randomBytes(4).toString("hex").toUpperCase()}`,
      name: parsed.data.name,
      kind: parsed.data.kind,
      isDefault: false,
      active: true,
      sortOrder: (last._max.sortOrder ?? 0) + 1,
    },
    select: locationSelect,
  });
  await auditFromRequest(req, "CREATE", "inventory_location", row.id, {
    name: row.name,
    kind: row.kind,
  });
  return res.status(201).json(row);
});

router.delete("/locations/:id", async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const existing = await prisma.inventoryLocation.findUnique({ where: { id } });
  if (!existing || !existing.active) return res.status(404).json({ error: "ဂိုဒေါင် မတွေ့ပါ" });
  if (existing.isDefault) return res.status(400).json({ error: "Default ဂိုဒေါင်ကို မဖျက်နိုင်ပါ" });
  const [purchases, sales, adjustments, ledger, transfers] = await Promise.all([
    prisma.purchaseTransaction.count({ where: { locationId: id } }),
    prisma.saleTransaction.count({ where: { locationId: id } }),
    prisma.stockAdjustment.count({ where: { locationId: id } }),
    prisma.stockLedgerEntry.count({ where: { locationId: id } }),
    prisma.stockTransfer.count({ where: { OR: [{ fromLocationId: id }, { toLocationId: id }] } }),
  ]);
  if (purchases + sales + adjustments + ledger + transfers > 0) {
    return res.status(400).json({
      error: "ဒီဂိုဒေါင်မှာ အဝယ်၊ အရောင်း၊ လက်ကျန် သို့မဟုတ် လွှဲပြောင်း ရှိနေလို့ မဖျက်နိုင်ပါ",
    });
  }
  await prisma.inventoryLocation.delete({ where: { id } });
  await auditFromRequest(req, "DELETE", "inventory_location", id, { name: existing.name });
  return res.status(204).send();
});

router.get("/overview", async (_req: Request, res: Response) => {
  const [locations, items, grouped] = await Promise.all([
    prisma.inventoryLocation.findMany({
      where: { active: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: locationSelect,
    }),
    prisma.item.findMany({
      select: {
        id: true,
        name: true,
        code: true,
        units: { select: { label: true, quantityInBase: true }, orderBy: { sortOrder: "asc" } },
      },
      orderBy: { name: "asc" },
    }),
    prisma.stockLedgerEntry.groupBy({
      by: ["itemId", "locationId"],
      _sum: { qtyBase: true },
    }),
  ]);

  const byItem = new Map<string, Record<string, string>>();
  for (const row of grouped) {
    if (!row.locationId) continue;
    const bucket = byItem.get(row.itemId) ?? {};
    bucket[row.locationId] = (row._sum.qtyBase ?? new Prisma.Decimal(0)).toString();
    byItem.set(row.itemId, bucket);
  }

  return res.json({
    locations,
    rows: items.map((item) => {
      const base = item.units.find((u) => u.quantityInBase.eq(1)) ?? item.units[0];
      const byLocation = byItem.get(item.id) ?? {};
      const total = Object.values(byLocation).reduce(
        (sum, qty) => sum.add(qty),
        new Prisma.Decimal(0),
      );
      return {
        itemId: item.id,
        item: { id: item.id, name: item.name, code: item.code },
        baseUnitLabel: base?.label ?? "",
        total: total.toString(),
        byLocation,
      };
    }),
  });
});

router.get("/transfers", async (req: Request, res: Response) => {
  const q = z
    .object({ take: coercedIntegerNumber().positive().max(200).optional() })
    .safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: q.error.flatten() });
  const rows = await prisma.stockTransfer.findMany({
    include: {
      fromLocation: { select: { id: true, name: true } },
      toLocation: { select: { id: true, name: true } },
      lines: {
        orderBy: { sortOrder: "asc" },
        include: {
          item: { select: { id: true, name: true } },
          unit: { select: { id: true, label: true } },
        },
      },
    },
    orderBy: [{ transferDate: "desc" }, { sequence: "desc" }],
    take: q.data.take ?? 50,
  });
  return res.json(rows);
});

const transferSchema = z.object({
  transferDate: dateOnlySchema,
  fromLocationId: z.string().min(1),
  toLocationId: z.string().min(1),
  note: z.string().max(300).optional().nullable(),
  lines: z
    .array(
      z.object({
        itemId: z.string().min(1),
        unitId: z.string().min(1),
        quantity: z.union([z.number().positive(), z.string()]),
      }),
    )
    .min(1)
    .max(40),
});

router.post("/transfers", async (req: Request, res: Response) => {
  const parsed = transferSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const data = parsed.data;
  if (data.fromLocationId === data.toLocationId) {
    return res.status(400).json({ error: "ထုတ်မယ့်နေရာနဲ့ သွင်းမယ့်နေရာ မတူရပါ" });
  }
  try {
    const fromLocationId = await resolveLocationId(data.fromLocationId);
    const toLocationId = await resolveLocationId(data.toLocationId);
    const date = parseDateOnly(data.transferDate);
    const prepared: Array<{
      itemId: string;
      unitId: string;
      quantity: Prisma.Decimal;
      qtyBase: Prisma.Decimal;
      itemName: string;
    }> = [];
    for (const [index, line] of data.lines.entries()) {
      const unit = await prisma.itemUnit.findFirst({
        where: { id: line.unitId, itemId: line.itemId },
        include: { item: { select: { name: true } } },
      });
      if (!unit) {
        return res.status(400).json({ error: `လိုင်း ${index + 1}: ယူနစ်နှင့် ပစ္စည်း မကိုက်ညီပါ` });
      }
      const quantity = parseStockQuantity(line.quantity);
      if (quantity.lte(0)) {
        return res.status(400).json({ error: `လိုင်း ${index + 1}: ဦးရေ 0 ထက်များရမယ်` });
      }
      const qtyBase = assertPostableBaseQuantity(quantity, unit.quantityInBase, `လိုင်း ${index + 1} · ${unit.item.name}`);
      prepared.push({
        itemId: line.itemId,
        unitId: line.unitId,
        quantity,
        qtyBase,
        itemName: unit.item.name,
      });
    }

    const created = await prisma.$transaction(async (tx) => {
      const need = new Map<string, { qty: Prisma.Decimal; name: string }>();
      for (const line of prepared) {
        const prev = need.get(line.itemId);
        need.set(line.itemId, {
          qty: (prev?.qty ?? new Prisma.Decimal(0)).add(line.qtyBase),
          name: line.itemName,
        });
      }
      for (const itemId of need.keys()) {
        await tx.$queryRaw`
          SELECT id FROM stock_ledger_entries
          WHERE item_id = ${itemId} AND location_id = ${fromLocationId}
          FOR UPDATE
        `;
      }
      for (const [itemId, ask] of need) {
        const onHand = await onHandBase(tx, itemId, fromLocationId);
        if (onHand.lt(ask.qty)) {
          throw new Error(`${ask.name} — ထုတ်မယ့်နေရာမှာ လက်ကျန် မလုံလောက်ပါ`);
        }
      }
      await lockKey(tx, `transfer:${date.toISOString().slice(0, 10)}`);
      const last = await tx.stockTransfer.findFirst({
        where: { transferDate: date },
        orderBy: { sequence: "desc" },
        select: { sequence: true },
      });
      const transfer = await tx.stockTransfer.create({
        data: {
          transferDate: date,
          sequence: (last?.sequence ?? 0) + 1,
          fromLocationId,
          toLocationId,
          note: data.note?.trim() || null,
          lines: {
            create: prepared.map((line, index) => ({
              itemId: line.itemId,
              unitId: line.unitId,
              quantity: line.quantity,
              qtyBase: line.qtyBase,
              sortOrder: index,
            })),
          },
        },
        include: { lines: { select: { id: true } } },
      });
      for (const line of transfer.lines) {
        await syncTransferLineToLedger(line.id, tx);
      }
      await replayItems(tx, prepared.map((line) => line.itemId));
      await auditFromRequest(req, "CREATE", "stock_transfer", transfer.id, {
        fromLocationId,
        toLocationId,
        lines: prepared.length,
      }, tx);
      return transfer;
    });
    const full = await prisma.stockTransfer.findUnique({
      where: { id: created.id },
      include: {
        fromLocation: { select: { id: true, name: true } },
        toLocation: { select: { id: true, name: true } },
        lines: {
          orderBy: { sortOrder: "asc" },
          include: {
            item: { select: { id: true, name: true } },
            unit: { select: { id: true, label: true } },
          },
        },
      },
    });
    return res.status(201).json(full);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError || e instanceof Prisma.PrismaClientUnknownRequestError || e instanceof Prisma.PrismaClientValidationError) {
      console.error(e);
      return res.status(400).json({ error: "လွှဲပြောင်း မရပါ" });
    }
    const msg = e instanceof Error ? e.message : "လွှဲပြောင်း မရပါ";
    return res.status(400).json({ error: msg });
  }
});

router.delete("/transfers/:id", async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const existing = await prisma.stockTransfer.findUnique({
    where: { id },
    include: { lines: { select: { id: true, itemId: true } } },
  });
  if (!existing) return res.status(404).json({ error: "မတွေ့ပါ" });
  try {
    await prisma.$transaction(async (tx) => {
      const current = await tx.stockTransfer.findUnique({
        where: { id },
        include: { lines: { select: { id: true, itemId: true } } },
      });
      if (!current) throw new Error("မတွေ့ပါ");
      const itemIds = current.lines.map((line) => line.itemId);
      for (const line of current.lines) await removeTransferLineLedger(line.id, tx);
      await tx.stockTransfer.delete({ where: { id: current.id } });
      await replayItems(tx, itemIds);
      await auditFromRequest(req, "DELETE", "stock_transfer", current.id, {}, tx);
    });
  } catch (e) {
    if (e instanceof Error && e.message === "မတွေ့ပါ") {
      return res.status(404).json({ error: "မတွေ့ပါ" });
    }
    throw e;
  }
  return res.status(204).send();
});

export default router;
