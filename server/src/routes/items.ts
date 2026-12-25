import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { coercedIntegerNumber, integerNumber } from "../lib/zod3Compatibility.js";
import { dateOnlySchema } from "../lib/dates.js";
import { loadItemHistory } from "../lib/itemHistory.js";
import { RequestError, oneParam } from "../lib/http.js";
import { parseStockQuantity } from "../lib/stockQuantity.js";
import { prisma, type Db } from "../lib/prisma.js";
import { auditFromRequest } from "../lib/auditLog.js";
import { forbidReadOnlyWrites, requireAuth, requireModule } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);
router.use(requireModule("items"));
router.use(forbidReadOnlyWrites);

const unitSchema = z.object({
  code: z.string().min(1),
  label: z.string().min(1),
  quantityInBase: z.union([z.number().positive(), z.string()]),
  purchasePrice: z.union([z.number().nonnegative(), z.string()]),
  salePrice: z.union([z.number().nonnegative(), z.string()]).optional(),
  sortOrder: integerNumber().optional(),
});

const createItemSchema = z.object({
  name: z.string().min(1),
  code: z.string().optional().nullable(),
  units: z.array(unitSchema).min(1),
});

async function usedUnitIds(unitIds: string[], db: Db = prisma): Promise<Set<string>> {
  if (unitIds.length === 0) return new Set();
  const where = { unitId: { in: unitIds } };
  const [purchases, sales, adjustments, transfers, openings, salesReturns, purchaseReturns, loans] = await Promise.all([
    db.purchaseLine.findMany({ where, select: { unitId: true }, distinct: ["unitId"] }),
    db.saleLine.findMany({ where, select: { unitId: true }, distinct: ["unitId"] }),
    db.stockAdjustment.findMany({ where, select: { unitId: true }, distinct: ["unitId"] }),
    db.stockTransferLine.findMany({ where, select: { unitId: true }, distinct: ["unitId"] }),
    db.openingStockLine.findMany({ where, select: { unitId: true }, distinct: ["unitId"] }),
    db.salesReturnLine.findMany({ where, select: { unitId: true }, distinct: ["unitId"] }),
    db.purchaseReturnLine.findMany({ where, select: { unitId: true }, distinct: ["unitId"] }),
    db.loanLine.findMany({ where, select: { unitId: true }, distinct: ["unitId"] }),
  ]);
  return new Set(
    [...purchases, ...sales, ...adjustments, ...transfers, ...openings, ...salesReturns, ...purchaseReturns, ...loans].map((row) => row.unitId),
  );
}

router.get("/", async (_req: Request, res: Response) => {
  const [items, grouped] = await Promise.all([
    prisma.item.findMany({
      include: { units: { orderBy: { sortOrder: "asc" } } },
      orderBy: { name: "asc" },
    }),
    prisma.stockLedgerEntry.groupBy({
      by: ["itemId"],
      _sum: { qtyBase: true },
    }),
  ]);
  const onHand = new Map(grouped.map((g) => [g.itemId, g._sum.qtyBase]));
  const locked = await usedUnitIds(items.flatMap((it) => it.units.map((unit) => unit.id)));
  return res.json(
    items.map((it) => ({
      ...it,
      onHandBase: (onHand.get(it.id) ?? new Prisma.Decimal(0)).toString(),
      units: it.units.map((unit) => ({ ...unit, locked: locked.has(unit.id) })),
    })),
  );
});

router.post("/", async (req: Request, res: Response) => {
  const parsed = createItemSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const { name, code, units } = parsed.data;
  try {
    const item = await prisma.item.create({
      data: {
        name,
        code: code || null,
        units: {
          create: units.map((u, i) => ({
            code: u.code,
            label: u.label,
            quantityInBase: parseStockQuantity(u.quantityInBase),
            purchasePrice: new Prisma.Decimal(String(u.purchasePrice)),
            salePrice: new Prisma.Decimal(
              String(u.salePrice ?? u.purchasePrice),
            ),
            sortOrder: u.sortOrder ?? i,
          })),
        },
      },
      include: { units: { orderBy: { sortOrder: "asc" } } },
    });
    await auditFromRequest(req, "CREATE", "item", item.id, { name: item.name });
    return res.status(201).json(item);
  } catch (e) {
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message });
    console.error(e);
    return res.status(400).json({ error: "ပစ္စည်း မသိမ်းနိုင်ပါ" });
  }
});

