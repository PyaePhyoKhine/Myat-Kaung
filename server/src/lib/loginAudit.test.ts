import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { recordLoginEvent } from "./loginAudit.js";

test("a login attempt is written as one JSON line", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "auth-log-"));
  const previous = process.env.AUTH_LOG_DIR;
  process.env.AUTH_LOG_DIR = directory;
  try {
    recordLoginEvent("failed", "a@example.com\nforged", "127.0.0.1");
    const lines = (await readFile(path.join(directory, "auth.log"), "utf8")).trim().split("\n");
    assert.equal(lines.length, 1);
    const row = JSON.parse(lines[0]!);
    assert.deepEqual([row.event, row.email, row.ip], ["failed", "a@example.com\nforged", "127.0.0.1"]);
    assert.ok(!Number.isNaN(Date.parse(row.time)));
  } finally {
    if (previous === undefined) delete process.env.AUTH_LOG_DIR;
    else process.env.AUTH_LOG_DIR = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
