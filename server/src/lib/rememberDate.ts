import type { NextFunction, Request, Response } from "express";
import { getAuth } from "../middleware/auth.js";
import { rememberVoucherDate } from "./shopSettings.js";

/**
 * Dated entries that should feed the "last used date" setting.
 * Sales, purchase, and loan vouchers remember their date inside their own routes.
 */
const DATED_ENTRIES: Array<[RegExp, string]> = [
  [/^\/api\/cash\/expenses$/, "expenseDate"],
  [/^\/api\/inventory\/transfers$/, "transferDate"],
  [/^\/api\/stock\/adjustments$/, "adjustmentDate"],
  [/^\/api\/accounting\/journal$/, "entryDate"],
  [/^\/api\/returns\/(sales|purchases)$/, "returnDate"],
  [/^\/api\/opening-stock$/, "voucherDate"],
  [/^\/api\/opening-stock\/[^/]+\/payments$/, "paymentDate"],
  [/^\/api\/(sales|purchases)\/transactions\/[^/]+\/payments$/, "paymentDate"],
];

export function entryDateOf(url: string, body: unknown): string | null {
  const path = url.split("?")[0]!.replace(/\/+$/, "");
  const field = DATED_ENTRIES.find(([pattern]) => pattern.test(path))?.[1];
  const value = field ? (body as Record<string, unknown> | undefined)?.[field] : undefined;
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

export function rememberEntryDate(req: Request, res: Response, next: NextFunction): void {
  if (req.method === "POST") {
    res.on("finish", () => {
      if (res.statusCode >= 300) return;
      const date = entryDateOf(req.originalUrl, req.body);
      if (!date) return;
      // The entry is already saved; failing to remember its date must not affect it.
      void (async () => rememberVoucherDate(getAuth(req).sub, date))().catch((error) => {
        console.error("remember entry date", error);
      });
    });
  }
  next();
}
