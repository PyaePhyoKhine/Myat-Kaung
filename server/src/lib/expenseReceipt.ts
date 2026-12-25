import type { Request } from "express";
import { readdir, readFile } from "node:fs/promises";
import { syncExpenseJournal } from "./accounting.js";
import { auditFromRequest } from "./auditLog.js";
import { parseDateOnly } from "./dates.js";
import { RequestError } from "./http.js";
import { parseExpenseAmount } from "./moneyAmount.js";
import { getAuth } from "../middleware/auth.js";
import { lockKey, prisma, type Db } from "./prisma.js";
import {
  checkReceiptFile,
  containedReceiptPath,
  isSafeReceiptStoredName,
  prepareReceipt,
  publishStagedReceipt,
  readVerifiedReceipt,
  receiptFinalDirectory,
  receiptStagingDirectory,
  sha256Hex,
  stagePreparedReceipt,
  type ReceiptFileCheck,
  type ReceiptInput,
} from "./receiptFile.js";

export type ReceiptCrashPoint =
  | "after-stage"
  | "before-commit"
  | "after-commit"
  | "before-rename"
  | "after-rename"
  | "before-ready";

export class ReceiptCrash extends Error {
  readonly point: ReceiptCrashPoint;
  constructor(point: ReceiptCrashPoint) {
    super(`receipt crash ${point}`);
    this.name = "ReceiptCrash";
    this.point = point;
  }
}

export type ExpenseReceiptInput = {
  expenseDate: string;
  accountId: string;
  moneyAccountId: string;
  amount: string | number;
  method?: string | null;
  note?: string | null;
  reference?: string | null;
  receipts?: ReceiptInput[];
};

type StorageDirs = { stagingDir?: string; finalDir?: string };

function dirs(options?: StorageDirs) {
  return {
    stagingDir: options?.stagingDir ?? receiptStagingDirectory,
    finalDir: options?.finalDir ?? receiptFinalDirectory,
  };
}

