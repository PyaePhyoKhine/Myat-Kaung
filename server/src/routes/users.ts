import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { lockKey, prisma } from "../lib/prisma.js";
import { RequestError } from "../lib/http.js";
import { auditFromRequest } from "../lib/auditLog.js";
import { passwordPolicyError } from "../lib/passwordPolicy.js";
import {
  MODULE_KEYS,
  accountDisabled,
  defaultPermissions,
  permissionsForStorage,
  resolvePermissions,
} from "../lib/permissions.js";
import { getAuth, normalizeRole, requireAdmin, requireAuth } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);
router.use(requireAdmin);

const access = z.enum(["none", "view", "edit"]);
const scope = z.enum(["all", "own"]);
const patchSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(1),
  password: z.string().min(1).optional(),
  role: z.enum(["ADMIN", "ENTRY", "READ_ONLY"]),
  permissions: z.object({
    modules: z.object({
      buyers: access,
      items: access,
      suppliers: access,
      customers: access,
      purchases: access,
      sales: access,
      inventory: access,
      stock: access,
      reports: access,
    }),
    rows: z.object({
      sales: scope,
      purchases: scope,
    }),
  }),
  disabled: z.boolean().optional(),
});

function present(user: {
  id: string;
  email: string;
  name: string | null;
  role: string;
  createdAt: Date;
  permissions: unknown;
  buyer: { id: string; name: string } | null;
}) {
  const role = normalizeRole(user.role) ?? "READ_ONLY";
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role,
    createdAt: user.createdAt,
    buyer: user.buyer,
    disabled: accountDisabled(user.permissions),
    permissions: resolvePermissions(role, user.permissions),
  };
}

const userSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  createdAt: true,
  permissions: true,
  buyer: { select: { id: true, name: true } },
} as const;

router.get("/", async (_req: Request, res: Response) => {
  const rows = await prisma.user.findMany({ orderBy: { createdAt: "asc" }, select: userSelect });
  return res.json(rows.map(present));
});

const createSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(1),
  password: z.string().min(1),
  role: z.enum(["ADMIN", "ENTRY", "READ_ONLY"]).default("ENTRY"),
});

router.post("/", async (req: Request, res: Response) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "အချက်အလက် မပြည့်ပါ" });
  const email = parsed.data.email.trim().toLowerCase();
  const name = parsed.data.name.trim();
  const policy = passwordPolicyError(parsed.data.password, email);
  if (policy) return res.status(400).json({ error: policy });
  const taken = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true },
  });
  if (taken) return res.status(409).json({ error: "ဒီ Login အကောင့် ရှိပြီးသားပါ" });
  const passwordHash = await bcrypt.hash(parsed.data.password, 10);
  const role = parsed.data.role;
  const row = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        email,
        name,
        passwordHash,
        role,
        permissions: defaultPermissions(role),
      },
      select: userSelect,
    });
    await tx.buyer.create({ data: { name, userId: created.id } });
    return tx.user.findUnique({ where: { id: created.id }, select: userSelect });
  });
  if (!row) return res.status(500).json({ error: "အကောင့် မဖွင့်နိုင်ပါ" });
  await auditFromRequest(req, "CREATE", "user", row.id, { role, by: getAuth(req).sub });
  return res.status(201).json(present(row));
});

router.patch("/:id", async (req: Request, res: Response) => {
  const parsed = patchSchema.safeParse(req.body);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => String(issue.path[0]));
    const error = fields.includes("email")
      ? "Login email မမှန်ပါ"
      : fields.includes("password")
        ? "စကားဝှက် အနည်းဆုံး ၈ လုံး လိုအပ်သည်"
        : "အချက်အလက် မပြည့်ပါ";
    return res.status(400).json({ error });
  }
  const id = String(req.params.id);
  const existing = await prisma.user.findUnique({
    where: { id },
    select: { id: true, role: true, email: true, permissions: true },
  });
  if (!existing) return res.status(404).json({ error: "Not found" });
  const email = parsed.data.email.trim().toLowerCase();
  const name = parsed.data.name.trim();
  if (parsed.data.password) {
    const policy = passwordPolicyError(parsed.data.password, email);
    if (policy) return res.status(400).json({ error: policy });
  }
  const taken = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" }, NOT: { id } },
    select: { id: true },
  });
  if (taken) return res.status(409).json({ error: "ဒီ Login အကောင့် ရှိပြီးသားပါ" });
  const nextRole = parsed.data.role;
  const nextDisabled = parsed.data.disabled ?? accountDisabled(existing.permissions);
  if (nextDisabled && id === getAuth(req).sub) {
    return res.status(400).json({ error: "ကိုယ့်အကောင့်ကို ကိုယ်တိုင် ပိတ်လို့ မရပါ" });
  }
  const wasActiveAdmin = normalizeRole(existing.role) === "ADMIN" && !accountDisabled(existing.permissions);
  const staysActiveAdmin = nextRole === "ADMIN" && !nextDisabled;
  for (const key of MODULE_KEYS) {
    if (!parsed.data.permissions.modules[key]) {
      return res.status(400).json({ error: "ခွင့်ပြုချက် မပြည့်ပါ" });
    }
  }
  const passwordHash = parsed.data.password ? await bcrypt.hash(parsed.data.password, 10) : undefined;
  const storedPermissions = permissionsForStorage(parsed.data.permissions, nextDisabled);
  const row = await prisma.$transaction(async (tx) => {
    // Count under a lock, so two demotions cannot both see a second admin.
    if (wasActiveAdmin && !staysActiveAdmin) {
      await lockKey(tx, "active-admins");
      const admins = await tx.user.findMany({ where: { role: "ADMIN" }, select: { id: true, permissions: true } });
      if (!admins.some((admin) => admin.id !== id && !accountDisabled(admin.permissions))) {
        throw new RequestError(400, "Admin အကောင့် တစ်ခု အနည်းဆုံး ချန်ထားပါ");
      }
    }
    const updated = await tx.user.update({
      where: { id },
      data: {
        email,
        name,
        role: nextRole,
        permissions: storedPermissions,
        ...(passwordHash ? { passwordHash, tokenVersion: { increment: 1 } } : {}),
      },
      select: userSelect,
    });
    const linked = updated.buyer;
    if (linked) {
      if (linked.name !== name) await tx.buyer.update({ where: { id: linked.id }, data: { name } });
    } else {
      await tx.buyer.create({ data: { name, userId: updated.id } });
    }
    return tx.user.findUnique({ where: { id: updated.id }, select: userSelect });
  }).catch((error: unknown) => {
    if (!(error instanceof RequestError)) throw error;
    res.status(error.status).json({ error: error.message });
    return undefined;
  });
  if (row === undefined) return;
  if (!row) return res.status(404).json({ error: "Not found" });
  await auditFromRequest(req, "UPDATE", "user", row.id, {
    role: nextRole,
    disabled: nextDisabled,
    emailChanged: existing.email !== email,
    password: Boolean(passwordHash),
    by: getAuth(req).sub,
  });
  return res.json(present(row));
});

export default router;
