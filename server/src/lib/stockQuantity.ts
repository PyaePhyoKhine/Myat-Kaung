import { Prisma } from "@prisma/client";
import { RequestError } from "./http.js";

const STOCK_QTY = /^(?:0|[1-9]\d*)(?:\.(\d+))?$/;

function textFromNumber(value: number): string | null {
  if (!Number.isFinite(value)) return null;
  const text = value.toString();
  if (/[eE]/.test(text)) return null;
  return text;
}

export function parseStockQuantity(value: unknown, options?: { allowZero?: boolean }): Prisma.Decimal {
  const text = typeof value === "string" ? value.trim() : typeof value === "number" ? textFromNumber(value) : null;
  if (text == null || !STOCK_QTY.test(text)) {
    throw new RequestError(400, "အရေအတွက် မမှန်ပါ");
  }
  const [integer, fraction = ""] = text.split(".");
  if (fraction.length > 6) throw new RequestError(400, "အရေအတွက်သည် ဒသမ ၆ လုံးထက် မပိုရ");
  if ((integer ?? "").length > 12) throw new RequestError(400, "အရေအတွက်သည် ခွင့်ပြုအကန့်အသတ်ထက် ကြီးနေသည်");
  const qty = new Prisma.Decimal(text);
  if (!qty.isFinite() || qty.lt(0)) throw new RequestError(400, "အရေအတွက် အနုတ်မဖြစ်ရ");
  if (!options?.allowZero && qty.lte(0)) throw new RequestError(400, "အရေအတွက်သည် ၀ ထက်များရမည်");
  return qty;
}