export async function createExpenseWithReceipts(
  req: Request,
  input: ExpenseReceiptInput,
  options?: StorageDirs & { crashAt?: ReceiptCrashPoint },
) {
  const storage = dirs(options);
  const crash = (point: ReceiptCrashPoint) => {
    if (options?.crashAt === point) throw new ReceiptCrash(point);
  };
  const amount = parseExpenseAmount(input.amount);
  const [account, moneyAccount, setting] = await Promise.all([
    prisma.account.findUnique({ where: { id: input.accountId } }),
    prisma.moneyAccount.findUnique({ where: { id: input.moneyAccountId } }),
    prisma.shopSetting.findUnique({ where: { id: "shop" } }),
  ]);
  if (!account || account.type !== "EXPENSE" || account.systemRole === "COGS" || account.systemRole === "INVENTORY_LOSS" || account.systemRole === "PURCHASES" || account.systemRole === "PURCHASE_RETURN_VARIANCE") {
    throw new RequestError(400, "လုပ်ငန်းအသုံးစရိတ်စာရင်းကို ရွေးပါ");
  }
  if (!moneyAccount || !moneyAccount.active) throw new RequestError(400, "ငွေသား သို့မဟုတ် ဘဏ်အကောင့်ကို ရွေးပါ");
  const uploads = input.receipts ?? [];
  if (setting?.requireExpenseReceipt && uploads.length === 0) {
    throw new RequestError(400, "ပြေစာပူးတွဲရန် သတ်မှတ်ထားသည်");
  }
  const prepared = uploads.map((receipt) => prepareReceipt(receipt));
  const staged: Awaited<ReturnType<typeof stagePreparedReceipt>>[] = [];
  for (const file of prepared) staged.push(await stagePreparedReceipt(file, storage.stagingDir));
  crash("after-stage");
  const authId = getAuth(req).sub;
  const created = await prisma.$transaction(async (tx) => {
    await lockKey(tx, `expense-seq:${input.expenseDate}`);
    const last = await tx.expenseVoucher.findFirst({
      where: { expenseDate: parseDateOnly(input.expenseDate) },
      orderBy: { sequence: "desc" },
      select: { sequence: true },
    });
    const row = await tx.expenseVoucher.create({
      data: {
        expenseDate: parseDateOnly(input.expenseDate),
        sequence: (last?.sequence ?? 0) + 1,
        accountId: account.id,
        moneyAccountId: moneyAccount.id,
        amount,
        method: input.method?.trim() || null,
        note: input.note?.trim() || null,
        reference: input.reference?.trim() || null,
        createdById: authId,
        updatedById: authId,
      },
    });
    const posted = await syncExpenseJournal(row.id, tx);
    if (!posted) throw new RequestError(400, "လုပ်ငန်းအသုံးစရိတ်စာရင်းကို ရွေးပါ");
    const receipts = [];
    for (const file of staged) {
      receipts.push(await tx.expenseReceipt.create({
        data: {
          expenseId: row.id,
          originalName: file.originalName,
          storedName: file.storedName,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          sha256: file.sha256,
          status: "PENDING",
        },
      }));
    }
    await auditFromRequest(req, "CREATE", "expense", row.id, { amount: amount.toString(), account: account.code, receipts: receipts.length }, tx);
    crash("before-commit");
    return { row, receipts };
  });
  crash("after-commit");
  for (const receipt of created.receipts) {
    try {
      crash("before-rename");
      const final = await checkReceiptFile(storage.finalDir, receipt.storedName, receipt.sha256, receipt.sizeBytes);
      if (final !== "match") {
        const staging = await checkReceiptFile(storage.stagingDir, receipt.storedName, receipt.sha256, receipt.sizeBytes);
        if (staging !== "match" || !receipt.sha256) throw new RequestError(409, "ပြေစာ checksum မကိုက်ပါ");
        await publishStagedReceipt(storage.stagingDir, storage.finalDir, receipt.storedName);
      }
      crash("after-rename");
      if (receipt.sha256) await readVerifiedReceipt(storage.finalDir, receipt.storedName, receipt.sha256, receipt.sizeBytes);
      crash("before-ready");
      await prisma.expenseReceipt.update({ where: { id: receipt.id }, data: { status: "READY" } });
    } catch (error) {
      if (error instanceof ReceiptCrash) throw error;
    }
  }
  return created.row;
}

export type ReceiptInspection = {
  pending: Array<{ id: string; expenseId: string; storedName: string; staging: ReceiptFileCheck; final: ReceiptFileCheck }>;
  orphanStaging: Array<{ storedName: string; sizeBytes: number | null; sha256: string | null }>;
  missing: Array<{ id: string; expenseId: string; storedName: string; status: string }>;
  corrupted: Array<{ id: string; expenseId: string; storedName: string; status: string; where: "staging" | "final" }>;
  finalNotReady: Array<{ id: string; expenseId: string; storedName: string }>;
  stagingRemaining: Array<{ id: string; expenseId: string; storedName: string; status: string }>;
};

