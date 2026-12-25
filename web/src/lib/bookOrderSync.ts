export const BOOK_ORDER_SAVE_ERROR =
  "လိုင်းတွေ သိမ်းပြီးပါပြီ၊ ဒါပေမယ့် လိုင်းအစီအစဉ် မသိမ်းနိုင်သေးပါ။ နောက်တစ်ခါ သိမ်းတဲ့အခါ ထပ်ကြိုးစားပါမယ်။";

export function hasSavedRowBelow(rows: Array<{ lineId?: string | null }>, idx: number): boolean {
  for (let index = idx + 1; index < rows.length; index += 1) {
    if (rows[index]?.lineId) return true;
  }
  return false;
}

export function orderedLineIdsByDate<T extends { lineId?: string | null }>(
  rows: T[],
  dateOf: (row: T) => string,
): Map<string, string[]> {
  const grouped = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.lineId) continue;
    const date = dateOf(row);
    const list = grouped.get(date);
    if (list) list.push(row.lineId);
    else grouped.set(date, [row.lineId]);
  }
  return grouped;
}
