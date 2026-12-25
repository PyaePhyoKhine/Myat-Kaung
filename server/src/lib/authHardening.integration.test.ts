import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import test from "node:test";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import { resetLoginRateLimitForTests } from "./loginRateLimit.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required; refusing to skip database integration tests");

test("XFF header changes cannot bypass the email login rate limit", async () => {
  assignDisposableDatabase();
  resetLoginRateLimitForTests();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";
  process.env.TRUST_PROXY = "1";
  const authRoutes = (await import("../routes/auth.js")).default;
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  try {
    const port = (server.address() as AddressInfo).port;
    const email = `xff-${Date.now()}@example.com`;
    for (let i = 0; i < 8; i += 1) {
      const response = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": `203.0.113.${i}`,
        },
        body: JSON.stringify({ email, password: "wrong-password" }),
      });
      assert.equal(response.status, 401);
    }
    const blocked = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "198.51.100.9",
      },
      body: JSON.stringify({ email, password: "wrong-password" }),
    });
    assert.equal(blocked.status, 429);
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("password change invalidates the previous JWT with 401", async () => {
  assignDisposableDatabase();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";
  const bcrypt = (await import("bcryptjs")).default;
  const { prisma } = await import("./prisma.js");
  const authRoutes = (await import("../routes/auth.js")).default;
  const userRoutes = (await import("../routes/users.js")).default;
  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  app.use("/api/users", userRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  try {
    const port = (server.address() as AddressInfo).port;
    const stamp = `tok-${Date.now()}`;
    const email = `${stamp}@example.com`;
    const password = "correct-horse";
    await prisma.user.create({
      data: {
        email,
        name: "Admin",
        role: "ADMIN",
        passwordHash: await bcrypt.hash(password, 10),
      },
    });
    const login = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(login.status, 200);
    const { token, user } = (await login.json()) as { token: string; user: { id: string } };
    const meOk = await fetch(`http://127.0.0.1:${port}/api/auth/me`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(meOk.status, 200);

    const patched = await fetch(`http://127.0.0.1:${port}/api/users/${user.id}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        email,
        name: "Admin",
        role: "ADMIN",
        password: "new-correct-horse",
        disabled: false,
        permissions: {
          modules: {
            buyers: "edit",
            items: "edit",
            suppliers: "edit",
            customers: "edit",
            purchases: "edit",
            sales: "edit",
            inventory: "edit",
            stock: "edit",
            reports: "edit",
          },
          rows: { sales: "all", purchases: "all" },
        },
      }),
    });
    assert.equal(patched.status, 200, await patched.text());
    const meDenied = await fetch(`http://127.0.0.1:${port}/api/auth/me`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(meDenied.status, 401);
  } finally {
    await prisma.user.deleteMany({ where: { email: { contains: "tok-" } } }).catch(() => undefined);
    server.close();
    await once(server, "close");
  }
});

test("short JWT_SECRET fails process startup", async () => {
  const cwd = fileURLToPath(new URL("../..", import.meta.url));
  const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd,
    env: {
      ...process.env,
      JWT_SECRET: "too-short",
      PORT: "0",
      NODE_ENV: "test",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += String(chunk);
  });
  child.stdout.on("data", () => {});
  const [code] = (await once(child, "exit")) as [number | null];
  assert.notEqual(code, 0);
  assert.match(stderr, /JWT_SECRET/);
});
