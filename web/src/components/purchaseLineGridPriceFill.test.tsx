import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PurchaseLineGrid } from "./PurchaseLineGrid";

const h = vi.hoisted(() => ({
  api: vi.fn(),
  deferHistory: false,
  deferLast: false,
  historyGates: [] as { path: string; resolve: (value: unknown) => void }[],
  lastGates: [] as { path: string; resolve: (value: unknown) => void }[],
  lastLine: { found: false } as { found: boolean; unitId?: string; unitPrice?: string },
  lastLineBySupplier: {} as Record<string, { found: boolean; unitId?: string; unitPrice?: string }>,
  latestByItem: {} as Record<string, string>,
}));

vi.mock("../api", () => ({ api: h.api }));

const SUPPLIERS = [
  { id: "s-new", name: "Aung Chan Thar" },
  { id: "s-old", name: "Other Supplier" },
];
const BUYERS = [{ id: "me", name: "ကိုကို" }];
const ITEMS = [
  {
    id: "amlo",
    name: "Amlosun 5 Tablets (SUN)",
    units: [
      { id: "tab", label: "ပြား", purchasePrice: "0", quantityInBase: "1" },
      { id: "box", label: "ဘူး", purchasePrice: "0", quantityInBase: "10" },
    ],
  },
  {
    id: "oil",
    name: "ဆီ",
    units: [{ id: "tin", label: "ဗူး", purchasePrice: "0", quantityInBase: "1" }],
  },
];

function historyBody(itemId: string, unitId: string, price: string) {
  const point = {
    lineId: `h-${itemId}`,
    purchaseDate: "2026-12-01",
    supplierId: "s-old",
    supplierName: "Other Supplier",
    sourceUnitId: unitId,
    sourceUnitLabel: unitId === "box" ? "ဘူး" : unitId === "tin" ? "ဗူး" : "ပြား",
    sourceUnitPrice: price,
    sourceQuantityInBase: unitId === "box" ? "10" : "1",
    unitPrice: price,
  };
  return { latest: point, changes: [point] };
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function installApi() {
  h.api.mockImplementation((path: string) => {
    const url = String(path);
    if (url.startsWith("/api/purchases/price-history")) {
      if (h.deferHistory) {
        return new Promise((resolve) => {
          h.historyGates.push({ path: url, resolve });
        });
      }
      const params = new URL(url, "http://local").searchParams;
      const itemId = params.get("itemId") ?? "";
      const unitId = params.get("unitId") ?? "tab";
      const price = h.latestByItem[itemId];
      if (!price) return Promise.resolve({ latest: null, changes: [] });
      return Promise.resolve(historyBody(itemId, unitId, price));
    }
    if (url.startsWith("/api/purchases/last-line")) {
      if (h.deferLast) {
        return new Promise((resolve) => {
          h.lastGates.push({ path: url, resolve });
        });
      }
      const supplierId = new URL(url, "http://local").searchParams.get("supplierId") ?? "";
      return Promise.resolve(h.lastLineBySupplier[supplierId] ?? h.lastLine);
    }
    if (url.startsWith("/api/purchases/lines/present")) {
      const ids = new URL(url, "http://local").searchParams.get("ids") ?? "";
      return Promise.resolve({ ids: ids.split(",").filter(Boolean) });
    }
    return Promise.reject(new Error(`unexpected ${url}`));
  });
}

async function flush(times = 1) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mount(templateRows?: React.ComponentProps<typeof PurchaseLineGrid>["templateRows"]) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <PurchaseLineGrid
        items={ITEMS}
        suppliers={SUPPLIERS}
        buyers={BUYERS}
        purchaseDate="2026-12-24"
        sequence={1}
        currentBuyer={{ id: "me", name: "ကိုကို" }}
        templateRows={templateRows}
        onCommitted={() => undefined}
        onError={() => undefined}
      />,
    );
  });
  await flush(6);
}

function cell(row: number, col: number) {
  const input = host?.querySelector<HTMLInputElement>(`[data-pgrid-row="${row}"][data-pgrid-col="${col}"]`);
  if (!input) throw new Error(`cell ${row},${col} missing`);
  return input;
}

function priceAt(row = 0) {
  return cell(row, 4);
}