const importItemSchema = z.object({
  commit: z.boolean().optional(),
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(300),
        code: z.string().trim().max(80).nullable().optional(),
        units: z
          .array(
            z.object({
              label: z.string().trim().min(1).max(80),
              quantityInBase: z.union([z.number(), z.string()]),
              purchasePrice: z.number().nonnegative(),
              salePrice: z.number().nonnegative(),
            }),
          )
          .min(1)
          .max(30),
      }),
    )
    .min(1)
    .max(400),
});

function isBaseQty(value: Prisma.Decimal) {
  return value.eq(1);
}

function unitCode(label: string, used: Set<string>) {
  const ascii = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = (ascii || "unit").slice(0, 40);
  let code = base;
  let n = 2;
  while (used.has(code)) code = `${base}-${n++}`.slice(0, 48);
  used.add(code);
  return code;
}

router.post("/import", async (req: Request, res: Response) => {
  const parsed = importItemSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Excel အချက်အလက် မမှန်ပါ။" });
  }
  const namesInRequest = [...new Set(parsed.data.items.map((item) => item.name))];
  const [codeRows, matched] = await Promise.all([
    prisma.item.findMany({ where: { code: { not: null } }, select: { code: true } }),
    prisma.item.findMany({
      where: { name: { in: namesInRequest } },
      select: {
        id: true,
        name: true,
        units: { select: { code: true, label: true, quantityInBase: true, sortOrder: true } },
      },
    }),
  ]);
  const codes = new Set(codeRows.map((row) => row.code).filter((code): code is string => Boolean(code)));
  const byName = new Map<string, typeof matched>();
  for (const row of matched) {
    const list = byName.get(row.name) ?? [];
    list.push(row);
    byName.set(row.name, list);
  }
  let skipped = 0;
  const errors: string[] = [];
  const pending: { name: string; code: string | null; units: { label: string; quantityInBase: Prisma.Decimal; purchasePrice: number; salePrice: number }[] }[] = [];
  const unitAdds: {
    itemId: string;
    code: string;
    label: string;
    quantityInBase: Prisma.Decimal;
    purchasePrice: number;
    salePrice: number;
    sortOrder: number;
  }[] = [];
  for (const item of parsed.data.items) {
    const code = item.code?.trim() || null;
    const existingItems = byName.get(item.name);
    if (existingItems && existingItems.length > 0) {
      let addedForName = 0;
      for (const existing of existingItems) {
        const used = new Set(existing.units.map((unit) => unit.code));
        const hasBase = existing.units.some((unit) => isBaseQty(unit.quantityInBase));
        let sort = existing.units.reduce((max, unit) => Math.max(max, unit.sortOrder), -1);
        for (const unit of item.units) {
          let quantityInBase: Prisma.Decimal;
          try {
            quantityInBase = parseStockQuantity(unit.quantityInBase);
          } catch (error) {
            errors.push(`${item.name}: ${error instanceof RequestError ? error.message : "အရေအတွက် မမှန်ပါ"}`);
            continue;
          }
          if (hasBase && isBaseQty(quantityInBase)) continue;
          const same = existing.units.find((current) => current.label.trim() === unit.label.trim());
          if (same) {
            if (!same.quantityInBase.eq(quantityInBase)) {
              errors.push(`${item.name}: ${unit.label} ရှိပြီးသားပါ။ အခြေခံဦးရေကို မပြင်ပါ။`);
            }
            continue;
          }
          sort += 1;
          addedForName += 1;
          unitAdds.push({
            itemId: existing.id,
            code: unitCode(unit.label, used),
            label: unit.label,
            quantityInBase,
            purchasePrice: unit.purchasePrice,
            salePrice: unit.salePrice,
            sortOrder: sort,
          });
        }
      }
      if (addedForName === 0) skipped += 1;
      continue;
    }
    if (code && codes.has(code)) {
      errors.push(`${item.name}: ကုဒ် ${code} ရှိပြီးသားပါ။`);
      continue;
    }
    let units: { label: string; quantityInBase: Prisma.Decimal; purchasePrice: number; salePrice: number }[];
    try {
      units = item.units.map((unit) => ({
        label: unit.label,
        quantityInBase: parseStockQuantity(unit.quantityInBase),
        purchasePrice: unit.purchasePrice,
        salePrice: unit.salePrice,
      }));
    } catch (error) {
      errors.push(`${item.name}: ${error instanceof RequestError ? error.message : "အရေအတွက် မမှန်ပါ"}`);
      continue;
    }
    if (!units.some((unit) => isBaseQty(unit.quantityInBase))) {
      errors.push(`${item.name}: အခြေခံယူနစ် (ဦးရေ 1) မပါပါ။`);
      continue;
    }
    byName.set(item.name, []);
    if (code) codes.add(code);
    pending.push({ name: item.name, code, units });
  }
  const duplicateNames = parsed.data.items.map((item) => item.name).filter((name, index, all) => all.indexOf(name) !== index);
  for (const name of [...new Set(duplicateNames)]) errors.push(`${name}: ဖိုင်ထဲမှာ အမည် ထပ်နေသည်။`);
  const commit = parsed.data.commit === true;
  if (!commit || errors.length > 0) {
    await auditFromRequest(req, "CREATE", "item_import_preview", "bulk", {
      created: pending.length,
      unitsAdded: unitAdds.length,
      skipped,
      errors: errors.length,
      commit,
    });
    return res.status(commit ? 409 : 200).json({
      created: pending.length,
      unitsAdded: unitAdds.length,
      skipped,
      errors,
      committed: false,
    });
  }
  if (pending.length > 0 || unitAdds.length > 0) {
    await prisma.$transaction(
      [
        ...pending.map((item) => {
          const used = new Set<string>();
          return prisma.item.create({
            data: {
              name: item.name,
              code: item.code,
              units: {
                create: item.units.map((unit, index) => ({
                  code: unitCode(unit.label, used),
                  label: unit.label,
                  quantityInBase: unit.quantityInBase,
                  purchasePrice: new Prisma.Decimal(unit.purchasePrice),
                  salePrice: new Prisma.Decimal(unit.salePrice),
                  sortOrder: index,
                })),
              },
            },
          });
        }),
        ...unitAdds.map((unit) =>
          prisma.itemUnit.create({
            data: {
              itemId: unit.itemId,
              code: unit.code,
              label: unit.label,
              quantityInBase: unit.quantityInBase,
              purchasePrice: new Prisma.Decimal(unit.purchasePrice),
              salePrice: new Prisma.Decimal(unit.salePrice),
              sortOrder: unit.sortOrder,
            },
          }),
        ),
      ],
    );
  }
  await auditFromRequest(req, "CREATE", "item_import", "bulk", {
    created: pending.length,
    unitsAdded: unitAdds.length,
    skipped,
  });
  return res.json({ created: pending.length, unitsAdded: unitAdds.length, skipped, errors, committed: true });
});

