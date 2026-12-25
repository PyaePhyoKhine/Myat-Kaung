import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { RequestError } from "./http.js";
import {
  assertPostableBaseQuantity,
  assertPostableMoney,
  roundedBaseQuantity,
  roundedMoney,
} from "./postingGuard.js";

test("money half-up rejects 0.004999 and accepts 0.005", () => {
  assert.equal(roundedMoney(new Prisma.Decimal("0.004999")).toFixed(2), "0.00");
  assert.throws(() => assertPostableMoney(new Prisma.Decimal("0.004999"), "နမူနာ"), RequestError);
  assert.equal(assertPostableMoney(new Prisma.Decimal("0.005"), "နမူနာ").toFixed(2), "0.01");
  assert.equal(assertPostableMoney(new Prisma.Decimal("10"), "နမူနာ").toFixed(2), "10.00");
  assert.throws(() => assertPostableMoney(new Prisma.Decimal(0), "အခမဲ့"), RequestError);
});

test("base quantity uses six-decimal half-up and rejects a zero result", () => {
  assert.throws(
    () => assertPostableBaseQuantity(new Prisma.Decimal("0.000001"), new Prisma.Decimal("0.000001"), "ပျောက်"),
    RequestError,
  );
  assert.equal(
    assertPostableBaseQuantity(new Prisma.Decimal("0.000001"), new Prisma.Decimal(1), "သေး").toFixed(6),
    "0.000001",
  );
  assert.equal(
    roundedBaseQuantity(new Prisma.Decimal("1.000001"), new Prisma.Decimal("1.000001")).toFixed(6),
    "1.000002",
  );
});
