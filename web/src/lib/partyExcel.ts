import * as XLSX from "xlsx";

export type PartyExcelRow = {
  name: string;
  phone: string | null;
  address: string | null;
};

type ColumnKey = "name" | "phone" | "address";

const HEADER_ALIASES: Record<string, ColumnKey> = {
  name: "name",
  အမည်: "name",
  phone: "phone",
  ဖုန်း: "phone",
  address: "address",
  လိပ်စာ: "address",
};

const EXPORT_HEADER = ["အမည်", "ဖုန်း", "လိပ်စာ"];

function headerKey(cell: unknown): ColumnKey | null {
  const text = String(cell ?? "").trim().toLowerCase().replace(/\s+/g, "");
  return HEADER_ALIASES[text] ?? null;
}

function cellText(value: unknown): string {
  return String(value ?? "").trim();
}

function readBook(data: ArrayBuffer) {
  const bytes = new Uint8Array(data);
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf;
  if (isZip || isOle) return XLSX.read(data, { type: "array" });
  return XLSX.read(new TextDecoder("utf-8").decode(bytes), { type: "string" });
}

export function parsePartyWorkbook(data: ArrayBuffer): { rows: PartyExcelRow[]; errors: string[] } {
  const book = readBook(data);
  const sheetName = book.SheetNames[0];
  const sheet = sheetName ? book.Sheets[sheetName] : undefined;
  if (!sheet) return { rows: [], errors: ["Excel ထဲမှာ စာရွက်မရှိပါ။"] };
  const table = XLSX.utils.sheet_to_json<(string | number)[]>(sheet, { header: 1, defval: "", raw: true });
  const filled = table.filter((row) => row.some((cell) => cellText(cell) !== ""));
  if (filled.length === 0) return { rows: [], errors: ["Excel ထဲမှာ အမည်မရှိပါ။"] };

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
  const rows: PartyExcelRow[] = [];
  const seen = new Set<string>();
  for (const row of body) {
    const name = cellText(row[nameCol]);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const phone = columns.has("phone") ? cellText(row[columns.get("phone")!]) : "";
    const address = columns.has("address") ? cellText(row[columns.get("address")!]) : "";
    rows.push({ name, phone: phone || null, address: address || null });
  }
  if (rows.length === 0) return { rows: [], errors: ["Excel ထဲမှာ အမည်မရှိပါ။"] };
  return { rows, errors: [] };
}

export function downloadPartyWorkbook(
  rows: { name: string; phone?: string | null; address?: string | null }[],
  filename: string,
  sheetName: string,
) {
  const table: (string | number)[][] = [EXPORT_HEADER];
  for (const row of rows) {
    table.push([row.name, row.phone ?? "", row.address ?? ""]);
  }
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(table);
  sheet["!cols"] = [{ wch: 36 }, { wch: 18 }, { wch: 42 }];
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  XLSX.writeFile(book, filename);
}
