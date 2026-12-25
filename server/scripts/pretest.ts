import "dotenv/config";
import { spawnSync } from "node:child_process";
import { validateDisposableDatabaseUrl } from "../src/lib/disposableDatabase.js";

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl?.trim()) {
  console.error("TEST_DATABASE_URL is required for pretest migrate deploy");
  process.exit(1);
}

try {
  validateDisposableDatabaseUrl(testUrl);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

const result = spawnSync(
  process.platform === "win32" ? "npx.cmd" : "npx",
  ["prisma", "migrate", "deploy"],
  {
    env: { ...process.env, DATABASE_URL: testUrl.trim() },
    stdio: "inherit",
    shell: process.platform === "win32",
  },
);

process.exit(result.status ?? 1);
