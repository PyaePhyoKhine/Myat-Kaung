import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ConfirmProvider } from "../components/ui";
import { todayYangon } from "../lib/format";
import { sumSessionAmounts } from "../components/voucher/SplitSessionList";
import { purchaseVoucherConfig, saleVoucherConfig } from "../components/voucher/config";
import { SaleTransactionDetailPage } from "./SaleTransactionDetailPage";
import { TransactionDetailPage } from "./TransactionDetailPage";

const h = vi.hoisted(() => ({
  user: {
    id: "u",
    email: "a@example.com",
    name: null as string | null,
    role: "ADMIN",
    buyerId: null as string | null,
    permissions: undefined as undefined,
  },
  api: vi.fn(),
}));

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return { ...actual, api: h.api };
});
vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({ user: h.user }),
}));

const TEMPLATE = "ဒီဘောက်ချာအတိုင်း အသစ်ရိုက်မယ်";

function line(id: string, amount: string) {
  return {
    id,
    quantity: "2",
    unitPrice: "45",
    discountPercent: "2.5",
    lineAmount: amount,
    item: { id: "item1", name: "ခဲတံ" },
    unit: { id: "unit1", label: "လုံး" },
  };
}

function payments() {
  return [
    { id: "pay1", paymentDate: "2026-12-02", amount: "10.50", note: "အရစ်", moneyAccountId: "bank1" },
    { id: "pay2", paymentDate: "2026-12-03", amount: "1.00", note: null, moneyAccountId: null },
  ];
}

function purchaseFixture(over: Record<string, unknown> = {}) {
  return {
    id: "tx1",
    purchaseDate: "2026-12-02",
    sequence: 4,
    totalAmount: "100",
    paidAmount: "40",
    returnCredit: "5",
    apStatus: "OPEN",
    entrySource: "COMPANY_INVOICE_T3",
    supplierInvoiceRef: "INV-9",
    supplierSubtotalDiscountPercent: "2.5",
    supplier: { id: "s1", name: "ဆိုင်က" },
    location: { id: "loc", name: "ဂိုဒေါင်" },
    buyer: { id: "b1", name: "ကိုကို" },
    payments: payments(),
    lines: [line("l1", "90")],
    ...over,
  };
}

function saleFixture(over: Record<string, unknown> = {}) {
  return {
    id: "tx1",
    saleDate: "2026-12-02",
    sequence: 4,
    totalAmount: "100",
    receivedAmount: "40",
    returnCredit: "0",
    arStatus: "PARTIAL",
    entrySource: "CUSTOMER_INVOICE_T1",
    customerInvoiceRef: "INV-9",
    saleSubtotalDiscountPercent: "3",
    customer: { id: "c1", name: "ဦးမြ", phone: null, address: null },
    location: { id: "loc", name: "ဆိုင်" },
    buyer: { id: "b1", name: "ကိုကို" },
    payments: payments(),
    lines: [line("l1", "90")],
    ...over,
  };
}

const sessionFixture = {
  purchaseDate: "2026-12-02",
  sequence: 4,
  anchorId: "tx1",
  transactions: [
    {
      id: "tx1",
      entrySource: "COMPANY_INVOICE_T3",
      supplier: { id: "s1", name: "ဆိုင်က" },
      totalAmount: "100",
      paidAmount: "40.00",
      outstanding: "55.00",
      _count: { lines: 1 },
    },
    {
      id: "tx2",
      entrySource: "GRID",
      supplier: { id: "s2", name: "ဆိုင်ခ" },
      totalAmount: "20",
      paidAmount: "20.00",
      outstanding: "0.00",
      _count: { lines: 2 },
    },
  ],
};

let purchase = purchaseFixture();
let sale = saleFixture();
let sessionPayload: unknown = sessionFixture;
let purchaseReturns: unknown[] = [];
let saleReturns: unknown[] = [];
let root: Root | null = null;
let host: HTMLDivElement | null = null;

