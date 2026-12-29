import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { replayAllItems, replayItems, saleLineCost } from "./fifo.js";
import { parseDateOnly } from "./dates.js";
import { lockKey, prisma, type Db } from "./prisma.js";
import { assertNotBankMatched } from "./bankMatch.js";

export class AccountingError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "AccountingError";
    this.status = status;
  }
}

const ACCOUNT_TYPES = ["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"] as const;
type AccountType = (typeof ACCOUNT_TYPES)[number];

const SYSTEM_ACCOUNTS: {
  code: string;
  name: string;
  type: AccountType;
  systemRole: string;
  sortOrder: number;
  description: string;
}[] = [
  {
    code: "1000",
    name: "ငွေသား",
    type: "ASSET",
    systemRole: "CASH",
    sortOrder: 10,
    description: "လက်ငင်းငွေ။ အရောင်းငွေရ နဲ့ အဝယ်ငွေပေးကို ဒီစာရင်းထဲ တင်သည်",
  },
  {
    code: "1100",
    name: "ရရန်ရှိ",
    type: "ASSET",
    systemRole: "AR",
    sortOrder: 20,
    description: "ဖောက်သည်ထံမှ ရရန်ကျန်",
  },
  {
    code: "1200",
    name: "ကုန်ပစ္စည်းလက်ကျန်",
    type: "ASSET",
    systemRole: "INVENTORY",
    sortOrder: 30,
    description: "ကုန်လက်ကျန်တန်ဖိုး။ အဝယ်နှင့် အဖွင့်လက်ကျန်ကို ဒီထဲ တင်ပြီး အရောင်းတွင် FIFO ဖြင့် နှုတ်သည်",
  },
  {
    code: "2000",
    name: "ပေးရန်ရှိ",
    type: "LIABILITY",
    systemRole: "AP",
    sortOrder: 40,
    description: "ကုန်သည်များသို့ ပေးရန်ကျန်",
  },
  {
    code: "3000",
    name: "အရင်းအနှီး",
    type: "EQUITY",
    systemRole: "EQUITY",
    sortOrder: 50,
    description: "ပိုင်ရှင်အရင်း။ အဖွင့်ကုန်လက်ကျန်ကို ဒီစာရင်းသို့ မတင်ပါ",
  },
  {
    code: "3100",
    name: "အဖွင့်လက်ကျန်အရင်း",
    type: "EQUITY",
    systemRole: "OPENING_EQUITY",
    sortOrder: 55,
    description: "အဖွင့်ကုန်လက်ကျန် voucher အတွက် သီးခြားစာရင်း။ ပေးရန်မဟုတ်ပါ။ အရင်းအနှီး 3000 နှင့် မရောပါ",
  },
  {
    code: "4000",
    name: "အရောင်းဝင်ငွေ",
    type: "INCOME",
    systemRole: "SALES",
    sortOrder: 60,
    description: "အရောင်းစာရင်း စုစုပေါင်း။ အရောင်းပြန်အမ်းလျှင် ဒီစာရင်းကို ပြန်လျှော့သည်",
  },
  {
    code: "4200",
    name: "ကုန်ပစ္စည်းပိုတွေ့ဝင်ငွေ",
    type: "INCOME",
    systemRole: "STOCK_GAIN",
    sortOrder: 65,
    description: "အတည်ပြုထားသော လက်ကျန်တိုးတန်ဖိုး",
  },
  {
    code: "5000",
    name: "အဝယ်ကုန်ကျစရိတ်",
    type: "EXPENSE",
    systemRole: "PURCHASES",
    sortOrder: 70,
    description: "လက်ဖြင့်တင်သော အဝယ်စရိတ်။ ပစ္စည်းအဝယ်ကို ကုန်လက်ကျန်ထဲ တင်ပြီး ဒီစာရင်းသို့ မတင်တော့ပါ",
  },
  {
    code: "5100",
    name: "ကုန်ရောင်းရင်ကုန်ကျစရိတ်",
    type: "EXPENSE",
    systemRole: "COGS",
    sortOrder: 75,
    description: "အရောင်းလိုင်း၏ FIFO ကုန်ကျစရိတ်",
  },
  {
    code: "5200",
    name: "ကုန်ပစ္စည်းဆုံးရှုံးမှု",
    type: "EXPENSE",
    systemRole: "INVENTORY_LOSS",
    sortOrder: 76,
    description: "လက်ကျန်လျော့မှု၏ FIFO ကုန်ကျစရိတ်",
  },
];

const PURCHASE_RETURN_VARIANCE_ACCOUNT = {
  code: "5300",
  name: "အဝယ်ပြန်အမ်းကွာခြားချက်",
  type: "EXPENSE" as const,
  systemRole: "PURCHASE_RETURN_VARIANCE",
  sortOrder: 77,
  description: "Purchase Return Variance. အဝယ်ပြန်အမ်းတွင် FIFO ကုန်ကျနှင့် ပေးရန်လျှော့ပမာဏ ကွာခြားချက်။ အဝယ်ကုန်ကျစရိတ် 5000 မဟုတ်ပါ",
};

const TEMPLATE_ACCOUNTS: {
  code: string;
  name: string;
  type: AccountType;
  sortOrder: number;
  description?: string;
}[] = [
  { code: "4100", name: "အခြားဝင်ငွေ", type: "INCOME", sortOrder: 80 },
  { code: "6100", name: "လခစရိတ်", type: "EXPENSE", sortOrder: 90 },
  { code: "6200", name: "ငှားရမ်းစရိတ်", type: "EXPENSE", sortOrder: 100 },
  { code: "6300", name: "မီးနှင့်ရေ", type: "EXPENSE", sortOrder: 110 },
  { code: "6400", name: "သယ်ယူပို့ဆောင်စရိတ်", type: "EXPENSE", sortOrder: 120 },
  { code: "6900", name: "အခြားစရိတ်", type: "EXPENSE", sortOrder: 130 },
];

const ROLES = ["CASH", "AR", "AP", "INVENTORY", "EQUITY", "OPENING_EQUITY", "SALES", "STOCK_GAIN", "PURCHASES", "COGS", "INVENTORY_LOSS", "PURCHASE_RETURN_VARIANCE"] as const;
type PostingRole = (typeof ROLES)[number];

type RoleMap = Record<PostingRole, string>;

type DraftLine = {
  accountId: string;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
  memo?: string | null;
};

const ZERO = new Prisma.Decimal(0);

export type AccountingSyncState = {
  status: "pending" | "ready" | "failed";
  error: string | null;
  finishedAt: string | null;
};

export const accountingSync: AccountingSyncState = {
  status: "pending",
  error: null,
  finishedAt: null,
};

let operationalOnce: Promise<void> | null = null;

function money(value: Prisma.Decimal | string | number): Prisma.Decimal {
  return new Prisma.Decimal(new Prisma.Decimal(String(value)).toDecimalPlaces(2).toString());
}

async function moneyGl(db: Db, moneyAccountId: string | null | undefined, fallback: string): Promise<string> {
  if (!moneyAccountId) return fallback;
  const row = await db.moneyAccount.findUnique({ where: { id: moneyAccountId }, select: { accountId: true } });
  if (!row) throw new AccountingError(400, "ငွေသား/ဘဏ်အကောင့် မတွေ့ပါ");
  return row.accountId;
}

async function allocatedCost(db: Db, sourceType: string, sourceIds: string[]): Promise<Prisma.Decimal> {
  if (!sourceIds.length) return ZERO;
  const sum = await db.inventoryCostAllocation.aggregate({
    where: { sourceType, sourceId: { in: sourceIds } },
    _sum: { cost: true },
  });
  return money(sum._sum.cost ?? 0);
}

function decStr(value: Prisma.Decimal | string | number | null | undefined): string {
  return money(value ?? 0).toFixed(2);
}

