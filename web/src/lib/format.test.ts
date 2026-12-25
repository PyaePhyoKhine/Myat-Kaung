import { expect, test } from "vitest";
import { fmtDate, fmtDateTime, fmtMoney, fmtQty, moneyTone, monthStartYangon, todayYangon } from "./format";

test("fmtMoney uses thousands separators, at most 2 decimals, and an em dash for empty values", () => {
  expect(fmtMoney(null)).toBe("—");
  expect(fmtMoney(undefined)).toBe("—");
  expect(fmtMoney("")).toBe("—");
  expect(fmtMoney("abc")).toBe("—");
  expect(fmtMoney(Number.NaN)).toBe("—");
  expect(fmtMoney(1000)).toBe("1,000");
  expect(fmtMoney("1000.50")).toBe("1,000.5");
  expect(fmtMoney("1000.56")).toBe("1,000.56");
  expect(fmtMoney("1,234.56")).toBe("1,234.56");
  expect(fmtMoney(0)).toBe("0");
  expect(fmtMoney("0.00")).toBe("0");
  expect(fmtMoney(0.1 + 0.2)).toBe("0.3");
});

test("fmtMoney rounds half away from zero and shows negatives with a leading minus", () => {
  expect(fmtMoney("1.004")).toBe("1");
  expect(fmtMoney("1.005")).toBe("1.01");
  expect(fmtMoney(1.005)).toBe("1.01");
  expect(fmtMoney("1.225")).toBe("1.23");
  expect(fmtMoney("999.995")).toBe("1,000");
  expect(fmtMoney(-1234.5)).toBe("−1,234.5");
  expect(fmtMoney("-0.5")).toBe("−0.5");
  expect(fmtMoney("-1.235")).toBe("−1.24");
  expect(fmtMoney(-12).startsWith("-")).toBe(false);
  expect(fmtMoney(-12).startsWith("−")).toBe(true);
  expect(fmtMoney(-0.004)).toBe("0");
  expect(fmtMoney("−15.5")).toBe("−15.5");
});

test("moneyTone follows the rounded sign", () => {
  expect(moneyTone(null)).toBe("zero");
  expect(moneyTone("")).toBe("zero");
  expect(moneyTone(0)).toBe("zero");
  expect(moneyTone("0.004")).toBe("zero");
  expect(moneyTone(-0.004)).toBe("zero");
  expect(moneyTone("-0.5")).toBe("neg");
  expect(moneyTone(1200)).toBe("pos");
  expect(moneyTone("nope")).toBe("zero");
});

test("fmtQty keeps up to 4 decimals by default", () => {
  expect(fmtQty(null)).toBe("—");
  expect(fmtQty(1.23456)).toBe("1.2346");
  expect(fmtQty("1.2", 4)).toBe("1.2");
  expect(fmtQty(-2)).toBe("−2");
  expect(fmtQty(1000.5)).toBe("1,000.5");
  expect(fmtQty(1.6, 0)).toBe("2");
  expect(fmtQty("1.99996")).toBe("2");
});

test("dates use the Asia/Yangon calendar, including just after UTC midnight", () => {
  expect(fmtDate("2026-12-10T18:00:00Z")).toBe("2026-12-11");
  expect(fmtDateTime("2026-12-10T18:00:00Z")).toBe("2026-12-11 00:30");
  expect(todayYangon(new Date("2026-12-10T18:00:00Z"))).toBe("2026-12-11");
  expect(monthStartYangon(new Date("2026-12-10T18:00:00Z"))).toBe("2026-12-01");
  expect(fmtDate("2026-12-10T17:29:59Z")).toBe("2026-12-10");
  expect(fmtDate("2026-12-10T17:30:00Z")).toBe("2026-12-11");
  expect(fmtDate("2026-12-10")).toBe("2026-12-10");
  expect(fmtDate("2026-12-10T00:00:00.000Z")).toBe("2026-12-10");
  expect(monthStartYangon(new Date("2026-12-31T18:00:00Z"))).toBe("2027-01-01");
  expect(fmtDate(null)).toBe("—");
  expect(fmtDate("not-a-date")).toBe("—");
  expect(fmtDateTime("")).toBe("—");
});