function Probe() {
  const location = useLocation();
  return <div data-loc={`${location.pathname}${location.search}`} />;
}

function buttonNamed(name: string, scope: ParentNode = document) {
  return [...scope.querySelectorAll("button")].find(
    (el) => (el.textContent ?? "").replace(/\s+/g, " ").trim() === name,
  ) as HTMLButtonElement | undefined;
}

function sent(path: string, method = "GET") {
  return h.api.mock.calls.filter((call) => call[0] === path && (call[1]?.method ?? "GET") === method);
}

async function settle() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function cleanup() {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
}

async function renderAt(path: string, previous?: string) {
  await cleanup();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const entries = previous ? [previous, path] : [path];
  await act(async () => {
    root?.render(
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <ConfirmProvider>
          <Probe />
          <Routes>
            <Route path="/purchases/transactions/:id" element={<TransactionDetailPage />} />
            <Route path="/sales/transactions/:id" element={<SaleTransactionDetailPage />} />
          </Routes>
        </ConfirmProvider>
      </MemoryRouter>,
    );
  });
  await settle();
}

async function submitPayment() {
  const form = document.querySelector("#mk-voucher-pay form");
  if (!form) throw new Error("payment form missing");
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
}

async function confirmDanger() {
  const dialog = document.querySelector("[role='dialog']");
  if (!dialog) throw new Error("confirm dialog missing");
  const button = [...dialog.querySelectorAll("button")].find((el) => (el.textContent ?? "").trim() === "ဖျက်မယ်");
  if (!button) throw new Error("confirm button missing");
  await act(async () => {
    (button as HTMLButtonElement).click();
  });
  await settle();
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({
    matches: query.includes("min-width: 1100"),
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
    addListener() {},
    removeListener() {},
  })) as unknown as typeof window.matchMedia;
  window.print = () => {};
  h.user.role = "ADMIN";
  purchase = purchaseFixture();
  sale = saleFixture();
  sessionPayload = sessionFixture;
  purchaseReturns = [];
  saleReturns = [];
  h.api.mockReset();
  h.api.mockImplementation((path: string, init?: { method?: string }) => {
    if (path === "/api/cash/money-accounts") return Promise.resolve([{ id: "bank1", name: "KBZ", kind: "BANK" }]);
    if (path === "/api/buyers") return Promise.resolve([{ id: "b1", name: "ကိုကို" }]);
    if (path === "/api/buyers/me") return Promise.resolve({ id: "me1", name: "ကျွန်တော်", phone: null });
    if (path === "/api/print-layout") return Promise.resolve({});
    if (path === "/api/purchases/transactions/tx1/session") return Promise.resolve(sessionPayload);
    if (path === "/api/sales/transactions/tx1/session") {
      return Promise.resolve({
        saleDate: "2026-12-02",
        sequence: 4,
        transactions: [
          {
            id: "tx1",
            entrySource: "CUSTOMER_INVOICE_T1",
            customer: { id: "c1", name: "ဦးမြ" },
            totalAmount: "100",
            lines: [{}],
          },
        ],
      });
    }
    if (path === "/api/purchases/transactions/tx1/payments") return Promise.resolve({ id: "np" });
    if (path === "/api/sales/transactions/tx1/payments") return Promise.resolve({ id: "np" });
    if (path.startsWith("/api/purchases/payments/") && init?.method === "DELETE") return Promise.resolve(undefined);
    if (path.startsWith("/api/sales/payments/") && init?.method === "DELETE") return Promise.resolve(undefined);
    if (path === "/api/purchases/transactions/tx1" && init?.method === "DELETE") return Promise.resolve({ lineIds: ["l1"] });
    if (path === "/api/sales/transactions/tx1" && init?.method === "DELETE") return Promise.resolve({ lineIds: ["l1"] });
    if (path === "/api/purchases/transactions/tx1") return Promise.resolve(purchase);
    if (path === "/api/sales/transactions/tx1") return Promise.resolve(sale);
    if (path === "/api/returns/purchases?purchaseId=tx1") return Promise.resolve(purchaseReturns);
    if (path === "/api/returns/sales?saleId=tx1") return Promise.resolve(saleReturns);
    return Promise.reject(new Error(`unexpected ${init?.method ?? "GET"} ${path}`));
  });
});

