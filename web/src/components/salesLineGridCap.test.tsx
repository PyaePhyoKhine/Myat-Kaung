import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SalesLineGrid } from "./SalesLineGrid";

vi.mock("../lib/salesDraft", async () => {
  const actual = await vi.importActual<typeof import("../lib/salesDraft")>("../lib/salesDraft");
  return { ...actual, SALE_ENTRY_MAX_ROWS: 10 };
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  HTMLElement.prototype.scrollIntoView = () => undefined;
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  localStorage.clear();
});

async function mount(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(node);
  });
}

function cell(row: number, col: number) {
  const el = host?.querySelector<HTMLElement>(`[data-sgrid-row="${row}"][data-sgrid-col="${col}"]`);
  if (!el) throw new Error(`cell ${row},${col} missing`);
  return el;
}

test("Enter on the last allowed sales row does nothing", async () => {
  await mount(
    <SalesLineGrid
      items={[]}
      customers={[]}
      buyers={[]}
      saleDate="2026-12-13"
      sequence={1}
      onCommitted={() => undefined}
      onError={() => undefined}
    />,
  );
  const last = cell(9, 7);
  await act(async () => {
    last.focus();
  });
  const queries: string[] = [];
  const real = document.querySelector.bind(document);
  const spy = vi.spyOn(document, "querySelector").mockImplementation((selector: string) => {
    queries.push(String(selector));
    return real(selector);
  });
  try {
    await act(async () => {
      last.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    });
    expect(queries.some((selector) => selector.includes('[data-sgrid-row="10"]'))).toBe(false);
    expect(document.activeElement).toBe(cell(9, 0));
    expect(host?.querySelector('[data-sgrid-row="10"]')).toBeNull();
  } finally {
    spy.mockRestore();
  }
});
