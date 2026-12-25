import { afterEach, expect, test, vi } from "vitest";
import { isIsoDate, todayIso } from "./dates";

afterEach(() => {
  vi.useRealTimers();
});

test("isIsoDate accepts only yyyy-mm-dd text", () => {
  expect(isIsoDate("2026-12-18")).toBe(true);
  expect(isIsoDate("2026-01-05")).toBe(true);
  expect(isIsoDate("2026-13-99")).toBe(true);
  expect(isIsoDate("2026-1-5")).toBe(false);
  expect(isIsoDate("2026-12-18T00:00:00")).toBe(false);
  expect(isIsoDate("18-12-2026")).toBe(false);
  expect(isIsoDate("")).toBe(false);
  expect(isIsoDate("2026-12-18 ")).toBe(false);
  expect(isIsoDate("abcd-ef-gh")).toBe(false);
});

test("todayIso uses local date parts padded to 2 digits", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 0, 5, 23, 30, 0));
  expect(todayIso()).toBe("2026-01-05");
  vi.setSystemTime(new Date(2026, 11, 18, 0, 5, 0));
  expect(todayIso()).toBe("2026-12-18");
});