afterEach(async () => {
  await cleanup();
});

test("purchase voucher shows summary, account labels, and the split list", async () => {
  await renderAt("/purchases/transactions/tx1");
  const text = document.body.textContent ?? "";
  expect(text).toContain("ဆိုင်က — 2026-12-02 (#4)");
  expect(text).toContain("ဂိုဒေါင်");
  expect(text).toContain("မရှင်းရသေး");
  expect(text).toContain("အဝယ်(Voucher)");
  expect(text).toContain("Invoice ref: INV-9");
  expect(text).toContain("စုစုပေါင်း");
  expect(text).toContain("100 Ks");
  expect(text).toContain("ပြန်အမ်းကြွေး");
  expect(text).toContain("5 Ks");
  expect(text).toContain("ပေးပြီး");
  expect(text).toContain("40 Ks");
  expect(text).toContain("ကျန်");
  expect(text).toContain("55 Ks");
  expect(document.querySelector(".mk-stat--warn")?.textContent).toContain("ကျန်");
  expect(text).toContain("လိုင်းပေါင်း (gross)");
  expect(text).toContain("Supplier နှုတ် %");
  expect(text).toContain("2.5");
  expect(text).toContain("KBZ");
  expect(text).toContain("ငွေသား");
  expect(text).toContain("တစ်ဘောက်ချာနံပါတ်တည်းမှာ ဆိုင်အမျိုးမျိုး ပါလို့ ဆိုင်တစ်ခုချင်းစီအလိုက် ခွဲသိမ်းထားသည်။");
  expect(text).toContain("ဒီဘောက်ချာနံပါတ်မှာ ပါတဲ့ ဆိုင်များ (2)");
  expect(text).toContain("ယခု");
  expect(text).not.toContain("GRID");
  expect(text).not.toContain("(ယခုစာမျက်နှာ)");
  const split = document.querySelector(".mk-split-session");
  expect(split?.textContent).toContain("ဆိုင်ခ");
  expect(split?.textContent).toContain("ကျန် 55");
  expect(split?.textContent).toContain("ရှင်းပြီး");
  expect(split?.querySelector("tfoot")?.textContent).toContain("120");
  expect(split?.querySelector("tr.is-current")?.textContent).toContain("ဆိုင်က");
  expect(split?.querySelector("tr.is-current a[href='/purchases/transactions/tx1']")).toBeNull();
  expect(document.querySelector("a[href='/purchases/transactions/tx2']")?.textContent).toContain("ဖွင့်မယ်");
  expect(document.querySelector("a[href='/settle/payable/s2']")?.textContent).toContain("ငွေရှင်း");
  expect(document.querySelector("a[href='/settle/payable/s1']")?.textContent).toContain("ဒီဆိုင် ငွေရှင်း");
  expect(document.querySelector(".mk-voucher__crumbs a[href='/purchases/transactions']")?.textContent).toContain("ရက်စွဲအလိုက်");
  expect(buttonNamed(TEMPLATE)?.getAttribute("title")).toBe("ဒီဘောက်ချာရဲ့ ပစ္စည်းတွေကို ကူးပြီး ဘောက်ချာအသစ် ဖွင့်မယ်");
  expect(text).not.toContain("ပုံနှိပ်");
});

test("purchase payment posts the account payload", async () => {
  await renderAt("/purchases/transactions/tx1");
  await submitPayment();
  const post = sent("/api/purchases/transactions/tx1/payments", "POST");
  expect(post).toHaveLength(1);
  expect(post[0]?.[1]?.json).toEqual({
    paymentDate: todayYangon(),
    amount: "55",
    note: null,
    moneyAccountId: null,
  });
  expect(document.body.textContent).toContain("ငွေပေးမှတ်ပြီးပါပြီ။");
});

