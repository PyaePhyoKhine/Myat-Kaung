import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CompanyPurchaseInvoiceT3Page } from "./CompanyPurchaseInvoiceT3Page";

const h = vi.hoisted(() => ({ api: vi.fn(), patchError: null as string | null }));

vi.mock("../api", () => ({ api: h.api }));
vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u", email: "a@example.com", name: "Admin", role: "ADMIN", buyerId: null, permissions: undefined },
    loading: false,
  }),
}));

const SUPPLIERS = [
  { id: "s1", name: "ဦးမြ" },
  { id: "s2", name: "ဒေါ်ခင်" },
];
const BUYERS = [{ id: "me", name: "ကိုကို" }];
const ITEMS = [
  {
    id: "rice",
    name: "ဆန်",
    units: [{ id: "pc", code: "pc", label: "လုံး", purchasePrice: "10", quantityInBase: "1" }],
  },
  {
    id: "oil",
    name: "ဆီ",
    units: [{ id: "bottle", code: "bt", label: "ဗူး", purchasePrice: "99", quantityInBase: "1" }],
  },
  { id: "bare", name: "ဗလာ", units: [] },
];
const LOCATIONS = [
  { id: "loc", code: "MAIN", name: "ဂိုဒေါင်", kind: "WAREHOUSE", isDefault: true, active: true, sortOrder: 0 },
  { id: "branch", code: "BR", name: "ဆိုင်ခွဲ", kind: "SHOP", isDefault: false, active: true, sortOrder: 1 },
];

function templateTx() {
  return {
    entrySource: "COMPANY_INVOICE_T3",
    purchaseDate: "2026-12-02",
    sequence: 4,
    supplier: { id: "s1" },
    buyer: { id: "me", name: "ကိုကို" },
    supplierInvoiceRef: "INV-1",
    supplierSubtotalDiscountPercent: "0",
    locationId: "loc",
    lines: [{ id: "line-1", itemId: "rice", unitId: "pc", quantity: "2", unitPrice: "45", discountPercent: "0" }],
  };
}

let openTx = templateTx();
let root: Root | null = null;
let host: HTMLDivElement | null = null;