const historyQuerySchema = z.object({
  from: dateOnlySchema.optional(),
  to: dateOnlySchema.optional(),
  take: coercedIntegerNumber().positive().max(500).optional(),
});

router.get("/:id/history", async (req: Request, res: Response) => {
  const parsed = historyQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const id = oneParam(req.params.id);
  const item = await prisma.item.findUnique({ where: { id }, select: { id: true } });
  if (!item) return res.status(404).json({ error: "Not found" });
  const body = await loadItemHistory(prisma, id, {
    from: parsed.data.from,
    to: parsed.data.to,
    take: parsed.data.take ?? 200,
  });
  return res.json(body);
});

const updateItemSchema = z.object({
  name: z.string().min(1).optional(),
  code: z.string().optional().nullable(),
  minQty: z.union([z.number().nonnegative(), z.string(), z.null()]).optional(),
});

router.patch("/:id", async (req: Request, res: Response) => {
  const parsed = updateItemSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  try {
    const data = {
      ...parsed.data,
      minQty:
        parsed.data.minQty === undefined
          ? undefined
          : parsed.data.minQty === null || parsed.data.minQty === ""
            ? null
            : parseStockQuantity(parsed.data.minQty, { allowZero: true }),
    };
    const item = await prisma.item.update({
      where: { id: oneParam(req.params.id) },
      data,
      include: { units: { orderBy: { sortOrder: "asc" } } },
    });
    await auditFromRequest(req, "UPDATE", "item", item.id, { name: item.name });
    return res.json(item);
  } catch (e) {
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message });
    console.error(e);
    return res.status(400).json({ error: "ပစ္စည်း မပြင်နိုင်ပါ" });
  }
});

