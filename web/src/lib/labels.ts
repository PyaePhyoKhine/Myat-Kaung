/** Inventory / merchandise master (ကုန်ပစ္စည်း). */
export const ITEMS_MASTER_LABEL = "ကုန်ပစ္စည်း";

type UnitChoice = { label: string; quantityInBase?: string | number | null };

/** Dropdown text: ဖာ (1 = 48 လုံး). Base unit stays as its name. */
export function unitChoiceLabel(unit: UnitChoice, siblings?: UnitChoice[]): string {
  const qty = Number(unit.quantityInBase);
  if (!Number.isFinite(qty) || qty === 1) return unit.label;
  const base = siblings?.find((u) => Number(u.quantityInBase) === 1);
  const n = Number.isInteger(qty) ? String(qty) : String(qty);
  return base?.label ? `${unit.label} (1 = ${n} ${base.label})` : `${unit.label} (${n})`;
}

/** StockAdjustment.adjustmentType. Unknown keys stay as the raw value. */
export const STOCK_ADJUSTMENT_LABELS: Record<string, string> = {
  DAMAGE: "ပျက်စီး (−)",
  LOSS: "ဆုံးရှုံး (−)",
  MANUAL_PLUS: "လက်ဖြင့်တိုး (+)",
  MANUAL_MINUS: "လက်ဖြင့်လျှော့ (−)",
};

/** StockLedgerEntry.sourceType from server/src/lib/stockLedger.ts. */
export const STOCK_LEDGER_ENTRY_LABELS: Record<string, string> = {
  PURCHASE_LINE: "အဝယ်",
  SALE_LINE: "အရောင်း",
  STOCK_ADJUSTMENT: "ချိန်ညှိ",
  TRANSFER_OUT: "လွှဲထုတ်",
  TRANSFER_IN: "လွှဲသွင်း",
  OPENING_LINE: "အဖွင့်လက်ကျန်",
  SALES_RETURN: "အရောင်းပြန်",
  PURCHASE_RETURN: "အဝယ်ပြန်",
  LOAN_OUT: "ချေးထုတ်",
  LOAN_IN: "ချေးယူ",
};

/** MoneyAccount.kind. */
export const MONEY_ACCOUNT_KIND_LABELS: Record<string, string> = {
  CASH: "ငွေသား",
  BANK: "ဘဏ်",
};

function labelFrom(map: Record<string, string>, value: string): string {
  return map[value] ?? value;
}

export function stockAdjustmentLabel(type: string): string {
  return labelFrom(STOCK_ADJUSTMENT_LABELS, type);
}

export function stockLedgerEntryLabel(type: string): string {
  return labelFrom(STOCK_LEDGER_ENTRY_LABELS, type);
}

export function moneyAccountKindLabel(kind: string): string {
  return labelFrom(MONEY_ACCOUNT_KIND_LABELS, kind);
}

/** AuditLog.action values written by server `auditFromRequest` (and the receipt recovery log). */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  CREATE: "ဖန်တီး",
  UPDATE: "ပြင်",
  DELETE: "ဖျက်",
};

/** AuditLog.resource values from the server routes. Unknown keys stay as the raw value. */
export const AUDIT_RESOURCE_LABELS: Record<string, string> = {
  sale_transaction: "အရောင်းဘောက်ချာ",
  sale_line: "အရောင်းစာကြောင်း",
  sale_payment: "အရောင်းငွေရ",
  purchase_transaction: "အဝယ်ဘောက်ချာ",
  purchase_line: "အဝယ်စာကြောင်း",
  purchase_payment: "အဝယ်ငွေပေး",
  opening_stock: "အဖွင့်ကုန်လက်ကျန်",
  opening_stock_payment: "အဖွင့်လက်ကျန် ငွေပေး",
  expense: "အသုံးစရိတ်",
  expense_receipt: "အသုံးစရိတ်ပြေစာ",
  customer: "ဝယ်သူ/ဖောက်သည်",
  customer_import_preview: "ဖောက်သည်သွင်း ကြိုကြည့်",
  customer_import: "ဖောက်သည်သွင်း",
  supplier: "ဖြန့်ဖြူးရောင်းချသူ",
  supplier_import_preview: "ဖြန့်ဖြူးသူသွင်း ကြိုကြည့်",
  supplier_import: "ဖြန့်ဖြူးသူသွင်း",
  item: "ကုန်ပစ္စည်း",
  item_import_preview: "ကုန်ပစ္စည်းသွင်း ကြိုကြည့်",
  item_import: "ကုန်ပစ္စည်းသွင်း",
  item_unit: "ပစ္စည်းယူနစ်",
  item_units_replace: "ပစ္စည်းယူနစ် အစားထိုး",
  buyer: "ရောင်းပေးသူ/ဝယ်ပေးသူ",
  user: "အသုံးပြုသူ",
  sales_return: "အရောင်းပြန်",
  purchase_return: "အဝယ်ပြန်",
  shop_setting: "ဆိုင်ဆက်တင်",
  money_account: "ငွေသား/ဘဏ်",
  bank_reconciliation: "ဘဏ်ကိုက်ညှိ",
  inventory_location: "ဂိုဒေါင်",
  stock_transfer: "ပစ္စည်းလွှဲ",
  stock_adjustment: "လက်ကျန်ချိန်ညှိ",
  stock_ledger_rebuild: "လက်ကျန်စာရင်း ပြန်တည်",
  account: "စာရင်းကိုင်အကောင့်",
  accounting_sync: "စာရင်းကိုက်ညှိ",
  journal_entry: "ဂျာနယ်",
  database_backup: "Database backup",
  database_restore: "Database restore",
};

export function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? AUDIT_ACTION_LABELS[action.toUpperCase()] ?? action;
}

export function auditResourceLabel(resource: string): string {
  return labelFrom(AUDIT_RESOURCE_LABELS, resource);
}