function installApi() {
  h.api.mockImplementation((path: string, init?: { method?: string }) => {
    const url = String(path);
    const method = init?.method ?? "GET";
    if (method === "PATCH" && url === "/api/purchases/transactions/tx-open" && h.patchError) {
      return Promise.reject(new Error(h.patchError));
    }
    if (method !== "GET" && url.startsWith("/api/purchases/")) return Promise.resolve({});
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
    if (url === "/api/purchases/transactions/tx-open") return Promise.resolve(openTx);
    if (url.startsWith("/api/purchases/price-history")) return Promise.resolve({ latest: null, changes: [] });
    if (url.startsWith("/api/purchases/last-line")) return Promise.resolve({ found: false });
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

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="loc">{`${loc.pathname}${loc.search}`}</div>;
}

async function renderPage(search = "?templateTxId=tx-open") {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <MemoryRouter initialEntries={[`/purchases/company-invoice-t3${search}`]}>
        <CompanyPurchaseInvoiceT3Page />
        <LocationProbe />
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

function purchaseWrites() {
  return h.api.mock.calls.filter((call) => {
    const path = String(call[0]);
    const method = String((call[1] as { method?: string } | undefined)?.method ?? "GET");
    return method !== "GET" && path.startsWith("/api/purchases/");
  });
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
  if (!option) throw new Error(`missing ${label}`);
  await act(async () => {
    (option as HTMLButtonElement).click();
  });
}

async function waitForPrice(value: string) {
  for (let i = 0; i < 20; i += 1) {
    if (lineInput(0, 3).value === value) return;
    await flush();
  }
  throw new Error(`price is ${lineInput(0, 3).value}, expected ${value}`);
}

async function clickSave() {
  const button = [...(host?.querySelectorAll("button") ?? [])].find((el) => (el.textContent ?? "").includes("သိမ်းမယ်"));
  if (!button) throw new Error("save missing");
  await act(async () => {
    (button as HTMLButtonElement).click();
  });
  await flush(6);
}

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
  openTx = templateTx();
  h.patchError = null;
  h.api.mockReset();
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
  await renderPage();
  await waitForPrice("45");
  await typeInto(lineInput(0, 3), "-1");
  await clickSave();
  expect(host?.querySelector(".error")?.textContent).toContain("ဈေး မှန်ကန်စွာဖြည့်ပါ။");
  expect(purchaseWrites()).toEqual([]);

  await typeInto(lineInput(0, 3), "45");
  await typeInto(lineInput(0, 4), "120");
  await clickSave();
  expect(host?.querySelector(".error")?.textContent).toContain("Discount % ကို 0 မှ 100 အတွင်း ဖြည့်ပါ။");
  expect(purchaseWrites()).toEqual([]);

  await pick(lineInput(0, 0), "ဗလာ");
  await clickSave();
  expect(host?.querySelector(".error")?.textContent).toContain("ယူနစ်ရွေးပါ။");
  expect(purchaseWrites()).toEqual([]);
});

test("a T2 voucher blocks an item replacement before any request and still patches the same item", async () => {
  openTx.entrySource = "COMPANY_INVOICE_T2";
  await renderPage();
  await waitForPrice("45");
  await pick(lineInput(0, 0), "ဆီ");
  await clickSave();
  expect(host?.querySelector(".error")?.textContent).toContain("ဒီရက်စွဲမှာ တစ်ခြားအဝယ်ရှိပြီးသားပါ။ Sequence ပြောင်းပါ။");
  expect(purchaseWrites()).toEqual([]);

  await pick(lineInput(0, 0), "ဆန်");
  await typeInto(lineInput(0, 1), "3");
  await clickSave();
  const writes = purchaseWrites().map((call) => [String((call[1] as { method?: string }).method), String(call[0])]);
  expect(writes).toEqual([
    ["PATCH", "/api/purchases/transactions/tx-open"],
    ["PATCH", "/api/purchases/lines/line-1"],
  ]);
  expect((purchaseWrites()[1]?.[1] as { json?: { quantity?: string } }).json?.quantity).toBe("3");
});

test("a new line omits locationId until the warehouse field changes", async () => {
  openTx.locationId = "branch";
  await renderPage();
  await waitForPrice("45");
  expect(warehouseSelect().value).toBe("branch");
  await pick(lineInput(1, 0), "ဆီ");
  await typeInto(lineInput(1, 1), "1");
  await clickSave();
  const posted = purchaseWrites().find((call) => String(call[0]) === "/api/purchases/lines" && (call[1] as { method?: string }).method === "POST");
  expect(posted).toBeTruthy();
  expect((posted?.[1] as { json?: object }).json).not.toHaveProperty("locationId");
});

test("a blocked supplier change shows the server message and sends no line requests", async () => {
  h.patchError = "ငွေပေးမှတ်တမ်းရှိလို့ ဖြန့်ဖြူးရောင်းချသူ မပြောင်းနိုင်ပါ";
  await renderPage();
  await waitForPrice("45");
  await pick(supplierInput(), "ဒေါ်ခင်");
  await clickSave();
  expect(host?.querySelector(".error")?.textContent).toContain("ငွေပေးမှတ်တမ်းရှိလို့ ဖြန့်ဖြူးရောင်းချသူ မပြောင်းနိုင်ပါ");
  expect(purchaseWrites().map((call) => [String((call[1] as { method?: string }).method), String(call[0])])).toEqual([
    ["PATCH", "/api/purchases/transactions/tx-open"],
  ]);
});

test("invoice Enter moves to the next row first cell and Shift+Enter goes back", async () => {
  await renderPage();
  await waitForPrice("45");
  const qty = lineInput(0, 1);
  await act(async () => {
    qty.focus();
    qty.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });
  expect(document.activeElement).toBe(lineInput(1, 0));

  const back = lineInput(1, 1);
  await act(async () => {
    back.focus();
    back.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", shiftKey: true }));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });
  expect(document.activeElement).toBe(lineInput(0, 0));
});

test("cancel remounts the purchase invoice so leftover header fields and the session buyer come back", async () => {
  await renderPage("");
  await typeInto(host!.querySelector<HTMLInputElement>(".voucher-bar__inv")!, "INV-KEEP");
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

test("FULL_CREDIT purchase save opens the purchase detail without print", async () => {
  h.api.mockImplementation((path: string, init?: { method?: string }) => {
    const url = String(path);
    const method = init?.method ?? "GET";
    if (method === "POST" && url === "/api/purchases/company-invoice-t3") return Promise.resolve({ id: "tx-new" });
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
    if (url.startsWith("/api/purchases/price-history")) return Promise.resolve({ latest: null, changes: [] });
    if (url.startsWith("/api/purchases/last-line")) return Promise.resolve({ found: false });
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  await renderPage("");
  await pick(supplierInput(), "ဦးမြ");
  await pick(lineInput(0, 0), "ဆန်");
  await typeInto(lineInput(0, 1), "2");
  await typeInto(lineInput(0, 3), "10");
  await clickSave();
  expect(host?.querySelector("[data-testid=loc]")?.textContent).toBe("/purchases/transactions/tx-new");
});

test("changing the warehouse on an existing voucher sends locationId with the new line", async () => {
  openTx.locationId = "branch";
  await renderPage();
  await waitForPrice("45");
  await chooseWarehouse("loc");
  await pick(lineInput(1, 0), "ဆီ");
  await typeInto(lineInput(1, 1), "1");
  await clickSave();
  const posted = purchaseWrites().find((call) => String(call[0]) === "/api/purchases/lines" && (call[1] as { method?: string }).method === "POST");
  expect((posted?.[1] as { json?: { locationId?: string } }).json?.locationId).toBe("loc");
});

test("saving an unchanged old voucher sends the header only", async () => {
  await renderPage();
  await waitForPrice("45");
  await clickSave();
  const writes = purchaseWrites().map((call) => [String((call[1] as { method?: string }).method), String(call[0])]);
  expect(writes).toEqual([["PATCH", "/api/purchases/transactions/tx-open"]]);
});
