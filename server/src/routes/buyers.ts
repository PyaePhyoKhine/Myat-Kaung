import { Router } from "express";
import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { auditFromRequest } from "../lib/auditLog.js";
import { moduleAllows } from "../lib/permissions.js";
import { passwordPolicyError } from "../lib/passwordPolicy.js";
import { forbidReadOnlyWrites, getAuth, normalizeRole, requireAuth, requireModule } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);

const bodySchema = z.object({
  name: z.string().trim().min(1),
  phone: z.string().optional().nullable(),
});

const passwordSchema = z.object({
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8).max(200),
});

const buyerAccount = {
  user: { select: { id: true, email: true, name: true, role: true } },
} as const;

function canReadBuyers(req: Request): boolean {
  const auth = getAuth(req);
  return moduleAllows(auth, "buyers", false) || moduleAllows(auth, "sales", false) || moduleAllows(auth, "purchases", false);
}

function forbiddenBuyer(req: Request, buyer: { userId: string | null; user: { role: string } | null }): string | null {
  const auth = getAuth(req);
  if (auth.role === "ADMIN") return null;
  if (!buyer.userId) return null;
  if (buyer.userId === auth.sub && normalizeRole(buyer.user?.role) !== "ADMIN") return null;
  return "ဒီအကောင့်ကို ပြင်ခွင့်မရှိပါ";
}

function displayName(name: string | null | undefined, email: string): string {
  return name?.trim() || email.split("@")[0] || email;
}

router.get("/", async (req: Request, res: Response) => {
  if (!canReadBuyers(req)) return res.status(403).json({ error: "ဒီအပိုင်းကို သုံးခွင့်မရှိပါ" });
  const rows = await prisma.buyer.findMany({
    where: { userId: { not: null } },
    orderBy: { name: "asc" },
    include: buyerAccount,
  });
  const named = await Promise.all(
    rows.map(async (row) => {
      const loginName = row.user?.name?.trim();
      if (!loginName || loginName === row.name) return row;
      return prisma.buyer.update({
        where: { id: row.id },
        data: { name: loginName },
        include: buyerAccount,
      });
    }),
  );
  return res.json(named);
});

router.post("/me", async (req: Request, res: Response) => {
  const auth = getAuth(req);
  const user = await prisma.user.findUnique({
    where: { id: auth.sub },
    select: { id: true, name: true, email: true },
  });
  if (!user) return res.status(404).json({ error: "User not found" });

  const linked = await prisma.buyer.findUnique({
    where: { userId: user.id },
    include: buyerAccount,
  });
  if (linked) {
    const loginName = user.name?.trim();
    if (loginName && linked.name !== loginName) {
      const renamed = await prisma.buyer.update({
        where: { id: linked.id },
        data: { name: loginName },
        include: buyerAccount,
      });
      return res.json(renamed);
    }
    return res.json(linked);
  }

  const name = displayName(user.name, user.email || auth.email);
  if (!name) return res.status(400).json({ error: "User နာမည် မရှိပါ" });

  try {
    const sameName = await prisma.buyer.findFirst({
      where: { name, userId: null },
      orderBy: { createdAt: "asc" },
    });
    const row = sameName
      ? await prisma.buyer.update({
          where: { id: sameName.id },
          data: { userId: user.id },
          include: buyerAccount,
        })
      : await prisma.buyer.create({
          data: { name, userId: user.id },
          include: buyerAccount,
        });
    if (!user.name?.trim()) {
      await prisma.user.update({ where: { id: user.id }, data: { name: row.name } });
    }
    await auditFromRequest(req, sameName ? "UPDATE" : "CREATE", "buyer", row.id, {
      name: row.name,
      from: "login-user",
    });
    return res.status(sameName ? 200 : 201).json(row);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const again = await prisma.buyer.findUnique({
        where: { userId: user.id },
        include: buyerAccount,
      });
      if (again) return res.json(again);
    }
    throw error;
  }
});

