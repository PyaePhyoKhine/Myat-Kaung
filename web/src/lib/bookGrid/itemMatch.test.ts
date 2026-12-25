import { expect, test } from "vitest";
import { displayLabel, findItemMatches, normalizeText } from "./itemMatch";

const dupA = { id: "a", name: "Alpha", code: "DUP" };
const dupB = { id: "b", name: "Beta", code: "DUP" };
const byName = { id: "n", name: "DUP", code: "ZZ" };
const byLabel = { id: "l", name: "Widget", code: "C1" };
const labelAsName = { id: "m", name: "C1 - Widget", code: "OTHER" };
const containsName = { id: "c", name: "Brown Rice", code: "BR" };
const containsCode = { id: "d", name: "Salt", code: "RICEBAG" };

test("findItemMatches prefers exact code, then exact label, then exact name, then contains", () => {
  const list = [labelAsName, byLabel, byName, dupA, dupB, containsName, containsCode];

  expect(findItemMatches(list, "dup")).toEqual([dupA, dupB]);
  expect(findItemMatches(list, "dup")[0]).toBe(dupA);

  expect(findItemMatches(list, "c1 - widget")).toEqual([byLabel]);
  expect(findItemMatches([labelAsName, containsName], "c1 - widget")).toEqual([labelAsName]);

  expect(findItemMatches([byName, containsName, containsCode], "dup")).toEqual([byName]);

  expect(findItemMatches([containsName, containsCode, byLabel], "rice")).toEqual([containsName, containsCode]);
});

test("findItemMatches returns nothing for an empty query", () => {
  const list = [dupA, byLabel, containsName];
  expect(findItemMatches(list, "")).toEqual([]);
  expect(findItemMatches(list, "   ")).toEqual([]);
  expect(findItemMatches(list, "\t")).toEqual([]);
});

test("findItemMatches normalises case and surrounding space the way normalizeText does", () => {
  expect(normalizeText("  AbC  ")).toBe("abc");
  expect(displayLabel({ name: "Noodles", code: "AB" })).toBe("AB - Noodles");
  expect(displayLabel({ name: "Noodles", code: "   " })).toBe("Noodles");
  expect(displayLabel({ name: "Noodles" })).toBe("Noodles");

  const list = [{ name: "Rice", code: "R1" }, { name: "Sugar", code: "S1" }];
  expect(findItemMatches(list, "  r1  ")).toEqual([list[0]]);
  expect(findItemMatches(list, "  RICE ")).toEqual([list[0]]);
  expect(findItemMatches([{ name: "Noodles", code: "AB" }], "  ab - noodles  ")).toEqual([
    { name: "Noodles", code: "AB" },
  ]);
});
