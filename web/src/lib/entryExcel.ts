import * as XLSX from "xlsx";
import { cellDecimalText } from "./decimalText";

export type BookFileKind = "purchase" | "sale" | "unknown";

export type SaleBookExcelRow = {
  excelRow?: number;
  date: string;
  dateRaw?: string;
  customer: string;
  item: string;
  quantity: string | number | null;
  unit: string;
  unitPrice: string | number | null;
  discountPercent: string | number | null;
  buyer: string;
};

export type PurchaseBookExcelRow = {
  excelRow?: number;
  date: string;
  dateRaw?: string;
  supplier: string;
  item: string;
  quantity: string | number | null;
  unit: string;
  unitPrice: string | number | null;
  discountPercent: string | number | null;
  buyer: string;
};

export type VoucherExcelLine = {
  item: string;
  quantity: string | number;
  unit: string;
  unitPrice: string | number;
  discountPercent: string | number;
};

export type VoucherExcelSheet = {
  date: string;
  party: string;
  invoiceNo: string;
  discountPercent: string;
  buyer: string;
  lines: VoucherExcelLine[];
};

type SaleKey = "date" | "customer" | "item" | "qty" | "unit" | "price" | "discount" | "buyer";
type PurchaseKey = SaleKey | "supplier";
type VoucherKey = "date" | "party" | "invoice" | "discount" | "buyer" | "item" | "qty" | "unit" | "price";

const SALE_ALIASES: Record<string, SaleKey> = {
  date: "date",
  ရက်စွဲ: "date",
  customer: "customer",
  "ဝယ်သူ/ဖောက်သည်": "customer",
  ဝယ်သူ: "customer",
  item: "item",
  အမျိုးအမည်: "item",
  qty: "qty",
  quantity: "qty",
  ဦးရေ: "qty",
  unit: "unit",
  ယူနစ်: "unit",
  price: "price",
  unitprice: "price",
  ယူနစ်ဈေး: "price",
  discount: "discount",
  "နှုတ်%": "discount",
  discountpercent: "discount",
  buyer: "buyer",
  "ရောင်းပေးသူ/ဝယ်ပေးသူ": "buyer",
};

const PURCHASE_ALIASES: Record<string, PurchaseKey> = {
  ...SALE_ALIASES,
  supplier: "supplier",
  ဖြန့်ဖြူးရောင်းချသူ: "supplier",
};

const VOUCHER_ALIASES: Record<string, VoucherKey> = {
  date: "date",
  ရက်စွဲ: "date",
  party: "party",
  "ဝယ်သူ/ဖောက်သည်": "party",
  ဝယ်သူ: "party",
  ဖြန့်ဖြူးရောင်းချသူ: "party",
  invoice: "invoice",
  invoiceno: "invoice",
  ဘောက်ချာနံပါတ်: "invoice",
  ဘောင်ချာနံပါတ်: "invoice",
  discount: "discount",
  "နှုတ်%": "discount",
  buyer: "buyer",
  "ရောင်းပေးသူ/ဝယ်ပေးသူ": "buyer",
  item: "item",
  အမျိုးအမည်: "item",
  qty: "qty",
  quantity: "qty",
  ဦးရေ: "qty",
  unit: "unit",
  ယူနစ်: "unit",
  price: "price",
  unitprice: "price",
  ယူနစ်ဈေး: "price",
};

const SALE_HEADER = ["Date", "ဝယ်သူ/ဖောက်သည်", "အမျိုးအမည်", "ဦးရေ", "ယူနစ်", "ယူနစ်ဈေး", "နှုတ် %", "ရောင်းပေးသူ/ဝယ်ပေးသူ"];
const PURCHASE_HEADER = ["Date", "ဖြန့်ဖြူးရောင်းချသူ", "အမျိုးအမည်", "ဦးရေ", "ယူနစ်", "ယူနစ်ဈေး", "နှုတ် %", "ရောင်းပေးသူ/ဝယ်ပေးသူ"];
const LINE_HEADER = ["အမျိုးအမည်", "ဦးရေ", "ယူနစ်", "ယူနစ်ဈေး", "နှုတ် %"];

function norm(cell: unknown): string {
  return String(cell ?? "").trim().toLowerCase().replace(/\s+/g, "");
}

function cellText(value: unknown): string {
  return String(value ?? "").trim();
}

function formatIso(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function cellDate(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return formatIso(value);
  if (typeof value === "number" && value > 20000 && value < 80000) {
    const utc = new Date(Math.round((value - 25569) * 86400 * 1000));
    if (!Number.isNaN(utc.getTime())) return utc.toISOString().slice(0, 10);
  }
  const text = cellText(value);
  const ymd = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymd) return `${ymd[1]}-${ymd[2].padStart(2, "0")}-${ymd[3].padStart(2, "0")}`;
  const dmy = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  return "";
}

function readBook(data: ArrayBuffer) {
  const bytes = new Uint8Array(data);
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf;
  if (isZip || isOle) return XLSX.read(data, { type: "array", cellDates: true });
  return XLSX.read(new TextDecoder("utf-8").decode(bytes), { type: "string" });
}

