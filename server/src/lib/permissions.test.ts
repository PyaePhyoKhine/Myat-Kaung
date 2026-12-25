import assert from "node:assert/strict";
import test from "node:test";
import {
  accountDisabled,
  assignOwnBuyer,
  defaultPermissions,
  hidesRow,
  moduleAllows,
  permissionsForStorage,
  resolvePermissions,
  scopedBuyerId,
} from "./permissions.js";

const entry = {
  role: "ENTRY",
  buyerId: "buyer-1",
  permissions: defaultPermissions("ENTRY"),
};
const readOnly = {
  role: "READ_ONLY",
  buyerId: null,
  permissions: defaultPermissions("READ_ONLY"),
};
const admin = {
  role: "ADMIN",
  buyerId: null,
  permissions: defaultPermissions("ADMIN"),
};

test("an unrecognized role has no module access", () => {
  assert.equal(defaultPermissions("STAFF").modules.sales, "none");
  assert.equal(moduleAllows({ role: "STAFF", buyerId: null, permissions: defaultPermissions("STAFF") }, "sales", false), false);
});

test("admin keeps access, read-only cannot write, and entry can edit", () => {
  assert.equal(moduleAllows(admin, "sales", true), true);
  assert.equal(moduleAllows(readOnly, "sales", false), true);
  assert.equal(moduleAllows(readOnly, "sales", true), false);
  assert.equal(moduleAllows(entry, "purchases", true), true);
});

test("reduced permissions replace the role default for an existing token's next check", () => {
  const narrowed = resolvePermissions("ENTRY", {
    modules: { sales: "view", purchases: "none" },
    rows: { sales: "own" },
  });
  const user = { role: "ENTRY", buyerId: "buyer-1", permissions: narrowed };
  assert.equal(moduleAllows(user, "sales", true), false);
  assert.equal(moduleAllows(user, "sales", false), true);
  assert.equal(moduleAllows(user, "purchases", false), false);
  assert.equal(scopedBuyerId(user, "sales"), "buyer-1");
  assert.equal(hidesRow(user, "sales", "buyer-2"), true);
  assert.equal(hidesRow(user, "sales", "buyer-1"), false);
});

test("buyer scope without a linked buyer cannot see or assign rows", () => {
  const user = {
    role: "ENTRY",
    buyerId: null,
    permissions: resolvePermissions("ENTRY", { rows: { sales: "own", purchases: "own" } }),
  };
  assert.equal(scopedBuyerId(user, "purchases"), "__none__");
  assert.equal(assignOwnBuyer(user, "purchases", "other").ok, false);
  assert.equal(hidesRow(admin, "sales", "buyer-2"), false);
});

test("disabled flag is stored beside permissions and blocks the account", () => {
  assert.equal(accountDisabled(null), false);
  assert.equal(accountDisabled(permissionsForStorage(defaultPermissions("ENTRY"), true)), true);
  assert.equal(accountDisabled(permissionsForStorage(defaultPermissions("ENTRY"), false)), false);
});