router.use((req: Request, res: Response, next) => {
  if (req.method === "GET") {
    if (!canReadBuyers(req)) return res.status(403).json({ error: "ဒီအပိုင်းကို သုံးခွင့်မရှိပါ" });
    return next();
  }
  return requireModule("buyers")(req, res, next);
});
router.use(forbidReadOnlyWrites);

router.post("/", async (req: Request, res: Response) => {
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const row = await prisma.buyer.create({ data: parsed.data, include: buyerAccount });
  await auditFromRequest(req, "CREATE", "buyer", row.id, { name: row.name });
  return res.status(201).json(row);
});

router.post("/:id/password", async (req: Request, res: Response) => {
  const parsed = passwordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "စကားဝှက် အနည်းဆုံး ၈ လုံး ထည့်ပါ" });
  }
  const id = String(req.params.id);
  const buyer = await prisma.buyer.findUnique({
    where: { id },
    include: { user: true },
  });
  if (!buyer?.user) {
    return res.status(400).json({ error: "ဒီရောင်းပေးသူမှာ Login အကောင့် မရှိပါ" });
  }
  const policy = passwordPolicyError(parsed.data.newPassword, buyer.user.email);
  if (policy) return res.status(400).json({ error: policy });
  const auth = getAuth(req);
  const isSelf = buyer.userId === auth.sub;
  const isAdmin = normalizeRole(auth.role) === "ADMIN";
  const targetIsAdmin = normalizeRole(buyer.user.role) === "ADMIN";
  if (targetIsAdmin && !isAdmin) {
    return res.status(403).json({ error: "Admin အကောင့်ကို ပြင်ခွင့်မရှိပါ" });
  }
  if (!isSelf && !isAdmin) {
    return res.status(403).json({ error: "သူများအကောင့် စကားဝှက်ကို မပြောင်းနိုင်ပါ" });
  }
  if (isSelf) {
    const current = parsed.data.currentPassword ?? "";
    const ok = current.length > 0 && (await bcrypt.compare(current, buyer.user.passwordHash));
    if (!ok) return res.status(400).json({ error: "လက်ရှိစကားဝှက် မမှန်ပါ" });
  }
  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 10);
  await prisma.user.update({
    where: { id: buyer.user.id },
    data: { passwordHash, tokenVersion: { increment: 1 } },
  });
  await auditFromRequest(req, "UPDATE", "user", buyer.user.id, { password: true, buyerId: buyer.id });
  return res.json({ ok: true });
});

router.patch("/:id", async (req: Request, res: Response) => {
  const parsed = bodySchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const id = String(req.params.id);
  try {
    const existing = await prisma.buyer.findUnique({
      where: { id },
      select: { userId: true, user: { select: { role: true } } },
    });
    if (!existing) return res.status(404).json({ error: "Not found" });
    const blocked = forbiddenBuyer(req, existing);
    if (blocked) return res.status(403).json({ error: blocked });
    const row = await prisma.buyer.update({
      where: { id },
      data: parsed.data,
      include: buyerAccount,
    });
    if (parsed.data.name && existing.userId) {
      await prisma.user.update({
        where: { id: existing.userId },
        data: { name: parsed.data.name },
      });
    }
    await auditFromRequest(req, "UPDATE", "buyer", row.id, { name: row.name });
    return res.json(row);
  } catch {
    return res.status(404).json({ error: "Not found" });
  }
});

router.delete("/:id", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const existing = await prisma.buyer.findUnique({
      where: { id },
      select: { userId: true, user: { select: { role: true } } },
    });
    if (!existing) return res.status(404).json({ error: "Not found" });
    const blocked = forbiddenBuyer(req, existing);
    if (blocked) return res.status(403).json({ error: blocked });
    if (existing.userId && normalizeRole(getAuth(req).role) !== "ADMIN") {
      return res.status(403).json({ error: "Login ချိတ်ထားတဲ့ စာကြောင်းကို မဖျက်နိုင်ပါ" });
    }
    await prisma.buyer.delete({ where: { id } });
    await auditFromRequest(req, "DELETE", "buyer", id, {});
    return res.status(204).send();
  } catch {
    return res.status(400).json({ error: "Cannot delete (may be in use)" });
  }
});

export default router;
