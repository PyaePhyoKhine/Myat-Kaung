import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { lockKey, prisma } from "../lib/prisma.js";
import { RequestError } from "../lib/http.js";
import { accountDisabled, resolvePermissions } from "../lib/permissions.js";
import { passwordPolicyError } from "../lib/passwordPolicy.js";
import {
  clearLoginFailures,
  loginBlocked,
  loginEmailKey,
  loginRateKey,
  recordLoginFailure,
} from "../lib/loginRateLimit.js";
import { recordLoginEvent } from "../lib/loginAudit.js";
import { deviceIdFrom, issueDeviceToken } from "../lib/deviceToken.js";
import { normalizeRole, requireAuth, type AuthPayload } from "../middleware/auth.js";
import type { Request, Response } from "express";

const router = Router();

/** Used when the email is unknown so bcrypt timing matches a real miss. */
const DUMMY_PASSWORD_HASH = bcrypt.hashSync("timing-dummy-password", 10);

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  name: z.string().optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  deviceToken: z.string().max(200).optional(),
});

const profileSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  permissions: true,
  tokenVersion: true,
  buyer: { select: { id: true } },
} as const;

function publicUser(user: {
  id: string;
  email: string;
  name: string | null;
  role: string;
  permissions: unknown;
  buyer: { id: string } | null;
}) {
  const role = normalizeRole(user.role);
  if (!role) throw new RequestError(403, "အကောင့် အခန်းကဏ္ဍ မမှန်ပါ");
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role,
    buyerId: user.buyer?.id ?? null,
    permissions: resolvePermissions(role, user.permissions),
  };
}

function clientIp(req: Request): string {
  return req.ip || "local";
}

router.get("/setup", async (_req: Request, res: Response) => {
  const users = await prisma.user.count();
  return res.json({ needsSetup: users === 0 });
});

router.post("/register", async (req: Request, res: Response) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const email = parsed.data.email.trim().toLowerCase();
  const { password, name } = parsed.data;
  const policy = passwordPolicyError(password, email);
  if (policy) return res.status(400).json({ error: policy });
  try {
    const user = await prisma.$transaction(async (tx) => {
      await lockKey(tx, "user-bootstrap");
      const existingUsers = await tx.user.count();
      if (existingUsers > 0) {
        throw new RequestError(403, "အကောင့်သစ်ကို Admin ကသာ ဖွင့်ပေးနိုင်ပါသည်");
      }
      const existing = await tx.user.findFirst({
        where: { email: { equals: email, mode: "insensitive" } },
        select: { id: true },
      });
      if (existing) throw new RequestError(409, "Email already registered");
      const passwordHash = await bcrypt.hash(password, 10);
      return tx.user.create({
        data: { email, passwordHash, name, role: "ADMIN" },
        select: profileSelect,
      });
    });
    const profile = publicUser(user);
    const token = signToken(user.id, user.email, profile.role, user.tokenVersion);
    return res.status(201).json({ user: profile, token });
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

router.post("/login", async (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const email = parsed.data.email.trim().toLowerCase();
  const { password } = parsed.data;
  // A browser that signed in before is counted alone; everyone else shares the email and IP limits.
  const deviceId = deviceIdFrom(email, parsed.data.deviceToken);
  const rateKeys = deviceId ? [`device:${deviceId}`] : [loginRateKey(email, clientIp(req)), loginEmailKey(email)];
  if (rateKeys.some((key) => loginBlocked(key))) {
    recordLoginEvent("blocked", email, clientIp(req));
    return res.status(429).json({ error: "ဝင်ရောက်မှု အကြိမ်များနေပါသည်။ ခဏနေမှ ပြန်စမ်းပါ။" });
  }
  const user = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { ...profileSelect, passwordHash: true },
  });
  const hash = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
  const passwordOk = await bcrypt.compare(password, hash);
  if (!user || !passwordOk) {
    for (const key of rateKeys) recordLoginFailure(key);
    recordLoginEvent("failed", email, clientIp(req));
    return res.status(401).json({ error: "Invalid email or password" });
  }
  if (accountDisabled(user.permissions)) {
    recordLoginEvent("disabled", email, clientIp(req));
    return res.status(403).json({ error: "အကောင့် ပိတ်ထားပါသည်" });
  }
  if (!normalizeRole(user.role)) {
    recordLoginEvent("bad_role", email, clientIp(req));
    return res.status(403).json({ error: "အကောင့် အခန်းကဏ္ဍ မမှန်ပါ" });
  }
  for (const key of rateKeys) clearLoginFailures(key);
  const profile = publicUser(user);
  const token = signToken(user.id, user.email, profile.role, user.tokenVersion);
  recordLoginEvent("success", email, clientIp(req));
  return res.json({ deviceToken: deviceId ? parsed.data.deviceToken : issueDeviceToken(email), user: profile, token });
});

router.get("/me", requireAuth, async (req: Request, res: Response) => {
  const auth = (req as Request & { auth?: AuthPayload }).auth!;
  const user = await prisma.user.findUnique({
    where: { id: auth.sub },
    select: profileSelect,
  });
  if (!user) return res.status(404).json({ error: "User not found" });
  return res.json({ user: publicUser(user) });
});

function signToken(sub: string, email: string, role: string, tokenVersion: number) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not set");
  // 7 days. Each request reloads role, permissions, and disabled from the database.
  return jwt.sign({ sub, email, role, tokenVersion }, secret, { expiresIn: "7d" });
}

export default router;
