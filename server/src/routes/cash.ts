import { Router } from "express";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AccountingError, removeJournal } from "../lib/accounting.js";
import { createExpenseWithReceipts, inspectReceiptStorage, recoverExpenseReceipt } from "../lib/expenseReceipt.js";
import { cleanupReceiptFiles, isSafeReceiptStoredName, readVerifiedReceipt, receiptFinalDirectory, receiptStagingDirectory } from "../lib/receiptFile.js";
import { dateOnlySchema, parseDateOnly } from "../lib/dates.js";
import { RequestError } from "../lib/http.js";
import { lockKey, prisma } from "../lib/prisma.js";
import { assertNotBankMatched, bankMatchProblem, findBankMatchTarget, lockBankMatch } from "../lib/bankMatch.js";
import { auditFromRequest } from "../lib/auditLog.js";
import { moduleAllows } from "../lib/permissions.js";
import { forbidReadOnlyWrites, getAuth, requireAdmin, requireAuth } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);

const receiptDir = receiptFinalDirectory;

function money(value: Prisma.Decimal | string | number): Prisma.Decimal {
  return new Prisma.Decimal(new Prisma.Decimal(String(value)).toDecimalPlaces(2).toString());
}

function sendError(res: Response, error: unknown, fallback: string) {
  if (error instanceof RequestError || error instanceof AccountingError) {
    return res.status(error.status).json({ error: error.message });
  }
  console.error(error);
  return res.status(400).json({ error: fallback });
}

router.get("/money-accounts", async (req: Request, res: Response) => {
  const rows = await prisma.moneyAccount.findMany({
    orderBy: { name: "asc" },
    include: { account: { select: { id: true, code: true, name: true, systemRole: true } } },
  });
  const balances = await Promise.all(rows.map(async (row) => {
    const sum = await prisma.journalLine.aggregate({
      where: { accountId: row.accountId },
      _sum: { debit: true, credit: true },
    });
    const balance = money(sum._sum.debit ?? 0).sub(money(sum._sum.credit ?? 0));
    const usage = await moneyAccountUsage(row.id);
    return { ...row, balance: balance.toFixed(2), usage };
  }));
  const auth = getAuth(req);
  const admin = auth.role === "ADMIN";
  const canSee = admin || moduleAllows(auth, "sales", false) || moduleAllows(auth, "purchases", false);
  if (!canSee) return res.status(403).json({ error: "ခွင့်မရှိပါ" });
  if (!admin) {
    return res.json(balances.map((row) => ({ id: row.id, name: row.name, kind: row.kind, account: { code: row.account.code } })));
  }
  return res.json(balances);
});

router.use(requireAdmin);
router.use(forbidReadOnlyWrites);

router.post("/money-accounts", async (req: Request, res: Response) => {
  const parsed = z.object({
    name: z.string().trim().min(1).max(120),
    kind: z.enum(["CASH", "BANK"]),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "အကောင့်အမည်နှင့် အမျိုးအစား လိုအပ်သည်" });
  try {
    const created = await prisma.$transaction(async (tx) => {
      await lockKey(tx, "money-account-code");
      const prefix = parsed.data.kind === "BANK" ? 1020 : 1010;
      let code = prefix;
      for (;;) {
        const taken = await tx.account.findUnique({ where: { code: String(code) } });
        if (!taken) break;
        code += 1;
      }
      const account = await tx.account.create({
        data: {
          code: String(code),
          name: parsed.data.name,
          type: "ASSET",
          sortOrder: code,
          description: parsed.data.kind === "BANK" ? "ဘဏ်အကောင့်" : "ငွေသားအကောင့်",
        },
      });
      return tx.moneyAccount.create({
        data: { name: parsed.data.name, kind: parsed.data.kind, accountId: account.id },
      });
    });
    await auditFromRequest(req, "CREATE", "money_account", created.id, { kind: created.kind, name: created.name });
    return res.status(201).json(created);
  } catch (error) {
    return sendError(res, error, "အကောင့် မဖွင့်နိုင်ပါ");
  }
});

