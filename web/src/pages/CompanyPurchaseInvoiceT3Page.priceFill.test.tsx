import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CompanyPurchaseInvoiceT3Page } from "./CompanyPurchaseInvoiceT3Page";

const h = vi.hoisted(() => ({
  api: vi.fn(),
  parse: vi.fn(),
  deferHistory: false,
  deferLast: false,
  historyGates: [] as { path: string; resolve: (value: unknown) => void }[],
  lastGates: [] as { path: string; resolve: (value: unknown) => void }[],
  lastLine: { found: false } as { found: boolean; unitId?: string; unitPrice?: string },
  lastLineBySupplier: {} as Record<string, { found: boolean; unitId?: string; unitPrice?: string }>,
  latestByItem: {} as Record<string, string>,
}));

vi.mock("../api", () => ({ api: h.api }));
vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u", email: "a@example.com", name: "Admin", role: "ADMIN", buyerId: null, permissions: undefined },
    loading: false,
  }),
}));
vi.mock("../lib/entryExcel", async () => {
  const actual = await vi.importActual<typeof import("../lib/entryExcel")>("../lib/entryExcel");
  return { ...actual, parseVoucherWorkbook: (data: ArrayBuffer) => h.parse(data) };
});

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
      { id: "tab", code: "tab", label: "ပြား", purchasePrice: "0", quantityInBase: "1" },
      { id: "box", code: "box", label: "ဘူး", purchasePrice: "0", quantityInBase: "10" },
    ],
  },
  {
    id: "oil",
    name: "ဆီ",
    units: [{ id: "tin", code: "tin", label: "ဗူး", purchasePrice: "0", quantityInBase: "1" }],
  },
];
const LOCATIONS = [{ id: "loc", code: "MAIN", name: "ဂိုဒေါင်", kind: "WAREHOUSE", isDefault: true, active: true, sortOrder: 0 }];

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

