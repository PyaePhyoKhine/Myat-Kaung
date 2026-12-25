import { randomUUID } from "node:crypto";
import type { SyncPreview } from "./accounting.js";

const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING = 20;

type PendingSync = {
  id: string;
  userId: string;
  expiresAt: number;
  used: boolean;
  preview: SyncPreview;
  fingerprint: string;
};

const pending = new Map<string, PendingSync>();
let clock = () => Date.now();

export function setSyncConfirmationClock(next: () => number) {
  clock = next;
}

export function resetSyncConfirmationClock() {
  clock = () => Date.now();
}

export function clearSyncConfirmations() {
  pending.clear();
}

function pruneSyncConfirmations() {
  const now = clock();
  for (const [id, row] of pending) {
    if (row.used || now > row.expiresAt) pending.delete(id);
  }
  while (pending.size > MAX_PENDING) {
    let oldestId: string | null = null;
    let oldestExp = Infinity;
    for (const [id, row] of pending) {
      if (row.expiresAt < oldestExp) {
        oldestExp = row.expiresAt;
        oldestId = id;
      }
    }
    if (!oldestId) break;
    pending.delete(oldestId);
  }
}

export function issueSyncConfirmation(userId: string, preview: SyncPreview) {
  pruneSyncConfirmations();
  const id = randomUUID();
  const expiresAt = clock() + CONFIRMATION_TTL_MS;
  pending.set(id, {
    id,
    userId,
    expiresAt,
    used: false,
    preview,
    fingerprint: preview.fingerprint,
  });
  pruneSyncConfirmations();
  return {
    id,
    expiresAt: new Date(expiresAt).toISOString(),
    confirmText: "SYNC" as const,
    description: preview.description,
  };
}

export function claimSyncConfirmation(
  id: string,
  userId: string,
): { ok: true; preview: SyncPreview; fingerprint: string } | { ok: false; error: string } {
  const row = pending.get(id);
  if (!row || row.userId !== userId) {
    pruneSyncConfirmations();
    return { ok: false, error: "အတည်ပြုချက် မမှန်ပါ။ Sync ကို ပြန်စစ်ပြီးမှ လုပ်ပါ။" };
  }
  if (clock() > row.expiresAt) {
    pending.delete(id);
    pruneSyncConfirmations();
    return { ok: false, error: "အတည်ပြုချက် သက်တမ်းကုန်ပါပြီ။ Sync ကို ပြန်စစ်ပါ။" };
  }
  if (row.used) {
    return { ok: false, error: "ဤအတည်ပြုချက်ကို အသုံးပြုပြီးပါပြီ။ Sync ကို ပြန်စစ်ပါ။" };
  }
  row.used = true;
  pruneSyncConfirmations();
  return { ok: true, preview: row.preview, fingerprint: row.fingerprint };
}

/** Test helper: current in-memory confirmation count after prune. */
export function pendingSyncConfirmationCount(): number {
  pruneSyncConfirmations();
  return pending.size;
}