test("purchase payment delete and voucher delete wait for confirm", async () => {
  await renderAt("/purchases/transactions/tx1");
  const row = [...document.querySelectorAll("tr")].find((tr) => tr.textContent?.includes("KBZ"));
  const remove = row ? buttonNamed("ဖျက်မယ်", row) : undefined;
  if (!remove) throw new Error("payment delete missing");
  await act(async () => {
    remove.click();
  });
  await settle();
  expect(sent("/api/purchases/payments/pay1", "DELETE")).toHaveLength(0);
  expect(document.body.textContent).toContain("ဒီ payment ကိုဖျက်မလား?");
  await confirmDanger();
  expect(sent("/api/purchases/payments/pay1", "DELETE")).toHaveLength(1);

  await act(async () => {
    buttonNamed("ဘောက်ချာဖျက်မယ်")?.click();
  });
  await settle();
  expect(sent("/api/purchases/transactions/tx1", "DELETE")).toHaveLength(0);
  expect(document.body.textContent).toContain("အဝယ်ကို ဖျက်မလား?");
  await confirmDanger();
  expect(sent("/api/purchases/transactions/tx1", "DELETE")).toHaveLength(1);
});

test("purchase edit mode toggles line controls", async () => {
  await renderAt("/purchases/transactions/tx1");
  expect(document.querySelector(".mk-voucher-lines input")).toBeNull();
  await act(async () => {
    buttonNamed("ပြင်ဆင်မှု ဖွင့်မယ်")?.click();
  });
  expect(document.body.textContent).toContain("နောက်ဆုံးလိုင်းပါ။ အဝယ်စာရင်း၊ ငွေပေးမှတ်တမ်း၊ စတော့ခ်နဲ့ ဂျာနယ်ပါ တစ်ခါတည်း ဖျက်ပါမယ်။");
  expect(buttonNamed("ပြင်")).toBeTruthy();
  expect(document.querySelector(".mk-voucher-lines input")).toBeNull();
  await act(async () => {
    buttonNamed("ပြင်")?.click();
  });
  expect(document.querySelector(".mk-voucher-lines input")).not.toBeNull();
  await act(async () => {
    buttonNamed("မလုပ်တော့ပါ")?.click();
  });
  expect(document.querySelector(".mk-voucher-lines input")).toBeNull();
  await act(async () => {
    buttonNamed("ပြင်ဆင်မှု ပိတ်မယ်")?.click();
  });
  expect(buttonNamed("ပြင်")).toBeUndefined();
});

test("purchase hides edit, delete, and payment controls without edit access", async () => {
  h.user.role = "READ_ONLY";
  await renderAt("/purchases/transactions/tx1");
  expect(buttonNamed("ပြင်ဆင်မှု ဖွင့်မယ်")).toBeUndefined();
  expect(buttonNamed("ဖျက်မယ်")).toBeUndefined();
  expect(buttonNamed("ဘောက်ချာဖျက်မယ်")).toBeUndefined();
  expect(buttonNamed("ငွေပေးမယ်")).toBeUndefined();
  expect(buttonNamed("ငွေပေးမှတ်မယ်")).toBeUndefined();
  expect(buttonNamed("ပြောင်းမယ်")).toBeUndefined();
  expect(document.querySelector(".mk-kebab")).toBeNull();
  expect(buttonNamed(TEMPLATE)).toBeTruthy();
  expect(document.body.textContent).toContain("55 Ks");
});

test("purchase template button keeps the old entry urls", async () => {
  const cases = [
    ["COMPANY_INVOICE_T2", "/purchases/company-invoice-t3?templateTxId=tx1"],
    ["COMPANY_INVOICE_T3", "/purchases/company-invoice-t3?templateTxId=tx1"],
    ["GRID", "/purchases/entry?templateTxId=tx1"],
  ] as const;
  for (const [source, dest] of cases) {
    purchase = purchaseFixture({ entrySource: source });
    await renderAt("/purchases/transactions/tx1");
    await act(async () => {
      buttonNamed(TEMPLATE)?.click();
    });
    expect(document.querySelector("[data-loc]")?.getAttribute("data-loc")).toBe(dest);
  }
});

