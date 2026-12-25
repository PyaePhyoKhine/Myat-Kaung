import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { forbidReadOnlyWrites, requireAdmin, requireAuth } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);
router.use(forbidReadOnlyWrites);

const LAYOUT_ID = "sale";

const COLUMN_KEYS = ["item", "qty", "unit", "price", "amount"] as const;
type ColumnKey = (typeof COLUMN_KEYS)[number];

const DEFAULT_LABELS: Record<ColumnKey, string> = {
  item: "အမျိုးအမည်",
  unit: "ယူနစ်",
  qty: "ဦးရေ",
  price: "ဈေး",
  amount: "ကျသင့်ငွေ",
};

const columnSchema = z.object({
  key: z.enum(["item", "unit", "qty", "price", "amount"]),
  align: z.enum(["left", "center", "right"]),
  width: z.number().min(4).max(80),
  label: z.string().trim().max(40).optional(),
});

const PAPER_SIZES = ["A5", "A4", "Letter", "Legal", "Thermal80", "Thermal57"] as const;

const layoutSchema = z.object({
  shopName: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(80),
  contact: z.string().trim().max(160).default(""),
  contact2: z.string().trim().max(160).optional(),
  footer: z.string().trim().max(120),
  fontSizePt: z.number().min(8).max(28),
  headerFontSizePt: z.number().min(6).max(28).optional(),
  rowSpacingPt: z.number().min(0).max(20),
  paperSize: z.enum(PAPER_SIZES).default("A5"),
  columns: z.array(columnSchema).length(5),
});

const DEFAULT_COLUMNS = [
  { key: "item" as const, label: DEFAULT_LABELS.item, align: "left" as const, width: 34 },
  { key: "qty" as const, label: DEFAULT_LABELS.qty, align: "right" as const, width: 16 },
  { key: "unit" as const, label: DEFAULT_LABELS.unit, align: "left" as const, width: 16 },
  { key: "price" as const, label: DEFAULT_LABELS.price, align: "right" as const, width: 16 },
  { key: "amount" as const, label: DEFAULT_LABELS.amount, align: "right" as const, width: 18 },
];

function clampHeaderFont(value: unknown, fallback: number) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(28, Math.max(6, n));
}

function contactLine(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 160) : "";
}

function unpackColumns(value: Prisma.JsonValue, fontSizePt: number) {
  const headerFallback = clampHeaderFont(fontSizePt, 12);
  let headerFontSizePt = headerFallback;
  let contact2 = "";
  let rawList: unknown[] = [];
  if (Array.isArray(value)) {
    rawList = value;
  } else if (value && typeof value === "object") {
    const packed = value as { headerFontSizePt?: unknown; contact2?: unknown; columns?: unknown };
    headerFontSizePt = clampHeaderFont(packed.headerFontSizePt, headerFallback);
    contact2 = contactLine(packed.contact2);
    if (Array.isArray(packed.columns)) rawList = packed.columns;
  }
  const columns = COLUMN_KEYS.map((key) => {
    const found = rawList.find((item) => !!item && typeof item === "object" && (item as { key?: unknown }).key === key) as
      | { align?: unknown; width?: unknown; label?: unknown }
      | undefined;
    const width = Number(found?.width);
    const align = found?.align;
    const fallback = DEFAULT_COLUMNS.find((col) => col.key === key)!;
    return {
      key,
      label: (typeof found?.label === "string" ? found.label.trim().slice(0, 40) : "") || fallback.label,
      align: align === "left" || align === "center" || align === "right" ? align : fallback.align,
      width: Number.isFinite(width) ? Math.min(80, Math.max(4, width)) : fallback.width,
    };
  });
  return { headerFontSizePt, contact2, columns };
}

function packColumns(
  headerFontSizePt: number,
  contact2: string,
  columns: { key: ColumnKey; align: "left" | "center" | "right"; width: number; label?: string }[],
) {
  return {
    headerFontSizePt,
    contact2: contactLine(contact2),
    columns: columns.map((col) => ({
      key: col.key,
      align: col.align,
      width: col.width,
      label: col.label?.trim().slice(0, 40) || DEFAULT_LABELS[col.key],
    })),
  };
}

function toDto(row: {
  shopName: string;
  title: string;
  contact: string;
  footer: string;
  fontSizePt: Prisma.Decimal;
  rowSpacingPt: Prisma.Decimal;
  paperSize: string;
  columns: Prisma.JsonValue;
}) {
  const paperSize = PAPER_SIZES.find((size) => size === row.paperSize) ?? "A5";
  const fontSizePt = Number(row.fontSizePt);
  const { headerFontSizePt, contact2, columns } = unpackColumns(row.columns, fontSizePt);
  return {
    shopName: row.shopName,
    title: row.title,
    contact: row.contact,
    contact2,
    footer: row.footer,
    fontSizePt,
    headerFontSizePt,
    rowSpacingPt: Number(row.rowSpacingPt),
    paperSize,
    columns,
  };
}

router.get("/", async (_req: Request, res: Response) => {
  try {
    const row = await prisma.printLayout.findUnique({ where: { id: LAYOUT_ID } });
    if (!row) {
      return res.json({
        shopName: "မြတ်ကောင်း",
        title: "အရောင်းဘောက်ချာ",
        contact: "",
        contact2: "",
        footer: "ကျေးဇူးတင်ပါသည်",
        fontSizePt: 12,
        headerFontSizePt: 12,
        rowSpacingPt: 3,
        paperSize: "A5",
        columns: DEFAULT_COLUMNS,
      });
    }
    return res.json(toDto(row));
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "ဘောက်ချာပုံစံ ဖတ်မရပါ" });
  }
});

router.put("/", requireAdmin, async (req: Request, res: Response) => {
  const parsed = layoutSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const keys = parsed.data.columns.map((c) => c.key);
  if (new Set(keys).size !== keys.length) {
    return res.status(400).json({ error: "ကော်လံ တစ်ခုချင်းစီ တစ်ကြိမ်ပဲ ထားပါ" });
  }
  const headerFontSizePt = parsed.data.headerFontSizePt ?? parsed.data.fontSizePt;
  const columns = packColumns(headerFontSizePt, parsed.data.contact2 ?? "", parsed.data.columns);
  try {
  const row = await prisma.printLayout.upsert({
    where: { id: LAYOUT_ID },
      create: {
      id: LAYOUT_ID,
      shopName: parsed.data.shopName,
      title: parsed.data.title,
      contact: parsed.data.contact,
      footer: parsed.data.footer,
      fontSizePt: new Prisma.Decimal(parsed.data.fontSizePt),
      rowSpacingPt: new Prisma.Decimal(parsed.data.rowSpacingPt),
      paperSize: parsed.data.paperSize,
      columns,
    },
    update: {
      shopName: parsed.data.shopName,
      title: parsed.data.title,
      contact: parsed.data.contact,
      footer: parsed.data.footer,
      fontSizePt: new Prisma.Decimal(parsed.data.fontSizePt),
      rowSpacingPt: new Prisma.Decimal(parsed.data.rowSpacingPt),
      paperSize: parsed.data.paperSize,
      columns,
    },
  });
  return res.json(toDto(row));
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "ဘောက်ချာပုံစံ သိမ်းမရပါ" });
  }
});

export default router;