function dateStr(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function normalDebit(type: string): boolean {
  return type === "ASSET" || type === "EXPENSE";
}

function presentBalance(type: string, debit: Prisma.Decimal, credit: Prisma.Decimal) {
  const net = money(debit).sub(money(credit));
  const signed = normalDebit(type) ? net : net.neg();
  const abs = signed.abs();
  const side = abs.eq(0) ? "" : signed.gte(0) ? (normalDebit(type) ? "DR" : "CR") : normalDebit(type) ? "CR" : "DR";
  return { balance: abs.toFixed(2), side, signed: signed.toFixed(2) };
}

function friendlyPayNote(note: string | null): string {
  if (!note) return "";
  if (note.startsWith("CASH_DOWN")) return "လက်ငင်း";
  if (note.startsWith("PARTIAL_PAY")) return "တစ်စိတ်တစ်ပိုင်း";
  const cleaned = note.split("|")[0] ?? note;
  return cleaned.slice(0, 80);
}

function clip(text: string): string {
  return text.length > 500 ? text.slice(0, 500) : text;
}

export async function ensureChartOfAccounts(): Promise<void> {
  for (const account of SYSTEM_ACCOUNTS) {
    const byRole = await prisma.account.findUnique({ where: { systemRole: account.systemRole } });
    if (byRole) continue;
    const byCode = await prisma.account.findUnique({ where: { code: account.code } });
    if (byCode) continue;
    await prisma.account.create({ data: account });
  }
  const custom = await prisma.account.count({ where: { systemRole: null } });
  if (custom === 0) {
    for (const account of TEMPLATE_ACCOUNTS) {
      const exists = await prisma.account.findUnique({ where: { code: account.code } });
      if (!exists) await prisma.account.create({ data: account });
    }
  }
  await ensurePurchaseReturnVarianceAccount();
  await ensureDefaultCashAccount();
}

function varianceAccountIsValid(row: {
  code: string;
  name: string;
  type: string;
  systemRole: string | null;
  active: boolean;
}): boolean {
  return (
    row.code === PURCHASE_RETURN_VARIANCE_ACCOUNT.code &&
    row.name === PURCHASE_RETURN_VARIANCE_ACCOUNT.name &&
    row.type === PURCHASE_RETURN_VARIANCE_ACCOUNT.type &&
    row.systemRole === PURCHASE_RETURN_VARIANCE_ACCOUNT.systemRole &&
    row.active
  );
}

/** Creates account 5300 once. A conflicting code, name, type, or role is left unchanged. */
export async function ensurePurchaseReturnVarianceAccount(db: Db = prisma): Promise<void> {
  const spec = PURCHASE_RETURN_VARIANCE_ACCOUNT;
  const [byRole, byCode, byName] = await Promise.all([
    db.account.findUnique({ where: { systemRole: spec.systemRole } }),
    db.account.findUnique({ where: { code: spec.code } }),
    db.account.findFirst({ where: { OR: [{ name: spec.name }, { name: "Purchase Return Variance" }] } }),
  ]);
  const found = new Map<string, NonNullable<typeof byRole>>();
  for (const row of [byRole, byCode, byName]) {
    if (row) found.set(row.id, row);
  }
  if (found.size > 1) {
    throw new AccountingError(409, "အဝယ်ပြန်အမ်းကွာခြားချက် စာရင်း 5300 သည် တစ်ခုထက်ပိုနေသည်။ မပြင်ပါ");
  }
  const existing = byRole ?? byCode ?? byName;
  if (!existing) {
    await db.account.create({ data: spec });
    return;
  }
  if (!varianceAccountIsValid(existing)) {
    throw new AccountingError(409, `စာရင်း ${existing.code} ${existing.name} သည် အဝယ်ပြန်အမ်းကွာခြားချက် 5300 နှင့် မကိုက်ပါ။ မပြင်ပါ`);
  }
}

/** Reads account 5300. A missing or conflicting row is left unchanged and posting stops. */
export async function assertPurchaseReturnVarianceAccount(db: Db = prisma): Promise<void> {
  const spec = PURCHASE_RETURN_VARIANCE_ACCOUNT;
  const [byRole, byCode] = await Promise.all([
    db.account.findUnique({ where: { systemRole: spec.systemRole } }),
    db.account.findUnique({ where: { code: spec.code } }),
  ]);
  if (byRole && byCode && byRole.id !== byCode.id) {
    throw new AccountingError(409, "အဝယ်ပြန်အမ်းကွာခြားချက် စာရင်း 5300 သည် တစ်ခုထက်ပိုနေသည်။ မပြင်ပါ");
  }
  const existing = byRole ?? byCode;
  if (!existing || !varianceAccountIsValid(existing)) {
    throw new AccountingError(409, "အဝယ်ပြန်အမ်းကွာခြားချက် စာရင်း 5300 မကိုက်ပါ။ မပြင်ပါ");
  }
}

async function ensureDefaultCashAccount(): Promise<void> {
  const cash = await prisma.account.findUnique({ where: { systemRole: "CASH" } });
  if (!cash) return;
  const linked = await prisma.moneyAccount.findUnique({ where: { accountId: cash.id } });
  if (linked) return;
  await prisma.moneyAccount.create({ data: { name: cash.name, kind: "CASH", accountId: cash.id } });
}

async function loadRoleAccounts(db: Db = prisma): Promise<RoleMap> {
  const rows = await db.account.findMany({
    where: { systemRole: { in: [...ROLES] } },
    select: { id: true, systemRole: true },
  });
  const map = {} as RoleMap;
  for (const role of ROLES) {
    const row = rows.find((r) => r.systemRole === role);
    if (!row) throw new AccountingError(500, `စနစ်စာရင်း ${role} မရှိပါ`);
    map[role] = row.id;
  }
  return map;
}

function sameJournal(
  existing: {
    entryDate: Date;
    memo: string;
    lines: {
      accountId: string;
      debit: Prisma.Decimal;
      credit: Prisma.Decimal;
      memo: string | null;
      sortOrder: number;
    }[];
  },
  args: { entryDate: Date; memo: string; lines: DraftLine[] },
): boolean {
  if (dateStr(existing.entryDate) !== dateStr(args.entryDate)) return false;
  if (existing.memo !== args.memo) return false;
  const lines = [...existing.lines].sort((a, b) => a.sortOrder - b.sortOrder);
  if (lines.length !== args.lines.length) return false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const draft = args.lines[i]!;
    if (line.accountId !== draft.accountId) return false;
    if (!money(line.debit).eq(draft.debit)) return false;
    if (!money(line.credit).eq(draft.credit)) return false;
    if ((line.memo ?? "") !== (draft.memo ?? "")) return false;
  }
  return true;
}

async function replaceJournal(
  db: Db,
  args: {
    sourceType: string;
    sourceId: string;
    entryDate: Date;
    memo: string;
    lines: DraftLine[];
  },
): Promise<void> {
  const write = async (tx: Db) => {
    await lockKey(tx, "journal-number");
    const existing = await tx.journalEntry.findUnique({
      where: { sourceType_sourceId: { sourceType: args.sourceType, sourceId: args.sourceId } },
      include: { lines: { orderBy: { sortOrder: "asc" } } },
    });
    const lineData = args.lines.map((line, index) => ({
      accountId: line.accountId,
      debit: line.debit,
      credit: line.credit,
      memo: line.memo ?? null,
      sortOrder: index,
    }));
    if (existing && sameJournal(existing, args)) return;
    if (existing) {
      await tx.journalLine.deleteMany({ where: { entryId: existing.id } });
      await tx.journalEntry.update({
        where: { id: existing.id },
        data: {
          entryDate: args.entryDate,
          memo: args.memo,
          lines: { create: lineData },
        },
      });
      return;
    }
    const max = await tx.journalEntry.aggregate({ _max: { number: true } });
    await tx.journalEntry.create({
      data: {
        number: (max._max.number ?? 0) + 1,
        entryDate: args.entryDate,
        memo: args.memo,
        sourceType: args.sourceType,
        sourceId: args.sourceId,
        lines: { create: lineData },
      },
    });
  };
  if (db === prisma) {
    await prisma.$transaction((tx) => write(tx));
    return;
  }
  await write(db);
}

async function removeJournalInner(db: Db, sourceType: string, sourceId: string): Promise<void> {
  await db.journalEntry.deleteMany({ where: { sourceType, sourceId } });
}

async function syncPurchaseInner(
  id: string,
  roles?: RoleMap,
  db: Db = prisma,
  costingReady = false,
  confirmNegativeStock = false,
): Promise<boolean> {
  const accounts = roles ?? (await loadRoleAccounts(db));
  const purchase = await db.purchaseTransaction.findUnique({
    where: { id },
    select: {
      id: true,
      purchaseDate: true,
      sequence: true,
      totalAmount: true,
      note: true,
      supplierInvoiceRef: true,
      supplier: { select: { name: true } },
    },
  });
  if (!purchase) {
    await removeJournalInner(db, "PURCHASE", id);
    return false;
  }
  if (!costingReady) {
    const itemIds = await db.purchaseLine.findMany({
      where: { transactionId: id },
      select: { itemId: true },
    });
    await replayItems(db, itemIds.map((line) => line.itemId), confirmNegativeStock);
  }
  const total = money(purchase.totalAmount);
  if (total.lte(0)) {
    await removeJournalInner(db, "PURCHASE", id);
    return false;
  }
  const ref = purchase.supplierInvoiceRef ? ` · ${purchase.supplierInvoiceRef}` : "";
  const note = purchase.note ? ` · ${purchase.note}` : "";
  await replaceJournal(db, {
    sourceType: "PURCHASE",
    sourceId: purchase.id,
    entryDate: purchase.purchaseDate,
    memo: clip(`အဝယ် #${purchase.sequence} · ${purchase.supplier.name}${ref}${note}`),
    lines: [
      { accountId: accounts.INVENTORY, debit: total, credit: ZERO },
      { accountId: accounts.AP, debit: ZERO, credit: total },
    ],
  });
  return true;
}