async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function pick(input: HTMLInputElement, label: string) {
  await act(async () => {
    input.focus();
  });
  await typeInto(input, label);
  const option = [...document.querySelectorAll("button.cell-combo__opt")].find((el) => (el.textContent ?? "").trim() === label);
  if (!option) {
    const texts = [...document.querySelectorAll("button.cell-combo__opt")].map((el) => el.textContent);
    throw new Error(`missing ${label}: ${texts.join(" | ")}`);
  }
  await act(async () => {
    (option as HTMLButtonElement).click();
  });
}

function samePrice(actual: string, expected: string) {
  return actual === expected || Number(actual) === Number(expected);
}

async function waitForPrice(value: string, row = 0) {
  for (let i = 0; i < 25; i += 1) {
    if (samePrice(priceAt(row).value, value)) return;
    await flush();
  }
  throw new Error(`price is ${priceAt(row).value}, expected ${value}`);
}

async function releaseHistory(body: unknown) {
  const gates = h.historyGates.splice(0, h.historyGates.length);
  if (gates.length === 0) throw new Error("no price-history request");
  await act(async () => {
    for (const gate of gates) gate.resolve(body);
  });
  await flush(4);
}

async function releaseLast(body: unknown) {
  const gates = h.lastGates.splice(0, h.lastGates.length);
  if (gates.length === 0) throw new Error("no last-line request");
  await act(async () => {
    for (const gate of gates) gate.resolve(body);
  });
  await flush(4);
}

async function clickButton(label: string) {
  const button = [...(host?.querySelectorAll("button") ?? [])].find((el) => (el.textContent ?? "").trim() === label);
  if (!button) throw new Error(`missing button ${label}`);
  await act(async () => {
    button.click();
  });
  await flush(2);
}

async function deleteRow(row: number) {
  const button = host?.querySelectorAll<HTMLButtonElement>("button.book-row-delete")[row];
  if (!button) throw new Error(`delete ${row} missing`);
  await act(async () => {
    button.click();
  });
  await flush(4);
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  window.innerWidth = 1200;
  window.innerHeight = 800;
  HTMLElement.prototype.getBoundingClientRect = () =>
    ({
      top: 10,
      bottom: 40,
      left: 16,
      right: 200,
      width: 184,
      height: 30,
      x: 16,
      y: 10,
      toJSON() {
        return {};
      },
    }) as DOMRect;
  HTMLElement.prototype.scrollIntoView = () => undefined;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  h.deferHistory = false;
  h.deferLast = false;
  h.historyGates = [];
  h.lastGates = [];
  h.lastLine = { found: false };
  h.lastLineBySupplier = {};
  h.latestByItem = { amlo: "38500", oil: "12000" };
  h.api.mockReset();
  installApi();
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  document.body.innerHTML = "";
  localStorage.clear();
});

test("purchase book fills the latest history price when this supplier has no last line", async () => {
  await mount();
  await pick(cell(0, 0), "Aung Chan Thar");
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("38500");
});

test("purchase book prefers this supplier last price when history returns first", async () => {
  h.deferHistory = true;
  h.deferLast = true;
  h.lastLine = { found: true, unitId: "tab", unitPrice: "40000" };
  await mount();
  await pick(cell(0, 0), "Aung Chan Thar");
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await releaseHistory(historyBody("amlo", "tab", "38500"));
  await releaseLast({ found: true, unitId: "tab", unitPrice: "40000" });
  expect(priceAt().value).toBe("40000");
});

test("purchase book prefers this supplier last price when last-line returns first", async () => {
  h.deferHistory = true;
  h.deferLast = true;
  h.lastLine = { found: true, unitId: "tab", unitPrice: "40000" };
  await mount();
  await pick(cell(0, 0), "Aung Chan Thar");
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await releaseLast({ found: true, unitId: "tab", unitPrice: "40000" });
  await releaseHistory(historyBody("amlo", "tab", "38500"));
  expect(priceAt().value).toBe("40000");
});

test("purchase book fills the latest history price when no supplier is selected", async () => {
  await mount();
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("38500");
  expect(h.api.mock.calls.some((call) => String(call[0]).startsWith("/api/purchases/last-line"))).toBe(false);
});

