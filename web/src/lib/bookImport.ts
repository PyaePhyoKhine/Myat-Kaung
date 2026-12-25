import type { BookFileKind } from "./entryExcel";
import { canonDecimal, compareDecimal, isNonNegativeDecimal, isPositiveDecimal, lineAmountNumber } from "./decimalText";
import { unitChoiceLabel } from "./labels";

export type BookKind = "purchase" | "sale";

export type ImportIssue = { level: "error" | "warning"; message: string };

export type ImportParty = { id: string; name: string; code?: string };
export type ImportUnit = { id: string; label: string; quantityInBase?: string | number | null };
export type ImportItem = { id: string; name: string; code?: string; units: ImportUnit[] };

export type ImportVoucherHit = {
  partyId: string;
  date: string;
  sequence: number;
  entrySource: string;
};

export type ImportCatalog = {
  kind: BookKind;
  items: ImportItem[];
  parties: ImportParty[];
  buyers: ImportParty[];
  currentBuyer: { id: string; name: string } | null;
  sequence: number;
  vouchers: ImportVoucherHit[];
  maxRows: number;
};

export type ParsedBookLine = {
  excelRow: number;
  date: string;
  dateRaw: string;
  party: string;
  item: string;
  quantity: string | null;
  unit: string;
  unitPrice: string | null;
  discountPercent: string | null;
  buyer: string;
  forcedItemId?: string;
  forcedUnitId?: string;
};

export type ImportPreviewLine = {
  excelRow: number;
  date: string;
  party: string;
  partyId: string;
  partyIsNew: boolean;
  item: string;
  itemId: string;
  forcedItemId: string;
  forcedUnitId: string;
  quantity: string;
  unit: string;
  unitId: string;
  unitChoices: { id: string; label: string; value: string }[];
  unitPrice: string;
  discountPercent: string;
  buyer: string;
  buyerId: string;
  buyerLabel: string;
  amount: number;
  issues: ImportIssue[];
  include: boolean;
  includeTouched: boolean;
  overLimit: boolean;
  duplicate: boolean;
  fingerprint: string;
};

export type ImportPreview = {
  fileError: string | null;
  lines: ImportPreviewLine[];
  overflow: number;
  fileAlreadySaved: boolean;
};

export type SaveRunSummary = {
  attempted: number;
  saved: number;
  failed: number;
  pending: number;
  errors: string[];
  warnings: number;
};

const SAVED_KEY = "myat_kaung_book_import_saved_v1";
const MAX_SAVED_LINES = 8000;
const MAX_SAVED_FILES = 200;

type SavedImportBinding = { lineId: string; fingerprint: string };
type SavedBookImports = { files: string[]; lines: string[]; bindings: SavedImportBinding[] };

function realIsoDate(value: string): boolean {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function norm(value: string): string {
  return value.trim().toLowerCase();
}

function compactName(value: string): string {
  return norm(value).replace(/[\s.\-_,]+/g, "");
}

function displayLabel(row: { name: string; code?: string }): string {
  return row.code?.trim() ? `${row.code} - ${row.name}` : row.name;
}

function hashKey(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function canonNumber(value: string): string {
  return canonDecimal(value);
}

function emptySaved(): SavedBookImports {
  return { files: [], lines: [], bindings: [] };
}

function readSaved(): SavedBookImports {
  if (typeof localStorage === "undefined") return emptySaved();
  try {
    const raw = localStorage.getItem(SAVED_KEY);
    if (!raw) return emptySaved();
    const parsed = JSON.parse(raw) as Partial<SavedBookImports>;
    const bindings = Array.isArray(parsed.bindings)
      ? parsed.bindings.filter(
          (row): row is SavedImportBinding =>
            !!row && typeof row.lineId === "string" && typeof row.fingerprint === "string",
        )
      : [];
    return {
      files: Array.isArray(parsed.files) ? parsed.files.filter((row) => typeof row === "string") : [],
      lines: Array.isArray(parsed.lines) ? parsed.lines.filter((row) => typeof row === "string") : [],
      bindings,
    };
  } catch {
    return emptySaved();
  }
}

function writeSaved(saved: SavedBookImports) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      SAVED_KEY,
      JSON.stringify({
        files: saved.files.slice(-MAX_SAVED_FILES),
        lines: [],
        bindings: saved.bindings.slice(-MAX_SAVED_LINES),
      }),
    );
  } catch {
    // private mode / quota
  }
}

export function wasImportLineSaved(fingerprint: string): boolean {
  if (!fingerprint) return false;
  return readSaved().bindings.some((row) => row.fingerprint === fingerprint);
}

