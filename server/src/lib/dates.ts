import { z } from "zod";
import { RequestError } from "./http.js";

/** Today's calendar date in Asia/Yangon, `YYYY-MM-DD`. */
export function todayIsoYangon(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + (6 * 60 + 30) * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

export function parseDateOnly(s: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw new RequestError(400, "ရက်စွဲ မမှန်ပါ");
  }
  const d = new Date(`${s}T12:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
    throw new RequestError(400, "ရက်စွဲ မမှန်ပါ");
  }
  return d;
}

export const dateOnlySchema = z.string().refine((value) => {
  try {
    parseDateOnly(value);
    return true;
  } catch {
    return false;
  }
}, { message: "ရက်စွဲ မမှန်ပါ" });
