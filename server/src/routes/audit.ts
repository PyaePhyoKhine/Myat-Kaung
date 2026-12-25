import { Router } from "express";
import { z } from "zod";
import { coercedIntegerNumber } from "../lib/zod3Compatibility.js";
import { prisma } from "../lib/prisma.js";
import { requireAdmin, requireAuth } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);
router.use(requireAdmin);

router.get("/", async (req: Request, res: Response) => {
  const q = z
    .object({
      from: z.string().optional(),
      to: z.string().optional(),
      userId: z.string().optional(),
      take: coercedIntegerNumber().positive().max(500).optional(),
    })
    .safeParse(req.query);
  if (!q.success) {
    return res.status(400).json({ error: q.error.flatten() });
  }
  const where: {
    createdAt?: { gte?: Date; lte?: Date };
    userId?: string;
  } = {};
  if (q.data.userId) where.userId = q.data.userId;
  if (q.data.from || q.data.to) {
    where.createdAt = {};
    if (q.data.from) where.createdAt.gte = new Date(q.data.from);
    if (q.data.to) {
      const t = new Date(q.data.to);
      t.setUTCHours(23, 59, 59, 999);
      where.createdAt.lte = t;
    }
  }
  const rows = await prisma.auditLog.findMany({
    where,
    include: { user: { select: { id: true, email: true, name: true } } },
    orderBy: { createdAt: "desc" },
    take: q.data.take ?? 200,
  });
  return res.json(rows);
});

export default router;
