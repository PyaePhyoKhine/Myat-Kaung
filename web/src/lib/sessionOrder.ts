export function compareSessionLines(
  a: { bookOrder: number | null; createdAt: string; lineId: string },
  b: { bookOrder: number | null; createdAt: string; lineId: string },
): number {
  const aOrdered = a.bookOrder != null;
  const bOrdered = b.bookOrder != null;
  if (aOrdered && bOrdered && a.bookOrder !== b.bookOrder) return a.bookOrder! - b.bookOrder!;
  if (aOrdered !== bOrdered) return aOrdered ? -1 : 1;
  return a.createdAt.localeCompare(b.createdAt) || a.lineId.localeCompare(b.lineId);
}