async function moneyAccountUsage(id: string) {
  const [sales, purchases, openings, salesReturns, purchaseReturns, expenses, journals, recon] = await Promise.all([
    prisma.salePayment.count({ where: { moneyAccountId: id } }),
    prisma.purchasePayment.count({ where: { moneyAccountId: id } }),
    prisma.openingStockPayment.count({ where: { moneyAccountId: id } }),
    prisma.salesReturn.count({ where: { moneyAccountId: id } }),
    prisma.purchaseReturn.count({ where: { moneyAccountId: id } }),
    prisma.expenseVoucher.count({ where: { moneyAccountId: id } }),
    prisma.moneyAccount.findUnique({ where: { id }, select: { accountId: true } }).then(async (row) =>
      row ? prisma.journalLine.count({ where: { accountId: row.accountId } }) : 0,
    ),
    prisma.bankReconciliation.count({ where: { moneyAccountId: id } }),
  ]);
  return sales + purchases + openings + salesReturns + purchaseReturns + expenses + journals + recon;
}

router.patch("/money-accounts/:id", async (req: Request, res: Response) => {
  const parsed = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    kind: z.enum(["CASH", "BANK"]).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "အကောင့်အချက်အလက် မမှန်ပါ" });
  const existing = await prisma.moneyAccount.findUnique({ where: { id: String(req.params.id) } });
  if (!existing) return res.status(404).json({ error: "အကောင့် မတွေ့ပါ" });
  try {
    if (parsed.data.kind && parsed.data.kind !== existing.kind) {
      const used = await moneyAccountUsage(existing.id);
      if (used > 0) return res.status(409).json({ error: "ပမာဏ သို့မဟုတ် ဆက်စပ်စာရင်း ရှိနေသဖြင့် အမျိုးအစား ပြောင်း၍မရပါ" });
    }
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.moneyAccount.update({
        where: { id: existing.id },
        data: {
          ...(parsed.data.name ? { name: parsed.data.name } : {}),
          ...(parsed.data.kind ? { kind: parsed.data.kind } : {}),
        },
      });
      if (parsed.data.name) {
        await tx.account.update({ where: { id: existing.accountId }, data: { name: parsed.data.name } });
      }
      return row;
    });
    await auditFromRequest(req, "UPDATE", "money_account", updated.id, { name: updated.name, kind: updated.kind });
    return res.json(updated);
  } catch (error) {
    return sendError(res, error, "အကောင့် မပြင်နိုင်ပါ");
  }
});

router.delete("/money-accounts/:id", async (req: Request, res: Response) => {
  const existing = await prisma.moneyAccount.findUnique({
    where: { id: String(req.params.id) },
    include: { account: { select: { systemRole: true } } },
  });
  if (!existing) return res.status(404).json({ error: "အကောင့် မတွေ့ပါ" });
  if (existing.account.systemRole === "CASH") {
    return res.status(409).json({ error: "ပင်မငွေသားအကောင့်ကို ဖျက်၍မရပါ" });
  }
  const used = await moneyAccountUsage(existing.id);
  if (used > 0) return res.status(409).json({ error: "ပမာဏ သို့မဟုတ် ဆက်စပ်စာရင်း ရှိနေသဖြင့် ဖျက်၍မရပါ" });
  await prisma.$transaction(async (tx) => {
    await tx.moneyAccount.delete({ where: { id: existing.id } });
    await tx.account.delete({ where: { id: existing.accountId } });
  });
  await auditFromRequest(req, "DELETE", "money_account", existing.id, { name: existing.name });
  return res.json({ ok: true });
});

router.get("/expenses", async (_req: Request, res: Response) => {
  const rows = await prisma.expenseVoucher.findMany({
    orderBy: [{ expenseDate: "desc" }, { sequence: "desc" }],
    include: {
      account: { select: { id: true, code: true, name: true } },
      moneyAccount: { select: { id: true, name: true, kind: true } },
      receipts: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true, status: true } },
    },
  });
  return res.json(rows);
});

router.post("/expenses", async (req: Request, res: Response) => {
  const parsed = z.object({
    expenseDate: dateOnlySchema,
    accountId: z.string().min(1),
    moneyAccountId: z.string().min(1),
    amount: z.union([z.number().positive(), z.string()]),
    method: z.string().max(40).optional().nullable(),
    note: z.string().max(500).optional().nullable(),
    reference: z.string().max(80).optional().nullable(),
    receipts: z.array(z.object({
      fileName: z.string().min(1).max(180),
      mimeType: z.string().min(1).max(80),
      dataBase64: z.string().min(1),
    })).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "အသုံးစရိတ်အချက်အလက် မပြည့်ပါ" });
  try {
    const created = await createExpenseWithReceipts(req, parsed.data);
    return res.status(201).json(created);
  } catch (error) {
    return sendError(res, error, "အသုံးစရိတ် မသိမ်းနိုင်ပါ");
  }
});

