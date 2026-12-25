import { Prisma } from "@prisma/client";
import { RequestError } from "./http.js";
import { DEFAULT_LOCATION_ID } from "./inventory.js";
import { loadShopSettings, type NegativeStockMode } from "./shopSettings.js";
import { lockKey, prisma, type Db } from "./prisma.js";

export type StockShortage = {
  itemId: string;
  itemName: string;
  locationId: string;
  onHandBase: string;
  requestedBase: string;
  unitLabel: string;
  requestedQty: string;
  baseUnitLabel: string;
};

export class NegativeStockWarning extends RequestError {
  shortages: StockShortage[];
  constructor(shortages: StockShortage[]) {
    super(409, "လက်ကျန်မလောက်ပါ။ ဆက်ရောင်းရန် အတည်ပြုပါ။");
    this.name = "NegativeStockWarning";
    this.shortages = shortages;
  }
}

function qtyText(value: Prisma.Decimal): string {
  return value.toDecimalPlaces(6).toString();
}

export async function onHandBase(
  db: Db,
  itemId: string,
  locationId: string,
): Promise<Prisma.Decimal> {
  const sum = await db.stockLedgerEntry.aggregate({
    where: { itemId, locationId },
    _sum: { qtyBase: true },
  });
  return new Prisma.Decimal(sum._sum.qtyBase ?? 0);
}

export async function provisionalBaseCost(db: Db, itemId: string): Promise<Prisma.Decimal> {
  const lastPurchase = await db.purchaseLine.findFirst({
    where: { itemId },
    orderBy: [{ transaction: { purchaseDate: "desc" } }, { createdAt: "desc" }],
    select: {
      unitPrice: true,
      unit: { select: { quantityInBase: true } },
    },
  });
  if (lastPurchase && lastPurchase.unit.quantityInBase.gt(0)) {
    return new Prisma.Decimal(lastPurchase.unitPrice).div(lastPurchase.unit.quantityInBase).toDecimalPlaces(2);
  }
  const units = await db.itemUnit.findMany({
    where: { itemId },
    orderBy: { sortOrder: "asc" },
    select: { purchasePrice: true, quantityInBase: true },
  });
  const base = units.find((unit) => unit.quantityInBase.eq(1)) ?? units[0];
  if (!base || base.quantityInBase.lte(0)) return new Prisma.Decimal(0);
  return new Prisma.Decimal(base.purchasePrice).div(base.quantityInBase).toDecimalPlaces(2);
}

export async function previewSaleShortage(input: {
  db?: Db;
  itemId: string;
  unitId: string;
  quantity: Prisma.Decimal;
  locationId?: string | null;
  extraOnHandBase?: Prisma.Decimal;
}): Promise<StockShortage | null> {
  const db = input.db ?? prisma;
  const unit = await db.itemUnit.findFirst({
    where: { id: input.unitId, itemId: input.itemId },
    include: { item: { select: { name: true, units: { select: { label: true, quantityInBase: true }, orderBy: { sortOrder: "asc" } } } } },
  });
  if (!unit) return null;
  const locationId = input.locationId || DEFAULT_LOCATION_ID;
  const requestedBase = input.quantity.mul(unit.quantityInBase);
  const available = (await onHandBase(db, input.itemId, locationId)).add(input.extraOnHandBase ?? 0);
  if (available.gte(requestedBase)) return null;
  const baseUnit = unit.item.units.find((row) => row.quantityInBase.eq(1)) ?? unit.item.units[0];
  return {
    itemId: input.itemId,
    itemName: unit.item.name,
    locationId,
    onHandBase: qtyText(available),
    requestedBase: qtyText(requestedBase),
    unitLabel: unit.label,
    requestedQty: qtyText(input.quantity),
    baseUnitLabel: baseUnit?.label ?? unit.label,
  };
}

export async function lockStockKeys(
  db: Db,
  pairs: Array<{ itemId: string; locationId: string }>,
): Promise<void> {
  const keys = [...new Set(pairs.map((row) => `stock:${row.itemId}:${row.locationId}`))].sort();
  for (const key of keys) await lockKey(db, key);
}