test("purchase book keeps a typed price when late history and last-line responses arrive", async () => {
  h.deferHistory = true;
  h.deferLast = true;
  await mount();
  await pick(cell(0, 0), "Aung Chan Thar");
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await typeInto(priceAt(), "111");
  await releaseLast({ found: true, unitId: "tab", unitPrice: "40000" });
  await releaseHistory(historyBody("amlo", "tab", "38500"));
  expect(priceAt().value).toBe("111");
});

test("purchase book leaves a saved template price unchanged", async () => {
  await mount([
    {
      supplierId: "s-new",
      itemId: "amlo",
      unitId: "tab",
      quantity: "2",
      unitPrice: "45",
      buyerId: "me",
      lineId: "line-1",
      transactionId: "tx-1",
    },
  ]);
  await flush(8);
  expect(priceAt().value).toBe("45");
});

test("purchase book leaves an imported draft price unchanged", async () => {
  localStorage.setItem(
    "myat_kaung_purchase_draft_v1",
    JSON.stringify({
      v: 1,
      purchaseDate: "2026-12-24",
      sequence: 1,
      focusRow0: 0,
      rows: [
        {
          supplierId: "s-new",
          supplierText: "Aung Chan Thar",
          itemId: "amlo",
          itemName: "Amlosun 5 Tablets (SUN)",
          unitId: "tab",
          quantity: "2",
          unitPrice: "1234.50",
          discountPercent: "0",
          purchaseDate: "2026-12-24",
          buyerId: "me",
          buyerText: "ကိုကို",
          importKey: "imp-1",
        },
      ],
    }),
  );
  await mount();
  await flush(8);
  expect(priceAt().value).toBe("1234.50");
});

test("purchase book replaces the previous item price when the item changes", async () => {
  await mount();
  await pick(cell(0, 0), "Aung Chan Thar");
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("38500");
  await pick(cell(0, 1), "ဆီ");
  await waitForPrice("12000");
});

test("purchase book rescales a supplier last price from another unit", async () => {
  h.lastLine = { found: true, unitId: "box", unitPrice: "60" };
  await mount();
  await pick(cell(0, 0), "Aung Chan Thar");
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("6.00");
});

test("purchase book refills this supplier last price after the item was chosen first", async () => {
  h.lastLineBySupplier["s-new"] = { found: true, unitId: "tab", unitPrice: "40000" };
  await mount();
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("38500");
  await pick(cell(0, 0), "Aung Chan Thar");
  await waitForPrice("40000");
});

test("purchase book falls back to latest history when switching to a supplier with no last line", async () => {
  h.lastLineBySupplier["s-new"] = { found: true, unitId: "tab", unitPrice: "40000" };
  h.lastLineBySupplier["s-old"] = { found: false };
  await mount();
  await pick(cell(0, 0), "Aung Chan Thar");
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("40000");
  await pick(cell(0, 0), "Other Supplier");
  await waitForPrice("38500");
});

test("purchase book uses the new supplier last price when switching suppliers", async () => {
  h.lastLineBySupplier["s-new"] = { found: true, unitId: "tab", unitPrice: "40000" };
  h.lastLineBySupplier["s-old"] = { found: true, unitId: "tab", unitPrice: "41000" };
  await mount();
  await pick(cell(0, 0), "Aung Chan Thar");
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("40000");
  await pick(cell(0, 0), "Other Supplier");
  await waitForPrice("41000");
});

test("purchase book keeps a typed price when the supplier changes", async () => {
  h.lastLineBySupplier["s-new"] = { found: true, unitId: "tab", unitPrice: "40000" };
  h.lastLineBySupplier["s-old"] = { found: true, unitId: "tab", unitPrice: "41000" };
  await mount();
  await pick(cell(0, 0), "Aung Chan Thar");
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("40000");
  await typeInto(priceAt(), "111");
  await pick(cell(0, 0), "Other Supplier");
  await flush(8);
  expect(priceAt().value).toBe("111");
});

test("purchase book leaves a template price unchanged when the supplier changes", async () => {
  h.lastLineBySupplier["s-old"] = { found: true, unitId: "tab", unitPrice: "41000" };
  await mount([
    {
      supplierId: "s-new",
      itemId: "amlo",
      unitId: "tab",
      quantity: "2",
      unitPrice: "45",
      buyerId: "me",
      lineId: "line-1",
      transactionId: "tx-1",
    },
  ]);
  await flush(8);
  expect(priceAt().value).toBe("45");
  await pick(cell(0, 0), "Other Supplier");
  await flush(8);
  expect(priceAt().value).toBe("45");
});

