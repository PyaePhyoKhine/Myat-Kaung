import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { resetMoneyAccountsCache } from "../lib/useMoneyAccounts";
import { PaymentForm, type PaymentPayload } from "./PaymentForm";

const h = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock("../api", () => ({ api: h.api }));

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  resetMoneyAccountsCache();
  h.api.mockReset();
  h.api.mockImplementation((path: string) => {
    if (path === "/api/cash/money-accounts") {
      return Promise.resolve([
        { id: "bank1", name: "KBZ", kind: "BANK" },
        { id: "cash1", name: "အံဆောင်", kind: "CASH" },
      ]);
    }
    return Promise.reject(new Error(path));
  });
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function renderForm(onSubmit: (payload: PaymentPayload) => Promise<void>, kind: "receipt" | "payment" = "receipt") {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <PaymentForm
        kind={kind}
        remaining={10.5}
        remainingCents={1050}
        defaultDate="2026-12-02"
        onSubmit={onSubmit}
      />,
    );
  });
  await flush();
}

function amountInput() {
  return host?.querySelector<HTMLInputElement>("input[inputmode='decimal']") ?? null;
}

async function setAmount(value: string) {
  const input = amountInput();
  if (!input) throw new Error("amount input missing");
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit() {
  const form = host?.querySelector("form");
  if (!form) throw new Error("form missing");
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await flush();
}

test("submits the rounded payload with the default cash account", async () => {
  const submitted: PaymentPayload[] = [];
  await renderForm(async (payload) => {
    submitted.push(payload);
  });
  await setAmount("1,0.50");
  const note = host?.querySelectorAll("input")[2];
  await act(async () => {
    if (!note) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(note, "  မှတ်  ");
    note.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await submit();
  expect(submitted).toEqual([
    { paymentDate: "2026-12-02", amount: "10.5", note: "မှတ်", moneyAccountId: "cash1" },
  ]);
  expect(localStorage.getItem("mk.lastMoneyAccountId")).toBe("cash1");
});

test("includes the selected money account", async () => {
  const submitted: PaymentPayload[] = [];
  await renderForm(async (payload) => {
    submitted.push(payload);
  }, "payment");
  const select = host?.querySelector("select");
  expect(select?.value).toBe("cash1");
  expect([...(select?.querySelectorAll("option") ?? [])].map((opt) => opt.value)).toEqual(["bank1", "cash1"]);
  expect(select?.textContent).toContain("ဘဏ် · KBZ");
  await act(async () => {
    if (!select) return;
    select.value = "bank1";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await submit();
  expect(submitted[0]?.moneyAccountId).toBe("bank1");
  expect(host?.textContent).toContain("ငွေပေးမှတ်မယ်");
});

test("shows inline validation and does not submit an empty or oversized amount", async () => {
  const submitted: PaymentPayload[] = [];
  await renderForm(async (payload) => {
    submitted.push(payload);
  });
  await setAmount("");
  await submit();
  expect(host?.textContent).toContain("ပမာဏ ထည့်ပါ။");
  expect(submitted).toHaveLength(0);
  await setAmount("20");
  expect(host?.textContent).toContain("ကျန်ငွေထက် မပိုရပါ။");
  await submit();
  expect(submitted).toHaveLength(0);
});

test("Enter submits the form", async () => {
  const submitted: PaymentPayload[] = [];
  await renderForm(async (payload) => {
    submitted.push(payload);
  });
  const input = amountInput();
  await act(async () => {
    input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await flush();
  expect(submitted).toHaveLength(1);
  expect(submitted[0]?.amount).toBe("10.5");
  expect(submitted[0]?.moneyAccountId).toBe("cash1");
});

test("prefers the last used money account over the first cash account", async () => {
  localStorage.setItem("mk.lastMoneyAccountId", "bank1");
  const submitted: PaymentPayload[] = [];
  await renderForm(async (payload) => {
    submitted.push(payload);
  });
  expect(host?.querySelector("select")?.value).toBe("bank1");
  await submit();
  expect(submitted[0]?.moneyAccountId).toBe("bank1");
});

test("submits a null money account when the account list is empty", async () => {
  h.api.mockImplementation((path: string) => {
    if (path === "/api/cash/money-accounts") return Promise.resolve([]);
    return Promise.reject(new Error(path));
  });
  const submitted: PaymentPayload[] = [];
  await renderForm(async (payload) => {
    submitted.push(payload);
  });
  expect(host?.querySelector("select")?.textContent).toContain("ငွေသား");
  await submit();
  expect(submitted[0]?.moneyAccountId).toBeNull();
  expect(localStorage.getItem("mk.lastMoneyAccountId")).toBeNull();
});
