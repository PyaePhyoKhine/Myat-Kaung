import { Router } from "express";
import { z } from "zod";
import { integerNumber } from "../lib/zod3Compatibility.js";
import { prisma } from "../lib/prisma.js";
import { auditFromRequest } from "../lib/auditLog.js";
import { requireAdmin, requireAuth } from "../middleware/auth.js";
import {
  DEFAULT_DATE_MODES,
  DEFAULT_SETTLEMENTS,
  NEGATIVE_STOCK_MODES,
  defaultVoucherDate,
  shopSettingsView,
} from "../lib/shopSettings.js";
import { getAuth } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);

router.get("/", async (req: Request, res: Response) => {
  const row = await prisma.shopSetting.findUnique({ where: { id: "shop" } });
  const view = shopSettingsView(row);
  const auth = getAuth(req);
  const suggestedDate = await defaultVoucherDate(auth.sub);
  return res.json({ ...view, suggestedDate });
});

router.patch("/", requireAdmin, async (req: Request, res: Response) => {
  const parsed = z.object({
    overdueAfterDays: integerNumber().positive().max(3650).nullable().optional(),
    requireExpenseReceipt: z.boolean().optional(),
    negativeStockMode: z.enum(NEGATIVE_STOCK_MODES).optional(),
    defaultDateMode: z.enum(DEFAULT_DATE_MODES).optional(),
    defaultSettlement: z.enum(DEFAULT_SETTLEMENTS).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "ဆိုင်သတ်မှတ်ချက် မမှန်ပါ။" });
  const row = await prisma.shopSetting.upsert({
    where: { id: "shop" },
    create: {
      id: "shop",
      overdueAfterDays: parsed.data.overdueAfterDays ?? null,
      requireExpenseReceipt: parsed.data.requireExpenseReceipt ?? false,
      negativeStockMode: parsed.data.negativeStockMode ?? "BLOCK",
      defaultDateMode: parsed.data.defaultDateMode ?? "TODAY",
      defaultSettlement: parsed.data.defaultSettlement ?? "FULL_CREDIT",
    },
    update: {
      ...(parsed.data.overdueAfterDays !== undefined ? { overdueAfterDays: parsed.data.overdueAfterDays } : {}),
      ...(parsed.data.requireExpenseReceipt !== undefined ? { requireExpenseReceipt: parsed.data.requireExpenseReceipt } : {}),
      ...(parsed.data.negativeStockMode !== undefined ? { negativeStockMode: parsed.data.negativeStockMode } : {}),
      ...(parsed.data.defaultDateMode !== undefined ? { defaultDateMode: parsed.data.defaultDateMode } : {}),
      ...(parsed.data.defaultSettlement !== undefined ? { defaultSettlement: parsed.data.defaultSettlement } : {}),
    },
  });
  const view = shopSettingsView(row);
  await auditFromRequest(req, "UPDATE", "shop_setting", "shop", view);
  return res.json(view);
});

export default router;