export async function assertOutboundStock(input: {
  db?: Db;
  itemId: string;
  unitId: string;
  quantity: Prisma.Decimal;
  locationId?: string | null;
  extraOnHandBase?: Prisma.Decimal;
  confirmNegativeStock?: boolean;
}): Promise<NegativeStockMode> {
  return assertOutboundStockLines({
    db: input.db,
    locationId: input.locationId,
    confirmNegativeStock: input.confirmNegativeStock,
    extraOnHandByItem: input.extraOnHandBase
      ? new Map([[input.itemId, input.extraOnHandBase]])
      : undefined,
    lines: [{ itemId: input.itemId, unitId: input.unitId, quantity: input.quantity }],
  });
}

export async function assertOutboundStockLines(input: {
  db?: Db;
  locationId?: string | null;
  confirmNegativeStock?: boolean;
  extraOnHandByItem?: Map<string, Prisma.Decimal>;
  lines: Array<{ itemId: string; unitId: string; quantity: Prisma.Decimal }>;
}): Promise<NegativeStockMode> {
  const db = input.db ?? prisma;
  const settings = await loadShopSettings(db);
  const locationId = input.locationId || DEFAULT_LOCATION_ID;
  const grouped = new Map<string, { itemId: string; unitId: string; quantity: Prisma.Decimal; requestedBase: Prisma.Decimal }>();
  for (const line of input.lines) {
    const unit = await db.itemUnit.findFirst({
      where: { id: line.unitId, itemId: line.itemId },
      select: { quantityInBase: true },
    });
    if (!unit) continue;
    const requestedBase = line.quantity.mul(unit.quantityInBase);
    const current = grouped.get(line.itemId);
    if (current) {
      current.requestedBase = current.requestedBase.add(requestedBase);
      current.quantity = current.requestedBase;
    } else {
      grouped.set(line.itemId, {
        itemId: line.itemId,
        unitId: line.unitId,
        quantity: requestedBase,
        requestedBase,
      });
    }
  }
  const shortages: StockShortage[] = [];
  for (const row of grouped.values()) {
    const item = await db.item.findUnique({
      where: { id: row.itemId },
      select: { name: true, units: { select: { label: true, quantityInBase: true }, orderBy: { sortOrder: "asc" } } },
    });
    if (!item) continue;
    const unit = await db.itemUnit.findFirst({ where: { id: row.unitId, itemId: row.itemId }, select: { label: true } });
    const available = (await onHandBase(db, row.itemId, locationId)).add(input.extraOnHandByItem?.get(row.itemId) ?? 0);
    if (available.gte(row.requestedBase)) continue;
    const baseUnit = item.units.find((entry) => entry.quantityInBase.eq(1)) ?? item.units[0];
    shortages.push({
      itemId: row.itemId,
      itemName: item.name,
      locationId,
      onHandBase: qtyText(available),
      requestedBase: qtyText(row.requestedBase),
      unitLabel: unit?.label ?? "",
      requestedQty: qtyText(row.quantity),
      baseUnitLabel: baseUnit?.label ?? unit?.label ?? "",
    });
  }
  if (shortages.length === 0) return settings.negativeStockMode;
  if (settings.negativeStockMode === "BLOCK") {
    throw new RequestError(409, `${shortages[0]!.itemName} — FIFO ကုန်လက်ကျန် မလုံလောက်ပါ`);
  }
  if (settings.negativeStockMode === "WARN" && !input.confirmNegativeStock) {
    throw new NegativeStockWarning(shortages);
  }
  return settings.negativeStockMode;
}

export async function assertInboundRemoval(input: {
  db?: Db;
  locationId?: string | null;
  confirmNegativeStock?: boolean;
  lines: Array<{ itemId: string; unitId: string; quantity: Prisma.Decimal }>;
}): Promise<NegativeStockMode> {
  return assertOutboundStockLines(input);
}

export function sendStockError(res: { status: (code: number) => { json: (body: unknown) => unknown } }, error: unknown): boolean {
  if (error instanceof NegativeStockWarning) {
    res.status(409).json({ error: error.message, code: "NEGATIVE_STOCK_WARN", shortages: error.shortages });
    return true;
  }
  if (error instanceof RequestError) {
    res.status(error.status).json({ error: error.message });
    return true;
  }
  return false;
}