const patchUnitSchema = z.object({
  label: z.string().min(1).optional(),
  quantityInBase: z.union([z.number().positive(), z.string()]).optional(),
  purchasePrice: z.union([z.number().nonnegative(), z.string()]).optional(),
  salePrice: z.union([z.number().nonnegative(), z.string()]).optional(),
  sortOrder: integerNumber().optional(),
});

const replaceUnitsSchema = z.object({
  units: z.array(unitSchema).min(1),
});

router.patch("/:itemId/units/:unitId", async (req: Request, res: Response) => {
  const parsed = patchUnitSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  try {
  const data: Prisma.ItemUnitUpdateInput = {};
  if (parsed.data.label != null) data.label = parsed.data.label;
  if (parsed.data.quantityInBase != null) {
    data.quantityInBase = parseStockQuantity(parsed.data.quantityInBase);
  }
  if (parsed.data.purchasePrice != null) {
    data.purchasePrice = new Prisma.Decimal(String(parsed.data.purchasePrice));
  }
  if (parsed.data.salePrice != null) {
    data.salePrice = new Prisma.Decimal(String(parsed.data.salePrice));
  }
  if (parsed.data.sortOrder != null) data.sortOrder = parsed.data.sortOrder;
  const existing = await prisma.itemUnit.findFirst({
    where: { id: oneParam(req.params.unitId), itemId: oneParam(req.params.itemId) },
  });
  if (!existing) return res.status(404).json({ error: "Not found" });
  const locked = await usedUnitIds([existing.id]);
  if (locked.has(existing.id)) {
    const priceOnly =
      parsed.data.label == null &&
      parsed.data.quantityInBase == null &&
      parsed.data.sortOrder == null &&
      (parsed.data.purchasePrice != null || parsed.data.salePrice != null);
    if (!priceOnly) {
      return res.status(400).json({ error: "ဒီယူနစ်ကို စာရင်းမှာ သုံးပြီးသားမို့ ဈေးမှလွဲ၍ ပြင်လို့မရပါ" });
    }
  }
  const unit = await prisma.itemUnit.update({
    where: { id: existing.id },
    data,
  });
  await auditFromRequest(req, "UPDATE", "item_unit", unit.id, {
    itemId: oneParam(req.params.itemId),
    purchasePrice: unit.purchasePrice.toString(),
    salePrice: unit.salePrice.toString(),
  });
  return res.json(unit);
  } catch (e) {
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message });
    console.error(e);
    return res.status(400).json({ error: "ယူနစ် မပြင်နိုင်ပါ" });
  }
});

