import assert from "node:assert/strict";
import test from "node:test";
import { dateOnlySchema, parseDateOnly, todayIsoYangon } from "./dates.js";
import { RequestError } from "./http.js";

test("parseDateOnly rejects invalid calendar and format dates with 400", () => {
  for (const bad of ["2026-02-31", "2026-13-01", "abc", "2026-2-3"]) {
    assert.throws(() => parseDateOnly(bad), (err: unknown) => {
      assert.ok(err instanceof RequestError);
      assert.equal(err.status, 400);
      assert.equal(err.message, "ရက်စွဲ မမှန်ပါ");
      return true;
    });
    assert.equal(dateOnlySchema.safeParse(bad).success, false);
  }
});

test("todayIsoYangon uses Asia/Yangon calendar date", () => {
  assert.equal(todayIsoYangon(new Date("2026-12-22T18:00:00.000Z")), "2026-12-23");
  assert.equal(todayIsoYangon(new Date("2026-12-22T17:29:00.000Z")), "2026-12-22");
});

test("parseDateOnly accepts real calendar dates including leap day", () => {
  assert.equal(parseDateOnly("2026-02-28").toISOString().slice(0, 10), "2026-02-28");
  assert.equal(parseDateOnly("2028-02-29").toISOString().slice(0, 10), "2028-02-29");
  assert.equal(dateOnlySchema.safeParse("2026-02-28").success, true);
  assert.equal(dateOnlySchema.safeParse("2028-02-29").success, true);
});