export function rememberSavedImportLine(lineId: string, fingerprint: string) {
  if (!lineId || !fingerprint) return;
  const saved = readSaved();
  saved.bindings = saved.bindings.filter((row) => row.lineId !== lineId);
  saved.bindings.push({ lineId, fingerprint });
  writeSaved(saved);
}

export function forgetSavedImportLines(lineIds: string[]) {
  const drop = new Set(lineIds.filter(Boolean));
  if (drop.size === 0) return;
  const saved = readSaved();
  const bindings = saved.bindings.filter((row) => !drop.has(row.lineId));
  if (bindings.length === saved.bindings.length && saved.lines.length === 0) return;
  writeSaved({ ...saved, bindings });
}

export function acceptedImportExtension(name: string): boolean {
  return /\.(xlsx|xls|csv)$/i.test(name.trim());
}

function partyMatch(parties: ImportParty[], raw: string): ImportParty | undefined {
  const q = norm(raw);
  if (!q) return undefined;
  return (
    parties.find((row) => norm(row.name) === q) ??
    parties.find((row) => norm(displayLabel(row)) === q) ??
    parties.find((row) => norm(row.code ?? "") === q && norm(row.code ?? "") !== "")
  );
}

function similarParty(parties: ImportParty[], raw: string): ImportParty | undefined {
  const q = compactName(raw);
  if (q.length < 2) return undefined;
  return parties.find((row) => {
    const name = compactName(row.name);
    const label = compactName(displayLabel(row));
    if (!name) return false;
    if (name === q || label === q) return true;
    return name.includes(q) || q.includes(name) || label.includes(q) || q.includes(label);
  });
}

function exactItems(items: ImportItem[], raw: string): ImportItem[] {
  const q = norm(raw);
  if (!q) return [];
  const byCode = items.filter((row) => norm(row.code ?? "") === q);
  if (byCode.length > 0) return byCode;
  const byLabel = items.filter((row) => norm(displayLabel(row)) === q);
  if (byLabel.length > 0) return byLabel;
  return items.filter((row) => norm(row.name) === q);
}

function matchUnit(item: ImportItem, raw: string): ImportUnit | undefined {
  const q = norm(raw);
  if (!q) return undefined;
  return item.units.find(
    (unit) => norm(unit.label) === q || norm(unitChoiceLabel(unit, item.units)) === q,
  );
}

function lineAmount(quantity: string, price: string, discount: string): number {
  return lineAmountNumber(quantity, price, discount) ?? 0;
}

function fingerprintOf(
  kind: BookKind,
  line: Pick<ImportPreviewLine, "date" | "party" | "item" | "itemId" | "quantity" | "unit" | "unitId" | "unitPrice" | "discountPercent" | "buyer">,
): string {
  return hashKey(
    [
      kind,
      line.date,
      norm(line.party),
      line.itemId || norm(line.item),
      canonNumber(line.quantity),
      line.unitId || norm(line.unit),
      canonNumber(line.unitPrice),
      canonNumber(line.discountPercent),
      norm(line.buyer),
    ].join("|"),
  );
}

