import { expect, test } from "vitest";
import { hasSavedRowBelow, orderedLineIdsByDate } from "./bookOrderSync";

test("hasSavedRowBelow looks only at rows under the index", () => {
  const rows = [{ lineId: "a" }, { lineId: "" }, {}, { lineId: "b" }, { lineId: null }];
  expect(hasSavedRowBelow(rows, 0)).toBe(true);
  expect(hasSavedRowBelow(rows, 1)).toBe(true);
  expect(hasSavedRowBelow(rows, 2)).toBe(true);
  expect(hasSavedRowBelow(rows, 3)).toBe(false);
  expect(hasSavedRowBelow(rows, 4)).toBe(false);
});

test("orderedLineIdsByDate keeps grid order, skips blank rows, and groups by date", () => {
  const rows = [
    { lineId: "a", purchaseDate: "2026-08-01" },
    { lineId: "", purchaseDate: "2026-08-01" },
    { lineId: "b", purchaseDate: "2026-08-02" },
    { purchaseDate: "2026-08-01" },
    { lineId: "c", purchaseDate: "2026-08-01" },
    { lineId: null, purchaseDate: "2026-08-02" },
    { lineId: "d", purchaseDate: "2026-08-02" },
  ];
  const grouped = orderedLineIdsByDate(rows, (row) => row.purchaseDate);
  expect([...grouped.keys()]).toEqual(["2026-08-01", "2026-08-02"]);
  expect(grouped.get("2026-08-01")).toEqual(["a", "c"]);
  expect(grouped.get("2026-08-02")).toEqual(["b", "d"]);
});