async function syncSaleInner(
  id: string,
  roles?: RoleMap,
  db: Db = prisma,
  costingReady = false,
  confirmNegativeStock = false,
): Promise<boolean> {
  const accounts = roles ?? (await loadRoleAccounts(db));
  const sale = await db.saleTransaction.findUnique({
    where: { id },
    select: {
      id: true,
      saleDate: true,
      sequence: true,
      totalAmount: true,
      note: true,
      customerInvoiceRef: true,
      customer: { select: { name: true } },
    },
  });
  if (!sale) {
    await removeJournalInner(db, "SALE", id);
    return false;
  }
  const saleLines = await db.saleLine.findMany({
    where: { transactionId: id },
    select: { id: true, itemId: true },
  });
  if (!costingReady) await replayItems(db, saleLines.map((line) => line.itemId), confirmNegativeStock);
  const total = money(sale.totalAmount);
  const cogs = await saleLineCost(db, saleLines.map((line) => line.id));
  if (total.lte(0) && cogs.lte(0)) {
    await removeJournalInner(db, "SALE", id);
    return false;
  }
  const ref = sale.customerInvoiceRef ? ` · ${sale.customerInvoiceRef}` : "";
  const note = sale.note ? ` · ${sale.note}` : "";
  const lines: DraftLine[] = [];
  if (total.gt(0)) {
    lines.push(
      { accountId: accounts.AR, debit: total, credit: ZERO },
      { accountId: accounts.SALES, debit: ZERO, credit: total },
    );
  }
  if (cogs.gt(0)) {
    lines.push(
      { accountId: accounts.COGS, debit: cogs, credit: ZERO },
      { accountId: accounts.INVENTORY, debit: ZERO, credit: cogs },
    );
  }
  await replaceJournal(db, {
    sourceType: "SALE",
    sourceId: sale.id,
    entryDate: sale.saleDate,
    memo: clip(`အရောင်း #${sale.sequence} · ${sale.customer.name}${ref}${note}`),
    lines,
  });
  return true;
}

async function syncPurchasePaymentInner(id: string, roles?: RoleMap, db: Db = prisma): Promise<boolean> {
  const accounts = roles ?? (await loadRoleAccounts(db));
  const payment = await db.purchasePayment.findUnique({
    where: { id },
    include: {
      transaction: { select: { sequence: true, supplier: { select: { name: true } } } },
    },
  });
  if (!payment) {
    await removeJournalInner(db, "PURCHASE_PAYMENT", id);
    return false;
  }
  const amount = money(payment.amount);
  if (amount.lte(0)) {
    await removeJournalInner(db, "PURCHASE_PAYMENT", id);
    return false;
  }
  const extra = friendlyPayNote(payment.note);
  await replaceJournal(db, {
    sourceType: "PURCHASE_PAYMENT",
    sourceId: payment.id,
    entryDate: payment.paymentDate,
    memo: clip(
      `အဝယ်ငွေပေး #${payment.transaction.sequence} · ${payment.transaction.supplier.name}${extra ? ` · ${extra}` : ""}`,
    ),
    lines: [
      { accountId: accounts.AP, debit: amount, credit: ZERO },
      { accountId: await moneyGl(db, payment.moneyAccountId, accounts.CASH), debit: ZERO, credit: amount },
    ],
  });
  return true;
}

async function syncSalePaymentInner(id: string, roles?: RoleMap, db: Db = prisma): Promise<boolean> {
  const accounts = roles ?? (await loadRoleAccounts(db));
  const payment = await db.salePayment.findUnique({
    where: { id },
    include: {
      transaction: { select: { sequence: true, customer: { select: { name: true } } } },
    },
  });
  if (!payment) {
    await removeJournalInner(db, "SALE_PAYMENT", id);
    return false;
  }
  const amount = money(payment.amount);
  if (amount.lte(0)) {
    await removeJournalInner(db, "SALE_PAYMENT", id);
    return false;
  }
  const extra = friendlyPayNote(payment.note);
  await replaceJournal(db, {
    sourceType: "SALE_PAYMENT",
    sourceId: payment.id,
    entryDate: payment.paymentDate,
    memo: clip(
      `အရောင်းငွေရ #${payment.transaction.sequence} · ${payment.transaction.customer.name}${extra ? ` · ${extra}` : ""}`,
    ),
    lines: [
      { accountId: await moneyGl(db, payment.moneyAccountId, accounts.CASH), debit: amount, credit: ZERO },
      { accountId: accounts.AR, debit: ZERO, credit: amount },
    ],
  });
  return true;
}

async function syncOperationalOn(db: Db): Promise<{
  purchases: number;
  sales: number;
  purchasePayments: number;
  salePayments: number;
  openings: number;
}> {
  await lockKey(db, "journal-sync");
  const roles = await loadRoleAccounts(db);
  await replayAllItems(db);
  const valid = new Set<string>();
  const openings = await db.openingStockVoucher.findMany({ select: { id: true } });
  for (const row of openings) {
    if (await syncOpeningStockInner(row.id, roles, db, true)) valid.add(`OPENING_STOCK:${row.id}`);
  }
  const purchases = await db.purchaseTransaction.findMany({ select: { id: true } });
  for (const row of purchases) {
    if (await syncPurchaseInner(row.id, roles, db, true)) valid.add(`PURCHASE:${row.id}`);
  }
  const sales = await db.saleTransaction.findMany({ select: { id: true } });
  for (const row of sales) {
    if (await syncSaleInner(row.id, roles, db, true)) valid.add(`SALE:${row.id}`);
  }
  const purchasePayments = await db.purchasePayment.findMany({ select: { id: true } });
  for (const row of purchasePayments) {
    if (await syncPurchasePaymentInner(row.id, roles, db)) valid.add(`PURCHASE_PAYMENT:${row.id}`);
  }
  const salePayments = await db.salePayment.findMany({ select: { id: true } });
  for (const row of salePayments) {
    if (await syncSalePaymentInner(row.id, roles, db)) valid.add(`SALE_PAYMENT:${row.id}`);
  }
  const openingPayments = await db.openingStockPayment.findMany({ select: { id: true } });
  for (const row of openingPayments) {
    if (await syncOpeningPaymentInner(row.id, roles, db)) valid.add(`OPENING_STOCK_PAYMENT:${row.id}`);
  }
  const adjustments = await db.stockAdjustment.findMany({ select: { id: true } });
  for (const row of adjustments) {
    if (await syncAdjustmentInner(row.id, roles, db)) valid.add(`ADJUSTMENT:${row.id}`);
  }
  const expenses = await db.expenseVoucher.findMany({ select: { id: true } });
  for (const row of expenses) {
    if (await syncExpenseInner(row.id, roles, db)) valid.add(`EXPENSE:${row.id}`);
  }
  const salesReturns = await db.salesReturn.findMany({ select: { id: true } });
  for (const row of salesReturns) {
    if (await syncSalesReturnInner(row.id, roles, db)) valid.add(`SALES_RETURN:${row.id}`);
  }
  const purchaseReturns = await db.purchaseReturn.findMany({ select: { id: true } });
  for (const row of purchaseReturns) {
    if (await syncPurchaseReturnInner(row.id, roles, db)) valid.add(`PURCHASE_RETURN:${row.id}`);
  }
  const journals = await db.journalEntry.findMany({
    where: { sourceType: { in: [...OPERATIONAL_SOURCE_TYPES] } },
    select: { id: true, sourceType: true, sourceId: true },
  });
  for (const journal of journals) {
    if (!journal.sourceId || !valid.has(`${journal.sourceType}:${journal.sourceId}`)) {
      await db.journalEntry.delete({ where: { id: journal.id } });
    }
  }
  return {
    purchases: purchases.length,
    sales: sales.length,
    purchasePayments: purchasePayments.length,
    salePayments: salePayments.length,
    openings: openings.length,
  };
}

async function syncOperationalInner() {
  return prisma.$transaction((tx) => syncOperationalOn(tx), { timeout: 300_000, maxWait: 20_000 });
}

async function syncOpeningPaymentInner(id: string, roles?: RoleMap, db: Db = prisma): Promise<boolean> {
  const accounts = roles ?? (await loadRoleAccounts(db));
  const payment = await db.openingStockPayment.findUnique({
    where: { id },
    include: { voucher: { select: { sequence: true } } },
  });
  if (!payment) {
    await removeJournalInner(db, "OPENING_STOCK_PAYMENT", id);
    return false;
  }
  const amount = money(payment.amount);
  if (amount.lte(0)) {
    await removeJournalInner(db, "OPENING_STOCK_PAYMENT", id);
    return false;
  }
  await replaceJournal(db, {
    sourceType: "OPENING_STOCK_PAYMENT",
    sourceId: payment.id,
    entryDate: payment.paymentDate,
    memo: clip(`အဖွင့်လက်ကျန် ပေးရန်ရှင်း #${payment.voucher.sequence}`),
    lines: [
      { accountId: accounts.AP, debit: amount, credit: ZERO },
      { accountId: await moneyGl(db, payment.moneyAccountId, accounts.CASH), debit: ZERO, credit: amount },
    ],
  });
  return true;
}

async function syncAdjustmentInner(id: string, roles?: RoleMap, db: Db = prisma): Promise<boolean> {
  const accounts = roles ?? (await loadRoleAccounts(db));
  const row = await db.stockAdjustment.findUnique({ where: { id } });
  if (!row) {
    await removeJournalInner(db, "ADJUSTMENT", id);
    return false;
  }
  if (row.qtyBaseSigned.gt(0)) {
    if (!row.costConfirmed || row.unitCost == null) {
      await removeJournalInner(db, "ADJUSTMENT", id);
      return false;
    }
    const amount = money(row.quantity.mul(row.unitCost));
    if (amount.lte(0)) {
      await removeJournalInner(db, "ADJUSTMENT", id);
      return false;
    }
    await replaceJournal(db, {
      sourceType: "ADJUSTMENT",
      sourceId: row.id,
      entryDate: row.adjustmentDate,
      memo: clip(`လက်ကျန်တိုး ${row.adjustmentType}`),
      lines: [
        { accountId: accounts.INVENTORY, debit: amount, credit: ZERO },
        { accountId: accounts.STOCK_GAIN, debit: ZERO, credit: amount },
      ],
    });
    return true;
  }
  const amount = await allocatedCost(db, "ADJUSTMENT", [row.id]);
  if (amount.lte(0)) {
    await removeJournalInner(db, "ADJUSTMENT", id);
    return false;
  }
  await replaceJournal(db, {
    sourceType: "ADJUSTMENT",
    sourceId: row.id,
    entryDate: row.adjustmentDate,
    memo: clip(`လက်ကျန်လျော့ ${row.adjustmentType}`),
    lines: [
      { accountId: accounts.INVENTORY_LOSS, debit: amount, credit: ZERO },
      { accountId: accounts.INVENTORY, debit: ZERO, credit: amount },
    ],
  });
  return true;
}

