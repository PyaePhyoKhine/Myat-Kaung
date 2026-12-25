import { expect, test } from "vitest";
import type { VoucherExcelSheet } from "./entryExcel";
import { unitChoiceLabel } from "./labels";
import {
  applyVoucherImport,
  resolveVoucherImport,
  type VoucherImportConfirm,
  type VoucherImportContext,
  type VoucherImportLine,
} from "./voucherImport";

function displayLabel(row: { name: string; code?: string }): string {
  return row.code?.trim() ? `${row.code} - ${row.name}` : row.name;
}

const ctx: VoucherImportContext = {
  kind: "purchase",
  items: [
    {
      id: "rice",
      name: "ဆန်",
      code: "R1",
      units: [
        { id: "u-lone", label: "လုံး", quantityInBase: "1" },
        { id: "u-pha", label: "ဖာ", quantityInBase: "48" },
      ],
    },
    {
      id: "rice-2",
      name: "ဆန်",
      code: "R2",
      units: [{ id: "u2", label: "လုံး", quantityInBase: "1" }],
    },
    {
      id: "oil",
      name: "ဆီ",
      code: "O1",
      units: [{ id: "u-oil", label: "ဗူး", quantityInBase: "1" }],
    },
    {
      id: "rice-en",
      name: "Rice",
      code: "RC",
      units: [{ id: "u-bag", label: "Bag", quantityInBase: "1" }],
    },
  ],
  parties: [
    { id: "p1", name: "ဦးမြတ်", code: "S1" },
    { id: "p2", name: "ဦးမြတ်ကောင်း", code: "S2" },
    { id: "p3", name: "ဒေါ်ခင်" },
  ],
  buyers: [
    { id: "b1", name: "ကိုကို" },
    { id: "b2", name: "Ko Ko" },
  ],
  displayLabel,
  unitChoiceLabel,
};

function parsed(partial: Partial<VoucherExcelSheet>, errors: string[] = []) {
  return {
    sheet: {
      date: "",
      party: "",
      invoiceNo: "",
      discountPercent: "",
      buyer: "",
      lines: [],
      ...partial,
    },
    errors,
  };
}

function line(partial: Partial<VoucherExcelSheet["lines"][number]>) {
  return {
    item: "ဆန်",
    quantity: "1",
    unit: "လုံး",
    unitPrice: "1000",
    discountPercent: "0",
    ...partial,
  };
}

test("matches Burmese names, codes, labels, and keeps the first duplicate", () => {
  const resolved = resolveVoucherImport(
    parsed({
      date: "2024-05-01",
      party: "S1 - ဦးမြတ်",
      invoiceNo: "INV-9",
      discountPercent: "5",
      buyer: "ကိုကို",
      lines: [
        line({ item: "ဆန်", quantity: "2", unitPrice: "1000", discountPercent: "10" }),
        line({ item: "r2", unit: "လုံး" }),
        line({ item: "rc - rice", unit: "bag" }),
      ],
    }),
    ctx,
  );

  expect(resolved.header.date).toBe("2024-05-01");
  expect(resolved.header.invoiceNo).toBe("INV-9");
  expect(resolved.header.discountPercent).toBe("5");
  expect(resolved.header.party).toMatchObject({ status: "matched", matchedId: "p1" });
  expect(resolved.header.buyer).toEqual({ raw: "ကိုကို", status: "matched", matchedId: "b1" });
  expect(resolved.lines[0]).toMatchObject({
    excelRow: 1,
    itemId: "rice",
    unitId: "u-lone",
    quantity: "2",
    amount: 1800,
    level: "ok",
    include: true,
  });
  expect(resolved.lines[1]).toMatchObject({ itemId: "rice-2", level: "ok" });
  expect(resolved.lines[2]).toMatchObject({ itemId: "rice-en", unitId: "u-bag", level: "ok" });
});

test("exact party wins over a longer similar name and nothing is pre-selected for a substring", () => {
  const exact = resolveVoucherImport(parsed({ party: "ဦးမြတ်" }), ctx);
  expect(exact.header.party).toMatchObject({ status: "matched", matchedId: "p1" });
  expect(exact.header.party.candidates.map((row) => row.id)).toEqual(["p1"]);

  const similar = resolveVoucherImport(parsed({ party: "မြတ်" }), ctx);
  expect(similar.header.party.status).toBe("similar");
  expect(similar.header.party.matchedId).toBeUndefined();
  expect(similar.header.party.candidates.map((row) => row.id)).toEqual(["p1", "p2"]);

  const created = resolveVoucherImport(parsed({ party: "ဒေါ်အေး" }), ctx);
  expect(created.header.party).toEqual({ raw: "ဒေါ်အေး", status: "new", candidates: [] });

  const blank = resolveVoucherImport(parsed({ party: "   " }), ctx);
  expect(blank.header.party.status).toBe("none");
});

