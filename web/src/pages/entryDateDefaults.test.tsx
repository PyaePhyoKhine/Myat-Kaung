import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { todayYangon } from "../lib/format";
import { PurchasesEntryPage } from "./PurchasesEntryPage";
import { SalesEntryPage } from "./SalesEntryPage";

const h = vi.hoisted(() => ({ api: vi.fn() }));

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

const CUSTOMERS = [{ id: "c1", name: "ဦးမြ" }];
const SUPPLIERS = [{ id: "s1", name: "ဦးမြ" }];
const BUYERS = [{ id: "me", name: "ကိုကို" }];
const ITEMS = [{ id: "rice", name: "ဆန်", units: [{ id: "pc", label: "လုံး", salePrice: "10", purchasePrice: "8", quantityInBase: "1" }] }];
const LOCATIONS = [{ id: "loc", code: "MAIN", name: "ဂိုဒေါင်", kind: "WAREHOUSE", isDefault: true, active: true, sortOrder: 0 }];

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function installApi(suggestedDate = "2026-12-01") {
  h.api.mockImplementation((path: string) => {
    const url = String(path);
    if (url === "/api/shop-settings") {
      return Promise.resolve({
        suggestedDate,
        defaultDateMode: "LAST_USED",
        defaultSettlement: "FULL_CREDIT",
        negativeStockMode: "BLOCK",
      });
    }
    if (url === "/api/customers") return Promise.resolve(CUSTOMERS);
    if (url === "/api/suppliers") return Promise.resolve(SUPPLIERS);
    if (url === "/api/buyers") return Promise.resolve(BUYERS);
    if (url === "/api/items") return Promise.resolve(ITEMS);
    if (url === "/api/inventory/locations") return Promise.resolve(LOCATIONS);
    if (url === "/api/buyers/me") return Promise.resolve({ id: "me", name: "ကိုကို", phone: null });
    if (url.startsWith("/api/sales/") || url.startsWith("/api/purchases/")) return Promise.resolve([]);
    return Promise.resolve([]);
  });
}

async function flush(times = 1) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render(page: "sale" | "purchase") {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <MemoryRouter initialEntries={[page === "sale" ? "/sales" : "/purchases"]}>
        {page === "sale" ? <SalesEntryPage /> : <PurchasesEntryPage />}
      </MemoryRouter>,
    );
  });
  await flush(10);
}

function dateInput() {
  const input = host?.querySelector<HTMLInputElement>(".voucher-bar__date");
  if (!input) throw new Error("date missing");
  return input;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.innerWidth = 1200;
  window.innerHeight = 800;
  HTMLElement.prototype.getBoundingClientRect = () =>
    ({ top: 10, bottom: 40, left: 16, right: 200, width: 184, height: 30, x: 16, y: 10, toJSON() { return {}; } }) as DOMRect;
  HTMLElement.prototype.scrollIntoView = () => undefined;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  localStorage.clear();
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

test("sale book uses shop default date when the draft has no filled rows", async () => {
  localStorage.setItem(
    "myat_kaung_sale_draft_v1",
    JSON.stringify({ v: 1, saleDate: "2026-11-02", sequence: 1, rows: [], focusRow0: 0 }),
  );
  await render("sale");
  expect(dateInput().value).toBe("2026-12-01");
  expect(host?.textContent ?? "").not.toContain("မူကြမ်းမှ ပြန်ယူထားသည်");
});

test("sale book restores a complete draft date and offers switching back to today", async () => {
  localStorage.setItem(
    "myat_kaung_sale_draft_v1",
    JSON.stringify({
      v: 1,
      saleDate: "2026-11-02",
      sequence: 1,
      focusRow0: 0,
      rows: [{ customerId: "c1", customerText: "ဦးမြ", itemId: "rice", itemName: "ဆန်", unitId: "pc", quantity: "1", unitPrice: "10", buyerId: "", buyerText: "" }],
    }),
  );
  await render("sale");
  expect(dateInput().value).toBe("2026-11-02");
  expect(host?.textContent ?? "").toContain("မူကြမ်းမှ ပြန်ယူထားသည် (ရက်စွဲ 2026-11-02)");
  const button = [...(host?.querySelectorAll("button") ?? [])].find((el) => (el.textContent ?? "").includes("ယနေ့သို့ပြောင်း"));
  if (!button) throw new Error("today button missing");
  await act(async () => {
    button.click();
  });
  expect(dateInput().value).toBe(todayYangon());
});

test("purchase book uses shop default date when the draft has no filled rows", async () => {
  localStorage.setItem(
    "myat_kaung_purchase_draft_v1",
    JSON.stringify({ v: 1, purchaseDate: "2026-11-03", sequence: 1, rows: [], focusRow0: 0 }),
  );
  await render("purchase");
  expect(dateInput().value).toBe("2026-12-01");
  expect(host?.textContent ?? "").not.toContain("မူကြမ်းမှ ပြန်ယူထားသည်");
});

test("purchase book restores a complete draft date and offers switching back to today", async () => {
  localStorage.setItem(
    "myat_kaung_purchase_draft_v1",
    JSON.stringify({
      v: 1,
      purchaseDate: "2026-11-03",
      sequence: 1,
      focusRow0: 0,
      rows: [{ supplierId: "s1", supplierText: "ဦးမြ", itemId: "rice", itemName: "ဆန်", unitId: "pc", quantity: "1", unitPrice: "8", buyerId: "", buyerText: "" }],
    }),
  );
  await render("purchase");
  expect(dateInput().value).toBe("2026-11-03");
  expect(host?.textContent ?? "").toContain("မူကြမ်းမှ ပြန်ယူထားသည် (ရက်စွဲ 2026-11-03)");
});
