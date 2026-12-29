import { Router } from "express";
import { z } from "zod";
import {
  AccountingError,
  balanceSheet,
  createAccount,
  createManualJournal,
  deleteAccount,
  deleteManualJournal,
  generalLedger,
  getJournal,
  listAccounts,
  listJournal,
  previewOperationalJournals,
  profitAndLoss,
  resyncOperationalJournalsGuarded,
  trialBalance,
  updateAccount,
  updateManualJournal,
  type SyncPreview,
} from "../lib/accounting.js";
import { auditFromRequest } from "../lib/auditLog.js";
import { safeBackupFileName, verifyBackupForSync } from "../lib/backup.js";
import { dateOnlySchema } from "../lib/dates.js";
import { unwrapCause, RequestError } from "../lib/http.js";
import { connectedDatabaseUrl } from "../lib/prisma.js";
import { claimSyncConfirmation, issueSyncConfirmation } from "../lib/syncConfirmation.js";
import { getAuth, forbidReadOnlyWrites, requireAdmin, requireAuth } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);
router.use(requireAdmin);
router.use(forbidReadOnlyWrites);

const accountBody = z.object({
  code: z.string().min(1).max(20),
  name: z.string().min(1).max(120),
  type: z.enum(["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"]),
  description: z.string().max(300).nullable().optional(),
});

const accountPatch = accountBody.partial().extend({
  active: z.boolean().optional(),
});

const journalLine = z.object({
  accountId: z.string().min(1),
  debit: z.union([z.number(), z.string()]).optional(),
  credit: z.union([z.number(), z.string()]).optional(),
  memo: z.string().max(300).nullable().optional(),
});

const journalBody = z.object({
  entryDate: dateOnlySchema,
  memo: z.string().min(1).max(500),
  lines: z.array(journalLine).min(2).max(40),
});

function accountingError(error: unknown): AccountingError | null {
  const unwrapped = unwrapCause(error);
  return unwrapped instanceof AccountingError ? (unwrapped as AccountingError) : null;
}

function sendError(res: Response, error: unknown) {
  if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
  const unwrapped = unwrapCause(error);
  if (unwrapped) return res.status(unwrapped.status).json({ error: unwrapped.message });
  console.error(error);
  return res.status(500).json({ error: "Internal server error" });
}

