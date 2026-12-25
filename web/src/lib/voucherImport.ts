import type { VoucherExcelSheet } from "./entryExcel";
import { compareDecimal, isNonNegativeDecimal, isPositiveDecimal, lineAmountNumber } from "./decimalText";

export type VoucherImportKind = "sale" | "purchase";

export type VoucherImportParty = { id: string; name: string; code?: string };
export type VoucherImportUnit = { id: string; label: string; quantityInBase?: string | number | null };
export type VoucherImportItem = { id: string; name: string; code?: string; units: VoucherImportUnit[] };

export type VoucherImportContext = {
  kind: VoucherImportKind;
  items: VoucherImportItem[];
  parties: VoucherImportParty[];
  buyers: VoucherImportParty[];
  displayLabel: (row: { name: string; code?: string }) => string;
  unitChoiceLabel: (unit: VoucherImportUnit, siblings: VoucherImportUnit[]) => string;
};

export type VoucherPartyStatus = "matched" | "similar" | "new" | "none";

export type VoucherPartyResolution = {
  raw: string;
  status: VoucherPartyStatus;
  matchedId?: string;
  candidates: { id: string; label: string }[];
};

export type VoucherBuyerResolution = {
  raw: string;
  status: "matched" | "notFound" | "none";
  matchedId?: string;
};

export type VoucherImportLevel = "ok" | "warning" | "error";

export type VoucherImportLine = {
  /** 1-based index in the parsed line list. The workbook parser does not keep the spreadsheet row. */
  excelRow: number;
  itemRaw: string;
  itemId?: string;
  unitRaw: string;
  unitId?: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  amount: number;
  level: VoucherImportLevel;
  messages: string[];
  include: boolean;
};

export type VoucherImportResolved = {
  header: {
    date: string;
    invoiceNo: string;
    discountPercent: string;
    party: VoucherPartyResolution;
    buyer: VoucherBuyerResolution;
  };
  lines: VoucherImportLine[];
  counts: { total: number; ok: number; warnings: number; errors: number };
  problems: string[];
};

export type VoucherImportConfirm = {
  mode: "append" | "replace";
  header: { date: string; invoiceNo: string; discountPercent: string };
  party: { action: "keep" } | { action: "select"; id: string } | { action: "create"; name: string };
  buyerId: string | null;
  lines: VoucherImportLine[];
  problems: string[];
};

export type VoucherImportDecision = { action: "cancel" } | ({ action: "confirm" } & VoucherImportConfirm);

export type VoucherApplyResult<Row> =
  | {
      changed: false;
      ensureParty: null;
      date: null;
      invoiceNo: null;
      discountPercent: null;
      partyId: null;
      buyerId: null;
      rows: null;
      importedKeys: [];
      problems: [];
    }
  | {
      changed: true;
      ensureParty: { kind: "suppliers" | "customers"; name: string } | null;
      date: string | null;
      invoiceNo: string | null;
      discountPercent: string | null;
      partyId: string | null;
      buyerId: string | null;
      rows: Row[];
      importedKeys: string[];
      problems: string[];
    };

const MIN_ROWS = 5;
const QTY_SCALE = 6;
const QTY_DIGITS = 12;

export function voucherPartyLabel(kind: VoucherImportKind): string {
  return kind === "purchase" ? "ဖြန့်ဖြူးရောင်းချသူ" : "ဝယ်သူ/ဖောက်သည်";
}

function textOf(value: string | number | null | undefined): string {
  return String(value ?? "").trim();
}

function fold(value: string): string {
  return value.trim().toLowerCase();
}

