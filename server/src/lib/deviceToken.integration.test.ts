import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import bcrypt from "bcryptjs";
import express from "express";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import { resetLoginRateLimitForTests } from "./loginRateLimit.js";

test("strangers cannot lock out a browser that signed in before", async () => {
  assignDisposableDatabase();
  resetLoginRateLimitForTests();
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-at-least-32-characters-long!!";
  const { prisma } = await import("./prisma.js");
  const authRoutes = (await import("../routes/auth.js")).default;
  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const email = `device-${Date.now()}@example.com`;
  const password = "correct-password";
  const user = await prisma.user.create({
    data: { email, passwordHash: await bcrypt.hash(password, 10), role: "ADMIN" },
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth/login`;
  const login = (body: object) =>
    fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const first = await login({ email, password });
    assert.equal(first.status, 200);
    const { deviceToken } = (await first.json()) as { deviceToken: string };

    for (let i = 0; i < 8; i += 1) assert.equal((await login({ email, password: "wrong" })).status, 401);
    assert.equal((await login({ email, password })).status, 429);
    assert.equal((await login({ email, password, deviceToken: "made.up" })).status, 429);
    assert.equal((await login({ email, password, deviceToken })).status, 200);

    // A known browser is still limited on its own counter.
    for (let i = 0; i < 8; i += 1) await login({ email, password: "wrong", deviceToken });
    assert.equal((await login({ email, password, deviceToken })).status, 429);
  } finally {
    server.close();
    await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }
});
