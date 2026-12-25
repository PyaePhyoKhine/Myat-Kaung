import { Router } from "express";
import { z } from "zod";
import { backupStatus, createBackup, listBackups, restoreBackup } from "../lib/backup.js";
import { auditFromRequest } from "../lib/auditLog.js";
import { requireAdmin, requireAuth } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);
router.use(requireAdmin);

router.get("/status", async (_req: Request, res: Response) => {
  return res.json(await backupStatus());
});

router.get("/", async (_req: Request, res: Response) => {
  return res.json({ files: await listBackups(), ...(await backupStatus()) });
});

router.post("/", async (req: Request, res: Response) => {
  const parsed = z.object({ confirm: z.literal(true) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Backup လုပ်ရန် confirm: true လိုသည်။" });
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return res.status(500).json({ error: "DATABASE_URL မရှိပါ။" });
  try {
    const created = await createBackup(databaseUrl);
    await auditFromRequest(req, "CREATE", "database_backup", created.file, { file: created.file });
    return res.status(201).json(created);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Backup မအောင်ပါ";
    return res.status(503).json({ error: message });
  }
});

router.post("/restore", async (req: Request, res: Response) => {
  const parsed = z.object({ confirm: z.literal("RESTORE"), file: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Restore လုပ်ရန် confirm ကို RESTORE လို့ ရိုက်ပြီး ဖိုင်အမည် ထည့်ပါ။" });
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return res.status(500).json({ error: "DATABASE_URL မရှိပါ။" });
  try {
    await restoreBackup(databaseUrl, parsed.data.file);
    await auditFromRequest(req, "UPDATE", "database_restore", parsed.data.file, { file: parsed.data.file });
    return res.json({ ok: true, file: parsed.data.file });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Restore မအောင်ပါ";
    return res.status(400).json({ error: message });
  }
});

export default router;
