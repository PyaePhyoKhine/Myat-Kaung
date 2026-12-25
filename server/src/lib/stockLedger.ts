import { Prisma } from "@prisma/client";
import { DEFAULT_LOCATION_ID } from "./inventory.js";
import { prisma, type Db } from "./prisma.js";
import { diffLedger, type LedgerCheck, type LedgerRow } from "./ledgerDiff.js";

export { diffLedger };
export type { LedgerCheck };

export const LEDGER_PURCHASE_LINE = "PURCHASE_LINE";
export const LEDGER_SALE_LINE = "SALE_LINE";
export const LEDGER_STOCK_ADJUSTMENT = "STOCK_ADJUSTMENT";
export const LEDGER_TRANSFER_OUT = "TRANSFER_OUT";
export const LEDGER_TRANSFER_IN = "TRANSFER_IN";
export const LEDGER_OPENING_LINE = "OPENING_LINE";
export const LEDGER_SALES_RETURN = "SALES_RETURN";
export const LEDGER_PURCHASE_RETURN = "PURCHASE_RETURN";
export const LEDGER_LOAN_OUT = "LOAN_OUT";
export const LEDGER_LOAN_IN = "LOAN_IN";

type ExpectedRow = LedgerRow;

function sourceKey(sourceType: string, sourceId: string): string {
  return `${sourceType}:${sourceId}`;
}

function qtyText(value: Prisma.Decimal): string {
  return value.toDecimalPlaces(6).toFixed(6);
}

export async function syncPurchaseLineToLedger(lineId: string, db: Db = prisma) {
  const line = await db.purchaseLine.findUnique({
    where: { id: lineId },
    include: { unit: true, transaction: { select: { locationId: true } } },
  });
  if (!line) return;
  const qtyBase = line.quantity.mul(line.unit.quantityInBase);
  const locationId = line.transaction.locationId ?? DEFAULT_LOCATION_ID;
  await db.stockLedgerEntry.upsert({
    where: {
      sourceType_sourceId: {
        sourceType: LEDGER_PURCHASE_LINE,
        sourceId: lineId,
      },
    },
    create: {
      itemId: line.itemId,
      locationId,
      qtyBase,
      sourceType: LEDGER_PURCHASE_LINE,
      sourceId: lineId,
    },
    update: {
      itemId: line.itemId,
      locationId,
      qtyBase,
    },
  });
}

export async function removePurchaseLineLedger(lineId: string, db: Db = prisma) {
  await db.stockLedgerEntry.deleteMany({
    where: { sourceType: LEDGER_PURCHASE_LINE, sourceId: lineId },
  });
}

export async function syncLoanLineToLedger(lineId: string, db: Db = prisma) {
  const line = await db.loanLine.findUnique({
    where: { id: lineId },
    include: { voucher: { select: { partyType: true, locationId: true } } },
  });
  if (!line) return;
  const outbound = line.voucher.partyType === "CUSTOMER";
  const sourceType = outbound ? LEDGER_LOAN_OUT : LEDGER_LOAN_IN;
  const qtyBase = outbound ? line.remainingQtyBase.mul(-1) : line.remainingQtyBase;
  if (line.remainingQtyBase.lte(0)) {
    await db.stockLedgerEntry.deleteMany({ where: { sourceType, sourceId: lineId } });
    return;
  }
  await db.stockLedgerEntry.upsert({
    where: { sourceType_sourceId: { sourceType, sourceId: lineId } },
    create: {
      itemId: line.itemId,
      locationId: line.voucher.locationId,
      qtyBase,
      sourceType,
      sourceId: lineId,
    },
    update: {
      itemId: line.itemId,
      locationId: line.voucher.locationId,
      qtyBase,
    },
  });
}

export async function removeLoanLineLedger(lineId: string, db: Db = prisma) {
  await db.stockLedgerEntry.deleteMany({
    where: { sourceId: lineId, sourceType: { in: [LEDGER_LOAN_OUT, LEDGER_LOAN_IN] } },
  });
}

export async function syncSaleLineToLedger(lineId: string, db: Db = prisma) {
  const line = await db.saleLine.findUnique({
    where: { id: lineId },
    include: { unit: true, transaction: { select: { locationId: true } } },
  });
  if (!line) return;
  const qtyBase = line.quantity.mul(line.unit.quantityInBase).mul(new Prisma.Decimal(-1));
  const locationId = line.transaction.locationId ?? DEFAULT_LOCATION_ID;
  await db.stockLedgerEntry.upsert({
    where: {
      sourceType_sourceId: {
        sourceType: LEDGER_SALE_LINE,
        sourceId: lineId,
      },
    },
    create: {
      itemId: line.itemId,
      locationId,
      qtyBase,
      sourceType: LEDGER_SALE_LINE,
      sourceId: lineId,
    },
    update: {
      itemId: line.itemId,
      locationId,
      qtyBase,
    },
  });
}