router.delete("/expenses/:id", async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const existing = await prisma.expenseVoucher.findUnique({
    where: { id },
    include: { receipts: true },
  });
  if (!existing) return res.status(404).json({ error: "မတွေ့ပါ" });
  const storedNames = existing.receipts.map((receipt) => receipt.storedName).filter(isSafeReceiptStoredName);
  try {
    await prisma.$transaction(async (tx) => {
      await assertNotBankMatched(tx, "EXPENSE", [id]);
      await removeJournal("EXPENSE", id, tx);
      await tx.expenseVoucher.delete({ where: { id } });
      await auditFromRequest(req, "DELETE", "expense", id, {
        amount: existing.amount.toString(),
        receipts: storedNames.length,
      }, tx);
    });
  } catch (error) {
    return sendError(res, error, "အသုံးစရိတ် မဖျက်နိုင်ပါ");
  }
  await cleanupReceiptFiles(receiptDir, storedNames);
  await cleanupReceiptFiles(receiptStagingDirectory, storedNames);
  return res.json({ ok: true });
});

router.get("/expenses/:id/receipts/:receiptId", async (req: Request, res: Response) => {
  try {
    const receipt = await prisma.expenseReceipt.findFirst({
      where: { id: String(req.params.receiptId), expenseId: String(req.params.id) },
      select: { originalName: true, storedName: true, mimeType: true, sizeBytes: true, sha256: true, status: true },
    });
    if (!receipt || !isSafeReceiptStoredName(receipt.storedName)) return res.status(404).json({ error: "မတွေ့ပါ" });
    if (receipt.status !== "READY") return res.status(409).json({ error: "ပြေစာ မပြီးသေးပါ" });
    if (receipt.sha256) await readVerifiedReceipt(receiptDir, receipt.storedName, receipt.sha256, receipt.sizeBytes);
    const bytes = await readFile(path.join(receiptDir, receipt.storedName));
    res.setHeader("Content-Type", receipt.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(receipt.originalName)}`);
    return res.send(bytes);
  } catch (error) {
    if (error instanceof RequestError) return sendError(res, error, "ပြေစာ မဖွင့်နိုင်ပါ");
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "ENOENT") return res.status(404).json({ error: "ပြေစာဖိုင် မတွေ့ပါ" });
    console.error(error);
    return res.status(400).json({ error: "ပြေစာ မဖွင့်နိုင်ပါ" });
  }
});

router.get("/receipt-recovery", async (_req: Request, res: Response) => {
  try {
    return res.json(await inspectReceiptStorage());
  } catch (error) {
    return sendError(res, error, "ပြေစာ စစ်ဆေးချက် မဖွင့်နိုင်ပါ");
  }
});

router.post("/receipt-recovery/:id", async (req: Request, res: Response) => {
  const parsed = z.object({ confirm: z.literal("RECOVER") }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Recovery လုပ်ရန် confirm: \"RECOVER\" လိုအပ်သည်။ Preview ကို အရင်ကြည့်ပါ။" });
  try {
    const result = await recoverExpenseReceipt(String(req.params.id), getAuth(req).sub);
    if (result.action === "checksum-mismatch") return res.status(409).json({ error: "ပြေစာ checksum မကိုက်ပါ", ...result });
    return res.json(result);
  } catch (error) {
    return sendError(res, error, "ပြေစာ ပြန်မတင်နိုင်ပါ");
  }
});

router.get("/reconciliations/:id", async (req: Request, res: Response) => {
  const row = await prisma.bankReconciliation.findUnique({
    where: { id: String(req.params.id) },
    include: { lines: { orderBy: { lineDate: "asc" } }, moneyAccount: true },
  });
  if (!row) return res.status(404).json({ error: "မတွေ့ပါ" });
  const book = await bookLines(row.moneyAccountId, row.moneyAccount.accountId, row.periodStart, row.periodEnd);
  const matched = new Set(row.lines.filter((line) => line.matchedId).map((line) => `${line.matchedType}:${line.matchedId}`));
  const unmatchedBook = book.filter((entry) => !matched.has(`${entry.type}:${entry.id}`));
  const unmatchedStatement = row.lines.filter((line) => !line.matchedId);
  const statementNet = row.lines.reduce((sum, line) => sum.add(line.direction === "IN" ? line.amount : line.amount.neg()), new Prisma.Decimal(0));
  const expectedClosing = money(row.openingBalance).add(money(statementNet));
  return res.json({
    ...row,
    book,
    unmatchedBook,
    unmatchedStatement,
    statementNet: money(statementNet).toFixed(2),
    expectedClosing: expectedClosing.toFixed(2),
    footingDifference: money(row.closingBalance).sub(expectedClosing).toFixed(2),
    unmatchedDifference: money(netOf(unmatchedStatement.map((line) => ({ direction: line.direction, amount: line.amount })))).sub(netOf(unmatchedBook)).toFixed(2),
  });
});

router.post("/reconciliations", async (req: Request, res: Response) => {
  const parsed = z.object({
    moneyAccountId: z.string().min(1),
    periodStart: dateOnlySchema,
    periodEnd: dateOnlySchema,
    openingBalance: z.union([z.number(), z.string()]),
    closingBalance: z.union([z.number(), z.string()]),
    note: z.string().max(500).optional().nullable(),
    lines: z.array(z.object({
      lineDate: dateOnlySchema,
      direction: z.enum(["IN", "OUT"]),
      amount: z.union([z.number().positive(), z.string()]),
      description: z.string().trim().min(1).max(300),
      reference: z.string().max(80).optional().nullable(),
    })).default([]),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "ဘဏ်စာရင်းညှိအချက်အလက် မပြည့်ပါ" });
  const created = await prisma.bankReconciliation.create({
    data: {
      moneyAccountId: parsed.data.moneyAccountId,
      periodStart: parseDateOnly(parsed.data.periodStart),
      periodEnd: parseDateOnly(parsed.data.periodEnd),
      openingBalance: money(parsed.data.openingBalance),
      closingBalance: money(parsed.data.closingBalance),
      note: parsed.data.note?.trim() || null,
      createdById: getAuth(req).sub,
      lines: {
        create: parsed.data.lines.map((line) => ({
          lineDate: parseDateOnly(line.lineDate),
          direction: line.direction,
          amount: money(line.amount),
          description: line.description,
          reference: line.reference?.trim() || null,
        })),
      },
    },
    include: { lines: true },
  });
  await auditFromRequest(req, "CREATE", "bank_reconciliation", created.id, { moneyAccountId: created.moneyAccountId });
  return res.status(201).json(created);
});

router.post("/reconciliations/:id/match", async (req: Request, res: Response) => {
  const parsed = z.object({
    lineId: z.string().min(1),
    matchedType: z.enum(["EXPENSE", "SALE_PAYMENT", "PURCHASE_PAYMENT", "OPENING_STOCK_PAYMENT", "SALES_RETURN", "PURCHASE_RETURN", "JOURNAL"]).nullable(),
    matchedId: z.string().nullable(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "တွဲရန်အချက်အလက် မပြည့်ပါ" });
  const { matchedType, matchedId } = parsed.data;
  if ((matchedType == null) !== (matchedId == null)) {
    return res.status(400).json({ error: "တွဲရန်အမျိုးအစားနှင့် အိုင်ဒီ နှစ်ခုလုံး လိုအပ်သည်" });
  }
  try {
    const updated = await prisma.$transaction(async (tx) => {
      if (matchedType && matchedId) await lockBankMatch(tx, matchedType, matchedId);
      const line = await tx.bankStatementLine.findFirst({
        where: { id: parsed.data.lineId, reconciliationId: String(req.params.id) },
        include: { reconciliation: { select: { moneyAccountId: true } } },
      });
      if (!line) throw new RequestError(404, "စာရင်းလိုင်း မတွေ့ပါ");
      if (matchedType && matchedId) {
        const target = await findBankMatchTarget(tx, matchedType, matchedId, line.reconciliation.moneyAccountId);
        if (!target) throw new RequestError(400, "တွဲရန်စာရင်း မတွေ့ပါ");
        const problem = bankMatchProblem(
          { moneyAccountId: line.reconciliation.moneyAccountId, direction: line.direction, amount: line.amount },
          target,
        );
        if (problem) throw new RequestError(400, problem);
        const taken = await tx.bankStatementLine.findFirst({
          // A transfer journal is matched once in each of its two money accounts.
          where: {
            matchedType,
            matchedId,
            id: { not: line.id },
            ...(matchedType === "JOURNAL" ? { reconciliation: { moneyAccountId: line.reconciliation.moneyAccountId } } : {}),
          },
          select: { id: true },
        });
        if (taken) throw new RequestError(409, "ဤစာရင်းကို တခြားဘဏ်လိုင်းနှင့် တွဲပြီးသား ဖြစ်သည်");
      }
      return tx.bankStatementLine.update({ where: { id: line.id }, data: { matchedType, matchedId } });
    });
    await auditFromRequest(req, "UPDATE", "bank_reconciliation", String(req.params.id), {
    lineId: updated.id,
    matchedType,
    matchedId,
  });
    return res.json(updated);
  } catch (error) {
    return sendError(res, error, "မကိုက်ညှိနိုင်ပါ");
  }
});

/** Matched statement lines, so a wrong match can be undone before deleting the record. */
router.get("/matched-lines", async (_req: Request, res: Response) => {
  const lines = await prisma.bankStatementLine.findMany({
    where: { matchedId: { not: null } },
    orderBy: [{ lineDate: "desc" }, { id: "desc" }],
    take: 200,
    include: { reconciliation: { select: { moneyAccount: { select: { name: true } } } } },
  });
  return res.json({ lines });
});

function netOf(rows: Array<{ direction: string; amount: Prisma.Decimal | string }>): Prisma.Decimal {
  return rows.reduce((sum, row) => sum.add(row.direction === "IN" ? money(row.amount) : money(row.amount).neg()), new Prisma.Decimal(0));
}

async function bookLines(moneyAccountId: string, accountId: string, from: Date, to: Date) {
  const [expenses, salePayments, purchasePayments, openingPayments, salesReturns, purchaseReturns, journals] = await Promise.all([
    prisma.expenseVoucher.findMany({ where: { moneyAccountId, expenseDate: { gte: from, lte: to } } }),
    prisma.salePayment.findMany({
      where: {
        paymentDate: { gte: from, lte: to },
        moneyAccountId,
      },
    }),
    prisma.purchasePayment.findMany({
      where: {
        paymentDate: { gte: from, lte: to },
        moneyAccountId,
      },
    }),
    prisma.openingStockPayment.findMany({
      where: {
        paymentDate: { gte: from, lte: to },
        moneyAccountId,
      },
    }),
    prisma.salesReturn.findMany({
      where: {
        OR: [{ refundDate: { gte: from, lte: to } }, { refundDate: null, returnDate: { gte: from, lte: to } }],
        refundAmount: { gt: 0 },
        moneyAccountId,
      },
    }),
    prisma.purchaseReturn.findMany({
      where: {
        OR: [{ refundDate: { gte: from, lte: to } }, { refundDate: null, returnDate: { gte: from, lte: to } }],
        refundAmount: { gt: 0 },
        moneyAccountId,
      },
    }),
    prisma.journalEntry.findMany({
      where: { sourceType: "MANUAL", entryDate: { gte: from, lte: to }, lines: { some: { accountId } } },
      include: { lines: { where: { accountId } } },
    }),
  ]);
  return [
    ...expenses.map((row) => ({ id: row.id, type: "EXPENSE", direction: "OUT", date: row.expenseDate, amount: row.amount, description: row.note || "အသုံးစရိတ်", reference: row.reference })),
    ...salePayments.map((row) => ({ id: row.id, type: "SALE_PAYMENT", direction: "IN", date: row.paymentDate, amount: row.amount, description: "အရောင်းငွေလက်ခံ", reference: row.note })),
    ...purchasePayments.map((row) => ({ id: row.id, type: "PURCHASE_PAYMENT", direction: "OUT", date: row.paymentDate, amount: row.amount, description: "အဝယ်ငွေပေး", reference: row.note })),
    ...openingPayments.map((row) => ({ id: row.id, type: "OPENING_STOCK_PAYMENT", direction: "OUT", date: row.paymentDate, amount: row.amount, description: "အဖွင့်ပေးရန်ရှင်း", reference: row.note })),
    ...salesReturns.map((row) => ({ id: row.id, type: "SALES_RETURN", direction: "OUT", date: row.refundDate ?? row.returnDate, amount: row.refundAmount, description: "အရောင်းပြန်ငွေ", reference: row.reason })),
    ...purchaseReturns.map((row) => ({ id: row.id, type: "PURCHASE_RETURN", direction: "IN", date: row.refundDate ?? row.returnDate, amount: row.refundAmount, description: "အဝယ်ပြန်ငွေ", reference: row.reason })),
    ...journals.flatMap((entry) => {
      const net = entry.lines.reduce((sum, line) => sum.add(line.debit).sub(line.credit), new Prisma.Decimal(0));
      if (net.eq(0)) return [];
      return [{ id: entry.id, type: "JOURNAL", direction: net.gt(0) ? "IN" : "OUT", date: entry.entryDate, amount: net.abs(), description: entry.memo, reference: `JV ${entry.number}` }];
    }),
  ];
}

export default router;