test("sale voucher shows receipt summary and account labels", async () => {
  await renderAt("/sales/transactions/tx1");
  const text = document.body.textContent ?? "";
  expect(text).toContain("ဦးမြ — 2026-12-02 (#4)");
  expect(text).toContain("တစ်စိတ်တစ်ပိုင်း");
  expect(text).toContain("အရောင်း(Voucher)");
  expect(text).toContain("စုစုပေါင်း");
  expect(text).toContain("ရပြီး");
  expect(text).toContain("40 Ks");
  expect(text).toContain("ကျန်");
  expect(text).toContain("60 Ks");
  expect(text).not.toContain("ပြန်အမ်းကြွေး");
  expect(text).toContain("Customer နှုတ် %");
  expect(text).toContain("KBZ");
  expect(text).toContain("ငွေသား");
  expect(text).toContain("ပုံနှိပ်");
  expect(text).not.toContain("ခွဲသိမ်းထားပါသည်");
  expect(document.querySelector("a[href='/settle/receivable/c1']")?.textContent).toContain("ဒီဖောက်သည် ငွေရှင်း");
  expect(buttonNamed("ငွေရမယ်")).toBeTruthy();
});

test("sale voucher uses the purchase labels when the item or unit was deleted", async () => {
  expect(saleVoucherConfig.itemMissing).toBe(purchaseVoucherConfig.itemMissing);
  expect(saleVoucherConfig.unitMissing).toBe(purchaseVoucherConfig.unitMissing);
  sale = saleFixture({
    lines: [{ id: "l1", quantity: "2", unitPrice: "45", discountPercent: "0", lineAmount: "90", item: null, unit: null }],
  });
  await renderAt("/sales/transactions/tx1");
  const text = document.body.textContent ?? "";
  expect(text).toContain("အမျိုးအမည်ဖျက်ထားသည်");
  expect(text).toContain("ယူနစ်ဖျက်ထားသည်");
});

test("sale payment posts to the sales endpoint", async () => {
  await renderAt("/sales/transactions/tx1");
  await submitPayment();
  const post = sent("/api/sales/transactions/tx1/payments", "POST");
  expect(post).toHaveLength(1);
  expect(post[0]?.[1]?.json).toEqual({
    paymentDate: todayYangon(),
    amount: "60",
    note: null,
    moneyAccountId: null,
  });
  expect(sent("/api/purchases/transactions/tx1/payments", "POST")).toHaveLength(0);
  expect(document.body.textContent).toContain("ငွေရမှတ်ပြီးပါပြီ။");
});

test("sale delete waits for confirm and read-only hides controls", async () => {
  await renderAt("/sales/transactions/tx1");
  await act(async () => {
    buttonNamed("ဘောက်ချာဖျက်မယ်")?.click();
  });
  await settle();
  expect(sent("/api/sales/transactions/tx1", "DELETE")).toHaveLength(0);
  expect(document.body.textContent).toContain("အရောင်းကို ဖျက်မလား?");
  await confirmDanger();
  expect(sent("/api/sales/transactions/tx1", "DELETE")).toHaveLength(1);

  h.user.role = "READ_ONLY";
  await renderAt("/sales/transactions/tx1");
  expect(buttonNamed("ပြင်ဆင်မှု ဖွင့်မယ်")).toBeUndefined();
  expect(buttonNamed("ဖျက်မယ်")).toBeUndefined();
  expect(buttonNamed("ငွေရမယ်")).toBeUndefined();
  expect(buttonNamed("ငွေရမှတ်မယ်")).toBeUndefined();
  expect(buttonNamed(TEMPLATE)).toBeTruthy();
  expect(buttonNamed("ပုံနှိပ်")).toBeTruthy();
});

