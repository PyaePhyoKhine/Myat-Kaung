import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { ApiError } from "../api";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CustomerSaleInvoiceT1Page } from "./CustomerSaleInvoiceT1Page";

const h = vi.hoisted(() => ({
  api: vi.fn(),
  parse: vi.fn(),
  deferHistory: false,
  deferLast: false,
  gates: [] as { path: string; resolve: (value: unknown) => void }[],
  lastGates: [] as { path: string; resolve: (value: unknown) => void }[],
  patchError: null as string | null,
}));

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return { ...actual, api: h.api };
});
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

const CUSTOMERS = [
  { id: "c1", name: "ဦးမြ" },
  { id: "c2", name: "ဒေါ်ခင်" },
];
const BUYERS = [{ id: "me", name: "ကိုကို" }];
const ITEMS = [
  {
    id: "rice",
    name: "ဆန်",
    units: [
      { id: "pc", label: "လုံး", salePrice: "10", quantityInBase: "1" },
      { id: "pk", label: "ဖာ", salePrice: "70", quantityInBase: "6" },
      { id: "ctn", label: "ပုံး", salePrice: "0", quantityInBase: "48" },
      { id: "dust", label: "အမှုန့်", salePrice: "0", quantityInBase: "0" },
    ],
  },
  {
    id: "oil",
    name: "ဆီ",
    units: [{ id: "bottle", label: "ဗူး", salePrice: "99", quantityInBase: "1" }],
  },
  { id: "bare", name: "ဗလာ", units: [] },
  { id: "plain", name: "အလွတ်", units: [{ id: "ea", label: "ခု", salePrice: "0", quantityInBase: "1" }] },
  { id: "empty", name: "မရှိ", units: [{ id: "z", label: "ဇ", salePrice: "0", quantityInBase: "1" }] },
];

function historyBody(price: string, date: string, unitId = "pc") {
  const point = {
    lineId: `h-${date}-${unitId}`,
    saleDate: date,
    customerId: "c1",
    customerName: "ဦးမြ",
    sourceUnitId: unitId,
    sourceUnitLabel: "လုံး",
    sourceUnitPrice: price,
    sourceQuantityInBase: "1",
    unitPrice: price,
  };
  return { latest: point, changes: [point] };
}

function templateTx() {
  return {
    entrySource: "CUSTOMER_INVOICE_T1",
    saleDate: "2026-12-02",
    sequence: 4,
    customer: { id: "c1" },
    buyer: { id: "me", name: "ကိုကို" },
    customerInvoiceRef: "INV-1",
    saleSubtotalDiscountPercent: "0",
    locationId: "loc",
    lines: [{ id: "line-1", itemId: "rice", unitId: "pc", quantity: "2", unitPrice: "45", discountPercent: "0" }],
  };
}

const LOCATIONS = [
  { id: "loc", code: "MAIN", name: "ဂိုဒေါင်", kind: "WAREHOUSE", isDefault: true, active: true, sortOrder: 0 },
  { id: "branch", code: "BR", name: "ဆိုင်ခွဲ", kind: "SHOP", isDefault: false, active: true, sortOrder: 1 },
];

