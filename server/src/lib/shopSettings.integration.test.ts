import assert from "node:assert/strict";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import test from "node:test";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test(
  "shop settings defaults, admin patch, and cash backfill helper",
  {},
  async () => {
    assignDisposableDatabase();
    process.env.JWT_SECRET = process.env.JWT_SECRET || "disposable-shop-settings-secret-32ch";
    const { prisma } = await import("./prisma.js");
    const { ensureChartOfAccounts } = await import("./accounting.js");
    const { defaultCashMoneyAccountId, loadShopSettings } = await import("./shopSettings.js");
    const { todayIsoYangon } = await import("./dates.js");
    const shopSettingRoutes = (await import("../routes/shopSettings.js")).default;
    const authRoutes = (await import("../routes/auth.js")).default;

    const app = express();
    app.use(express.json());
    app.use("/api/auth", authRoutes);
    app.use("/api/shop-settings", shopSettingRoutes);
    const server: Server = await new Promise((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const stamp = `shopset-${Date.now()}`;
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

    const createdIds: string[] = [];
    try {
      await ensureChartOfAccounts();
      const admin = await prisma.user.create({
        data: {
          email: `${stamp}-admin@example.test`,
          passwordHash: await bcrypt.hash(password, 4),
          role: "ADMIN",
        },
      });
      createdIds.push(admin.id);
      const entry = await prisma.user.create({
        data: {
          email: `${stamp}-entry@example.test`,
          passwordHash: await bcrypt.hash(password, 4),
          role: "ENTRY",
        },
      });
      createdIds.push(entry.id);

      const adminLogin = await call("/api/auth/login", { method: "POST", body: { email: admin.email, password } });
      const entryLogin = await call("/api/auth/login", { method: "POST", body: { email: entry.email, password } });
      assert.equal(adminLogin.status, 200);
      assert.equal(entryLogin.status, 200);
      const adminToken = String(adminLogin.body.token);
      const entryToken = String(entryLogin.body.token);

      const prior = await prisma.shopSetting.findUnique({ where: { id: "shop" } });
      await prisma.shopSetting.upsert({
        where: { id: "shop" },
        create: { id: "shop" },
        update: {
          negativeStockMode: "BLOCK",
          defaultDateMode: "TODAY",
          defaultSettlement: "FULL_CREDIT",
        },
      });

      const got = await call("/api/shop-settings", { token: adminToken });
      assert.equal(got.status, 200);
      assert.equal(got.body.negativeStockMode, "BLOCK");
      assert.equal(got.body.defaultDateMode, "TODAY");
      assert.equal(got.body.defaultSettlement, "FULL_CREDIT");
      assert.equal(got.body.suggestedDate, todayIsoYangon());

      const denied = await call("/api/shop-settings", {
        method: "PATCH",
        token: entryToken,
        body: { negativeStockMode: "ALLOW" },
      });
      assert.equal(denied.status, 403);

      const patched = await call("/api/shop-settings", {
        method: "PATCH",
        token: adminToken,
        body: { negativeStockMode: "WARN", defaultDateMode: "LAST_USED", defaultSettlement: "CASH_DOWN" },
      });
      assert.equal(patched.status, 200);
      assert.equal(patched.body.negativeStockMode, "WARN");
      assert.equal(patched.body.defaultDateMode, "LAST_USED");
      assert.equal(patched.body.defaultSettlement, "CASH_DOWN");

      const loaded = await loadShopSettings();
      assert.equal(loaded.negativeStockMode, "WARN");

      const cashId = await defaultCashMoneyAccountId();
      const cash = await prisma.moneyAccount.findUnique({ where: { id: cashId }, include: { account: true } });
      assert.equal(cash?.kind, "CASH");
      assert.equal(cash?.account.systemRole, "CASH");

      if (prior) {
        await prisma.shopSetting.update({
          where: { id: "shop" },
          data: {
            overdueAfterDays: prior.overdueAfterDays,
            requireExpenseReceipt: prior.requireExpenseReceipt,
            negativeStockMode: prior.negativeStockMode,
            defaultDateMode: prior.defaultDateMode,
            defaultSettlement: prior.defaultSettlement,
          },
        });
      }
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      if (createdIds.length) await prisma.user.deleteMany({ where: { id: { in: createdIds } } });
    }
  },
);
