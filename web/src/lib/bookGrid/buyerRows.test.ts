import { expect, test } from "vitest";
import { normalizeBuyerRows } from "./buyerRows";

const currentBuyer = { id: "me-1", name: "Aye Aye" };
const known = { id: "b1", name: "Ko Ko", code: "KK" };
const blankDate = "2026-11-02";
const dateKeys = ["saleDate", "purchaseDate"] as const;

type DateKey = (typeof dateKeys)[number];

type Row = {
  tag: string;
  entry: boolean;
  buyerId: string;
  buyerText: string;
  lineId?: string;
  saleDate: string;
  purchaseDate: string;
};

function normalize(dateKey: DateKey, prev: Row[], buyers: Array<{ id: string; name: string; code?: string }> = [known]) {
  return normalizeBuyerRows(prev, {
    currentBuyer,
    buyers,
    blankDate,
    dateKey,
    hasEntry: (row) => row.entry,
  });
}

test("normalizeBuyerRows returns the same reference when nothing changed", () => {
  for (const dateKey of dateKeys) {
    const prev: Row[] = [
      {
        tag: "blank",
        entry: false,
        buyerId: currentBuyer.id,
        buyerText: currentBuyer.name,
        saleDate: blankDate,
        purchaseDate: blankDate,
      },
      {
        tag: "known",
        entry: true,
        buyerId: known.id,
        buyerText: "KK - Ko Ko",
        saleDate: "2026-01-15",
        purchaseDate: "2026-01-16",
      },
      {
        tag: "saved",
        entry: true,
        buyerId: "other",
        buyerText: "Stale",
        lineId: "line-1",
        saleDate: "2026-01-15",
        purchaseDate: "2026-01-16",
      },
    ];
    expect(normalize(dateKey, prev)).toBe(prev);
  }
});

test("normalizeBuyerRows fills a blank row with the current buyer and blankDate", () => {
  for (const dateKey of dateKeys) {
    const otherKey = dateKey === "saleDate" ? "purchaseDate" : "saleDate";
    const stay: Row = {
      tag: "stay",
      entry: true,
      buyerId: known.id,
      buyerText: "KK - Ko Ko",
      saleDate: "2026-01-15",
      purchaseDate: "2026-01-16",
    };
    const prev: Row[] = [
      {
        tag: "blank",
        entry: false,
        buyerId: "old",
        buyerText: "Old",
        saleDate: "2020-01-01",
        purchaseDate: "2020-01-01",
      },
      stay,
    ];
    const next = normalize(dateKey, prev);
    expect(next).not.toBe(prev);
    expect(next[0]).toEqual({
      ...prev[0],
      buyerId: currentBuyer.id,
      buyerText: currentBuyer.name,
      [dateKey]: blankDate,
    });
    expect(next[0][otherKey]).toBe("2020-01-01");
    expect(next[1]).toBe(stay);
  }
});

test("normalizeBuyerRows labels a known buyer on a row that has an entry", () => {
  for (const dateKey of dateKeys) {
    const prev: Row[] = [
      {
        tag: "known",
        entry: true,
        buyerId: known.id,
        buyerText: "typed",
        saleDate: "2026-01-15",
        purchaseDate: "2026-01-16",
      },
    ];
    const next = normalize(dateKey, prev);
    expect(next[0]).toEqual({ ...prev[0], buyerText: "KK - Ko Ko" });
    expect(next[0].buyerId).toBe(known.id);
    expect(next[0].saleDate).toBe("2026-01-15");
    expect(next[0].purchaseDate).toBe("2026-01-16");
  }
});

test("normalizeBuyerRows falls back to the current buyer when a loaded list has no matching buyerId", () => {
  for (const dateKey of dateKeys) {
    const prev: Row[] = [
      {
        tag: "unknown",
        entry: true,
        buyerId: "gone",
        buyerText: "Ghost",
        saleDate: "2026-01-15",
        purchaseDate: "2026-01-16",
      },
    ];
    const next = normalize(dateKey, prev);
    expect(next[0]).toEqual({ ...prev[0], buyerId: currentBuyer.id, buyerText: currentBuyer.name });
    expect(next[0].saleDate).toBe("2026-01-15");
    expect(next[0].purchaseDate).toBe("2026-01-16");
    expect(normalize(dateKey, prev, [])).toBe(prev);
  }
});

test("normalizeBuyerRows fills an empty buyer on a row that has an entry", () => {
  for (const dateKey of dateKeys) {
    for (const buyerText of ["", "   "]) {
      const prev: Row[] = [
        {
          tag: "empty",
          entry: true,
          buyerId: "",
          buyerText,
          saleDate: "2026-01-15",
          purchaseDate: "2026-01-16",
        },
      ];
      const next = normalize(dateKey, prev);
      expect(next[0]).toEqual({ ...prev[0], buyerId: currentBuyer.id, buyerText: currentBuyer.name });
      expect(next[0][dateKey]).toBe(prev[0][dateKey]);
    }
  }
});

test("normalizeBuyerRows leaves a saved row with a lineId untouched", () => {
  for (const dateKey of dateKeys) {
    const saved: Row = {
      tag: "saved",
      entry: true,
      buyerId: "gone",
      buyerText: "Stale",
      lineId: "line-1",
      saleDate: "2026-01-15",
      purchaseDate: "2026-01-16",
    };
    const alone = [saved];
    expect(normalize(dateKey, alone)).toBe(alone);

    const mixed = [
      saved,
      {
        tag: "blank",
        entry: false,
        buyerId: "",
        buyerText: "",
        saleDate: "2020-01-01",
        purchaseDate: "2020-01-01",
      },
    ];
    const next = normalize(dateKey, mixed);
    expect(next[0]).toBe(saved);
    expect(next[1]).not.toBe(mixed[1]);
    expect(next[1].buyerId).toBe(currentBuyer.id);
  }
});
