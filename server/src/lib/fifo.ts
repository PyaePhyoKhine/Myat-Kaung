import { Prisma } from "@prisma/client";
import { RequestError } from "./http.js";
import { DEFAULT_LOCATION_ID } from "./inventory.js";
import { provisionalBaseCost } from "./negativeStock.js";
import { lockKey, prisma, type Db } from "./prisma.js";
import { loadShopSettings } from "./shopSettings.js";

const SALE_LINE = "SALE_LINE";
const LOAN_LINE = "LOAN_LINE";

type MemLayer = {
  locationId: string;
  receivedOn: string;
  sortKey: string;
  sourceType: string;
  sourceId: string;
  originType: string;
  originId: string;
  qty: Prisma.Decimal;
  cost: Prisma.Decimal;
};

type InEvent = {
  kind: "in";
  day: string;
  sequence: number;
  sortOrder: number;
  id: string;
  locationId: string;
  qty: Prisma.Decimal;
  cost: Prisma.Decimal;
  sourceType: string;
  sourceId: string;
};

type OutEvent = {
  kind: "out";
  day: string;
  sequence: number;
  sortOrder: number;
  id: string;
  locationId: string;
  qty: Prisma.Decimal;
  sourceType: string;
  sourceId: string;
};

type MoveEvent = {
  kind: "move";
  day: string;
  sequence: number;
  sortOrder: number;
  id: string;
  fromLocationId: string;
  toLocationId: string;
  qty: Prisma.Decimal;
};

type PullEvent = {
  kind: "pull";
  day: string;
  sequence: number;
  sortOrder: number;
  id: string;
  locationId: string;
  qty: Prisma.Decimal;
  originType: string;
  originId: string;
};

type RestoreEvent = {
  kind: "restore";
  day: string;
  sequence: number;
  sortOrder: number;
  id: string;
  locationId: string;
  qty: Prisma.Decimal;
  saleLineId: string;
  confirmedCost: Prisma.Decimal | null;
};

type CostEvent = InEvent | OutEvent | MoveEvent | PullEvent | RestoreEvent;

function money(value: Prisma.Decimal): Prisma.Decimal {
  return new Prisma.Decimal(value.toDecimalPlaces(2).toString());
}

function qtyOf(value: Prisma.Decimal): Prisma.Decimal {
  return new Prisma.Decimal(value.toDecimalPlaces(6).toString());
}

function dayKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function pad(value: number): string {
  return String(value).padStart(8, "0");
}

function portion(cost: Prisma.Decimal, qty: Prisma.Decimal, take: Prisma.Decimal): Prisma.Decimal {
  if (take.eq(qty)) return cost;
  const rounded = money(cost.mul(take).div(qty));
  return rounded.gt(cost) ? cost : rounded;
}

function netShares(
  lines: { id: string; transactionId: string; lineAmount: Prisma.Decimal }[],
  totalOf: Map<string, Prisma.Decimal>,
): Map<string, Prisma.Decimal> {
  const grouped = new Map<string, { id: string; lineAmount: Prisma.Decimal }[]>();
  for (const line of lines) {
    const list = grouped.get(line.transactionId) ?? [];
    list.push(line);
    grouped.set(line.transactionId, list);
  }
  const shares = new Map<string, Prisma.Decimal>();
  for (const [transactionId, group] of grouped) {
    const gross = group.reduce((sum, line) => sum.add(line.lineAmount), new Prisma.Decimal(0));
    const total = totalOf.get(transactionId) ?? new Prisma.Decimal(0);
    let used = new Prisma.Decimal(0);
    // The last line takes the rest. When rounding up earlier lines leaves it below zero,
    // round the running total instead: no share is negative and the sum stays exact.
    const leading = group.slice(0, -1).reduce((sum, line) => sum.add(money(line.lineAmount.mul(total).div(gross.gt(0) ? gross : 1))), new Prisma.Decimal(0));
    const overshoots = gross.gt(0) && leading.gt(total);
    let running = new Prisma.Decimal(0);
    group.forEach((line, index) => {
      let share = new Prisma.Decimal(0);
      if (gross.gt(0) && total.gt(0)) {
        if (overshoots) {
          const before = money(running.mul(total).div(gross));
          running = running.add(line.lineAmount);
          share = money(running.mul(total).div(gross)).sub(before);
        } else if (index === group.length - 1) share = money(total.sub(used));
        else {
          share = money(line.lineAmount.mul(total).div(gross));
          used = used.add(share);
        }
      }
      shares.set(line.id, share);
    });
  }
  return shares;
}

