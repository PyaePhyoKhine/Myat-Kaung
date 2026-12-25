import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { yearToDateRange } from "../components/ui";
import { monthStartYangon, todayYangon } from "../lib/format";
import { notifyPaymentsChanged } from "../lib/paymentEvents";
import { PaymentLogPage } from "./PaymentLogPage";

const h = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock("../api", () => ({ api: h.api }));

const log = {
  rows: [
    {
      id: "p1",
      paymentDate: "2026-12-02",
      amount: "10.50",
      note: "အရစ်",
      createdAt: "2026-12-02T12:00:00.000Z",
      moneyAccount: { id: "bank1", name: "KBZ", kind: "BANK" },
      transaction: {
        id: "t1",
        sequence: 3,
        saleDate: "2026-12-01",
        totalAmount: "100.00",
        party: { id: "c1", name: "ဦးမြ" },
      },
    },
    {
      id: "p2",
      paymentDate: "2026-12-03",
      amount: "1.00",
      note: null,
      createdAt: "2026-12-03T12:00:00.000Z",
      moneyAccount: null,
      transaction: {
        id: "t2",
        sequence: 4,
        saleDate: "2026-12-01",
        totalAmount: "20.00",
        party: { id: "c1", name: "ဦးမြ" },
      },
    },
  ],
  groups: [
    {
      paymentDate: "2026-12-03",
      partyId: "c1",
      partyName: "ဦးမြ",
      total: "1.00",
      count: 1,
      paymentIds: ["p2"],
    },
    {
      paymentDate: "2026-12-02",
      partyId: "c1",
      partyName: "ဦးမြ",
      total: "10.50",
      count: 1,
      paymentIds: ["p1"],
    },
  ],
  summary: {
    count: 3,
    total: "20.00",
    byAccount: [
      { moneyAccountId: null, name: "ငွေသား", kind: "CASH", total: "1.00", count: 1 },
      { moneyAccountId: "bank1", name: "KBZ", kind: "BANK", total: "10.50", count: 1 },
    ],
  },
  truncated: true,
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;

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
  h.api.mockReset();
  h.api.mockImplementation((path: string) => {
    if (path === "/api/cash/money-accounts") {
      return Promise.resolve([{ id: "bank1", name: "KBZ", kind: "BANK" }]);
    }
    if (path === "/api/customers" || path === "/api/suppliers") return Promise.resolve([{ id: "c1", name: "ဦးမြ" }]);
    if (path.startsWith("/api/sales/payments") || path.startsWith("/api/purchases/payments")) return Promise.resolve(log);
    return Promise.reject(new Error(path));
  });
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function renderLog(kind: "sale" | "purchase" = "sale") {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <MemoryRouter>
        <PaymentLogPage kind={kind} />
      </MemoryRouter>,
    );
  });
  await flush();
}

