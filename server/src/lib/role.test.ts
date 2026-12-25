import assert from "node:assert/strict";
import test from "node:test";
import { normalizeRole } from "../middleware/auth.js";

test("only the three application roles are accepted", () => {
  assert.equal(normalizeRole("admin"), "ADMIN");
  assert.equal(normalizeRole(" entry "), "ENTRY");
  assert.equal(normalizeRole("READ_ONLY"), "READ_ONLY");
  assert.equal(normalizeRole("STAFF"), null);
  assert.equal(normalizeRole(""), null);
  assert.equal(normalizeRole(undefined), null);
});