async function syncExpenseInner(id: string, roles?: RoleMap, db: Db = prisma): Promise<boolean> {
  const accounts = roles ?? (await loadRoleAccounts(db));
  const row = await db.expenseVoucher.findUnique({
    where: { id },
    include: { account: { select: { name: true } }, moneyAccount: { select: { accountId: true, name: true } } },
  });
  if (!row) {
    await removeJournalInner(db, "EXPENSE", id);
    return false;
  }
  const amount = money(row.amount);
  if (
    amount.lte(0) ||
    row.accountId === accounts.COGS ||
    row.accountId === accounts.INVENTORY_LOSS ||
    row.accountId === accounts.PURCHASES ||
    row.accountId === accounts.PURCHASE_RETURN_VARIANCE
  ) {
    await removeJournalInner(db, "EXPENSE", id);
    return false;
  }
  await replaceJournal(db, {
    sourceType: "EXPENSE",
    sourceId: row.id,
    entryDate: row.expenseDate,
    memo: clip(`အသုံးစရိတ် ${row.account.name} · ${row.moneyAccount.name}`),
    lines: [
      { accountId: row.accountId, debit: amount, credit: ZERO },
      { accountId: row.moneyAccount.accountId, debit: ZERO, credit: amount },
    ],
  });
  return true;
}

async function syncSalesReturnInner(id: string, roles?: RoleMap, db: Db = prisma): Promise<boolean> {
  const accounts = roles ?? (await loadRoleAccounts(db));
  const row = await db.salesReturn.findUnique({
    where: { id },
    include: { lines: { select: { id: true } }, sale: { select: { sequence: true } } },
  });
  if (!row) {
    await removeJournalInner(db, "SALES_RETURN", id);
    return false;
  }
  const revenue = money(row.totalAmount);
  const refund = money(row.refundAmount);
  const credit = money(row.arReduction);
  const cogs = await allocatedCost(db, "SALES_RETURN", row.lines.map((line) => line.id));
  if (revenue.lte(0) && cogs.lte(0)) {
    await removeJournalInner(db, "SALES_RETURN", id);
    return false;
  }
  const lines: DraftLine[] = [];
  if (revenue.gt(0)) lines.push({ accountId: accounts.SALES, debit: revenue, credit: ZERO });
  if (credit.gt(0)) lines.push({ accountId: accounts.AR, debit: ZERO, credit: credit });
  if (refund.gt(0)) {
    if (!row.moneyAccountId) throw new AccountingError(400, "ငွေပြန်အမ်းရန် ငွေစာရင်း လိုအပ်သည်");
    lines.push({ accountId: await moneyGl(db, row.moneyAccountId, accounts.CASH), debit: ZERO, credit: refund });
  }
  if (cogs.gt(0)) {
    lines.push({ accountId: accounts.INVENTORY, debit: cogs, credit: ZERO });
    lines.push({ accountId: accounts.COGS, debit: ZERO, credit: cogs });
  }
  await replaceJournal(db, {
    sourceType: "SALES_RETURN",
    sourceId: row.id,
    entryDate: row.returnDate,
    memo: clip(`အရောင်းပြန်အမ်း #${row.sale.sequence}`),
    lines,
  });
  return true;
}

async function syncPurchaseReturnInner(id: string, roles?: RoleMap, db: Db = prisma): Promise<boolean> {
  const accounts = roles ?? (await loadRoleAccounts(db));
  const row = await db.purchaseReturn.findUnique({
    where: { id },
    include: { lines: { select: { id: true } }, purchase: { select: { sequence: true } } },
  });
  if (!row) {
    await removeJournalInner(db, "PURCHASE_RETURN", id);
    return false;
  }
  await assertPurchaseReturnVarianceAccount(db);
  const total = money(row.totalAmount);
  const refund = money(row.refundAmount);
  const credit = money(row.apReduction);
  const cost = await allocatedCost(db, "PURCHASE_RETURN", row.lines.map((line) => line.id));
  if (!refund.add(credit).eq(total)) {
    throw new AccountingError(409, "ငွေပြန်နှင့် ပေးရန်လျှော့ပမာဏသည် အဝယ်ပြန်တန်ဖိုးနှင့် မကိုက်ပါ");
  }
  const variance = money(total.sub(cost));
  const memo = clip(`အဝယ်ပြန်အမ်း #${row.purchase.sequence}`);
  if (refund.gt(0) && !row.moneyAccountId) throw new AccountingError(400, "ငွေပြန်အမ်းရန် ငွေစာရင်း လိုအပ်သည်");
  const cashId = refund.gt(0) ? await moneyGl(db, row.moneyAccountId, accounts.CASH) : accounts.CASH;
  const draft = (varianceAccountId: string): DraftLine[] => {
    const lines: DraftLine[] = [];
    if (credit.gt(0)) lines.push({ accountId: accounts.AP, debit: credit, credit: ZERO });
    if (refund.gt(0)) lines.push({ accountId: cashId, debit: refund, credit: ZERO });
    if (variance.lt(0)) lines.push({ accountId: varianceAccountId, debit: variance.abs(), credit: ZERO });
    if (cost.gt(0)) lines.push({ accountId: accounts.INVENTORY, debit: ZERO, credit: cost });
    if (variance.gt(0)) lines.push({ accountId: varianceAccountId, debit: ZERO, credit: variance });
    return lines;
  };
  const nextLines = draft(accounts.PURCHASE_RETURN_VARIANCE);
  const legacyLines = draft(accounts.PURCHASES);
  const existing = await db.journalEntry.findUnique({
    where: { sourceType_sourceId: { sourceType: "PURCHASE_RETURN", sourceId: row.id } },
    include: { lines: { orderBy: { sortOrder: "asc" } } },
  });
  if (existing && sameJournal(existing, { entryDate: row.returnDate, memo, lines: legacyLines })) {
    return true;
  }
  if (!nextLines.length) {
    await removeJournalInner(db, "PURCHASE_RETURN", id);
    return false;
  }
  await replaceJournal(db, {
    sourceType: "PURCHASE_RETURN",
    sourceId: row.id,
    entryDate: row.returnDate,
    memo,
    lines: nextLines,
  });
  return true;
}

async function syncOpeningStockInner(
  id: string,
  roles?: RoleMap,
  db: Db = prisma,
  costingReady = false,
): Promise<boolean> {
  const accounts = roles ?? (await loadRoleAccounts(db));
  const voucher = await db.openingStockVoucher.findUnique({
    where: { id },
    select: {
      id: true,
      voucherDate: true,
      sequence: true,
      totalAmount: true,
      payableAmount: true,
      note: true,
      lines: { select: { itemId: true } },
    },
  });
  if (!voucher) {
    await removeJournalInner(db, "OPENING_STOCK", id);
    return false;
  }
  if (!costingReady) await replayItems(db, voucher.lines.map((line) => line.itemId));
  const total = money(voucher.totalAmount);
  if (total.lte(0)) {
    await removeJournalInner(db, "OPENING_STOCK", id);
    return false;
  }
  const payable = money(voucher.payableAmount);
  if (payable.gt(total)) throw new AccountingError(400, "ပေးရန်ပမာဏသည် အဖွင့်လက်ကျန်ထက် များနေသည်");
  const equity = money(total.sub(payable));
  const note = voucher.note ? ` · ${voucher.note}` : "";
  const lines: DraftLine[] = [{ accountId: accounts.INVENTORY, debit: total, credit: ZERO }];
  if (payable.gt(0)) lines.push({ accountId: accounts.AP, debit: ZERO, credit: payable });
  if (equity.gt(0)) lines.push({ accountId: accounts.OPENING_EQUITY, debit: ZERO, credit: equity });
  await replaceJournal(db, {
    sourceType: "OPENING_STOCK",
    sourceId: voucher.id,
    entryDate: voucher.voucherDate,
    memo: clip(`အဖွင့်ကုန်လက်ကျန် #${voucher.sequence}${note}`),
    lines,
  });
  return true;
}

export function syncOpeningStockJournal(id: string, db: Db = prisma, costingReady = false): Promise<void> {
  return syncOpeningStockInner(id, undefined, db, costingReady).then(() => undefined);
}

export function syncPurchaseJournal(
  id: string,
  db: Db = prisma,
  costingReady = false,
  confirmNegativeStock = false,
): Promise<void> {
  return syncPurchaseInner(id, undefined, db, costingReady, confirmNegativeStock).then(() => undefined);
}

