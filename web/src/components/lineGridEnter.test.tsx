import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PurchaseLineGrid } from "./PurchaseLineGrid";
import { SalesLineGrid } from "./SalesLineGrid";

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  HTMLElement.prototype.scrollIntoView = () => undefined;
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  localStorage.clear();
});

async function mount(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(node);
  });
}

function cell(row: number, col: number, attr: "sgrid" | "pgrid") {
  const el = host?.querySelector<HTMLElement>(`[data-${attr}-row="${row}"][data-${attr}-col="${col}"]`);
  if (!el) throw new Error(`cell ${row},${col} missing`);
  return el;
}

async function press(el: HTMLElement, init: KeyboardEventInit) {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });
}

function focused(attr: "sgrid" | "pgrid") {
  const el = document.activeElement;
  return {
    row: el?.getAttribute(`data-${attr}-row`),
    col: el?.getAttribute(`data-${attr}-col`),
  };
}

function listbox() {
  return document.body.querySelector(".cell-combo__menu");
}

async function focus(el: HTMLElement) {
  await act(async () => {
    el.focus();
  });
}

async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("sales Enter moves to the next row first cell and Shift+Enter goes to the previous row first cell", async () => {
  await mount(
    <SalesLineGrid
      items={[]}
      customers={[]}
      buyers={[]}
      saleDate="2026-12-13"
      sequence={1}
      onCommitted={() => undefined}
      onError={() => undefined}
    />,
  );
  const qty = cell(2, 2, "sgrid");
  qty.focus();
  await press(qty, { key: "Enter" });
  expect(focused("sgrid")).toEqual({ row: "3", col: "0" });

  const back = cell(3, 3, "sgrid");
  back.focus();
  await press(back, { key: "Enter", shiftKey: true });
  expect(focused("sgrid")).toEqual({ row: "2", col: "0" });

  const arrow = cell(1, 2, "sgrid");
  arrow.focus();
  await press(arrow, { key: "ArrowDown" });
  expect(focused("sgrid")).toEqual({ row: "2", col: "2" });

  const held = cell(0, 2, "sgrid");
  held.focus();
  await press(held, { key: "Enter", ctrlKey: true });
  expect(document.activeElement).toBe(held);
});

test("sales Enter on the last cell of the last row appends a row and focuses its party cell", async () => {
  await mount(
    <SalesLineGrid
      items={[]}
      customers={[]}
      buyers={[]}
      saleDate="2026-12-13"
      sequence={1}
      onCommitted={() => undefined}
      onError={() => undefined}
    />,
  );
  const last = cell(9, 7, "sgrid");
  last.focus();
  await press(last, { key: "Enter" });
  expect(focused("sgrid")).toEqual({ row: "10", col: "0" });
});

test("purchase Enter moves to the next row first cell and Shift+Enter goes to the previous row first cell", async () => {
  await mount(
    <PurchaseLineGrid
      items={[]}
      suppliers={[]}
      buyers={[]}
      purchaseDate="2026-12-13"
      sequence={1}
      onCommitted={() => undefined}
      onError={() => undefined}
    />,
  );
  const qty = cell(2, 2, "pgrid");
  qty.focus();
  await press(qty, { key: "Enter" });
  expect(focused("pgrid")).toEqual({ row: "3", col: "0" });

  const back = cell(3, 3, "pgrid");
  back.focus();
  await press(back, { key: "Enter", shiftKey: true });
  expect(focused("pgrid")).toEqual({ row: "2", col: "0" });

  const held = cell(0, 2, "pgrid");
  held.focus();
  await press(held, { key: "Enter", ctrlKey: true });
  expect(document.activeElement).toBe(held);
});

test("sales book cells stay closed until typing or ArrowDown, and Tab wraps to the next row", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  try {
    await mount(
      <SalesLineGrid
        items={[]}
        customers={[]}
        buyers={[]}
        saleDate="2026-12-13"
        sequence={1}
        onCommitted={() => undefined}
        onError={() => undefined}
      />,
    );
    const party = cell(1, 0, "sgrid") as HTMLInputElement;
    await focus(party);
    expect(listbox()).toBeNull();
    await typeInto(party, "Ko");
    expect(listbox()?.textContent).toContain("Ko");

    const empty = cell(2, 0, "sgrid");
    await focus(empty);
    expect(listbox()).toBeNull();
    await press(empty, { key: "ArrowDown" });
    expect(listbox()).not.toBeNull();
    expect(focused("sgrid")).toEqual({ row: "2", col: "0" });

    const untouched = cell(4, 0, "sgrid");
    await focus(untouched);
    const prompts = confirm.mock.calls.length;
    await press(untouched, { key: "Enter" });
    expect(focused("sgrid")).toEqual({ row: "5", col: "0" });
    expect(confirm.mock.calls.length).toBe(prompts);

    const last = cell(2, 7, "sgrid");
    await focus(last);
    await press(last, { key: "Tab" });
    expect(focused("sgrid")).toEqual({ row: "3", col: "0" });

    const back = cell(3, 0, "sgrid");
    await focus(back);
    await press(back, { key: "Tab", shiftKey: true });
    expect(focused("sgrid")).toEqual({ row: "2", col: "7" });
  } finally {
    confirm.mockRestore();
  }
});

test("purchase book cells stay closed until typing or ArrowDown, and Tab wraps to the next row", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  try {
    await mount(
      <PurchaseLineGrid
        items={[]}
        suppliers={[]}
        buyers={[]}
        purchaseDate="2026-12-13"
        sequence={1}
        onCommitted={() => undefined}
        onError={() => undefined}
      />,
    );
    const party = cell(1, 0, "pgrid") as HTMLInputElement;
    await focus(party);
    expect(listbox()).toBeNull();
    await typeInto(party, "Ko");
    expect(listbox()?.textContent).toContain("Ko");

    const empty = cell(2, 0, "pgrid");
    await focus(empty);
    expect(listbox()).toBeNull();
    await press(empty, { key: "ArrowDown" });
    expect(listbox()).not.toBeNull();
    expect(focused("pgrid")).toEqual({ row: "2", col: "0" });

    const untouched = cell(4, 0, "pgrid");
    await focus(untouched);
    const prompts = confirm.mock.calls.length;
    await press(untouched, { key: "Enter" });
    expect(focused("pgrid")).toEqual({ row: "5", col: "0" });
    expect(confirm.mock.calls.length).toBe(prompts);

    const last = cell(2, 7, "pgrid");
    await focus(last);
    await press(last, { key: "Tab" });
    expect(focused("pgrid")).toEqual({ row: "3", col: "0" });

    const back = cell(3, 0, "pgrid");
    await focus(back);
    await press(back, { key: "Tab", shiftKey: true });
    expect(focused("pgrid")).toEqual({ row: "2", col: "7" });
  } finally {
    confirm.mockRestore();
  }
});

test("an unknown sales customer is confirmed once, and cancel keeps the typed name", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  try {
    await mount(
      <SalesLineGrid
        items={[]}
        customers={[]}
        buyers={[]}
        saleDate="2026-12-13"
        sequence={1}
        onCommitted={() => undefined}
        onError={() => undefined}
      />,
    );
    const party = cell(0, 0, "sgrid") as HTMLInputElement;
    await focus(party);
    await typeInto(party, "Ko Mg");
    await press(party, { key: "Enter" });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(`"Ko Mg" ကို ဝယ်သူ/ဖောက်သည် စာရင်းထဲ မတွေ့ပါ။ အသစ်အဖြစ် ထည့်မလား?`);
    expect((cell(0, 0, "sgrid") as HTMLInputElement).value).toBe("Ko Mg");
  } finally {
    confirm.mockRestore();
  }
});

test("an unknown purchase supplier is confirmed once, and cancel keeps the typed name", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  try {
    await mount(
      <PurchaseLineGrid
        items={[]}
        suppliers={[]}
        buyers={[]}
        purchaseDate="2026-12-13"
        sequence={1}
        onCommitted={() => undefined}
        onError={() => undefined}
      />,
    );
    const party = cell(0, 0, "pgrid") as HTMLInputElement;
    await focus(party);
    await typeInto(party, "Ko Mg");
    await press(party, { key: "Enter" });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(`"Ko Mg" ကို ဖြန့်ဖြူးရောင်းချသူ စာရင်းထဲ မတွေ့ပါ။ အသစ်အဖြစ် ထည့်မလား?`);
    expect((cell(0, 0, "pgrid") as HTMLInputElement).value).toBe("Ko Mg");
  } finally {
    confirm.mockRestore();
  }
});

