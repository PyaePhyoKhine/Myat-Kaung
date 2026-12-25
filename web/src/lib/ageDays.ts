/** Whole days from `day` to `today`, both `YYYY-MM-DD`. Invalid or future spans are 0. */
export function ageInDays(day: string, today: string): number {
  const start = Date.parse(`${day}T00:00:00Z`);
  const end = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, Math.round((end - start) / 86_400_000));
}
