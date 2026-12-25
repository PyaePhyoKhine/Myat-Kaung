export function dropMissingSavedRows<T extends { lineId?: string | null }>(
  rows: T[],
  checkedIds: ReadonlySet<string>,
  presentIds: ReadonlySet<string>,
): T[] {
  const next = rows.filter((row) => {
    const id = row.lineId;
    if (!id) return true;
    if (!checkedIds.has(id)) return true;
    return presentIds.has(id);
  });
  return next.length === rows.length ? rows : next;
}
