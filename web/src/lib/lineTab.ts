import type { KeyboardEvent } from "react";

export function focusMarkedCell(rowAttr: string, colAttr: string, row: number, col: number) {
  const el = document.querySelector<HTMLElement>(`[${rowAttr}="${row}"][${colAttr}="${col}"]`);
  if (el instanceof HTMLInputElement && el.disabled) return;
  el?.focus();
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.select();
  el?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** After the discount cell, Tab continues on the next line's first field. */
export function handleLineWrapTab(
  event: KeyboardEvent,
  row: number,
  col: number,
  opts: {
    lastCol: number;
    rowCount: number;
    focus: (row: number, col: number) => void;
    appendRow: () => void;
  },
) {
  if (event.key !== "Tab") return;
  if (!event.shiftKey && col === opts.lastCol) {
    event.preventDefault();
    if (row >= opts.rowCount - 1) {
      opts.appendRow();
      window.requestAnimationFrame(() => opts.focus(row + 1, 0));
    } else {
      opts.focus(row + 1, 0);
    }
    return;
  }
  if (event.shiftKey && col === 0 && row > 0) {
    event.preventDefault();
    opts.focus(row - 1, opts.lastCol);
  }
}
