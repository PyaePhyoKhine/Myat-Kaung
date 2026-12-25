const PLAIN = /^-?(?:0|[1-9]\d*)(?:\.(\d+))?$/;

type Parts = { sign: bigint; int: bigint; scale: number };

function parts(raw: string): Parts | null {
  const text = raw.trim().replace(/,/g, "");
  if (!PLAIN.test(text)) return null;
  const negative = text.startsWith("-");
  const body = negative ? text.slice(1) : text;
  const [whole, frac = ""] = body.split(".");
  return { sign: negative ? -1n : 1n, int: BigInt(whole + frac), scale: frac.length };
}

function divRoundHalfUp(numer: bigint, denom: bigint): bigint {
  const neg = numer < 0n;
  const n = neg ? -numer : numer;
  const q = n / denom;
  const r = n % denom;
  const rounded = r * 2n >= denom ? q + 1n : q;
  return neg ? -rounded : rounded;
}

/** Line amount in cents, using the same half-up 2-decimal rounding as the server. */
export function lineAmountCents(qty: string, price: string, discount = "0"): bigint | null {
  const q = parts(qty);
  const p = parts(price);
  if (!q || !p || q.sign < 0n || p.sign < 0n || q.int <= 0n) return null;
  const discountText = discount.trim().replace(/,/g, "");
  const d = discountText === "" ? { sign: 1n, int: 0n, scale: 0 } : parts(discountText);
  if (!d || d.sign < 0n) return null;
  const hundred = 100n * 10n ** BigInt(d.scale);
  const dInt = d.int > hundred ? hundred : d.int;
  const numer = q.int * p.int * (hundred - dInt);
  const denom = 10n ** BigInt(q.scale + p.scale) * hundred;
  return divRoundHalfUp(numer * 100n, denom);
}

export function formatCents(cents: bigint): string {
  const neg = cents < 0n;
  const n = neg ? -cents : cents;
  return `${neg ? "-" : ""}${n / 100n}.${(n % 100n).toString().padStart(2, "0")}`;
}

/** (price / oldFactor) × newFactor, full precision, then half-up to 2 decimals. */
export function rescaleUnitPrice(price: string, oldFactor: string, newFactor: string): string | null {
  const amount = parts(price);
  const from = parts(oldFactor);
  const to = parts(newFactor);
  if (!amount || !from || !to || amount.sign < 0n || from.int <= 0n || to.int <= 0n || from.sign < 0n || to.sign < 0n) {
    return null;
  }
  const numer = amount.int * to.int * 10n ** BigInt(from.scale);
  const denom = from.int * 10n ** BigInt(amount.scale + to.scale);
  return formatCents(divRoundHalfUp(numer * 100n, denom));
}

export function lineAmountNumber(qty: string, price: string, discount = "0"): number | null {
  const cents = lineAmountCents(qty, price, discount);
  return cents == null ? null : Number(cents) / 100;
}

export function sumLineAmountNumbers(
  rows: { quantity: string; price: string; discount?: string }[],
): number {
  let cents = 0n;
  for (const row of rows) {
    const part = lineAmountCents(row.quantity, row.price, row.discount ?? "0");
    if (part != null) cents += part;
  }
  return Number(cents) / 100;
}

/** amount * part / whole, half-up to cents. */
export function moneyShareCents(amount: string, part: string, whole: string): bigint | null {
  const a = parts(amount);
  const p = parts(part);
  const w = parts(whole);
  if (!a || !p || !w || w.int === 0n || a.sign < 0n || p.sign < 0n || w.sign < 0n) return null;
  const numer = a.int * p.int * 10n ** BigInt(w.scale);
  const denom = w.int * 10n ** BigInt(a.scale + p.scale);
  return divRoundHalfUp(numer * 100n, denom);
}

/** True when a positive quantity and conversion round to zero at six decimal places. */
export function storedBaseQuantityIsZero(quantity: string, quantityInBase: string): boolean {
  const left = parts(quantity);
  const right = parts(quantityInBase);
  if (!left || !right || left.sign < 0n || right.sign < 0n || left.int <= 0n || right.int <= 0n) return false;
  const scale = left.scale + right.scale;
  const numer = left.int * right.int;
  const micros = scale <= 6 ? numer * 10n ** BigInt(6 - scale) : divRoundHalfUp(numer, 10n ** BigInt(scale - 6));
  return micros <= 0n;
}

export function isPositiveDecimal(value: string): boolean {
  const parsed = parts(value);
  return parsed != null && parsed.sign > 0n && parsed.int > 0n;
}

export function isNonNegativeDecimal(value: string): boolean {
  const parsed = parts(value);
  return parsed != null && parsed.sign > 0n;
}

/** Convert a quantity from one unit base factor into another, keeping decimal text. */
export function convertQtyByBase(quantity: string, fromBase: string, toBase: string): string | null {
  const q = parts(quantity);
  const from = parts(fromBase);
  const to = parts(toBase);
  if (!q || !from || !to || from.int <= 0n || to.int <= 0n || from.sign < 0n || to.sign < 0n) return null;
  const numer = q.sign * q.int * from.int * 10n ** BigInt(to.scale);
  const denom = to.int * 10n ** BigInt(q.scale + from.scale);
  const scaled = divRoundHalfUp(numer * 10n ** 6n, denom);
  const neg = scaled < 0n;
  const n = neg ? -scaled : scaled;
  const whole = n / 1_000_000n;
  const frac = (n % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

export function compareDecimal(left: string, right: string): number | null {
  const a = parts(left);
  const b = parts(right);
  if (!a || !b) return null;
  const scale = Math.max(a.scale, b.scale);
  const av = a.sign * a.int * 10n ** BigInt(scale - a.scale);
  const bv = b.sign * b.int * 10n ** BigInt(scale - b.scale);
  return av === bv ? 0 : av > bv ? 1 : -1;
}

export function canonDecimal(value: string): string {
  const text = value.trim().replace(/,/g, "");
  const parsed = parts(text);
  if (!parsed) return value.trim();
  const digits = parsed.int.toString().padStart(parsed.scale + 1, "0");
  const whole = digits.slice(0, digits.length - parsed.scale) || "0";
  const frac = parsed.scale === 0 ? "" : digits.slice(digits.length - parsed.scale).replace(/0+$/, "");
  const body = frac ? `${whole}.${frac}` : whole.replace(/^0+(?=\d)/, "");
  return parsed.sign < 0n && parsed.int !== 0n ? `-${body}` : body;
}

export function decimalField(value: string | number | null | undefined): string | null {
  if (typeof value === "string") return value.trim() === "" ? null : value.trim();
  return cellDecimalText(value);
}

export function cellDecimalText(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    const text = Object.is(value, -0) ? "0" : String(value);
    if (/e/i.test(text)) return null;
    return text;
  }
  const text = String(value).trim().replace(/,/g, "");
  if (!text || !PLAIN.test(text)) return null;
  return text === "-0" ? "0" : text;
}
