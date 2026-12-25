import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import { test } from "node:test";
import { errorResponse, globalErrorHandler, RequestError } from "./http.js";

test("maps request, Prisma, Decimal, date, and unexpected errors safely", () => {
  assert.deepEqual(errorResponse(new RequestError(400, "Bad input")), { status: 400, message: "Bad input" });
  assert.deepEqual(errorResponse(Object.assign(new Error("secret SQL"), { name: "PrismaClientKnownRequestError", code: "P2002" })), {
    status: 409, message: "A record with these details already exists",
  });
  assert.equal(errorResponse(Object.assign(new Error("foreign key details"), { name: "PrismaClientKnownRequestError", code: "P2003" })).status, 409);
  assert.equal(errorResponse(Object.assign(new Error("invalid decimal"), { name: "PrismaClientValidationError" })).status, 400);
  assert.equal(errorResponse(new RangeError("invalid date or decimal" )).status, 400);
  assert.equal(errorResponse(Object.assign(new Error("missing"), { name: "PrismaClientKnownRequestError", code: "P2025" })).status, 404);
  assert.deepEqual(errorResponse(new Error("password=secret")), { status: 500, message: "Internal server error" });
});

test("unwraps AccountingError from error.cause as 4xx", () => {
  const accounted = Object.assign(new Error("စာရင်း မမှန်ပါ"), { name: "AccountingError", status: 422 });
  const nested = new Error("wrapper");
  nested.cause = accounted;
  const mapped = errorResponse(nested);
  assert.equal(mapped.status, 422);
  assert.equal(mapped.message, "စာရင်း မမှန်ပါ");
  assert.ok(mapped.status >= 400 && mapped.status < 500);
});

test("Express 5 sends responses for async rejection, malformed JSON, and oversized bodies", async (t) => {
  const app = express();
  app.use(express.json({ limit: "32b" }));
  app.get("/reject", async () => { throw new RequestError(400, "Rejected input"); });
  app.post("/db", async () => {
    throw Object.assign(new Error("database host and SQL details"), { name: "PrismaClientKnownRequestError", code: "P2003" });
  });
  app.use(globalErrorHandler);
  const server = app.listen(0);
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const rejected = await fetch(`${base}/reject`);
  assert.equal(rejected.status, 400);
  assert.deepEqual(await rejected.json(), { error: "Rejected input" });
  const dbError = await fetch(`${base}/db`, { method: "POST" });
  assert.equal(dbError.status, 409);
  assert.doesNotMatch(await dbError.text(), /database host|SQL details/);
  const malformed = await fetch(`${base}/db`, { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
  assert.equal(malformed.status, 400);
  const large = await fetch(`${base}/db`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ value: "x".repeat(100) }) });
  assert.equal(large.status, 413);
});
