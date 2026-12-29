import { createHash } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

/**
 * A client that got no answer resends a POST with the same Idempotency-Key.
 * The write then runs once and the retry gets the first answer.
 * Kept in memory: one API process, forgotten on restart.
 */
const TTL_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 2000;

type Entry = { at: number; done: boolean; status: number; body: unknown };
const entries = new Map<string, Entry>();

function prune(now: number) {
  for (const [key, entry] of entries) {
    const expired = now - entry.at > TTL_MS;
    if (!expired && entries.size < MAX_ENTRIES) break;
    if (expired || entry.done) entries.delete(key);
  }
}

export function idempotency(req: Request, res: Response, next: NextFunction): void {
  const given = req.get("idempotency-key");
  const auth = req.get("authorization");
  if (req.method !== "POST" || !given || !auth || req.path.startsWith("/api/auth")) return next();

  const key = createHash("sha256")
    .update(JSON.stringify([auth, req.originalUrl, given, req.body ?? null]))
    .digest("hex");
  const now = Date.now();
  prune(now);
  const found = entries.get(key);
  if (found && now - found.at <= TTL_MS) {
    if (!found.done) {
      res.status(503).json({ error: "အရင်တောင်းဆိုမှုကို လုပ်နေဆဲ ဖြစ်ပါသည်။ ခဏစောင့်ပြီး ထပ်နှိပ်ပါ။" });
    } else if (found.body === undefined) {
      res.status(found.status).end();
    } else {
      res.status(found.status).json(found.body);
    }
    return;
  }

  const entry: Entry = { at: now, done: false, status: 0, body: undefined };
  entries.set(key, entry);
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    entry.body = body;
    return json(body);
  };
  // end() runs even when the client has already gone, unlike the "finish" event.
  const end = res.end.bind(res) as (...args: unknown[]) => Response;
  res.end = ((...args: unknown[]) => {
    if (res.statusCode < 300) {
      entry.done = true;
      entry.status = res.statusCode;
    } else {
      // Nothing was saved: let the retry run again.
      entries.delete(key);
    }
    return end(...args);
  }) as Response["end"];
  next();
}