test("sale template button keeps the old entry urls", async () => {
  const cases = [
    ["CUSTOMER_INVOICE_T1", "/sales/customer-invoice-t1?templateTxId=tx1"],
    ["CUSTOMER_INVOICE_T2", "/sales/customer-invoice-t2?templateTxId=tx1"],
    ["GRID", "/sales/entry?templateTxId=tx1"],
  ] as const;
  for (const [source, dest] of cases) {
    sale = saleFixture({ entrySource: source });
    await renderAt("/sales/transactions/tx1");
    await act(async () => {
      buttonNamed(TEMPLATE)?.click();
    });
    expect(document.querySelector("[data-loc]")?.getAttribute("data-loc")).toBe(dest);
  }
});

function returnFixture(over: Record<string, unknown> = {}) {
  return {
    id: "ret1",
    returnDate: "2026-12-04",
    reason: "ပျက်",
    refundAmount: "12.50",
    moneyAccountId: "bank1",
    lines: [
      {
        id: "rl1",
        quantity: "1",
        lineAmount: "20",
        item: { name: "ခဲတံ" },
        unit: { label: "လုံး" },
      },
    ],
    ...over,
  };
}

test("purchase voucher with a return shows the returns panel", async () => {
  purchaseReturns = [returnFixture({ apReduction: "7.50" })];
  await renderAt("/purchases/transactions/tx1");
  const panel = document.querySelector(".mk-voucher-returns");
  expect(panel).toBeTruthy();
  const text = panel?.textContent ?? "";
  expect(text).toContain("ပြန်အမ်းစာရင်း");
  expect(text).toContain("2026-12-04");
  expect(text).toContain("ပျက်");
  expect(text).toContain("ခဲတံ");
  expect(text).toContain("လုံး");
  expect(text).toContain("1");
  expect(text).toContain("20");
  expect(text).toContain("ငွေပြန် 12.5");
  expect(text).toContain("KBZ");
  expect(text).toContain("ပေးရန်လျှော့ 7.5");
  expect(document.querySelector(".mk-voucher-lines")?.nextElementSibling).toBe(panel);
});

test("sale voucher with a return shows the returns panel", async () => {
  saleReturns = [returnFixture({ arReduction: "7.50" })];
  await renderAt("/sales/transactions/tx1");
  const panel = document.querySelector(".mk-voucher-returns");
  expect(panel).toBeTruthy();
  const text = panel?.textContent ?? "";
  expect(text).toContain("ပြန်အမ်းစာရင်း");
  expect(text).toContain("2026-12-04");
  expect(text).toContain("ပျက်");
  expect(text).toContain("ခဲတံ");
  expect(text).toContain("ငွေပြန် 12.5");
  expect(text).toContain("KBZ");
  expect(text).toContain("ရရန်လျှော့ 7.5");
});

test("voucher without returns shows no returns panel", async () => {
  await renderAt("/purchases/transactions/tx1");
  expect(document.querySelector(".mk-voucher-returns")).toBeNull();
  expect(document.body.textContent).not.toContain("ပြန်အမ်းစာရင်း");
  await renderAt("/sales/transactions/tx1");
  expect(document.querySelector(".mk-voucher-returns")).toBeNull();
  expect(document.body.textContent).not.toContain("ပြန်အမ်းစာရင်း");
});

