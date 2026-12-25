import assert from "node:assert/strict";
import test from "node:test";
import { assignDisposableDatabase, sameDatabase, validateDisposableDatabaseUrl } from "./disposableDatabase.js";

test("the same database is recognized when only the query string differs", () => {
  assert.equal(
    sameDatabase(
      "postgresql://postgres:postgres@localhost:5432/myat_kaung?schema=public",
      "postgresql://postgres:other@localhost:5432/myat_kaung",
    ),
    true,
  );
  assert.equal(
    sameDatabase(
      "postgresql://postgres:postgres@localhost:5432/myat_kaung",
      "postgresql://postgres:postgres@localhost:5432/myat_kaung_test",
    ),
    false,
  );
  assert.equal(
    sameDatabase(
      "postgresql://postgres:postgres@localhost:5432/myat_kaung_test?schema=public",
      "postgres://postgres:other@127.0.0.1/myat_kaung_test",
    ),
    true,
  );
});

test("test database URLs must name the local myat_kaung_test database", () => {
  const valid = "postgresql://postgres:secret@localhost:5432/myat_kaung_test?schema=public";
  assert.equal(validateDisposableDatabaseUrl(valid).pathname, "/myat_kaung_test");
  for (const invalid of [
    "not a URL",
    "postgresql://postgres:secret@localhost:5432/myat_kaung",
    "postgresql://postgres:secret@localhost:5432/other_test",
    "postgresql://postgres:secret@example.com:5432/myat_kaung_test",
    "postgresql://postgres:secret@localhost:5433/myat_kaung_test",
    "postgresql://postgres:secret@localhost:5432/myat_kaung_test?host=example.com",
  ]) {
    assert.throws(() => validateDisposableDatabaseUrl(invalid));
  }
});

test("assignment requires TEST_DATABASE_URL and replaces DATABASE_URL with a sentinel", () => {
  const beforeTest = process.env.TEST_DATABASE_URL;
  const beforeDatabase = process.env.DATABASE_URL;
  try {
    delete process.env.TEST_DATABASE_URL;
    assert.throws(() => assignDisposableDatabase(), /TEST_DATABASE_URL is required/);
    process.env.TEST_DATABASE_URL = "postgresql://postgres:secret@127.0.0.1:5432/myat_kaung_test";
    const assigned = assignDisposableDatabase();
    assert.equal(new URL(assigned).pathname, "/myat_kaung_test");
    assert.equal(new URL(process.env.DATABASE_URL!).pathname, "/myat_kaung_test_guard_sentinel");
  } finally {
    if (beforeTest === undefined) delete process.env.TEST_DATABASE_URL;
    else process.env.TEST_DATABASE_URL = beforeTest;
    if (beforeDatabase === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = beforeDatabase;
  }
});
