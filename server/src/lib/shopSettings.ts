import { todayIsoYangon } from "./dates.js";
import { RequestError } from "./http.js";
import { prisma, type Db } from "./prisma.js";

export const NEGATIVE_STOCK_MODES = ["BLOCK", "WARN", "ALLOW"] as const;
export const DEFAULT_DATE_MODES = ["LAST_USED", "TODAY"] as const;
export const DEFAULT_SETTLEMENTS = ["FULL_CREDIT", "CASH_DOWN", "PARTIAL_PAY", "CASH_DOWN_PCT"] as const;

export type NegativeStockMode = (typeof NEGATIVE_STOCK_MODES)[number];
export type DefaultDateMode = (typeof DEFAULT_DATE_MODES)[number];
export type DefaultSettlement = (typeof DEFAULT_SETTLEMENTS)[number];

export type ShopSettingsView = {
  overdueAfterDays: number | null;
  requireExpenseReceipt: boolean;
  negativeStockMode: NegativeStockMode;
  defaultDateMode: DefaultDateMode;
  defaultSettlement: DefaultSettlement;
};

function asNegativeStockMode(value: string | null | undefined): NegativeStockMode {
  return value === "WARN" || value === "ALLOW" ? value : "BLOCK";
}

function asDefaultDateMode(value: string | null | undefined): DefaultDateMode {
  return value === "LAST_USED" ? "LAST_USED" : "TODAY";
}

function asDefaultSettlement(value: string | null | undefined): DefaultSettlement {
  if (value === "CASH_DOWN" || value === "PARTIAL_PAY" || value === "CASH_DOWN_PCT") return value;
  return "FULL_CREDIT";
}

export function shopSettingsView(row: {
  overdueAfterDays: number | null;
  requireExpenseReceipt: boolean;
  negativeStockMode?: string | null;
  defaultDateMode?: string | null;
  defaultSettlement?: string | null;
} | null): ShopSettingsView {
  return {
    overdueAfterDays: row?.overdueAfterDays ?? null,
    requireExpenseReceipt: row?.requireExpenseReceipt ?? false,
    negativeStockMode: asNegativeStockMode(row?.negativeStockMode),
    defaultDateMode: asDefaultDateMode(row?.defaultDateMode),
    defaultSettlement: asDefaultSettlement(row?.defaultSettlement),
  };
}

export async function loadShopSettings(db: Db = prisma): Promise<ShopSettingsView> {
  const row = await db.shopSetting.findUnique({ where: { id: "shop" } });
  return shopSettingsView(row);
}

export async function defaultCashMoneyAccountId(db: Db = prisma): Promise<string> {
  const cash = await db.account.findFirst({
    where: { OR: [{ systemRole: "CASH" }, { code: "1000" }] },
    select: { id: true, name: true },
  });
  if (!cash) throw new Error("ငွေသားစာရင်း 1000 မရှိပါ");
  const linked = await db.moneyAccount.findUnique({ where: { accountId: cash.id }, select: { id: true } });
  if (linked) return linked.id;
  const created = await db.moneyAccount.create({
    data: { name: cash.name || "ငွေသား", kind: "CASH", accountId: cash.id },
    select: { id: true },
  });
  return created.id;
}

export async function resolveMoneyAccountId(
  db: Db,
  moneyAccountId: string | null | undefined,
): Promise<string> {
  if (moneyAccountId) {
    const row = await db.moneyAccount.findUnique({ where: { id: moneyAccountId }, select: { id: true, active: true } });
    if (!row || !row.active) throw new RequestError(400, "ငွေသား/ဘဏ်အကောင့် မတွေ့ပါ");
    return row.id;
  }
  return defaultCashMoneyAccountId(db);
}

export async function defaultVoucherDate(userId: string, db: Db = prisma): Promise<string> {
  const settings = await loadShopSettings(db);
  if (settings.defaultDateMode === "LAST_USED") {
    const user = await db.user.findUnique({ where: { id: userId }, select: { lastUsedVoucherDate: true } });
    if (user?.lastUsedVoucherDate) return user.lastUsedVoucherDate.toISOString().slice(0, 10);
  }
  return todayIsoYangon();
}

export async function rememberVoucherDate(userId: string, isoDate: string, db: Db = prisma): Promise<void> {
  await db.user.update({
    where: { id: userId },
    data: { lastUsedVoucherDate: new Date(`${isoDate}T12:00:00.000Z`) },
  });
}
