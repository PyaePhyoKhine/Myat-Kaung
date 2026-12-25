import { expect, test } from "vitest";
import { ageInDays } from "./ageDays";

test("ageInDays counts whole calendar days and clamps invalid or future spans to 0", () => {
  expect(ageInDays("2026-12-01", "2026-12-10")).toBe(9);
  expect(ageInDays("2026-12-10", "2026-12-10")).toBe(0);
  expect(ageInDays("2026-12-11", "2026-12-10")).toBe(0);
  expect(ageInDays("2026-02-28", "2026-03-01")).toBe(1);
  expect(ageInDays("not-a-date", "2026-12-10")).toBe(0);
  expect(ageInDays("2026-12-10", "")).toBe(0);
  expect(ageInDays("2026-12-10T00:00:00Z", "2026-12-11")).toBe(0);
});