test("buyer is exact only; a substring is notFound and does not select anyone", () => {
  const missed = resolveVoucherImport(parsed({ buyer: "ကို" }), ctx);
  expect(missed.header.buyer).toEqual({ raw: "ကို", status: "notFound" });
  const folded = resolveVoucherImport(parsed({ buyer: "ko ko" }), ctx);
  expect(folded.header.buyer).toEqual({ raw: "ko ko", status: "matched", matchedId: "b2" });
  const empty = resolveVoucherImport(parsed({ buyer: "" }), ctx);
  expect(empty.header.buyer.status).toBe("none");
});

test("accepts comma numbers and six-decimal quantities, and rejects blanks and bad money", () => {
  const resolved = resolveVoucherImport(
    parsed({
      lines: [
        line({ item: "ဆီ", quantity: "1,500", unit: "ဗူး", unitPrice: "2,000", discountPercent: "0" }),
        line({ quantity: "1.123456", unitPrice: "10" }),
        line({ quantity: "1.1234567" }),
        line({ item: "  ", quantity: "1" }),
        line({ quantity: "" }),
        line({ quantity: "0" }),
        line({ unitPrice: "-1" }),
        line({ discountPercent: "150" }),
        line({ discountPercent: "" }),
        line({ item: "မရှိတဲ့ပစ္စည်း" }),
        line({ item: "ဆီ", unit: "မသိ" }),
        line({ item: "ဆန်", unit: "ဖာ (1 = 48 လုံး)" }),
      ],
    }),
    ctx,
  );

  expect(resolved.lines[0]).toMatchObject({ quantity: "1500", unitPrice: "2000", level: "ok", include: true });
  expect(resolved.lines[1]).toMatchObject({ quantity: "1.123456", level: "ok", include: true });
  expect(resolved.lines[2].level).toBe("error");
  expect(resolved.lines[2].messages).toContain("အရေအတွက်သည် ဒသမ ၆ လုံးထက် မပိုရ");
  expect(resolved.lines[2].include).toBe(false);
  expect(resolved.lines[3]).toMatchObject({ level: "error", include: false, itemId: undefined });
  expect(resolved.lines[3].messages).toContain("ကုန်ပစ္စည်း မတွေ့ပါ။");
  expect(resolved.lines[4].messages).toContain("အရေအတွက် မမှန်ပါ");
  expect(resolved.lines[5].messages).toContain("အရေအတွက် 0 ထက်ကြီးရပါမယ်။");
  expect(resolved.lines[6].messages).toContain("ယူနစ်ဈေး မမှန်ပါ။");
  expect(resolved.lines[7].messages).toContain("နှုတ် % ကို 0 မှ 100 အတွင်း ဖြည့်ပါ။");
  expect(resolved.lines[8]).toMatchObject({ discountPercent: "0", level: "ok" });
  expect(resolved.lines[9]).toMatchObject({ level: "error", include: false });
  expect(resolved.lines[10]).toMatchObject({
    level: "warning",
    include: true,
    unitId: "u-oil",
    messages: ["ယူနစ် မတွေ့၍ ပထမယူနစ် သုံးထားသည်။"],
  });
  expect(resolved.lines[11]).toMatchObject({ unitId: "u-pha", level: "ok" });
  expect(resolved.problems).toContain("မရှိတဲ့ပစ္စည်း: ကုန်ပစ္စည်း မတွေ့ပါ။");
  expect(resolved.problems.some((problem) => problem.includes("ယူနစ် မတွေ့၍"))).toBe(false);
  expect(resolved.counts).toEqual({ total: 12, ok: 4, warnings: 1, errors: 7 });
});

test("empty file keeps the parser error and changes no party", () => {
  const resolved = resolveVoucherImport(parsed({}, ["Excel ထဲမှာ လိုင်းမရှိပါ။"]), ctx);
  expect(resolved.lines).toEqual([]);
  expect(resolved.counts).toEqual({ total: 0, ok: 0, warnings: 0, errors: 0 });
  expect(resolved.problems).toEqual(["Excel ထဲမှာ လိုင်းမရှိပါ။"]);
  expect(resolved.header.party.status).toBe("none");
  expect(resolved.header.buyer.status).toBe("none");
});

