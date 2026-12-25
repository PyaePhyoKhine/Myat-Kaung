import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { csvCell, csvRow } from "../lib/csv.js";
import { scopedBuyerId } from "../lib/permissions.js";
import { forbidReadOnlyWrites, getAuth, requireAuth, requireModule } from "../middleware/auth.js";
import type { Request, Response } from "express";
import { dateOnlySchema, parseDateOnly } from "../lib/dates.js";

const router = Router();
router.use(requireAuth);
router.use(requireModule("reports"));
router.use(forbidReadOnlyWrites);

function dec(value: Prisma.Decimal | number | string | null | undefined): Prisma.Decimal {
  return new Prisma.Decimal(value ?? 0);
}

/** Split each voucher's net total across its lines so a header discount is not left out. */
function netShares<T extends { id: string; lineAmount: Prisma.Decimal; transactionId: string }>(
  lines: T[],
  totalOf: (line: T) => Prisma.Decimal,
): Map<string, Prisma.Decimal> {
  const byTx = new Map<string, T[]>();
  for (const line of lines) {
    const list = byTx.get(line.transactionId) ?? [];
    list.push(line);
    byTx.set(line.transactionId, list);
  }
  const out = new Map<string, Prisma.Decimal>();
  for (const group of byTx.values()) {
    const gross = group.reduce((sum, line) => sum.add(line.lineAmount), new Prisma.Decimal(0));
    const total = totalOf(group[0]!);
    let used = new Prisma.Decimal(0);
    group.forEach((line, index) => {
      let share = new Prisma.Decimal(0);
      if (gross.gt(0)) {
        if (index === group.length - 1) share = total.sub(used);
        else {
          share = new Prisma.Decimal(line.lineAmount.mul(total).div(gross).toDecimalPlaces(2).toString());
          used = used.add(share);
        }
      }
      out.set(line.id, share);
    });
  }
  return out;
}

function sendCsv(res: Response, filename: string, rows: string[]) {
  const body = `\uFEFF${rows.join("")}`;
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  return res.send(body);
}

const rangeSchema = z.object({
  from: dateOnlySchema,
  to: dateOnlySchema,
});

router.get("/purchases.csv", async (req: Request, res: Response) => {
  const q = rangeSchema.safeParse(req.query);
  if (!q.success) {
    return res.status(400).json({ error: q.error.flatten() });
  }
  const from = parseDateOnly(q.data.from);
  const to = parseDateOnly(q.data.to);
  const purchaseScope = scopedBuyerId(getAuth(req), "purchases");
  const lines = await prisma.purchaseLine.findMany({
    where: {
      transaction: {
        purchaseDate: { gte: from, lte: to },
        ...(purchaseScope !== undefined ? { buyerId: purchaseScope } : {}),
      },
    },
    include: {
      transaction: { include: { supplier: true, buyer: true } },
      item: true,
      unit: true,
    },
    orderBy: [
      { transaction: { purchaseDate: "asc" } },
      { transaction: { sequence: "asc" } },
      { sortOrder: "asc" },
    ],
  });
  const header = csvRow([
    "purchase_date",
    "sequence",
    "supplier",
    "buyer",
    "item_code",
    "item_name",
    "unit_code",
    "unit_label",
    "quantity",
    "unit_price",
    "line_amount",
    "net_amount",
    "transaction_id",
    "line_id",
  ]);
  const rows = [header];
  const nets = netShares(lines, (ln) => ln.transaction.totalAmount);
  for (const ln of lines) {
    rows.push(
      csvRow([
        ln.transaction.purchaseDate.toISOString().slice(0, 10),
        ln.transaction.sequence,
        ln.transaction.supplier.name,
        ln.transaction.buyer?.name ?? "",
        ln.item?.code ?? "",
        ln.item?.name ?? "",
        ln.unit?.code ?? "",
        ln.unit?.label ?? "",
        ln.quantity.toString(),
        ln.unitPrice.toString(),
        ln.lineAmount.toString(),
        (nets.get(ln.id) ?? dec(0)).toString(),
        ln.transactionId,
        ln.id,
      ]),
    );
  }
  return sendCsv(res, `purchases_${q.data.from}_${q.data.to}.csv`, rows);
});