test("အသစ်ထည့်မည် creates a customer without asking", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const fetchMock = vi.fn(
    async () =>
      new Response(JSON.stringify({ id: "cust-new", name: "Ko Mg" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  try {
    await mount(
      <SalesLineGrid
        items={[]}
        customers={[]}
        buyers={[]}
        saleDate="2026-12-13"
        sequence={1}
        onCommitted={() => undefined}
        onError={() => undefined}
      />,
    );
    const party = cell(0, 0, "sgrid") as HTMLInputElement;
    await focus(party);
    await typeInto(party, "Ko Mg");
    const create = [...document.body.querySelectorAll("button")].find((button) => button.textContent?.startsWith("အသစ်ထည့်မည်"));
    if (!create) throw new Error("create option missing");
    await act(async () => {
      create.click();
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalled();
    expect((cell(0, 0, "sgrid") as HTMLInputElement).value).toBe("Ko Mg");
  } finally {
    confirm.mockRestore();
    vi.unstubAllGlobals();
  }
});

const PAGE_DATE = "2020-03-04";

function dateValues(attr: "sgrid" | "pgrid") {
  return [...(host?.querySelectorAll<HTMLInputElement>(`input[type="date"][data-${attr}-col="7"]`) ?? [])].map(
    (input) => input.value,
  );
}

async function pressEnterOnLast(attr: "sgrid" | "pgrid") {
  const last = cell(9, 7, attr);
  last.focus();
  await press(last, { key: "Enter" });
}

async function deleteUntilFresh(attr: "sgrid" | "pgrid") {
  const buttons = () => [...(host?.querySelectorAll<HTMLButtonElement>('button[aria-label="ဖျက်"]') ?? [])];
  while (buttons().length > 1) {
    await act(async () => {
      buttons()[0]?.click();
    });
  }
  await act(async () => {
    buttons()[0]?.click();
  });
  expect(dateValues(attr)).toEqual([PAGE_DATE]);
}

async function clearDraft(attr: "sgrid" | "pgrid") {
  const clear = [...(host?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.includes("ပယ်ဖျက်"));
  await act(async () => {
    clear?.click();
  });
  const confirmBtn = [...document.body.querySelectorAll("button")].find((button) => button.textContent?.includes("ပယ်ဖျက်မည်"));
  await act(async () => {
    confirmBtn?.click();
  });
  const values = dateValues(attr);
  expect(values.length).toBeGreaterThan(1);
  expect(values.every((value) => value === PAGE_DATE)).toBe(true);
}

test("new sales rows use the selected page date", async () => {
  const confirm = window.confirm;
  window.confirm = () => true;
  try {
    await mount(
      <SalesLineGrid
        items={[]}
        customers={[]}
        buyers={[]}
        saleDate={PAGE_DATE}
        sequence={1}
        onCommitted={() => undefined}
        onError={() => undefined}
      />,
    );
    await pressEnterOnLast("sgrid");
    expect(host?.querySelector<HTMLInputElement>('[data-sgrid-row="10"][data-sgrid-col="7"]')?.value).toBe(PAGE_DATE);
    await deleteUntilFresh("sgrid");
    await clearDraft("sgrid");
  } finally {
    window.confirm = confirm;
  }
});

test("new purchase rows use the selected page date", async () => {
  const confirm = window.confirm;
  window.confirm = () => true;
  try {
    await mount(
      <PurchaseLineGrid
        items={[]}
        suppliers={[]}
        buyers={[]}
        purchaseDate={PAGE_DATE}
        sequence={1}
        onCommitted={() => undefined}
        onError={() => undefined}
      />,
    );
    await pressEnterOnLast("pgrid");
    expect(host?.querySelector<HTMLInputElement>('[data-pgrid-row="10"][data-pgrid-col="7"]')?.value).toBe(PAGE_DATE);
    await deleteUntilFresh("pgrid");
    await clearDraft("pgrid");
  } finally {
    window.confirm = confirm;
  }
});

function buyerValues(attr: "sgrid" | "pgrid") {
  return [...(host?.querySelectorAll<HTMLInputElement>(`input[data-${attr}-col="6"]`) ?? [])].map((input) => input.value);
}

const TEMPLATE_DATE = "2026-11-02";
const NEXT_PAGE_DATE = "2026-12-01";
const buyers = [
  { id: "old-1", name: "Old Seller" },
  { id: "me-1", name: "Aye Aye" },
];
const currentBuyer = { id: "me-1", name: "Aye Aye" };

test("purchase template blank rows use the page date and current buyer", async () => {
  const templateRows = [
    {
      supplierId: "sup-1",
      itemId: "item-1",
      unitId: "unit-1",
      quantity: "2",
      unitPrice: "10",
      discountPercent: "0",
      purchaseDate: TEMPLATE_DATE,
      buyerId: "old-1",
      buyerName: "Old Seller",
      lineId: "line-1",
      transactionId: "tx-1",
    },
  ];
  const onError = () => undefined;
  const onCommitted = () => undefined;
  await mount(
    <PurchaseLineGrid
      items={[]}
      suppliers={[]}
      buyers={buyers}
      purchaseDate={TEMPLATE_DATE}
      sequence={1}
      currentBuyer={currentBuyer}
      templateRows={templateRows}
      onCommitted={onCommitted}
      onError={onError}
    />,
  );
  const dates = dateValues("pgrid");
  expect(dates.length).toBeGreaterThan(1);
  expect(dates[0]).toBe(TEMPLATE_DATE);
  expect(dates.slice(1).every((value) => value === TEMPLATE_DATE)).toBe(true);
  const names = buyerValues("pgrid");
  expect(names[0]).toBe("Old Seller");
  expect(names.slice(1).every((value) => value === "Aye Aye")).toBe(true);

  await act(async () => {
    root?.render(
      <PurchaseLineGrid
        items={[]}
        suppliers={[]}
        buyers={buyers}
        purchaseDate={NEXT_PAGE_DATE}
        sequence={1}
        currentBuyer={currentBuyer}
        templateRows={templateRows}
        onCommitted={onCommitted}
        onError={onError}
      />,
    );
  });
  const nextDates = dateValues("pgrid");
  expect(nextDates[0]).toBe(TEMPLATE_DATE);
  expect(nextDates.slice(1).every((value) => value === NEXT_PAGE_DATE)).toBe(true);
  expect(buyerValues("pgrid")[0]).toBe("Old Seller");
  expect(buyerValues("pgrid").slice(1).every((value) => value === "Aye Aye")).toBe(true);
});

test("sales template blank rows use the page date and current buyer", async () => {
  const templateRows = [
    {
      customerId: "cust-1",
      itemId: "item-1",
      unitId: "unit-1",
      quantity: "2",
      unitPrice: "10",
      discountPercent: "0",
      saleDate: TEMPLATE_DATE,
      buyerId: "old-1",
      buyerName: "Old Seller",
      lineId: "line-1",
      transactionId: "tx-1",
    },
  ];
  const onError = () => undefined;
  const onCommitted = () => undefined;
  await mount(
    <SalesLineGrid
      items={[]}
      customers={[]}
      buyers={buyers}
      saleDate={TEMPLATE_DATE}
      sequence={1}
      currentBuyer={currentBuyer}
      templateRows={templateRows}
      onCommitted={onCommitted}
      onError={onError}
    />,
  );
  const dates = dateValues("sgrid");
  expect(dates.length).toBeGreaterThan(1);
  expect(dates[0]).toBe(TEMPLATE_DATE);
  expect(dates.slice(1).every((value) => value === TEMPLATE_DATE)).toBe(true);
  const names = buyerValues("sgrid");
  expect(names[0]).toBe("Old Seller");
  expect(names.slice(1).every((value) => value === "Aye Aye")).toBe(true);

  await act(async () => {
    root?.render(
      <SalesLineGrid
        items={[]}
        customers={[]}
        buyers={buyers}
        saleDate={NEXT_PAGE_DATE}
        sequence={1}
        currentBuyer={currentBuyer}
        templateRows={templateRows}
        onCommitted={onCommitted}
        onError={onError}
      />,
    );
  });
  const nextDates = dateValues("sgrid");
  expect(nextDates[0]).toBe(TEMPLATE_DATE);
  expect(nextDates.slice(1).every((value) => value === NEXT_PAGE_DATE)).toBe(true);
  expect(buyerValues("sgrid")[0]).toBe("Old Seller");
  expect(buyerValues("sgrid").slice(1).every((value) => value === "Aye Aye")).toBe(true);
});

const saleCustomers = [
  { id: "cust-1", name: "Ko Aye" },
  { id: "cust-2", name: "Ko Mg" },
];

const saleItems = [
  {
    id: "item-1",
    name: "Rice",
    units: [
      { id: "unit-1", label: "bag", purchasePrice: "8", salePrice: "10", quantityInBase: "1" },
      { id: "unit-2", label: "kg", purchasePrice: "1", salePrice: "2", quantityInBase: "1" },
    ],
  },
  {
    id: "item-2",
    name: "Oil",
    units: [{ id: "unit-3", label: "tin", purchasePrice: "4", salePrice: "6", quantityInBase: "1" }],
  },
];

function savedSaleTemplate() {
  return {
    customerId: "cust-1",
    itemId: "item-1",
    unitId: "unit-1",
    quantity: "2",
    unitPrice: "10",
    discountPercent: "0",
    saleDate: TEMPLATE_DATE,
    buyerId: "old-1",
    buyerName: "Old Seller",
    lineId: "line-1",
    transactionId: "tx-1",
  };
}

type ApiCall = { url: string; method: string; body: unknown };

function installFetch() {
  const calls: ApiCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      let payload: unknown = {};
      if (url.includes("/present")) payload = { ids: ["line-1"] };
      else if (method === "DELETE") payload = { transactionDeleted: true, transactionId: "tx-1", lineIds: ["line-1"] };
      else if (method === "PATCH") {
        const json = (body ?? {}) as { quantity?: string; unitPrice?: string; discountPercent?: string };
        payload = { quantity: json.quantity, unitPrice: json.unitPrice, discountPercent: json.discountPercent ?? "0" };
      } else if (method === "POST") {
        payload = { id: "line-new", transactionId: "tx-new", quantity: "1", unitPrice: "5", discountPercent: "0" };
      }
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
  return calls;
}

async function mountSavedSale(onError: (msg: string | null) => void) {
  await mount(
    <SalesLineGrid
      items={saleItems}
      customers={saleCustomers}
      buyers={buyers}
      saleDate={TEMPLATE_DATE}
      sequence={1}
      currentBuyer={currentBuyer}
      templateRows={[savedSaleTemplate()]}
      onCommitted={() => undefined}
      onError={onError}
    />,
  );
}

function saveButton() {
  const button = [...(host?.querySelectorAll("button") ?? [])].find((el) => el.textContent === "သိမ်းမယ်");
  if (!button) throw new Error("save button missing");
  return button;
}

test("a saved sales row can change customer and patches that line", async () => {
  const calls = installFetch();
  const onError = vi.fn();
  try {
    await mountSavedSale(onError);
    const customer = cell(0, 0, "sgrid") as HTMLInputElement;
    const item = cell(0, 1, "sgrid") as HTMLInputElement;
    expect(customer.readOnly).toBe(false);
    expect(item.readOnly).toBe(false);
    expect(customer.disabled).toBe(false);
    expect(item.disabled).toBe(false);
    expect(customer.classList.contains("cell-locked")).toBe(false);
    expect(item.classList.contains("cell-locked")).toBe(false);
    expect(customer.title).toBe("");
    expect(item.title).toBe("");
    expect(customer.value).toBe("Ko Aye");
    expect(item.value).toBe("Rice");
    for (const col of [2, 3, 4, 5, 6, 7]) {
      expect((cell(0, col, "sgrid") as HTMLInputElement).readOnly).toBe(false);
    }

    await focus(customer);
    expect(document.activeElement).toBe(customer);
    await typeInto(customer, "Ko Mg");
    expect(customer.value).toBe("Ko Mg");
    await press(customer, { key: "Enter" });
    expect((cell(0, 0, "sgrid") as HTMLInputElement).value).toBe("Ko Mg");

    await focus(item);
    expect(document.activeElement).toBe(item);
    expect(item.value).toBe("Rice");
    item.setSelectionRange(0, 0);
    await press(item, { key: "ArrowLeft" });
    expect(focused("sgrid")).toEqual({ row: "0", col: "0" });

    const qty = cell(0, 2, "sgrid");
    await focus(qty);
    await press(qty, { key: "Enter", ctrlKey: true });
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    });
    expect(calls.filter((call) => call.method === "POST")).toEqual([]);
    expect(calls.find((call) => call.method === "PATCH")).toMatchObject({
      url: "/api/sales/lines/line-1",
      body: { customerId: "cust-2", itemId: "item-1", unitId: "unit-1", quantity: "2", unitPrice: "10" },
    });
    expect(onError.mock.calls.filter((call) => call[0] != null)).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("editing quantity, price, and unit on a saved sales row patches that line", async () => {
  const calls = installFetch();
  const onError = vi.fn();
  try {
    await mountSavedSale(onError);
    await typeInto(cell(0, 2, "sgrid") as HTMLInputElement, "4");
    await typeInto(cell(0, 4, "sgrid") as HTMLInputElement, "15");
    const unit = cell(0, 3, "sgrid") as HTMLInputElement;
    await focus(unit);
    await typeInto(unit, "kg");
    await press(unit, { key: "Enter" });
    expect(unit.value).toBe("kg");
    expect((cell(0, 4, "sgrid") as HTMLInputElement).value).toBe("2");

    await act(async () => {
      saveButton().click();
    });
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    });
    expect(calls.filter((call) => call.method === "POST")).toEqual([]);
    expect(calls.find((call) => call.method === "PATCH")).toMatchObject({
      url: "/api/sales/lines/line-1",
      body: { quantity: "4", unitPrice: "2", unitId: "unit-2", itemId: "item-1", customerId: "cust-1", saleDate: TEMPLATE_DATE, sequence: 1 },
    });
    expect(onError.mock.calls.filter((call) => call[0] != null)).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

async function changeSavedItemToOil() {
  const item = cell(0, 1, "sgrid") as HTMLInputElement;
  await focus(item);
  await typeInto(item, "Oil");
  await press(item, { key: "Enter" });
  expect(item.value).toBe("Oil");
  expect((cell(0, 3, "sgrid") as HTMLInputElement).value).toBe("tin");
  expect((cell(0, 4, "sgrid") as HTMLInputElement).value).toBe("10");
  expect((cell(0, 0, "sgrid") as HTMLInputElement).value).toBe("Ko Aye");
}

test("changing the item on a saved sales row patches that item and does not post", async () => {
  const calls = installFetch();
  const onError = vi.fn();
  try {
    await mountSavedSale(onError);
    await changeSavedItemToOil();
    await act(async () => {
      saveButton().click();
    });
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    });
    expect(calls.filter((call) => call.method === "POST")).toEqual([]);
    expect(calls.some((call) => call.url.includes("/last-line"))).toBe(false);
    expect(calls.find((call) => call.method === "PATCH")).toMatchObject({
      url: "/api/sales/lines/line-1",
      body: {
        itemId: "item-2",
        unitId: "unit-3",
        customerId: "cust-1",
        quantity: "2",
        unitPrice: "10",
        discountPercent: "0",
        saleDate: TEMPLATE_DATE,
        sequence: 1,
      },
    });
    expect((cell(0, 1, "sgrid") as HTMLInputElement).value).toBe("Oil");
    expect(onError.mock.calls.filter((call) => call[0] != null)).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("Ctrl+Enter on a saved sales row with a new item patches that item and does not post", async () => {
  const calls = installFetch();
  const onError = vi.fn();
  try {
    await mountSavedSale(onError);
    await changeSavedItemToOil();
    const qty = cell(0, 2, "sgrid");
    await focus(qty);
    await press(qty, { key: "Enter", ctrlKey: true });
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    });
    expect(calls.filter((call) => call.method === "POST")).toEqual([]);
    expect(calls.some((call) => call.url.includes("/last-line"))).toBe(false);
    expect(calls.find((call) => call.method === "PATCH")).toMatchObject({
      url: "/api/sales/lines/line-1",
      body: { itemId: "item-2", unitId: "unit-3", customerId: "cust-1", quantity: "2", unitPrice: "10" },
    });
    expect(onError.mock.calls.filter((call) => call[0] != null)).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("deleting a saved sales line and entering a new row posts", async () => {
  const calls = installFetch();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const onError = vi.fn();
  try {
    await mountSavedSale(onError);
    const remove = host?.querySelector<HTMLButtonElement>('button[aria-label="ဖျက်"]');
    await act(async () => {
      remove?.click();
    });
    await vi.waitFor(() => {
      expect(calls.some((call) => call.method === "DELETE")).toBe(true);
    });

    const customer = cell(0, 0, "sgrid") as HTMLInputElement;
    const item = cell(0, 1, "sgrid") as HTMLInputElement;
    expect(customer.readOnly).toBe(false);
    expect(item.readOnly).toBe(false);
    await focus(customer);
    await typeInto(customer, "Ko Aye");
    await press(customer, { key: "Enter" });
    expect(customer.value).toBe("Ko Aye");

    await focus(item);
    await typeInto(item, "Rice");
    await press(item, { key: "Enter" });
    expect(item.value).toBe("Rice");

    const unit = cell(0, 3, "sgrid") as HTMLInputElement;
    await focus(unit);
    await press(unit, { key: "ArrowDown" });
    const bag = [...document.body.querySelectorAll<HTMLButtonElement>(".cell-combo__opt")].find((button) => button.textContent === "bag");
    await act(async () => {
      bag?.click();
    });
    expect(unit.value).toBe("bag");
    await typeInto(cell(0, 2, "sgrid") as HTMLInputElement, "1");
    await typeInto(cell(0, 4, "sgrid") as HTMLInputElement, "5");

    await act(async () => {
      saveButton().click();
    });
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
    });
    expect(calls.filter((call) => call.method === "PATCH")).toEqual([]);
    expect(calls.find((call) => call.method === "POST")).toMatchObject({
      url: "/api/sales/lines",
      body: {
        customerId: "cust-1",
        itemId: "item-1",
        unitId: "unit-1",
        quantity: "1",
        unitPrice: "5",
        entrySource: "GRID",
      },
    });
    expect(onError.mock.calls.filter((call) => call[0] != null)).toEqual([]);
  } finally {
    confirm.mockRestore();
    vi.unstubAllGlobals();
  }
});

function unsavedSaleRow(overrides: Partial<ReturnType<typeof savedSaleTemplate>> = {}) {
  return {
    customerId: "cust-1",
    itemId: "item-1",
    unitId: "unit-1",
    quantity: "1",
    unitPrice: "5",
    discountPercent: "0",
    saleDate: TEMPLATE_DATE,
    buyerId: "me-1",
    buyerName: "Aye Aye",
    ...overrides,
  };
}

async function mountUnsavedSale(
  onError: (msg: string | null) => void,
  template: ReturnType<typeof unsavedSaleRow> = unsavedSaleRow(),
) {
  await mount(
    <SalesLineGrid
      items={saleItems}
      customers={saleCustomers}
      buyers={buyers}
      saleDate={TEMPLATE_DATE}
      sequence={1}
      currentBuyer={currentBuyer}
      templateRows={[template]}
      onCommitted={() => undefined}
      onError={onError}
    />,
  );
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

test("after a date move, Save keeps the new transactionId and last-line delete uses it", async () => {
  const calls: ApiCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const json = (body ?? {}) as { saleDate?: string; quantity?: string; unitPrice?: string; discountPercent?: string };
      let payload: unknown = {};
      if (url.includes("/present")) payload = { ids: ["line-1", "line-2"] };
      else if (method === "DELETE") payload = { transactionDeleted: true, transactionId: "tx-new", lineIds: ["line-1"] };
      else if (method === "PATCH") {
        payload = {
          quantity: json.quantity,
          unitPrice: json.unitPrice,
          discountPercent: json.discountPercent ?? "0",
          transactionId: json.saleDate === "2026-12-16" ? "tx-new" : "tx-old",
        };
      }
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const onError = vi.fn();
  try {
    await mount(
      <SalesLineGrid
        items={saleItems}
        customers={saleCustomers}
        buyers={buyers}
        saleDate={TEMPLATE_DATE}
        sequence={1}
        currentBuyer={currentBuyer}
        templateRows={[
          { ...savedSaleTemplate(), transactionId: "tx-old" },
          {
            ...savedSaleTemplate(),
            itemId: "item-2",
            unitId: "unit-3",
            lineId: "line-2",
            transactionId: "tx-old",
          },
        ]}
        onCommitted={() => undefined}
        onError={onError}
      />,
    );
    expect((cell(1, 1, "sgrid") as HTMLInputElement).value).toBe("Oil");
    await typeInto(cell(0, 7, "sgrid") as HTMLInputElement, "2026-12-16");
    await act(async () => {
      saveButton().click();
    });
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(2);
      expect(saveButton().disabled).toBe(false);
    });
    expect(calls.find((call) => call.method === "PATCH" && (call.body as { saleDate?: string }).saleDate === "2026-12-16")).toMatchObject({
      url: "/api/sales/lines/line-1",
      body: { saleDate: "2026-12-16" },
    });

    const remove = host?.querySelectorAll<HTMLButtonElement>('button[aria-label="ဖျက်"]')[0];
    await act(async () => {
      remove?.click();
    });
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("နောက်ဆုံးလိုင်း"));
    await vi.waitFor(() => {
      expect(calls.some((call) => call.method === "DELETE" && call.url.includes("/api/sales/lines/line-1"))).toBe(true);
    });
    expect(calls.filter((call) => call.method === "DELETE")).toHaveLength(1);
    expect((cell(0, 1, "sgrid") as HTMLInputElement).value).toBe("Oil");
    expect(onError.mock.calls.filter((call) => call[0] != null)).toEqual([]);
  } finally {
    confirm.mockRestore();
    vi.unstubAllGlobals();
  }
});

test("Save posts a known customer typed on an unsaved row without leaving the cell", async () => {
  const calls = installFetch();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const onError = vi.fn();
  try {
    await mountUnsavedSale(onError, unsavedSaleRow({ customerId: "" }));
    const customer = cell(0, 0, "sgrid") as HTMLInputElement;
    await focus(customer);
    await act(async () => {
      setInputValue(customer, "Ko Aye");
      saveButton().click();
    });
    await vi.waitFor(() => {
      expect(calls.some((call) => call.method === "POST" && call.url === "/api/sales/lines")).toBe(true);
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(calls.find((call) => call.url === "/api/sales/lines")).toMatchObject({
      method: "POST",
      body: { customerId: "cust-1", itemId: "item-1", quantity: "1", entrySource: "GRID" },
    });
    expect(onError.mock.calls.filter((call) => call[0] != null)).toEqual([]);
  } finally {
    confirm.mockRestore();
    vi.unstubAllGlobals();
  }
});

test("Ctrl+Enter posts a known customer typed on an unsaved row before blur", async () => {
  const calls = installFetch();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const onError = vi.fn();
  try {
    await mountUnsavedSale(onError, unsavedSaleRow({ customerId: "" }));
    const customer = cell(0, 0, "sgrid") as HTMLInputElement;
    await focus(customer);
    await typeInto(customer, "Ko Aye");
    await press(customer, { key: "Escape" });
    await press(customer, { key: "Enter", ctrlKey: true });
    await vi.waitFor(() => {
      expect(calls.some((call) => call.method === "POST" && call.url === "/api/sales/lines")).toBe(true);
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(calls.find((call) => call.url === "/api/sales/lines")).toMatchObject({
      body: { customerId: "cust-1" },
    });
    expect(onError.mock.calls.filter((call) => call[0] != null)).toEqual([]);
  } finally {
    confirm.mockRestore();
    vi.unstubAllGlobals();
  }
});

test("an unknown customer name on an unsaved row goes through create confirm", async () => {
  const calls: ApiCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      let payload: unknown = {};
      if (url.includes("/customers/ensure")) payload = { id: "cust-new", name: "Daw Hla" };
      else if (method === "POST") payload = { id: "line-new", transactionId: "tx-new", quantity: "1", unitPrice: "5", discountPercent: "0" };
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const onError = vi.fn();
  try {
    await mountUnsavedSale(onError, unsavedSaleRow({ customerId: "" }));
    const customer = cell(0, 0, "sgrid") as HTMLInputElement;
    await focus(customer);
    await typeInto(customer, "Daw Hla");
    await press(customer, { key: "Escape" });
    await press(customer, { key: "Enter", ctrlKey: true });
    await vi.waitFor(() => {
      expect(calls.some((call) => call.url === "/api/sales/lines")).toBe(true);
    });
    expect(confirm).toHaveBeenCalledWith(`"Daw Hla" ကို ဝယ်သူ/ဖောက်သည် စာရင်းထဲ မတွေ့ပါ။ အသစ်အဖြစ် ထည့်မလား?`);
    expect(calls.find((call) => call.url.includes("/customers/ensure"))).toMatchObject({
      method: "POST",
      body: { name: "Daw Hla" },
    });
    expect(calls.find((call) => call.url === "/api/sales/lines")).toMatchObject({
      body: { customerId: "cust-new" },
    });
    expect(onError.mock.calls.filter((call) => call[0] != null)).toEqual([]);
  } finally {
    confirm.mockRestore();
    vi.unstubAllGlobals();
  }
});

test("Ctrl+Enter saves the quantity typed before the row re-renders", async () => {
  const calls = installFetch();
  const onError = vi.fn();
  try {
    await mountUnsavedSale(onError);
    const qty = cell(0, 2, "sgrid") as HTMLInputElement;
    await focus(qty);
    await act(async () => {
      setInputValue(qty, "9");
      qty.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", ctrlKey: true }));
    });
    await vi.waitFor(() => {
      expect(calls.some((call) => call.method === "POST" && call.url === "/api/sales/lines")).toBe(true);
    });
    expect(calls.find((call) => call.url === "/api/sales/lines")).toMatchObject({
      body: { quantity: "9", customerId: "cust-1", itemId: "item-1" },
    });
    expect(onError.mock.calls.filter((call) => call[0] != null)).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("arrow keys on a select do not move the sales grid", async () => {
  const calls = installFetch();
  const onError = vi.fn();
  try {
    await mountSavedSale(onError);
    const unit = cell(0, 3, "sgrid") as HTMLInputElement;
    await focus(unit);
    Object.defineProperty(unit, "tagName", { configurable: true, get: () => "SELECT" });
    unit.setSelectionRange(0, 0);
    await press(unit, { key: "ArrowLeft" });
    expect(focused("sgrid")).toEqual({ row: "0", col: "3" });
    unit.setSelectionRange(unit.value.length, unit.value.length);
    await press(unit, { key: "ArrowRight" });
    expect(focused("sgrid")).toEqual({ row: "0", col: "3" });
    Reflect.deleteProperty(unit, "tagName");
    unit.setSelectionRange(unit.value.length, unit.value.length);
    await press(unit, { key: "ArrowRight" });
    expect(focused("sgrid")).toEqual({ row: "0", col: "4" });
    expect(calls.filter((call) => call.method === "POST" || call.method === "PATCH")).toEqual([]);
    expect(onError.mock.calls.filter((call) => call[0] != null)).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("changing the unit on a sales row follows catalog sale price, then rescale, then empty", async () => {
  await mount(
    <SalesLineGrid
      items={[
        {
          id: "item-1",
          name: "Rice",
          units: [
            { id: "pc", label: "pc", purchasePrice: "8", salePrice: "10", quantityInBase: "1" },
            { id: "pk", label: "pk", purchasePrice: "40", salePrice: "70", quantityInBase: "6" },
            { id: "ctn", label: "ctn", purchasePrice: "500", salePrice: "0", quantityInBase: "48" },
            { id: "bad", label: "bad", purchasePrice: "9", salePrice: "0", quantityInBase: "0" },
          ],
        },
      ]}
      customers={saleCustomers}
      buyers={buyers}
      saleDate={TEMPLATE_DATE}
      sequence={1}
      currentBuyer={currentBuyer}
      templateRows={[
        {
          customerId: "cust-1",
          itemId: "item-1",
          unitId: "pc",
          quantity: "1",
          unitPrice: "12",
          discountPercent: "0",
          saleDate: TEMPLATE_DATE,
          buyerId: "me-1",
          buyerName: "Aye Aye",
        },
      ]}
      onCommitted={() => undefined}
      onError={() => undefined}
    />,
  );
  const price = () => (cell(0, 4, "sgrid") as HTMLInputElement).value;
  expect(price()).toBe("12");

  async function pick(query: string, label: string) {
    const unit = cell(0, 3, "sgrid") as HTMLInputElement;
    await focus(unit);
    await typeInto(unit, query);
    await press(unit, { key: "Enter" });
    expect(unit.value).toBe(label);
  }

  await pick("pk", "pk (1 = 6 pc)");
  expect(price()).toBe("70");

  await pick("ctn", "ctn (1 = 48 pc)");
  expect(price()).toBe("560.00");

  await pick("bad", "bad (1 = 0 pc)");
  expect(price()).toBe("");
});

const priceItems = [
  {
    id: "cat",
    name: "Catalog",
    units: [
      { id: "cat-pc", label: "pc", purchasePrice: "8", salePrice: "10", quantityInBase: "1" },
      { id: "cat-kg", label: "kg", purchasePrice: "1", salePrice: "2", quantityInBase: "1" },
    ],
  },
  {
    id: "hist",
    name: "History",
    units: [
      { id: "hist-pc", label: "pc", purchasePrice: "9", salePrice: "0", quantityInBase: "1" },
      { id: "hist-kg", label: "kg", purchasePrice: "4", salePrice: "0", quantityInBase: "6" },
    ],
  },
  {
    id: "none",
    name: "None",
    units: [{ id: "none-pc", label: "pc", purchasePrice: "3", salePrice: "0", quantityInBase: "1" }],
  },
];

function lastLinePayload(url: string) {
  const params = new URL(url, "http://local").searchParams;
  const itemId = params.get("itemId");
  const customerId = params.get("customerId");
  if (itemId === "none") return { found: false };
  if (itemId === "hist") return { found: true, unitId: "hist-kg", unitPrice: customerId === "cust-2" ? "30" : "15" };
  return { found: true, unitId: "cat-kg", unitPrice: "99" };
}

function installSaleFetch(deferLast = false) {
  const calls: string[] = [];
  const pending: { url: string; resolve: (value: unknown) => void }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/last-line")) {
        const body = deferLast ? await new Promise((resolve) => pending.push({ url, resolve })) : lastLinePayload(url);
        return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
  return { calls, pending };
}

async function mountPriceGrid() {
  await mount(
    <SalesLineGrid
      items={priceItems}
      customers={saleCustomers}
      buyers={buyers}
      saleDate={TEMPLATE_DATE}
      sequence={1}
      currentBuyer={currentBuyer}
      onCommitted={() => undefined}
      onError={() => undefined}
    />,
  );
}

async function pickSaleCustomer(name: string) {
  const customer = cell(0, 0, "sgrid") as HTMLInputElement;
  await focus(customer);
  await typeInto(customer, name);
  await press(customer, { key: "Enter" });
  expect(customer.value).toBe(name);
}

async function pickSaleItem(name: string) {
  const item = cell(0, 1, "sgrid") as HTMLInputElement;
  await focus(item);
  await typeInto(item, name);
  await press(item, { key: "Enter" });
  expect(item.value).toBe(name);
}

function salePrice() {
  return (cell(0, 4, "sgrid") as HTMLInputElement).value;
}

test("picking a sales item uses the catalog price ahead of the customer's last price", async () => {
  const { calls } = installSaleFetch();
  try {
    await mountPriceGrid();
    await pickSaleCustomer("Ko Aye");
    await pickSaleItem("Catalog");
    expect(salePrice()).toBe("10");
    expect((cell(0, 3, "sgrid") as HTMLInputElement).value).toBe("pc");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(salePrice()).toBe("10");
    expect(salePrice()).not.toBe("8");
    expect(calls.some((url) => url.includes("/last-line"))).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("picking a sales item with no catalog sale price uses that customer's last unit and price", async () => {
  installSaleFetch();
  try {
    await mountPriceGrid();
    await pickSaleCustomer("Ko Aye");
    await pickSaleItem("History");
    await vi.waitFor(() => {
      expect(salePrice()).toBe("15");
    });
    expect((cell(0, 3, "sgrid") as HTMLInputElement).value).toContain("kg");
    expect(salePrice()).not.toBe("9");
    expect(salePrice()).not.toBe("4");
    await pickSaleCustomer("Ko Mg");
    await vi.waitFor(() => {
      expect(salePrice()).toBe("30");
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

test("picking a sales item with no catalog price and no customer price leaves the price empty", async () => {
  const { calls } = installSaleFetch();
  try {
    await mountPriceGrid();
    await pickSaleCustomer("Ko Aye");
    await pickSaleItem("None");
    await vi.waitFor(() => {
      expect(calls.some((url) => url.includes("itemId=none"))).toBe(true);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(salePrice()).toBe("");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a typed sales price stays when the customer changes", async () => {
  installSaleFetch();
  try {
    await mountPriceGrid();
    await pickSaleCustomer("Ko Aye");
    await pickSaleItem("History");
    await vi.waitFor(() => {
      expect(salePrice()).toBe("15");
    });
    await typeInto(cell(0, 4, "sgrid") as HTMLInputElement, "20");
    await pickSaleCustomer("Ko Mg");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(salePrice()).toBe("20");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("an imported sales price stays when the customer changes", async () => {
  const { calls } = installSaleFetch();
  localStorage.setItem(
    "myat_kaung_sale_draft_v1",
    JSON.stringify({
      v: 1,
      saleDate: TEMPLATE_DATE,
      sequence: 1,
      focusRow0: 0,
      rows: [
        {
          customerId: "cust-1",
          customerText: "Ko Aye",
          itemId: "hist",
          itemName: "History",
          unitId: "hist-pc",
          quantity: "1",
          unitPrice: "1234.50",
          discountPercent: "0",
          buyerId: "me-1",
          buyerText: "Aye Aye",
          saleDate: TEMPLATE_DATE,
          importKey: "imported-1",
        },
      ],
    }),
  );
  try {
    await mountPriceGrid();
    expect(salePrice()).toBe("1234.50");
    await pickSaleCustomer("Ko Mg");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(salePrice()).toBe("1234.50");
    expect(calls.some((url) => url.includes("/last-line"))).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a late sales last-line response is dropped", async () => {
  const { pending } = installSaleFetch(true);
  try {
    await mountPriceGrid();
    await pickSaleCustomer("Ko Aye");
    await pickSaleItem("History");
    expect(pending.length).toBeGreaterThan(0);
    await pickSaleItem("Catalog");
    expect(salePrice()).toBe("10");
    const stale = pending.splice(0, pending.length);
    await act(async () => {
      for (const gate of stale) gate.resolve(lastLinePayload(gate.url));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(salePrice()).toBe("10");
    expect((cell(0, 3, "sgrid") as HTMLInputElement).value).toBe("pc");
  } finally {
    vi.unstubAllGlobals();
  }
});

function saleHistoryBody(url: string) {
  const params = new URL(url, "http://local").searchParams;
  const itemId = params.get("itemId") ?? "";
  const customerId = params.get("customerId") ?? "";
  const year = itemId === "cat" || itemId === "item-1" ? "2020" : "2021";
  const date = `${year}-${customerId === "cust-2" ? "02-02" : "01-01"}`;
  const price = customerId === "cust-2" ? "44.00" : "55.00";
  const point = {
    lineId: `h-${itemId}-${customerId}`,
    saleDate: date,
    customerId,
    customerName: customerId === "cust-2" ? "Ko Mg" : "Ko Aye",
    sourceUnitId: params.get("unitId") ?? "",
    sourceUnitLabel: "pc",
    sourceUnitPrice: price,
    sourceQuantityInBase: "1",
    unitPrice: price,
  };
  return { latest: point, changes: [point] };
}

function installSaleHistoryFetch(deferHistory = false) {
  const calls: string[] = [];
  const pending: { url: string; resolve: (value: unknown) => void }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/price-history")) {
        const body = deferHistory ? await new Promise((resolve) => pending.push({ url, resolve })) : saleHistoryBody(url);
        return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/last-line")) {
        return new Response(JSON.stringify(lastLinePayload(url)), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/present")) {
        return new Response(JSON.stringify({ ids: ["line-1"] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
  return { calls, pending };
}

async function clickSaleHistory() {
  const button = host?.querySelector<HTMLButtonElement>('button[aria-label="မှတ်တမ်း"]:not([disabled])');
  if (!button) throw new Error("history button missing");
  await act(async () => {
    button.click();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function historyDates() {
  return [...(host?.querySelectorAll(".price-history-list button") ?? [])].map((button) => button.textContent ?? "");
}

test("opening history for one sales item cannot apply that price after the item changes", async () => {
  installSaleHistoryFetch();
  try {
    await mountPriceGrid();
    await pickSaleCustomer("Ko Aye");
    await pickSaleItem("Catalog");
    expect(salePrice()).toBe("10");
    await clickSaleHistory();
    expect(historyDates().join(" ")).toContain("2020-01-01");

    await pickSaleItem("History");
    await vi.waitFor(() => {
      expect(salePrice()).toBe("15");
    });
    expect(historyDates().join(" ")).not.toContain("2020-01-01");
    const stale = [...(host?.querySelectorAll("button") ?? [])].find((button) => (button.textContent ?? "").includes("2020-01-01"));
    if (stale) {
      await act(async () => {
        (stale as HTMLButtonElement).click();
      });
    }
    expect(salePrice()).toBe("15");
    expect(salePrice()).not.toBe("55.00");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("changing the customer on an unsaved sales row reloads history for that customer", async () => {
  installSaleHistoryFetch();
  try {
    await mountPriceGrid();
    await pickSaleCustomer("Ko Aye");
    await pickSaleItem("Catalog");
    await clickSaleHistory();
    expect(historyDates().join(" ")).toContain("2020-01-01");

    await pickSaleCustomer("Ko Mg");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(historyDates().join(" ")).not.toContain("2020-01-01");
    expect(historyDates().join(" ")).toContain("2020-02-02");
    expect(salePrice()).toBe("10");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("changing the customer on a saved sales row reloads history and keeps the saved price", async () => {
  installSaleHistoryFetch();
  try {
    await mountSavedSale(() => undefined);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await clickSaleHistory();
    expect(historyDates().join(" ")).toContain("2020-01-01");
    expect(salePrice()).toBe("10");

    await pickSaleCustomer("Ko Mg");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(historyDates().join(" ")).not.toContain("2020-01-01");
    expect(historyDates().join(" ")).toContain("2020-02-02");
    expect(salePrice()).toBe("10");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a late sales price-history response cannot price the next item", async () => {
  const { pending } = installSaleHistoryFetch(true);
  try {
    await mountPriceGrid();
    await pickSaleCustomer("Ko Aye");
    await pickSaleItem("Catalog");
    await clickSaleHistory();
    expect(pending.some((gate) => gate.url.includes("itemId=cat"))).toBe(true);

    await pickSaleItem("History");
    await vi.waitFor(() => {
      expect(salePrice()).toBe("15");
    });
    const stale = pending.filter((gate) => gate.url.includes("itemId=cat"));
    await act(async () => {
      for (const gate of stale) gate.resolve(saleHistoryBody(gate.url));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(historyDates().join(" ")).not.toContain("2020-01-01");
    expect(salePrice()).toBe("15");
  } finally {
    vi.unstubAllGlobals();
  }
});

function activeLineLabel() {
  return host?.querySelector<HTMLElement>("[aria-label^='လက်ရှိလိုင်း']")?.getAttribute("aria-label") ?? "";
}

test("sales applies each template once and keeps an edit across a masters reload", async () => {
  const calls = installFetch();
  const onError = vi.fn();
  const onCommitted = () => undefined;
  const templateRows = [
    savedSaleTemplate(),
    { ...savedSaleTemplate(), lineId: "line-2", transactionId: "tx-2", itemId: "item-2", unitId: "unit-3", quantity: "3" },
  ];
  const nextTemplate = [{ ...savedSaleTemplate(), quantity: "8", lineId: "line-9", transactionId: "tx-9" }];
  const grid = (rows: React.ComponentProps<typeof SalesLineGrid>["templateRows"], lists: { customers: typeof saleCustomers; items: typeof saleItems; buyers: typeof buyers }) => (
    <SalesLineGrid
      items={lists.items}
      customers={lists.customers}
      buyers={lists.buyers}
      saleDate={TEMPLATE_DATE}
      sequence={1}
      currentBuyer={currentBuyer}
      templateRows={rows}
      onCommitted={onCommitted}
      onError={onError}
    />
  );
  try {
    await mount(grid(templateRows, { customers: saleCustomers, items: saleItems, buyers }));
    expect((cell(0, 2, "sgrid") as HTMLInputElement).value).toBe("2");
    expect((cell(1, 2, "sgrid") as HTMLInputElement).value).toBe("3");
    await typeInto(cell(0, 2, "sgrid") as HTMLInputElement, "9");
    await focus(cell(1, 0, "sgrid"));
    expect(activeLineLabel()).toContain("လက်ရှိလိုင်း 2");

    await act(async () => {
      root?.render(
        grid(templateRows, {
          customers: saleCustomers.map((customer) => ({ ...customer })),
          items: saleItems.map((item) => ({ ...item, units: item.units.map((unit) => ({ ...unit })) })),
          buyers: buyers.map((buyer) => ({ ...buyer })),
        }),
      );
    });
    expect((cell(0, 2, "sgrid") as HTMLInputElement).value).toBe("9");
    expect((cell(1, 2, "sgrid") as HTMLInputElement).value).toBe("3");
    expect(activeLineLabel()).toContain("လက်ရှိလိုင်း 2");

    await act(async () => {
      root?.render(grid(nextTemplate, { customers: saleCustomers, items: saleItems, buyers }));
    });
    expect((cell(0, 2, "sgrid") as HTMLInputElement).value).toBe("8");
    expect((cell(1, 2, "sgrid") as HTMLInputElement).value).toBe("");
    expect(activeLineLabel()).toContain("လက်ရှိလိုင်း 1");
    const customer = cell(0, 0, "sgrid") as HTMLInputElement;
    const item = cell(0, 1, "sgrid") as HTMLInputElement;
    expect(customer.readOnly).toBe(false);
    expect(item.readOnly).toBe(false);
    expect(customer.value).toBe("Ko Aye");
    expect(item.value).toBe("Rice");

    await typeInto(cell(0, 2, "sgrid") as HTMLInputElement, "7");
    await act(async () => {
      root?.render(grid(null, { customers: saleCustomers, items: saleItems, buyers }));
    });
    expect((cell(0, 2, "sgrid") as HTMLInputElement).value).toBe("7");
    await act(async () => {
      root?.render(grid([], { customers: saleCustomers, items: saleItems, buyers }));
    });
    expect((cell(0, 2, "sgrid") as HTMLInputElement).value).toBe("7");
    await act(async () => {
      root?.render(grid(nextTemplate, { customers: saleCustomers, items: saleItems, buyers }));
    });
    expect((cell(0, 2, "sgrid") as HTMLInputElement).value).toBe("8");
    expect((cell(0, 0, "sgrid") as HTMLInputElement).readOnly).toBe(false);
    expect((cell(0, 1, "sgrid") as HTMLInputElement).readOnly).toBe(false);

    await act(async () => {
      saveButton().click();
    });
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    });
    expect(calls.filter((call) => call.method === "POST" && call.url === "/api/sales/lines")).toEqual([]);
    expect(calls.find((call) => call.method === "PATCH")).toMatchObject({
      url: "/api/sales/lines/line-9",
      body: { customerId: "cust-1", itemId: "item-1", unitId: "unit-1", quantity: "8", unitPrice: "10", saleDate: TEMPLATE_DATE, sequence: 1 },
    });
    expect(onError.mock.calls.filter((call) => call[0] != null)).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("purchase applies each template once and keeps an edit across a masters reload", async () => {
  const onError = () => undefined;
  const onCommitted = () => undefined;
  const suppliers = [{ id: "sup-1", name: "Ko Aye" }];
  const items = [
    {
      id: "item-1",
      name: "Rice",
      units: [{ id: "unit-1", label: "bag", purchasePrice: "8", quantityInBase: "1" }],
    },
    {
      id: "item-2",
      name: "Oil",
      units: [{ id: "unit-3", label: "tin", purchasePrice: "4", quantityInBase: "1" }],
    },
  ];
  const templateRows = [
    {
      supplierId: "sup-1",
      itemId: "item-1",
      unitId: "unit-1",
      quantity: "2",
      unitPrice: "10",
      discountPercent: "0",
      purchaseDate: TEMPLATE_DATE,
      buyerId: "old-1",
      buyerName: "Old Seller",
      lineId: "line-1",
      transactionId: "tx-1",
    },
    {
      supplierId: "sup-1",
      itemId: "item-2",
      unitId: "unit-3",
      quantity: "3",
      unitPrice: "10",
      discountPercent: "0",
      purchaseDate: TEMPLATE_DATE,
      buyerId: "old-1",
      buyerName: "Old Seller",
      lineId: "line-2",
      transactionId: "tx-2",
    },
  ];
  const nextTemplate = [
    {
      ...templateRows[0],
      quantity: "8",
      lineId: "line-9",
      transactionId: "tx-9",
    },
  ];
  const grid = (
    rows: React.ComponentProps<typeof PurchaseLineGrid>["templateRows"],
    lists: { suppliers: typeof suppliers; items: typeof items; buyers: typeof buyers },
  ) => (
    <PurchaseLineGrid
      items={lists.items}
      suppliers={lists.suppliers}
      buyers={lists.buyers}
      purchaseDate={TEMPLATE_DATE}
      sequence={1}
      currentBuyer={currentBuyer}
      templateRows={rows}
      onCommitted={onCommitted}
      onError={onError}
    />
  );
  await mount(grid(templateRows, { suppliers, items, buyers }));
  expect((cell(0, 2, "pgrid") as HTMLInputElement).value).toBe("2");
  expect((cell(1, 2, "pgrid") as HTMLInputElement).value).toBe("3");
  await typeInto(cell(0, 2, "pgrid") as HTMLInputElement, "9");
  await focus(cell(1, 0, "pgrid"));
  expect(activeLineLabel()).toContain("လက်ရှိလိုင်း 2");

  await act(async () => {
    root?.render(
      grid(templateRows, {
        suppliers: suppliers.map((supplier) => ({ ...supplier })),
        items: items.map((item) => ({ ...item, units: item.units.map((unit) => ({ ...unit })) })),
        buyers: buyers.map((buyer) => ({ ...buyer })),
      }),
    );
  });
  expect((cell(0, 2, "pgrid") as HTMLInputElement).value).toBe("9");
  expect((cell(1, 2, "pgrid") as HTMLInputElement).value).toBe("3");

  await act(async () => {
    root?.render(grid(nextTemplate, { suppliers, items, buyers }));
  });
  expect((cell(0, 2, "pgrid") as HTMLInputElement).value).toBe("8");
  expect(activeLineLabel()).toContain("လက်ရှိလိုင်း 1");

  await typeInto(cell(0, 2, "pgrid") as HTMLInputElement, "7");
  await act(async () => {
    root?.render(grid([], { suppliers, items, buyers }));
  });
  expect((cell(0, 2, "pgrid") as HTMLInputElement).value).toBe("7");
  await act(async () => {
    root?.render(grid(nextTemplate, { suppliers, items, buyers }));
  });
  expect((cell(0, 2, "pgrid") as HTMLInputElement).value).toBe("8");
});

function gridValue(row: number, col: number, attr: "sgrid" | "pgrid") {
  return (cell(row, col, attr) as HTMLInputElement).value;
}

async function clickToolbar(title: string) {
  const button = [...(host?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((el) => el.title === title);
  if (!button) throw new Error(title);
  await act(async () => {
    button.click();
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });
}

async function clickDelete(index: number) {
  const button = host?.querySelectorAll<HTMLButtonElement>('button[aria-label="ဖျက်"]')[index];
  if (!button) throw new Error(`delete ${index}`);
  await act(async () => {
    button.click();
  });
}

function installEchoFetch() {
  const calls: ApiCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      let payload: unknown = {};
      if (url.includes("/present")) {
        const ids = new URL(url, "http://localhost").searchParams.get("ids") ?? "";
        payload = { ids: ids ? ids.split(",") : [] };
      } else if (method === "DELETE") {
        payload = { transactionDeleted: true, transactionId: "tx-1", lineIds: ["line-1"] };
      }
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
  return calls;
}

test("sales insert above and below keeps party, date, and buyer and leaves the line empty", async () => {
  const calls = installEchoFetch();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    await mount(
      <SalesLineGrid
        items={saleItems}
        customers={saleCustomers}
        buyers={buyers}
        saleDate={TEMPLATE_DATE}
        sequence={1}
        currentBuyer={currentBuyer}
        templateRows={[
          { ...savedSaleTemplate(), quantity: "1", saleDate: "2026-08-01", transactionId: "tx-a" },
          {
            ...savedSaleTemplate(),
            customerId: "cust-2",
            itemId: "item-2",
            unitId: "unit-3",
            quantity: "3",
            saleDate: "2026-08-02",
            lineId: "line-2",
            transactionId: "tx-b",
          },
        ]}
        onCommitted={() => undefined}
        onError={() => undefined}
      />,
    );
    await focus(cell(1, 2, "sgrid"));
    await clickToolbar("ယခုမျဉ်းအပေါ်မှာလိုင်းထပ်ထည့်မည်");
    expect(gridValue(1, 0, "sgrid")).toBe("Ko Mg");
    expect(gridValue(1, 1, "sgrid")).toBe("");
    expect(gridValue(1, 2, "sgrid")).toBe("");
    expect(gridValue(1, 3, "sgrid")).toBe("");
    expect(gridValue(1, 4, "sgrid")).toBe("");
    expect(gridValue(1, 6, "sgrid")).toBe("Old Seller");
    expect(gridValue(1, 7, "sgrid")).toBe("2026-08-02");
    expect(gridValue(0, 1, "sgrid")).toBe("Rice");
    expect(gridValue(0, 2, "sgrid")).toBe("1");
    expect(gridValue(2, 1, "sgrid")).toBe("Oil");
    expect(gridValue(2, 2, "sgrid")).toBe("3");

    await clickDelete(1);
    expect(calls.filter((call) => call.method === "DELETE")).toEqual([]);
    expect(gridValue(1, 1, "sgrid")).toBe("Oil");
    expect(gridValue(1, 2, "sgrid")).toBe("3");

    await focus(cell(1, 2, "sgrid"));
    await clickToolbar("ယခုမျဉ်းအောက်မှာလိုင်းထပ်ထည့်မည်");
    expect(gridValue(1, 1, "sgrid")).toBe("Oil");
    expect(gridValue(1, 2, "sgrid")).toBe("3");
    expect(gridValue(2, 0, "sgrid")).toBe("Ko Mg");
    expect(gridValue(2, 1, "sgrid")).toBe("");
    expect(gridValue(2, 2, "sgrid")).toBe("");
    expect(gridValue(2, 3, "sgrid")).toBe("");
    expect(gridValue(2, 4, "sgrid")).toBe("");
    expect(gridValue(2, 6, "sgrid")).toBe("Old Seller");
    expect(gridValue(2, 7, "sgrid")).toBe("2026-08-02");
    await clickDelete(2);
    expect(calls.filter((call) => call.method === "DELETE")).toEqual([]);
    expect(gridValue(1, 2, "sgrid")).toBe("3");
  } finally {
    confirm.mockRestore();
    vi.unstubAllGlobals();
  }
});

test("purchase insert above and below keeps party, date, and buyer and leaves the line empty", async () => {
  const calls = installEchoFetch();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const suppliers = [
    { id: "sup-1", name: "Ko Aye" },
    { id: "sup-2", name: "Ko Mg" },
  ];
  const items = [
    { id: "item-1", name: "Rice", units: [{ id: "unit-1", label: "bag", purchasePrice: "8", quantityInBase: "1" }] },
    { id: "item-2", name: "Oil", units: [{ id: "unit-3", label: "tin", purchasePrice: "4", quantityInBase: "1" }] },
  ];
  const purchaseRow = {
    supplierId: "sup-1",
    itemId: "item-1",
    unitId: "unit-1",
    quantity: "1",
    unitPrice: "10",
    discountPercent: "0",
    purchaseDate: "2026-08-01",
    buyerId: "old-1",
    buyerName: "Old Seller",
    lineId: "line-1",
    transactionId: "tx-a",
  };
  try {
    await mount(
      <PurchaseLineGrid
        items={items}
        suppliers={suppliers}
        buyers={buyers}
        purchaseDate={TEMPLATE_DATE}
        sequence={1}
        currentBuyer={currentBuyer}
        templateRows={[
          purchaseRow,
          {
            ...purchaseRow,
            supplierId: "sup-2",
            itemId: "item-2",
            unitId: "unit-3",
            quantity: "3",
            purchaseDate: "2026-08-02",
            lineId: "line-2",
            transactionId: "tx-b",
          },
        ]}
        onCommitted={() => undefined}
        onError={() => undefined}
      />,
    );
    await focus(cell(1, 2, "pgrid"));
    await clickToolbar("ယခုမျဉ်းအပေါ်မှာလိုင်းထပ်ထည့်မည်");
    expect(gridValue(1, 0, "pgrid")).toBe("Ko Mg");
    expect(gridValue(1, 1, "pgrid")).toBe("");
    expect(gridValue(1, 2, "pgrid")).toBe("");
    expect(gridValue(1, 3, "pgrid")).toBe("");
    expect(gridValue(1, 4, "pgrid")).toBe("");
    expect(gridValue(1, 6, "pgrid")).toBe("Old Seller");
    expect(gridValue(1, 7, "pgrid")).toBe("2026-08-02");
    expect(gridValue(0, 1, "pgrid")).toBe("Rice");
    expect(gridValue(2, 1, "pgrid")).toBe("Oil");
    expect(gridValue(2, 2, "pgrid")).toBe("3");

    await clickDelete(1);
    expect(calls.filter((call) => call.method === "DELETE")).toEqual([]);
    expect(gridValue(1, 1, "pgrid")).toBe("Oil");

    await focus(cell(1, 2, "pgrid"));
    await clickToolbar("ယခုမျဉ်းအောက်မှာလိုင်းထပ်ထည့်မည်");
    expect(gridValue(1, 2, "pgrid")).toBe("3");
    expect(gridValue(2, 0, "pgrid")).toBe("Ko Mg");
    expect(gridValue(2, 1, "pgrid")).toBe("");
    expect(gridValue(2, 2, "pgrid")).toBe("");
    expect(gridValue(2, 3, "pgrid")).toBe("");
    expect(gridValue(2, 4, "pgrid")).toBe("");
    expect(gridValue(2, 6, "pgrid")).toBe("Old Seller");
    expect(gridValue(2, 7, "pgrid")).toBe("2026-08-02");
    await clickDelete(2);
    expect(calls.filter((call) => call.method === "DELETE")).toEqual([]);
    expect(gridValue(1, 2, "pgrid")).toBe("3");
  } finally {
    confirm.mockRestore();
    vi.unstubAllGlobals();
  }
});

test("deleting an unsaved sales row removes it", async () => {
  const calls = installEchoFetch();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    await mount(
      <SalesLineGrid
        items={saleItems}
        customers={saleCustomers}
        buyers={buyers}
        saleDate={TEMPLATE_DATE}
        sequence={1}
        currentBuyer={currentBuyer}
        templateRows={[
          unsavedSaleRow({ quantity: "2" }),
          unsavedSaleRow({ quantity: "9", itemId: "item-2", unitId: "unit-3" }),
        ]}
        onCommitted={() => undefined}
        onError={() => undefined}
      />,
    );
    await clickDelete(0);
    expect(calls.filter((call) => call.method === "DELETE")).toEqual([]);
    expect(gridValue(0, 1, "sgrid")).toBe("Oil");
    expect(gridValue(0, 2, "sgrid")).toBe("9");
  } finally {
    confirm.mockRestore();
    vi.unstubAllGlobals();
  }
});

test("deleting an unsaved purchase row removes it", async () => {
  const calls = installEchoFetch();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const suppliers = [{ id: "sup-1", name: "Ko Aye" }];
  const items = [
    { id: "item-1", name: "Rice", units: [{ id: "unit-1", label: "bag", purchasePrice: "8", quantityInBase: "1" }] },
    { id: "item-2", name: "Oil", units: [{ id: "unit-3", label: "tin", purchasePrice: "4", quantityInBase: "1" }] },
  ];
  const row = {
    supplierId: "sup-1",
    itemId: "item-1",
    unitId: "unit-1",
    quantity: "2",
    unitPrice: "10",
    discountPercent: "0",
    purchaseDate: TEMPLATE_DATE,
    buyerId: "old-1",
    buyerName: "Old Seller",
  };
  try {
    await mount(
      <PurchaseLineGrid
        items={items}
        suppliers={suppliers}
        buyers={buyers}
        purchaseDate={TEMPLATE_DATE}
        sequence={1}
        currentBuyer={currentBuyer}
        templateRows={[row, { ...row, quantity: "9", itemId: "item-2", unitId: "unit-3" }]}
        onCommitted={() => undefined}
        onError={() => undefined}
      />,
    );
    await clickDelete(0);
    expect(calls.filter((call) => call.method === "DELETE")).toEqual([]);
    expect(gridValue(0, 1, "pgrid")).toBe("Oil");
    expect(gridValue(0, 2, "pgrid")).toBe("9");
  } finally {
    confirm.mockRestore();
    vi.unstubAllGlobals();
  }
});

test("deleting the last saved sales line of a voucher confirms and removes every row of that voucher", async () => {
  const calls = installEchoFetch();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    await mount(
      <SalesLineGrid
        items={saleItems}
        customers={saleCustomers}
        buyers={buyers}
        saleDate={TEMPLATE_DATE}
        sequence={1}
        currentBuyer={currentBuyer}
        templateRows={[
          savedSaleTemplate(),
          unsavedSaleRow({ quantity: "9", itemId: "item-2", unitId: "unit-3", transactionId: "tx-1" }),
          { ...savedSaleTemplate(), quantity: "4", itemId: "item-2", unitId: "unit-3", lineId: "line-2", transactionId: "tx-2" },
        ]}
        onCommitted={() => undefined}
        onError={() => undefined}
      />,
    );
    await clickDelete(0);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("နောက်ဆုံးလိုင်း"));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("ငွေရမှတ်တမ်း"));
    await vi.waitFor(() => {
      expect(calls.some((call) => call.method === "DELETE")).toBe(true);
    });
    expect(calls.find((call) => call.method === "DELETE")).toMatchObject({
      url: "/api/sales/lines/line-1?purgeIfEmpty=1",
    });
    expect(gridValue(0, 2, "sgrid")).toBe("4");
    const quantities = [...(host?.querySelectorAll<HTMLInputElement>('input[data-sgrid-col="2"]') ?? [])].map((input) => input.value);
    expect(quantities).not.toContain("2");
    expect(quantities).not.toContain("9");
  } finally {
    confirm.mockRestore();
    vi.unstubAllGlobals();
  }
});

test("deleting the last saved purchase line of a voucher confirms and removes every row of that voucher", async () => {
  const calls = installEchoFetch();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const suppliers = [{ id: "sup-1", name: "Ko Aye" }];
  const items = [
    { id: "item-1", name: "Rice", units: [{ id: "unit-1", label: "bag", purchasePrice: "8", quantityInBase: "1" }] },
    { id: "item-2", name: "Oil", units: [{ id: "unit-3", label: "tin", purchasePrice: "4", quantityInBase: "1" }] },
  ];
  const saved = {
    supplierId: "sup-1",
    itemId: "item-1",
    unitId: "unit-1",
    quantity: "2",
    unitPrice: "10",
    discountPercent: "0",
    purchaseDate: TEMPLATE_DATE,
    buyerId: "old-1",
    buyerName: "Old Seller",
    lineId: "line-1",
    transactionId: "tx-1",
  };
  try {
    await mount(
      <PurchaseLineGrid
        items={items}
        suppliers={suppliers}
        buyers={buyers}
        purchaseDate={TEMPLATE_DATE}
        sequence={1}
        currentBuyer={currentBuyer}
        templateRows={[
          saved,
          { ...saved, quantity: "9", itemId: "item-2", unitId: "unit-3", lineId: undefined, transactionId: "tx-1" },
          { ...saved, quantity: "4", itemId: "item-2", unitId: "unit-3", lineId: "line-2", transactionId: "tx-2" },
        ]}
        onCommitted={() => undefined}
        onError={() => undefined}
      />,
    );
    await clickDelete(0);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("နောက်ဆုံးလိုင်း"));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("ငွေပေးမှတ်တမ်း"));
    await vi.waitFor(() => {
      expect(calls.some((call) => call.method === "DELETE")).toBe(true);
    });
    expect(calls.find((call) => call.method === "DELETE")).toMatchObject({
      url: "/api/purchases/lines/line-1?purgeIfEmpty=1",
    });
    expect(gridValue(0, 2, "pgrid")).toBe("4");
    const quantities = [...(host?.querySelectorAll<HTMLInputElement>('input[data-pgrid-col="2"]') ?? [])].map((input) => input.value);
    expect(quantities).not.toContain("2");
    expect(quantities).not.toContain("9");
  } finally {
    confirm.mockRestore();
    vi.unstubAllGlobals();
  }
});

const purchaseSuppliers = [{ id: "sup-1", name: "Ko Aye" }];
const purchaseItems = [
  {
    id: "item-1",
    name: "Rice",
    units: [{ id: "unit-1", label: "bag", purchasePrice: "8", salePrice: "10", quantityInBase: "1" }],
  },
];

function savedPurchaseTemplate() {
  return {
    supplierId: "sup-1",
    itemId: "item-1",
    unitId: "unit-1",
    quantity: "2",
    unitPrice: "10",
    discountPercent: "0",
    purchaseDate: TEMPLATE_DATE,
    buyerId: "old-1",
    buyerName: "Old Seller",
    lineId: "line-1",
    transactionId: "tx-1",
  };
}

function unsavedPurchaseRow(overrides: Partial<ReturnType<typeof savedPurchaseTemplate>> = {}) {
  return {
    ...savedPurchaseTemplate(),
    quantity: "1",
    unitPrice: "5",
    buyerId: "me-1",
    buyerName: "Aye Aye",
    lineId: undefined,
    transactionId: undefined,
    ...overrides,
  };
}

const SAVE_FAIL_BANNER = `Save မအောင်မြင်သော လိုင်း ${(1).toLocaleString()} ခု ရှိပါသည်။ အောင်မြင်ပြီးသား ${(1).toLocaleString()} လိုင်းကို ထပ်မသိမ်းပါ။`;

function installSaveRunFetch(opts?: {
  patch?: { quantity?: string; unitPrice?: string; discountPercent?: string; transactionId?: string };
  failPatchId?: string;
}) {
  const calls: ApiCall[] = [];
  let posted = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      if (opts?.failPatchId && method === "PATCH" && url.includes(`/lines/${opts.failPatchId}`)) {
        return new Response(JSON.stringify({ error: "Save failed" }), { status: 500, headers: { "Content-Type": "application/json" } });
      }
      let payload: unknown = {};
      if (url.includes("/present")) {
        const ids = new URL(url, "http://localhost").searchParams.get("ids") ?? "";
        payload = { ids: ids ? ids.split(",") : [] };
      } else if (method === "PATCH") {
        const json = (body ?? {}) as { quantity?: string; unitPrice?: string; discountPercent?: string };
        payload = {
          quantity: opts?.patch?.quantity ?? json.quantity,
          unitPrice: opts?.patch?.unitPrice ?? json.unitPrice,
          discountPercent: opts?.patch?.discountPercent ?? json.discountPercent ?? "0",
          ...(opts?.patch?.transactionId ? { transactionId: opts.patch.transactionId } : {}),
        };
      } else if (method === "POST") {
        type Posted = { quantity?: string; unitPrice?: string; discountPercent?: string };
        const save = (json: Posted) => {
          posted += 1;
          return {
            id: `line-new-${posted}`,
            transactionId: `tx-new-${posted}`,
            quantity: json.quantity ?? "1",
            unitPrice: json.unitPrice ?? "5",
            discountPercent: json.discountPercent ?? "0",
          };
        };
        payload = url.endsWith("/lines/batch")
          ? { lines: (body as { lines: Posted[] }).lines.map(save) }
          : save((body ?? {}) as Posted);
      }
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
  return calls;
}

function SaleSaveHarness({
  templateRows,
}: {
  templateRows: React.ComponentProps<typeof SalesLineGrid>["templateRows"];
}) {
  const [bannerError, setBannerError] = useState<string | null>(null);
  return (
    <SalesLineGrid
      items={saleItems}
      customers={saleCustomers}
      buyers={buyers}
      saleDate={TEMPLATE_DATE}
      sequence={1}
      currentBuyer={currentBuyer}
      templateRows={templateRows}
      onCommitted={() => undefined}
      onError={setBannerError}
      bannerError={bannerError}
    />
  );
}

function PurchaseSaveHarness({
  templateRows,
}: {
  templateRows: React.ComponentProps<typeof PurchaseLineGrid>["templateRows"];
}) {
  const [bannerError, setBannerError] = useState<string | null>(null);
  return (
    <PurchaseLineGrid
      items={purchaseItems}
      suppliers={purchaseSuppliers}
      buyers={buyers}
      purchaseDate={TEMPLATE_DATE}
      sequence={1}
      currentBuyer={currentBuyer}
      templateRows={templateRows}
      onCommitted={() => undefined}
      onError={setBannerError}
      bannerError={bannerError}
    />
  );
}

async function clickSave() {
  await act(async () => {
    saveButton().click();
  });
}

function bookOrderPuts(calls: ApiCall[], path: string) {
  return calls.filter((call) => call.method === "PUT" && call.url === path);
}

test("sales Save-all patches an edited saved row and shows the server quantity, price, and discount", async () => {
  const calls = installSaveRunFetch({
    patch: { quantity: "9", unitPrice: "99", discountPercent: "5", transactionId: "tx-moved" },
  });
  try {
    await mount(<SaleSaveHarness templateRows={[savedSaleTemplate()]} />);
    await typeInto(cell(0, 2, "sgrid") as HTMLInputElement, "4");
    await clickSave();
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    });
    expect(calls.filter((call) => call.method === "POST")).toEqual([]);
    expect(calls.find((call) => call.method === "PATCH")).toMatchObject({
      url: "/api/sales/lines/line-1",
      body: { quantity: "4", unitPrice: "10", customerId: "cust-1" },
    });
    expect(gridValue(0, 0, "sgrid")).toBe("Ko Aye");
    expect(gridValue(0, 2, "sgrid")).toBe("9");
    expect(gridValue(0, 4, "sgrid")).toBe("99");
    expect(gridValue(0, 5, "sgrid")).toBe("5");
    expect(host?.querySelector(".status-error")).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

test("purchase Save-all patches an edited saved row and shows the server quantity, price, and discount", async () => {
  const calls = installSaveRunFetch({
    patch: { quantity: "9", unitPrice: "11", discountPercent: "5", transactionId: "tx-moved" },
  });
  try {
    await mount(<PurchaseSaveHarness templateRows={[savedPurchaseTemplate()]} />);
    await typeInto(cell(0, 2, "pgrid") as HTMLInputElement, "4");
    await clickSave();
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    });
    expect(calls.filter((call) => call.method === "POST")).toEqual([]);
    expect(calls.find((call) => call.method === "PATCH")).toMatchObject({
      url: "/api/purchases/lines/line-1",
      body: { quantity: "4", unitPrice: "10", supplierId: "sup-1" },
    });
    expect(gridValue(0, 0, "pgrid")).toBe("Ko Aye");
    expect(gridValue(0, 2, "pgrid")).toBe("9");
    expect(gridValue(0, 4, "pgrid")).toBe("11");
    expect(gridValue(0, 5, "pgrid")).toBe("5");
    expect(host?.querySelector(".status-error")).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

test("sales Save-all keeps a new row that has a saved row below and clears a new last row", async () => {
  const calls = installSaveRunFetch();
  try {
    await mount(
      <SaleSaveHarness
        templateRows={[
          unsavedSaleRow({ quantity: "1" }),
          savedSaleTemplate(),
          unsavedSaleRow({ quantity: "3", unitPrice: "6" }),
        ]}
      />,
    );
    await clickSave();
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.method === "POST" && call.url === "/api/sales/lines/batch")).toHaveLength(1);
    });
    expect(calls.find((call) => call.url === "/api/sales/lines/batch")).toMatchObject({
      body: { lines: [{ quantity: "1" }, { quantity: "3", unitPrice: "6" }] },
    });
    expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    expect(gridValue(0, 1, "sgrid")).toBe("Rice");
    expect(gridValue(0, 2, "sgrid")).toBe("1");
    expect(gridValue(1, 2, "sgrid")).toBe("2");
    expect(gridValue(2, 0, "sgrid")).toBe("");
    expect(gridValue(2, 1, "sgrid")).toBe("");
    expect(gridValue(2, 2, "sgrid")).toBe("");
    expect(gridValue(2, 4, "sgrid")).toBe("");
    await vi.waitFor(() => {
      expect(bookOrderPuts(calls, "/api/sales/book-order")).toHaveLength(1);
    });
    expect(bookOrderPuts(calls, "/api/sales/book-order")[0]).toMatchObject({
      body: { saleDate: TEMPLATE_DATE, sequence: 1, lineIds: ["line-new-1", "line-1", "line-new-2"] },
    });
    const patches = () => calls.filter((call) => call.method === "PATCH").map((call) => call.url);
    // Saving again sends nothing for rows the server already confirmed.
    await clickSave();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(patches()).toEqual(["/api/sales/lines/line-1"]);
    // A changed row is sent again, as an update rather than a second new line.
    await typeInto(cell(0, 2, "sgrid") as HTMLInputElement, "7");
    await clickSave();
    await vi.waitFor(() => {
      expect(patches()).toEqual(["/api/sales/lines/line-1", "/api/sales/lines/line-new-1"]);
    });
    expect(calls.filter((call) => call.method === "POST" && call.url === "/api/sales/lines/batch")).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("purchase Save-all keeps a new row that has a saved row below and clears a new last row", async () => {
  const calls = installSaveRunFetch();
  try {
    await mount(
      <PurchaseSaveHarness
        templateRows={[
          unsavedPurchaseRow({ quantity: "1" }),
          savedPurchaseTemplate(),
          unsavedPurchaseRow({ quantity: "3", unitPrice: "6" }),
        ]}
      />,
    );
    await clickSave();
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.method === "POST" && call.url === "/api/purchases/lines/batch")).toHaveLength(1);
    });
    expect(calls.find((call) => call.url === "/api/purchases/lines/batch")).toMatchObject({
      body: { lines: [{ quantity: "1" }, { quantity: "3", unitPrice: "6" }] },
    });
    expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    expect(gridValue(0, 1, "pgrid")).toBe("Rice");
    expect(gridValue(0, 2, "pgrid")).toBe("1");
    expect(gridValue(1, 2, "pgrid")).toBe("2");
    expect(gridValue(2, 0, "pgrid")).toBe("");
    expect(gridValue(2, 1, "pgrid")).toBe("");
    expect(gridValue(2, 2, "pgrid")).toBe("");
    expect(gridValue(2, 4, "pgrid")).toBe("");
    await vi.waitFor(() => {
      expect(bookOrderPuts(calls, "/api/purchases/book-order")).toHaveLength(1);
    });
    expect(bookOrderPuts(calls, "/api/purchases/book-order")[0]).toMatchObject({
      body: { purchaseDate: TEMPLATE_DATE, sequence: 1, lineIds: ["line-new-1", "line-1", "line-new-2"] },
    });
    const patches = () => calls.filter((call) => call.method === "PATCH").map((call) => call.url);
    // Saving again sends nothing for rows the server already confirmed.
    await clickSave();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(patches()).toEqual(["/api/purchases/lines/line-1"]);
    // A changed row is sent again, as an update rather than a second new line.
    await typeInto(cell(0, 2, "pgrid") as HTMLInputElement, "7");
    await clickSave();
    await vi.waitFor(() => {
      expect(patches()).toEqual(["/api/purchases/lines/line-1", "/api/purchases/lines/line-new-1"]);
    });
    expect(calls.filter((call) => call.method === "POST" && call.url === "/api/purchases/lines/batch")).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("sales Save-all stops after a failing row and shows the exact banner", async () => {
  const calls = installSaveRunFetch({ failPatchId: "line-2" });
  try {
    await mount(
      <SaleSaveHarness
        templateRows={[
          savedSaleTemplate(),
          { ...savedSaleTemplate(), lineId: "line-2", transactionId: "tx-2", quantity: "3" },
          { ...savedSaleTemplate(), lineId: "line-3", transactionId: "tx-3", quantity: "4" },
        ]}
      />,
    );
    await clickSave();
    await vi.waitFor(() => {
      expect(host?.querySelector(".status-error")?.textContent).toBe(SAVE_FAIL_BANNER);
    });
    expect(calls.filter((call) => call.method === "PATCH").map((call) => call.url)).toEqual([
      "/api/sales/lines/line-1",
      "/api/sales/lines/line-2",
    ]);
    expect(host?.textContent).toContain(`မသိမ်းရသေး ${(1).toLocaleString()}`);
    expect(host?.textContent).toContain(`အောင်မြင် ${(1).toLocaleString()}`);
    expect(host?.textContent).toContain(`မအောင်မြင် ${(1).toLocaleString()}`);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("purchase Save-all stops after a failing row and shows the exact banner", async () => {
  const calls = installSaveRunFetch({ failPatchId: "line-2" });
  try {
    await mount(
      <PurchaseSaveHarness
        templateRows={[
          savedPurchaseTemplate(),
          { ...savedPurchaseTemplate(), lineId: "line-2", transactionId: "tx-2", quantity: "3" },
          { ...savedPurchaseTemplate(), lineId: "line-3", transactionId: "tx-3", quantity: "4" },
        ]}
      />,
    );
    await clickSave();
    await vi.waitFor(() => {
      expect(host?.querySelector(".status-error")?.textContent).toBe(SAVE_FAIL_BANNER);
    });
    expect(calls.filter((call) => call.method === "PATCH").map((call) => call.url)).toEqual([
      "/api/purchases/lines/line-1",
      "/api/purchases/lines/line-2",
    ]);
    expect(host?.textContent).toContain(`မသိမ်းရသေး ${(1).toLocaleString()}`);
    expect(host?.textContent).toContain(`အောင်မြင် ${(1).toLocaleString()}`);
    expect(host?.textContent).toContain(`မအောင်မြင် ${(1).toLocaleString()}`);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("sales Save-all flushes book order once after a successful keep", async () => {
  const calls = installSaveRunFetch();
  try {
    await mount(
      <SaleSaveHarness
        templateRows={[unsavedSaleRow({ quantity: "1" }), savedSaleTemplate()]}
      />,
    );
    await clickSave();
    await vi.waitFor(() => {
      expect(bookOrderPuts(calls, "/api/sales/book-order")).toHaveLength(1);
    });
    expect(calls.filter((call) => call.method === "POST" && call.url === "/api/sales/lines")).toHaveLength(1);
    expect(gridValue(0, 2, "sgrid")).toBe("1");
    expect(host?.querySelector(".status-error")).toBeNull();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(bookOrderPuts(calls, "/api/sales/book-order")).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("purchase Save-all flushes book order once after a successful keep", async () => {
  const calls = installSaveRunFetch();
  try {
    await mount(
      <PurchaseSaveHarness
        templateRows={[unsavedPurchaseRow({ quantity: "1" }), savedPurchaseTemplate()]}
      />,
    );
    await clickSave();
    await vi.waitFor(() => {
      expect(bookOrderPuts(calls, "/api/purchases/book-order")).toHaveLength(1);
    });
    expect(calls.filter((call) => call.method === "POST" && call.url === "/api/purchases/lines")).toHaveLength(1);
    expect(gridValue(0, 2, "pgrid")).toBe("1");
    expect(host?.querySelector(".status-error")).toBeNull();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(bookOrderPuts(calls, "/api/purchases/book-order")).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

async function draftSaleTransactionId() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 500));
  });
  const raw = localStorage.getItem("myat_kaung_sale_draft_v1");
  if (!raw) throw new Error("sale draft missing");
  const draft = JSON.parse(raw) as { rows: Array<{ lineId?: string; transactionId?: string }> };
  return draft.rows.find((row) => row.lineId === "line-1")?.transactionId;
}

test("sales Save-all writes the server quantity, price, and discount onto a patched saved row", async () => {
  const calls = installSaveRunFetch({
    patch: { quantity: "5.5", unitPrice: "10", discountPercent: "10" },
  });
  try {
    await mount(<SaleSaveHarness templateRows={[savedSaleTemplate()]} />);
    await typeInto(cell(0, 2, "sgrid") as HTMLInputElement, "5.50");
    await typeInto(cell(0, 5, "sgrid") as HTMLInputElement, "10.00");
    await clickSave();
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    });
    expect(calls.filter((call) => call.method === "POST")).toEqual([]);
    expect(calls.find((call) => call.method === "PATCH")).toMatchObject({
      url: "/api/sales/lines/line-1",
      body: { quantity: "5.50", unitPrice: "10", discountPercent: "10.00", customerId: "cust-1" },
    });
    await vi.waitFor(() => {
      expect(gridValue(0, 2, "sgrid")).toBe("5.5");
    });
    expect(gridValue(0, 0, "sgrid")).toBe("Ko Aye");
    expect(gridValue(0, 4, "sgrid")).toBe("10");
    expect(gridValue(0, 5, "sgrid")).toBe("10");
    expect(await draftSaleTransactionId()).toBe("tx-1");
    expect(host?.querySelector(".status-error")).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

test("sales Ctrl+Enter writes the PATCH discountPercent back onto a saved row", async () => {
  const calls: ApiCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      let payload: unknown = {};
      if (url.includes("/present")) payload = { ids: ["line-1"] };
      else if (method === "PATCH") {
        const json = (body ?? {}) as { quantity?: string; unitPrice?: string };
        payload = { quantity: json.quantity, unitPrice: json.unitPrice, discountPercent: "10" };
      }
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
  try {
    await mount(<SaleSaveHarness templateRows={[savedSaleTemplate()]} />);
    await typeInto(cell(0, 5, "sgrid") as HTMLInputElement, "10.00");
    const qty = cell(0, 2, "sgrid");
    await focus(qty);
    await press(qty, { key: "Enter", ctrlKey: true });
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    });
    expect(calls.filter((call) => call.method === "POST")).toEqual([]);
    await vi.waitFor(() => {
      expect(gridValue(0, 5, "sgrid")).toBe("10");
    });
    expect(gridValue(0, 0, "sgrid")).toBe("Ko Aye");
    expect(gridValue(0, 2, "sgrid")).toBe("2");
    expect(gridValue(0, 4, "sgrid")).toBe("10");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("sales Save-all keeps typed quantity, price, and discount when the PATCH omits them", async () => {
  const calls: ApiCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      let payload: unknown = {};
      if (url.includes("/present")) {
        const ids = new URL(url, "http://localhost").searchParams.get("ids") ?? "";
        payload = { ids: ids ? ids.split(",") : [] };
      } else if (method === "PATCH") {
        payload = { transactionId: "tx-1" };
      }
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
  try {
    await mount(<SaleSaveHarness templateRows={[savedSaleTemplate()]} />);
    await typeInto(cell(0, 2, "sgrid") as HTMLInputElement, "5.50");
    await typeInto(cell(0, 4, "sgrid") as HTMLInputElement, "12.50");
    await typeInto(cell(0, 5, "sgrid") as HTMLInputElement, "7.5");
    await clickSave();
    await vi.waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(gridValue(0, 0, "sgrid")).toBe("Ko Aye");
    expect(gridValue(0, 2, "sgrid")).toBe("5.50");
    expect(gridValue(0, 4, "sgrid")).toBe("12.50");
    expect(gridValue(0, 5, "sgrid")).toBe("7.5");
    expect(await draftSaleTransactionId()).toBe("tx-1");
    expect(host?.querySelector(".status-error")).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a written-back saved sales price stays when a later history or last-line response arrives", async () => {
  const calls: ApiCall[] = [];
  const pending: { url: string; resolve: (value: unknown) => void }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      if (url.includes("/last-line") || url.includes("/price-history")) {
        const delayed = await new Promise((resolve) => pending.push({ url, resolve }));
        return new Response(JSON.stringify(delayed), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      let payload: unknown = {};
      if (url.includes("/present")) payload = { ids: ["line-1"] };
      else if (method === "PATCH") {
        payload = { quantity: "5.5", unitPrice: "12.50", discountPercent: "10" };
      }
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
  try {
    await mount(<SaleSaveHarness templateRows={[savedSaleTemplate()]} />);
    await typeInto(cell(0, 2, "sgrid") as HTMLInputElement, "5.50");
    await clickSave();
    await vi.waitFor(() => {
      expect(gridValue(0, 4, "sgrid")).toBe("12.50");
    });
    await pickSaleCustomer("Ko Mg");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const stale = pending.splice(0, pending.length);
    await act(async () => {
      for (const gate of stale) {
        gate.resolve(gate.url.includes("/last-line") ? lastLinePayload(gate.url) : saleHistoryBody(gate.url));
      }
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(gridValue(0, 0, "sgrid")).toBe("Ko Mg");
    expect(gridValue(0, 4, "sgrid")).toBe("12.50");
    expect(gridValue(0, 2, "sgrid")).toBe("5.5");
    expect(calls.some((call) => call.url.includes("/last-line"))).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});
