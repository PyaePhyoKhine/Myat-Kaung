import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { initialLoanRows, LoanLineGrid, type LoanGridRow } from "./LoanLineGrid";

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLElement.prototype.scrollIntoView = () => undefined;
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function Harness() {
  const [rows, setRows] = useState<LoanGridRow[]>(() => initialLoanRows());
  return <LoanLineGrid sale items={[]} parties={[]} buyers={[]} rows={rows} onRowsChange={setRows} />;
}

function cell(row: number, col: number) {
  const el = host?.querySelector<HTMLElement>(`[data-lgrid-row="${row}"][data-lgrid-col="${col}"]`);
  if (!el) throw new Error(`cell ${row},${col} missing`);
  return el;
}

test("loan grid Enter moves to the next row first cell", async () => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(<Harness />);
  });
  const qty = cell(1, 3);
  qty.focus();
  await act(async () => {
    qty.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });
  expect(document.activeElement?.getAttribute("data-lgrid-row")).toBe("2");
  expect(document.activeElement?.getAttribute("data-lgrid-col")).toBe("0");
});