test("purchase book leaves an imported price unchanged when the supplier changes", async () => {
  h.lastLineBySupplier["s-old"] = { found: true, unitId: "tab", unitPrice: "41000" };
  localStorage.setItem(
    "myat_kaung_purchase_draft_v1",
    JSON.stringify({
      v: 1,
      purchaseDate: "2026-12-24",
      sequence: 1,
      focusRow0: 0,
      rows: [
        {
          supplierId: "s-new",
          supplierText: "Aung Chan Thar",
          itemId: "amlo",
          itemName: "Amlosun 5 Tablets (SUN)",
          unitId: "tab",
          quantity: "2",
          unitPrice: "1234.50",
          discountPercent: "0",
          purchaseDate: "2026-12-24",
          buyerId: "me",
          buyerText: "ကိုကို",
          importKey: "imp-1",
        },
      ],
    }),
  );
  await mount();
  await flush(8);
  expect(priceAt().value).toBe("1234.50");
  await pick(cell(0, 0), "Other Supplier");
  await flush(8);
  expect(priceAt().value).toBe("1234.50");
});

test("purchase book leaves a saved line price unchanged when the supplier changes", async () => {
  h.lastLineBySupplier["s-old"] = { found: true, unitId: "tab", unitPrice: "41000" };
  localStorage.setItem(
    "myat_kaung_purchase_draft_v1",
    JSON.stringify({
      v: 1,
      purchaseDate: "2026-12-24",
      sequence: 1,
      focusRow0: 0,
      rows: [
        {
          supplierId: "s-new",
          supplierText: "Aung Chan Thar",
          itemId: "amlo",
          itemName: "Amlosun 5 Tablets (SUN)",
          unitId: "tab",
          quantity: "2",
          unitPrice: "45",
          discountPercent: "0",
          purchaseDate: "2026-12-24",
          buyerId: "me",
          buyerText: "ကိုကို",
          lineId: "line-saved",
          transactionId: "tx-saved",
        },
      ],
    }),
  );
  await mount();
  await flush(8);
  expect(priceAt().value).toBe("45");
  await pick(cell(0, 0), "Other Supplier");
  await flush(8);
  expect(priceAt().value).toBe("45");
});

test("purchase book keeps the price when the supplier is cleared", async () => {
  h.lastLineBySupplier["s-new"] = { found: true, unitId: "tab", unitPrice: "40000" };
  await mount();
  await pick(cell(0, 0), "Aung Chan Thar");
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("40000");
  await typeInto(cell(0, 0), "");
  await flush(8);
  expect(priceAt().value).toBe("40000");
});