export function assessBookLine(
  raw: ParsedBookLine,
  catalog: ImportCatalog,
  previous?: Pick<ImportPreviewLine, "include" | "includeTouched">,
  overLimit = false,
): ImportPreviewLine {
  const issues: ImportIssue[] = [];
  const partyLabel = catalog.kind === "purchase" ? "ဖြန့်ဖြူးရောင်းချသူ" : "ဝယ်သူ/ဖောက်သည်";
  let partyId = "";
  let partyIsNew = false;
  let itemId = "";
  let unitId = "";
  let unitChoices: { id: string; label: string; value: string }[] = [];
  let buyerId = "";
  let buyerLabel = raw.buyer;

  if (!raw.dateRaw && !raw.date) issues.push({ level: "error", message: "ရက်စွဲ မပါရှိပါ။" });
  else if (!realIsoDate(raw.date)) issues.push({ level: "error", message: "ရက်စွဲပုံစံ မမှန်ပါ။" });

  if (!raw.party.trim()) issues.push({ level: "error", message: `${partyLabel} မပါရှိပါ။` });
  else {
    const party = partyMatch(catalog.parties, raw.party);
    if (party) partyId = party.id;
    else {
      partyIsNew = true;
      const near = similarParty(catalog.parties, raw.party);
      issues.push({
        level: "warning",
        message: near
          ? `${partyLabel} အမည်အသစ်ဖြစ်နေပါသည်။ "${near.name}" နဲ့ စာလုံးပေါင်းကွဲနိုင်ပါတယ်။`
          : `${partyLabel} အမည်အသစ်ဖြစ်နေပါသည်။`,
      });
    }
  }

  const forcedItem = raw.forcedItemId ? catalog.items.find((row) => row.id === raw.forcedItemId) : undefined;
  const matches = forcedItem ? [forcedItem] : exactItems(catalog.items, raw.item);
  if (!forcedItem && !raw.item.trim()) issues.push({ level: "error", message: "ကုန်ပစ္စည်းအမည် မပါရှိပါ။" });
  else if (matches.length === 0) issues.push({ level: "error", message: "ကုန်ပစ္စည်း မတွေ့ပါ။" });
  else if (matches.length > 1) issues.push({ level: "error", message: "ကုန်ပစ္စည်းအမည် တူနေပါတယ်။ ရွေးပါ။" });
  else {
    const item = matches[0]!;
    itemId = item.id;
    unitChoices = item.units.map((unit) => ({
      id: unit.id,
      label: unitChoiceLabel(unit, item.units),
      value: unit.label,
    }));
    const forcedUnit = raw.forcedUnitId ? item.units.find((unit) => unit.id === raw.forcedUnitId) : undefined;
    if (forcedUnit) unitId = forcedUnit.id;
    else if (!raw.unit.trim()) issues.push({ level: "error", message: "ယူနစ် မပါရှိပါ။" });
    else {
      const unit = matchUnit(item, raw.unit);
      if (!unit) issues.push({ level: "error", message: "ယူနစ် မတူညီပါ။" });
      else unitId = unit.id;
    }
  }

  if (raw.quantity == null) issues.push({ level: "error", message: "အရေအတွက် မပါရှိပါ။" });
  else if (!isPositiveDecimal(raw.quantity)) issues.push({ level: "error", message: "အရေအတွက် 0 ထက်ကြီးရပါမယ်။" });

  if (raw.unitPrice == null) issues.push({ level: "warning", message: "ယူနစ်ဈေး မပါရှိပါ။" });
  else if (!isNonNegativeDecimal(raw.unitPrice)) issues.push({ level: "error", message: "ယူနစ်ဈေး မမှန်ပါ။" });
  else if (canonDecimal(raw.unitPrice) === "0") issues.push({ level: "warning", message: "ယူနစ်ဈေး 0 ဖြစ်နေပါသည်။" });

  let discount = "0";
  if (raw.discountPercent == null || raw.discountPercent.trim() === "") discount = "0";
  else if (!isNonNegativeDecimal(raw.discountPercent) || compareDecimal(raw.discountPercent, "100") === 1) {
    discount = raw.discountPercent;
    issues.push({ level: "error", message: "နှုတ် % ကို 0 မှ 100 အတွင်း ဖြည့်ပါ။" });
  } else discount = raw.discountPercent;

  if (raw.buyer.trim()) {
    const q = norm(raw.buyer);
    const exact =
      catalog.buyers.find((row) => norm(row.code ?? "") === q && q !== "") ??
      catalog.buyers.find((row) => norm(row.name) === q) ??
      catalog.buyers.find((row) => norm(displayLabel(row)) === q);
    const fuzzy =
      exact ??
      catalog.buyers.find((row) => norm(row.code ?? "").includes(q) || norm(row.name).includes(q));
    if (!fuzzy) {
      buyerId = catalog.currentBuyer?.id ?? "";
      buyerLabel = catalog.currentBuyer?.name ?? "";
      issues.push({ level: "warning", message: "ရောင်းပေးသူ/ဝယ်ပေးသူ မတွေ့ပါ။ လက်ရှိအကောင့်ကို သုံးပါမည်။" });
    } else {
      buyerId = fuzzy.id;
      buyerLabel = fuzzy.name;
      if (!exact) issues.push({ level: "warning", message: `ရောင်းပေးသူ/ဝယ်ပေးသူ ကို "${fuzzy.name}" နဲ့ တွဲထားပါတယ်။ စစ်ဆေးပါ။` });
    }
  } else if (catalog.currentBuyer) {
    buyerId = catalog.currentBuyer.id;
    buyerLabel = catalog.currentBuyer.name;
  }

  if (
    partyId &&
    realIsoDate(raw.date) &&
    catalog.vouchers.some(
      (hit) =>
        hit.partyId === partyId &&
        hit.date === raw.date &&
        hit.sequence === catalog.sequence &&
        hit.entrySource !== "GRID",
    )
  ) {
    issues.push({
      level: "error",
      message: `ဒီရက်စွဲ၊ ${partyLabel}၊ Sequence ${catalog.sequence} မှာ တစ်ခြားစာရင်းရှိပြီးသားပါ။ Sequence ပြောင်းပါ။`,
    });
  }

  if (overLimit) issues.push({ level: "error", message: `လိုင်း ${catalog.maxRows} ထက်ကျော်လို့ မသွင်းပါ။` });

  const quantity = raw.quantity == null ? "" : String(raw.quantity);
  const unitPrice = raw.unitPrice == null ? "" : String(raw.unitPrice);
  const draft: ImportPreviewLine = {
    excelRow: raw.excelRow,
    date: raw.date || raw.dateRaw,
    party: raw.party,
    partyId,
    partyIsNew,
    item: raw.item,
    itemId,
    forcedItemId: raw.forcedItemId ?? "",
    forcedUnitId: unitId && raw.forcedUnitId ? raw.forcedUnitId : "",
    quantity,
    unit: raw.unit,
    unitId,
    unitChoices,
    unitPrice,
    discountPercent: discount,
    buyer: raw.buyer,
    buyerId,
    buyerLabel,
    amount: lineAmount(quantity, unitPrice, discount),
    issues,
    include: false,
    includeTouched: previous?.includeTouched ?? false,
    overLimit,
    duplicate: false,
    fingerprint: "",
  };
  draft.fingerprint = fingerprintOf(catalog.kind, draft);
  draft.duplicate = wasImportLineSaved(draft.fingerprint);
  if (draft.duplicate) issues.push({ level: "warning", message: "ဒီစာကြောင်းကို အရင်သိမ်းပြီးသားပါ။" });
  const hasError = issues.some((issue) => issue.level === "error");
  if (hasError || overLimit) draft.include = false;
  else if (previous?.includeTouched) draft.include = previous.include;
  else draft.include = !draft.duplicate;
  return draft;
}

