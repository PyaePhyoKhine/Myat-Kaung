import { Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";

export const DEFAULT_LOCATION_ID = "loc_main";

export const LOCATION_SEEDS = [
  { id: "loc_main", code: "MAIN", name: "ပင်ရင်းဆိုင်", kind: "SHOP", isDefault: true, sortOrder: 0 },
  { id: "loc_br01", code: "BR01", name: "ဆိုင်ခွဲ-၀၁", kind: "SHOP", isDefault: false, sortOrder: 1 },
  { id: "loc_wh01", code: "WH01", name: "ဂိုဒေါင်-၀၁", kind: "WAREHOUSE", isDefault: false, sortOrder: 2 },
  { id: "loc_wh02", code: "WH02", name: "ဂိုဒေါင်-၀၂", kind: "WAREHOUSE", isDefault: false, sortOrder: 3 },
] as const;

type Db = Prisma.TransactionClient | typeof prisma;

/** Creates a missing seed location. Existing rows and voucher locations stay as stored. */
export async function ensureInventoryLocations() {
  for (const row of LOCATION_SEEDS) {
    const existing = await prisma.inventoryLocation.findUnique({ where: { id: row.id }, select: { id: true } });
    if (existing) continue;
    try {
      await prisma.inventoryLocation.create({ data: { ...row, active: true } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") continue;
      throw error;
    }
  }
}

export async function resolveLocationId(id?: string | null): Promise<string> {
  if (id) {
    const row = await prisma.inventoryLocation.findFirst({
      where: { id, active: true },
      select: { id: true },
    });
    if (!row) throw new Error("ဂိုဒေါင် မတွေ့ပါ");
    return row.id;
  }
  const fallback = await prisma.inventoryLocation.findFirst({
    where: { isDefault: true, active: true },
    select: { id: true },
  });
  return fallback?.id ?? DEFAULT_LOCATION_ID;
}

export async function onHandBase(db: Db, itemId: string, locationId: string) {
  const bal = await db.stockLedgerEntry.aggregate({
    where: { itemId, locationId },
    _sum: { qtyBase: true },
  });
  return new Prisma.Decimal(bal._sum.qtyBase ?? 0);
}
