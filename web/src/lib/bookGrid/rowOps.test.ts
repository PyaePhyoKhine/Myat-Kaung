import { expect, test } from "vitest";
import { activeRowAfterDelete, insertRowNear, isLastSavedLine, rowsAfterDelete } from "./rowOps";

type Row = { id: string; lineId?: string; transactionId?: string };

const rows: Row[] = [
  { id: "a", lineId: "l1", transactionId: "tx-1" },
  { id: "b", lineId: "l2", transactionId: "tx-1" },
  { id: "c", lineId: "l3", transactionId: "tx-2" },
];

test("insertRowNear splices above or below and passes that row to make", () => {
  let seen: Row | undefined;
  const above = insertRowNear(rows, 1, "above", 10, (tpl) => {
    seen = tpl;
    return { id: "new", transactionId: tpl?.transactionId };
  });
  expect(seen).toBe(rows[1]);
  expect(above.map((row) => row.id)).toEqual(["a", "new", "b", "c"]);
  expect(above[1]?.transactionId).toBe("tx-1");
  expect(above[0]).toBe(rows[0]);
  expect(above[2]).toBe(rows[1]);
  expect(above).not.toBe(rows);
  expect(rows.map((row) => row.id)).toEqual(["a", "b", "c"]);

  const below = insertRowNear(rows, 1, "below", 10, (tpl) => ({ id: "new", transactionId: tpl?.id }));
  expect(below.map((row) => row.id)).toEqual(["a", "b", "new", "c"]);
  expect(below[2]?.transactionId).toBe("b");
  expect(below[1]).toBe(rows[1]);
  expect(below[3]).toBe(rows[2]);
});

test("insertRowNear passes undefined when the index is outside the rows", () => {
  let seen: Row | undefined | "unset" = "unset";
  const next = insertRowNear(rows, 9, "below", 10, (tpl) => {
    seen = tpl;
    return { id: "x" };
  });
  expect(seen).toBeUndefined();
  expect(next).toHaveLength(rows.length + 1);
  expect(next[next.length - 1]?.id).toBe("x");
  expect(rows).toHaveLength(3);
});

test("insertRowNear returns the same array at the cap and does not mutate it", () => {
  let made = 0;
  const capped = insertRowNear(rows, 0, "above", rows.length, () => {
    made += 1;
    return { id: "no" };
  });
  expect(capped).toBe(rows);
  expect(made).toBe(0);
  expect(rows.map((row) => row.id)).toEqual(["a", "b", "c"]);
});

test("isLastSavedLine is true for one saved row and false when the transaction has another", () => {
  const only = [{ lineId: "l1", transactionId: "tx-1" }];
  expect(isLastSavedLine(only, only[0]!)).toBe(true);

  const same = [
    { lineId: "l1", transactionId: "tx-1" },
    { lineId: "l2", transactionId: "tx-1" },
  ];
  expect(isLastSavedLine(same, same[0]!)).toBe(false);

  const withoutTransaction = [{ lineId: "l1" }, { lineId: "l2" }, { lineId: "l3", transactionId: "" }];
  expect(isLastSavedLine(withoutTransaction, withoutTransaction[0]!)).toBe(true);
  expect(isLastSavedLine(withoutTransaction, withoutTransaction[2]!)).toBe(true);

  const unsaved = { transactionId: "tx-1" };
  expect(isLastSavedLine([unsaved, { lineId: "l1", transactionId: "tx-1" }], unsaved)).toBe(false);
});

test("rowsAfterDelete removes one row, purges a transaction, and keeps the other rows", () => {
  const single = rowsAfterDelete(rows, rows[1]!, 1, false, (): Row => ({ id: "fresh" }));
  expect(single.map((row) => row.id)).toEqual(["a", "c"]);
  expect(single[0]).toBe(rows[0]);
  expect(single[1]).toBe(rows[2]);
  expect(rows.map((row) => row.id)).toEqual(["a", "b", "c"]);

  let made = 0;
  const purged = rowsAfterDelete(rows, rows[0]!, 2, true, (): Row => {
    made += 1;
    return { id: "fresh" };
  });
  expect(purged.map((row) => row.id)).toEqual(["c"]);
  expect(purged[0]).toBe(rows[2]);
  expect(made).toBe(0);
});

test("rowsAfterDelete returns one fresh row when the last row is removed", () => {
  const fresh: Row = { id: "fresh" };
  let made = 0;
  const next = rowsAfterDelete([rows[0]!], rows[0]!, 0, false, (): Row => {
    made += 1;
    return fresh;
  });
  expect(next).toEqual([fresh]);
  expect(next[0]).toBe(fresh);
  expect(made).toBe(1);

  made = 0;
  const purged = rowsAfterDelete([rows[0]!, rows[1]!], rows[0]!, 0, true, (): Row => {
    made += 1;
    return fresh;
  });
  expect(purged).toEqual([fresh]);
  expect(made).toBe(1);
});

test("activeRowAfterDelete clamps the cursor to the rows that remain", () => {
  expect(activeRowAfterDelete(8, 4)).toBe(2);
  expect(activeRowAfterDelete(0, 6)).toBe(0);
  expect(activeRowAfterDelete(5, 1)).toBe(0);
  expect(activeRowAfterDelete(0, 1)).toBe(0);
});
