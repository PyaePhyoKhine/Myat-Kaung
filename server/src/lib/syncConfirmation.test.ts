import assert from "node:assert/strict";
import test from "node:test";
import {
  clearSyncConfirmations,
  issueSyncConfirmation,
  pendingSyncConfirmationCount,
  resetSyncConfirmationClock,
  setSyncConfirmationClock,
} from "./syncConfirmation.js";
import type { SyncPreview } from "./accounting.js";

function preview(fingerprint: string): SyncPreview {
  return {
    description: "test",
    fifoLayersDeleted: 0,
    fifoLayersRecreated: 0,
    journalsCreated: 0,
    journalsModified: 0,
    journalsDeleted: 0,
    purchaseReturnsAffected: 0,
    historicalPurchaseReturnsRewritten: 0,
    inconsistencies: [],
    executable: true,
    fingerprint,
  };
}

test("sync confirmations prune expired/used rows and stay at most 20", () => {
  clearSyncConfirmations();
  resetSyncConfirmationClock();
  let now = 1_000_000;
  setSyncConfirmationClock(() => now);

  for (let i = 0; i < 25; i += 1) {
    issueSyncConfirmation(`user-${i}`, preview(`fp-${i}`));
  }
  assert.equal(pendingSyncConfirmationCount(), 20);

  now += 11 * 60 * 1000;
  assert.equal(pendingSyncConfirmationCount(), 0);
  resetSyncConfirmationClock();
  clearSyncConfirmations();
});
