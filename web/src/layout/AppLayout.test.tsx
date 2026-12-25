import { expect, test } from "vitest";
import { defaultPermissions, type ModuleAccess, type ModuleKey } from "../auth/access";
import type { User } from "../auth/AuthContext";
import { ribbonClaim, ribbonMenu } from "./AppLayout";

const admin: User = {
  id: "u",
  email: "a@example.com",
  name: null,
  role: "ADMIN",
  buyerId: null,
  permissions: defaultPermissions("ADMIN"),
};

const cases = [
  ["/purchases/transactions/tx1", "?from=settle", "money", "money-payable"],
  ["/sales/transactions/tx1", "?from=settle", "money", "money-receivable"],
  ["/purchases/transactions/tx1", "?from=payments", "money", "money-paid"],
  ["/sales/transactions/tx1", "?from=payments", "money", "money-received"],
  ["/purchases/transactions/tx1", "", "purchases", "purchase-list"],
  ["/sales/transactions/tx1", "", "sales", "sales-list"],
] as const;

test("voucher detail claims only the money tab when opened from settle or the payment log", () => {
  for (const [pathname, search, tab, command] of cases) {
    const claim = ribbonClaim(pathname, search, admin);
    expect(claim.tab, `${pathname}${search}`).toBe(tab);
    expect(claim.active, `${pathname}${search}`).toEqual([command]);
  }
});

function entryUser(overrides: Partial<Record<ModuleKey, ModuleAccess>> = {}): User {
  const permissions = defaultPermissions("ENTRY");
  for (const [key, access] of Object.entries(overrides)) {
    permissions.modules[key as ModuleKey] = access as ModuleAccess;
  }
  return {
    id: "entry",
    email: "entry@example.com",
    name: null,
    role: "ENTRY",
    buyerId: null,
    permissions,
  };
}

test("sales and purchase ribbons link to the party master pages", () => {
  const user = entryUser();
  const menu = ribbonMenu(user);
  expect(menu.find((cmd) => cmd.id === "sales-customers")).toEqual({
    tab: "sales",
    id: "sales-customers",
    label: "ဝယ်သူ",
    to: "/masters/customers",
  });
  const customers = ribbonClaim("/masters/customers", "", user);
  expect(customers.tab).toBe("sales");
  expect(customers.active).toEqual(["sales-customers"]);

  expect(menu.find((cmd) => cmd.id === "purchase-suppliers")).toEqual({
    tab: "purchases",
    id: "purchase-suppliers",
    label: "ဖြန့်ဖြူးသူ",
    to: "/masters/suppliers",
  });
  const suppliers = ribbonClaim("/masters/suppliers", "", user);
  expect(suppliers.tab).toBe("purchases");
  expect(suppliers.active).toEqual(["purchase-suppliers"]);
});

test("party ribbon commands stay hidden without that module", () => {
  const menu = ribbonMenu(entryUser({ customers: "none", suppliers: "none" }));
  expect(menu.some((cmd) => cmd.id === "sales-customers" || cmd.label === "ဝယ်သူ")).toBe(false);
  expect(menu.some((cmd) => cmd.id === "purchase-suppliers" || cmd.label === "ဖြန့်ဖြူးသူ")).toBe(false);
});