let openTx = templateTx();

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function installApiFallback(url: string, init?: { method?: string }) {
  const method = init?.method ?? "GET";
  if (method === "PATCH" && url === "/api/sales/transactions/tx-open" && h.patchError) {
    return Promise.reject(new Error(h.patchError));
  }
  if (method !== "GET" && url.startsWith("/api/sales/")) return Promise.resolve({});
  if (url === "/api/shop-settings") {
    return Promise.resolve({
      suggestedDate: "2026-12-10",
      defaultDateMode: "LAST_USED",
      defaultSettlement: "FULL_CREDIT",
      negativeStockMode: "WARN",
    });
  }
  if (url === "/api/customers") return Promise.resolve(CUSTOMERS);
  if (url === "/api/buyers") return Promise.resolve(BUYERS);
  if (url === "/api/items") return Promise.resolve(ITEMS);
  if (url === "/api/inventory/locations") return Promise.resolve(LOCATIONS);
  if (url === "/api/buyers/me") return Promise.resolve({ id: "me", name: "ကိုကို", phone: null });
  if (url === "/api/sales/transactions/tx-open") return Promise.resolve(openTx);
  if (url.startsWith("/api/sales/price-history")) {
    if (h.deferHistory) {
      return new Promise((resolve) => {
        h.gates.push({ path: url, resolve });
      });
    }
    const itemId = new URL(url, "http://local").searchParams.get("itemId");
    return Promise.resolve(historyBody(itemId === "oil" ? "77" : "11", "2026-11-01"));
  }
  if (url.startsWith("/api/sales/last-line")) {
    if (h.deferLast) {
      return new Promise((resolve) => {
        h.lastGates.push({ path: url, resolve });
      });
    }
    const params = new URL(url, "http://local").searchParams;
    const itemId = params.get("itemId");
    const customerId = params.get("customerId");
    if (itemId === "empty") return Promise.resolve({ found: false });
    if (itemId === "plain") {
      return Promise.resolve({ found: true, unitId: "ea", unitPrice: customerId === "c2" ? "30" : "15", unitLabel: "ခု" });
    }
    return Promise.resolve({ found: true, unitId: "bottle", unitPrice: "77", unitLabel: "ဗူး" });
  }
  return Promise.reject(new Error(`unexpected ${url}`));
}

function installApi() {
  h.api.mockImplementation((path: string, init?: { method?: string }) => {
    const url = String(path);
    return installApiFallback(url, init);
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
      <MemoryRouter initialEntries={[`/sales/customer-invoice-t1${search}`]}>
        <CustomerSaleInvoiceT1Page />
        <LocationProbe />
      </MemoryRouter>,
    );
  });
  await flush(8);
}

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="loc">{`${loc.pathname}${loc.search}`}</div>;
}

function customerInput() {
  const input = host?.querySelector<HTMLInputElement>('input[placeholder="ဝယ်သူ/ဖောက်သည်..."]');
  if (!input) throw new Error("customer input missing");
  return input;
}

function lineInput(row: number, col: number) {
  const input = host?.querySelector<HTMLInputElement>(`[data-svline-row="${row}"][data-svline-col="${col}"]`);
  if (!input) throw new Error(`cell ${row},${col} missing`);
  return input;
}

function priceAt(row: number) {
  return lineInput(row, 3);
}

function historyPaths() {
  return h.api.mock.calls.map((call) => String(call[0])).filter((path) => path.startsWith("/api/sales/price-history"));
}

function lastLinePaths() {
  return h.api.mock.calls.map((call) => String(call[0])).filter((path) => path.startsWith("/api/sales/last-line"));
}

