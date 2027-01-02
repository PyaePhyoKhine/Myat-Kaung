import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BYTES = 5 * 1024 * 1024;
/** server/ root (works from src/lib and dist/lib). Not process.cwd(). */
const serverRoot = fileURLToPath(new URL("../..", import.meta.url));

export type LoginEvent = "success" | "failed" | "blocked" | "disabled" | "bad_role";

/** One JSON line per login attempt. Never pass a password or a token here. */
export function recordLoginEvent(event: LoginEvent, email: string, ip: string): void {
  // Test runs do not write into the shop's log unless they name their own folder.
  const override = process.env.AUTH_LOG_DIR?.trim();
  if (!override && process.env.NODE_TEST_CONTEXT) return;
  const directory = override || path.join(serverRoot, "var", "logs");
  const line = JSON.stringify({ time: new Date().toISOString(), event, email: email.slice(0, 254), ip });
  try {
    mkdirSync(directory, { recursive: true });
    const file = path.join(directory, "auth.log");
    // Keep the current file and one older file.
    if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) >= MAX_BYTES) renameSync(file, `${file}.1`);
    appendFileSync(file, `${line}\n`, { mode: 0o600 });
  } catch (error) {
    // A full or locked disk must not stop people from signing in.
    console.error("login audit write failed:", error instanceof Error ? error.message : error);
  }
}
