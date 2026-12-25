import * as XLSX from "xlsx";

export type ItemExcelUnit = {
  label: string;
  quantityInBase: number;
  purchasePrice: number;
  salePrice: number;
};

export type ItemExcelItem = {
  name: string;
  code: string | null;
  units: ItemExcelUnit[];
};

type ColumnKey = "name" | "code" | "unit" | "qty" | "buy" | "sale";

const HEADER_ALIASES: Record<string, ColumnKey> = {
  item: "name",
  name: "name",
  အမျိုးအမည်: "name",
  အမည်: "name",
  code: "code",
  ကုဒ်: "code",
  unit: "unit",
  ယူနစ်: "unit",
  qty: "qty",
  quantity: "qty",
  အခြေခံဦးရေ: "qty",
  purchase: "buy",
  purchaseprice: "buy",
  ဝယ်ဈေး: "buy",
  sale: "sale",
  saleprice: "sale",
  ရောင်းဈေး: "sale",
};

const EXPORT_HEADER = ["Item", "ကုဒ်", "ယူနစ်", "အခြေခံဦးရေ", "ဝယ်ဈေး", "ရောင်းဈေး"];

function headerKey(cell: unknown): ColumnKey | null {
  const text = String(cell ?? "").trim().toLowerCase().replace(/\s+/g, "");
  return HEADER_ALIASES[text] ?? null;
}

function cellText(value: unknown): string {
  return String(value ?? "").trim();
}

function cellNumber(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const n = Number(cellText(value).replace(/,/g, ""));
  return Number.isFinite(n) ? n : fallback;
}

function readBook(data: ArrayBuffer) {
  const bytes = new Uint8Array(data);
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf;
  if (isZip || isOle) return XLSX.read(data, { type: "array" });
  return XLSX.read(new TextDecoder("utf-8").decode(bytes), { type: "string" });
}

export function parseItemWorkbook(data: ArrayBuffer): { items: ItemExcelItem[]; errors: string[] } {
  const book = readBook(data);
  const sheetName = book.SheetNames[0];
  const sheet = sheetName ? book.Sheets[sheetName] : undefined;
  if (!sheet) return { items: [], errors: ["Excel ထဲမှာ စာရွက်မရှိပါ။"] };
  const rows = XLSX.utils.sheet_to_json<(string | number)[]>(sheet, { header: 1, defval: "", raw: true });
  const filled = rows.filter((row) => row.some((cell) => cellText(cell) !== ""));
  if (filled.length === 0) return { items: [], errors: ["Excel ထဲမှာ အမည်မရှိပါ။"] };

  const first = filled[0] ?? [];
  const columns = new Map<ColumnKey, number>();
  first.forEach((cell, index) => {
    const key = headerKey(cell);
    if (key && !columns.has(key)) columns.set(key, index);
  });
  const hasHeader = columns.has("name");
  const body = hasHeader ? filled.slice(1) : filled;
  if (!hasHeader) columns.set("name", 0);

  const nameCol = columns.get("name") ?? 0;
  const grouped = new Map<string, ItemExcelItem>();
  const errors: string[] = [];

  for (const row of body) {
    const name = cellText(row[nameCol]);
    if (!name) continue;
    const code = columns.has("code") ? cellText(row[columns.get("code")!]) : "";
    const hasUnitColumn = columns.has("unit") || columns.has("qty") || columns.has("buy") || columns.has("sale");
    const label = columns.has("unit") ? cellText(row[columns.get("unit")!]) || "Unit" : "Unit";
    const quantityInBase = columns.has("qty") ? cellNumber(row[columns.get("qty")!], 1) : 1;
    const purchasePrice = columns.has("buy") ? cellNumber(row[columns.get("buy")!], 0) : 0;
    const salePrice = columns.has("sale") ? cellNumber(row[columns.get("sale")!], 0) : 0;
    const unit: ItemExcelUnit = {
      label: hasUnitColumn ? label : "Unit",
      quantityInBase: quantityInBase > 0 ? quantityInBase : 1,
      purchasePrice: purchasePrice >= 0 ? purchasePrice : 0,
      salePrice: salePrice >= 0 ? salePrice : 0,
    };
    const current = grouped.get(name) ?? { name, code: code || null, units: [] };
    if (!current.code && code) current.code = code;
    if (!current.units.some((existing) => existing.label === unit.label && existing.quantityInBase === unit.quantityInBase)) {
      current.units.push(unit);
    }
    grouped.set(name, current);
  }

  const items: ItemExcelItem[] = [...grouped.values()];
  if (items.length === 0 && errors.length === 0) errors.push("Excel ထဲမှာ အမည်မရှိပါ။");
  return { items, errors };
}

export function downloadItemsWorkbook(
  items: {
    name: string;
    code: string | null;
    units: { label: string; quantityInBase: string | number; purchasePrice: string | number; salePrice: string | number }[];
  }[],
) {
  const rows: (string | number)[][] = [EXPORT_HEADER];
  for (const item of items) {
    const units = item.units.length
      ? item.units
      : [{ label: "Unit", quantityInBase: 1, purchasePrice: 0, salePrice: 0 }];
    for (const unit of units) {
      rows.push([
        item.name,
        item.code ?? "",
        unit.label,
        Number(unit.quantityInBase),
        Number(unit.purchasePrice),
        Number(unit.salePrice),
      ]);
    }
  }
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet["!cols"] = [{ wch: 42 }, { wch: 16 }, { wch: 14 }, { wch: 16 }, { wch: 12 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(book, sheet, "Items");
  XLSX.writeFile(book, "items.xlsx");
}