test("purchase book refills only the row whose supplier changed", async () => {
  h.lastLineBySupplier["s-new"] = { found: true, unitId: "tab", unitPrice: "40000" };
  h.lastLineBySupplier["s-old"] = { found: true, unitId: "tab", unitPrice: "41000" };
  await mount();
  await pick(cell(0, 0), "Aung Chan Thar");
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("40000", 0);
  await pick(cell(1, 0), "Aung Chan Thar");
  await pick(cell(1, 1), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("40000", 1);
  await pick(cell(0, 0), "Other Supplier");
  await waitForPrice("41000", 0);
  expect(priceAt(1).value).toBe("40000");
});

test("purchase book applies a late last-line price to the original row after a row is inserted above", async () => {
  h.deferHistory = true;
  h.deferLast = true;
  await mount();
  await pick(cell(0, 0), "Aung Chan Thar");
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await clickButton("အပေါ်");
  await releaseLast({ found: true, unitId: "tab", unitPrice: "40000" });
  await releaseHistory(historyBody("amlo", "tab", "38500"));
  expect(priceAt(0).value).toBe("");
  expect(priceAt(1).value).toBe("40000");
});

test("purchase book ignores a late last-line price after the original row is deleted", async () => {
  h.deferHistory = true;
  h.deferLast = true;
  window.confirm = () => true;
  await mount();
  await pick(cell(0, 0), "Aung Chan Thar");
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await deleteRow(0);
  await releaseLast({ found: true, unitId: "tab", unitPrice: "40000" });
  await releaseHistory(historyBody("amlo", "tab", "38500"));
  expect(priceAt(0).value).toBe("");
});

test("purchase book prefers this supplier last price after a supplier change when history returns first", async () => {
  h.lastLineBySupplier["s-new"] = { found: false };
  await mount();
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("38500");
  h.deferHistory = true;
  h.deferLast = true;
  await pick(cell(0, 0), "Aung Chan Thar");
  await releaseHistory(historyBody("amlo", "tab", "38500"));
  await releaseLast({ found: true, unitId: "tab", unitPrice: "40000" });
  expect(priceAt().value).toBe("40000");
});

test("purchase book prefers this supplier last price after a supplier change when last-line returns first", async () => {
  h.lastLineBySupplier["s-new"] = { found: false };
  await mount();
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("38500");
  h.deferHistory = true;
  h.deferLast = true;
  await pick(cell(0, 0), "Aung Chan Thar");
  await releaseLast({ found: true, unitId: "tab", unitPrice: "40000" });
  await releaseHistory(historyBody("amlo", "tab", "38500"));
  expect(priceAt().value).toBe("40000");
});

test("purchase book keeps a restored draft price when the supplier changes", async () => {
  h.lastLineBySupplier["s-old"] = { found: true, unitId: "tab", unitPrice: "41000" };
  localStorage.setItem(
    "myat_kaung_purchase_draft_v1",
    JSON.stringify({
      v: 1,
      purchaseDate: "2026-12-24",
      sequence: 1,
      focusRow0: 0,
      rows: [
        {
          supplierId: "s-new",
          supplierText: "Aung Chan Thar",
          itemId: "amlo",
          itemName: "Amlosun 5 Tablets (SUN)",
          unitId: "tab",
          quantity: "656",
          unitPrice: "1000",
          discountPercent: "0",
          purchaseDate: "2026-12-24",
          buyerId: "me",
          buyerText: "ကိုကို",
        },
      ],
    }),
  );
  await mount();
  await flush(8);
  expect(priceAt().value).toBe("1000");
  await pick(cell(0, 0), "Other Supplier");
  await flush(8);
  expect(priceAt().value).toBe("1000");
});

test("purchase book fills a zero price when the supplier is chosen after the item", async () => {
  h.latestByItem = {};
  h.lastLineBySupplier["s-new"] = { found: true, unitId: "tab", unitPrice: "40000" };
  await mount();
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await flush(8);
  expect(Number(priceAt().value) || 0).toBe(0);
  await pick(cell(0, 0), "Aung Chan Thar");
  await waitForPrice("40000");
});

test("purchase book keeps a rescaled unit price when the supplier changes", async () => {
  h.lastLineBySupplier["s-new"] = { found: true, unitId: "tab", unitPrice: "40000" };
  h.lastLineBySupplier["s-old"] = { found: true, unitId: "tab", unitPrice: "41000" };
  await mount();
  await pick(cell(0, 0), "Aung Chan Thar");
  await pick(cell(0, 1), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("40000");
  await pick(cell(0, 3), "ဘူး (1 = 10 ပြား)");
  await waitForPrice("400000.00");
  await pick(cell(0, 0), "Other Supplier");
  await flush(8);
  expect(samePrice(priceAt().value, "400000.00")).toBe(true);
});

test("purchase book fills a new price when the item on a restored draft row changes", async () => {
  localStorage.setItem(
    "myat_kaung_purchase_draft_v1",
    JSON.stringify({
      v: 1,
      purchaseDate: "2026-12-24",
      sequence: 1,
      focusRow0: 0,
      rows: [
        {
          supplierId: "s-new",
          supplierText: "Aung Chan Thar",
          itemId: "amlo",
          itemName: "Amlosun 5 Tablets (SUN)",
          unitId: "tab",
          quantity: "656",
          unitPrice: "1000",
          discountPercent: "0",
          purchaseDate: "2026-12-24",
          buyerId: "me",
          buyerText: "ကိုကို",
        },
      ],
    }),
  );
  await mount();
  await flush(8);
  expect(priceAt().value).toBe("1000");
  await pick(cell(0, 1), "ဆီ");
  await waitForPrice("12000");
});