export function syncSaleJournal(
  id: string,
  db: Db = prisma,
  costingReady = false,
  confirmNegativeStock = false,
): Promise<void> {
  return syncSaleInner(id, undefined, db, costingReady, confirmNegativeStock).then(() => undefined);
}

export async function resyncSaleJournalsForItems(db: Db, itemIds: string[]): Promise<void> {
  const ids = [...new Set(itemIds.filter(Boolean))];
  if (!ids.length) return;
  const lines = await db.saleLine.findMany({
    where: { itemId: { in: ids } },
    select: { transactionId: true },
    distinct: ["transactionId"],
  });
  for (const line of lines) await syncSaleJournal(line.transactionId, db, true);
}

/**
 * After purchases change FIFO costs: repost only the sale journals whose COGS no longer matches.
 * Sale totals, dates and customers are not changed by a purchase save.
 */
export async function resyncChangedSaleJournalsForItems(db: Db, itemIds: string[]): Promise<void> {
  const ids = [...new Set(itemIds.filter(Boolean))];
  if (!ids.length) return;
  const sales = await db.saleTransaction.findMany({
    where: { lines: { some: { itemId: { in: ids } } } },
    select: { id: true, totalAmount: true, lines: { select: { id: true } } },
  });
  if (!sales.length) return;
  const roles = await loadRoleAccounts(db);
  for (let start = 0; start < sales.length; start += 500) {
    const chunk = sales.slice(start, start + 500);
    const costs = await db.inventoryCostAllocation.groupBy({
      by: ["sourceId"],
      where: { sourceType: "SALE_LINE", sourceId: { in: chunk.flatMap((sale) => sale.lines.map((line) => line.id)) } },
      _sum: { cost: true },
    });
    const costByLine = new Map(costs.map((row) => [row.sourceId, row._sum.cost ?? ZERO]));
    const journals = await db.journalEntry.findMany({
      where: { sourceType: "SALE", sourceId: { in: chunk.map((sale) => sale.id) } },
      select: { sourceId: true, lines: { where: { accountId: roles.COGS }, select: { debit: true } } },
    });
    const posted = new Map(
      journals.map((entry) => [entry.sourceId, money(entry.lines.reduce((sum, line) => sum.add(line.debit), ZERO))]),
    );
    for (const sale of chunk) {
      const cogs = money(sale.lines.reduce((sum, line) => sum.add(costByLine.get(line.id) ?? ZERO), ZERO));
      const expected = money(sale.totalAmount).gt(0) || cogs.gt(0);
      const current = posted.get(sale.id);
      const matches = current ? expected && current.eq(cogs.gt(0) ? cogs : ZERO) : !expected;
      if (!matches) await syncSaleInner(sale.id, roles, db, true);
    }
  }
}

export function syncPurchasePayment(id: string, db: Db = prisma): Promise<void> {
  return syncPurchasePaymentInner(id, undefined, db).then(() => undefined);
}

export function syncSalePayment(id: string, db: Db = prisma): Promise<void> {
  return syncSalePaymentInner(id, undefined, db).then(() => undefined);
}

export function syncOpeningStockPayment(id: string, db: Db = prisma): Promise<void> {
  return syncOpeningPaymentInner(id, undefined, db).then(() => undefined);
}

export function syncAdjustmentJournal(id: string, db: Db = prisma): Promise<void> {
  return syncAdjustmentInner(id, undefined, db).then(() => undefined);
}

export function syncExpenseJournal(id: string, db: Db = prisma): Promise<boolean> {
  return syncExpenseInner(id, undefined, db);
}

export function syncSalesReturnJournal(id: string, db: Db = prisma): Promise<void> {
  return syncSalesReturnInner(id, undefined, db).then(() => undefined);
}

export function syncPurchaseReturnJournal(id: string, db: Db = prisma): Promise<void> {
  return syncPurchaseReturnInner(id, undefined, db).then(() => undefined);
}

export async function syncPurchasePaymentsForTransaction(transactionId: string, db: Db = prisma): Promise<void> {
  const roles = await loadRoleAccounts(db);
  const payments = await db.purchasePayment.findMany({
    where: { transactionId },
    select: { id: true },
  });
  for (const payment of payments) await syncPurchasePaymentInner(payment.id, roles, db);
}

export async function syncSalePaymentsForTransaction(transactionId: string, db: Db = prisma): Promise<void> {
  const roles = await loadRoleAccounts(db);
  const payments = await db.salePayment.findMany({
    where: { transactionId },
    select: { id: true },
  });
  for (const payment of payments) await syncSalePaymentInner(payment.id, roles, db);
}

export function removeJournal(sourceType: string, sourceId: string, db: Db = prisma): Promise<void> {
  return removeJournalInner(db, sourceType, sourceId);
}

/**
 * Repost journals whose amounts come from current FIFO allocations.
 * The caller must already have replayed `itemIds`. This does not replay again,
 * and a voucher that touches several of those items is posted once.
 */
export async function resyncAllocationJournals(db: Db, itemIds: string[]): Promise<void> {
  const ids = [...new Set(itemIds.filter(Boolean))].sort();
  if (!ids.length) return;
  const roles = await loadRoleAccounts(db);
  const [saleLines, salesReturnLines, purchaseReturnLines, adjustments] = await Promise.all([
    db.saleLine.findMany({ where: { itemId: { in: ids } }, select: { transactionId: true } }),
    db.salesReturnLine.findMany({ where: { itemId: { in: ids } }, select: { returnId: true } }),
    db.purchaseReturnLine.findMany({ where: { itemId: { in: ids } }, select: { returnId: true } }),
    db.stockAdjustment.findMany({ where: { itemId: { in: ids } }, select: { id: true } }),
  ]);
  const saleIds = [...new Set(saleLines.map((line) => line.transactionId))].sort();
  const salesReturnIds = [...new Set(salesReturnLines.map((line) => line.returnId))].sort();
  const purchaseReturnIds = [...new Set(purchaseReturnLines.map((line) => line.returnId))].sort();
  const adjustmentIds = [...new Set(adjustments.map((row) => row.id))].sort();
  for (const id of saleIds) await syncSaleInner(id, roles, db, true);
  for (const id of salesReturnIds) await syncSalesReturnInner(id, roles, db);
  for (const id of purchaseReturnIds) await syncPurchaseReturnInner(id, roles, db);
  for (const id of adjustmentIds) await syncAdjustmentInner(id, roles, db);
}

export function ensureOperationalJournals(): Promise<void> {
  if (!operationalOnce) {
    operationalOnce = syncOperationalInner().then(
      () => undefined,
      (err) => {
        operationalOnce = null;
        throw err;
      },
    );
  }
  return operationalOnce;
}

export function resyncOperationalJournals() {
  operationalOnce = null;
  return syncOperationalInner();
}

/** Counts + sorted journal fingerprints → sha256 hex. */
export function hashSyncPreviewFingerprint(
  preview: Pick<
    SyncPreview,
    | "fifoLayersDeleted"
    | "fifoLayersRecreated"
    | "journalsCreated"
    | "journalsModified"
    | "journalsDeleted"
    | "purchaseReturnsAffected"
    | "historicalPurchaseReturnsRewritten"
  >,
  journalFingerprints: string[],
): string {
  const payload = [
    String(preview.fifoLayersDeleted),
    String(preview.fifoLayersRecreated),
    String(preview.journalsCreated),
    String(preview.journalsModified),
    String(preview.journalsDeleted),
    String(preview.purchaseReturnsAffected),
    String(preview.historicalPurchaseReturnsRewritten),
    ...[...journalFingerprints].sort(),
  ].join("\n");
  return createHash("sha256").update(payload, "utf8").digest("hex");
}

/**
 * Runs operational sync in a transaction; recomputes the preview fingerprint and
 * rolls back with 409 when it does not match the confirmation's preview fingerprint.
 */
export async function resyncOperationalJournalsGuarded(
  expectedFingerprint: string,
  onSuccess?: (tx: Db) => Promise<void>,
) {
  operationalOnce = null;
  return prisma.$transaction(
    async (tx) => {
      const before = await operationalSnapshot(tx);
      const result = await syncOperationalOn(tx);
      const after = await operationalSnapshot(tx);
      const preview = compareOperational(before, after);
      const fingerprint = hashSyncPreviewFingerprint(
        preview,
        [...after.journals.values()].map((row) => row.fingerprint),
      );
      if (!expectedFingerprint || fingerprint !== expectedFingerprint) {
        throw new AccountingError(409, "Sync အခြေအနေ ပြောင်းသွားပါပြီ။ Preview ကို ပြန်လုပ်ပါ။");
      }
      if (onSuccess) await onSuccess(tx);
      return result;
    },
    { timeout: 300_000, maxWait: 20_000 },
  );
}

const OPERATIONAL_SOURCE_TYPES = [
  "OPENING_STOCK",
  "OPENING_STOCK_PAYMENT",
  "PURCHASE",
  "SALE",
  "PURCHASE_PAYMENT",
  "SALE_PAYMENT",
  "ADJUSTMENT",
  "EXPENSE",
  "SALES_RETURN",
  "PURCHASE_RETURN",
] as const;

