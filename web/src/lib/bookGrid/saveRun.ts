export function applySaveResults<Row extends { lineId?: string }>(
  prev: Row[],
  results: {
    patched: Array<{ idx: number; lineId: string; fields: Partial<Row> }>;
    kept: Array<{ idx: number; lineId: string; fields: Partial<Row> }>;
    cleared: number[];
  },
  freshRow: () => Row,
): Row[] {
  const next = [...prev];
  for (const patch of results.patched) {
    const cur = next[patch.idx];
    if (!cur || cur.lineId !== patch.lineId) continue;
    next[patch.idx] = { ...cur, ...patch.fields };
  }
  for (const row of results.kept) {
    const cur = next[row.idx];
    if (!cur || cur.lineId) continue;
    next[row.idx] = { ...cur, lineId: row.lineId, ...row.fields };
  }
  for (const idx of results.cleared) next[idx] = freshRow();
  return next;
}

export function saveFailureMessage(failed: number, saved: number): string {
  return `Save မအောင်မြင်သော လိုင်း ${failed.toLocaleString()} ခု ရှိပါသည်။ အောင်မြင်ပြီးသား ${saved.toLocaleString()} လိုင်းကို ထပ်မသိမ်းပါ။`;
}

export function toWorkingRows<Row extends { lineId?: string }>(
  rows: Row[],
  dateOf: (row: Row) => string,
): Array<{ lineId?: string; date: string }> {
  return rows.map((row) => ({ lineId: row.lineId, date: dateOf(row) }));
}
