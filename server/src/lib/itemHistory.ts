import { Prisma } from "@prisma/client";
import type { Db } from "./prisma.js";

export type ItemHistoryEntry = {
  date: string;
  type: string;
  typeLabel: string;
  partyName: string | null;
  voucherRef: string | null;
  qty: string;
  unitLabel: string;
  unitPrice: string | null;
  discountPercent: string | null;
  lineAmount: string | null;
  qtyBase: string;
  locationName: string | null;
  sourceType: string;
  sourceId: string;
};

export type ItemHistoryPrice = {
  unitPrice: string;
  date: string;
  unitLabel: string;
};

type Built = ItemHistoryEntry & { sequence: number };

function isoDay(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function text(value: Prisma.Decimal | null | undefined): string | null {
  if (value == null) return null;
  return value.toString();
}

function classify(sourceType: string): { type: string; typeLabel: string } {
  switch (sourceType) {
    case "SALE_LINE":
      return { type: "sale", typeLabel: "အရောင်း" };
    case "PURCHASE_LINE":
      return { type: "purchase", typeLabel: "အဝယ်" };
    case "SALES_RETURN":
      return { type: "return", typeLabel: "အရောင်းပြန်" };
    case "PURCHASE_RETURN":
      return { type: "return", typeLabel: "အဝယ်ပြန်" };
    case "STOCK_ADJUSTMENT":
    case "ADJUSTMENT":
      return { type: "adjustment", typeLabel: "ချိန်ညှိ" };
    case "OPENING_LINE":
      return { type: "opening", typeLabel: "အဖွင့်လက်ကျန်" };
    case "TRANSFER_IN":
      return { type: "transfer", typeLabel: "လွှဲသွင်း" };
    case "TRANSFER_OUT":
      return { type: "transfer", typeLabel: "လွှဲထုတ်" };
    default:
      return { type: sourceType, typeLabel: sourceType };
  }
}

function idsOf(rows: Array<{ sourceType: string; sourceId: string }>, ...types: string[]): string[] {
  const wanted = new Set(types);
  return [...new Set(rows.filter((row) => wanted.has(row.sourceType)).map((row) => row.sourceId))];
}

async function loadByIds<T>(ids: string[], load: (ids: string[]) => Promise<T[]>): Promise<T[]> {
  if (ids.length === 0) return [];
  return load(ids);
}

function later(candidate: Built, best: Built): boolean {
  if (candidate.date !== best.date) return candidate.date > best.date;
  if (candidate.sequence !== best.sequence) return candidate.sequence > best.sequence;
  return candidate.sourceId > best.sourceId;
}

function latestPrice(rows: Built[], type: string): ItemHistoryPrice | null {
  let best: Built | null = null;
  for (const row of rows) {
    if (row.type !== type || row.unitPrice == null) continue;
    if (!best || later(row, best)) best = row;
  }
  if (!best || best.unitPrice == null) return null;
  return { unitPrice: best.unitPrice, date: best.date, unitLabel: best.unitLabel };
}

export async function loadItemHistory(
  db: Db,
  itemId: string,
  query: { from?: string; to?: string; take: number },
): Promise<{ entries: ItemHistoryEntry[]; summary: { lastPurchase: ItemHistoryPrice | null; lastSale: ItemHistoryPrice | null; onHandBase: string } }> {
  const ledger = await db.stockLedgerEntry.findMany({
    where: { itemId },
    include: { location: { select: { name: true } } },
  });

  const saleIds = idsOf(ledger, "SALE_LINE");
  const purchaseIds = idsOf(ledger, "PURCHASE_LINE");
  const salesReturnIds = idsOf(ledger, "SALES_RETURN");
  const purchaseReturnIds = idsOf(ledger, "PURCHASE_RETURN");
  const adjustmentIds = idsOf(ledger, "STOCK_ADJUSTMENT", "ADJUSTMENT");
  const openingIds = idsOf(ledger, "OPENING_LINE");
  const transferIds = idsOf(ledger, "TRANSFER_IN", "TRANSFER_OUT");

  const [sales, purchases, salesReturns, purchaseReturns, adjustments, openings, transfers] = await Promise.all([
    loadByIds(saleIds, (ids) =>
      db.saleLine.findMany({
        where: { id: { in: ids } },
        include: {
          unit: { select: { label: true } },
          transaction: { select: { saleDate: true, sequence: true, customer: { select: { name: true } } } },
        },
      }),
    ),
    loadByIds(purchaseIds, (ids) =>
      db.purchaseLine.findMany({
        where: { id: { in: ids } },
        include: {
          unit: { select: { label: true } },
          transaction: { select: { purchaseDate: true, sequence: true, supplier: { select: { name: true } } } },
        },
      }),
    ),
    loadByIds(salesReturnIds, (ids) =>
      db.salesReturnLine.findMany({
        where: { id: { in: ids } },
        include: {
          unit: { select: { label: true } },
          return: {
            select: {
              returnDate: true,
              sequence: true,
              sale: { select: { customer: { select: { name: true } } } },
            },
          },
        },
      }),
    ),
    loadByIds(purchaseReturnIds, (ids) =>
      db.purchaseReturnLine.findMany({
        where: { id: { in: ids } },
        include: {
          unit: { select: { label: true } },
          return: {
            select: {
              returnDate: true,
              sequence: true,
              purchase: { select: { supplier: { select: { name: true } } } },
            },
          },
        },
      }),
    ),
    loadByIds(adjustmentIds, (ids) =>
      db.stockAdjustment.findMany({
        where: { id: { in: ids } },
        include: { unit: { select: { label: true } } },
      }),
    ),
    loadByIds(openingIds, (ids) =>
      db.openingStockLine.findMany({
        where: { id: { in: ids } },
        include: {
          unit: { select: { label: true } },
          voucher: { select: { voucherDate: true, sequence: true, supplier: { select: { name: true } } } },
        },
      }),
    ),
    loadByIds(transferIds, (ids) =>
      db.stockTransferLine.findMany({
        where: { id: { in: ids } },
        include: {
          unit: { select: { label: true } },
          transfer: { select: { transferDate: true, sequence: true } },
        },
      }),
    ),
  ]);

  const saleById = new Map(sales.map((row) => [row.id, row]));
  const purchaseById = new Map(purchases.map((row) => [row.id, row]));
  const salesReturnById = new Map(salesReturns.map((row) => [row.id, row]));
  const purchaseReturnById = new Map(purchaseReturns.map((row) => [row.id, row]));
  const adjustmentById = new Map(adjustments.map((row) => [row.id, row]));
  const openingById = new Map(openings.map((row) => [row.id, row]));
  const transferById = new Map(transfers.map((row) => [row.id, row]));

  let onHand = new Prisma.Decimal(0);
  const built: Built[] = [];
  for (const row of ledger) {
    onHand = onHand.add(row.qtyBase);
    const kind = classify(row.sourceType);
    const locationName = row.location?.name ?? null;
    const base = {
      qtyBase: row.qtyBase.toString(),
      locationName,
      sourceType: row.sourceType,
      sourceId: row.sourceId,
    };

    if (row.sourceType === "SALE_LINE") {
      const line = saleById.get(row.sourceId);
      if (!line) {
        built.push(orphan(row, kind, locationName));
        continue;
      }
      built.push({
        ...kind,
        ...base,
        date: isoDay(line.transaction.saleDate),
        partyName: line.transaction.customer.name,
        voucherRef: String(line.transaction.sequence),
        qty: line.quantity.toString(),
        unitLabel: line.unit.label,
        unitPrice: text(line.unitPrice),
        discountPercent: text(line.discountPercent),
        lineAmount: text(line.lineAmount),
        sequence: line.transaction.sequence,
      });
      continue;
    }

    if (row.sourceType === "PURCHASE_LINE") {
      const line = purchaseById.get(row.sourceId);
      if (!line) {
        built.push(orphan(row, kind, locationName));
        continue;
      }
      built.push({
        ...kind,
        ...base,
        date: isoDay(line.transaction.purchaseDate),
        partyName: line.transaction.supplier.name,
        voucherRef: String(line.transaction.sequence),
        qty: line.quantity.toString(),
        unitLabel: line.unit.label,
        unitPrice: text(line.unitPrice),
        discountPercent: text(line.discountPercent),
        lineAmount: text(line.lineAmount),
        sequence: line.transaction.sequence,
      });
      continue;
    }

    if (row.sourceType === "SALES_RETURN") {
      const line = salesReturnById.get(row.sourceId);
      if (!line) {
        built.push(orphan(row, kind, locationName));
        continue;
      }
      built.push({
        ...kind,
        ...base,
        date: isoDay(line.return.returnDate),
        partyName: line.return.sale.customer.name,
        voucherRef: String(line.return.sequence),
        qty: line.quantity.toString(),
        unitLabel: line.unit.label,
        unitPrice: text(line.unitPrice),
        discountPercent: text(line.discountPercent),
        lineAmount: text(line.lineAmount),
        sequence: line.return.sequence,
      });
      continue;
    }

    if (row.sourceType === "PURCHASE_RETURN") {
      const line = purchaseReturnById.get(row.sourceId);
      if (!line) {
        built.push(orphan(row, kind, locationName));
        continue;
      }
      built.push({
        ...kind,
        ...base,
        date: isoDay(line.return.returnDate),
        partyName: line.return.purchase.supplier.name,
        voucherRef: String(line.return.sequence),
        qty: line.quantity.toString(),
        unitLabel: line.unit.label,
        unitPrice: text(line.unitPrice),
        discountPercent: text(line.discountPercent),
        lineAmount: text(line.lineAmount),
        sequence: line.return.sequence,
      });
      continue;
    }

    if (row.sourceType === "STOCK_ADJUSTMENT" || row.sourceType === "ADJUSTMENT") {
      const adj = adjustmentById.get(row.sourceId);
      if (!adj) {
        built.push(orphan(row, kind, locationName));
        continue;
      }
      const qty = row.qtyBase.lt(0) ? adj.quantity.mul(-1) : adj.quantity;
      built.push({
        ...kind,
        ...base,
        date: isoDay(adj.adjustmentDate),
        partyName: null,
        voucherRef: null,
        qty: qty.toString(),
        unitLabel: adj.unit.label,
        unitPrice: text(adj.unitCost),
        discountPercent: null,
        lineAmount: adj.unitCost ? text(adj.quantity.mul(adj.unitCost)) : null,
        sequence: 0,
      });
      continue;
    }

    if (row.sourceType === "OPENING_LINE") {
      const line = openingById.get(row.sourceId);
      if (!line) {
        built.push(orphan(row, kind, locationName));
        continue;
      }
      built.push({
        ...kind,
        ...base,
        date: isoDay(line.voucher.voucherDate),
        partyName: line.voucher.supplier?.name ?? null,
        voucherRef: String(line.voucher.sequence),
        qty: line.quantity.toString(),
        unitLabel: line.unit.label,
        unitPrice: text(line.unitCost),
        discountPercent: null,
        lineAmount: text(line.lineAmount),
        sequence: line.voucher.sequence,
      });
      continue;
    }

    if (row.sourceType === "TRANSFER_IN" || row.sourceType === "TRANSFER_OUT") {
      const line = transferById.get(row.sourceId);
      if (!line) {
        built.push(orphan(row, kind, locationName));
        continue;
      }
      built.push({
        ...kind,
        ...base,
        date: isoDay(line.transfer.transferDate),
        partyName: null,
        voucherRef: String(line.transfer.sequence),
        qty: line.quantity.toString(),
        unitLabel: line.unit.label,
        unitPrice: null,
        discountPercent: null,
        lineAmount: null,
        sequence: line.transfer.sequence,
      });
      continue;
    }

    built.push(orphan(row, kind, locationName));
  }

  const summary = {
    lastPurchase: latestPrice(built, "purchase"),
    lastSale: latestPrice(built, "sale"),
    onHandBase: onHand.toString(),
  };

  const filtered = built.filter((row) => {
    if (query.from && row.date < query.from) return false;
    if (query.to && row.date > query.to) return false;
    return true;
  });
  filtered.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    if (a.sequence !== b.sequence) return b.sequence - a.sequence;
    if (a.sourceType !== b.sourceType) return a.sourceType < b.sourceType ? 1 : -1;
    if (a.sourceId !== b.sourceId) return a.sourceId < b.sourceId ? 1 : -1;
    return 0;
  });

  const entries = filtered.slice(0, query.take).map(({ sequence: _sequence, ...entry }) => entry);
  return { entries, summary };
}

function orphan(
  row: { qtyBase: Prisma.Decimal; createdAt: Date; sourceType: string; sourceId: string },
  kind: { type: string; typeLabel: string },
  locationName: string | null,
): Built {
  return {
    ...kind,
    date: isoDay(row.createdAt),
    partyName: null,
    voucherRef: null,
    qty: row.qtyBase.abs().toString(),
    unitLabel: "",
    unitPrice: null,
    discountPercent: null,
    lineAmount: null,
    qtyBase: row.qtyBase.toString(),
    locationName,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    sequence: 0,
  };
}
