import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { z } from "zod";
import { assignDisposableDatabase } from "./disposableDatabase.js";
import { coercedIntegerNumber, integerNumber } from "./zod3Compatibility.js";

test("optional, nullable, and default fields retain their request behavior", () => {
  const schema = z.object({
    optional: z.string().optional(),
    nullable: z.string().nullable().optional(),
    count: coercedIntegerNumber().positive().optional(),
    role: z.enum(["ADMIN", "ENTRY"]).default("ENTRY"),
  });

  assert.deepEqual(schema.parse({}), { role: "ENTRY" });
  assert.deepEqual(schema.parse({ optional: undefined, nullable: null, count: "12" }), {
    optional: undefined,
    nullable: null,
    count: 12,
    role: "ENTRY",
  });
  assert.equal(schema.safeParse({ nullable: null, count: null }).success, false);
  assert.equal(schema.safeParse({ optional: null }).success, false);
});

test("integer validation keeps Zod 3 integer acceptance and rejects fractions", () => {
  const schema = integerNumber();
  assert.equal(schema.parse(2147483647), 2147483647);
  assert.equal(schema.parse(-2147483648), -2147483648);
  assert.equal(schema.safeParse(2147483648).success, false);
  assert.equal(schema.safeParse(Number.MAX_SAFE_INTEGER + 1).success, false);
  assert.equal(schema.safeParse(1.5).success, false);
  assert.equal(schema.safeParse("2").success, false);
  assert.equal(coercedIntegerNumber().parse("12"), 12);
  assert.equal(coercedIntegerNumber().safeParse("1.5").success, false);
  const fractional = schema.safeParse(1.5);
  assert.equal(fractional.success, false);
  if (!fractional.success) assert.equal(fractional.error.issues[0]?.message, "Expected integer, received float");
});

test("date fields remain strict strings and nested and empty arrays retain schema rules", () => {
  const schema = z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    lines: z.array(z.object({ quantity: z.union([z.number().positive(), z.string()]) })).min(1),
  });
  assert.equal(schema.safeParse({ date: "2026-11-28", lines: [{ quantity: "0.000001" }] }).success, true);
  assert.equal(schema.safeParse({ date: new Date("2026-11-28"), lines: [{ quantity: "1" }] }).success, false);
  assert.equal(schema.safeParse({ date: "2026-11-28", lines: [] }).success, false);
  const nested = schema.safeParse({ date: "2026-11-28", lines: [{ quantity: 0 }] });
  assert.equal(nested.success, false);
  if (!nested.success) {
    const flat = nested.error.flatten();
    assert.deepEqual(Object.keys(flat).sort(), ["fieldErrors", "formErrors"]);
    assert.ok(flat.fieldErrors.lines?.length);
  }
  assert.equal(z.array(z.string()).parse(Array.from({ length: 20_000 }, () => "valid")).length, 20_000);
});

test("invalid login input keeps the HTTP 400 flattened error envelope", async () => {
  assignDisposableDatabase();
  const authRoutes = (await import("../routes/auth.js")).default;
  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  try {
    const port = (server.address() as AddressInfo).port;
    const response = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "not-an-email" }),
    });
    assert.equal(response.status, 400);
    const body = (await response.json()) as { error: { formErrors: string[]; fieldErrors: Record<string, string[]> } };
    assert.deepEqual(Object.keys(body), ["error"]);
    assert.deepEqual(Object.keys(body.error).sort(), ["fieldErrors", "formErrors"]);
    assert.deepEqual(body.error.formErrors, []);
    assert.ok(body.error.fieldErrors.email?.length);
    assert.ok(body.error.fieldErrors.password?.length);
    assert.ok(body.error.fieldErrors.email?.every((message) => message.length > 0));
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
