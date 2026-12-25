import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma.js";
import {
  moduleAllows,
  accountDisabled,
  resolvePermissions,
  type ModuleKey,
  type UserPermissions,
} from "../lib/permissions.js";

export type AppRole = "ADMIN" | "ENTRY" | "READ_ONLY";

export type AuthPayload = {
  sub: string;
  email: string;
  role: AppRole;
  buyerId: string | null;
  permissions: UserPermissions;
};

export function normalizeRole(r: string | undefined | null): AppRole | null {
  const s = String(r ?? "")
    .trim()
    .toUpperCase();
  if (s === "READ_ONLY" || s === "ENTRY" || s === "ADMIN") return s;
  return null;
}

export function getAuth(req: Request): AuthPayload {
  const a = (req as Request & { auth?: AuthPayload }).auth;
  if (!a) {
    throw new Error("Not authenticated");
  }
  return a;
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
  const secret = process.env.JWT_SECRET;
  if (!token || !secret) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  try {
    const payload = jwt.verify(token, secret) as jwt.JwtPayload & {
      email?: string;
      role?: string;
      tokenVersion?: number;
    };
    const sub = payload.sub;
    if (!sub) {
      return res.status(401).json({ error: "Invalid token" });
    }
    const tokenVersion = typeof payload.tokenVersion === "number" ? payload.tokenVersion : 0;
    void prisma.user
      .findUnique({
        where: { id: String(sub) },
        select: {
          id: true,
          email: true,
          role: true,
          permissions: true,
          tokenVersion: true,
          buyer: { select: { id: true } },
        },
      })
      .then((user) => {
        if (!user) return res.status(401).json({ error: "Unauthorized" });
        if (user.tokenVersion !== tokenVersion) {
          return res.status(401).json({ error: "Unauthorized" });
        }
        if (accountDisabled(user.permissions)) {
          return res.status(401).json({ error: "အကောင့် ပိတ်ထားပါသည်" });
        }
        const role = normalizeRole(user.role);
        if (!role) return res.status(401).json({ error: "အကောင့် အခန်းကဏ္ဍ မမှန်ပါ" });
        (req as Request & { auth?: AuthPayload }).auth = {
          sub: user.id,
          email: user.email,
          role,
          buyerId: user.buyer?.id ?? null,
          permissions: resolvePermissions(role, user.permissions),
        };
        next();
      })
      .catch(next);
  } catch {
    return res.status(401).json({ error: "Invalid token" });
  }
}

export function requireModule(module: ModuleKey) {
  return (req: Request, res: Response, next: NextFunction) => {
    const auth = (req as Request & { auth?: AuthPayload }).auth;
    if (!auth) return res.status(401).json({ error: "Unauthorized" });
    const write = !["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase());
    if (!moduleAllows(auth, module, write)) {
      return res.status(403).json({ error: write ? "ဒီအပိုင်းကို ပြင်ခွင့်မရှိပါ" : "ဒီအပိုင်းကို သုံးခွင့်မရှိပါ" });
    }
    next();
  };
}

/** POST/PUT/PATCH/DELETE အတွက် READ_ONLY ကို ပိတ်ပါတယ်။ */
export function forbidReadOnlyWrites(req: Request, res: Response, next: NextFunction) {
  const m = req.method.toUpperCase();
  if (m === "GET" || m === "HEAD" || m === "OPTIONS") {
    return next();
  }
  const auth = (req as Request & { auth?: AuthPayload }).auth;
  if (!auth) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  if (auth.role === "READ_ONLY") {
    return res
      .status(403)
      .json({ error: "ဖတ်ရှုသာခွင့်ရသူ (read-only) — ပြင်ခွင့် မရှိပါ" });
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const auth = (req as Request & { auth?: AuthPayload }).auth;
  if (!auth) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  if (auth.role !== "ADMIN") {
    return res.status(403).json({ error: "Admin သာခွင့်ရှိပါတယ်" });
  }
  next();
}
