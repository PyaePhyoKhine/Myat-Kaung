export const ACCOUNT_TYPES = [
  ["ASSET", "ပိုင်ဆိုင်မှု"],
  ["LIABILITY", "ပေးရန်တာဝန်"],
  ["EQUITY", "အရင်းအနှီး"],
  ["INCOME", "ဝင်ငွေ"],
  ["EXPENSE", "စရိတ်"],
] as const;

export const SOURCE_LABELS: Record<string, string> = {
  MANUAL: "ကိုယ်တိုင်",
  PURCHASE: "အဝယ်",
  PURCHASE_PAYMENT: "အဝယ်ငွေပေး",
  SALE: "အရောင်း",
  SALE_PAYMENT: "အရောင်းငွေရ",
};

export function accountTypeLabel(type: string): string {
  return ACCOUNT_TYPES.find(([code]) => code === type)?.[1] ?? type;
}

export function fmtMoney(value: string | number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

export function todayLocal(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function monthStartLocal(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return `${d.getFullYear()}-${m}-01`;
}

export function cents(value: string): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}
