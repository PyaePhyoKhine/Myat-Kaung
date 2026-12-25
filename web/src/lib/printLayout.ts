export const PRINT_COLUMN_KEYS = ["item", "qty", "unit", "price", "amount"] as const;
export type PrintColumnKey = (typeof PRINT_COLUMN_KEYS)[number];
export type PrintAlign = "left" | "center" | "right";

export const PAPER_SIZES = [
  { id: "A4", label: "A4", css: "A4 portrait", widthMm: 210, heightMm: 297, marginMm: 10, roll: false },
  { id: "A5", label: "A5", css: "A5 portrait", widthMm: 148, heightMm: 210, marginMm: 10, roll: false },
  { id: "Legal", label: "Legal", css: "legal portrait", widthMm: 216, heightMm: 356, marginMm: 10, roll: false },
  { id: "Letter", label: "Letter", css: "letter portrait", widthMm: 216, heightMm: 279, marginMm: 10, roll: false },
  { id: "Thermal80", label: "Thermal 80mm", css: "80mm auto", widthMm: 80, heightMm: 0, marginMm: 2, roll: true },
  { id: "Thermal57", label: "Thermal 57mm", css: "57mm auto", widthMm: 57, heightMm: 0, marginMm: 2, roll: true },
] as const;

export type PaperSize = (typeof PAPER_SIZES)[number]["id"];

export function paperSpec(size: string | null | undefined) {
  return PAPER_SIZES.find((paper) => paper.id === size) ?? PAPER_SIZES.find((paper) => paper.id === "A5")!;
}

export type PrintColumn = {
  key: PrintColumnKey;
  label: string;
  align: PrintAlign;
  width: number;
};

export type PrintLayout = {
  shopName: string;
  title: string;
  contact: string;
  contact2: string;
  footer: string;
  fontSizePt: number;
  headerFontSizePt: number;
  rowSpacingPt: number;
  paperSize: PaperSize;
  columns: PrintColumn[];
};

export const PRINT_COLUMN_LABELS: Record<PrintColumnKey, string> = {
  item: "အမျိုးအမည်",
  unit: "ယူနစ်",
  qty: "ဦးရေ",
  price: "ဈေး",
  amount: "ကျသင့်ငွေ",
};

export const DEFAULT_PRINT_LAYOUT: PrintLayout = {
  shopName: "မြတ်ကောင်း",
  title: "အရောင်းဘောက်ချာ",
  contact: "",
  contact2: "",
  footer: "ကျေးဇူးတင်ပါသည်",
  fontSizePt: 12,
  headerFontSizePt: 12,
  rowSpacingPt: 3,
  paperSize: "A5",
  columns: [
    { key: "item", label: "အမျိုးအမည်", align: "left", width: 34 },
    { key: "qty", label: "ဦးရေ", align: "right", width: 16 },
    { key: "unit", label: "ယူနစ်", align: "left", width: 16 },
    { key: "price", label: "ဈေး", align: "right", width: 16 },
    { key: "amount", label: "ကျသင့်ငွေ", align: "right", width: 18 },
  ],
};

export function normalizePrintLayout(raw: Partial<PrintLayout> | null | undefined): PrintLayout {
  const columns = PRINT_COLUMN_KEYS.map((key) => {
    const found = raw?.columns?.find((c) => c.key === key);
    const fallback = DEFAULT_PRINT_LAYOUT.columns.find((c) => c.key === key)!;
    const width = Number(found?.width);
    const align = found?.align;
    const customLabel = typeof found?.label === "string" ? found.label.trim().slice(0, 40) : "";
    const label = customLabel || fallback.label;
    return {
      key,
      label,
      align: align === "left" || align === "center" || align === "right" ? align : fallback.align,
      width: Number.isFinite(width) ? Math.min(80, Math.max(4, width)) : fallback.width,
    };
  });
  const font = Number(raw?.fontSizePt);
  const headerFont = Number(raw?.headerFontSizePt);
  const row = Number(raw?.rowSpacingPt);
  const fontSizePt = Number.isFinite(font) ? Math.min(28, Math.max(8, font)) : DEFAULT_PRINT_LAYOUT.fontSizePt;
  return {
    shopName: raw?.shopName?.trim() || DEFAULT_PRINT_LAYOUT.shopName,
    title: raw?.title?.trim() || DEFAULT_PRINT_LAYOUT.title,
    contact: (raw?.contact ?? "").trim().slice(0, 160),
    contact2: (raw?.contact2 ?? "").trim().slice(0, 160),
    footer: raw?.footer ?? DEFAULT_PRINT_LAYOUT.footer,
    fontSizePt,
    headerFontSizePt: Number.isFinite(headerFont)
      ? Math.min(28, Math.max(6, headerFont))
      : Math.min(28, Math.max(6, fontSizePt)),
    rowSpacingPt: Number.isFinite(row) ? Math.min(20, Math.max(0, row)) : DEFAULT_PRINT_LAYOUT.rowSpacingPt,
    paperSize: paperSpec(raw?.paperSize).id,
    columns,
  };
}
