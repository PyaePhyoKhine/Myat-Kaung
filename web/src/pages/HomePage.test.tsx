import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MODULE_KEYS, defaultPermissions, type ModuleAccess, type UserPermissions } from "../auth/access";
import { HomePage } from "./HomePage";

const h = vi.hoisted(() => ({
  user: {
    id: "u",
    email: "a@example.com",
    name: null as string | null,
    role: "ADMIN",
    buyerId: null as string | null,
    permissions: undefined as UserPermissions | undefined,
  },
  api: vi.fn(),
}));

vi.mock("../api", () => ({ api: h.api }));
vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({ user: h.user }),
}));

type Stock = { id: string; name: string; code: string | null; onHandBase: string; minQty?: string };

function perms(access: ModuleAccess): UserPermissions {
  return {
    modules: Object.fromEntries(MODULE_KEYS.map((key) => [key, access])) as UserPermissions["modules"],
    rows: { sales: "all", purchases: "all" },
  };
}

function home(over: Partial<{
  sales: { transactionCount: number; totalAmount: string; openCount: number; openBalance: string } | null;
  purchases: { openCount: number; openBalance: string } | null;
  receipts: { count: number; amount: string } | null;
  payments: { count: number; amount: string } | null;
  negativeStock: Stock[] | null;
  lowStock: Stock[] | null;
  overdueAfterDays: number | null;
  overdueReceivable: { count: number; balance: string } | null;
  overduePayable: { count: number; balance: string } | null;
}> = {}) {
  return {
    today: "2026-12-10",
    sales: { transactionCount: 3, totalAmount: "1500.5", openCount: 2, openBalance: "800" },
    purchases: { openCount: 1, openBalance: "400" },
    receipts: { count: 4, amount: "200" },
    payments: { count: 1, amount: "50" },
    negativeStock: [] as Stock[],
    lowStock: [] as Stock[],
    overdueAfterDays: 7 as number | null,
    overdueReceivable: null as { count: number; balance: string } | null,
    overduePayable: null as { count: number; balance: string } | null,
    ...over,
  };
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function focusLabels() {
  return [...(host?.querySelectorAll("a, button") ?? [])].map((el) => {
    return el.getAttribute("aria-label") || (el.textContent ?? "").replace(/\s+/g, " ").trim();
  });
}

async function renderPage() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>,
    );
  });
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  h.user.role = "ADMIN";
  h.user.permissions = defaultPermissions("ADMIN");
  h.api.mockReset();
  h.api.mockImplementation((path: string) => {
    if (path === "/api/home") return Promise.resolve(home());
    if (path === "/api/cash/money-accounts") return Promise.resolve([]);
    return Promise.reject(new Error("unexpected"));
  });
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

test("first load uses skeleton, then formats money and keeps header → KPI → alert focus order", async () => {
  let release: (value: ReturnType<typeof home>) => void = () => {};
  h.api.mockImplementation((path: string) => {
    if (path === "/api/home") return new Promise((resolve) => { release = resolve; });
    if (path === "/api/cash/money-accounts") {
      return Promise.resolve([
        { id: "c", name: "လက်ငွေ", kind: "CASH", balance: "10" },
        { id: "b", name: "ဘဏ်စာရင်း", kind: "BANK", balance: "-15.5" },
      ]);
    }
    return Promise.reject(new Error("unexpected"));
  });
  await renderPage();
  expect(host?.querySelector(".mk-home__skel-card")).not.toBeNull();
  const styled = [...(host?.querySelectorAll("[style]") ?? [])].map((el) => el.getAttribute("style"));
  expect(styled.every((value) => value === "--mk-page-header-h: 0px;")).toBe(true);
  expect(host?.querySelector(".home-grid, .metric-card, .alert-card")).toBeNull();

  const negative = Array.from({ length: 6 }, (_, index) => ({
    id: `n${index}`,
    name: `ပစ္စည်း${index}`,
    code: index === 0 ? "A1" : null,
    onHandBase: "-1.5",
  }));
  await act(async () => {
    release(home({
      negativeStock: negative,
      lowStock: [{ id: "l", name: "နည်း", code: null, onHandBase: "1", minQty: "4" }],
      overdueReceivable: { count: 2, balance: "100.5" },
      overduePayable: { count: 1, balance: "-3" },
    }));
  });
  await flush();

  expect(host?.textContent).toContain("2026-12-10 · မြန်မာစံတော်ချိန်");
  expect(host?.textContent).toContain("1,500.5");
  expect(host?.textContent).toContain("ဘောက်ချာ 3 ခု");
  expect(host?.textContent).toContain("4 ကြိမ်");
  expect(host?.textContent).toContain("ပစ္စည်း0 (A1)");
  expect(host?.textContent).toContain("နည်း — လက်ကျန်");
  expect(host?.textContent).toContain("အနည်းဆုံးပမာဏ မထားသော ပစ္စည်းကို မပြပါ။");
  expect(host?.querySelectorAll(".mk-home__items")[0]?.querySelectorAll("li")).toHaveLength(5);
  expect(host?.textContent).toContain("အားလုံးကြည့်မယ် (6)");
  expect(host?.textContent).not.toContain("အမြန်လုပ်ဆောင်ချက်");
  expect(host?.querySelectorAll(".mk-btn--primary")).toHaveLength(1);
  expect(host?.querySelector("a.mk-stat.mk-stat--warn")?.textContent).toContain("ရရန်ကျန်");
  expect(host?.textContent).toContain("လက်ငွေ");
  expect(host?.textContent).toContain("ဘဏ်");
  const negatives = [...(host?.querySelectorAll(".mk-num--neg") ?? [])].map((el) => el.textContent);
  expect(negatives).toContain("−15.5");

  const labels = focusLabels();
  const refresh = labels.indexOf("ပြန်တင်မယ်");
  const kpi = labels.findIndex((label) => label.includes("ယနေ့အရောင်း"));
  const alert = labels.findIndex((label) => label === "ကြည့်မယ်");
  const cash = labels.findIndex((label) => label.includes("စီမံမယ်"));
  expect(labels[0]).toBe("အရောင်းသွင်း");
  expect(refresh).toBeGreaterThan(0);
  expect(refresh).toBeLessThan(kpi);
  expect(kpi).toBeLessThan(alert);
  expect(alert).toBeLessThan(cash);
  expect(host?.querySelector("a[href='/sales/customer-invoice-t1']")).not.toBeNull();
  expect(host?.querySelector("a[href='/sales/transactions']")).not.toBeNull();
  expect(host?.querySelector("a[href='/stock']")?.textContent).toContain("အားလုံးကြည့်မယ်");
});

