import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import { idempotency } from "./idempotency.js";

test("a resent POST with the same key saves once", async () => {
  let saved = 0;
  let failNext = false;
  const app = express();
  app.use(express.json());
  app.use(idempotency);
  app.post("/api/things", async (_req, res) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (failNext) {
      failNext = false;
      return res.status(500).json({ error: "failed" });
    }
    saved += 1;
    return res.status(201).json({ saved });
  });
  const server = app.listen(0);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/things`;
  const send = (key: string, signal?: AbortSignal) =>
    fetch(url, {
      method: "POST",
      signal,
      headers: { "content-type": "application/json", authorization: "Bearer t", "idempotency-key": key },
      body: JSON.stringify({ amount: 1 }),
    });
  try {
    // The client gives up, the server finishes, the retry gets the saved answer.
    await assert.rejects(send("a", AbortSignal.timeout(100)));
    const early = await send("a");
    assert.equal(early.status, 503);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const retry = await send("a");
    assert.equal(retry.status, 201);
    assert.deepEqual(await retry.json(), { saved: 1 });
    assert.equal(saved, 1);

    assert.equal((await send("b")).status, 201);
    assert.equal(saved, 2);

    failNext = true;
    assert.equal((await send("c")).status, 500);
    assert.equal((await send("c")).status, 201);
    assert.equal(saved, 3);
  } finally {
    server.close();
  }
});