test("fully cash-refunded return still shows the returns panel", async () => {
  sale = saleFixture({ returnCredit: "0" });
  saleReturns = [returnFixture({ refundAmount: "20", arReduction: "0", moneyAccountId: "bank1" })];
  await renderAt("/sales/transactions/tx1");
  expect(document.body.textContent).not.toContain("ပြန်အမ်းကြွေး");
  const panel = document.querySelector(".mk-voucher-returns");
  expect(panel).toBeTruthy();
  expect(panel?.textContent).toContain("ငွေပြန် 20");
  expect(panel?.textContent).toContain("ရရန်လျှော့ 0");
  expect(panel?.textContent).toContain("KBZ");

  purchase = purchaseFixture({ returnCredit: "0" });
  purchaseReturns = [returnFixture({ refundAmount: "20", apReduction: "0", moneyAccountId: "bank1" })];
  await renderAt("/purchases/transactions/tx1");
  expect(document.body.textContent).not.toContain("ပြန်အမ်းကြွေး");
  expect(document.querySelector(".mk-voucher-returns")?.textContent).toContain("ပေးရန်လျှော့ 0");
});

test("session totals add decimal money without float drift", () => {
  expect(sumSessionAmounts(["0.10", "0.20"])).toBe("0.30");
  expect(sumSessionAmounts(["0.10", "0.20", "0.30", "0.40", "0.50", "0.60", "0.70", "0.80"])).toBe("3.60");
});

test("split list keeps the current shop visible and totals every voucher", async () => {
  const rows = ["0.10", "0.20", "0.30", "0.40", "0.50", "0.60", "0.70", "0.80"].map((totalAmount, index) => ({
    id: index === 7 ? "tx1" : `other-${index}`,
    entrySource: "GRID",
    supplier: { id: `s-${index}`, name: index < 2 ? `ပုန်းကွယ်-${index}` : index === 7 ? "ဆိုင်က" : `ဆိုင်-${index}` },
    totalAmount,
    outstanding: "0.00",
    _count: { lines: 1 },
  }));
  sessionPayload = { purchaseDate: "2026-12-02", sequence: 4, transactions: rows };
  await renderAt("/purchases/transactions/tx1");
  const split = document.querySelector(".mk-split-session");
  expect(split?.textContent).not.toContain("ပုန်းကွယ်-0");
  expect(split?.textContent).toContain("ဆိုင်က");
  expect(split?.textContent).toContain("ယခု");
  expect(split?.textContent).toContain("နောက်ထပ် 2 ခု ပြမယ်");
  expect(split?.querySelector("tfoot")?.textContent).toContain("3.6");
  await act(async () => {
    buttonNamed("နောက်ထပ် 2 ခု ပြမယ်")?.click();
  });
  expect(document.querySelector(".mk-split-session")?.textContent).toContain("ပုန်းကွယ်-0");
  expect(buttonNamed("ခေါက်မယ်")).toBeTruthy();
  expect(document.querySelector(".mk-split-session tfoot")?.textContent).toContain("3.6");
});

test("settle breadcrumb stays on the party page and other shops keep from", async () => {
  await renderAt("/purchases/transactions/tx1?from=settle");
  const back = document.querySelector(".mk-voucher__crumbs a.mk-back");
  expect(back?.getAttribute("href")).toBe("/settle/payable/s1");
  expect(back?.textContent).toContain("← ပေးရန် · ဆိုင်က");
  expect(document.body.textContent).not.toContain("ဒီဆိုင် ငွေရှင်း");
  expect(document.body.textContent).not.toContain("ရက်စွဲအလိုက်");
  expect(document.querySelector("a[href='/purchases/transactions/tx2?from=settle']")).not.toBeNull();
  await act(async () => {
    buttonNamed(TEMPLATE)?.click();
  });
  expect(document.querySelector("[data-loc]")?.getAttribute("data-loc")).toBe("/purchases/company-invoice-t3?templateTxId=tx1");
});

test("payment-log breadcrumb returns to the filtered log", async () => {
  await renderAt("/purchases/transactions/tx1?from=payments", "/payments/paid?from=2026-01-01&to=2026-06-01&account=bank1");
  const back = document.querySelector<HTMLAnchorElement>(".mk-voucher__crumbs a.mk-back");
  expect(back?.getAttribute("href")).toBe("/payments/paid");
  expect(back?.textContent).toContain("ငွေပေးမှတ်တမ်း");
  expect(document.querySelector("a[href='/purchases/transactions/tx2?from=payments']")).not.toBeNull();
  expect(document.body.textContent).toContain("ဒီဆိုင် ငွေရှင်း");
  await act(async () => {
    back?.click();
  });
  await settle();
  expect(document.querySelector("[data-loc]")?.getAttribute("data-loc")).toBe(
    "/payments/paid?from=2026-01-01&to=2026-06-01&account=bank1",
  );
});

