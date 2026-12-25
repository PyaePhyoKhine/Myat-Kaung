import assert from "node:assert/strict";
import test from "node:test";
import { csvCell } from "./csv.js";

test("csv cells neutralize spreadsheet formulas", () => {
  assert.equal(csvCell("=CMD()"), "'=CMD()");
  assert.equal(csvCell("+1"), "'+1");
  assert.equal(csvCell("-2"), "'-2");
  assert.equal(csvCell("@sum"), "'@sum");
  assert.equal(csvCell("ပစ္စည်း"), "ပစ္စည်း");
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
});