function sheetRows(data: ArrayBuffer): (string | number | Date)[][] {
  const book = readBook(data);
  const sheetName = book.SheetNames[0];
  const sheet = sheetName ? book.Sheets[sheetName] : undefined;
  if (!sheet) return [];
  return XLSX.utils.sheet_to_json<(string | number | Date)[]>(sheet, { header: 1, defval: "", raw: true });
}

export function bookFileKindFromHeader(row: (string | number | Date)[]): BookFileKind {
  const columns = columnsOf(row, PURCHASE_ALIASES);
  if (columns.has("supplier")) return "purchase";
  if (columns.has("customer")) return "sale";
  return "unknown";
}

function columnsOf<K extends string>(row: (string | number | Date)[], aliases: Record<string, K>): Map<K, number> {
  const columns = new Map<K, number>();
  row.forEach((cell, index) => {
    const key = aliases[norm(cell)];
    if (key && !columns.has(key)) columns.set(key, index);
  });
  return columns;
}

function writeBook(rows: (string | number)[][], filename: string, sheetName: string, widths: number[]) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet["!cols"] = widths.map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  XLSX.writeFile(book, filename);
}

function saleBookTable(rows: SaleBookExcelRow[]): (string | number)[][] {
  const table: (string | number)[][] = [SALE_HEADER];
  for (const row of rows) {
    table.push([row.date, row.customer, row.item, row.quantity ?? "", row.unit, row.unitPrice ?? "", row.discountPercent ?? "", row.buyer]);
  }
  if (rows.length === 0) table.push(["", "", "", "", "", "", "", ""]);
  return table;
}

