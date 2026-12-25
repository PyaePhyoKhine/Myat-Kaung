import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useBookOrderSync } from "./useBookOrderSync";

const h = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock("../api", () => ({ api: h.api }));

type Sync = ReturnType<typeof useBookOrderSync>;

function Probe({
  bag,
  sequence,
  endpoint,
  dateField,
}: {
  bag: { current: Sync | null };
  sequence: number;
  endpoint: string;
  dateField: string;
}) {
  bag.current = useBookOrderSync({ endpoint, sequence, dateField });
  return null;
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.api.mockReset();
  h.api.mockResolvedValue({});
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function mount(sequence = 3, endpoint = "/api/sales/book-order", dateField = "saleDate") {
  const bag: { current: Sync | null } = { current: null };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(<Probe bag={bag} sequence={sequence} endpoint={endpoint} dateField={dateField} />);
  });
  const sync = bag.current;
  if (!sync) throw new Error("hook did not mount");
  return { bag, sync };
}

test("flush sends nothing and returns false when the book is not dirty", async () => {
  const { sync } = await mount();
  let result = true;
  await act(async () => {
    result = await sync.flush([{ lineId: "a", date: "2026-08-01" }]);
  });
  expect(result).toBe(false);
  expect(h.api).not.toHaveBeenCalled();
});

test("dirty rows on two dates put once per date in grid order, then a later flush sends nothing", async () => {
  const { sync } = await mount(7, "/api/purchases/book-order", "purchaseDate");
  const rows = [
    { lineId: "a", date: "2026-08-02" },
    { date: "2026-08-01" },
    { lineId: "b", date: "2026-08-01" },
    { lineId: "c", date: "2026-08-02" },
  ];
  sync.markDirty();
  let result = true;
  await act(async () => {
    result = await sync.flush(rows);
  });
  expect(result).toBe(false);
  expect(h.api).toHaveBeenNthCalledWith(1, "/api/purchases/book-order", {
    method: "PUT",
    json: { purchaseDate: "2026-08-02", sequence: 7, lineIds: ["a", "c"] },
  });
  expect(h.api).toHaveBeenNthCalledWith(2, "/api/purchases/book-order", {
    method: "PUT",
    json: { purchaseDate: "2026-08-01", sequence: 7, lineIds: ["b"] },
  });
  expect(h.api).toHaveBeenCalledTimes(2);

  await act(async () => {
    result = await sync.flush(rows);
  });
  expect(result).toBe(false);
  expect(h.api).toHaveBeenCalledTimes(2);
});

test("a failed put returns true and stays dirty so the next flush retries", async () => {
  const { sync } = await mount();
  const rows = [
    { lineId: "a", date: "2026-08-02" },
    { lineId: "b", date: "2026-08-01" },
  ];
  h.api.mockImplementation((_path: string, init: { json?: { saleDate?: string } }) => {
    if (init?.json?.saleDate === "2026-08-01") return Promise.reject(new Error("down"));
    return Promise.resolve({});
  });
  sync.markDirty();
  let result = false;
  await act(async () => {
    result = await sync.flush(rows);
  });
  expect(result).toBe(true);
  expect(h.api).toHaveBeenCalledTimes(2);

  h.api.mockResolvedValue({});
  await act(async () => {
    result = await sync.flush(rows);
  });
  expect(result).toBe(false);
  expect(h.api).toHaveBeenCalledTimes(4);
  expect(h.api).toHaveBeenNthCalledWith(3, "/api/sales/book-order", {
    method: "PUT",
    json: { saleDate: "2026-08-02", sequence: 3, lineIds: ["a"] },
  });
  expect(h.api).toHaveBeenNthCalledWith(4, "/api/sales/book-order", {
    method: "PUT",
    json: { saleDate: "2026-08-01", sequence: 3, lineIds: ["b"] },
  });

  await act(async () => {
    result = await sync.flush(rows);
  });
  expect(result).toBe(false);
  expect(h.api).toHaveBeenCalledTimes(4);
});

test("invalid dates and rows with no line id are skipped", async () => {
  const { sync } = await mount();
  sync.markDirty();
  let result = true;
  await act(async () => {
    result = await sync.flush([
      { lineId: "bad", date: "18-12-2026" },
      { lineId: "ok", date: "2026-08-01" },
      { date: "2026-08-02" },
      { lineId: "", date: "2026-08-03" },
    ]);
  });
  expect(result).toBe(false);
  expect(h.api).toHaveBeenCalledTimes(1);
  expect(h.api).toHaveBeenCalledWith("/api/sales/book-order", {
    method: "PUT",
    json: { saleDate: "2026-08-01", sequence: 3, lineIds: ["ok"] },
  });
});

test("flush keeps the same function while sequence stays the same", async () => {
  const { bag } = await mount(3);
  const first = bag.current?.flush;
  await act(async () => {
    root?.render(
      <Probe bag={bag} sequence={3} endpoint="/api/sales/book-order" dateField="saleDate" />,
    );
  });
  expect(bag.current?.flush).toBe(first);
  await act(async () => {
    root?.render(
      <Probe bag={bag} sequence={4} endpoint="/api/sales/book-order" dateField="saleDate" />,
    );
  });
  expect(bag.current?.flush).not.toBe(first);
});
