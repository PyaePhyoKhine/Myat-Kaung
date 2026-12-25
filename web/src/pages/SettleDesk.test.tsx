import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SettleDesk } from "./SettleDesk";

const h = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock("../api", () => ({ api: h.api }));
vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u", email: "a@example.com", name: "Admin", role: "ADMIN", buyerId: null, permissions: undefined },
    loading: false,
  }),
}));

const paidSale = {
  id: "t1",
  sequence: 7,
  totalAmount: "60.00",
  receivedAmount: "60.00",
  returnCredit: "0.00",
  saleDate: "2026-08-01",
  customer: { id: "c1", name: "ဦးမြ" },
  payments: [
    { id: "p1", paymentDate: "2026-08-02", amount: "10.00", moneyAccount: { id: "cash", name: "ငွေသား", kind: "CASH" } },
    { id: "p2", paymentDate: "2026-08-03", amount: "10.00", moneyAccount: { id: "cash", name: "ငွေသား", kind: "CASH" } },
    { id: "p3", paymentDate: "2026-08-04", amount: "10.00", moneyAccount: { id: "bank", name: "KBZ", kind: "BANK" } },
    { id: "p4", paymentDate: "2026-08-05", amount: "10.00", moneyAccount: { id: "cash", name: "ငွေသား", kind: "CASH" } },
    { id: "p5", paymentDate: "2026-08-06", amount: "10.00", moneyAccount: { id: "cash", name: "ငွေသား", kind: "CASH" } },
    { id: "p6", paymentDate: "2026-08-07", amount: "10.00", moneyAccount: { id: "bank", name: "KBZ", kind: "BANK" } },
  ],
};

const paidPurchase = {
  id: "t2",
  sequence: 8,
  totalAmount: "60.00",
  paidAmount: "60.00",
  returnCredit: "0.00",
  purchaseDate: "2026-08-01",
  supplier: { id: "s1", name: "ဦးမြ" },
  payments: paidSale.payments,
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderDesk(kind: "receivable" | "payable", partyId: string) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <MemoryRouter initialEntries={[`/settle/${kind}/${partyId}`]}>
        <Routes>
          <Route path="/settle/:kind/:partyId" element={<SettleDesk kind={kind} />} />
        </Routes>
      </MemoryRouter>,
    );
  });
  await flush();
  await flush();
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
    if (String(path).startsWith("/api/sales/transactions")) return Promise.resolve([paidSale]);
    if (String(path).startsWith("/api/purchases/transactions")) return Promise.resolve([paidPurchase]);
    return Promise.reject(new Error(path));
  });
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  document.body.innerHTML = "";
});

test("receivable paid table shows voucher date and every payment date", async () => {
  await renderDesk("receivable", "c1");
  const fold = host?.querySelector("details.mk-fold");
  expect(fold).not.toBeNull();
  await act(async () => {
    fold?.setAttribute("open", "");
  });
  const headers = [...(fold?.querySelectorAll("thead th") ?? [])].map((el) => (el.textContent ?? "").trim());
  expect(headers).toContain("ဘောက်ချာရက်");
  expect(headers).toContain("ငွေပေးရက်");
  expect(fold?.textContent).toContain("2026-08-01");
  expect(fold?.textContent).toContain("2026-08-02");
  expect(fold?.textContent).toContain("2026-08-07");
  expect(fold?.textContent).toContain("KBZ");
});

test("payable paid table shows voucher date and every payment installment", async () => {
  await renderDesk("payable", "s1");
  const fold = host?.querySelector("details.mk-fold");
  expect(fold).not.toBeNull();
  await act(async () => {
    fold?.setAttribute("open", "");
  });
  const headers = [...(fold?.querySelectorAll("thead th") ?? [])].map((el) => (el.textContent ?? "").trim());
  expect(headers).toContain("ဘောက်ချာရက်");
  expect(headers).toContain("ငွေပေးရက်");
  expect(fold?.textContent).toContain("2026-08-01");
  expect(fold?.textContent).toContain("2026-08-07");
});