export function previewFromParsed(
  kind: BookKind,
  fileKind: BookFileKind,
  parserErrors: string[],
  rows: ParsedBookLine[],
  catalog: ImportCatalog,
): ImportPreview {
  const other = kind === "purchase" ? "sale" : "purchase";
  if (fileKind === other) {
    return {
      fileError:
        kind === "purchase"
          ? "ဒါက အရောင်း Book ဖိုင်ပါ။ အဝယ် Book မှာ တင်လို့မရပါ။"
          : "ဒါက အဝယ် Book ဖိုင်ပါ။ အရောင်း Book မှာ တင်လို့မရပါ။",
      lines: [],
      overflow: 0,
      fileAlreadySaved: false,
    };
  }
  const fileError = parserErrors.find((error) => error.includes("ခေါင်းစဉ်") || error.includes("လိုင်းမရှိ")) ?? null;
  if (fileError) return { fileError, lines: [], overflow: 0, fileAlreadySaved: false };
  const lines = rows.map((row, index) => assessBookLine(row, catalog, undefined, index >= catalog.maxRows));
  const overflow = Math.max(0, lines.length - catalog.maxRows);
  const actionable = lines.filter((line) => !line.overLimit);
  return {
    fileError: null,
    lines,
    overflow,
    fileAlreadySaved: actionable.length > 0 && actionable.every((line) => line.duplicate),
  };
}

export function reassessPreviewLine(line: ImportPreviewLine, catalog: ImportCatalog): ImportPreviewLine {
  const quantity = line.quantity.trim() === "" ? null : line.quantity.trim();
  const unitPrice = line.unitPrice.trim() === "" ? null : line.unitPrice.trim();
  const discount = line.discountPercent.trim() === "" ? null : line.discountPercent.trim();
  return assessBookLine(
    {
      excelRow: line.excelRow,
      date: realIsoDate(line.date) ? line.date : "",
      dateRaw: line.date,
      party: line.party,
      item: line.item,
      quantity,
      unit: line.unit,
      forcedItemId: line.forcedItemId,
      forcedUnitId: line.forcedUnitId,
      unitPrice,
      discountPercent: discount,
      buyer: line.buyer,
    },
    catalog,
    line,
    line.overLimit,
  );
}

export function lineHasError(line: ImportPreviewLine): boolean {
  return line.issues.some((issue) => issue.level === "error");
}

export function lineHasWarning(line: ImportPreviewLine): boolean {
  return line.issues.some((issue) => issue.level === "warning");
}

export function selectedPreviewLines(lines: ImportPreviewLine[]): ImportPreviewLine[] {
  return lines.filter((line) => line.include && !line.overLimit && !lineHasError(line));
}

export function isoDateFromApi(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const text = String(value ?? "");
  const match = text.match(/\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : "";
}
