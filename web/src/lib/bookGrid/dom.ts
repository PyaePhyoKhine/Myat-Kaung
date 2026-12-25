export function makeFocusCell(rowAttr: string, colAttr: string): (row: number, col: number) => void {
  return (row: number, col: number) => {
    const el = document.querySelector<HTMLElement>(`[${rowAttr}="${row}"][${colAttr}="${col}"]`);
    if (el instanceof HTMLInputElement && el.disabled) return;
    el?.focus();
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.select();
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
}