export async function removeSaleLineLedger(lineId: string, db: Db = prisma) {
  await db.stockLedgerEntry.deleteMany({
    where: { sourceType: LEDGER_SALE_LINE, sourceId: lineId },
  });
}

export async function syncStockAdjustmentToLedger(adjustmentId: string, db: Db = prisma) {
  const adj = await db.stockAdjustment.findUnique({
    where: { id: adjustmentId },
  });
  if (!adj) return;
  const locationId = adj.locationId ?? DEFAULT_LOCATION_ID;
  await db.stockLedgerEntry.upsert({
    where: {
      sourceType_sourceId: {
        sourceType: LEDGER_STOCK_ADJUSTMENT,
        sourceId: adjustmentId,
      },
    },
    create: {
      itemId: adj.itemId,
      locationId,
      qtyBase: adj.qtyBaseSigned,
      sourceType: LEDGER_STOCK_ADJUSTMENT,
      sourceId: adjustmentId,
    },
    update: {
      itemId: adj.itemId,
      locationId,
      qtyBase: adj.qtyBaseSigned,
    },
  });
}

export async function syncTransferLineToLedger(lineId: string, db: Db = prisma) {
  const line = await db.stockTransferLine.findUnique({
    where: { id: lineId },
    include: { transfer: { select: { fromLocationId: true, toLocationId: true } } },
  });
  if (!line) return;
  const outQty = line.qtyBase.mul(-1);
  await db.stockLedgerEntry.upsert({
    where: {
      sourceType_sourceId: { sourceType: LEDGER_TRANSFER_OUT, sourceId: lineId },
    },
    create: {
      itemId: line.itemId,
      locationId: line.transfer.fromLocationId,
      qtyBase: outQty,
      sourceType: LEDGER_TRANSFER_OUT,
      sourceId: lineId,
    },
    update: {
      itemId: line.itemId,
      locationId: line.transfer.fromLocationId,
      qtyBase: outQty,
    },
  });
  await db.stockLedgerEntry.upsert({
    where: {
      sourceType_sourceId: { sourceType: LEDGER_TRANSFER_IN, sourceId: lineId },
    },
    create: {
      itemId: line.itemId,
      locationId: line.transfer.toLocationId,
      qtyBase: line.qtyBase,
      sourceType: LEDGER_TRANSFER_IN,
      sourceId: lineId,
    },
    update: {
      itemId: line.itemId,
      locationId: line.transfer.toLocationId,
      qtyBase: line.qtyBase,
    },
  });
}

export async function removeTransferLineLedger(lineId: string, db: Db = prisma) {
  await db.stockLedgerEntry.deleteMany({
    where: {
      sourceId: lineId,
      sourceType: { in: [LEDGER_TRANSFER_OUT, LEDGER_TRANSFER_IN] },
    },
  });
}

export async function syncOpeningLineToLedger(lineId: string, db: Db = prisma) {
  const line = await db.openingStockLine.findUnique({
    where: { id: lineId },
    include: { voucher: { select: { locationId: true } } },
  });
  if (!line) return;
  const qtyBase = line.qtyBase;
  await db.stockLedgerEntry.upsert({
    where: {
      sourceType_sourceId: { sourceType: LEDGER_OPENING_LINE, sourceId: lineId },
    },
    create: {
      itemId: line.itemId,
      locationId: line.voucher.locationId,
      qtyBase,
      sourceType: LEDGER_OPENING_LINE,
      sourceId: lineId,
    },
    update: {
      itemId: line.itemId,
      locationId: line.voucher.locationId,
      qtyBase,
    },
  });
}

export async function removeOpeningLineLedger(lineId: string, db: Db = prisma) {
  await db.stockLedgerEntry.deleteMany({
    where: { sourceType: LEDGER_OPENING_LINE, sourceId: lineId },
  });
}

export async function syncSalesReturnLineToLedger(lineId: string, db: Db = prisma) {
  const line = await db.salesReturnLine.findUnique({
    where: { id: lineId },
    include: { unit: true, return: { select: { locationId: true } } },
  });
  if (!line) return;
  await db.stockLedgerEntry.upsert({
    where: { sourceType_sourceId: { sourceType: LEDGER_SALES_RETURN, sourceId: lineId } },
    create: {
      itemId: line.itemId,
      locationId: line.return.locationId,
      qtyBase: line.quantity.mul(line.unit.quantityInBase),
      sourceType: LEDGER_SALES_RETURN,
      sourceId: lineId,
    },
    update: {
      itemId: line.itemId,
      locationId: line.return.locationId,
      qtyBase: line.quantity.mul(line.unit.quantityInBase),
    },
  });
}