async function eventsForItem(db: Db, itemId: string): Promise<CostEvent[]> {
  const purchaseLines = await db.purchaseLine.findMany({
    where: { itemId },
    select: {
      id: true,
      transactionId: true,
      quantity: true,
      sortOrder: true,
      loanLineId: true,
      unit: { select: { quantityInBase: true } },
      transaction: {
        select: { id: true, purchaseDate: true, sequence: true, totalAmount: true, locationId: true },
      },
    },
  });
  const purchaseIds = [...new Set(purchaseLines.map((line) => line.transactionId))];
  const purchaseSiblings = purchaseIds.length
    ? await db.purchaseLine.findMany({
        where: { transactionId: { in: purchaseIds } },
        select: { id: true, transactionId: true, lineAmount: true },
      })
    : [];
  const purchaseTotals = new Map(purchaseLines.map((line) => [line.transaction.id, line.transaction.totalAmount]));
  const purchaseShare = netShares(purchaseSiblings, purchaseTotals);

  const openingLines = await db.openingStockLine.findMany({
    where: { itemId },
    select: {
      id: true,
      qtyBase: true,
      lineAmount: true,
      sortOrder: true,
      voucher: { select: { voucherDate: true, sequence: true, locationId: true } },
    },
  });
  const saleLines = await db.saleLine.findMany({
    where: { itemId },
    select: {
      id: true,
      quantity: true,
      sortOrder: true,
      loanLineId: true,
      unit: { select: { quantityInBase: true } },
      transaction: { select: { saleDate: true, sequence: true, locationId: true } },
    },
  });
  const loanLines = await db.loanLine.findMany({
    where: { itemId },
    select: {
      id: true,
      remainingQtyBase: true,
      convertedQty: true,
      quantity: true,
      qtyBase: true,
      sortOrder: true,
      provisionalUnitCost: true,
      voucher: { select: { partyType: true, loanDate: true, sequence: true, locationId: true } },
    },
  });
  const adjustments = await db.stockAdjustment.findMany({
    where: { itemId },
    select: {
      id: true,
      adjustmentDate: true,
      quantity: true,
      qtyBaseSigned: true,
      unitCost: true,
      costConfirmed: true,
      locationId: true,
    },
  });
  const salesReturns = await db.salesReturnLine.findMany({
    where: { itemId },
    select: {
      id: true,
      saleLineId: true,
      quantity: true,
      sortOrder: true,
      confirmedUnitCost: true,
      costConfirmed: true,
      unit: { select: { quantityInBase: true } },
      return: { select: { returnDate: true, sequence: true, locationId: true } },
    },
  });
  const purchaseReturns = await db.purchaseReturnLine.findMany({
    where: { itemId },
    select: {
      id: true,
      purchaseLineId: true,
      quantity: true,
      sortOrder: true,
      unit: { select: { quantityInBase: true } },
      return: { select: { returnDate: true, sequence: true, locationId: true } },
    },
  });
  const transfers = await db.stockTransferLine.findMany({
    where: { itemId },
    select: {
      id: true,
      qtyBase: true,
      sortOrder: true,
      transfer: { select: { transferDate: true, sequence: true, fromLocationId: true, toLocationId: true } },
    },
  });

  const events: CostEvent[] = [];
  for (const line of purchaseLines) {
    const qty = qtyOf(line.quantity.mul(line.unit.quantityInBase));
    if (qty.lte(0)) continue;
    events.push({
      kind: "in",
      day: dayKey(line.transaction.purchaseDate),
      sequence: line.transaction.sequence,
      sortOrder: line.sortOrder,
      id: line.id,
      locationId: line.transaction.locationId ?? DEFAULT_LOCATION_ID,
      qty,
      cost: purchaseShare.get(line.id) ?? new Prisma.Decimal(0),
      sourceType: "PURCHASE_LINE",
      sourceId: line.id,
    });
  }
  for (const line of openingLines) {
    const qty = qtyOf(line.qtyBase);
    if (qty.lte(0)) continue;
    events.push({
      kind: "in",
      day: dayKey(line.voucher.voucherDate),
      sequence: line.voucher.sequence,
      sortOrder: line.sortOrder,
      id: line.id,
      locationId: line.voucher.locationId,
      qty,
      cost: money(line.lineAmount),
      sourceType: "OPENING_LINE",
      sourceId: line.id,
    });
  }
  for (const line of saleLines) {
    if (line.loanLineId) continue;
    const qty = qtyOf(line.quantity.mul(line.unit.quantityInBase));
    if (qty.lte(0)) continue;
    events.push({
      kind: "out",
      day: dayKey(line.transaction.saleDate),
      sequence: line.transaction.sequence,
      sortOrder: line.sortOrder,
      id: line.id,
      locationId: line.transaction.locationId ?? DEFAULT_LOCATION_ID,
      qty,
      sourceType: SALE_LINE,
      sourceId: line.id,
    });
  }
  for (const line of loanLines) {
    const remaining = qtyOf(line.remainingQtyBase);
    const converted = qtyOf(line.qtyBase.sub(line.remainingQtyBase));
    if (line.voucher.partyType === "CUSTOMER") {
      const convertedBase = line.quantity.gt(0) ? qtyOf(line.qtyBase.mul(line.convertedQty).div(line.quantity)) : new Prisma.Decimal(0);
      const qty = qtyOf(remaining.add(convertedBase));
      if (qty.lte(0)) continue;
      events.push({
        kind: "out",
        day: dayKey(line.voucher.loanDate),
        sequence: line.voucher.sequence,
        sortOrder: line.sortOrder,
        id: line.id,
        locationId: line.voucher.locationId,
        qty,
        sourceType: LOAN_LINE,
        sourceId: line.id,
      });
    } else if (remaining.gt(0)) {
      const unitCost = line.provisionalUnitCost ?? new Prisma.Decimal(0);
      events.push({
        kind: "in",
        day: dayKey(line.voucher.loanDate),
        sequence: line.voucher.sequence,
        sortOrder: line.sortOrder,
        id: line.id,
        locationId: line.voucher.locationId,
        qty: remaining,
        cost: money(remaining.mul(unitCost)),
        sourceType: LOAN_LINE,
        sourceId: line.id,
      });
    }
  }
  for (const row of adjustments) {
    const qty = qtyOf(row.qtyBaseSigned.abs());
    if (qty.lte(0)) continue;
    const locationId = row.locationId ?? DEFAULT_LOCATION_ID;
    if (row.qtyBaseSigned.gt(0)) {
      if (!row.costConfirmed || row.unitCost == null) continue;
      events.push({
        kind: "in",
        day: dayKey(row.adjustmentDate),
        sequence: 0,
        sortOrder: 0,
        id: row.id,
        locationId,
        qty,
        cost: money(row.quantity.mul(row.unitCost)),
        sourceType: "ADJUSTMENT",
        sourceId: row.id,
      });
    } else {
      events.push({
        kind: "out",
        day: dayKey(row.adjustmentDate),
        sequence: 0,
        sortOrder: 0,
        id: row.id,
        locationId,
        qty,
        sourceType: "ADJUSTMENT",
        sourceId: row.id,
      });
    }
  }
  for (const line of salesReturns) {
    const qty = qtyOf(line.quantity.mul(line.unit.quantityInBase));
    if (qty.lte(0)) continue;
    events.push({
      kind: "restore",
      day: dayKey(line.return.returnDate),
      sequence: line.return.sequence,
      sortOrder: line.sortOrder,
      id: line.id,
      locationId: line.return.locationId,
      qty,
      saleLineId: line.saleLineId,
      confirmedCost:
        line.costConfirmed && line.confirmedUnitCost != null ? money(line.quantity.mul(line.confirmedUnitCost)) : null,
    });
  }
  for (const line of purchaseReturns) {
    const qty = qtyOf(line.quantity.mul(line.unit.quantityInBase));
    if (qty.lte(0)) continue;
    events.push({
      kind: "pull",
      day: dayKey(line.return.returnDate),
      sequence: line.return.sequence,
      sortOrder: line.sortOrder,
      id: line.id,
      locationId: line.return.locationId,
      qty,
      originType: "PURCHASE_LINE",
      originId: line.purchaseLineId,
    });
  }
  for (const line of transfers) {
    const qty = qtyOf(line.qtyBase);
    if (qty.lte(0)) continue;
    events.push({
      kind: "move",
      day: dayKey(line.transfer.transferDate),
      sequence: line.transfer.sequence,
      sortOrder: line.sortOrder,
      id: line.id,
      fromLocationId: line.transfer.fromLocationId,
      toLocationId: line.transfer.toLocationId,
      qty,
    });
  }
  const rank = { in: 0, move: 1, out: 2, pull: 3, restore: 3 };
  events.sort((a, b) => {
    if (a.day !== b.day) return a.day < b.day ? -1 : 1;
    if (rank[a.kind] !== rank[b.kind]) return rank[a.kind] - rank[b.kind];
    if (a.sequence !== b.sequence) return a.sequence - b.sequence;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return events;
}

type Shortage = {
  locationId: string;
  sourceType: string;
  sourceId: string;
  qty: Prisma.Decimal;
  cost: Prisma.Decimal;
};

function takeLayers(
  layers: MemLayer[],
  locationId: string,
  qtyNeeded: Prisma.Decimal,
  itemLabel: string,
  shortage?: {
    allow: boolean;
    unitCost: Prisma.Decimal;
    sourceType: string;
    sourceId: string;
    bag: Shortage[];
  },
): { cost: Prisma.Decimal; pieces: MemLayer[] } {
  let left = qtyNeeded;
  let cost = new Prisma.Decimal(0);
  const pieces: MemLayer[] = [];
  const available = layers
    .filter((layer) => layer.locationId === locationId && layer.qty.gt(0))
    .sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));
  for (const layer of available) {
    if (left.lte(0)) break;
    const takeQty = left.lt(layer.qty) ? left : layer.qty;
    const takeCost = portion(layer.cost, layer.qty, takeQty);
    layer.qty = qtyOf(layer.qty.sub(takeQty));
    layer.cost = money(layer.cost.sub(takeCost));
    cost = cost.add(takeCost);
    pieces.push({
      locationId,
      receivedOn: layer.receivedOn,
      sortKey: layer.sortKey,
      sourceType: layer.sourceType,
      sourceId: layer.sourceId,
      originType: layer.originType,
      originId: layer.originId,
      qty: takeQty,
      cost: takeCost,
    });
    left = qtyOf(left.sub(takeQty));
  }
  if (left.gt(0)) {
    if (!shortage?.allow) {
      throw new RequestError(409, `${itemLabel} — FIFO ကုန်လက်ကျန် မလုံလောက်ပါ`);
    }
    const extra = money(left.mul(shortage.unitCost));
    cost = cost.add(extra);
    shortage.bag.push({
      locationId,
      sourceType: shortage.sourceType,
      sourceId: shortage.sourceId,
      qty: left,
      cost: extra,
    });
    pieces.push({
      locationId,
      receivedOn: "9999-12-31",
      sortKey: `shortage|${shortage.sourceId}`,
      sourceType: "SHORTAGE",
      sourceId: shortage.sourceId,
      originType: "SHORTAGE",
      originId: shortage.sourceId,
      qty: left,
      cost: extra,
    });
  }
  return { cost: money(cost), pieces };
}