const SYNC_DESCRIPTION =
  "ဤလုပ်ဆောင်ချက်သည် FIFO ကုန်လက်ကျန်အလွှာများကို ဖျက်ပြီး ပြန်တည်ဆောက်သည်၊ လုပ်ငန်းစာရင်းဂျာနယ်များကို ပြန်တွက်ပြီး အစားထိုးသည်၊ မကိုက်ညီသော လုပ်ငန်းဂျာနယ်များကို ဖျက်သည်၊ အဝယ်ပြန်အမ်း မှတ်တမ်းဟောင်းများကို ပြန်တွက်သည်။ Database ကို ပြောင်းလဲနိုင်သည်။";

export type SyncPreview = {
  description: string;
  fifoLayersDeleted: number;
  fifoLayersRecreated: number;
  journalsCreated: number;
  journalsModified: number;
  journalsDeleted: number;
  purchaseReturnsAffected: number;
  historicalPurchaseReturnsRewritten: number;
  inconsistencies: string[];
  executable: boolean;
  /** sha256 of preview counts + post-sync journal fingerprints */
  fingerprint: string;
};

class PreviewRollback extends Error {
  constructor(readonly preview: SyncPreview) {
    super("sync preview rollback");
    this.name = "PreviewRollback";
  }
}

function emptyPreview(inconsistencies: string[]): SyncPreview {
  return {
    description: SYNC_DESCRIPTION,
    fifoLayersDeleted: 0,
    fifoLayersRecreated: 0,
    journalsCreated: 0,
    journalsModified: 0,
    journalsDeleted: 0,
    purchaseReturnsAffected: 0,
    historicalPurchaseReturnsRewritten: 0,
    inconsistencies,
    executable: false,
    fingerprint: "",
  };
}

function previewFailure(error: unknown): string {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if (current instanceof PreviewRollback) return "";
    if (current instanceof AccountingError) return current.message;
    current = current.cause;
  }
  const message = error instanceof Error ? error.message : "Sync preview မအောင်ပါ";
  if (/postgres(ql)?:\/\//i.test(message) || /password/i.test(message)) return "Sync preview မအောင်ပါ";
  return message.slice(0, 300);
}

function takenPreview(error: unknown): SyncPreview | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if (current instanceof PreviewRollback) return current.preview;
    current = current.cause;
  }
  return null;
}

type JournalSnap = { sourceType: string; fingerprint: string; legacyPurchaseReturn: boolean };

function lineText(value: { toString(): string }): string {
  return value.toString();
}

async function operationalSnapshot(db: Db): Promise<{ layers: Set<string>; journals: Map<string, JournalSnap> }> {
  const layers = await db.inventoryCostLayer.findMany({ select: { id: true } });
  const journals = await db.journalEntry.findMany({
    where: { sourceType: { in: [...OPERATIONAL_SOURCE_TYPES] } },
    select: {
      id: true,
      sourceType: true,
      entryDate: true,
      memo: true,
      lines: {
        orderBy: { sortOrder: "asc" },
        select: {
          sortOrder: true,
          accountId: true,
          debit: true,
          credit: true,
          memo: true,
          account: { select: { code: true } },
        },
      },
    },
  });
  const journalMap = new Map<string, JournalSnap>();
  for (const journal of journals) {
    const fingerprint = [
      dateStr(journal.entryDate),
      journal.memo,
      ...journal.lines.map(
        (line) =>
          `${line.sortOrder}|${line.accountId}|${line.account.code}|${lineText(line.debit)}|${lineText(line.credit)}|${line.memo ?? ""}`,
      ),
    ].join("\n");
    journalMap.set(journal.id, {
      sourceType: journal.sourceType,
      fingerprint,
      legacyPurchaseReturn: journal.sourceType === "PURCHASE_RETURN" && journal.lines.some((line) => line.account.code === "5000"),
    });
  }
  return { layers: new Set(layers.map((layer) => layer.id)), journals: journalMap };
}

function compareOperational(before: { layers: Set<string>; journals: Map<string, JournalSnap> }, after: { layers: Set<string>; journals: Map<string, JournalSnap> }): SyncPreview {
  let fifoLayersDeleted = 0;
  for (const id of before.layers) if (!after.layers.has(id)) fifoLayersDeleted += 1;
  let fifoLayersRecreated = 0;
  for (const id of after.layers) if (!before.layers.has(id)) fifoLayersRecreated += 1;
  let journalsCreated = 0;
  let journalsModified = 0;
  let journalsDeleted = 0;
  let purchaseReturnsAffected = 0;
  let historicalPurchaseReturnsRewritten = 0;
  for (const [id, row] of before.journals) {
    const next = after.journals.get(id);
    if (!next) journalsDeleted += 1;
    else if (next.fingerprint !== row.fingerprint) journalsModified += 1;
    const changed = !next || next.fingerprint !== row.fingerprint;
    if (row.sourceType === "PURCHASE_RETURN" && changed) purchaseReturnsAffected += 1;
    if (row.legacyPurchaseReturn && changed) historicalPurchaseReturnsRewritten += 1;
  }
  for (const [id, row] of after.journals) {
    if (before.journals.has(id)) continue;
    journalsCreated += 1;
    if (row.sourceType === "PURCHASE_RETURN") purchaseReturnsAffected += 1;
  }
  const fingerprint = hashSyncPreviewFingerprint(
    {
      fifoLayersDeleted,
      fifoLayersRecreated,
      journalsCreated,
      journalsModified,
      journalsDeleted,
      purchaseReturnsAffected,
      historicalPurchaseReturnsRewritten,
    },
    [...after.journals.values()].map((row) => row.fingerprint),
  );
  return {
    description: SYNC_DESCRIPTION,
    fifoLayersDeleted,
    fifoLayersRecreated,
    journalsCreated,
    journalsModified,
    journalsDeleted,
    purchaseReturnsAffected,
    historicalPurchaseReturnsRewritten,
    inconsistencies: [],
    executable: true,
    fingerprint,
  };
}

/** Runs the operational rebuild inside a transaction that always rolls back. */
export async function previewOperationalJournals(): Promise<SyncPreview> {
  try {
    await prisma.$transaction(
      async (tx) => {
        const before = await operationalSnapshot(tx);
        await syncOperationalOn(tx);
        const after = await operationalSnapshot(tx);
        const preview = compareOperational(before, after);
        const journals = await tx.journalEntry.findMany({
          where: { sourceType: { in: [...OPERATIONAL_SOURCE_TYPES] } },
          select: { id: true, lines: { select: { debit: true, credit: true } } },
        });
        for (const journal of journals) {
          let debit = new Prisma.Decimal(0);
          let credit = new Prisma.Decimal(0);
          for (const line of journal.lines) {
            debit = debit.add(line.debit);
            credit = credit.add(line.credit);
          }
          if (!debit.equals(credit) && preview.inconsistencies.length < 20) {
            preview.inconsistencies.push(`ဂျာနယ် ${journal.id} ၏ debit နှင့် credit မညီပါ`);
          }
        }
        if (preview.inconsistencies.length) preview.executable = false;
        throw new PreviewRollback(preview);
      },
      { timeout: 300_000, maxWait: 20_000 },
    );
  } catch (error) {
    const preview = takenPreview(error);
    if (preview) return preview;
    return emptyPreview([previewFailure(error) || "Sync preview မအောင်ပါ"]);
  }
  return emptyPreview(["Sync preview မပြီးပါ"]);
}

function assertType(type: string): AccountType {
  if (!ACCOUNT_TYPES.includes(type as AccountType)) {
    throw new AccountingError(400, "စာရင်းအမျိုးအစား မမှန်ပါ");
  }
  return type as AccountType;
}

function mapAccount(
  account: {
    id: string;
    code: string;
    name: string;
    type: string;
    systemRole: string | null;
    description: string | null;
    active: boolean;
    sortOrder: number;
  },
  debit: Prisma.Decimal,
  credit: Prisma.Decimal,
) {
  const shown = presentBalance(account.type, debit, credit);
  return {
    id: account.id,
    code: account.code,
    name: account.name,
    type: account.type,
    systemRole: account.systemRole,
    description: account.description,
    active: account.active,
    sortOrder: account.sortOrder,
    balance: shown.balance,
    side: shown.side,
  };
}

export async function listAccounts() {
  const [accounts, sums] = await Promise.all([
    prisma.account.findMany({ orderBy: [{ sortOrder: "asc" }, { code: "asc" }] }),
    prisma.journalLine.groupBy({
      by: ["accountId"],
      _sum: { debit: true, credit: true },
    }),
  ]);
  const byId = new Map(sums.map((row) => [row.accountId, row]));
  return accounts.map((account) => {
    const sum = byId.get(account.id);
    return mapAccount(account, money(sum?._sum.debit ?? 0), money(sum?._sum.credit ?? 0));
  });
}

export async function createAccount(input: {
  code: string;
  name: string;
  type: string;
  description?: string | null;
}) {
  const code = input.code.trim();
  const name = input.name.trim();
  if (!code || !name) throw new AccountingError(400, "ကုဒ်နှင့် အမည် လိုအပ်သည်");
  const type = assertType(input.type);
  const max = await prisma.account.aggregate({ _max: { sortOrder: true } });
  try {
    const created = await prisma.account.create({
      data: {
        code,
        name,
        type,
        description: input.description?.trim() || null,
        sortOrder: (max._max.sortOrder ?? 0) + 10,
      },
    });
    return mapAccount(created, ZERO, ZERO);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new AccountingError(400, "စာရင်းကုဒ် ရှိပြီးသား");
    }
    throw error;
  }
}