export function saleBookWorkbookBytes(rows: SaleBookExcelRow[]): Uint8Array {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(saleBookTable(rows));
  XLSX.utils.book_append_sheet(book, sheet, "အရောင်း Book");
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

export function downloadSaleBookWorkbook(rows: SaleBookExcelRow[]) {
  writeBook(saleBookTable(rows), "sale-book.xlsx", "အရောင်း Book", [14, 28, 36, 12, 14, 14, 10, 24]);
}

export function downloadPurchaseBookWorkbook(rows: PurchaseBookExcelRow[]) {
  const table: (string | number)[][] = [PURCHASE_HEADER];
  for (const row of rows) {
    table.push([
      row.date,
      row.supplier,
      row.item,
      row.quantity ?? "",
      row.unit,
      row.unitPrice ?? "",
      row.discountPercent ?? "",
      row.buyer,
    ]);
  }
  if (rows.length === 0) table.push(["", "", "", "", "", "", "", ""]);
  writeBook(table, "purchase-book.xlsx", "အဝယ် Book", [14, 28, 36, 12, 14, 14, 10, 24]);
}

export function parseSaleBookWorkbook(data: ArrayBuffer): { rows: SaleBookExcelRow[]; errors: string[]; fileKind: BookFileKind } {
  const table = sheetRows(data).filter((row) => row.some((cell) => cellText(cell) !== ""));
  if (table.length === 0) return { rows: [], errors: ["Excel ထဲမှာ လိုင်းမရှိပါ။"], fileKind: "unknown" };
  const fileKind = bookFileKindFromHeader(table[0] ?? []);
  const columns = columnsOf(table[0] ?? [], SALE_ALIASES);
  if (!columns.has("item")) return { rows: [], errors: ["အမျိုးအမည် ခေါင်းစဉ် မတွေ့ပါ။"], fileKind };
  const body = table.slice(1);
  const rows: SaleBookExcelRow[] = [];
  const errors: string[] = [];
  body.forEach((row, index) => {
    const item = cellText(row[columns.get("item")!]);
    const dateValue = columns.has("date") ? row[columns.get("date")!] : "";
    const date = columns.has("date") ? cellDate(dateValue) : "";
    const customer = columns.has("customer") ? cellText(row[columns.get("customer")!]) : "";
    const quantity = columns.has("qty") ? cellDecimalText(row[columns.get("qty")!]) : null;
    const unit = columns.has("unit") ? cellText(row[columns.get("unit")!]) : "";
    const unitPrice = columns.has("price") ? cellDecimalText(row[columns.get("price")!]) : null;
    const discountPercent = columns.has("discount") ? cellDecimalText(row[columns.get("discount")!]) : null;
    const buyer = columns.has("buyer") ? cellText(row[columns.get("buyer")!]) : "";
    if (!item && !customer && !date && !cellText(dateValue) && quantity == null && !unit && unitPrice == null && discountPercent == null && !buyer) return;
    rows.push({
      excelRow: index + 2,
      date,
      dateRaw: cellText(dateValue),
      customer,
      item,
      quantity,
      unit,
      unitPrice,
      discountPercent,
      buyer,
    });
  });
  if (rows.length === 0 && errors.length === 0) errors.push("Excel ထဲမှာ လိုင်းမရှိပါ။");
  return { rows, errors, fileKind };
}

export function parsePurchaseBookWorkbook(data: ArrayBuffer): {
  rows: PurchaseBookExcelRow[];
  errors: string[];
  fileKind: BookFileKind;
} {
  const table = sheetRows(data).filter((row) => row.some((cell) => cellText(cell) !== ""));
  if (table.length === 0) return { rows: [], errors: ["Excel ထဲမှာ လိုင်းမရှိပါ။"], fileKind: "unknown" };
  const fileKind = bookFileKindFromHeader(table[0] ?? []);
  const columns = columnsOf(table[0] ?? [], PURCHASE_ALIASES);
  if (!columns.has("item")) return { rows: [], errors: ["အမျိုးအမည် ခေါင်းစဉ် မတွေ့ပါ။"], fileKind };
  const body = table.slice(1);
  const rows: PurchaseBookExcelRow[] = [];
  const errors: string[] = [];
  body.forEach((row, index) => {
    const item = cellText(row[columns.get("item")!]);
    const dateValue = columns.has("date") ? row[columns.get("date")!] : "";
    const date = columns.has("date") ? cellDate(dateValue) : "";
    const supplier = columns.has("supplier") ? cellText(row[columns.get("supplier")!]) : "";
    const quantity = columns.has("qty") ? cellDecimalText(row[columns.get("qty")!]) : null;
    const unit = columns.has("unit") ? cellText(row[columns.get("unit")!]) : "";
    const unitPrice = columns.has("price") ? cellDecimalText(row[columns.get("price")!]) : null;
    const discountPercent = columns.has("discount") ? cellDecimalText(row[columns.get("discount")!]) : null;
    const buyer = columns.has("buyer") ? cellText(row[columns.get("buyer")!]) : "";
    if (
      !item &&
      !supplier &&
      !date &&
      !cellText(dateValue) &&
      quantity == null &&
      !unit &&
      unitPrice == null &&
      discountPercent == null &&
      !buyer
    ) {
      return;
    }
    rows.push({
      excelRow: index + 2,
      date,
      dateRaw: cellText(dateValue),
      supplier,
      item,
      quantity,
      unit,
      unitPrice,
      discountPercent,
      buyer,
    });
  });
  if (rows.length === 0 && errors.length === 0) errors.push("Excel ထဲမှာ လိုင်းမရှိပါ။");
  return { rows, errors, fileKind };
}

export function downloadVoucherWorkbook(
  sheet: VoucherExcelSheet,
  filename: string,
  partyLabel: string,
) {
  const table: (string | number)[][] = [
    ["Date", sheet.date],
    [partyLabel, sheet.party],
    ["ဘောက်ချာနံပါတ်", sheet.invoiceNo],
    ["နှုတ် %", sheet.discountPercent],
    ["ရောင်းပေးသူ/ဝယ်ပေးသူ", sheet.buyer],
    [],
    LINE_HEADER,
  ];
  for (const line of sheet.lines) {
    table.push([line.item, line.quantity, line.unit, line.unitPrice, line.discountPercent]);
  }
  if (sheet.lines.length === 0) table.push(["", "", "", "", ""]);
  writeBook(table, filename, "Voucher", [28, 18, 16, 14, 12]);
}

export function parseVoucherWorkbook(data: ArrayBuffer): { sheet: VoucherExcelSheet; errors: string[] } {
  const table = sheetRows(data);
  const blank: VoucherExcelSheet = { date: "", party: "", invoiceNo: "", discountPercent: "", buyer: "", lines: [] };
  if (table.length === 0) return { sheet: blank, errors: ["Excel ထဲမှာ လိုင်းမရှိပါ။"] };
  const lineAt = table.findIndex((row) => columnsOf(row, VOUCHER_ALIASES).has("item"));
  if (lineAt < 0) return { sheet: blank, errors: ["အမျိုးအမည် ခေါင်းစဉ် မတွေ့ပါ။"] };
  const header = { ...blank };
  for (const row of table.slice(0, lineAt)) {
    const key = VOUCHER_ALIASES[norm(row[0])];
    const value = row[1];
    if (key === "date") header.date = cellDate(value);
    if (key === "party") header.party = cellText(value);
    if (key === "invoice") header.invoiceNo = cellText(value);
    if (key === "discount") header.discountPercent = cellText(value);
    if (key === "buyer") header.buyer = cellText(value);
  }
  const columns = columnsOf(table[lineAt] ?? [], VOUCHER_ALIASES);
  const errors: string[] = [];
  table.slice(lineAt + 1).forEach((row) => {
    if (!row.some((cell) => cellText(cell) !== "")) return;
    const item = columns.has("item") ? cellText(row[columns.get("item")!]) : "";
    if (!item) return;
    header.lines.push({
      item,
      quantity: columns.has("qty") ? cellDecimalText(row[columns.get("qty")!]) ?? "" : "",
      unit: columns.has("unit") ? cellText(row[columns.get("unit")!]) : "",
      unitPrice: columns.has("price") ? cellDecimalText(row[columns.get("price")!]) ?? "" : "",
      discountPercent: columns.has("discount") ? cellDecimalText(row[columns.get("discount")!]) ?? "" : "",
    });
  });
  if (header.lines.length === 0) errors.push("Excel ထဲမှာ လိုင်းမရှိပါ။");
  return { sheet: header, errors };
}
