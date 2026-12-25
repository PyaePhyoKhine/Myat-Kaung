import type { Request } from "express";
import { getAuth } from "../middleware/auth.js";
import { prisma, type Db } from "./prisma.js";

export async function auditFromRequest(
  req: Request,
  action: "CREATE" | "UPDATE" | "DELETE",
  resource: string,
  resourceId?: string | null,
  details?: Record<string, unknown>,
  db: Db = prisma,
): Promise<void> {
  try {
    const { sub, email } = getAuth(req);
    await db.auditLog.create({
      data: {
        userId: sub,
        userEmail: email,
        action,
        resource,
        resourceId: resourceId ?? null,
        details: details != null ? JSON.stringify(details) : null,
      },
    });
  } catch (e) {
    if (db !== prisma) throw e;
    console.error("auditLog failed", e);
  }
}
