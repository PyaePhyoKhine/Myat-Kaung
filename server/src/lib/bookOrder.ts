import { Prisma } from "@prisma/client";
import type { Db } from "./prisma.js";
import { lockKey } from "./prisma.js";

export type BookOrderKind = "purchase" | "sale";

type SessionLine = {
  id: string;
  bookOrder: number | null;
  createdAt: Date;
  buyerId: string | null;
};

function dateKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function compareLines(a: SessionLine, b: SessionLine): number {
  const aOrdered = a.bookOrder != null;
  const bOrdered = b.bookOrder != null;
  if (aOrdered && bOrdered && a.bookOrder !== b.bookOrder) return a.bookOrder! - b.bookOrder!;
  if (aOrdered !== bOrdered) return aOrdered ? -1 : 1;
  const created = a.createdAt.getTime() - b.createdAt.getTime();
  if (created !== 0) return created;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

async function loadSessionLines(tx: Db, kind: BookOrderKind, date: Date, sequence: number): Promise<SessionLine[]> {
  if (kind === "purchase") {
    const rows = await tx.purchaseLine.findMany({
      where: { transaction: { purchaseDate: date, sequence, entrySource: "GRID" } },
      select: { id: true, bookOrder: true, createdAt: true, transaction: { select: { buyerId: true } } },
    });
    return rows.map((row) => ({
      id: row.id,
      bookOrder: row.bookOrder,
      createdAt: row.createdAt,
      buyerId: row.transaction.buyerId,
    }));
  }
  const rows = await tx.saleLine.findMany({
    where: { transaction: { saleDate: date, sequence, entrySource: "GRID" } },
    select: { id: true, bookOrder: true, createdAt: true, transaction: { select: { buyerId: true } } },
  });
  return rows.map((row) => ({
    id: row.id,
    bookOrder: row.bookOrder,
    createdAt: row.createdAt,
    buyerId: row.transaction.buyerId,
  }));
}

async function writeBookOrders(
  tx: Db,
  table: "purchase_lines" | "sale_lines",
  changes: Array<{ id: string; bookOrder: number }>,
): Promise<void> {
  if (changes.length === 0) return;
  const values = Prisma.join(changes.map((row) => Prisma.sql`(${row.id}::text, ${row.bookOrder}::int)`));
  await tx.$executeRaw`
    UPDATE ${Prisma.raw(table)} AS line
    SET book_order = v.book_order
    FROM (VALUES ${values}) AS v(id, book_order)
    WHERE line.id = v.id
  `;
}

export async function applyBookOrder(
  tx: Db,
  input: {
    kind: BookOrderKind;
    date: Date;
    sequence: number;
    lineIds: string[];
    isVisible: (buyerId: string | null) => boolean;
  },
): Promise<{ updated: number; ignored: number }> {
  const prefix = input.kind === "purchase" ? "purchase-book" : "sale-book";
  await lockKey(tx, `${prefix}:${dateKey(input.date)}:${input.sequence}`);
  const loaded = await loadSessionLines(tx, input.kind, input.date, input.sequence);
  const current = loaded.sort(compareLines);
  const byId = new Map(current.map((line) => [line.id, line]));
  const seen = new Set<string>();
  const picked: SessionLine[] = [];
  let ignored = 0;
  for (const id of input.lineIds) {
    const line = byId.get(id);
    if (!line || seen.has(id) || !input.isVisible(line.buyerId)) {
      ignored += 1;
      continue;
    }
    seen.add(id);
    picked.push(line);
  }
  const next = current.slice();
  const slots: number[] = [];
  for (let index = 0; index < current.length; index += 1) {
    if (seen.has(current[index]!.id)) slots.push(index);
  }
  for (let index = 0; index < picked.length; index += 1) {
    next[slots[index]!] = picked[index]!;
  }
  const changes: Array<{ id: string; bookOrder: number }> = [];
  for (let index = 0; index < next.length; index += 1) {
    const bookOrder = index + 1;
    if (next[index]!.bookOrder !== bookOrder) changes.push({ id: next[index]!.id, bookOrder });
  }
  const table = input.kind === "purchase" ? "purchase_lines" : "sale_lines";
  await writeBookOrders(tx, table, changes);
  return { updated: changes.length, ignored };
}