router.get("/sales.csv", async (req: Request, res: Response) => {
  const q = rangeSchema.safeParse(req.query);
  if (!q.success) {
    return res.status(400).json({ error: q.error.flatten() });
  }
  const from = parseDateOnly(q.data.from);
  const to = parseDateOnly(q.data.to);
  const saleScope = scopedBuyerId(getAuth(req), "sales");
  const lines = await prisma.saleLine.findMany({
    where: {
      transaction: {
        saleDate: { gte: from, lte: to },
        ...(saleScope !== undefined ? { buyerId: saleScope } : {}),
      },
    },
    include: {
      transaction: { include: { customer: true, buyer: true } },
      item: true,
      unit: true,
    },
    orderBy: [
      { transaction: { saleDate: "asc" } },
      { transaction: { sequence: "asc" } },
      { sortOrder: "asc" },
    ],
  });
  const header = csvRow([
    "sale_date",
    "sequence",
    "customer",
    "buyer",
    "item_code",
    "item_name",
    "unit_code",
    "unit_label",
    "quantity",
    "unit_price",
    "line_amount",
    "net_amount",
    "transaction_id",
    "line_id",
  ]);
  const rows = [header];
  const nets = netShares(lines, (ln) => ln.transaction.totalAmount);
  for (const ln of lines) {
    rows.push(
      csvRow([
        ln.transaction.saleDate.toISOString().slice(0, 10),
        ln.transaction.sequence,
        ln.transaction.customer.name,
        ln.transaction.buyer?.name ?? "",
        ln.item?.code ?? "",
        ln.item?.name ?? "",
        ln.unit?.code ?? "",
        ln.unit?.label ?? "",
        ln.quantity.toString(),
        ln.unitPrice.toString(),
        ln.lineAmount.toString(),
        (nets.get(ln.id) ?? dec(0)).toString(),
        ln.transactionId,
        ln.id,
      ]),
    );
  }
  return sendCsv(res, `sales_${q.data.from}_${q.data.to}.csv`, rows);
});

