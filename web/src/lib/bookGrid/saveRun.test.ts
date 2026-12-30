import { expect, test } from "vitest";
import { applySaveResults, saveFailureMessage, toWorkingRows } from "./saveRun";

type Row = { id: string; lineId?: string; quantity?: string; customerText?: string };

const fresh = (): Row => ({ id: "fresh" });

test("applySaveResults patches a row only when lineId matches", () => {
  const prev: Row[] = [
    { id: "a", lineId: "l1", quantity: "1" },
    { id: "b", lineId: "l2", quantity: "2" },
    { id: "c", quantity: "3" },
  ];
  const next = applySaveResults(
    prev,
    {
      patched: [
        { idx: 0, lineId: "l1", fields: { quantity: "9", customerText: "Ko Aye" } },
        { idx: 1, lineId: "other", fields: { quantity: "8" } },
        { idx: 2, lineId: "l3", fields: { quantity: "7" } },
      ],
      kept: [],
      cleared: [],
    },
    fresh,
  );
  expect(next[0]).toEqual({ id: "a", lineId: "l1", quantity: "9", customerText: "Ko Aye" });
  expect(next[1]).toBe(prev[1]);
  expect(next[2]).toBe(prev[2]);
  expect(prev[0]).toEqual({ id: "a", lineId: "l1", quantity: "1" });
});

test("applySaveResults keeps a row only when it has no lineId yet", () => {
  const prev: Row[] = [
    { id: "a", quantity: "1" },
    { id: "b", lineId: "already", quantity: "2" },
  ];
  const next = applySaveResults(
    prev,
    {
      patched: [],
      kept: [
        { idx: 0, lineId: "new-1", fields: { quantity: "4", customerText: "Ko Mg" } },
        { idx: 1, lineId: "new-2", fields: { quantity: "5" } },
      ],
      cleared: [],
    },
    fresh,
  );
  expect(next[0]).toEqual({ id: "a", lineId: "new-1", quantity: "4", customerText: "Ko Mg" });
  expect(next[1]).toBe(prev[1]);
  expect(prev[0]).toEqual({ id: "a", quantity: "1" });
});

test("applySaveResults replaces a cleared index with freshRow", () => {
  const prev: Row[] = [
    { id: "a", lineId: "l1", quantity: "1" },
    { id: "b", quantity: "2" },
  ];
  const made: Row[] = [];
  const next = applySaveResults(prev, { patched: [], kept: [], cleared: [1] }, () => {
    const row: Row = { id: "fresh" };
    made.push(row);
    return row;
  });
  expect(next[0]).toBe(prev[0]);
  expect(next[1]).toEqual({ id: "fresh" });
  expect(next[1]).toBe(made[0]);
  expect(prev[1]).toEqual({ id: "b", quantity: "2" });
});

test("applySaveResults applies patched, then kept, then cleared", () => {
  const prev: Row[] = [
    { id: "a", quantity: "1" },
    { id: "b", quantity: "2" },
    { id: "c", lineId: "l3", quantity: "3" },
  ];
  const next = applySaveResults(
    prev,
    {
      patched: [{ idx: 2, lineId: "l3", fields: { quantity: "30" } }],
      kept: [
        { idx: 0, lineId: "kept-0", fields: { quantity: "10" } },
        { idx: 1, lineId: "kept-1", fields: { quantity: "20" } },
      ],
      cleared: [1],
    },
    fresh,
  );
  expect(next.map((row) => row.id)).toEqual(["a", "fresh", "c"]);
  expect(next[0]).toEqual({ id: "a", lineId: "kept-0", quantity: "10" });
  expect(next[1]).toEqual({ id: "fresh" });
  expect(next[2]).toEqual({ id: "c", lineId: "l3", quantity: "30" });
});

test("applySaveResults does not mutate the input and keeps unrelated row identity", () => {
  const prev: Row[] = [
    { id: "a", lineId: "l1", quantity: "1" },
    { id: "b", lineId: "l2", quantity: "2" },
    { id: "c", quantity: "3" },
  ];
  const snapshot = prev.map((row) => ({ ...row }));
  const next = applySaveResults(
    prev,
    {
      patched: [{ idx: 0, lineId: "l1", fields: { quantity: "9" } }],
      kept: [{ idx: 2, lineId: "l3", fields: { quantity: "4" } }],
      cleared: [],
    },
    fresh,
  );
  expect(next).not.toBe(prev);
  expect(prev).toEqual(snapshot);
  expect(next[1]).toBe(prev[1]);
  expect(next[0]).not.toBe(prev[0]);
  expect(next[2]).not.toBe(prev[2]);
});

test("saveFailureMessage uses toLocaleString for 1 and 1,234", () => {
  expect(saveFailureMessage(1, 1)).toBe(
    `Save မအောင်မြင်သော လိုင်း ${(1).toLocaleString()} ခု ရှိပါသည်။ အောင်မြင်ပြီးသား ${(1).toLocaleString()} လိုင်းကို ထပ်မသိမ်းပါ။`,
  );
  expect(saveFailureMessage(1234, 1234)).toBe(
    `Save မအောင်မြင်သော လိုင်း ${(1234).toLocaleString()} ခု ရှိပါသည်။ အောင်မြင်ပြီးသား ${(1234).toLocaleString()} လိုင်းကို ထပ်မသိမ်းပါ။`,
  );
});

test("toWorkingRows maps lineId and the date accessor", () => {
  const rows = [
    { lineId: "a", saleDate: "2026-08-01" },
    { saleDate: "2026-08-02" },
    { lineId: "c", saleDate: "2026-08-03" },
  ];
  expect(toWorkingRows(rows, (row) => row.saleDate)).toEqual([
    { lineId: "a", date: "2026-08-01" },
    { lineId: undefined, date: "2026-08-02" },
    { lineId: "c", date: "2026-08-03" },
  ]);
});
