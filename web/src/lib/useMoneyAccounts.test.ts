import { beforeEach, expect, test } from "vitest";
import { moneyAccountLabel, pickDefaultMoneyAccountId } from "./useMoneyAccounts";

const byId = new Map<string, { name: string }>([
  ["bank", { name: "KBZ" }],
  ["cash", { name: "အံဆောင်" }],
]);

const accounts = [
  { id: "bank1", name: "KBZ", kind: "BANK" },
  { id: "cash1", name: "အံဆောင်", kind: "CASH" },
  { id: "cash2", name: "အံဆောင် ၂", kind: "CASH" },
];

beforeEach(() => {
  localStorage.clear();
});

test("pickDefaultMoneyAccountId prefers a stored id, then the first cash account", () => {
  expect(pickDefaultMoneyAccountId(accounts)).toBe("cash1");
  localStorage.setItem("mk.lastMoneyAccountId", "bank1");
  expect(pickDefaultMoneyAccountId(accounts)).toBe("bank1");
  localStorage.setItem("mk.lastMoneyAccountId", "missing");
  expect(pickDefaultMoneyAccountId(accounts)).toBe("cash1");
  expect(pickDefaultMoneyAccountId([])).toBe("");
  expect(pickDefaultMoneyAccountId([{ id: "bank1", name: "KBZ", kind: "BANK" }])).toBe("");
});

test("pickDefaultMoneyAccountId ignores storage failures", () => {
  const getItem = Storage.prototype.getItem;
  Storage.prototype.getItem = () => {
    throw new Error("blocked");
  };
  try {
    expect(pickDefaultMoneyAccountId(accounts)).toBe("cash1");
  } finally {
    Storage.prototype.getItem = getItem;
  }
});

test("moneyAccountLabel uses the account name, and cash for null or unknown", () => {
  expect(moneyAccountLabel("bank", byId)).toBe("KBZ");
  expect(moneyAccountLabel("cash", byId)).toBe("အံဆောင်");
  expect(moneyAccountLabel(null, byId)).toBe("ငွေသား");
  expect(moneyAccountLabel(undefined, byId)).toBe("ငွေသား");
  expect(moneyAccountLabel("", byId)).toBe("ငွေသား");
  expect(moneyAccountLabel("missing", byId)).toBe("ငွေသား");
});