export async function inspectReceiptStorage(options?: StorageDirs): Promise<ReceiptInspection> {
  const storage = dirs(options);
  const rows = await prisma.expenseReceipt.findMany({
    select: { id: true, expenseId: true, storedName: true, sha256: true, sizeBytes: true, status: true },
  });
  const known = new Set(rows.map((row) => row.storedName));
  const report: ReceiptInspection = { pending: [], orphanStaging: [], missing: [], corrupted: [], finalNotReady: [], stagingRemaining: [] };
  for (const row of rows) {
    if (!isSafeReceiptStoredName(row.storedName)) {
      report.corrupted.push({ id: row.id, expenseId: row.expenseId, storedName: row.storedName, status: row.status, where: "final" });
      continue;
    }
    const staging = await checkReceiptFile(storage.stagingDir, row.storedName, row.sha256, row.sizeBytes);
    const final = await checkReceiptFile(storage.finalDir, row.storedName, row.sha256, row.sizeBytes);
    if (row.status === "PENDING") report.pending.push({ id: row.id, expenseId: row.expenseId, storedName: row.storedName, staging, final });
    if (staging === "absent" && final === "absent") {
      report.missing.push({ id: row.id, expenseId: row.expenseId, storedName: row.storedName, status: row.status });
    }
    if (staging === "mismatch" || staging === "unreadable") {
      report.corrupted.push({ id: row.id, expenseId: row.expenseId, storedName: row.storedName, status: row.status, where: "staging" });
    }
    if (final === "mismatch" || final === "unreadable") {
      report.corrupted.push({ id: row.id, expenseId: row.expenseId, storedName: row.storedName, status: row.status, where: "final" });
    }
    if (row.status !== "READY" && final === "match") {
      report.finalNotReady.push({ id: row.id, expenseId: row.expenseId, storedName: row.storedName });
    }
    if (row.status === "READY" && staging === "match") {
      report.stagingRemaining.push({ id: row.id, expenseId: row.expenseId, storedName: row.storedName, status: row.status });
    }
  }
  let names: string[] = [];
  try {
    names = await readdir(storage.stagingDir);
  } catch {
    names = [];
  }
  for (const storedName of names) {
    if (!isSafeReceiptStoredName(storedName) || known.has(storedName)) continue;
    try {
      const bytes = await readFile(containedReceiptPath(storage.stagingDir, storedName));
      report.orphanStaging.push({ storedName, sizeBytes: bytes.length, sha256: sha256Hex(bytes) });
    } catch {
      report.orphanStaging.push({ storedName, sizeBytes: null, sha256: null });
    }
  }
  return report;
}

async function writeRecoveryAudit(
  db: Db,
  userId: string,
  receiptId: string,
  details: Record<string, unknown>,
) {
  await db.auditLog.create({
    data: {
      userId,
      action: "UPDATE",
      resource: "expense_receipt",
      resourceId: receiptId,
      details: JSON.stringify(details),
    },
  });
}

export async function recoverExpenseReceipt(id: string, userId: string, options?: StorageDirs) {
  const storage = dirs(options);
  return prisma.$transaction(async (tx) => {
    await lockKey(tx, `receipt-recover:${id}`);
    const row = await tx.expenseReceipt.findUnique({ where: { id } });
    if (!row || !isSafeReceiptStoredName(row.storedName)) throw new RequestError(404, "ပြေစာ မတွေ့ပါ");
    const voucherCount = await tx.expenseVoucher.count({ where: { id: row.expenseId } });
    const journalCount = await tx.journalEntry.count({ where: { sourceType: "EXPENSE", sourceId: row.expenseId } });
    const staging = await checkReceiptFile(storage.stagingDir, row.storedName, row.sha256, row.sizeBytes);
    const final = await checkReceiptFile(storage.finalDir, row.storedName, row.sha256, row.sizeBytes);
    let action = "unchanged";
    let status = row.status;
    const corrupted = staging === "mismatch" || staging === "unreadable" || final === "mismatch" || final === "unreadable";
    if (corrupted) {
      action = "checksum-mismatch";
    } else if (final === "match") {
      if (row.status !== "READY") {
        await tx.expenseReceipt.update({ where: { id: row.id }, data: { status: "READY" } });
        status = "READY";
        action = "marked-ready";
      }
    } else if (staging === "match" && row.sha256) {
      await publishStagedReceipt(storage.stagingDir, storage.finalDir, row.storedName);
      await readVerifiedReceipt(storage.finalDir, row.storedName, row.sha256, row.sizeBytes);
      await tx.expenseReceipt.update({ where: { id: row.id }, data: { status: "READY" } });
      status = "READY";
      action = "moved";
    } else if (row.status !== "MISSING") {
      await tx.expenseReceipt.update({ where: { id: row.id }, data: { status: "MISSING" } });
      status = "MISSING";
      action = "marked-missing";
    }
    await writeRecoveryAudit(tx, userId, row.id, {
      action,
      status,
      storedName: row.storedName,
      expenseId: row.expenseId,
      voucherCount,
      journalCount,
    });
    return { id: row.id, expenseId: row.expenseId, status, action, voucherCount, journalCount };
  }, { timeout: 30_000 });
}