export async function syncPurchaseReturnLineToLedger(lineId: string, db: Db = prisma) {
  const line = await db.purchaseReturnLine.findUnique({
    where: { id: lineId },
    include: { unit: true, return: { select: { locationId: true } } },
  });
  if (!line) return;
  const qtyBase = line.quantity.mul(line.unit.quantityInBase).mul(new Prisma.Decimal(-1));
  await db.stockLedgerEntry.upsert({
    where: { sourceType_sourceId: { sourceType: LEDGER_PURCHASE_RETURN, sourceId: lineId } },
    create: {
      itemId: line.itemId,
      locationId: line.return.locationId,
      qtyBase,
      sourceType: LEDGER_PURCHASE_RETURN,
      sourceId: lineId,
    },
    update: {
      itemId: line.itemId,
      locationId: line.return.locationId,
      qtyBase,
    },
  });
}

export async function removeStockAdjustmentLedger(adjustmentId: string, db: Db = prisma) {
  await db.stockLedgerEntry.deleteMany({
    where: { sourceType: LEDGER_STOCK_ADJUSTMENT, sourceId: adjustmentId },
  });
}

async function expectedLedger(db: Db): Promise<Map<string, ExpectedRow>> {
  const expected = new Map<string, ExpectedRow>();
  const purchases = await db.purchaseLine.findMany({
    select: {
      id: true,
      itemId: true,
      quantity: true,
      unit: { select: { quantityInBase: true } },
      transaction: { select: { locationId: true } },
    },
  });
  for (const line of purchases) {
    expected.set(sourceKey(LEDGER_PURCHASE_LINE, line.id), {
      itemId: line.itemId,
      locationId: line.transaction.locationId ?? DEFAULT_LOCATION_ID,
      qty: qtyText(line.quantity.mul(line.unit.quantityInBase)),
    });
  }
  const loans = await db.loanLine.findMany({
    select: {
      id: true,
      itemId: true,
      remainingQtyBase: true,
      voucher: { select: { partyType: true, locationId: true } },
    },
  });
  for (const line of loans) {
    if (line.remainingQtyBase.lte(0)) continue;
    const outbound = line.voucher.partyType === "CUSTOMER";
    expected.set(sourceKey(outbound ? LEDGER_LOAN_OUT : LEDGER_LOAN_IN, line.id), {
      itemId: line.itemId,
      locationId: line.voucher.locationId,
      qty: qtyText(outbound ? line.remainingQtyBase.mul(-1) : line.remainingQtyBase),
    });
  }
  const sales = await db.saleLine.findMany({
    select: {
      id: true,
      itemId: true,
      quantity: true,
      unit: { select: { quantityInBase: true } },
      transaction: { select: { locationId: true } },
    },
  });
  for (const line of sales) {
    expected.set(sourceKey(LEDGER_SALE_LINE, line.id), {
      itemId: line.itemId,
      locationId: line.transaction.locationId ?? DEFAULT_LOCATION_ID,
      qty: qtyText(line.quantity.mul(line.unit.quantityInBase).mul(-1)),
    });
  }
  const openings = await db.openingStockLine.findMany({
    select: {
      id: true,
      itemId: true,
      qtyBase: true,
      voucher: { select: { locationId: true } },
    },
  });
  for (const line of openings) {
    expected.set(sourceKey(LEDGER_OPENING_LINE, line.id), {
      itemId: line.itemId,
      locationId: line.voucher.locationId,
      qty: qtyText(line.qtyBase),
    });
  }
  const salesReturns = await db.salesReturnLine.findMany({
    select: {
      id: true,
      itemId: true,
      quantity: true,
      unit: { select: { quantityInBase: true } },
      return: { select: { locationId: true } },
    },
  });
  for (const line of salesReturns) {
    expected.set(sourceKey(LEDGER_SALES_RETURN, line.id), {
      itemId: line.itemId,
      locationId: line.return.locationId,
      qty: qtyText(line.quantity.mul(line.unit.quantityInBase)),
    });
  }
  const purchaseReturns = await db.purchaseReturnLine.findMany({
    select: {
      id: true,
      itemId: true,
      quantity: true,
      unit: { select: { quantityInBase: true } },
      return: { select: { locationId: true } },
    },
  });
  for (const line of purchaseReturns) {
    expected.set(sourceKey(LEDGER_PURCHASE_RETURN, line.id), {
      itemId: line.itemId,
      locationId: line.return.locationId,
      qty: qtyText(line.quantity.mul(line.unit.quantityInBase).mul(-1)),
    });
  }
  const adjustments = await db.stockAdjustment.findMany({
    select: { id: true, itemId: true, locationId: true, qtyBaseSigned: true },
  });
  for (const row of adjustments) {
    expected.set(sourceKey(LEDGER_STOCK_ADJUSTMENT, row.id), {
      itemId: row.itemId,
      locationId: row.locationId ?? DEFAULT_LOCATION_ID,
      qty: qtyText(row.qtyBaseSigned),
    });
  }
  const transfers = await db.stockTransferLine.findMany({
    select: {
      id: true,
      itemId: true,
      qtyBase: true,
      transfer: { select: { fromLocationId: true, toLocationId: true } },
    },
  });
  for (const line of transfers) {
    expected.set(sourceKey(LEDGER_TRANSFER_OUT, line.id), {
      itemId: line.itemId,
      locationId: line.transfer.fromLocationId,
      qty: qtyText(line.qtyBase.mul(-1)),
    });
    expected.set(sourceKey(LEDGER_TRANSFER_IN, line.id), {
      itemId: line.itemId,
      locationId: line.transfer.toLocationId,
      qty: qtyText(line.qtyBase),
    });
  }
  return expected;
}