function templateTx() {
  return {
    entrySource: "COMPANY_INVOICE_T3",
    purchaseDate: "2026-12-02",
    sequence: 4,
    supplier: { id: "s-new" },
    buyer: { id: "me", name: "ကိုကို" },
    supplierInvoiceRef: "INV-1",
    supplierSubtotalDiscountPercent: "0",
    locationId: "loc",
    lines: [{ id: "line-1", itemId: "amlo", unitId: "tab", quantity: "2", unitPrice: "45", discountPercent: "0" }],
  };
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function installApi() {
  h.api.mockImplementation((path: string) => {
    const url = String(path);
    if (url === "/api/shop-settings") {
      return Promise.resolve({
        suggestedDate: "2026-12-10",
        defaultDateMode: "LAST_USED",
        defaultSettlement: "FULL_CREDIT",
        negativeStockMode: "BLOCK",
      });
    }
    if (url === "/api/suppliers") return Promise.resolve(SUPPLIERS);
    if (url === "/api/buyers") return Promise.resolve(BUYERS);
    if (url === "/api/items") return Promise.resolve(ITEMS);
    if (url === "/api/inventory/locations") return Promise.resolve(LOCATIONS);
    if (url === "/api/buyers/me") return Promise.resolve({ id: "me", name: "ကိုကို", phone: null });
    if (url === "/api/purchases/transactions/tx-open") return Promise.resolve(templateTx());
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

async function renderPage(search = "") {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <MemoryRouter initialEntries={[`/purchases/company-invoice-t3${search}`]}>
        <CompanyPurchaseInvoiceT3Page />
      </MemoryRouter>,
    );
  });
  await flush(8);
}

function supplierInput() {
  const input = host?.querySelector<HTMLInputElement>('input[placeholder="ဖြန့်ဖြူးရောင်းချသူ..."]');
  if (!input) throw new Error("supplier input missing");
  return input;
}

function lineInput(row: number, col: number) {
  const input = host?.querySelector<HTMLInputElement>(`[data-pvline-row="${row}"][data-pvline-col="${col}"]`);
  if (!input) throw new Error(`cell ${row},${col} missing`);
  return input;
}

function priceAt(row = 0) {
  return lineInput(row, 3);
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

async function importSheet() {
  h.parse.mockReturnValue({
    sheet: {
      date: "",
      party: "",
      invoiceNo: "",
      discountPercent: "",
      buyer: "",
      lines: [{ item: "Amlosun 5 Tablets (SUN)", quantity: "2", unit: "ပြား", unitPrice: "1234.50", discountPercent: "0" }],
    },
    errors: [],
  });
  const input = host?.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("file input missing");
  await act(async () => {
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["voucher"], "purchase.xlsx")] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  let button: HTMLButtonElement | undefined;
  for (let i = 0; i < 10; i += 1) {
    button = [...document.querySelectorAll("button")].find((el) => (el.textContent ?? "").includes("ဇယားထဲထည့်မည်")) as
      | HTMLButtonElement
      | undefined;
    if (button) break;
    await flush();
  }
  if (!button) throw new Error(`confirm missing: ${(document.body.textContent ?? "").slice(0, 400)}`);
  await act(async () => {
    button.click();
  });
  await flush(6);
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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
  h.parse.mockReset();
  installApi();
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  document.body.innerHTML = "";
});

test("purchase invoice fills the latest history price when this supplier has no last line", async () => {
  await renderPage();
  await pick(supplierInput(), "Aung Chan Thar");
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("38500");
});

test("purchase invoice prefers this supplier last price when history returns first", async () => {
  h.deferHistory = true;
  h.deferLast = true;
  await renderPage();
  await pick(supplierInput(), "Aung Chan Thar");
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await releaseHistory(historyBody("amlo", "tab", "38500"));
  await releaseLast({ found: true, unitId: "tab", unitPrice: "40000" });
  expect(priceAt().value).toBe("40000");
});

test("purchase invoice prefers this supplier last price when last-line returns first", async () => {
  h.deferHistory = true;
  h.deferLast = true;
  await renderPage();
  await pick(supplierInput(), "Aung Chan Thar");
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await releaseLast({ found: true, unitId: "tab", unitPrice: "40000" });
  await releaseHistory(historyBody("amlo", "tab", "38500"));
  expect(priceAt().value).toBe("40000");
});

test("purchase invoice fills the latest history price when no supplier is selected", async () => {
  await renderPage();
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("38500");
  expect(h.api.mock.calls.some((call) => String(call[0]).startsWith("/api/purchases/last-line"))).toBe(false);
});

test("purchase invoice keeps a typed price when late history and last-line responses arrive", async () => {
  h.deferHistory = true;
  h.deferLast = true;
  await renderPage();
  await pick(supplierInput(), "Aung Chan Thar");
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await typeInto(priceAt(), "111");
  await releaseLast({ found: true, unitId: "tab", unitPrice: "40000" });
  await releaseHistory(historyBody("amlo", "tab", "38500"));
  expect(priceAt().value).toBe("111");
});

test("purchase invoice leaves a saved template price unchanged", async () => {
  await renderPage("?templateTxId=tx-open");
  await waitForPrice("45");
  await flush(8);
  expect(priceAt().value).toBe("45");
});

test("purchase invoice leaves an imported price unchanged", async () => {
  await renderPage();
  await pick(supplierInput(), "Aung Chan Thar");
  await importSheet();
  expect(priceAt().value).toBe("1234.50");
  await flush(8);
  expect(priceAt().value).toBe("1234.50");
});

test("purchase invoice replaces the previous item price when the item changes", async () => {
  await renderPage();
  await pick(supplierInput(), "Aung Chan Thar");
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("38500");
  await pick(lineInput(0, 0), "ဆီ");
  await waitForPrice("12000");
});

test("purchase invoice rescales a supplier last price from another unit", async () => {
  h.lastLine = { found: true, unitId: "box", unitPrice: "60" };
  await renderPage();
  await pick(supplierInput(), "Aung Chan Thar");
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("6.00");
});

test("purchase invoice refills this supplier last price after the item was chosen first", async () => {
  h.lastLineBySupplier["s-new"] = { found: true, unitId: "tab", unitPrice: "40000" };
  await renderPage();
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("38500");
  await pick(supplierInput(), "Aung Chan Thar");
  await waitForPrice("40000");
});

test("purchase invoice falls back to latest history when switching to a supplier with no last line", async () => {
  h.lastLineBySupplier["s-new"] = { found: true, unitId: "tab", unitPrice: "40000" };
  h.lastLineBySupplier["s-old"] = { found: false };
  await renderPage();
  await pick(supplierInput(), "Aung Chan Thar");
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("40000");
  await pick(supplierInput(), "Other Supplier");
  await waitForPrice("38500");
});

test("purchase invoice uses the new supplier last price when switching suppliers", async () => {
  h.lastLineBySupplier["s-new"] = { found: true, unitId: "tab", unitPrice: "40000" };
  h.lastLineBySupplier["s-old"] = { found: true, unitId: "tab", unitPrice: "41000" };
  await renderPage();
  await pick(supplierInput(), "Aung Chan Thar");
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("40000");
  await pick(supplierInput(), "Other Supplier");
  await waitForPrice("41000");
});

test("purchase invoice keeps a typed price when the supplier changes", async () => {
  h.lastLineBySupplier["s-new"] = { found: true, unitId: "tab", unitPrice: "40000" };
  h.lastLineBySupplier["s-old"] = { found: true, unitId: "tab", unitPrice: "41000" };
  await renderPage();
  await pick(supplierInput(), "Aung Chan Thar");
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("40000");
  await typeInto(priceAt(), "111");
  await pick(supplierInput(), "Other Supplier");
  await flush(8);
  expect(priceAt().value).toBe("111");
});

test("purchase invoice leaves a template price unchanged when the supplier changes", async () => {
  h.lastLine = { found: true, unitId: "tab", unitPrice: "40000" };
  h.lastLineBySupplier["s-old"] = { found: true, unitId: "tab", unitPrice: "41000" };
  await renderPage("?templateTxId=tx-open");
  await waitForPrice("45");
  await pick(supplierInput(), "Other Supplier");
  await flush(8);
  expect(priceAt().value).toBe("45");
});

test("purchase invoice leaves an imported price unchanged when the supplier changes", async () => {
  h.lastLineBySupplier["s-old"] = { found: true, unitId: "tab", unitPrice: "41000" };
  await renderPage();
  await pick(supplierInput(), "Aung Chan Thar");
  await importSheet();
  expect(priceAt().value).toBe("1234.50");
  await pick(supplierInput(), "Other Supplier");
  await flush(8);
  expect(priceAt().value).toBe("1234.50");
});

test("purchase invoice leaves a saved template line price unchanged when the supplier changes", async () => {
  h.lastLine = { found: true, unitId: "tab", unitPrice: "40000" };
  h.lastLineBySupplier["s-old"] = { found: true, unitId: "tab", unitPrice: "41000" };
  await renderPage("?templateTxId=tx-open");
  await waitForPrice("45");
  await flush(8);
  expect(priceAt().value).toBe("45");
  await pick(supplierInput(), "Other Supplier");
  await flush(8);
  expect(priceAt().value).toBe("45");
});

test("purchase invoice keeps the price when the supplier is cleared", async () => {
  h.lastLineBySupplier["s-new"] = { found: true, unitId: "tab", unitPrice: "40000" };
  await renderPage();
  await pick(supplierInput(), "Aung Chan Thar");
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("40000");
  await typeInto(supplierInput(), "");
  await flush(8);
  expect(priceAt().value).toBe("40000");
});

test("purchase invoice keeps a template price when loading auto-selects the supplier", async () => {
  h.lastLine = { found: true, unitId: "tab", unitPrice: "40000" };
  await renderPage("?templateTxId=tx-open");
  await waitForPrice("45");
  await flush(8);
  expect(priceAt().value).toBe("45");
  expect(supplierInput().value).toContain("Aung Chan Thar");
});

test("purchase invoice applies a late last-line price to the original row after a row is inserted above", async () => {
  h.deferHistory = true;
  h.deferLast = true;
  await renderPage();
  await pick(supplierInput(), "Aung Chan Thar");
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await clickButton("အပေါ်");
  await releaseLast({ found: true, unitId: "tab", unitPrice: "40000" });
  await releaseHistory(historyBody("amlo", "tab", "38500"));
  expect(priceAt(0).value).toBe("");
  expect(priceAt(1).value).toBe("40000");
});

test("purchase invoice ignores a late last-line price after the original row is deleted", async () => {
  h.deferHistory = true;
  h.deferLast = true;
  window.confirm = () => true;
  await renderPage();
  await pick(supplierInput(), "Aung Chan Thar");
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await deleteRow(0);
  await releaseLast({ found: true, unitId: "tab", unitPrice: "40000" });
  await releaseHistory(historyBody("amlo", "tab", "38500"));
  expect(priceAt(0).value).toBe("");
});

test("purchase invoice prefers this supplier last price after a supplier change when history returns first", async () => {
  await renderPage();
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("38500");
  h.deferHistory = true;
  h.deferLast = true;
  await pick(supplierInput(), "Aung Chan Thar");
  await releaseHistory(historyBody("amlo", "tab", "38500"));
  await releaseLast({ found: true, unitId: "tab", unitPrice: "40000" });
  expect(priceAt().value).toBe("40000");
});

test("purchase invoice prefers this supplier last price after a supplier change when last-line returns first", async () => {
  await renderPage();
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("38500");
  h.deferHistory = true;
  h.deferLast = true;
  await pick(supplierInput(), "Aung Chan Thar");
  await releaseLast({ found: true, unitId: "tab", unitPrice: "40000" });
  await releaseHistory(historyBody("amlo", "tab", "38500"));
  expect(priceAt().value).toBe("40000");
});

test("purchase invoice fills a zero price when the supplier is chosen after the item", async () => {
  h.latestByItem = {};
  h.lastLineBySupplier["s-new"] = { found: true, unitId: "tab", unitPrice: "40000" };
  await renderPage();
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await flush(8);
  expect(Number(priceAt().value) || 0).toBe(0);
  await pick(supplierInput(), "Aung Chan Thar");
  await waitForPrice("40000");
});

test("purchase invoice keeps a rescaled unit price when the supplier changes", async () => {
  h.lastLineBySupplier["s-new"] = { found: true, unitId: "tab", unitPrice: "40000" };
  h.lastLineBySupplier["s-old"] = { found: true, unitId: "tab", unitPrice: "41000" };
  await renderPage();
  await pick(supplierInput(), "Aung Chan Thar");
  await pick(lineInput(0, 0), "Amlosun 5 Tablets (SUN)");
  await waitForPrice("40000");
  await pick(lineInput(0, 2), "ဘူး (1 = 10 ပြား)");
  await waitForPrice("400000.00");
  await pick(supplierInput(), "Other Supplier");
  await flush(8);
  expect(samePrice(priceAt().value, "400000.00")).toBe(true);
});
