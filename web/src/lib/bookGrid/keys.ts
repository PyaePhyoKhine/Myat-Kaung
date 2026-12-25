export type GridNavResult = { row: number; col: number; append?: boolean } | null;

/** Enter / Shift+Enter always land on the first cell of the destination row. */
export const ENTER_NEXT_ROW_COL = 0;

function caretAtStart(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement)) return true;
  return target.selectionStart === 0 && target.selectionEnd === 0;
}

function caretAtEnd(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement)) return true;
  const len = target.value.length;
  return target.selectionStart === len && target.selectionEnd === len;
}

export function selectCellText(target: EventTarget | null): void {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    target.select();
  }
}

/** Excel-like Enter/Arrow movement. Returns the next cell, or null if the key should stay in the cell. */
export function nextGridCell(
  key: string,
  shiftKey: boolean,
  row: number,
  col: number,
  opts: { lastCol: number; rowCount: number; maxRows: number; target: EventTarget | null; comboOpen?: boolean },
): GridNavResult {
  if (opts.comboOpen && (key === "ArrowUp" || key === "ArrowDown")) return null;
  if (opts.target instanceof HTMLElement && opts.target.tagName === "SELECT" && key.startsWith("Arrow")) return null;
  if (key === "Enter" && !shiftKey) {
    if (row >= opts.rowCount - 1) {
      if (opts.rowCount < opts.maxRows) return { row: row + 1, col: ENTER_NEXT_ROW_COL, append: true };
      return { row, col: ENTER_NEXT_ROW_COL };
    }
    return { row: row + 1, col: ENTER_NEXT_ROW_COL };
  }
  if (key === "Enter" && shiftKey) {
    return { row: Math.max(row - 1, 0), col: ENTER_NEXT_ROW_COL };
  }
  if (key === "ArrowDown") {
    if (row >= opts.rowCount - 1) {
      if (opts.rowCount < opts.maxRows) return { row: row + 1, col, append: true };
      return { row, col };
    }
    return { row: row + 1, col };
  }
  if (key === "ArrowUp") return { row: Math.max(row - 1, 0), col };
  if (key === "ArrowRight") {
    if (!caretAtEnd(opts.target)) return null;
    return { row, col: Math.min(col + 1, opts.lastCol) };
  }
  if (key === "ArrowLeft") {
    if (!caretAtStart(opts.target)) return null;
    return { row, col: Math.max(col - 1, 0) };
  }
  return null;
}
