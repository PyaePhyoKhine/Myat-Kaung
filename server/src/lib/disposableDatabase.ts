const TEST_DATABASE_NAME = "myat_kaung_test";
const TEST_DATABASE_HOSTS = new Set(["localhost", "127.0.0.1"]);
const TEST_DATABASE_PORT = "5432";
const DATABASE_SENTINEL = "postgresql://codex_test_guard:invalid@localhost:5432/myat_kaung_test_guard_sentinel?schema=public";

let assignedTestDatabaseUrl: string | undefined;

export function isDisposableDatabaseAssigned(): boolean {
  return Boolean(assignedTestDatabaseUrl);
}

export function validateDisposableDatabaseUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("TEST_DATABASE_URL must be a valid PostgreSQL connection URL");
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    throw new Error("TEST_DATABASE_URL must use the PostgreSQL protocol");
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!TEST_DATABASE_HOSTS.has(host)) {
    throw new Error("TEST_DATABASE_URL host must be localhost or 127.0.0.1");
  }
  if (url.port !== TEST_DATABASE_PORT) {
    throw new Error("TEST_DATABASE_URL port must be 5432");
  }
  if (decodeURIComponent(url.pathname.slice(1)) !== TEST_DATABASE_NAME) {
    throw new Error(`TEST_DATABASE_URL must target exactly ${TEST_DATABASE_NAME}`);
  }
  if (!url.username || url.searchParams.has("host")) {
    throw new Error("TEST_DATABASE_URL must identify a local PostgreSQL user without a host override");
  }
  return url;
}

export function databaseIdentity(value: string): string {
  const url = new URL(value.trim());
  const protocol = url.protocol.toLowerCase() === "postgres:" ? "postgresql:" : url.protocol.toLowerCase();
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const canonicalHost = host === "127.0.0.1" ? "localhost" : host;
  return `${protocol}//${canonicalHost}:${url.port || "5432"}/${decodeURIComponent(url.pathname.slice(1))}`;
}

export function sameDatabase(left: string, right: string): boolean {
  try {
    return databaseIdentity(left) === databaseIdentity(right);
  } catch {
    return false;
  }
}

/** Validates and redirects Prisma to the disposable test database before any client is constructed. */
export function assignDisposableDatabase(): string {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl?.trim()) throw new Error("TEST_DATABASE_URL is required; refusing to use DATABASE_URL");
  validateDisposableDatabaseUrl(testUrl);
  assignedTestDatabaseUrl = testUrl.trim();
  process.env.DATABASE_URL = DATABASE_SENTINEL;
  return assignedTestDatabaseUrl;
}

/** Prisma PostgreSQL adapters use the validated test URL after the guard, never DATABASE_URL. */
export function prismaConnectionString(): string {
  if (assignedTestDatabaseUrl) return assignedTestDatabaseUrl;
  const value = process.env.DATABASE_URL;
  if (!value?.trim()) throw new Error("DATABASE_URL is required to connect to PostgreSQL");
  return value.trim();
}
