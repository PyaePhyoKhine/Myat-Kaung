import { Prisma } from "@prisma/client";
import { roundedMoney } from "./postingGuard.js";

/** Base-unit price used only to decide whether a purchase changed the price. */
export function comparableBasePrice(unitPrice: Prisma.Decimal, quantityInBase: Prisma.Decimal): Prisma.Decimal {
  return roundedMoney(unitPrice.div(quantityInBase));
}

/** Convert a line price into another unit. Full precision until the final 2-decimal money round. */
export function convertUnitPrice(
  unitPrice: Prisma.Decimal,
  sourceQuantityInBase: Prisma.Decimal,
  targetQuantityInBase: Prisma.Decimal,
): Prisma.Decimal {
  return roundedMoney(unitPrice.div(sourceQuantityInBase).mul(targetQuantityInBase));
}

/**
 * Lines must already be oldest to newest.
 * A row is a change when its rounded base price differs from the immediately preceding purchase.
 * The first purchase is a change. At most five changes are returned, newest first.
 */
export function latestPriceChanges<T>(lines: readonly T[], basePrice: (line: T) => Prisma.Decimal): T[] {
  const changes: T[] = [];
  let previous: Prisma.Decimal | null = null;
  for (const line of lines) {
    const base = basePrice(line);
    if (previous == null || !base.eq(previous)) changes.push(line);
    previous = base;
  }
  return changes.slice(-5).reverse();
}