test("applied return locks sale voucher delete and edit and links the return list", async () => {
  saleReturns = [returnFixture({ arReduction: "7.50", appliedToTransactionId: "tx1", saleId: "src1" })];
  await renderAt("/sales/transactions/tx1");
  const lock = "ပြန်အမ်းနှုတ်ထားသောကြောင့် ဖျက်၍/ပြင်၍မရ";
  expect(document.body.textContent).toContain(lock);
  expect(document.querySelector("a[href='/returns?kind=sales']")?.textContent).toContain("Return စာရင်း");
  const edit = buttonNamed("ပြင်ဆင်မှု ဖွင့်မယ်");
  expect(edit?.disabled).toBe(true);
  expect(edit?.getAttribute("title")).toBe(lock);
  await act(async () => {
    document.querySelector<HTMLElement>(".mk-kebab summary")?.click();
  });
  const remove = buttonNamed("ဘောက်ချာဖျက်မယ်");
  expect(remove?.disabled).toBe(true);
  expect(remove?.getAttribute("title")).toBe(lock);
  await act(async () => {
    remove?.click();
  });
  await settle();
  expect(sent("/api/sales/transactions/tx1", "DELETE")).toHaveLength(0);
});

test("applied return locks purchase voucher delete and edit and links the return list", async () => {
  purchaseReturns = [returnFixture({ apReduction: "7.50", appliedToTransactionId: "tx1", purchaseId: "src1" })];
  await renderAt("/purchases/transactions/tx1");
  const lock = "ပြန်အမ်းနှုတ်ထားသောကြောင့် ဖျက်၍/ပြင်၍မရ";
  expect(document.body.textContent).toContain(lock);
  expect(document.querySelector("a[href='/returns?kind=purchases']")?.textContent).toContain("Return စာရင်း");
  const edit = buttonNamed("ပြင်ဆင်မှု ဖွင့်မယ်");
  expect(edit?.disabled).toBe(true);
  expect(edit?.getAttribute("title")).toBe(lock);
  await act(async () => {
    document.querySelector<HTMLElement>(".mk-kebab summary")?.click();
  });
  const remove = buttonNamed("ဘောက်ချာဖျက်မယ်");
  expect(remove?.disabled).toBe(true);
  expect(remove?.getAttribute("title")).toBe(lock);
  await act(async () => {
    remove?.click();
  });
  await settle();
  expect(sent("/api/purchases/transactions/tx1", "DELETE")).toHaveLength(0);
});

test("sale settle and payment-log breadcrumbs use the receivable paths", async () => {
  await renderAt("/sales/transactions/tx1?from=settle");
  const settleBack = document.querySelector(".mk-voucher__crumbs a.mk-back");
  expect(settleBack?.getAttribute("href")).toBe("/settle/receivable/c1");
  expect(settleBack?.textContent).toContain("← ရရန် · ဦးမြ");
  expect(document.body.textContent).not.toContain("ဒီဖောက်သည် ငွေရှင်း");

  await renderAt("/sales/transactions/tx1?from=payments");
  const logBack = document.querySelector<HTMLAnchorElement>(".mk-voucher__crumbs a.mk-back");
  expect(logBack?.getAttribute("href")).toBe("/payments/received");
  expect(logBack?.textContent).toContain("ငွေလက်ခံမှတ်တမ်း");
  await act(async () => {
    logBack?.click();
  });
  await settle();
  expect(document.querySelector("[data-loc]")?.getAttribute("data-loc")).toBe("/payments/received");
});
