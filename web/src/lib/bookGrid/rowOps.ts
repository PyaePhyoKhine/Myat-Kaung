export function insertRowNear<T>(
  rows: T[],
  index: number,
  place: "above" | "below",
  max: number,
  make: (tpl: T | undefined) => T,
): T[] {
  if (rows.length >= max) return rows;
  const next = [...rows];
  const at = place === "above" ? index : index + 1;
  next.splice(at, 0, make(rows[index]));
  return next;
}

export function isLastSavedLine(
  rows: readonly { lineId?: string | null; transactionId?: string | null }[],
  row: { lineId?: string | null; transactionId?: string | null },
): boolean {
  return Boolean(row.lineId) && rows.filter((x) => x.lineId && x.transactionId && x.transactionId === row.transactionId).length <= 1;
}

export function rowsAfterDelete<T extends { transactionId?: string | null }>(
  prev: T[],
  deleted: { transactionId?: string | null },
  idx: number,
  transactionDeleted: boolean,
  makeFresh: () => T,
): T[] {
  const next =
    transactionDeleted && deleted.transactionId
      ? prev.filter((row) => row.transactionId !== deleted.transactionId)
      : prev.filter((_, i) => i !== idx);
  return next.length > 0 ? next : [makeFresh()];
}

export function activeRowAfterDelete(cur: number, rowCountBeforeDelete: number): number {
  return Math.max(0, Math.min(cur, Math.max(rowCountBeforeDelete - 2, 0)));
}
