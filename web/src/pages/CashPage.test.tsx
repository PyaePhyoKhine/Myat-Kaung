import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ConfirmProvider } from "../components/ui";
import { CashPage } from "./CashPage";

const h = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock("../api", () => ({ api: h.api, getToken: () => "t" }));
vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u", email: "a@example.com", name: "Admin", role: "ADMIN", buyerId: null, permissions: undefined },
    loading: false,
  }),
}));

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
      return Promise.resolve([
        {
          id: "cash",
          name: "ငွေသား",
          kind: "CASH",
          balance: "0.00",
          usage: 4,
          account: { code: "1000", systemRole: "CASH" },
        },
        {
          id: "bank",
          name: "KBZ",
          kind: "BANK",
          balance: "0.00",
          usage: 2,
          account: { code: "1020", systemRole: null },
        },
        {
          id: "spare",
          name: "AYA",
          kind: "BANK",
          balance: "0.00",
          usage: 0,
          account: { code: "1021", systemRole: null },
        },
      ]);
    }
    if (path === "/api/cash/expenses") return Promise.resolve([]);
    if (path === "/api/accounting/accounts") return Promise.resolve([]);
    if (path === "/api/shop-settings") return Promise.resolve({ requireExpenseReceipt: false });
    return Promise.reject(new Error(path));
  });
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

test("delete stays disabled while usage is above zero and unused accounts can still delete", async () => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <MemoryRouter>
        <ConfirmProvider>
          <CashPage />
        </ConfirmProvider>
      </MemoryRouter>,
    );
  });
  await flush();
  await flush();
  const cards = [...(host?.querySelectorAll(".mk-cash__account") ?? [])];
  const cashCard = cards.find((card) => (card.textContent ?? "").includes("ငွေသား"));
  const usedBank = cards.find((card) => (card.textContent ?? "").includes("KBZ"));
  const unusedBank = cards.find((card) => (card.textContent ?? "").includes("AYA"));
  expect(cashCard?.textContent ?? "").not.toContain("ဖျက်မည်");
  const usedDelete = [...(usedBank?.querySelectorAll("button") ?? [])].find((el) => (el.textContent ?? "").includes("ဖျက်မည်"));
  const unusedDelete = [...(unusedBank?.querySelectorAll("button") ?? [])].find((el) => (el.textContent ?? "").includes("ဖျက်မည်"));
  expect(usedDelete?.disabled).toBe(true);
  expect(usedDelete?.getAttribute("title")).toBe("ပမာဏ သို့မဟုတ် ဆက်စပ်စာရင်း ရှိနေသဖြင့် ဖျက်၍မရပါ");
  expect(unusedDelete?.disabled).toBe(false);
  await act(async () => {
    usedDelete?.click();
  });
  expect(h.api.mock.calls.some((call) => call[0] === "/api/cash/money-accounts/bank" && call[1]?.method === "DELETE")).toBe(false);

  const usedEdit = [...(usedBank?.querySelectorAll("button") ?? [])].find((el) => (el.textContent ?? "").includes("ပြင်မည်"));
  await act(async () => {
    usedEdit?.click();
  });
  const usedKind = document.querySelector<HTMLSelectElement>("#mk-cash-account-edit select");
  const usedName = document.querySelector<HTMLInputElement>("#mk-cash-account-edit input");
  expect(usedKind?.disabled).toBe(true);
  expect(usedName?.disabled).toBe(false);
  const cancel = [...document.querySelectorAll("button")].find((el) => (el.textContent ?? "").includes("မလုပ်တော့ပါ"));
  await act(async () => {
    cancel?.click();
  });
  const unusedEdit = [...(unusedBank?.querySelectorAll("button") ?? [])].find((el) => (el.textContent ?? "").includes("ပြင်မည်"));
  await act(async () => {
    unusedEdit?.click();
  });
  expect(document.querySelector<HTMLSelectElement>("#mk-cash-account-edit select")?.disabled).toBe(false);
});

test("main cash account hides delete and used accounts cannot change kind", async () => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <MemoryRouter>
        <ConfirmProvider>
          <CashPage />
        </ConfirmProvider>
      </MemoryRouter>,
    );
  });
  await flush();
  await flush();
  const cards = [...(host?.querySelectorAll(".mk-cash__account") ?? [])];
  const cashCard = cards.find((card) => (card.textContent ?? "").includes("ငွေသား"));
  const bankCard = cards.find((card) => (card.textContent ?? "").includes("KBZ"));
  expect(cashCard?.textContent ?? "").not.toContain("ဖျက်မည်");
  expect(bankCard?.textContent ?? "").toContain("ဖျက်မည်");
  const edit = [...(bankCard?.querySelectorAll("button") ?? [])].find((el) => (el.textContent ?? "").includes("ပြင်မည်"));
  await act(async () => {
    edit?.click();
  });
  const kind = document.querySelector<HTMLSelectElement>("#mk-cash-account-edit select");
  expect(kind?.disabled).toBe(true);
});