function takeOrigin(
  layers: MemLayer[],
  locationId: string,
  originType: string,
  originId: string,
  qtyNeeded: Prisma.Decimal,
  itemLabel: string,
): { cost: Prisma.Decimal } {
  let left = qtyNeeded;
  let cost = new Prisma.Decimal(0);
  const available = layers
    .filter((layer) => layer.locationId === locationId && layer.originType === originType && layer.originId === originId && layer.qty.gt(0))
    .sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));
  for (const layer of available) {
    if (left.lte(0)) break;
    const takeQty = left.lt(layer.qty) ? left : layer.qty;
    const takeCost = portion(layer.cost, layer.qty, takeQty);
    layer.qty = qtyOf(layer.qty.sub(takeQty));
    layer.cost = money(layer.cost.sub(takeCost));
    cost = cost.add(takeCost);
    left = qtyOf(left.sub(takeQty));
  }
  if (left.gt(0)) {
    throw new RequestError(409, `${itemLabel} — မူရင်းအဝယ်အလွှာ လက်ကျန် မလုံလောက်ပါ`);
  }
  return { cost: money(cost) };
}

function restoreSold(
  layers: MemLayer[],
  issued: Map<string, MemLayer[]>,
  event: RestoreEvent,
  itemLabel: string,
): Prisma.Decimal {
  const pool = issued.get(event.saleLineId) ?? [];
  let left = event.qty;
  let cost = new Prisma.Decimal(0);
  for (const piece of pool) {
    if (left.lte(0)) break;
    if (piece.qty.lte(0)) continue;
    const takeQty = left.lt(piece.qty) ? left : piece.qty;
    const takeCost = portion(piece.cost, piece.qty, takeQty);
    piece.qty = qtyOf(piece.qty.sub(takeQty));
    piece.cost = money(piece.cost.sub(takeCost));
    const collided = layers.some((layer) => layer.locationId === event.locationId && layer.sortKey === piece.sortKey && layer.qty.gt(0));
    layers.push({
      locationId: event.locationId,
      receivedOn: piece.receivedOn,
      sortKey: collided ? `${piece.sortKey}|r${event.id}` : piece.sortKey,
      sourceType: "SALES_RETURN",
      sourceId: event.id,
      originType: piece.originType,
      originId: piece.originId,
      qty: takeQty,
      cost: takeCost,
    });
    cost = cost.add(takeCost);
    left = qtyOf(left.sub(takeQty));
  }
  if (left.gt(0)) {
    if (event.confirmedCost == null) {
      throw new RequestError(409, `${itemLabel} — မူရင်း FIFO ကုန်ကျတန်ဖိုး မတွေ့ပါ။ Admin က ကုန်ကျတန်ဖိုး အတည်ပြုပြီးမှ ဆက်ပါ`);
    }
    const confirmed = portion(event.confirmedCost, event.qty, left);
    layers.push({
      locationId: event.locationId,
      receivedOn: event.day,
      sortKey: `${event.day}|${pad(event.sequence)}|${pad(event.sortOrder)}|${event.id}|c`,
      sourceType: "SALES_RETURN",
      sourceId: event.id,
      originType: "SALES_RETURN",
      originId: event.id,
      qty: left,
      cost: confirmed,
    });
    cost = cost.add(confirmed);
  }
  return money(cost);
}

