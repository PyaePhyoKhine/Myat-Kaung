import { Prisma } from "@prisma/client";
import { parseDateOnly } from "./dates.js";
import { prisma } from "./prisma.js";

export const PAYMENT_LIST_LIMIT_DEFAULT = 500;
export type PaymentAccountSummary = {
  moneyAccountId: string | null;
  name: string;
  kind: "CASH" | "BANK";
  total: string;
  count: number;
};

export function moneyText(value: Prisma.Decimal | string | number | null | undefined): string {
  return new Prisma.Decimal(value ?? 0).toFixed(2);
}

/** Inclusive paymentDate bounds, plus an optional money account id. */
export function paymentRangeWhere(input: { from?: string; to?: string; moneyAccountId?: string }): {
  paymentDate?: { gte?: Date; lte?: Date };
  moneyAccountId?: string;
} {
  const where: { paymentDate?: { gte?: Date; lte?: Date }; moneyAccountId?: string } = {};
  if (input.from || input.to) {
    where.paymentDate = {};
    if (input.from) where.paymentDate.gte = parseDateOnly(input.from);
    if (input.to) where.paymentDate.lte = parseDateOnly(input.to);
  }
  if (input.moneyAccountId) where.moneyAccountId = input.moneyAccountId;
  return where;
}

export type PaymentGroupRow = {
  paymentDate: string;
  partyId: string;
  partyName: string;
  total: string;
  count: number;
  paymentIds: string[];
};

function paymentDateKey(value: Date | string): string {
  if (typeof value === "string") return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

export async function queryPaymentDatePartyGroups(input: {
  kind: "sale" | "purchase";
  from?: string;
  to?: string;
  moneyAccountId?: string;
  partyId?: string;
  buyerId?: string;
}): Promise<PaymentGroupRow[]> {
  const paymentTable = Prisma.raw(input.kind === "sale" ? "sale_payments" : "purchase_payments");
  const txTable = Prisma.raw(input.kind === "sale" ? "sale_transactions" : "purchase_transactions");
  const partyTable = Prisma.raw(input.kind === "sale" ? "customers" : "suppliers");
  const partyCol = Prisma.raw(input.kind === "sale" ? "customer_id" : "supplier_id");
  const filters: Prisma.Sql[] = [];
  if (input.from) filters.push(Prisma.sql`p.payment_date >= ${parseDateOnly(input.from)}`);
  if (input.to) filters.push(Prisma.sql`p.payment_date <= ${parseDateOnly(input.to)}`);
  if (input.moneyAccountId) filters.push(Prisma.sql`p.money_account_id = ${input.moneyAccountId}`);
  if (input.partyId) filters.push(Prisma.sql`t.${partyCol} = ${input.partyId}`);
  if (input.buyerId) filters.push(Prisma.sql`t.buyer_id = ${input.buyerId}`);
  const where = filters.length ? Prisma.sql`WHERE ${Prisma.join(filters, " AND ")}` : Prisma.empty;
  const rows = await prisma.$queryRaw<
    Array<{
      payment_date: Date | string;
      party_id: string;
      party_name: string;
      total: Prisma.Decimal | string;
      count: number | bigint;
      payment_ids: string[];
    }>
  >(Prisma.sql`
    SELECT
      p.payment_date,
      t.${partyCol} AS party_id,
      party.name AS party_name,
      SUM(p.amount) AS total,
      COUNT(*)::int AS count,
      ARRAY_AGG(p.id ORDER BY p.created_at DESC) AS payment_ids
    FROM ${paymentTable} p
    JOIN ${txTable} t ON t.id = p.transaction_id
    JOIN ${partyTable} party ON party.id = t.${partyCol}
    ${where}
    GROUP BY p.payment_date, t.${partyCol}, party.name
    ORDER BY p.payment_date DESC, party.name ASC
  `);
  return rows.map((row) => ({
    paymentDate: paymentDateKey(row.payment_date),
    partyId: row.party_id,
    partyName: row.party_name,
    total: moneyText(row.total),
    count: Number(row.count),
    paymentIds: row.payment_ids ?? [],
  }));
}

export function groupPaymentsByDateParty(
  rows: Array<{
    id: string;
    paymentDate: string;
    amount: string;
    partyId: string;
    partyName: string;
  }>,
): PaymentGroupRow[] {
  const map = new Map<string, { paymentDate: string; partyId: string; partyName: string; total: Prisma.Decimal; paymentIds: string[] }>();
  for (const row of rows) {
    const key = `${row.paymentDate}|${row.partyId}`;
    const current = map.get(key) ?? {
      paymentDate: row.paymentDate,
      partyId: row.partyId,
      partyName: row.partyName,
      total: new Prisma.Decimal(0),
      paymentIds: [],
    };
    current.total = current.total.add(new Prisma.Decimal(row.amount));
    current.paymentIds.push(row.id);
    map.set(key, current);
  }
  return [...map.values()]
    .map((row) => ({
      paymentDate: row.paymentDate,
      partyId: row.partyId,
      partyName: row.partyName,
      total: moneyText(row.total),
      count: row.paymentIds.length,
      paymentIds: row.paymentIds,
    }))
    .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate) || a.partyName.localeCompare(b.partyName, "my"));
}

export function summarizeAccounts(
  groups: Array<{
    moneyAccountId: string | null;
    _sum: { amount: Prisma.Decimal | null };
    _count: { _all: number };
  }>,
  accounts: Array<{ id: string; name: string; kind: string }>,
): PaymentAccountSummary[] {
  const byId = new Map(accounts.map((row) => [row.id, row]));
  const rows = groups.map((group) => {
    const total = moneyText(group._sum.amount);
    const count = group._count._all;
    const account = group.moneyAccountId ? byId.get(group.moneyAccountId) : undefined;
    return {
      moneyAccountId: group.moneyAccountId,
      name: account?.name ?? (group.moneyAccountId ? "" : "ငွေသား"),
      kind: account?.kind === "BANK" ? ("BANK" as const) : ("CASH" as const),
      total,
      count,
    };
  });
  rows.sort((a, b) => {
    if (a.moneyAccountId == null && b.moneyAccountId != null) return -1;
    if (a.moneyAccountId != null && b.moneyAccountId == null) return 1;
    return a.name.localeCompare(b.name, "my");
  });
  return rows;
}