function pageError() {
  return host?.querySelector(".error")?.textContent ?? "";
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

async function pickUnit(token: string) {
  const input = lineInput(0, 2);
  await act(async () => {
    input.focus();
  });
  await typeInto(input, token);
  const option = [...document.querySelectorAll("button.cell-combo__opt")].find((el) => (el.textContent ?? "").includes(token));
  if (!option) {
    const texts = [...document.querySelectorAll("button.cell-combo__opt")].map((el) => el.textContent);
    throw new Error(`missing unit ${token}: ${texts.join(" | ")}`);
  }
  await act(async () => {
    (option as HTMLButtonElement).click();
  });
}

async function waitForPrice(row: number, value: string) {
  for (let i = 0; i < 20; i += 1) {
    const input = host?.querySelector<HTMLInputElement>(`[data-svline-row="${row}"][data-svline-col="3"]`);
    if (input?.value === value) return;
    await flush();
  }
  const input = host?.querySelector<HTMLInputElement>(`[data-svline-row="${row}"][data-svline-col="3"]`);
  throw new Error(`price row ${row} is ${input?.value ?? "missing"}, expected ${value}; ${pageError()}`);
}

function saleWrites() {
  return h.api.mock.calls.filter((call) => {
    const path = String(call[0]);
    const method = String((call[1] as { method?: string } | undefined)?.method ?? "GET");
    return method !== "GET" && path.startsWith("/api/sales/");
  });
}

async function clickSave() {
  const button = [...(host?.querySelectorAll("button") ?? [])].find((el) => (el.textContent ?? "").includes("သိမ်းမယ်"));
  if (!button) throw new Error("save missing");
  await act(async () => {
    (button as HTMLButtonElement).click();
  });
  await flush(6);
}

async function clickHistory() {
  const button = host?.querySelector<HTMLButtonElement>('button[aria-label="မှတ်တမ်း"]:not([disabled])');
  if (!button) throw new Error("history button missing");
  await act(async () => {
    button.click();
  });
  await flush();
}

async function releaseHistoryCustomer(customerId: string, body: unknown) {
  const gates = h.gates.filter((gate) => new URL(gate.path, "http://local").searchParams.get("customerId") === customerId);
  if (gates.length === 0) throw new Error(`no history request for ${customerId}: ${h.gates.map((gate) => gate.path).join(" | ")}`);
  h.gates = h.gates.filter((gate) => !gates.includes(gate));
  await act(async () => {
    for (const gate of gates) gate.resolve(body);
  });
  await flush();
}

async function releaseUnit(unitId: string, body: unknown) {
  const gates = h.gates.filter((gate) => new URL(gate.path, "http://local").searchParams.get("unitId") === unitId);
  if (gates.length === 0) throw new Error(`no history request for ${unitId}: ${h.gates.map((gate) => gate.path).join(" | ")}`);
  h.gates = h.gates.filter((gate) => !gates.includes(gate));
  await act(async () => {
    for (const gate of gates) gate.resolve(body);
  });
  await flush();
}

async function importSheet() {
  h.parse.mockReturnValue({
    sheet: {
      date: "",
      party: "",
      invoiceNo: "",
      discountPercent: "",
      buyer: "",
      lines: [{ item: "အလွတ်", quantity: "2", unit: "ခု", unitPrice: "1234.50", discountPercent: "0" }],
    },
    errors: [],
  });
  const input = host?.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("file input missing");
  await act(async () => {
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["voucher"], "sale.xlsx")] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  let button: HTMLButtonElement | undefined;
  for (let i = 0; i < 10; i += 1) {
    button = [...document.querySelectorAll("button")].find((el) => (el.textContent ?? "").includes("ဇယားထဲထည့်မည်")) as HTMLButtonElement | undefined;
    if (button) break;
    await flush();
  }
  if (!button) throw new Error(`confirm missing: ${(document.body.textContent ?? "").slice(0, 400)}`);
  await act(async () => {
    button.click();
  });
  await flush();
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
  h.gates = [];
  h.lastGates = [];
  h.patchError = null;
  openTx = templateTx();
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

test("a blank unit, negative price, or discount over 100 is blocked before any save request", async () => {
  await renderPage("?templateTxId=tx-open");
  await waitForPrice(0, "45");
  await typeInto(priceAt(0), "-1");
  await clickSave();
  expect(host?.querySelector(".error")?.textContent).toContain("ဈေး မှန်ကန်စွာဖြည့်ပါ။");
  expect(saleWrites()).toEqual([]);

  await typeInto(priceAt(0), "45");
  await typeInto(lineInput(0, 4), "120");
  await clickSave();
  expect(host?.querySelector(".error")?.textContent).toContain("Discount % ကို 0 မှ 100 အတွင်း ဖြည့်ပါ။");
  expect(saleWrites()).toEqual([]);

  await pick(lineInput(0, 0), "ဗလာ");
  await clickSave();
  expect(host?.querySelector(".error")?.textContent).toContain("ယူနစ်ရွေးပါ။");
  expect(saleWrites()).toEqual([]);
});

test("changing the item on a saved row keeps the catalog sale price", async () => {
  await renderPage("?templateTxId=tx-open");
  await waitForPrice(0, "45");
  expect(historyPaths()).toEqual([]);
  await pick(lineInput(0, 0), "ဆီ");
  await flush(4);
  expect(priceAt(0).value).toBe("99");
  expect(lastLinePaths()).toEqual([]);
});

test("changing the item on a saved row uses the customer price when the catalog sale price is missing", async () => {
  await renderPage("?templateTxId=tx-open");
  await waitForPrice(0, "45");
  await pick(lineInput(0, 0), "အလွတ်");
  await waitForPrice(0, "15");
  expect(lastLinePaths().some((path) => new URL(path, "http://local").searchParams.get("customerId") === "c1")).toBe(true);
});

test("an unsaved row keeps a catalog sale price when the customer changes", async () => {
  await renderPage();
  await pick(lineInput(0, 0), "ဆန်");
  expect(priceAt(0).value).toBe("10");
  await pick(customerInput(), "ဦးမြ");
  await flush(8);
  expect(priceAt(0).value).toBe("10");
  expect(lastLinePaths()).toEqual([]);
});

test("an unsaved row with no catalog sale price uses the new customer's last price", async () => {
  await renderPage();
  await pick(lineInput(0, 0), "အလွတ်");
  expect(priceAt(0).value).toBe("");
  await pick(customerInput(), "ဦးမြ");
  await waitForPrice(0, "15");
  await pick(customerInput(), "ဒေါ်ခင်");
  await waitForPrice(0, "30");
});

test("an item with neither a catalog sale price nor a customer price stays empty", async () => {
  await renderPage();
  await pick(customerInput(), "ဦးမြ");
  await pick(lineInput(0, 0), "မရှိ");
  await flush(8);
  expect(priceAt(0).value).toBe("");
  expect(lastLinePaths().some((path) => path.includes("itemId=empty"))).toBe(true);
});

test("a typed price stays when the customer changes", async () => {
  await renderPage();
  await pick(lineInput(0, 0), "အလွတ်");
  await pick(customerInput(), "ဦးမြ");
  await waitForPrice(0, "15");
  await typeInto(priceAt(0), "20");
  await pick(customerInput(), "ဒေါ်ခင်");
  await flush(8);
  expect(priceAt(0).value).toBe("20");
});

test("a late last-line response does not replace a newer item", async () => {
  h.deferLast = true;
  await renderPage();
  await pick(customerInput(), "ဦးမြ");
  await pick(lineInput(0, 0), "အလွတ်");
  expect(h.lastGates.length).toBeGreaterThan(0);
  await pick(lineInput(0, 0), "ဆီ");
  expect(priceAt(0).value).toBe("99");
  const stale = h.lastGates.splice(0, h.lastGates.length);
  await act(async () => {
    for (const gate of stale) gate.resolve({ found: true, unitId: "ea", unitPrice: "15" });
  });
  await flush(4);
  expect(priceAt(0).value).toBe("99");
});

test("excel imported prices are not overwritten when the customer is applied", async () => {
  await renderPage();
  await importSheet();
  expect(priceAt(0).value).toBe("1234.50");
  await pick(customerInput(), "ဒေါ်ခင်");
  await flush(8);
  expect(priceAt(0).value).toBe("1234.50");
});

test("the open voucher is excluded from latest price history", async () => {
  await renderPage("?templateTxId=tx-open");
  await waitForPrice(0, "45");
  await clickHistory();
  const openCall = historyPaths().at(-1) ?? "";
  const openParams = new URL(openCall, "http://local").searchParams;
  expect(openParams.get("excludeTransactionId")).toBe("tx-open");
  expect(openParams.get("customerId")).toBe("c1");
  expect(openParams.get("itemId")).toBe("rice");

  await importSheet();
  expect(priceAt(1).value).toBe("1234.50");
  const before = historyPaths().length;
  await pick(lineInput(2, 0), "ဆီ");
  await flush();
  const fresh = historyPaths().slice(before);
  expect(fresh.length).toBeGreaterThan(0);
  for (const path of fresh) {
    const params = new URL(path, "http://local").searchParams;
    expect(params.has("excludeTransactionId")).toBe(false);
    expect(params.get("customerId")).toBe("c1");
  }
});

test("history list hides when the row item and unit no longer match", async () => {
  h.deferHistory = true;
  await renderPage();
  await pick(customerInput(), "ဦးမြ");
  await pick(lineInput(0, 0), "ဆန်");
  await releaseUnit("pc", historyBody("11", "2024-04-04"));
  await clickHistory();
  await releaseUnit("pc", historyBody("11", "2024-04-04"));
  expect(document.body.textContent ?? "").toContain("2024-04-04");

  await typeInto(customerInput(), "");
  await act(async () => {
    customerInput().blur();
  });
  await flush();
  await pick(lineInput(0, 0), "ဆီ");
  await flush();

  const panel = document.querySelector('[aria-label="ဈေးမှတ်တမ်း"]');
  expect(panel).not.toBeNull();
  expect(panel?.textContent ?? "").not.toContain("2024-04-04");
  expect(panel?.querySelector(".price-history-list")).toBeNull();
  expect(panel?.textContent ?? "").not.toContain("ဖတ်နေသည်...");
});

test("unit change uses the catalog price, then a rescaled price, then blank, and refreshes history", async () => {
  h.deferHistory = true;
  await renderPage();
  await pick(customerInput(), "ဦးမြ");
  await pick(lineInput(0, 0), "ဆန်");
  expect(priceAt(0).value).toBe("10");
  await clickHistory();
  expect(document.body.textContent ?? "").toContain("ဖတ်နေသည်...");

  await pickUnit("ဖာ");
  expect(priceAt(0).value).toBe("70");
  await releaseUnit("pc", historyBody("999", "1999-01-01"));
  expect(priceAt(0).value).toBe("70");
  expect(document.body.textContent ?? "").not.toContain("1999-01-01");
  expect(document.body.textContent ?? "").toContain("ဖတ်နေသည်...");
  const packCall = h.gates.find((gate) => new URL(gate.path, "http://local").searchParams.get("unitId") === "pk");
  expect(packCall).toBeTruthy();
  expect(new URL(packCall?.path ?? "", "http://local").searchParams.get("customerId")).toBe("c1");
  expect(new URL(packCall?.path ?? "", "http://local").searchParams.has("excludeTransactionId")).toBe(false);

  await releaseUnit("pk", historyBody("1", "2025-05-05", "pk"));
  expect(document.body.textContent ?? "").toContain("2025-05-05");
  expect(priceAt(0).value).toBe("70");

  await pickUnit("ပုံး");
  expect(priceAt(0).value).toBe("560.00");
  expect(document.querySelector('[aria-label="ဈေးမှတ်တမ်း"]')?.textContent ?? "").not.toContain("2025-05-05");

  await pickUnit("အမှုန့်");
  expect(priceAt(0).value).toBe("");
});

test("changing the header customer reloads history and a stale response is dropped", async () => {
  h.deferHistory = true;
  await renderPage();
  await pick(customerInput(), "ဦးမြ");
  await pick(lineInput(0, 0), "ဆန်");
  expect(priceAt(0).value).toBe("10");
  await clickHistory();
  await releaseHistoryCustomer("c1", historyBody("11", "2024-04-04"));
  expect(document.body.textContent ?? "").toContain("2024-04-04");

  await pick(customerInput(), "ဒေါ်ခင်");
  expect(document.body.textContent ?? "").not.toContain("2024-04-04");
  const reload = historyPaths().at(-1) ?? "";
  expect(new URL(reload, "http://local").searchParams.get("customerId")).toBe("c2");
  await releaseHistoryCustomer("c2", historyBody("22", "2025-08-08"));
  expect(document.body.textContent ?? "").toContain("2025-08-08");
  expect(document.body.textContent ?? "").not.toContain("2024-04-04");
  const stale = [...(host?.querySelectorAll("button") ?? [])].find((button) => (button.textContent ?? "").includes("2024-04-04"));
  expect(stale).toBeUndefined();
  expect(priceAt(0).value).toBe("10");
});

test("a stale price-history response is dropped when the header customer changes", async () => {
  h.deferHistory = true;
  await renderPage();
  await pick(customerInput(), "ဦးမြ");
  await pick(lineInput(0, 0), "ဆန်");
  await clickHistory();
  await pick(customerInput(), "ဒေါ်ခင်");
  await releaseHistoryCustomer("c1", historyBody("11", "2024-04-04"));
  expect(document.body.textContent ?? "").not.toContain("2024-04-04");
  expect(priceAt(0).value).toBe("10");
});

function warehouseSelect() {
  const select = [...(host?.querySelectorAll("select") ?? [])].find((el) => [...el.options].some((option) => option.value === "branch"));
  if (!select) throw new Error("warehouse select missing");
  return select;
}

async function chooseWarehouse(id: string) {
  const select = warehouseSelect();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    setter?.call(select, id);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

test("a T2 voucher blocks an item replacement before any request and still patches the same item", async () => {
  openTx.entrySource = "CUSTOMER_INVOICE_T2";
  await renderPage("?templateTxId=tx-open");
  await waitForPrice(0, "45");
  await pick(lineInput(0, 0), "ဆီ");
  await clickSave();
  expect(host?.querySelector(".error")?.textContent).toContain("ဒီရက်စွဲမှာ တစ်ခြားအရောင်းရှိပြီးသားပါ။ Sequence ပြောင်းပါ။");
  expect(saleWrites()).toEqual([]);

  await pick(lineInput(0, 0), "ဆန်");
  await typeInto(lineInput(0, 1), "3");
  await clickSave();
  const writes = saleWrites().map((call) => [String((call[1] as { method?: string }).method), String(call[0])]);
  expect(writes).toEqual([
    ["PATCH", "/api/sales/transactions/tx-open"],
    ["PATCH", "/api/sales/lines/line-1"],
  ]);
  expect((saleWrites()[1]?.[1] as { json?: { quantity?: string } }).json?.quantity).toBe("3");
});

test("a new line omits locationId until the warehouse field changes", async () => {
  openTx.locationId = "branch";
  await renderPage("?templateTxId=tx-open");
  await waitForPrice(0, "45");
  expect(warehouseSelect().value).toBe("branch");
  await pick(lineInput(1, 0), "ဆီ");
  await typeInto(lineInput(1, 1), "1");
  await clickSave();
  const posted = saleWrites().find((call) => String(call[0]) === "/api/sales/lines" && (call[1] as { method?: string }).method === "POST");
  expect(posted).toBeTruthy();
  expect((posted?.[1] as { json?: object }).json).not.toHaveProperty("locationId");
});

test("a blocked customer change shows the server message and sends no line requests", async () => {
  h.patchError = "ငွေရစာရင်းရှိလို့ ဝယ်သူ/ဖောက်သည် မပြောင်းနိုင်ပါ";
  await renderPage("?templateTxId=tx-open");
  await waitForPrice(0, "45");
  await pick(customerInput(), "ဒေါ်ခင်");
  await clickSave();
  expect(pageError()).toContain("ငွေရစာရင်းရှိလို့ ဝယ်သူ/ဖောက်သည် မပြောင်းနိုင်ပါ");
  expect(saleWrites().map((call) => [String((call[1] as { method?: string }).method), String(call[0])])).toEqual([
    ["PATCH", "/api/sales/transactions/tx-open"],
  ]);
});

test("invoice Enter moves to the next row first cell and Shift+Enter goes back", async () => {
  await renderPage();
  const qty = lineInput(1, 1);
  await act(async () => {
    qty.focus();
    qty.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });
  expect(document.activeElement).toBe(lineInput(2, 0));

  const back = lineInput(2, 1);
  await act(async () => {
    back.focus();
    back.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", shiftKey: true }));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });
  expect(document.activeElement).toBe(lineInput(1, 0));
});

test("cancel remounts the invoice so leftover header fields and the session buyer come back", async () => {
  await renderPage();
  await typeInto(host!.querySelector<HTMLInputElement>(".voucher-bar__inv")!, "INV-KEEP");
  await typeInto(customerInput(), "ဦးမြ");
  const cancel = [...(host?.querySelectorAll("button") ?? [])].find((el) => (el.textContent ?? "").includes("ပယ်ဖျက်"));
  if (!cancel) throw new Error("cancel missing");
  await act(async () => {
    cancel.click();
  });
  const confirm = [...document.querySelectorAll("button")].find((el) => (el.textContent ?? "").includes("ပယ်ဖျက်မည်"));
  if (!confirm) throw new Error("confirm missing");
  await act(async () => {
    confirm.click();
  });
  await flush(6);
  expect(host?.querySelector<HTMLInputElement>(".voucher-bar__inv")?.value).toBe("");
  expect(host?.querySelector<HTMLInputElement>('input[placeholder="ရောင်းပေးသူ..."]')?.value).toContain("ကိုကို");
});

test("changing the date before shop defaults arrive keeps the edited date", async () => {
  let resolveSettings: ((value: unknown) => void) | undefined;
  h.api.mockImplementation((path: string, init?: { method?: string }) => {
    const url = String(path);
    if (url === "/api/shop-settings") {
      return new Promise((resolve) => {
        resolveSettings = resolve;
      });
    }
    return installApiFallback(url, init);
  });
  await renderPage();
  const date = host?.querySelector<HTMLInputElement>(".voucher-bar__date");
  if (!date) throw new Error("date missing");
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(date, "2026-12-15");
    date.dispatchEvent(new Event("input", { bubbles: true }));
    date.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {
    resolveSettings?.({
      suggestedDate: "2026-12-10",
      defaultDateMode: "LAST_USED",
      defaultSettlement: "FULL_CREDIT",
      negativeStockMode: "WARN",
    });
  });
  await flush(4);
  expect(host?.querySelector<HTMLInputElement>(".voucher-bar__date")?.value).toBe("2026-12-15");
});

test("WARN continue after print keeps the print intent", async () => {
  let posts = 0;
  const original = h.api.getMockImplementation();
  h.api.mockImplementation((path: string, init?: { method?: string; json?: unknown }) => {
    if ((init?.method ?? "GET") === "POST" && String(path) === "/api/sales/customer-invoice-t1") {
      posts += 1;
      if (posts === 1) {
        return Promise.reject(
          new ApiError("လက်ကျန်မလောက်ပါ", 409, {
            code: "NEGATIVE_STOCK_WARN",
            shortages: [{ itemName: "ဆန်", onHandBase: "1", requestedQty: "2", unitLabel: "လုံး", requestedBase: "2", baseUnitLabel: "လုံး" }],
          }),
        );
      }
      return Promise.resolve({ id: "tx-new" });
    }
    return original?.(path, init);
  });
  await renderPage();
  await pick(customerInput(), "ဦးမြ");
  await pick(lineInput(0, 0), "ဆန်");
  await typeInto(lineInput(0, 1), "2");
  await typeInto(priceAt(0), "10");
  const print = [...(host?.querySelectorAll("button") ?? [])].find((el) => (el.textContent ?? "").includes("ပုံနှိပ်မယ်"));
  if (!print) throw new Error("print missing");
  await act(async () => {
    print.click();
  });
  await flush(6);
  const cont = [...document.querySelectorAll("button")].find((el) => (el.textContent ?? "").includes("ဆက်ရောင်းမည်"));
  if (!cont) throw new Error(`warn missing: ${pageError()}`);
  await act(async () => {
    cont.click();
  });
  await flush(6);
  expect(host?.querySelector("[data-testid=loc]")?.textContent).toBe("/sales/transactions/tx-new?print=1");
});

test("changing the warehouse on an existing voucher sends locationId with the new line", async () => {
  openTx.locationId = "branch";
  await renderPage("?templateTxId=tx-open");
  await waitForPrice(0, "45");
  await chooseWarehouse("loc");
  await pick(lineInput(1, 0), "ဆီ");
  await typeInto(lineInput(1, 1), "1");
  await clickSave();
  const posted = saleWrites().find((call) => String(call[0]) === "/api/sales/lines" && (call[1] as { method?: string }).method === "POST");
  expect((posted?.[1] as { json?: { locationId?: string } }).json?.locationId).toBe("loc");
});

test("saving an unchanged old voucher sends the header only", async () => {
  await renderPage("?templateTxId=tx-open");
  await waitForPrice(0, "45");
  await clickSave();
  const writes = saleWrites().map((call) => [String((call[1] as { method?: string }).method), String(call[0])]);
  expect(writes).toEqual([["PATCH", "/api/sales/transactions/tx-open"]]);
});