async function rebuildItem(db: Db, itemId: string, confirmNegativeStock = false): Promise<void> {
  await lockKey(db, `fifo:${itemId}`);
  const item = await db.item.findUnique({ where: { id: itemId }, select: { name: true } });
  const label = item?.name ?? itemId;
  const settings = await loadShopSettings(db);
  const postedOut = await db.inventoryCostAllocation.findMany({
    where: { itemId, sourceType: { in: [SALE_LINE, LOAN_LINE, "ADJUSTMENT"] } },
    select: { sourceType: true, sourceId: true },
  });
  const postedOutKeys = new Set(postedOut.map((row) => `${row.sourceType}:${row.sourceId}`));
  const previouslyShortSales = new Set(
    (await db.saleLine.findMany({ where: { itemId, costConfirmed: false }, select: { id: true } })).map((row) => row.id),
  );
  const previouslyShortLoans = new Set(
    (await db.loanLine.findMany({ where: { itemId, costConfirmed: false }, select: { id: true } })).map((row) => row.id),
  );
  const unitCost = await provisionalBaseCost(db, itemId);
  const events = await eventsForItem(db, itemId);
  const layers: MemLayer[] = [];
  const allocations: { sourceType: string; sourceId: string; qty: Prisma.Decimal; cost: Prisma.Decimal }[] = [];
  const issued = new Map<string, MemLayer[]>();
  const shortages: Shortage[] = [];
  let slice = 0;
  for (const event of events) {
    if (event.kind === "in") {
      let qtyLeft = event.qty;
      let costLeft = event.cost;
      for (const gap of shortages) {
        if (qtyLeft.lte(0)) break;
        if (gap.locationId !== event.locationId || gap.qty.lte(0)) continue;
        const takeQty = qtyLeft.lt(gap.qty) ? qtyLeft : gap.qty;
        const takeCost = portion(costLeft, qtyLeft, takeQty);
        const oldCost = portion(gap.cost, gap.qty, takeQty);
        const alloc = allocations.find((row) => row.sourceType === gap.sourceType && row.sourceId === gap.sourceId);
        if (alloc) alloc.cost = money(alloc.cost.sub(oldCost).add(takeCost));
        gap.qty = qtyOf(gap.qty.sub(takeQty));
        gap.cost = money(gap.cost.sub(oldCost));
        qtyLeft = qtyOf(qtyLeft.sub(takeQty));
        costLeft = money(costLeft.sub(takeCost));
      }
      if (qtyLeft.gt(0)) {
        layers.push({
          locationId: event.locationId,
          receivedOn: event.day,
          sortKey: `${event.day}|${pad(event.sequence)}|${pad(event.sortOrder)}|${event.id}`,
          sourceType: event.sourceType,
          sourceId: event.sourceId,
          originType: event.sourceType,
          originId: event.sourceId,
          qty: qtyLeft,
          cost: costLeft,
        });
      }
      continue;
    }
    if (event.kind === "out") {
      const allowShortage =
        settings.negativeStockMode === "ALLOW" ||
        confirmNegativeStock ||
        postedOutKeys.has(`${event.sourceType}:${event.sourceId}`);
      const taken = takeLayers(layers, event.locationId, event.qty, label, {
        allow: allowShortage,
        unitCost,
        sourceType: event.sourceType,
        sourceId: event.sourceId,
        bag: shortages,
      });
      allocations.push({
        sourceType: event.sourceType,
        sourceId: event.sourceId,
        qty: event.qty,
        cost: taken.cost,
      });
      if (event.sourceType === SALE_LINE) issued.set(event.id, taken.pieces.map((piece) => ({ ...piece })));
      continue;
    }
    if (event.kind === "pull") {
      const taken = takeOrigin(layers, event.locationId, event.originType, event.originId, event.qty, label);
      allocations.push({ sourceType: "PURCHASE_RETURN", sourceId: event.id, qty: event.qty, cost: taken.cost });
      continue;
    }
    if (event.kind === "restore") {
      const restored = restoreSold(layers, issued, event, label);
      allocations.push({ sourceType: "SALES_RETURN", sourceId: event.id, qty: event.qty, cost: restored });
      continue;
    }
    const taken = takeLayers(layers, event.fromLocationId, event.qty, label, {
      allow: false,
      unitCost,
      sourceType: "TRANSFER",
      sourceId: event.id,
      bag: shortages,
    });
    for (const piece of taken.pieces) {
      const collided = layers.some(
        (layer) => layer.locationId === event.toLocationId && layer.sortKey === piece.sortKey && layer.qty.gt(0),
      );
      slice += 1;
      layers.push({
        locationId: event.toLocationId,
        receivedOn: piece.receivedOn,
        sortKey: collided ? `${piece.sortKey}|m${pad(slice)}` : piece.sortKey,
        sourceType: "TRANSFER_IN",
        sourceId: event.id,
        originType: piece.originType,
        originId: piece.originId,
        qty: piece.qty,
        cost: piece.cost,
      });
    }
  }
  const remainingShortages = shortages.filter((gap) => gap.qty.gt(0));
  if (remainingShortages.length && settings.negativeStockMode !== "ALLOW" && !confirmNegativeStock) {
    const unexpected = remainingShortages.filter((gap) => {
      if (gap.sourceType === SALE_LINE) return !previouslyShortSales.has(gap.sourceId);
      if (gap.sourceType === LOAN_LINE) return !previouslyShortLoans.has(gap.sourceId);
      return true;
    });
    if (unexpected.length) {
      throw new RequestError(409, `${label} — FIFO ကုန်လက်ကျန် မလုံလောက်ပါ`);
    }
  }
  const convertedSales = await db.saleLine.findMany({
    where: { itemId, loanLineId: { not: null } },
    select: { id: true, loanLineId: true, quantity: true, unit: { select: { quantityInBase: true } } },
  });
  for (const sale of convertedSales) {
    if (!sale.loanLineId) continue;
    const loanAlloc = allocations.find((row) => row.sourceType === LOAN_LINE && row.sourceId === sale.loanLineId);
    const loan = await db.loanLine.findUnique({ where: { id: sale.loanLineId }, select: { qtyBase: true } });
    const saleQty = qtyOf(sale.quantity.mul(sale.unit.quantityInBase));
    const share = loan && loan.qtyBase.gt(0) && loanAlloc ? money(loanAlloc.cost.mul(saleQty).div(loan.qtyBase)) : new Prisma.Decimal(0);
    allocations.push({ sourceType: SALE_LINE, sourceId: sale.id, qty: saleQty, cost: share });
  }
  const shortageSaleIds = new Set(shortages.filter((gap) => gap.qty.gt(0) && gap.sourceType === SALE_LINE).map((gap) => gap.sourceId));
  const itemSales = await db.saleLine.findMany({
    where: { itemId },
    select: { id: true, costConfirmed: true, provisionalUnitCost: true },
  });
  const shortageIds: string[] = [];
  const confirmedIds: string[] = [];
  for (const sale of itemSales) {
    if (shortageSaleIds.has(sale.id)) {
      if (sale.costConfirmed !== false || sale.provisionalUnitCost == null || !sale.provisionalUnitCost.eq(unitCost)) {
        shortageIds.push(sale.id);
      }
    } else if (sale.costConfirmed !== true || sale.provisionalUnitCost != null) {
      confirmedIds.push(sale.id);
    }
  }
  if (shortageIds.length) {
    await db.saleLine.updateMany({
      where: { id: { in: shortageIds } },
      data: { costConfirmed: false, provisionalUnitCost: unitCost },
    });
  }
  if (confirmedIds.length) {
    await db.saleLine.updateMany({
      where: { id: { in: confirmedIds } },
      data: { costConfirmed: true, provisionalUnitCost: null },
    });
  }
  await db.inventoryCostAllocation.deleteMany({ where: { itemId } });
  await db.inventoryCostLayer.deleteMany({ where: { itemId } });
  const remaining = layers.filter((layer) => layer.qty.gt(0) || layer.cost.gt(0));
  if (remaining.length) {
    await db.inventoryCostLayer.createMany({
      data: remaining.map((layer) => ({
        itemId,
        locationId: layer.locationId,
        receivedOn: new Date(`${layer.receivedOn}T12:00:00.000Z`),
        sortKey: layer.sortKey,
        sourceType: layer.sourceType,
        sourceId: layer.sourceId,
        qtyRemaining: layer.qty,
        costRemaining: layer.cost,
      })),
    });
  }
  if (allocations.length) {
    await db.inventoryCostAllocation.createMany({
      data: allocations.map((row) => ({
        itemId,
        sourceType: row.sourceType,
        sourceId: row.sourceId,
        qty: row.qty,
        cost: row.cost,
      })),
    });
  }
}

