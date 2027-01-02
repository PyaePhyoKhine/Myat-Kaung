import { createHash } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { prisma } from "./prisma.js";

/**
 * A client that got no answer resends a POST with the same Idempotency-Key.
 * The write then runs once and the retry gets the first answer.
 * Kept in the database, so a restart does not forget it. One API process is assumed.
 */
const STARTED_AT = Date.now();

type Row = { done: boolean; status: number; body: unknown; before_start: boolean };

/** True when this request is the first with its key (or the old row is over a day old). */
async function claim(key: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ key: string }[]>`
    INSERT INTO idempotency_keys (key) VALUES (${key})
    ON CONFLICT (key) DO UPDATE SET done = false, status = 0, body = NULL, created_at = CURRENT_TIMESTAMP
      WHERE idempotency_keys.created_at < CURRENT_TIMESTAMP - INTERVAL '24 hours'
    RETURNING key`;
  return rows.length === 1;
}

async function finish(key: string, status: number, body: unknown): Promise<void> {
  if (status >= 300) {
    // Nothing was saved: let the retry run again.
    await prisma.$executeRaw`DELETE FROM idempotency_keys WHERE key = ${key}`;
    return;
  }
  const json = body === undefined ? null : JSON.stringify(body);
  await prisma.$executeRaw`UPDATE idempotency_keys SET done = true, status = ${status}, body = ${json}::jsonb WHERE key = ${key}`;
}

export async function idempotency(req: Request, res: Response, next: NextFunction): Promise<void> {
  const given = req.get("idempotency-key");
  const auth = req.get("authorization");
  // A restore replaces the database, including this table.
  const skipped = req.path.startsWith("/api/auth") || req.path.startsWith("/api/backup");
  if (req.method !== "POST" || !given || !auth || skipped) return next();

  const key = createHash("sha256")
    .update(JSON.stringify([auth, req.originalUrl, given, req.body ?? null]))
    .digest("hex");

  if (!(await claim(key))) {
    const [found] = await prisma.$queryRaw<Row[]>`SELECT done, status, body,
      created_at < to_timestamp(${STARTED_AT / 1000}::double precision) AS before_start FROM idempotency_keys WHERE key = ${key}`;
    if (found?.done) {
      if (found.body === null) res.status(found.status).end();
      else res.status(found.status).json(found.body);
    } else if (found?.before_start) {
      res.status(409).json({ error: "ဆာဗာ ပြန်စခဲ့ပါသည်။ စာရင်း ဝင်/မဝင် အရင်စစ်ပြီးမှ ထပ်သွင်းပါ။" });
    } else {
      res.status(503).json({ error: "အရင်တောင်းဆိုမှုကို လုပ်နေဆဲ ဖြစ်ပါသည်။ ခဏစောင့်ပြီး ထပ်နှိပ်ပါ။" });
    }
    return;
  }

  await prisma.$executeRaw`DELETE FROM idempotency_keys WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '24 hours'`;

  let answer: unknown;
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    answer = body;
    return json(body);
  };
  // end() runs even when the client has already gone, unlike the "finish" event.
  // The answer is stored before it is sent, so an immediate retry finds it.
  const end = res.end.bind(res) as (...args: unknown[]) => Response;
  res.end = ((...args: unknown[]) => {
    void finish(key, res.statusCode, answer)
      .catch((error: unknown) => console.error("idempotency save failed:", error))
      .finally(() => end(...args));
    return res;
  }) as Response["end"];
  next();
}