function quantityProblem(raw: string): string | null {
  const text = raw.trim();
  if (!text) return "အရေအတွက် မမှန်ပါ";
  if (!isNonNegativeDecimal(text)) {
    const plain = text.replace(/,/g, "");
    const unsigned = plain.startsWith("-") ? plain.slice(1) : "";
    if (unsigned && isNonNegativeDecimal(unsigned)) return "အရေအတွက် 0 ထက်ကြီးရပါမယ်။";
    return "အရေအတွက် မမှန်ပါ";
  }
  if (!isPositiveDecimal(text)) return "အရေအတွက် 0 ထက်ကြီးရပါမယ်။";
  const plain = text.replace(/,/g, "");
  const [whole, frac = ""] = plain.split(".");
  if (frac.length > QTY_SCALE) return "အရေအတွက်သည် ဒသမ ၆ လုံးထက် မပိုရ";
  if (whole.length > QTY_DIGITS) return "အရေအတွက်သည် ခွင့်ပြုအကန့်အသတ်ထက် ကြီးနေသည်";
  return null;
}

function priceProblem(raw: string): string | null {
  if (!raw.trim() || !isNonNegativeDecimal(raw)) return "ယူနစ်ဈေး မမှန်ပါ။";
  return null;
}

function discountProblem(raw: string): string | null {
  if (!raw.trim()) return null;
  if (!isNonNegativeDecimal(raw) || compareDecimal(raw, "100") === 1) return "နှုတ် % ကို 0 မှ 100 အတွင်း ဖြည့်ပါ။";
  return null;
}

function storedDecimal(raw: string, invalid: boolean, blank = ""): string {
  if (invalid) return raw.trim();
  const text = raw.trim().replace(/,/g, "");
  return text || blank;
}

function findItem(items: VoucherImportItem[], raw: string, displayLabel: VoucherImportContext["displayLabel"]) {
  const q = fold(raw);
  if (!q) return undefined;
  return items.find((item) => {
    const code = fold(item.code ?? "");
    return fold(item.name) === q || fold(displayLabel(item)) === q || (code !== "" && code === q);
  });
}

function resolveParty(parties: VoucherImportParty[], raw: string, displayLabel: VoucherImportContext["displayLabel"]): VoucherPartyResolution {
  const trimmed = raw.trim();
  const q = trimmed.toLowerCase();
  if (!q) return { raw: "", status: "none", candidates: [] };
  const exact = parties.find(
    (party) => fold(party.name) === q || fold(displayLabel(party)) === q,
  );
  if (exact) {
    return {
      raw: trimmed,
      status: "matched",
      matchedId: exact.id,
      candidates: [{ id: exact.id, label: displayLabel(exact) }],
    };
  }
  const similar = parties.filter(
    (party) => party.name.toLowerCase().includes(q) || displayLabel(party).toLowerCase().includes(q),
  );
  if (similar.length > 0) {
    return {
      raw: trimmed,
      status: "similar",
      candidates: similar.map((party) => ({ id: party.id, label: displayLabel(party) })),
    };
  }
  return { raw: trimmed, status: "new", candidates: [] };
}

function resolveBuyer(buyers: VoucherImportParty[], raw: string): VoucherBuyerResolution {
  const trimmed = raw.trim();
  if (!trimmed) return { raw: "", status: "none" };
  const q = trimmed.toLowerCase();
  const found = buyers.find((buyer) => fold(buyer.name) === q);
  if (found) return { raw: trimmed, status: "matched", matchedId: found.id };
  return { raw: trimmed, status: "notFound" };
}

function present(value: string): string | null {
  const text = value.trim();
  return text ? text : null;
}

