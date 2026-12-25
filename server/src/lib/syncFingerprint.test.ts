import assert from "node:assert/strict";
import test from "node:test";
import { hashSyncPreviewFingerprint } from "./accounting.js";

test("sync preview fingerprint is stable for the same counts and journal fingerprints", () => {
  const counts = {
    fifoLayersDeleted: 1,
    fifoLayersRecreated: 2,
    journalsCreated: 3,
    journalsModified: 0,
    journalsDeleted: 1,
    purchaseReturnsAffected: 0,
    historicalPurchaseReturnsRewritten: 0,
  };
  const a = hashSyncPreviewFingerprint(counts, ["b-fp", "a-fp"]);
  const b = hashSyncPreviewFingerprint(counts, ["a-fp", "b-fp"]);
  assert.equal(a, b);
  assert.match(a, /^[a-f0-9]{64}$/);
  const c = hashSyncPreviewFingerprint({ ...counts, journalsCreated: 4 }, ["a-fp", "b-fp"]);
  assert.notEqual(a, c);
});
