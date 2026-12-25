import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ItemHistoryDialog, type ItemHistoryResponse } from "./ItemHistoryDialog";

const h = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock("../api", () => ({ api: h.api }));

const history: ItemHistoryResponse = {
  summary: {
    lastPurchase: { unitPrice: "12", date: "2026-02-01", unitLabel: "လုံး" },
    lastSale: { unitPrice: "15.5", date: "2026-03-01", unitLabel: "လုံး" },
    onHandBase: "9",
  },
  entries: [
    {
      date: "2026-03-01",
      type: "sale",
      typeLabel: "အရောင်း",
      partyName: "မမ",
      voucherRef: "33",
      qty: "1",
      unitLabel: "လုံး",
      unitPrice: "15.5",
      discountPercent: "10",
      lineAmount: "13.95",
      qtyBase: "-1",
      locationName: "ပင်ရင်းဆိုင်",
      sourceType: "SALE_LINE",
      sourceId: "sale-1",
    },
    {
      date: "2026-02-01",
      type: "purchase",
      typeLabel: "အဝယ်",
      partyName: "ကုမ္ပဏီ",
      voucherRef: "22",
      qty: "2",
      unitLabel: "လုံး",
      unitPrice: "12",
      discountPercent: "0",
      lineAmount: "24",
      qtyBase: "2",
      locationName: "ပင်ရင်းဆိုင်",
      sourceType: "PURCHASE_LINE",
      sourceId: "buy-1",
    },
  ],
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.api.mockReset();
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function renderDialog(onClose: () => void = () => undefined) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(<ItemHistoryDialog item={{ id: "item-1", name: "ဆပ်ပြာ" }} onClose={onClose} />);
  });
}

function chip(label: string) {
  return [...(host?.querySelectorAll("button") ?? [])].find((button) => button.textContent === label);
}

test("loads history, shows the summary, and filters by chip", async () => {
  let release: (value: ItemHistoryResponse) => void = () => undefined;
  h.api.mockImplementation(() => new Promise((resolve) => {
    release = resolve;
  }));
  await renderDialog();
  expect(host?.textContent).toContain("ဖတ်နေသည်…");
  expect(h.api).toHaveBeenCalledWith("/api/items/item-1/history");

  await act(async () => {
    release(history);
  });

  expect(host?.textContent).toContain("ဆပ်ပြာ");
  expect(host?.textContent).toContain("နောက်ဆုံးဝယ်ဈေး");
  expect(host?.textContent).toContain("12");
  expect(host?.textContent).toContain("နောက်ဆုံးရောင်းဈေး");
  expect(host?.textContent).toContain("15.5");
  expect(host?.textContent).toContain("လက်ကျန်");
  expect(host?.textContent).toContain("မမ");
  expect(host?.textContent).toContain("ကုမ္ပဏီ");
  expect(host?.textContent).toContain("အရောင်း");
  expect(host?.textContent).toContain("အဝယ်");

  await act(async () => {
    chip("ရောင်း")?.click();
  });
  expect(host?.textContent).toContain("မမ");
  expect(host?.textContent).not.toContain("ကုမ္ပဏီ");

  await act(async () => {
    chip("ဝယ်")?.click();
  });
  expect(host?.textContent).toContain("ကုမ္ပဏီ");
  expect(host?.textContent).not.toContain("မမ");
});

test("shows the load error", async () => {
  h.api.mockRejectedValue(new Error("မရပါ"));
  await renderDialog();
  await act(async () => {
    await Promise.resolve();
  });
  expect(host?.querySelector(".error")?.textContent).toBe("မရပါ");
});