test("hides null blocks, gates links, and shows the clear state when nothing is overdue", async () => {
  h.user.role = "ENTRY";
  h.user.permissions = perms("view");
  h.api.mockImplementation((path: string) => {
    if (path === "/api/home") {
      return Promise.resolve(home({
        purchases: null,
        payments: null,
        overdueAfterDays: null,
      }));
    }
    return Promise.reject(new Error("cash should not load"));
  });
  await renderPage();
  await flush();

  expect(host?.textContent).toContain("ယနေ့အရောင်း");
  expect(host?.textContent).toContain("ရရန်ကျန်");
  expect(host?.textContent).not.toContain("ပေးရန်ကျန်");
  expect(host?.textContent).not.toContain("ယနေ့ငွေပေး");
  expect(host?.textContent).not.toContain("အရောင်းသွင်း");
  expect(host?.textContent).not.toContain("အဝယ်သွင်း");
  expect(host?.textContent).toContain("ငွေလက်ခံ");
  expect(host?.textContent).toContain("အမြန်ရွေးချယ်ရန်");
  expect(host?.textContent).not.toContain("ငွေသား / ဘဏ် လက်ကျန်");
  expect(host?.textContent).toContain("သတိပေးစရာ မရှိပါ");
  expect(host?.querySelector("a[href='/settings']")?.textContent).toBe("Admin က ဆိုင်ဆက်တင်မှာ ရက်ထည့်ပါ။");
  expect(h.api.mock.calls.some((call) => call[0] === "/api/cash/money-accounts")).toBe(false);
  expect(host?.querySelector(".mk-stat--warn")).toBeNull();
});

test("a sales figure stays on the page without a link when sales cannot be viewed", async () => {
  h.user.role = "ENTRY";
  h.user.permissions = {
    ...perms("view"),
    modules: { ...perms("view").modules, sales: "none" },
  };
  h.api.mockImplementation((path: string) => {
    if (path === "/api/home") return Promise.resolve(home());
    return Promise.resolve([]);
  });
  await renderPage();
  await flush();
  expect(host?.textContent).toContain("ယနေ့အရောင်း");
  expect(host?.querySelector("a[href='/sales/transactions']")).toBeNull();
  expect(host?.querySelector("a[href='/settle/receivable']")).toBeNull();
  expect(host?.querySelector("a[href='/settle/payable']")).not.toBeNull();
});

test("a failed cash request hides the panel and a failed home request can be retried", async () => {
  h.api.mockImplementation((path: string) => {
    if (path === "/api/home") return Promise.reject(new Error("မဖွင့်နိုင်ပါ"));
    return Promise.reject(new Error("cash down"));
  });
  await renderPage();
  await flush();
  expect(host?.textContent).toContain("မဖွင့်နိုင်ပါ");
  expect(host?.textContent).toContain("ပြန်စမ်းမယ်");
  expect(host?.textContent).not.toContain("ငွေသား / ဘဏ် လက်ကျန်");

  h.api.mockImplementation((path: string) => {
    if (path === "/api/home") return Promise.resolve(home({ sales: null, purchases: null, receipts: null, payments: null, negativeStock: null, lowStock: null }));
    return Promise.reject(new Error("cash down"));
  });
  const retry = [...(host?.querySelectorAll("button") ?? [])].find((button) => button.textContent === "ပြန်စမ်းမယ်");
  await act(async () => {
    retry?.click();
  });
  await flush();
  expect(host?.textContent).toContain("ပြစရာ မရှိပါ");
  expect(host?.textContent).not.toContain("ငွေသား / ဘဏ် လက်ကျန်");
});

test("warns the open balance when the overdue block exists even if its count is zero", async () => {
  h.api.mockImplementation((path: string) => {
    if (path === "/api/home") {
      return Promise.resolve(home({
        overdueReceivable: { count: 0, balance: "0" },
        overduePayable: { count: 2, balance: "9" },
      }));
    }
    return Promise.resolve([]);
  });
  await renderPage();
  await flush();
  const warned = [...(host?.querySelectorAll(".mk-stat--warn") ?? [])].map((card) => card.textContent ?? "");
  expect(warned.some((text) => text.includes("ရရန်ကျန်"))).toBe(true);
  expect(warned.some((text) => text.includes("ပေးရန်ကျန်"))).toBe(true);
  expect(host?.textContent).not.toContain("ရက်ကျော်ရရန်");
  expect(host?.textContent).toContain("ရက်ကျော်ပေးရန်");
});
