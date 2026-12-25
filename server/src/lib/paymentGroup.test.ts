import assert from "node:assert/strict";
import test from "node:test";
import { groupPaymentsByDateParty } from "./paymentList.js";

test("groups same-day same-party payments with Decimal totals", () => {
  const groups = groupPaymentsByDateParty([
    { id: "a", paymentDate: "2026-12-02", amount: "10.50", partyId: "c1", partyName: "ဦးမြ" },
    { id: "b", paymentDate: "2026-12-02", amount: "1.25", partyId: "c1", partyName: "ဦးမြ" },
    { id: "c", paymentDate: "2026-12-02", amount: "3.00", partyId: "c2", partyName: "ဒေါ်ခင်" },
    { id: "d", paymentDate: "2026-12-03", amount: "4.00", partyId: "c1", partyName: "ဦးမြ" },
  ]);
  assert.equal(groups.length, 3);
  const first = groups.find((row) => row.paymentDate === "2026-12-02" && row.partyId === "c1");
  assert.equal(first?.total, "11.75");
  assert.equal(first?.count, 2);
  assert.deepEqual(first?.paymentIds, ["a", "b"]);
});