function routeId(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

router.get("/accounts", async (_req: Request, res: Response) => {
  try {
    return res.json(await listAccounts());
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/accounts", async (req: Request, res: Response) => {
  const parsed = accountBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const created = await createAccount(parsed.data);
    await auditFromRequest(req, "CREATE", "account", created.id, { code: created.code });
    return res.status(201).json(created);
  } catch (error) {
    return sendError(res, error);
  }
});

router.patch("/accounts/:id", async (req: Request, res: Response) => {
  const parsed = accountPatch.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const updated = await updateAccount(routeId(req.params.id), parsed.data);
    await auditFromRequest(req, "UPDATE", "account", updated.id, {});
    return res.json(updated);
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete("/accounts/:id", async (req: Request, res: Response) => {
  try {
    const id = routeId(req.params.id);
    await deleteAccount(id);
    await auditFromRequest(req, "DELETE", "account", id, {});
    return res.status(204).send();
  } catch (error) {
    return sendError(res, error);
  }
});

const syncBody = z.object({
  confirm: z.literal("SYNC"),
  confirmationId: z.string().min(8).max(80),
  backupFile: z.string().min(1).max(80),
});

function backupReference(fileName: string): string {
  return safeBackupFileName(fileName) ?? "rejected-name";
}

function publicReason(error: unknown): string {
  const accounted = accountingError(error);
  const message = accounted?.message ?? (error instanceof Error ? error.message : "Sync မအောင်ပါ");
  if (/postgres(ql)?:\/\//i.test(message) || /password/i.test(message)) return "Sync မအောင်ပါ";
  return message.slice(0, 300);
}

function previewDetails(preview: SyncPreview) {
  return {
    fifoLayersDeleted: preview.fifoLayersDeleted,
    fifoLayersRecreated: preview.fifoLayersRecreated,
    journalsCreated: preview.journalsCreated,
    journalsModified: preview.journalsModified,
    journalsDeleted: preview.journalsDeleted,
    purchaseReturnsAffected: preview.purchaseReturnsAffected,
    historicalPurchaseReturnsRewritten: preview.historicalPurchaseReturnsRewritten,
    inconsistencies: preview.inconsistencies,
  };
}

router.post("/sync/preview", async (req: Request, res: Response) => {
  try {
    const preview = await previewOperationalJournals();
    if (!preview.executable) return res.json({ ok: false, preview, confirmation: null });
    const confirmation = issueSyncConfirmation(getAuth(req).sub, preview);
    return res.json({ ok: true, preview, confirmation });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/sync", async (req: Request, res: Response) => {
  const parsed = syncBody.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: "Sync ကို အတည်ပြုချက်မပါဘဲ မလုပ်ပါ။ preview၊ confirmationId၊ confirm: \"SYNC\" နှင့် စစ်ပြီးသော backup ဖိုင်လိုအပ်သည်။",
    });
  }
  const auth = getAuth(req);
  const claimed = claimSyncConfirmation(parsed.data.confirmationId, auth.sub);
  if (!claimed.ok) {
    await auditFromRequest(req, "UPDATE", "accounting_sync", parsed.data.confirmationId, {
      result: "rejected",
      reason: claimed.error,
      confirm: "SYNC",
      adminUserId: auth.sub,
      backupFile: backupReference(parsed.data.backupFile),
      executedAt: new Date().toISOString(),
    });
    return res.status(409).json({ error: claimed.error });
  }
  let backup: { file: string; createdAt: string; database: string };
  try {
    backup = await verifyBackupForSync(connectedDatabaseUrl(), parsed.data.backupFile);
  } catch (error) {
    const reason = publicReason(error);
    await auditFromRequest(req, "UPDATE", "accounting_sync", parsed.data.confirmationId, {
      result: "rejected",
      reason,
      confirm: "SYNC",
      adminUserId: auth.sub,
      backupFile: backupReference(parsed.data.backupFile),
      preview: previewDetails(claimed.preview),
      executedAt: new Date().toISOString(),
    });
    return res.status(400).json({ error: reason });
  }
  try {
    const result = await resyncOperationalJournalsGuarded(claimed.fingerprint, async (tx) => {
      await auditFromRequest(req, "UPDATE", "accounting_sync", parsed.data.confirmationId, {
        result: "ok",
        confirm: "SYNC",
        adminUserId: auth.sub,
        backupFile: backup.file,
        backupCreatedAt: backup.createdAt,
        database: backup.database,
        preview: previewDetails(claimed.preview),
        executedAt: new Date().toISOString(),
      }, tx);
    });
    return res.json({ ok: true, ...result });
  } catch (error) {
    const accounted = accountingError(error);
    await auditFromRequest(req, "UPDATE", "accounting_sync", parsed.data.confirmationId, {
      result: "failed",
      reason: publicReason(error),
      confirm: "SYNC",
      adminUserId: auth.sub,
      backupFile: backup.file,
      backupCreatedAt: backup.createdAt,
      database: backup.database,
      preview: previewDetails(claimed.preview),
      executedAt: new Date().toISOString(),
    });
    if (accounted?.status === 409) return res.status(409).json({ error: accounted.message });
    return sendError(res, error);
  }
});

router.get("/journal", async (req: Request, res: Response) => {
  const parsed = z
    .object({ from: dateOnlySchema.optional(), to: dateOnlySchema.optional() })
    .safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    return res.json(await listJournal(parsed.data.from, parsed.data.to));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/journal/:id", async (req: Request, res: Response) => {
  try {
    return res.json(await getJournal(routeId(req.params.id)));
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/journal", async (req: Request, res: Response) => {
  const parsed = journalBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const created = await createManualJournal(parsed.data);
    await auditFromRequest(req, "CREATE", "journal_entry", created.id, { reference: created.reference });
    return res.status(201).json(created);
  } catch (error) {
    return sendError(res, error);
  }
});

router.patch("/journal/:id", async (req: Request, res: Response) => {
  const parsed = journalBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const updated = await updateManualJournal(routeId(req.params.id), parsed.data);
    await auditFromRequest(req, "UPDATE", "journal_entry", updated.id, {});
    return res.json(updated);
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete("/journal/:id", async (req: Request, res: Response) => {
  try {
    const id = routeId(req.params.id);
    await deleteManualJournal(id);
    await auditFromRequest(req, "DELETE", "journal_entry", id, {});
    return res.status(204).send();
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/ledger", async (req: Request, res: Response) => {
  const parsed = z
    .object({
      accountId: z.string().min(1),
      from: dateOnlySchema.optional(),
      to: dateOnlySchema.optional(),
    })
    .safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    return res.json(await generalLedger(parsed.data.accountId, parsed.data.from, parsed.data.to));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/trial-balance", async (req: Request, res: Response) => {
  const parsed = z.object({ asOf: dateOnlySchema }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    return res.json(await trialBalance(parsed.data.asOf));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/profit-loss", async (req: Request, res: Response) => {
  const parsed = z.object({ from: dateOnlySchema, to: dateOnlySchema }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    return res.json(await profitAndLoss(parsed.data.from, parsed.data.to));
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/balance-sheet", async (req: Request, res: Response) => {
  const parsed = z.object({ asOf: dateOnlySchema }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    return res.json(await balanceSheet(parsed.data.asOf));
  } catch (error) {
    return sendError(res, error);
  }
});

export default router;
