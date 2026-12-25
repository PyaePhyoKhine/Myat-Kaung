import { expect, test } from "vitest";
import { nextGridCell } from "./keys";

test("Enter moves to the next row first cell, and Shift+Enter to the previous row first cell", () => {
  expect(nextGridCell("Enter", false, 1, 2, { lastCol: 7, rowCount: 5, maxRows: 20, target: null })).toEqual({ row: 2, col: 0 });
  expect(nextGridCell("Enter", false, 1, 7, { lastCol: 7, rowCount: 5, maxRows: 20, target: null })).toEqual({ row: 2, col: 0 });
  expect(nextGridCell("Enter", false, 4, 2, { lastCol: 7, rowCount: 5, maxRows: 20, target: null })).toEqual({
    row: 5,
    col: 0,
    append: true,
  });
  expect(nextGridCell("Enter", true, 2, 3, { lastCol: 7, rowCount: 5, maxRows: 20, target: null })).toEqual({ row: 1, col: 0 });
  expect(nextGridCell("Enter", true, 0, 3, { lastCol: 7, rowCount: 5, maxRows: 20, target: null })).toEqual({ row: 0, col: 0 });
});

test("arrows move between cells when the caret is at the edge", () => {
  const input = document.createElement("input");
  input.value = "abc";
  input.setSelectionRange(3, 3);
  expect(nextGridCell("ArrowRight", false, 0, 1, { lastCol: 7, rowCount: 3, maxRows: 20, target: input })).toEqual({ row: 0, col: 2 });
  input.setSelectionRange(0, 0);
  expect(nextGridCell("ArrowLeft", false, 0, 1, { lastCol: 7, rowCount: 3, maxRows: 20, target: input })).toEqual({ row: 0, col: 0 });
  expect(nextGridCell("ArrowDown", false, 0, 1, { lastCol: 7, rowCount: 3, maxRows: 20, target: input, comboOpen: true })).toBeNull();
});

test("arrow keys stay inside a select", () => {
  const select = document.createElement("select");
  expect(nextGridCell("ArrowLeft", false, 0, 3, { lastCol: 7, rowCount: 3, maxRows: 20, target: select })).toBeNull();
  expect(nextGridCell("ArrowRight", false, 0, 3, { lastCol: 7, rowCount: 3, maxRows: 20, target: select })).toBeNull();
});