export function resolveVoucherImport(
  parsed: { sheet: VoucherExcelSheet; errors: string[] },
  ctx: VoucherImportContext,
): VoucherImportResolved {
  const header = {
    date: textOf(parsed.sheet.date),
    invoiceNo: textOf(parsed.sheet.invoiceNo),
    discountPercent: textOf(parsed.sheet.discountPercent),
    party: resolveParty(ctx.parties, textOf(parsed.sheet.party), ctx.displayLabel),
    buyer: resolveBuyer(ctx.buyers, textOf(parsed.sheet.buyer)),
  };

  const lines = parsed.sheet.lines.map((line, index): VoucherImportLine => {
    const itemRaw = textOf(line.item);
    const unitRaw = textOf(line.unit);
    const quantityText = textOf(line.quantity);
    const priceText = textOf(line.unitPrice);
    const discountText = textOf(line.discountPercent);
    const errors: string[] = [];
    const warnings: string[] = [];

    const item = findItem(ctx.items, itemRaw, ctx.displayLabel);
    let itemId: string | undefined;
    let unitId: string | undefined;
    if (!item) {
      errors.push("ကုန်ပစ္စည်း မတွေ့ပါ။");
    } else {
      itemId = item.id;
      const wanted = unitRaw.toLowerCase();
      const unit = wanted
        ? item.units.find(
            (choice) =>
              choice.label.trim().toLowerCase() === wanted ||
              ctx.unitChoiceLabel(choice, item.units).trim().toLowerCase() === wanted,
          )
        : undefined;
      if (unit) unitId = unit.id;
      else if (item.units[0]) {
        unitId = item.units[0].id;
        warnings.push("ယူနစ် မတွေ့၍ ပထမယူနစ် သုံးထားသည်။");
      } else errors.push("ယူနစ် မတွေ့ပါ။");
    }

    const qtyMessage = quantityProblem(quantityText);
    if (qtyMessage) errors.push(qtyMessage);
    const priceMessage = priceProblem(priceText);
    if (priceMessage) errors.push(priceMessage);
    const discountMessage = discountProblem(discountText);
    if (discountMessage) errors.push(discountMessage);

    const quantity = storedDecimal(quantityText, Boolean(qtyMessage));
    const unitPrice = storedDecimal(priceText, Boolean(priceMessage));
    const discountPercent = storedDecimal(discountText, Boolean(discountMessage), "0");
    const level: VoucherImportLevel = errors.length > 0 ? "error" : warnings.length > 0 ? "warning" : "ok";
    return {
      excelRow: index + 1,
      itemRaw,
      itemId,
      unitRaw,
      unitId,
      quantity,
      unitPrice,
      discountPercent,
      amount: lineAmountNumber(quantity || "0", unitPrice || "0", discountPercent || "0") ?? 0,
      level,
      messages: [...errors, ...warnings],
      include: errors.length === 0,
    };
  });

  const problems = [...parsed.errors];
  for (const line of lines) {
    if (line.level !== "error") continue;
    for (const message of line.messages) problems.push(line.itemRaw ? `${line.itemRaw}: ${message}` : message);
  }

  return {
    header,
    lines,
    counts: {
      total: lines.length,
      ok: lines.filter((line) => line.level === "ok").length,
      warnings: lines.filter((line) => line.level === "warning").length,
      errors: lines.filter((line) => line.level === "error").length,
    },
    problems,
  };
}

function unchanged<Row>(): VoucherApplyResult<Row> {
  return {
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
  };
}

/** Cancel returns an empty plan: no party create, no header, no rows. Confirm builds the next grid. */
export function applyVoucherImport<Row>(input: {
  decision: VoucherImportDecision;
  kind: VoucherImportKind;
  existingRows: Row[];
  isOccupied: (row: Row) => boolean;
  getKey: (row: Row) => string;
  createRow: (line: VoucherImportLine) => Row;
  emptyRow: () => Row;
}): VoucherApplyResult<Row> {
  if (input.decision.action === "cancel") return unchanged();
  const decision = input.decision;
  const imported = decision.lines
    .filter((line) => line.include && line.level !== "error")
    .map((line) => input.createRow(line));
  const kept = decision.mode === "append" ? input.existingRows.filter((row) => input.isOccupied(row)) : [];
  const combined = [...kept, ...imported];
  const pad = Math.max(0, MIN_ROWS - combined.length);
  const rows = [...combined, ...Array.from({ length: pad }, () => input.emptyRow())];
  const create = decision.party.action === "create" ? decision.party.name.trim() : "";
  return {
    changed: true,
    ensureParty: create ? { kind: input.kind === "purchase" ? "suppliers" : "customers", name: create } : null,
    date: present(decision.header.date),
    invoiceNo: present(decision.header.invoiceNo),
    discountPercent: present(decision.header.discountPercent),
    partyId: decision.party.action === "select" ? decision.party.id : null,
    buyerId: decision.buyerId,
    rows,
    importedKeys: imported.map((row) => input.getKey(row)),
    problems: decision.problems,
  };
}
