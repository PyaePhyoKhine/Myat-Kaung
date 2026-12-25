import { Prisma, PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import os from "node:os";
import { prismaConnectionString } from "./disposableDatabase.js";

const connectionString = prismaConnectionString();

/** The URL this process already used to open PostgreSQL. Password stays in the URL and must not be logged. */
export function connectedDatabaseUrl(): string {
  return connectionString;
}
const connectionLimit = Number(new URL(connectionString).searchParams.get("connection_limit"));
const max = Number.isInteger(connectionLimit) && connectionLimit > 0
  ? connectionLimit
  : os.cpus().length * 2 + 1;
export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString, max, connectionTimeoutMillis: 5_000, idleTimeoutMillis: 300_000, allowExitOnIdle: true }),
});

export type Db = Prisma.TransactionClient | PrismaClient;

/**
 * Holds a transaction-scoped PostgreSQL advisory lock.
 * The lock lasts until the surrounding transaction commits or rolls back.
 * Two server processes can take the same key safely; an in-memory queue cannot.
 */
export async function lockKey(db: Db, key: string): Promise<void> {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(872014, hashtext(${key}))`;
}

export async function runTx<T>(db: Db, fn: (tx: Db) => Promise<T>, timeout = 20_000): Promise<T> {
  if (db === prisma) {
    return prisma.$transaction((tx) => fn(tx), { timeout, maxWait: 10_000 });
  }
  return fn(db);
}
