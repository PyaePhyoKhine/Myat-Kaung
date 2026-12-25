import { Prisma } from "@prisma/client";
import { RequestError } from "./http.js";

const MONEY = /^(?:0|[1-9]\d*)(?:\.(\d+))?$/;

function textFromNumber(value: number): string | null {
  if (!Number.isFinite(value)) return null;
  const text = value.toString();
  if (/[eE]/.test(text)) return null;
  return text;
}

/** Expense amounts are Decimal(18, 2): at most 16 integer digits and 2 fraction digits. */
export function parseExpenseAmount(value: unknown): Prisma.Decimal {
  const text = typeof value === "string" ? value.trim() : typeof value === "number" ? textFromNumber(value) : null;
  if (text == null || !MONEY.test(text)) throw new RequestError(400, "ပမာဏ မမှန်ပါ");
  const [integer, fraction = ""] = text.split(".");
  if (fraction.length > 2) throw new RequestError(400, "ပမာဏသည် ဒသမ ၂ လုံးထက် မပိုရ");
  if ((integer ?? "").length > 16) throw new RequestError(400, "ပမာဏသည် ခွင့်ပြုအကန့်အသတ်ထက် ကြီးနေသည်");
  const amount = new Prisma.Decimal(text);
  if (!amount.isFinite() || amount.lte(0)) throw new RequestError(400, "ပမာဏ 0 ထက်များရမည်");
  return amount;
}