export async function updateAccount(
  id: string,
  input: { code?: string; name?: string; type?: string; description?: string | null; active?: boolean },
) {
  const existing = await prisma.account.findUnique({ where: { id } });
  if (!existing) throw new AccountingError(404, "စာရင်း မတွေ့ပါ");
  if (existing.systemRole && input.active === false) {
    throw new AccountingError(400, "စနစ်စာရင်းကို ပိတ်လို့ မရပါ");
  }
  if (input.type && input.type !== existing.type) {
    if (existing.systemRole) throw new AccountingError(400, "စနစ်စာရင်း အမျိုးအစား ပြောင်းလို့ မရပါ");
    const used = await prisma.journalLine.count({ where: { accountId: id } });
    if (used > 0) throw new AccountingError(400, "ဂျာနယ်တင်ပြီးသား စာရင်းအမျိုးအစား ပြောင်းလို့ မရပါ");
  }
  try {
    const updated = await prisma.account.update({
      where: { id },
      data: {
        ...(input.code !== undefined ? { code: input.code.trim() } : {}),
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.type !== undefined ? { type: assertType(input.type) } : {}),
        ...(input.description !== undefined ? { description: input.description?.trim() || null } : {}),
        ...(input.active !== undefined ? { active: input.active } : {}),
      },
    });
    return mapAccount(updated, ZERO, ZERO);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new AccountingError(400, "စာရင်းကုဒ် ရှိပြီးသား");
    }
    throw error;
  }
}

export async function deleteAccount(id: string) {
  const existing = await prisma.account.findUnique({ where: { id } });
  if (!existing) throw new AccountingError(404, "စာရင်း မတွေ့ပါ");
  if (existing.systemRole) throw new AccountingError(400, "စနစ်စာရင်းကို ဖျက်လို့ မရပါ");
  const used = await prisma.journalLine.count({ where: { accountId: id } });
  if (used > 0) throw new AccountingError(400, "ဂျာနယ်ရှိနေသော စာရင်းကို ဖျက်လို့ မရပါ။ ပိတ်ထားနိုင်သည်");
  await prisma.account.delete({ where: { id } });
}

const journalInclude = {
  lines: {
    orderBy: { sortOrder: "asc" as const },
    include: { account: { select: { id: true, code: true, name: true, type: true } } },
  },
};

function documentPath(sourceType: string, sourceId: string | null): string | null {
  if (!sourceId) return null;
  if (sourceType === "PURCHASE") return `/purchases/transactions/${sourceId}`;
  if (sourceType === "SALE") return `/sales/transactions/${sourceId}`;
  return null;
}

function mapJournal(entry: {
  id: string;
  number: number;
  entryDate: Date;
  memo: string;
  sourceType: string;
  sourceId: string | null;
  lines: {
    id: string;
    debit: Prisma.Decimal;
    credit: Prisma.Decimal;
    memo: string | null;
    account: { id: string; code: string; name: string; type: string };
  }[];
}) {
  return {
    id: entry.id,
    number: entry.number,
    reference: `JNL-${String(entry.number).padStart(5, "0")}`,
    entryDate: dateStr(entry.entryDate),
    memo: entry.memo,
    sourceType: entry.sourceType,
    sourceId: entry.sourceId,
    documentPath: documentPath(entry.sourceType, entry.sourceId),
    lines: entry.lines.map((line) => ({
      id: line.id,
      accountId: line.account.id,
      accountCode: line.account.code,
      accountName: line.account.name,
      accountType: line.account.type,
      debit: decStr(line.debit),
      credit: decStr(line.credit),
      memo: line.memo,
    })),
  };
}

export async function listJournal(from?: string, to?: string) {
  const where =
    from || to
      ? {
          entryDate: {
            ...(from ? { gte: parseDateOnly(from) } : {}),
            ...(to ? { lte: parseDateOnly(to) } : {}),
          },
        }
      : {};
  if (!from && !to) {
    const latest = await prisma.journalEntry.findMany({
      include: journalInclude,
      orderBy: [{ entryDate: "desc" }, { number: "desc" }],
      take: 300,
    });
    return latest.reverse().map(mapJournal);
  }
  const rows = await prisma.journalEntry.findMany({
    where,
    include: journalInclude,
    orderBy: [{ entryDate: "asc" }, { number: "asc" }],
  });
  return rows.map(mapJournal);
}

export async function getJournal(id: string) {
  const row = await prisma.journalEntry.findUnique({ where: { id }, include: journalInclude });
  if (!row) throw new AccountingError(404, "ဂျာနယ် မတွေ့ပါ");
  return mapJournal(row);
}

function parseDraftLines(
  lines: { accountId: string; debit?: number | string; credit?: number | string; memo?: string | null }[],
): DraftLine[] {
  const parsed: DraftLine[] = [];
  for (const line of lines) {
    let debit: Prisma.Decimal;
    let credit: Prisma.Decimal;
    try {
      debit = line.debit == null || line.debit === "" ? ZERO : money(line.debit);
      credit = line.credit == null || line.credit === "" ? ZERO : money(line.credit);
    } catch {
      throw new AccountingError(400, "ပမာဏ မမှန်ပါ");
    }
    if (debit.lt(0) || credit.lt(0)) throw new AccountingError(400, "ပမာဏ အနုတ်မဖြစ်ရ");
    if (debit.gt(0) && credit.gt(0)) {
      throw new AccountingError(400, "တစ်ကြောင်းမှာ Debit သို့မဟုတ် Credit တစ်ဖက်သာ ထည့်ပါ");
    }
    if (debit.eq(0) && credit.eq(0)) continue;
    parsed.push({
      accountId: line.accountId,
      debit,
      credit,
      memo: line.memo?.trim() || null,
    });
  }
  if (parsed.length < 2) throw new AccountingError(400, "အနည်းဆုံး စာရင်း ၂ ကြောင်း လိုအပ်သည်");
  const debitSum = parsed.reduce((sum, line) => sum.add(line.debit), ZERO);
  const creditSum = parsed.reduce((sum, line) => sum.add(line.credit), ZERO);
  if (!debitSum.eq(creditSum)) {
    throw new AccountingError(400, "Debit စုစုပေါင်းနှင့် Credit စုစုပေါင်း ညီရမယ်");
  }
  return parsed;
}

async function assertActiveAccounts(lines: DraftLine[]) {
  const ids = [...new Set(lines.map((line) => line.accountId))];
  const accounts = await prisma.account.findMany({
    where: { id: { in: ids } },
    select: { id: true, active: true },
  });
  if (accounts.length !== ids.length) throw new AccountingError(400, "စာရင်း မတွေ့ပါ");
  if (accounts.some((account) => !account.active)) {
    throw new AccountingError(400, "ပိတ်ထားသော စာရင်းကို သုံးလို့ မရပါ");
  }
}