router.put("/:id/units", async (req: Request, res: Response) => {
  const parsed = replaceUnitsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  try {
    await prisma.$transaction(async (tx) => {
      await tx.item.findUniqueOrThrow({ where: { id: oneParam(req.params.id) } });
      const existing = await tx.itemUnit.findMany({
        where: { itemId: oneParam(req.params.id) },
      });
      const existingByCode = new Map(existing.map((u) => [u.code, u]));
      const incomingCodes = new Set(parsed.data.units.map((u) => u.code));
      const locked = await usedUnitIds(existing.map((u) => u.id), tx);

      // Update existing units (same code) and create only new ones.
      for (let i = 0; i < parsed.data.units.length; i += 1) {
        const u = parsed.data.units[i]!;
        const ex = existingByCode.get(u.code);
        const payload = {
          label: u.label,
          quantityInBase: parseStockQuantity(u.quantityInBase),
          purchasePrice: new Prisma.Decimal(String(u.purchasePrice)),
          salePrice: new Prisma.Decimal(String(u.salePrice ?? u.purchasePrice)),
          sortOrder: u.sortOrder ?? i,
        };
        if (ex) {
          if (locked.has(ex.id)) {
            const structureUnchanged =
              ex.label === payload.label &&
              ex.quantityInBase.eq(payload.quantityInBase);
            if (!structureUnchanged) {
              throw new Error(`ယူနစ် "${ex.label}" ကို စာရင်းမှာ သုံးပြီးသားမို့ ဈေးမှလွဲ၍ ပြင်လို့မရပါ`);
            }
            await tx.itemUnit.update({
              where: { id: ex.id },
              data: {
                purchasePrice: payload.purchasePrice,
                salePrice: payload.salePrice,
                sortOrder: payload.sortOrder,
              },
            });
          } else {
            await tx.itemUnit.update({
              where: { id: ex.id },
              data: payload,
            });
          }
        } else {
          await tx.itemUnit.create({
            data: {
              itemId: oneParam(req.params.id),
              code: u.code,
              ...payload,
            },
          });
        }
      }

      // Remove units that user removed in UI, but only when unused.
      for (const ex of existing) {
        if (incomingCodes.has(ex.code)) continue;
        const [pCount, sCount, aCount, tCount] = await Promise.all([
          tx.purchaseLine.count({ where: { unitId: ex.id } }),
          tx.saleLine.count({ where: { unitId: ex.id } }),
          tx.stockAdjustment.count({ where: { unitId: ex.id } }),
          tx.stockTransferLine.count({ where: { unitId: ex.id } }),
        ]);
        if (pCount > 0 || sCount > 0 || aCount > 0 || tCount > 0) {
          throw new Error(
            `Unit "${ex.code}" ကို အသုံးပြုပြီးသားဖြစ်လို့ ဖျက်/code ပြောင်း မလုပ်နိုင်ပါ`,
          );
        }
        await tx.itemUnit.delete({ where: { id: ex.id } });
      }
    });
    const item = await prisma.item.findUnique({
      where: { id: oneParam(req.params.id) },
      include: { units: { orderBy: { sortOrder: "asc" } } },
    });
    await auditFromRequest(req, "UPDATE", "item_units_replace", oneParam(req.params.id), {
      unitCount: item?.units.length,
    });
    return res.json(item);
  } catch (e) {
    if (e instanceof RequestError) return res.status(e.status).json({ error: e.message });
    if (e instanceof Prisma.PrismaClientKnownRequestError || e instanceof Prisma.PrismaClientUnknownRequestError || e instanceof Prisma.PrismaClientValidationError) {
      console.error(e);
      return res.status(400).json({ error: "ယူနစ် မပြင်နိုင်ပါ" });
    }
    return res.status(400).json({ error: e instanceof Error ? e.message : "Update failed" });
  }
});

router.delete("/:id", async (req: Request, res: Response) => {
  try {
    await prisma.item.delete({ where: { id: oneParam(req.params.id) } });
    await auditFromRequest(req, "DELETE", "item", oneParam(req.params.id), {});
    return res.status(204).send();
  } catch {
    return res.status(400).json({ error: "Cannot delete" });
  }
});

export default router;
