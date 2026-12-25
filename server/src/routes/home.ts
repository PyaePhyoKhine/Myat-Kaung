import { Router } from "express";
import { Prisma } from "@prisma/client";
import { parseDateOnly } from "../lib/dates.js";
import { prisma } from "../lib/prisma.js";
import { moduleAllows, scopedBuyerId } from "../lib/permissions.js";
import { getAuth, requireAuth } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();
router.use(requireAuth);

function yangonToday(): string {
  const shifted = new Date(Date.now() + (6 * 60 + 30) * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

function shiftDays(iso: string, days: number): string {
  const date = parseDateOnly(iso);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

router.get("/", async (req: Request, res: Response) => {
  const auth = getAuth(req);
  const today = yangonToday();
  const canSales = moduleAllows(auth, "sales", false);
  const canPurchases = moduleAllows(auth, "purchases", false);
  const canStock = moduleAllows(auth, "stock", false);
  const saleScope = scopedBuyerId(auth, "sales");
  const purchaseScope = scopedBuyerId(auth, "purchases");

  const todaySalesWhere = {
    saleDate: parseDateOnly(today),
    ...(saleScope !== undefined ? { buyerId: saleScope } : {}),
  };
  const openSalesWhere = {
    arStatus: { in: ["OPEN", "PARTIAL"] },
    ...(saleScope !== undefined ? { buyerId: saleScope } : {}),
  };
  const openPurchasesWhere = {
    apStatus: { in: ["OPEN", "PARTIAL"] },
    ...(purchaseScope !== undefined ? { buyerId: purchaseScope } : {}),
  };

  const setting = await prisma.shopSetting.findUnique({ where: { id: "shop" } });
  const overdueDays = setting?.overdueAfterDays ?? null;
  const overdueBefore = overdueDays ? parseDateOnly(shiftDays(today, overdueDays)) : null;
  const [todaySales, openSales, openPurchases, ledger, todayReceipts, todayPaid, items] = await Promise.all([
    canSales
      ? prisma.saleTransaction.aggregate({ where: todaySalesWhere, _sum: { totalAmount: true }, _count: true })
      : Promise.resolve(null),
    canSales
      ? prisma.saleTransaction.findMany({
          where: openSalesWhere,
          select: { totalAmount: true, receivedAmount: true, returnCredit: true },
        })
      : Promise.resolve(null),
    canPurchases
      ? prisma.purchaseTransaction.findMany({
          where: openPurchasesWhere,
          select: { totalAmount: true, paidAmount: true, returnCredit: true },
        })
      : Promise.resolve(null),
    canStock
      ? prisma.stockLedgerEntry.groupBy({ by: ["itemId"], _sum: { qtyBase: true } })
      : Promise.resolve(null),
    canSales
      ? prisma.salePayment.aggregate({
          where: {
            paymentDate: parseDateOnly(today),
            ...(saleScope !== undefined ? { transaction: { buyerId: saleScope } } : {}),
          },
          _sum: { amount: true },
          _count: true,
        })
      : Promise.resolve(null),
    canPurchases
      ? prisma.purchasePayment.aggregate({
          where: {
            paymentDate: parseDateOnly(today),
            ...(purchaseScope !== undefined ? { transaction: { buyerId: purchaseScope } } : {}),
          },
          _sum: { amount: true },
          _count: true,
        })
      : Promise.resolve(null),
    canStock
      ? prisma.item.findMany({ select: { id: true, name: true, code: true, minQty: true } })
      : Promise.resolve(null),
  ]);

  let receivable = new Prisma.Decimal(0);
  for (const row of openSales ?? []) receivable = receivable.add(row.totalAmount).sub(row.receivedAmount).sub(row.returnCredit);
  let payable = new Prisma.Decimal(0);
  for (const row of openPurchases ?? []) payable = payable.add(row.totalAmount).sub(row.paidAmount).sub(row.returnCredit);
  if (canPurchases) {
    const openingPayables = await prisma.openingStockVoucher.findMany({
      where: { payableAmount: { gt: 0 } },
      select: { payableAmount: true, paidAmount: true },
    });
    for (const row of openingPayables) {
      const left = row.payableAmount.sub(row.paidAmount);
      if (left.gt(0)) payable = payable.add(left);
    }
  }

  const qtyById = new Map((ledger ?? []).map((row) => [row.itemId, new Prisma.Decimal(row._sum.qtyBase ?? 0)]));
  const negative = (items ?? [])
    .filter((item) => (qtyById.get(item.id) ?? new Prisma.Decimal(0)).lt(0))
    .slice(0, 12)
    .map((item) => ({ id: item.id, name: item.name, code: item.code, onHandBase: qtyById.get(item.id)!.toString() }));
  const low = (items ?? [])
    .filter((item) => item.minQty != null && (qtyById.get(item.id) ?? new Prisma.Decimal(0)).lt(item.minQty))
    .slice(0, 12)
    .map((item) => ({
      id: item.id,
      name: item.name,
      code: item.code,
      onHandBase: (qtyById.get(item.id) ?? new Prisma.Decimal(0)).toString(),
      minQty: item.minQty!.toString(),
    }));
  let overdueReceivable: { count: number; balance: string } | null = null;
  let overduePayable: { count: number; balance: string } | null = null;
  if (overdueBefore && canSales && openSales) {
    const rows = await prisma.saleTransaction.findMany({
      where: { ...openSalesWhere, saleDate: { lte: overdueBefore } },
      select: { totalAmount: true, receivedAmount: true, returnCredit: true },
    });
    let balance = new Prisma.Decimal(0);
    for (const row of rows) balance = balance.add(row.totalAmount).sub(row.receivedAmount).sub(row.returnCredit);
    overdueReceivable = { count: rows.length, balance: balance.toString() };
  }
  if (overdueBefore && canPurchases && openPurchases) {
    const rows = await prisma.purchaseTransaction.findMany({
      where: { ...openPurchasesWhere, purchaseDate: { lte: overdueBefore } },
      select: { totalAmount: true, paidAmount: true, returnCredit: true },
    });
    let balance = new Prisma.Decimal(0);
    for (const row of rows) balance = balance.add(row.totalAmount).sub(row.paidAmount).sub(row.returnCredit);
    overduePayable = { count: rows.length, balance: balance.toString() };
  }

  return res.json({
    today,
    sales: canSales
      ? {
          transactionCount: todaySales?._count ?? 0,
          totalAmount: (todaySales?._sum.totalAmount ?? new Prisma.Decimal(0)).toString(),
          openCount: openSales?.length ?? 0,
          openBalance: receivable.toString(),
        }
      : null,
    purchases: canPurchases
      ? { openCount: openPurchases?.length ?? 0, openBalance: payable.toString() }
      : null,
    receipts: canSales
      ? { count: todayReceipts?._count ?? 0, amount: (todayReceipts?._sum.amount ?? new Prisma.Decimal(0)).toString() }
      : null,
    payments: canPurchases
      ? { count: todayPaid?._count ?? 0, amount: (todayPaid?._sum.amount ?? new Prisma.Decimal(0)).toString() }
      : null,
    negativeStock: canStock ? negative : null,
    lowStock: canStock ? low : null,
    overdueAfterDays: overdueDays,
    overdueReceivable,
    overduePayable,
  });
});

export default router;
