import { expect, test } from "vitest";
import { dropMissingSavedRows } from "./dropMissingSavedRows";

test("a row without a lineId is kept", () => {
  const rows = [{}, { lineId: null }, { lineId: "" }];
  const next = dropMissingSavedRows(rows, new Set(["gone"]), new Set());
  expect(next).toBe(rows);
});

test("a checked lineId that is still on the server is kept", () => {
  const rows = [{ lineId: "line-1" }, { lineId: "line-2" }];
  const next = dropMissingSavedRows(rows, new Set(["line-1", "line-2"]), new Set(["line-1", "line-2"]));
  expect(next).toEqual(rows);
  expect(next).toBe(rows);
});

test("a checked lineId missing on the server is removed", () => {
  const rows = [{ lineId: "gone" }, { lineId: "kept" }, {}];
  const next = dropMissingSavedRows(rows, new Set(["gone", "kept"]), new Set(["kept"]));
  expect(next).toEqual([{ lineId: "kept" }, {}]);
  expect(next).not.toBe(rows);
});

test("a lineId that was not checked is kept even when it is not present", () => {
  const rows = [{ lineId: "draft-line" }, { lineId: "template-line" }, {}];
  const next = dropMissingSavedRows(rows, new Set(["draft-line"]), new Set());
  expect(next).toEqual([{ lineId: "template-line" }, {}]);
  expect(next[0]).toBe(rows[1]);
});

test("returns the same array when nothing is removed", () => {
  const rows = [{}, { lineId: "draft-line" }, { lineId: "template-line" }];
  const next = dropMissingSavedRows(rows, new Set(["draft-line"]), new Set(["draft-line"]));
  expect(next).toBe(rows);
});