function sampleLine(partial: Partial<VoucherImportLine> = {}): VoucherImportLine {
  return {
    excelRow: 1,
    itemRaw: "ဆန်",
    itemId: "rice",
    unitRaw: "လုံး",
    unitId: "u-lone",
    quantity: "2",
    unitPrice: "1000",
    discountPercent: "0",
    amount: 2000,
    level: "ok",
    messages: [],
    include: true,
    ...partial,
  };
}

function confirm(partial: Partial<VoucherImportConfirm> = {}): VoucherImportConfirm {
  return {
    mode: "replace",
    header: { date: "2024-05-01", invoiceNo: "", discountPercent: "5" },
    party: { action: "keep" },
    buyerId: null,
    lines: [sampleLine()],
    problems: ["ဆန်: ကုန်ပစ္စည်း မတွေ့ပါ။"],
    ...partial,
  };
}

type DemoRow = { key: string; itemId: string; quantity: string; unitPrice: string; discountPercent: string };

function occupy(row: DemoRow) {
  return Boolean(row.itemId || row.quantity.trim() || row.unitPrice.trim());
}

test("cancelling performs no ensureParty and sets no header, party, buyer, or rows", () => {
  const plan = applyVoucherImport({
    decision: { action: "cancel" },
    kind: "purchase",
    existingRows: [{ key: "keep", itemId: "rice", quantity: "1", unitPrice: "5", discountPercent: "0" }],
    isOccupied: () => {
      throw new Error("should not read rows");
    },
    getKey: () => {
      throw new Error("should not read keys");
    },
    createRow: () => {
      throw new Error("should not create rows");
    },
    emptyRow: () => {
      throw new Error("should not pad");
    },
  });

  expect(plan).toEqual({
    changed: false,
    ensureParty: null,
    date: null,
    invoiceNo: null,
    discountPercent: null,
    partyId: null,
    buyerId: null,
    rows: null,
    importedKeys: [],
    problems: [],
  });
});

test("confirm builds rows, pads to five, and creates a party only when asked", () => {
  let n = 0;
  const existing: DemoRow[] = [
    { key: "typed", itemId: "oil", quantity: "1", unitPrice: "8", discountPercent: "0" },
    { key: "blank", itemId: "", quantity: "", unitPrice: "", discountPercent: "0" },
  ];
  const appended = applyVoucherImport({
    decision: {
      action: "confirm",
      ...confirm({
        mode: "append",
        party: { action: "create", name: "  ဒေါ်အေး  " },
        buyerId: "b1",
        lines: [sampleLine(), sampleLine({ excelRow: 2, level: "error", include: true, itemId: undefined })],
      }),
    },
    kind: "purchase",
    existingRows: existing,
    isOccupied: occupy,
    getKey: (row) => row.key,
    createRow: (line) => ({
      key: `new-${line.excelRow}`,
      itemId: line.itemId ?? "",
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discountPercent: line.discountPercent,
    }),
    emptyRow: () => ({ key: `pad-${(n += 1)}`, itemId: "", quantity: "", unitPrice: "", discountPercent: "0" }),
  });

  expect(appended.changed).toBe(true);
  if (!appended.changed) return;
  expect(appended.ensureParty).toEqual({ kind: "suppliers", name: "ဒေါ်အေး" });
  expect(appended.date).toBe("2024-05-01");
  expect(appended.invoiceNo).toBeNull();
  expect(appended.discountPercent).toBe("5");
  expect(appended.partyId).toBeNull();
  expect(appended.buyerId).toBe("b1");
  expect(appended.importedKeys).toEqual(["new-1"]);
  expect(appended.rows?.map((row) => row.key)).toEqual(["typed", "new-1", "pad-1", "pad-2", "pad-3"]);

  const replaced = applyVoucherImport({
    decision: { action: "confirm", ...confirm({ mode: "replace", party: { action: "select", id: "p3" } }) },
    kind: "sale",
    existingRows: existing,
    isOccupied: occupy,
    getKey: (row) => row.key,
    createRow: (line) => ({
      key: `new-${line.excelRow}`,
      itemId: line.itemId ?? "",
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discountPercent: line.discountPercent,
    }),
    emptyRow: () => ({ key: `pad-${(n += 1)}`, itemId: "", quantity: "", unitPrice: "", discountPercent: "0" }),
  });
  expect(replaced.changed).toBe(true);
  if (!replaced.changed) return;
  expect(replaced.ensureParty).toBeNull();
  expect(replaced.partyId).toBe("p3");
  expect(replaced.rows?.[0]?.key).toBe("new-1");
  expect(replaced.rows?.some((row) => row.key === "typed")).toBe(false);
  expect(replaced.rows).toHaveLength(5);
  expect(replaced.ensureParty).toBeNull();
});