router.get("/ledger.csv", async (req: Request, res: Response) => {
  const q = z
    .object({
      from: z.string().min(1),
      to: z.string().min(1),
      itemId: z.string().optional(),
    })
    .safeParse(req.query);
  if (!q.success) {
    return res.status(400).json({ error: q.error.flatten() });
  }
  const from = new Date(q.data.from);
  from.setUTCHours(0, 0, 0, 0);
  const to = new Date(q.data.to);
  to.setUTCHours(23, 59, 59, 999);
  const where: Prisma.StockLedgerEntryWhereInput = {
    createdAt: { gte: from, lte: to },
  };
  if (q.data.itemId) where.itemId = q.data.itemId;
  const entries = await prisma.stockLedgerEntry.findMany({
    where,
    include: { item: { select: { id: true, name: true, code: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 50_000,
  });
  const header = csvRow([
    "created_at",
    "item_code",
    "item_name",
    "source_type",
    "source_id",
    "qty_base",
  ]);
  const rows = [header];
  for (const e of entries) {
    rows.push(
      csvRow([
        e.createdAt.toISOString(),
        e.item?.code ?? "",
        e.item?.name ?? "",
        e.sourceType,
        e.sourceId,
        e.qtyBase.toString(),
      ]),
    );
  }
  return sendCsv(res, `stock_ledger_${q.data.from}_${q.data.to}.csv`, rows);
});

router.get("/adjustments.csv", async (req: Request, res: Response) => {
  const q = rangeSchema
    .extend({ itemId: z.string().optional() })
    .safeParse(req.query);
  if (!q.success) {
    return res.status(400).json({ error: q.error.flatten() });
  }
  const from = parseDateOnly(q.data.from);
  const to = parseDateOnly(q.data.to);
  const where: Prisma.StockAdjustmentWhereInput = {
    adjustmentDate: { gte: from, lte: to },
  };
  if (q.data.itemId) where.itemId = q.data.itemId;
  const list = await prisma.stockAdjustment.findMany({
    where,
    include: {
      item: { select: { name: true, code: true } },
      unit: { select: { code: true, label: true } },
    },
    orderBy: [{ adjustmentDate: "asc" }, { createdAt: "asc" }],
    take: 50_000,
  });
  const header = csvRow([
    "adjustment_date",
    "type",
    "item_code",
    "item_name",
    "unit_code",
    "unit_label",
    "quantity",
    "qty_base_signed",
    "note",
    "id",
  ]);
  const rows = [header];
  for (const a of list) {
    rows.push(
      csvRow([
        a.adjustmentDate.toISOString().slice(0, 10),
        a.adjustmentType,
        a.item?.code ?? "",
        a.item?.name ?? "",
        a.unit?.code ?? "",
        a.unit?.label ?? "",
        a.quantity.toString(),
        a.qtyBaseSigned.toString(),
        a.note ?? "",
        a.id,
      ]),
    );
  }
  return sendCsv(res, `stock_adjustments_${q.data.from}_${q.data.to}.csv`, rows);
});

router.get("/summary", async (req: Request, res: Response) => {
  const q = z
    .object({
      from: z.string().min(1),
      to: z.string().min(1),
      supplierId: z.string().optional(),
      customerId: z.string().optional(),
    })
    .safeParse(req.query);
  if (!q.success) {
    return res.status(400).json({ error: q.error.flatten() });
  }
  const from = parseDateOnly(q.data.from);
  const to = parseDateOnly(q.data.to);
  const purchaseTxWhere: Prisma.PurchaseTransactionWhereInput = {
    purchaseDate: { gte: from, lte: to },
  };
  if (q.data.supplierId) purchaseTxWhere.supplierId = q.data.supplierId;
  const purchaseScope = scopedBuyerId(getAuth(req), "purchases");
  if (purchaseScope !== undefined) purchaseTxWhere.buyerId = purchaseScope;

  const saleTxWhere: Prisma.SaleTransactionWhereInput = {
    saleDate: { gte: from, lte: to },
  };
  if (q.data.customerId) saleTxWhere.customerId = q.data.customerId;
  const saleScope = scopedBuyerId(getAuth(req), "sales");
  if (saleScope !== undefined) saleTxWhere.buyerId = saleScope;

  const [purTxAgg, purLineRows, saleTxAgg, saleLineRows, adjN] = await Promise.all([
    prisma.purchaseTransaction.aggregate({
      where: purchaseTxWhere,
      _sum: { totalAmount: true },
      _count: true,
    }),
    prisma.purchaseLine.findMany({
      where: { transaction: purchaseTxWhere },
      select: {
        id: true,
        itemId: true,
        lineAmount: true,
        transactionId: true,
        transaction: { select: { totalAmount: true } },
      },
    }),
    prisma.saleTransaction.aggregate({
      where: saleTxWhere,
      _sum: { totalAmount: true },
      _count: true,
    }),
    prisma.saleLine.findMany({
      where: { transaction: saleTxWhere },
      select: {
        id: true,
        itemId: true,
        lineAmount: true,
        transactionId: true,
        transaction: { select: { totalAmount: true } },
      },
    }),
    prisma.stockAdjustment.count({
      where: { adjustmentDate: { gte: from, lte: to } },
    }),
  ]);

  function topItems(
    lines: Array<{ id: string; itemId: string; lineAmount: Prisma.Decimal; transactionId: string; transaction: { totalAmount: Prisma.Decimal } }>,
  ) {
    const shares = netShares(lines, (line) => line.transaction.totalAmount);
    const byItem = new Map<string, Prisma.Decimal>();
    for (const line of lines) {
      const prev = byItem.get(line.itemId) ?? new Prisma.Decimal(0);
      byItem.set(line.itemId, prev.add(shares.get(line.id) ?? 0));
    }
    return [...byItem.entries()]
      .sort((a, b) => b[1].comparedTo(a[1]))
      .slice(0, 10)
      .map(([itemId, amount]) => ({ itemId, lineAmountSum: amount.toString() }));
  }

  const topPur = topItems(purLineRows);
  const topSale = topItems(saleLineRows);
  const itemIds = [...new Set([...topPur.map((x) => x.itemId), ...topSale.map((x) => x.itemId)])];
  const items = await prisma.item.findMany({
    where: { id: { in: itemIds } },
    select: { id: true, name: true, code: true },
  });
  const itemMap = new Map(items.map((i) => [i.id, i]));

  return res.json({
    from: q.data.from,
    to: q.data.to,
    purchases: {
      transactionCount: purTxAgg._count,
      lineCount: purLineRows.length,
      lineAmountSum: (purTxAgg._sum.totalAmount ?? new Prisma.Decimal(0)).toString(),
    },
    sales: {
      transactionCount: saleTxAgg._count,
      lineCount: saleLineRows.length,
      lineAmountSum: (saleTxAgg._sum.totalAmount ?? new Prisma.Decimal(0)).toString(),
    },
    stockAdjustmentsInPeriod: adjN,
    topPurchaseItems: topPur.map((r) => ({
      itemId: r.itemId,
      item: itemMap.get(r.itemId) ?? null,
      lineAmountSum: r.lineAmountSum,
    })),
    topSaleItems: topSale.map((r) => ({
      itemId: r.itemId,
      item: itemMap.get(r.itemId) ?? null,
      lineAmountSum: r.lineAmountSum,
    })),
  });
});

router.get("/inventory-value.csv", async (_req: Request, res: Response) => {
  const layers = await prisma.inventoryCostLayer.findMany({
    include: {
      item: { select: { name: true, code: true } },
      location: { select: { name: true } },
    },
  });
  layers.sort((a, b) => a.item.name.localeCompare(b.item.name) || a.location.name.localeCompare(b.location.name) || a.sortKey.localeCompare(b.sortKey));
  const rows = [csvRow(["ပစ္စည်း", "ကုဒ်", "နေရာ", "ကျန်အရေအတွက်", "FIFO တန်ဖိုး", "ရင်းမြစ်"])];
  let qty = new Prisma.Decimal(0);
  let value = new Prisma.Decimal(0);
  for (const layer of layers) {
    qty = qty.add(layer.qtyRemaining);
    value = value.add(layer.costRemaining);
    rows.push(
      csvRow([
        layer.item.name,
        layer.item.code,
        layer.location.name,
        layer.qtyRemaining.toString(),
        layer.costRemaining.toFixed(2),
        layer.sourceType,
      ]),
    );
  }
  rows.push(csvRow(["စုစုပေါင်း", "", "", qty.toString(), value.toFixed(2), ""]));
  const loanLines = await prisma.loanLine.findMany({
    where: { remainingQtyBase: { gt: 0 } },
    include: {
      item: { select: { name: true, code: true } },
      voucher: { select: { partyType: true, location: { select: { name: true } } } },
    },
  });
  let loanOutValue = new Prisma.Decimal(0);
  let loanInValue = new Prisma.Decimal(0);
  for (const line of loanLines) {
    const cost = line.provisionalUnitCost ?? new Prisma.Decimal(0);
    const lineValue = line.remainingQtyBase.mul(cost);
    if (line.voucher.partyType === "CUSTOMER") loanOutValue = loanOutValue.add(lineValue);
    else loanInValue = loanInValue.add(lineValue);
  }
  rows.push(csvRow(["ချေးထုတ်ထားသော ပစ္စည်းတန်ဖိုး", "", "", "", loanOutValue.toFixed(2), "LOAN_OUT"]));
  rows.push(csvRow(["ချေးယူထားသော ပစ္စည်းတန်ဖိုး", "", "", "", loanInValue.toFixed(2), "LOAN_IN"]));
  rows.push(csvRow(["GL Inventory နှင့် ကွာရသည့်အကြောင်း", "", "", "", "", "ချေးတွင် ဂျာနယ်မရှိသဖြင့် FIFO လက်ကျန်တွင် ချေးတန်ဖိုးကို သီးခြားပြသည်"]));
  return sendCsv(res, "inventory_value_fifo.csv", rows);
});

router.get("/item-profit", async (req: Request, res: Response) => {
  const q = rangeSchema.safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: q.error.flatten() });
  const from = parseDateOnly(q.data.from);
  const to = parseDateOnly(q.data.to);
  const buyerId = scopedBuyerId(getAuth(req), "sales");
  const lines = await prisma.saleLine.findMany({
    where: {
      transaction: {
        saleDate: { gte: from, lte: to },
        ...(buyerId !== undefined ? { buyerId } : {}),
      },
    },
    select: {
      id: true,
      itemId: true,
      lineAmount: true,
      transactionId: true,
      item: { select: { name: true, code: true } },
      transaction: { select: { totalAmount: true } },
    },
  });
  const shares = netShares(lines, (line) => line.transaction.totalAmount);
  const allocations = lines.length
    ? await prisma.inventoryCostAllocation.findMany({
        where: { sourceType: "SALE_LINE", sourceId: { in: lines.map((line) => line.id) } },
        select: { sourceId: true, cost: true },
      })
    : [];
  const costByLine = new Map<string, Prisma.Decimal>();
  for (const row of allocations) {
    costByLine.set(row.sourceId, (costByLine.get(row.sourceId) ?? new Prisma.Decimal(0)).add(row.cost));
  }
  const byItem = new Map<string, { name: string; code: string | null; qtyLines: number; revenue: Prisma.Decimal; cogs: Prisma.Decimal; missing: number }>();
  let missing = 0;
  for (const line of lines) {
    const current = byItem.get(line.itemId) ?? {
      name: line.item.name,
      code: line.item.code,
      qtyLines: 0,
      revenue: new Prisma.Decimal(0),
      cogs: new Prisma.Decimal(0),
      missing: 0,
    };
    current.qtyLines += 1;
    current.revenue = current.revenue.add(shares.get(line.id) ?? 0);
    const cost = costByLine.get(line.id);
    if (!cost) {
      current.missing += 1;
      missing += 1;
    } else {
      current.cogs = current.cogs.add(cost);
    }
    byItem.set(line.itemId, current);
  }
  const rows = [...byItem.entries()].map(([itemId, row]) => ({
    itemId,
    name: row.name,
    code: row.code,
    lineCount: row.qtyLines,
    revenue: row.revenue.toFixed(2),
    cogs: row.missing === 0 ? row.cogs.toFixed(2) : null,
    grossProfit: row.missing === 0 ? row.revenue.sub(row.cogs).toFixed(2) : null,
  }));
  return res.json({
    from: q.data.from,
    to: q.data.to,
    cogsComplete: missing === 0,
    note: missing === 0
      ? "အမြတ်သည် အရောင်းဝင်ငွေမှ FIFO COGS ကို နှုတ်ထားသည်။"
      : "COGS မပြည့်သေးသော လိုင်းရှိသည်။ အမြတ်အစစ်အဖြစ် မယူပါနှင့်။",
    rows,
  });
});

export default router;