async function actualLedger(db: Db): Promise<Map<string, ExpectedRow>> {
  const rows = await db.stockLedgerEntry.findMany({
    select: { sourceType: true, sourceId: true, itemId: true, locationId: true, qtyBase: true },
  });
  const actual = new Map<string, ExpectedRow>();
  for (const row of rows) {
    actual.set(sourceKey(row.sourceType, row.sourceId), {
      itemId: row.itemId,
      locationId: row.locationId ?? DEFAULT_LOCATION_ID,
      qty: qtyText(row.qtyBase),
    });
  }
  return actual;
}

/** Compares ledger rows with purchase, sale, adjustment, and transfer source documents. */
export async function verifyStockLedger(db: Db = prisma): Promise<LedgerCheck> {
  return diffLedger(await expectedLedger(db), await actualLedger(db));
}

export type RebuildOptions = {
  /** Test hook. Throws after the delete so the transaction rolls the old ledger back. */
  failAfterDelete?: boolean;
};

/**
 * Rebuilds the stock ledger inside one database transaction.
 * A failure restores the ledger that was there before the rebuild started.
 */
export async function rebuildStockLedger(options?: RebuildOptions): Promise<{
  purchaseLines: number;
  saleLines: number;
  adjustments: number;
  transfers: number;
  openingLines: number;
  verified: true;
}> {
  return prisma.$transaction(
    async (tx) => {
      await tx.stockLedgerEntry.deleteMany({});
      if (options?.failAfterDelete) {
        throw new Error("injected rebuild failure");
      }
      const openingIds = await tx.openingStockLine.findMany({ select: { id: true } });
      for (const { id } of openingIds) await syncOpeningLineToLedger(id, tx);
      const purchaseIds = await tx.purchaseLine.findMany({ select: { id: true } });
      for (const { id } of purchaseIds) await syncPurchaseLineToLedger(id, tx);
      const saleIds = await tx.saleLine.findMany({ select: { id: true } });
      for (const { id } of saleIds) await syncSaleLineToLedger(id, tx);
      const salesReturnIds = await tx.salesReturnLine.findMany({ select: { id: true } });
      for (const { id } of salesReturnIds) await syncSalesReturnLineToLedger(id, tx);
      const purchaseReturnIds = await tx.purchaseReturnLine.findMany({ select: { id: true } });
      for (const { id } of purchaseReturnIds) await syncPurchaseReturnLineToLedger(id, tx);
      const adjIds = await tx.stockAdjustment.findMany({ select: { id: true } });
      for (const { id } of adjIds) await syncStockAdjustmentToLedger(id, tx);
      const transferIds = await tx.stockTransferLine.findMany({ select: { id: true } });
      for (const { id } of transferIds) await syncTransferLineToLedger(id, tx);
      const loanIds = await tx.loanLine.findMany({ select: { id: true } });
      for (const { id } of loanIds) await syncLoanLineToLedger(id, tx);
      const check = await verifyStockLedger(tx);
      if (!check.ok) {
        throw new Error(
          `stock ledger verification failed: missing ${check.missing.length}, extra ${check.extra.length}, mismatch ${check.mismatch.length}`,
        );
      }
      return {
        purchaseLines: purchaseIds.length,
        saleLines: saleIds.length,
        adjustments: adjIds.length,
        transfers: transferIds.length,
        openingLines: openingIds.length,
        verified: true as const,
      };
    },
    { timeout: 180_000, maxWait: 15_000 },
  );
}
