import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test(
  "admin, entry, read-only, and buyer-scoped API permissions",
  {},
  async () => {
    assignDisposableDatabase();
    process.env.JWT_SECRET = process.env.JWT_SECRET || "disposable-auth-test-secret";
    const { prisma } = await import("./prisma.js");
    const { scopedBuyerId } = await import("./permissions.js");
    const { getAuth, requireAuth, requireModule } = await import("../middleware/auth.js");
    const authRoutes = (await import("../routes/auth.js")).default;
    const userRoutes = (await import("../routes/users.js")).default;

    const app = express();
    app.use(express.json());
    app.use("/api/auth", authRoutes);
    app.use("/api/users", userRoutes);
    app.post("/api/sales", requireAuth, requireModule("sales"), (_req, res) => {
      res.json({ ok: true });
    });
    app.get("/api/sales-scope", requireAuth, (req, res) => {
      const auth = getAuth(req);
      res.json({ scope: scopedBuyerId(auth, "sales") ?? null });
    });

    const server: Server = await new Promise((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const stamp = `auth-${Date.now()}`;
    const password = "correct-horse";

    async function call(path: string, options: { method?: string; token?: string; body?: unknown } = {}) {
      const response = await fetch(`${base}${path}`, {
        method: options.method ?? "GET",
        headers: {
          "content-type": "application/json",
          ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) as Record<string, unknown> : {} };
    }

    try {
      const setup = await call("/api/auth/setup");
      assert.equal(setup.body.needsSetup, true);
      const registered = await call("/api/auth/register", {
        method: "POST",
        body: { email: `${stamp}-admin@example.com`, password, name: "Admin" },
      });
      assert.equal(registered.status, 201);
      const again = await call("/api/auth/register", {
        method: "POST",
        body: { email: `${stamp}-other@example.com`, password, name: "Other" },
      });
      assert.equal(again.status, 403);

      const adminLogin = await call("/api/auth/login", {
        method: "POST",
        body: { email: `${stamp}-admin@example.com`, password },
      });
      assert.equal(adminLogin.status, 200);
      const adminToken = String(adminLogin.body.token);

      const readOnly = await call("/api/users", {
        method: "POST",
        token: adminToken,
        body: { email: `${stamp}-read@example.com`, password, name: "Reader", role: "READ_ONLY" },
      });
      assert.equal(readOnly.status, 201);
      const readerLogin = await call("/api/auth/login", {
        method: "POST",
        body: { email: `${stamp}-read@example.com`, password },
      });
      const readerToken = String(readerLogin.body.token);
      const denied = await call("/api/sales", { method: "POST", token: readerToken, body: {} });
      assert.equal(denied.status, 403);
      const usersDenied = await call("/api/users", { token: readerToken });
      assert.equal(usersDenied.status, 403);

      const entry = await call("/api/users", {
        method: "POST",
        token: adminToken,
        body: { email: `${stamp}-entry@example.com`, password, name: "Entry", role: "ENTRY" },
      });
      assert.equal(entry.status, 201);
      const entryUser = entry.body as {
        id: string;
        email: string;
        name: string;
        permissions: { modules: Record<string, string>; rows: { sales: string; purchases: string } };
        buyer: { id: string };
      };
      const entryLogin = await call("/api/auth/login", {
        method: "POST",
        body: { email: `${stamp}-entry@example.com`, password },
      });
      const entryToken = String(entryLogin.body.token);
      const allowed = await call("/api/sales", { method: "POST", token: entryToken, body: {} });
      assert.equal(allowed.status, 200);

      const scoped = await call(`/api/users/${entryUser.id}`, {
        method: "PATCH",
        token: adminToken,
        body: {
          email: entryUser.email,
          name: entryUser.name,
          role: "ENTRY",
          permissions: { ...entryUser.permissions, rows: { ...entryUser.permissions.rows, sales: "own" } },
        },
      });
      assert.equal(scoped.status, 200);
      const scope = await call("/api/sales-scope", { token: entryToken });
      assert.equal(scope.body.scope, entryUser.buyer.id);

      const disabled = await call(`/api/users/${entryUser.id}`, {
        method: "PATCH",
        token: adminToken,
        body: {
          email: entryUser.email,
          name: entryUser.name,
          role: "ENTRY",
          permissions: entryUser.permissions,
          disabled: true,
        },
      });
      assert.equal(disabled.status, 200);
      const blockedToken = await call("/api/auth/me", { token: entryToken });
      assert.equal(blockedToken.status, 401);
      const blockedLogin = await call("/api/auth/login", {
        method: "POST",
        body: { email: `${stamp}-entry@example.com`, password },
      });
      assert.equal(blockedLogin.status, 403);

      const adminUser = await prisma.user.findUnique({ where: { email: `${stamp}-admin@example.com` } });
      assert.ok(adminUser);
      const lastAdmin = await call(`/api/users/${adminUser.id}`, {
        method: "PATCH",
        token: adminToken,
        body: {
          email: adminUser.email,
          name: adminUser.name ?? "Admin",
          role: "ENTRY",
          permissions: entryUser.permissions,
        },
      });
      assert.equal(lastAdmin.status, 400);

      const restored = await call(`/api/users/${entryUser.id}`, {
        method: "PATCH",
        token: adminToken,
        body: {
          email: entryUser.email,
          name: entryUser.name,
          role: "ENTRY",
          permissions: entryUser.permissions,
          disabled: false,
        },
      });
      assert.equal(restored.status, 200);
      const restoredLogin = await call("/api/auth/login", {
        method: "POST",
        body: { email: `${stamp}-entry@example.com`, password },
      });
      assert.equal(restoredLogin.status, 200);
    } finally {
      await prisma.buyer.deleteMany({ where: { user: { email: { contains: stamp } } } });
      await prisma.user.deleteMany({ where: { email: { contains: stamp } } });
      await prisma.$disconnect();
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }
  },
);
