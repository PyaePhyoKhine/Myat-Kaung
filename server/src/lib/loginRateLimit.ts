const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 8;

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

const cleaner = setInterval(() => {
  const now = Date.now();
  for (const [key, row] of buckets) {
    if (row.resetAt <= now) buckets.delete(key);
  }
}, 60_000);
cleaner.unref();

export function loginRateKey(email: string, ip: string): string {
  return `${email.trim().toLowerCase()}|${ip}`;
}

export function loginEmailKey(email: string): string {
  return `email:${email.trim().toLowerCase()}`;
}

export function loginBlocked(key: string, now = Date.now()): boolean {
  const row = buckets.get(key);
  if (!row || row.resetAt <= now) return false;
  return row.count >= MAX_FAILURES;
}

export function recordLoginFailure(key: string, now = Date.now()): void {
  const row = buckets.get(key);
  if (!row || row.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return;
  }
  row.count += 1;
}

export function clearLoginFailures(key: string): void {
  buckets.delete(key);
}

export function resetLoginRateLimitForTests(): void {
  buckets.clear();
}
