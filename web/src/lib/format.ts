const DASH = "—";
const MINUS = "−";

export type MoneyTone = "neg" | "zero" | "pos";

const ymdFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Yangon",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const hmFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Yangon",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

type Signed = { neg: boolean; digits: string };

const DECIMAL_RE = /^([+-])?(?:(\d+)(?:\.(\d+))?|\.(\d+))$/;

function scientificToPlain(value: number): string {
  const text = Object.is(value, -0) ? "0" : String(value);
  if (!/[eE]/.test(text)) return text;
  const neg = text.startsWith("-");
  const abs = Math.abs(value).toFixed(12).replace(/0+$/, "").replace(/\.$/, "");
  return neg ? `-${abs}` : abs;
}

function splitSigned(text: string): Signed | null {
  const normalized = text.trim().replace(/,/g, "").replace(/\u2212/g, "-");
  const match = DECIMAL_RE.exec(normalized);
  if (!match) return null;
  const neg = match[1] === "-";
  const whole = (match[2] ?? "0").replace(/^0+(?=\d)/, "") || "0";
  const frac = match[3] ?? match[4] ?? "";
  return { neg, digits: frac ? `${whole}.${frac}` : whole };
}

function parseDecimal(value: string | number | null | undefined): Signed | null {
  if (value == null) return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return splitSigned(scientificToPlain(value));
  }
  const text = value.trim();
  if (!text || text === DASH) return null;
  return splitSigned(text);
}

function incrementDecimal(whole: string, keep: string): string {
  const frac = keep.split("");
  for (let i = frac.length - 1; i >= 0; i -= 1) {
    if (frac[i] !== "9") {
      frac[i] = String(Number(frac[i]) + 1);
      return `${whole}.${frac.join("")}`;
    }
    frac[i] = "0";
  }
  const head = whole.split("");
  for (let i = head.length - 1; i >= 0; i -= 1) {
    if (head[i] !== "9") {
      head[i] = String(Number(head[i]) + 1);
      const next = head.join("");
      return frac.length ? `${next}.${frac.join("")}` : next;
    }
    head[i] = "0";
  }
  const next = `1${head.join("")}`;
  return frac.length ? `${next}.${frac.join("")}` : next;
}

/** Half away from zero, on the absolute decimal text. */
function roundDigits(digits: string, places: number): string {
  const [whole, frac = ""] = digits.split(".");
  if (places <= 0) {
    if ((frac[0] ?? "0") >= "5") return incrementDecimal(whole, "");
    return whole;
  }
  if (frac.length <= places) return frac ? `${whole}.${frac}` : whole;
  const keep = frac.slice(0, places);
  if (frac[places] < "5") return `${whole}.${keep}`;
  return incrementDecimal(whole, keep);
}

function trimFrac(digits: string): string {
  if (!digits.includes(".")) return digits;
  return digits.replace(/0+$/, "").replace(/\.$/, "") || "0";
}

function isZeroDigits(digits: string): boolean {
  return /^0+(?:\.0+)?$/.test(digits);
}

function groupThousands(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function formatDigits(digits: string, places: number, neg: boolean): string {
  const rounded = trimFrac(roundDigits(digits, places));
  if (isZeroDigits(rounded)) return "0";
  const [whole, frac] = rounded.split(".");
  const body = frac ? `${groupThousands(whole)}.${frac}` : groupThousands(whole);
  return neg ? `${MINUS}${body}` : body;
}

function decimalPlaces(maxDecimals: number): number {
  if (!Number.isFinite(maxDecimals)) return 4;
  return Math.max(0, Math.min(8, Math.floor(maxDecimals)));
}

/** Thousands separators, at most 2 decimal places. Null and invalid values are —. */
export function fmtMoney(value: string | number | null | undefined): string {
  const parsed = parseDecimal(value);
  if (!parsed) return DASH;
  return formatDigits(parsed.digits, 2, parsed.neg);
}

/** Sign after rounding to cents. Null, invalid, and rounded-to-zero values are "zero". */
export function moneyTone(value: string | number | null | undefined): MoneyTone {
  const parsed = parseDecimal(value);
  if (!parsed) return "zero";
  const rounded = trimFrac(roundDigits(parsed.digits, 2));
  if (isZeroDigits(rounded)) return "zero";
  return parsed.neg ? "neg" : "pos";
}

/** Thousands separators, at most `maxDecimals` places (default 4, clamped to 0–8). */
export function fmtQty(value: string | number | null | undefined, maxDecimals = 4): string {
  const parsed = parseDecimal(value);
  if (!parsed) return DASH;
  return formatDigits(parsed.digits, decimalPlaces(maxDecimals), parsed.neg);
}

function part(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  return parts.find((item) => item.type === type)?.value ?? "";
}

function pad2(value: string): string {
  return value.length >= 2 ? value : value.padStart(2, "0");
}

function coerceDate(value: string | Date | null | undefined): Date | null {
  if (value == null) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const text = value.trim();
  if (!text) return null;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Calendar day in Asia/Yangon, `YYYY-MM-DD`. Date-only UTC midnight stays on that day. */
export function fmtDate(isoOrDate: string | Date | null | undefined): string {
  const date = coerceDate(isoOrDate);
  if (!date) return DASH;
  const parts = ymdFormatter.formatToParts(date);
  const year = part(parts, "year");
  const month = pad2(part(parts, "month"));
  const day = pad2(part(parts, "day"));
  if (!year || !month || !day) return DASH;
  return `${year}-${month}-${day}`;
}

/** `YYYY-MM-DD HH:mm` in Asia/Yangon. */
export function fmtDateTime(isoOrDate: string | Date | null | undefined): string {
  const date = coerceDate(isoOrDate);
  if (!date) return DASH;
  const day = fmtDate(date);
  if (day === DASH) return DASH;
  const parts = hmFormatter.formatToParts(date);
  let hour = part(parts, "hour");
  if (hour === "24") hour = "00";
  return `${day} ${pad2(hour)}:${pad2(part(parts, "minute"))}`;
}

/** Today's calendar date in Asia/Yangon. Optional `now` is for tests. */
export function todayYangon(now: Date = new Date()): string {
  return fmtDate(now);
}

/** First day of the current Asia/Yangon month, `YYYY-MM-01`. */
export function monthStartYangon(now: Date = new Date()): string {
  const day = fmtDate(now);
  if (day === DASH) return DASH;
  return `${day.slice(0, 8)}01`;
}
