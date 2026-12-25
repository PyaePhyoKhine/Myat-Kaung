import { expect, test } from "vitest";
import { compareSessionLines } from "./sessionOrder";

const line = (lineId: string, createdAt: string, bookOrder: number | null) => ({ lineId, createdAt, bookOrder });

test("numbered lines sort before unnumbered ones, ascending", () => {
  const rows = [
    line("late", "2026-03-02", null),
    line("second", "2026-01-01", 2),
    line("first", "2026-04-01", 1),
  ].sort(compareSessionLines);
  expect(rows.map((row) => row.lineId)).toEqual(["first", "second", "late"]);
});

test("unnumbered lines break ties by createdAt then lineId", () => {
  const rows = [
    line("b", "2026-02-01T00:00:00.000Z", null),
    line("a", "2026-02-01T00:00:00.000Z", null),
    line("newer", "2026-02-02T00:00:00.000Z", null),
    line("older", "2026-01-01T00:00:00.000Z", null),
  ].sort(compareSessionLines);
  expect(rows.map((row) => row.lineId)).toEqual(["older", "a", "b", "newer"]);
});

test("equal bookOrder falls through to createdAt then lineId", () => {
  const rows = [
    line("b", "2026-02-01", 1),
    line("a", "2026-02-01", 1),
    line("older", "2026-01-01", 1),
  ].sort(compareSessionLines);
  expect(rows.map((row) => row.lineId)).toEqual(["older", "a", "b"]);
});