test("renders receipt rows, account badges, the truncated alert, and filters from an account chip", async () => {
  await renderLog("sale");
  expect(host?.textContent).toContain("ငွေလက်ခံမှတ်တမ်း");
  expect(host?.textContent).toContain("ဦးမြ");
  expect(host?.textContent).toContain("#3 · 2026-12-01");
  expect(host?.textContent).toContain("အရစ်");
  expect(host?.textContent).toContain("—");
  expect(host?.querySelector(".mk-badge--info")?.textContent).toContain("KBZ");
  expect(host?.querySelector(".mk-badge--info")?.textContent).toContain("ဘဏ်");
  expect(host?.querySelector(".mk-badge--neutral")?.textContent).toContain("ငွေသား");
  expect(host?.textContent).toContain("ရလဒ်များလွန်းလို့ နောက်ဆုံး 500 ခုကိုသာ ပြထားသည်");
  expect(host?.textContent).toContain("ငွေပေးခဲ့တဲ့ ရက်စွဲ");
  expect(host?.textContent).toContain("နောက်ဆုံးပြန်တင်ချိန်");
  expect(host?.textContent).toMatch(/\d{2}:\d{2}:\d{2}/);
  expect(host?.textContent).toContain("ဒီနှစ်");
  expect(host?.querySelector("a[href='/settle/receivable/c1']")).not.toBeNull();
  expect(host?.querySelector("a[href='/sales/transactions/t1?from=payments']")).not.toBeNull();

  const first = h.api.mock.calls.map((call) => String(call[0])).find((path) => path.startsWith("/api/sales/payments"));
  expect(first).toContain(`from=${monthStartYangon()}`);
  expect(first).toContain(`to=${todayYangon()}`);

  const chip = [...(host?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.includes("KBZ"));
  await act(async () => {
    chip?.click();
  });
  await flush();
  const filtered = h.api.mock.calls.map((call) => String(call[0])).filter((path) => path.includes("moneyAccountId=bank1"));
  expect(filtered.length).toBeGreaterThan(0);
});

test("group rows keep date, party, count, and total in the main columns", async () => {
  await renderLog("sale");
  const headers = [...(host?.querySelectorAll("thead th") ?? [])].map((el) => (el.textContent ?? "").trim());
  expect(headers).toEqual(["ရက်စွဲ", "ဝယ်သူ", "ကြိမ်ရေ", "Total", "ဘောက်ချာ", "အကောင့်", "ပမာဏ", "မှတ်ချက်"]);
  const group = [...(host?.querySelectorAll("tbody tr") ?? [])].find((row) => (row.textContent ?? "").includes("ဖြန့်ကြည့်မည်") && (row.textContent ?? "").includes("ဦးမြ"));
  expect(group?.querySelectorAll("td").length).toBeGreaterThanOrEqual(4);
  expect(group?.textContent).toContain("ဦးမြ");
  expect(group?.textContent).toContain("1");
  const expand = [...(group?.querySelectorAll("button") ?? [])].find((el) => (el.textContent ?? "").includes("ဖြန့်ကြည့်မည်"));
  if (!expand) throw new Error("expand missing");
  await act(async () => {
    expand.click();
  });
  expect(host?.textContent).toContain("#3 · 2026-12-01");
});

test("purchase log uses the payable links and purchase endpoint", async () => {
  await renderLog("purchase");
  expect(host?.textContent).toContain("ငွေပေးမှတ်တမ်း");
  expect(host?.textContent).toContain("ဖြန့်ဖြူးရောင်းချသူ");
  expect(host?.querySelector("a[href='/settle/payable/c1']")).not.toBeNull();
  expect(host?.querySelector("a[href='/purchases/transactions/t1?from=payments']")).not.toBeNull();
  const called = h.api.mock.calls.map((call) => String(call[0]));
  expect(called.some((path) => path.startsWith("/api/purchases/payments"))).toBe(true);
});

function paymentCalls() {
  return h.api.mock.calls.map((call) => String(call[0])).filter((path) => path.startsWith("/api/sales/payments")).length;
}

test("reloads on focus and when the tab becomes visible, at most once per 5 seconds", async () => {
  let now = 1_700_000_000_000;
  const spy = vi.spyOn(Date, "now").mockImplementation(() => now);
  try {
    await renderLog();
    const base = paymentCalls();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await flush();
    expect(paymentCalls()).toBe(base);

    now += 4999;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await flush();
    expect(paymentCalls()).toBe(base);

    now += 1;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await flush();
    expect(paymentCalls()).toBe(base + 1);

    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    expect(paymentCalls()).toBe(base + 1);

    now += 5000;
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    expect(paymentCalls()).toBe(base + 1);

    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    expect(paymentCalls()).toBe(base + 2);
  } finally {
    spy.mockRestore();
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  }
});

test("reloads when payments change and unsubscribes on unmount", async () => {
  await renderLog();
  const base = paymentCalls();
  await act(async () => {
    notifyPaymentsChanged();
  });
  await flush();
  expect(paymentCalls()).toBe(base + 1);

  await act(async () => root?.unmount());
  root = null;
  await act(async () => {
    notifyPaymentsChanged();
  });
  await flush();
  expect(paymentCalls()).toBe(base + 1);
});

test("does not reload while a load is already running", async () => {
  let now = 1_700_000_000_000;
  const spy = vi.spyOn(Date, "now").mockImplementation(() => now);
  let pending = 0;
  let release: ((value: typeof log) => void) | undefined;
  h.api.mockImplementation((path: string) => {
    if (path === "/api/cash/money-accounts") return Promise.resolve([{ id: "bank1", name: "KBZ", kind: "BANK" }]);
    if (path === "/api/customers" || path === "/api/suppliers") return Promise.resolve([{ id: "c1", name: "ဦးမြ" }]);
    if (path.startsWith("/api/sales/payments")) {
      pending += 1;
      if (pending === 1) {
        return new Promise<typeof log>((resolve) => {
          release = resolve;
        });
      }
      return Promise.resolve(log);
    }
    return Promise.reject(new Error(path));
  });
  try {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(
        <MemoryRouter>
          <PaymentLogPage kind="sale" />
        </MemoryRouter>,
      );
    });
    await flush();
    expect(paymentCalls()).toBe(1);
    now += 5000;
    await act(async () => {
      notifyPaymentsChanged();
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    expect(paymentCalls()).toBe(1);
    await act(async () => {
      release?.(log);
    });
    await flush();
    await act(async () => {
      notifyPaymentsChanged();
    });
    await flush();
    expect(paymentCalls()).toBe(2);
  } finally {
    spy.mockRestore();
  }
});

test("empty result explains the payment date and the year button widens the range", async () => {
  h.api.mockImplementation((path: string) => {
    if (path === "/api/cash/money-accounts") return Promise.resolve([]);
    if (path === "/api/customers" || path === "/api/suppliers") return Promise.resolve([]);
    if (path.startsWith("/api/sales/payments")) {
      return Promise.resolve({ rows: [], summary: { count: 0, total: "0", byAccount: [] }, truncated: false });
    }
    return Promise.reject(new Error(path));
  });
  await renderLog();
  expect(host?.textContent).toContain("ရက်စွဲက ငွေလက်ခံ/ငွေပေး မှတ်ခဲ့တဲ့ ရက်စွဲအတိုင်း ရှာတာပါ (ဘောက်ချာရက်စွဲ မဟုတ်ပါ)။ ရက်ကို ချဲ့ကြည့်ပါ။");
  const before = paymentCalls();
  const year = host?.querySelector<HTMLButtonElement>(".mk-empty button");
  await act(async () => {
    year?.click();
  });
  await flush();
  const range = yearToDateRange();
  if (monthStartYangon() === range.from) {
    expect(paymentCalls()).toBe(before);
    return;
  }
  expect(paymentCalls()).toBe(before + 1);
  const widened = h.api.mock.calls.map((call) => String(call[0])).filter((path) => path.startsWith("/api/sales/payments"));
  expect(widened.at(-1)).toContain(`from=${range.from}`);
  expect(widened.at(-1)).toContain(`to=${range.to}`);
});