export async function createManualJournal(input: {
  entryDate: string;
  memo: string;
  lines: { accountId: string; debit?: number | string; credit?: number | string; memo?: string | null }[];
}) {
  const memo = input.memo.trim();
  if (!memo) throw new AccountingError(400, "မှတ်ချက် လိုအပ်သည်");
  const lines = parseDraftLines(input.lines);
  await assertActiveAccounts(lines);
  const entryDate = parseDateOnly(input.entryDate);
  const sourceId = `manual-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  await replaceJournal(prisma, {
    sourceType: "MANUAL",
    sourceId,
    entryDate,
    memo: clip(memo),
    lines,
  });
  const created = await prisma.journalEntry.findUnique({
    where: { sourceType_sourceId: { sourceType: "MANUAL", sourceId } },
    include: journalInclude,
  });
  if (!created) throw new AccountingError(500, "ဂျာနယ် မသိမ်းနိုင်ပါ");
  return mapJournal(created);
}

export async function updateManualJournal(
  id: string,
  input: {
    entryDate: string;
    memo: string;
    lines: { accountId: string; debit?: number | string; credit?: number | string; memo?: string | null }[];
  },
) {
  const existing = await prisma.journalEntry.findUnique({ where: { id } });
  if (!existing) throw new AccountingError(404, "ဂျာနယ် မတွေ့ပါ");
  if (existing.sourceType !== "MANUAL" || !existing.sourceId) {
    throw new AccountingError(400, "အလိုအလျောက် တင်ထားသော ဂျာနယ်ကို ဒီမှာ ပြင်လို့ မရပါ");
  }
  const memo = input.memo.trim();
  if (!memo) throw new AccountingError(400, "မှတ်ချက် လိုအပ်သည်");
  const lines = parseDraftLines(input.lines);
  await assertActiveAccounts(lines);
  const entryDate = parseDateOnly(input.entryDate);
  const sourceId = existing.sourceId;
  await prisma.$transaction(async (tx) => {
    await assertNotBankMatched(tx, "JOURNAL", [id]);
    await replaceJournal(tx, {
      sourceType: "MANUAL",
      sourceId,
      entryDate,
      memo: clip(memo),
      lines,
    });
  });
  const updated = await prisma.journalEntry.findUnique({ where: { id }, include: journalInclude });
  if (!updated) throw new AccountingError(500, "ဂျာနယ် မသိမ်းနိုင်ပါ");
  return mapJournal(updated);
}

export async function deleteManualJournal(id: string) {
  const existing = await prisma.journalEntry.findUnique({ where: { id } });
  if (!existing) throw new AccountingError(404, "ဂျာနယ် မတွေ့ပါ");
  if (existing.sourceType !== "MANUAL") {
    throw new AccountingError(400, "အလိုအလျောက် တင်ထားသော ဂျာနယ်ကို ဖျက်လို့ မရပါ");
  }
  await prisma.$transaction(async (tx) => {
    await assertNotBankMatched(tx, "JOURNAL", [id]);
    await lockKey(tx, "journal-number");
    await tx.journalEntry.delete({ where: { id } });
  });
}

async function sumsByAccount(where: Prisma.JournalLineWhereInput) {
  const rows = await prisma.journalLine.groupBy({
    by: ["accountId"],
    where,
    _sum: { debit: true, credit: true },
  });
  return new Map(
    rows.map((row) => [row.accountId, { debit: money(row._sum.debit ?? 0), credit: money(row._sum.credit ?? 0) }]),
  );
}

export async function trialBalance(asOf: string) {
  const date = parseDateOnly(asOf);
  const [accounts, sums] = await Promise.all([
    prisma.account.findMany({ orderBy: [{ code: "asc" }] }),
    sumsByAccount({ entry: { entryDate: { lte: date } } }),
  ]);
  let totalDebit = ZERO;
  let totalCredit = ZERO;
  const rows = [];
  for (const account of accounts) {
    const sum = sums.get(account.id) ?? { debit: ZERO, credit: ZERO };
    const net = sum.debit.sub(sum.credit);
    if (net.eq(0)) continue;
    const debit = net.gt(0) ? net : ZERO;
    const credit = net.lt(0) ? net.abs() : ZERO;
    totalDebit = totalDebit.add(debit);
    totalCredit = totalCredit.add(credit);
    rows.push({
      accountId: account.id,
      code: account.code,
      name: account.name,
      type: account.type,
      debit: debit.toFixed(2),
      credit: credit.toFixed(2),
    });
  }
  return {
    asOf,
    rows,
    totalDebit: totalDebit.toFixed(2),
    totalCredit: totalCredit.toFixed(2),
    balanced: totalDebit.eq(totalCredit),
  };
}

export async function profitAndLoss(from: string, to: string) {
  const accounts = await prisma.account.findMany({
    where: { type: { in: ["INCOME", "EXPENSE"] } },
    orderBy: [{ code: "asc" }],
  });
  const sums = await sumsByAccount({
    entry: { entryDate: { gte: parseDateOnly(from), lte: parseDateOnly(to) } },
    accountId: { in: accounts.map((account) => account.id) },
  });
  const income = [];
  const expense = [];
  let totalIncome = ZERO;
  let totalExpense = ZERO;
  let salesIncome = ZERO;
  let cogsExpense = ZERO;
  for (const account of accounts) {
    const sum = sums.get(account.id) ?? { debit: ZERO, credit: ZERO };
    if (account.type === "INCOME") {
      const amount = sum.credit.sub(sum.debit);
      if (amount.eq(0)) continue;
      totalIncome = totalIncome.add(amount);
      if (account.systemRole === "SALES") salesIncome = salesIncome.add(amount);
      income.push({ accountId: account.id, code: account.code, name: account.name, amount: amount.toFixed(2) });
    } else {
      const amount = sum.debit.sub(sum.credit);
      if (amount.eq(0)) continue;
      totalExpense = totalExpense.add(amount);
      if (account.systemRole === "COGS") cogsExpense = cogsExpense.add(amount);
      expense.push({ accountId: account.id, code: account.code, name: account.name, amount: amount.toFixed(2) });
    }
  }
  return {
    from,
    to,
    income,
    expense,
    totalIncome: totalIncome.toFixed(2),
    totalExpense: totalExpense.toFixed(2),
    netProfit: totalIncome.sub(totalExpense).toFixed(2),
    grossProfit: salesIncome.sub(cogsExpense).toFixed(2),
    cogs: cogsExpense.toFixed(2),
    basis: "FIFO" as const,
    inventoryValuation: "FIFO" as const,
    note: "အရောင်းဝင်ငွေမှ FIFO ကုန်ကျစရိတ်ကို နှုတ်ထားသည်။ ပစ္စည်းအဝယ်ကို ကုန်လက်ကျန်ထဲ တင်သည်။ အဖွင့်ကုန်လက်ကျန်ကို အဖွင့်လက်ကျန်အရင်း 3100 နှင့် ချိတ်သည်။ ပေးရန်ကျန်ပြီး supplier သိမှသာ ထိုအပိုင်းကို ပေးရန်သို့ တင်သည်။ ဂိုဒေါင်လွှဲပြောင်းခ မပါ။",
  };
}

export async function balanceSheet(asOf: string) {
  const date = parseDateOnly(asOf);
  const [accounts, sums] = await Promise.all([
    prisma.account.findMany({ orderBy: [{ code: "asc" }] }),
    sumsByAccount({ entry: { entryDate: { lte: date } } }),
  ]);
  const assets = [];
  const liabilities = [];
  const equity = [];
  let totalAssets = ZERO;
  let totalLiabilities = ZERO;
  let totalEquityAccounts = ZERO;
  let earnings = ZERO;
  for (const account of accounts) {
    const sum = sums.get(account.id) ?? { debit: ZERO, credit: ZERO };
    if (account.type === "INCOME") {
      earnings = earnings.add(sum.credit.sub(sum.debit));
      continue;
    }
    if (account.type === "EXPENSE") {
      earnings = earnings.sub(sum.debit.sub(sum.credit));
      continue;
    }
    const amount = normalDebit(account.type) ? sum.debit.sub(sum.credit) : sum.credit.sub(sum.debit);
    if (amount.eq(0)) continue;
    const row = { accountId: account.id, code: account.code, name: account.name, amount: amount.toFixed(2) };
    if (account.type === "ASSET") {
      totalAssets = totalAssets.add(amount);
      assets.push(row);
    } else if (account.type === "LIABILITY") {
      totalLiabilities = totalLiabilities.add(amount);
      liabilities.push(row);
    } else {
      totalEquityAccounts = totalEquityAccounts.add(amount);
      equity.push(row);
    }
  }
  const totalEquity = totalEquityAccounts.add(earnings);
  const totalLiabilitiesAndEquity = totalLiabilities.add(totalEquity);
  return {
    asOf,
    assets,
    liabilities,
    equity,
    currentEarnings: earnings.toFixed(2),
    totalAssets: totalAssets.toFixed(2),
    totalLiabilities: totalLiabilities.toFixed(2),
    totalEquity: totalEquity.toFixed(2),
    totalLiabilitiesAndEquity: totalLiabilitiesAndEquity.toFixed(2),
    balanced: totalAssets.eq(totalLiabilitiesAndEquity),
  };
}

export async function generalLedger(accountId: string, from?: string, to?: string) {
  const account = await prisma.account.findUnique({ where: { id: accountId } });
  if (!account) throw new AccountingError(404, "စာရင်း မတွေ့ပါ");
  const openingSums = from
    ? await sumsByAccount({ accountId, entry: { entryDate: { lt: parseDateOnly(from) } } })
    : new Map();
  const opening = openingSums.get(accountId) ?? { debit: ZERO, credit: ZERO };
  let running = opening.debit.sub(opening.credit);
  const lines = await prisma.journalLine.findMany({
    where: {
      accountId,
      ...(from || to
        ? {
            entry: {
              entryDate: {
                ...(from ? { gte: parseDateOnly(from) } : {}),
                ...(to ? { lte: parseDateOnly(to) } : {}),
              },
            },
          }
        : {}),
    },
    include: { entry: true },
    orderBy: [{ entry: { entryDate: "asc" } }, { entry: { number: "asc" } }, { sortOrder: "asc" }],
  });
  const rows = lines.map((line) => {
    const debit = money(line.debit);
    const credit = money(line.credit);
    running = running.add(debit).sub(credit);
    const shown = presentBalance(account.type, running.gte(0) ? running : ZERO, running.lt(0) ? running.abs() : ZERO);
    return {
      lineId: line.id,
      entryId: line.entryId,
      entryDate: dateStr(line.entry.entryDate),
      reference: `JNL-${String(line.entry.number).padStart(5, "0")}`,
      memo: line.entry.memo,
      lineMemo: line.memo,
      sourceType: line.entry.sourceType,
      documentPath: documentPath(line.entry.sourceType, line.entry.sourceId),
      debit: debit.toFixed(2),
      credit: credit.toFixed(2),
      balance: shown.balance,
      side: shown.side,
    };
  });
  const openingShown = presentBalance(account.type, opening.debit, opening.credit);
  const closingShown = presentBalance(
    account.type,
    running.gte(0) ? running : ZERO,
    running.lt(0) ? running.abs() : ZERO,
  );
  return {
    account: {
      id: account.id,
      code: account.code,
      name: account.name,
      type: account.type,
    },
    from: from ?? null,
    to: to ?? null,
    opening: openingShown.balance,
    openingSide: openingShown.side,
    closing: closingShown.balance,
    closingSide: closingShown.side,
    rows,
  };
}
