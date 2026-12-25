import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { unitChoiceLabel } from "../lib/labels";
import { resolveVoucherImport, type VoucherImportConfirm, type VoucherImportContext } from "../lib/voucherImport";
import { VoucherImportDialog } from "./VoucherImportDialog";

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const ctx: VoucherImportContext = {
  kind: "purchase",
  items: [
    {
      id: "rice",
      name: "ဆန်",
      code: "R1",
      units: [{ id: "u-lone", label: "လုံး", quantityInBase: "1" }],
    },
  ],
  parties: [
    { id: "p1", name: "ဦးမြတ်" },
    { id: "p2", name: "ဦးမြတ်ကောင်း" },
  ],
  buyers: [],
  displayLabel: (row) => row.name,
  unitChoiceLabel,
};

function resolved(party: string, items: string[]) {
  return resolveVoucherImport(
    {
      sheet: {
        date: "2024-05-01",
        party,
        invoiceNo: "INV-1",
        discountPercent: "",
        buyer: "",
        lines: items.map((item) => ({
          item,
          quantity: "1",
          unit: "လုံး",
          unitPrice: "1000",
          discountPercent: "0",
        })),
      },
      errors: [],
    },
    ctx,
  );
}

async function mount(props: {
  party?: string;
  items?: string[];
  hasExistingLines?: number;
  busy?: boolean;
  onConfirm?: (result: VoucherImportConfirm) => void;
  onCancel?: () => void;
}) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <VoucherImportDialog
        kind="purchase"
        fileName="purchase.xlsx"
        resolved={resolved(props.party ?? "", props.items ?? ["ဆန်"])}
        hasExistingLines={props.hasExistingLines ?? 0}
        busy={props.busy}
        onConfirm={props.onConfirm ?? (() => {})}
        onCancel={props.onCancel ?? (() => {})}
      />,
    );
  });
}

function confirmButton() {
  return [...document.querySelectorAll("button")].find((button) => button.textContent?.includes("ဇယားထဲထည့်မည်")) as HTMLButtonElement;
}

function clickLabel(text: string) {
  const label = [...document.querySelectorAll("label")].find((node) => node.textContent?.includes(text));
  label?.querySelector("input")?.click();
}

test("cancel calls onCancel only", async () => {
  let cancelled = 0;
  let confirmed = 0;
  await mount({
    onCancel: () => {
      cancelled += 1;
    },
    onConfirm: () => {
      confirmed += 1;
    },
  });

  await act(async () => {
    [...document.querySelectorAll("button")].find((button) => button.textContent?.includes("ပယ်ဖျက်"))?.click();
  });
  expect(cancelled).toBe(1);
  expect(confirmed).toBe(0);

  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(cancelled).toBe(2);

  const backdrop = document.querySelector(".mk-dialog__backdrop");
  await act(async () => {
    backdrop?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
  expect(cancelled).toBe(3);
  expect(confirmed).toBe(0);
});

test("confirm stays disabled until the new-party checkbox is ticked", async () => {
  const seen: VoucherImportConfirm[] = [];
  await mount({
    party: "ဒေါ်အေး",
    onConfirm: (result) => {
      seen.push(result);
    },
  });

  expect(confirmButton().disabled).toBe(true);
  await act(async () => {
    confirmButton().click();
  });
  expect(seen).toHaveLength(0);

  await act(async () => {
    clickLabel("ဖန်တီးရန် အတည်ပြုသည်");
  });
  expect(confirmButton().disabled).toBe(false);
  await act(async () => {
    confirmButton().click();
  });
  expect(seen).toHaveLength(1);
  expect(seen[0]?.party).toEqual({ action: "create", name: "ဒေါ်အေး" });
});

test("a similar party is not selected until the user picks one", async () => {
  const seen: VoucherImportConfirm[] = [];
  await mount({
    party: "မြတ်",
    onConfirm: (result) => {
      seen.push(result);
    },
  });

  const select = document.querySelector("select");
  expect(select).not.toBeNull();
  expect((select as HTMLSelectElement).value).toBe("");
  expect(select?.querySelector("option")?.textContent).toBe("ဘာမှ မရွေးဘဲ ထားမယ်");
  expect(confirmButton().disabled).toBe(false);
  await act(async () => {
    confirmButton().click();
  });
  expect(seen[0]?.party).toEqual({ action: "keep" });
});

test("error lines cannot be included", async () => {
  await mount({ items: ["ဆန်", "မရှိတဲ့ပစ္စည်း"] });
  const boxes = [...document.querySelectorAll<HTMLInputElement>("input[type='checkbox']")];
  const blocked = boxes.filter((box) => box.disabled);
  expect(blocked.length).toBeGreaterThan(0);
  expect(blocked.every((box) => box.checked === false)).toBe(true);
  expect(confirmButton().textContent).toContain(`ဇယားထဲထည့်မည် (${(1).toLocaleString()})`);
  await act(async () => {
    blocked[0]?.click();
  });
  expect(blocked[0]?.checked).toBe(false);
});

test("replace asks for a second confirmation before applying", async () => {
  const seen: VoucherImportConfirm[] = [];
  await mount({
    hasExistingLines: 2,
    onConfirm: (result) => {
      seen.push(result);
    },
  });

  expect(document.body.textContent).not.toContain("ဆက်လုပ်မလား?");
  await act(async () => {
    clickLabel("အစားထိုးမယ်");
  });
  await act(async () => {
    confirmButton().click();
  });
  expect(seen).toHaveLength(0);
  expect(document.body.textContent).toContain(`မသိမ်းရသေးသော ${(2).toLocaleString()} လိုင်း ပျောက်ပါမည်။ ဆက်လုပ်မလား?`);
  await act(async () => {
    confirmButton().click();
  });
  expect(seen).toHaveLength(1);
  expect(seen[0]?.mode).toBe("replace");
});

test("busy ignores cancel", async () => {
  let cancelled = 0;
  await mount({
    busy: true,
    onCancel: () => {
      cancelled += 1;
    },
  });
  expect(confirmButton().disabled).toBe(true);
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(cancelled).toBe(0);
});