/** Rebuild FIFO layers for the given items from purchase, opening, transfer, and sale documents. */
export async function replayItems(db: Db, itemIds: string[], confirmNegativeStock = false): Promise<void> {
  const ids = [...new Set(itemIds.filter(Boolean))].sort();
  for (const itemId of ids) await rebuildItem(db, itemId, confirmNegativeStock);
}

/** Rebuild FIFO layers for every item that has a costed stock document. */
export async function replayAllItems(db: Db): Promise<void> {
  const [purchases, openings, sales, transfers, adjustments, saleReturns, purchaseReturns, loans] = await Promise.all([
    db.purchaseLine.findMany({ select: { itemId: true }, distinct: ["itemId"] }),
    db.openingStockLine.findMany({ select: { itemId: true }, distinct: ["itemId"] }),
    db.saleLine.findMany({ select: { itemId: true }, distinct: ["itemId"] }),
    db.stockTransferLine.findMany({ select: { itemId: true }, distinct: ["itemId"] }),
    db.stockAdjustment.findMany({ select: { itemId: true }, distinct: ["itemId"] }),
    db.salesReturnLine.findMany({ select: { itemId: true }, distinct: ["itemId"] }),
    db.purchaseReturnLine.findMany({ select: { itemId: true }, distinct: ["itemId"] }),
    db.loanLine.findMany({ select: { itemId: true }, distinct: ["itemId"] }),
  ]);
  await replayItems(db, [
    ...purchases.map((row) => row.itemId),
    ...openings.map((row) => row.itemId),
    ...sales.map((row) => row.itemId),
    ...transfers.map((row) => row.itemId),
    ...adjustments.map((row) => row.itemId),
    ...saleReturns.map((row) => row.itemId),
    ...purchaseReturns.map((row) => row.itemId),
    ...loans.map((row) => row.itemId),
  ]);
}

export async function saleLineCost(db: Db, lineIds: string[]): Promise<Prisma.Decimal> {
  if (!lineIds.length) return new Prisma.Decimal(0);
  const sum = await db.inventoryCostAllocation.aggregate({
    where: { sourceType: SALE_LINE, sourceId: { in: lineIds } },
    _sum: { cost: true },
  });
  return money(new Prisma.Decimal(sum._sum.cost ?? 0));
}
