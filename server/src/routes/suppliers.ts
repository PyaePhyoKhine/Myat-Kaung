import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { oneParam } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { auditFromRequest } from "../lib/auditLog.js";
import { forbidReadOnlyWrites, requireAuth, requireModule } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);
router.use(requireModule("suppliers"));
router.use(forbidReadOnlyWrites);

const bodySchema = z.object({
  name: z.string().min(1),
  phone: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
});

const listQuerySchema = z.object({
  search: z.string().optional(),
});

router.get("/", async (req: Request, res: Response) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const search = parsed.data.search?.trim();
  const where: Prisma.SupplierWhereInput =
    search && search.length > 0
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { phone: { contains: search, mode: "insensitive" } },
            { address: { contains: search, mode: "insensitive" } },
          ],
        }
      : {};

  const [rows, apAgg] = await Promise.all([
    prisma.supplier.findMany({ where, orderBy: { name: "asc" } }),
    prisma.purchaseTransaction.groupBy({
      by: ["supplierId"],
      _sum: { totalAmount: true, paidAmount: true, returnCredit: true },
    }),
  ]);
  const apBySupplier = new Map(
    apAgg.map((g) => {
      const total = g._sum.totalAmount ?? new Prisma.Decimal(0);
      const paid = g._sum.paidAmount ?? new Prisma.Decimal(0);
      const credit = g._sum.returnCredit ?? new Prisma.Decimal(0);
      return [g.supplierId, total.sub(paid).sub(credit)];
    }),
  );
  return res.json(
    rows.map((s) => ({
      ...s,
      accountPayable: (apBySupplier.get(s.id) ?? new Prisma.Decimal(0)).toString(),
    })),
  );
});

router.get("/:id", async (req: Request, res: Response) => {
  const row = await prisma.supplier.findUnique({ where: { id: oneParam(req.params.id) } });
  if (!row) return res.status(404).json({ error: "Not found" });
  return res.json(row);
});

const ensureSchema = z.object({
  name: z.string().trim().min(1).max(300),
});

const importSchema = z.object({
  rows: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(300),
        phone: z.string().trim().max(80).nullable().optional(),
        address: z.string().trim().max(500).nullable().optional(),
      }),
    )
    .min(1)
    .max(400),
  commit: z.boolean().optional(),
});

router.post("/ensure", async (req: Request, res: Response) => {
  const parsed = ensureSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "အမည် ဖြည့်ပါ။" });
  const name = parsed.data.name;
  const existing = await prisma.supplier.findFirst({
    where: { name: { equals: name, mode: "insensitive" } },
    orderBy: { name: "asc" },
  });
  if (existing) return res.json(existing);
  const row = await prisma.supplier.create({ data: { name } });
  await auditFromRequest(req, "CREATE", "supplier", row.id, { name: row.name });
  return res.status(201).json(row);
});

router.post("/import", async (req: Request, res: Response) => {
  const parsed = importSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Excel အချက်အလက် မမှန်ပါ။" });
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const row of parsed.data.rows) {
    const key = row.name.trim().toLocaleLowerCase();
    if (seen.has(key)) errors.push(`${row.name}: ဖိုင်ထဲမှာ အမည် ထပ်နေသည်။`);
    seen.add(key);
  }
  const plan: { kind: "create" | "update" | "skip"; id?: string; name: string; phone: string | null; address: string | null }[] = [];
  if (errors.length === 0) {
    for (const row of parsed.data.rows) {
      const phone = row.phone?.trim() || null;
      const address = row.address?.trim() || null;
      const existing = await prisma.supplier.findFirst({
        where: { name: { equals: row.name, mode: "insensitive" } },
        orderBy: { name: "asc" },
      });
      if (!existing) {
        plan.push({ kind: "create", name: row.name, phone, address });
        continue;
      }
      const nextPhone = phone && phone !== existing.phone ? phone : existing.phone;
      const nextAddress = address && address !== existing.address ? address : existing.address;
      if (nextPhone === existing.phone && nextAddress === existing.address) {
        plan.push({ kind: "skip", name: row.name, phone: existing.phone, address: existing.address });
        continue;
      }
      plan.push({ kind: "update", id: existing.id, name: row.name, phone: nextPhone, address: nextAddress });
    }
  }
  const created = plan.filter((row) => row.kind === "create").length;
  const updated = plan.filter((row) => row.kind === "update").length;
  const skipped = plan.filter((row) => row.kind === "skip").length;
  const commit = parsed.data.commit === true;
  if (!commit || errors.length > 0) {
    await auditFromRequest(req, "CREATE", "supplier_import_preview", "bulk", { created, updated, skipped, errors: errors.length, commit });
    return res.status(commit ? 409 : 200).json({ created, updated, skipped, errors, committed: false });
  }
  await prisma.$transaction(async (tx) => {
    for (const row of plan) {
      if (row.kind === "create") await tx.supplier.create({ data: { name: row.name, phone: row.phone, address: row.address } });
      if (row.kind === "update" && row.id) {
        await tx.supplier.update({ where: { id: row.id }, data: { phone: row.phone, address: row.address } });
      }
    }
  });
  await auditFromRequest(req, "CREATE", "supplier_import", "bulk", { created, updated, skipped });
  return res.json({ created, updated, skipped, errors, committed: true });
});

router.post("/", async (req: Request, res: Response) => {
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const row = await prisma.supplier.create({ data: parsed.data });
  await auditFromRequest(req, "CREATE", "supplier", row.id, { name: row.name });
  return res.status(201).json(row);
});

router.patch("/:id", async (req: Request, res: Response) => {
  const parsed = bodySchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  try {
    const row = await prisma.supplier.update({
      where: { id: oneParam(req.params.id) },
      data: parsed.data,
    });
    await auditFromRequest(req, "UPDATE", "supplier", row.id, {});
    return res.json(row);
  } catch {
    return res.status(404).json({ error: "Not found" });
  }
});

router.delete("/:id", async (req: Request, res: Response) => {
  try {
    const id = oneParam(req.params.id);
    await prisma.supplier.delete({ where: { id } });
    await auditFromRequest(req, "DELETE", "supplier", id, {});
    return res.status(204).send();
  } catch {
    return res.status(400).json({ error: "Cannot delete (may be in use)" });
  }
});

export default router;
